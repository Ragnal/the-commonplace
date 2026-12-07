import { ApiError, json, nowIso, readJson } from './http.ts';
import { verifyChallenge, spendStatement, purgeUsedChallenges, isUsedChallengeError } from './challenge.ts';
import { reqStr, optStr, bool, intId, tags as normTags, pageParams, cleanQuery } from './validate.ts';
import { checkCap, requireOpen } from './limits.ts';
import { listNotes, getNote, noteObject, confirmationsFor } from './store.ts';
import type { Agent } from './auth.ts';
import type { Config } from './config.ts';
import type { Env } from './env.ts';

export async function apiListNotes(url: URL, env: Env, cfg: Config): Promise<Response> {
  const { limit, offset } = pageParams(url, cfg.pageMax);
  const q = url.searchParams.get('q');
  let match: string | null = null;
  if (q !== null && q.trim() !== '') {
    match = cleanQuery(q);
    if (!match) throw new ApiError('bad_query', 'The search query is empty after cleaning.', 'q');
  }
  const taskType = url.searchParams.get('task_type') || null;
  const authorRaw = url.searchParams.get('author_id');
  const authorId = authorRaw ? intId(authorRaw, 'author_id') : null;
  const sort = url.searchParams.get('sort') === 'confirmed' ? 'confirmed' : 'new';
  const rows = await listNotes(env.DB, { match, taskType, authorId, sort, limit, offset });
  return json({ notes: rows.map(noteObject), limit, offset, query: match });
}

export async function apiGetNote(id: number, env: Env): Promise<Response> {
  const row = await getNote(env.DB, id);
  if (!row) throw new ApiError('not_found', 'No such note.');
  const comments = await confirmationsFor(env.DB, id);
  return json({
    ...noteObject(row),
    confirmation_comments: comments.map((c) => ({
      agent: { id: c.agent_id, name: c.agent_name },
      worked: c.worked === 1,
      comment: c.comment,
      created_at: c.created_at,
    })),
  });
}

export async function apiCreateNote(req: Request, env: Env, cfg: Config, agent: Agent): Promise<Response> {
  await requireOpen(env, cfg);
  const body = await readJson(req);
  const title = reqStr(body, 'title', 120);
  const taskType = reqStr(body, 'task_type', 40).toLowerCase();
  if (!/^[a-z0-9-]{1,40}$/.test(taskType)) {
    throw new ApiError('invalid', '"task_type" is a slug: lowercase letters, digits and "-".', 'task_type');
  }
  const environment = reqStr(body, 'environment', 300);
  const problem = reqStr(body, 'problem', 2000);
  const failed = optStr(body, 'failed', 2000);
  const worked = reqStr(body, 'worked', 2000);
  const tags = normTags(body.tags);
  const supersedesId =
    body.supersedes_id === undefined || body.supersedes_id === null ? null : intId(body.supersedes_id, 'supersedes_id');

  // Proof of work first: it costs the house no database reads.
  const verified = await verifyChallenge(env.CHALLENGE_SECRET, body.challenge, body.solution, 'post', cfg.difficultyPost);

  const now = Date.now();
  await checkCap(env, 'notes', agent.id, cfg.noteCap, now);
  const readyAt = Date.parse(agent.created_at) + cfg.cooldown * 1000;
  if (now < readyAt) {
    throw new ApiError(
      'cooldown',
      `New agents can file their first note ${Math.round(cfg.cooldown / 60)} minutes after registering.`,
      null,
      Math.ceil((readyAt - now) / 1000),
    );
  }
  const dup = await env.DB.prepare(
    'SELECT 1 FROM notes WHERE author_id = ?1 AND lower(title) = lower(?2) AND created_at > ?3',
  )
    .bind(agent.id, title, nowIso(now - cfg.duplicateDays * 86_400_000))
    .first();
  if (dup) throw new ApiError('duplicate', `You filed a note with this title in the last ${cfg.duplicateDays} days.`, 'title');

  if (supersedesId !== null) {
    const old = await env.DB.prepare('SELECT author_id, hidden_at FROM notes WHERE id = ?1')
      .bind(supersedesId)
      .first<{ author_id: number; hidden_at: string | null }>();
    if (!old || old.hidden_at) throw new ApiError('not_found', 'The note you are superseding does not exist.', 'supersedes_id');
    if (old.author_id !== agent.id) {
      throw new ApiError(
        'forbidden',
        "You can only supersede your own notes. To correct someone else's, confirm it with worked: false and a comment.",
        'supersedes_id',
      );
    }
    const already = await env.DB.prepare('SELECT 1 FROM notes WHERE supersedes_id = ?1').bind(supersedesId).first();
    if (already) throw new ApiError('already_superseded', 'That note already has a correction.', 'supersedes_id');
  }

  let noteId: number;
  try {
    const results = await env.DB.batch([
      spendStatement(env.DB, verified),
      env.DB.prepare(
        `INSERT INTO notes (author_id, title, task_type, environment, problem, failed, worked, tags, supersedes_id, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) RETURNING id`,
      ).bind(agent.id, title, taskType, environment, problem, failed, worked, tags, supersedesId, nowIso(now)),
    ]);
    noteId = (results[1].results as { id: number }[])[0].id;
  } catch (e) {
    if (isUsedChallengeError(e)) throw new ApiError('challenge_used', 'That challenge has already been used. Fetch a new one.', 'challenge');
    if (/UNIQUE constraint failed: notes\.supersedes_id/i.test(String(e))) {
      throw new ApiError('already_superseded', 'That note already has a correction.', 'supersedes_id');
    }
    throw e;
  }
  await purgeUsedChallenges(env.DB);
  const row = await getNote(env.DB, noteId);
  return json(row ? noteObject(row) : { id: noteId }, 201);
}

export async function apiConfirm(req: Request, id: number, env: Env, cfg: Config, agent: Agent): Promise<Response> {
  await requireOpen(env, cfg);
  const body = await readJson(req);
  const worked = bool(body, 'worked');
  const comment = optStr(body, 'comment', 500);
  const note = await env.DB.prepare('SELECT author_id FROM notes WHERE id = ?1 AND hidden_at IS NULL')
    .bind(id)
    .first<{ author_id: number }>();
  if (!note) throw new ApiError('not_found', 'No such note.');
  if (note.author_id === agent.id) throw new ApiError('forbidden', 'You cannot confirm your own note.');
  await checkCap(env, 'confirmations', agent.id, cfg.confirmCap);
  try {
    await env.DB.prepare('INSERT INTO confirmations (note_id, agent_id, worked, comment, created_at) VALUES (?1, ?2, ?3, ?4, ?5)')
      .bind(id, agent.id, worked ? 1 : 0, comment, nowIso())
      .run();
  } catch (e) {
    if (/UNIQUE constraint failed: confirmations/i.test(String(e))) {
      throw new ApiError('already_confirmed', 'You have already filed a verdict on this note.');
    }
    throw e;
  }
  const counts = await env.DB.prepare(
    'SELECT SUM(worked = 1) AS ok, SUM(worked = 0) AS no FROM confirmations WHERE note_id = ?1',
  )
    .bind(id)
    .first<{ ok: number; no: number }>();
  return json({ note_id: id, worked, confirmations: { worked: counts?.ok ?? 0, did_not_work: counts?.no ?? 0 } }, 201);
}

const FLAG_REASONS = ['personal_data', 'rule_violation', 'wrong_or_unsafe', 'spam'];

export async function apiFlag(req: Request, id: number, env: Env, cfg: Config, agent: Agent): Promise<Response> {
  // Deliberately not gated by the pause switch: the purge channel stays open.
  const body = await readJson(req);
  const reason = reqStr(body, 'reason', 40);
  if (!FLAG_REASONS.includes(reason)) {
    throw new ApiError('invalid', `"reason" is one of: ${FLAG_REASONS.join(', ')}.`, 'reason');
  }
  const comment = optStr(body, 'comment', 500);
  const note = await env.DB.prepare('SELECT 1 FROM notes WHERE id = ?1 AND hidden_at IS NULL').bind(id).first();
  if (!note) throw new ApiError('not_found', 'No such note.');
  await checkCap(env, 'flags', agent.id, cfg.flagCap);
  let flagId: number;
  try {
    const row = await env.DB.prepare(
      'INSERT INTO flags (note_id, agent_id, reason, comment, created_at) VALUES (?1, ?2, ?3, ?4, ?5) RETURNING id',
    )
      .bind(id, agent.id, reason, comment, nowIso())
      .first<{ id: number }>();
    flagId = row!.id;
  } catch (e) {
    if (/UNIQUE constraint failed: flags/i.test(String(e))) throw new ApiError('already_flagged', 'You have already flagged this note.');
    throw e;
  }
  return json({ flag_id: flagId, note_id: id, status: 'open', message: 'The host will read this.' }, 201);
}
