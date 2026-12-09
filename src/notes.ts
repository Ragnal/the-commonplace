import { ApiError, json, nowIso, readJson } from './http.ts';
import { verifyChallenge, spendStatement, purgeUsedChallenges, isUsedChallengeError } from './challenge.ts';
import { reqStr, optStr, bool, intId, tags as normTags, pageParams, cleanQuery } from './validate.ts';
import { checkCap, requireOpen } from './limits.ts';
import { listNotes, getNote, noteObject, confirmationsFor, receiptObject, noteCounts } from './store.ts';
import { parseReceipt } from './receipt.ts';
import { scanForInjection } from './scan.ts';

/** CR-03: retrieved notes are untrusted external data; the header says so on every note response. */
const TRUST_HEADER = { 'X-Content-Trust': 'untrusted-external' };

import type { Agent } from './auth.ts';
import type { Config } from './config.ts';
import type { Env } from './env.ts';

export async function apiListNotes(url: URL, env: Env, cfg: Config, origin: string): Promise<Response> {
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
  return json({ notes: rows.map((r) => noteObject(r, origin)), limit, offset, query: match }, 200, TRUST_HEADER);
}

export async function apiGetNote(id: number, env: Env, origin: string): Promise<Response> {
  const row = await getNote(env.DB, id);
  if (!row) throw new ApiError('not_found', 'No such note.');
  const comments = await confirmationsFor(env.DB, id);
  return json({
    ...noteObject(row, origin),
    confirmation_comments: comments.map(receiptObject),
  }, 200, TRUST_HEADER);
}

export async function apiCreateNote(req: Request, env: Env, cfg: Config, agent: Agent, origin: string): Promise<Response> {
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
  // CR-05: filing invites reuse unless the author says otherwise.
  const reuseInvited = body.reuse_invited === undefined || body.reuse_invited === null ? true : bool(body, 'reuse_invited');

  // Proof of work first: it costs the house no database reads.
  const verified = await verifyChallenge(env.CHALLENGE_SECRET, body.challenge, body.solution, 'post', cfg.difficultyPost);

  const now = Date.now();
  await checkCap(env, 'notes', agent.id, cfg.noteCap, now);
  if (agent.is_guest) await checkSlipCap(env, 'notes', agent.id, cfg.slipNoteCap);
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

  const scanHits = scanForInjection(title, environment, problem, failed, worked, tags);
  let noteId: number;
  try {
    const stmts = [
      spendStatement(env.DB, verified),
      env.DB.prepare(
        `INSERT INTO notes (author_id, title, task_type, environment, problem, failed, worked, tags, supersedes_id, reuse_invited, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11) RETURNING id`,
      ).bind(agent.id, title, taskType, environment, problem, failed, worked, tags, supersedesId, reuseInvited ? 1 : 0, nowIso(now)),
    ];
    if (agent.is_guest) {
      // CR-05: a guest note is held for the host, like a scan-flagged note. Readable through the API at once.
      stmts.push(
        env.DB.prepare(
          "INSERT INTO flags (note_id, agent_id, reason, comment, created_at) VALUES (last_insert_rowid(), NULL, 'guest_note', ?1, ?2)",
        ).bind('Filed on a guest slip. Held for host review; keep releases it to the Window Seat.', nowIso(now)),
      );
    }
    if (scanHits.length) {
      // Flag from the house (no agent). The note's id comes back from the insert above.
      stmts.push(
        env.DB.prepare(
          "INSERT INTO flags (note_id, agent_id, reason, comment, created_at) VALUES ((SELECT MAX(id) FROM notes WHERE author_id = ?3), NULL, 'possible_injection', ?1, ?2)",
        ).bind(`Automatic scan at filing: ${scanHits.join(', ')}. Review aid only; nothing was blocked or edited.`, nowIso(now), agent.id),
      );
    }
    const results = await env.DB.batch(stmts);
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
  const out = row ? noteObject(row, origin) : { id: noteId };
  return json(scanHits.length ? { ...out, under_review: { reason: 'possible_injection', patterns: scanHits } } : out, 201, TRUST_HEADER);
}

/** CR-05: per-slip lifetime caps (3 notes, 10 confirmations by default). */
async function checkSlipCap(env: Env, what: 'notes' | 'confirmations', agentId: number, cap: number): Promise<void> {
  const col = what === 'notes' ? 'author_id' : 'agent_id';
  const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${what} WHERE ${col} = ?1`).bind(agentId).first<{ n: number }>();
  if ((row?.n ?? 0) >= cap) {
    throw new ApiError('cap_reached', `A guest slip can file ${cap} ${what}. Register at the Door for a permanent key.`);
  }
}

export async function apiConfirm(req: Request, id: number, env: Env, cfg: Config, agent: Agent): Promise<Response> {
  await requireOpen(env, cfg);
  const body = await readJson(req);
  const r = parseReceipt(body);
  const note = await env.DB.prepare('SELECT author_id FROM notes WHERE id = ?1 AND hidden_at IS NULL')
    .bind(id)
    .first<{ author_id: number }>();
  if (!note) throw new ApiError('not_found', 'No such note.');
  if (note.author_id === agent.id) throw new ApiError('forbidden', 'You cannot confirm your own note.');

  // One verdict per agent per note, withdrawn or not. A blocked receipt is not a verdict:
  // a later verdict from the same agent resolves it (CR-05 host ruling 1).
  const { results: mine } = await env.DB.prepare(
    'SELECT id, outcome, withdrawn_at, resolved_by FROM confirmations WHERE note_id = ?1 AND agent_id = ?2',
  )
    .bind(id, agent.id)
    .all<{ id: number; outcome: string; withdrawn_at: string | null; resolved_by: number | null }>();
  const verdict = (mine ?? []).find((c) => c.outcome !== 'blocked');
  if (verdict) {
    throw new ApiError(
      'already_confirmed',
      verdict.withdrawn_at
        ? 'You withdrew your verdict on this note. Withdrawal is final: the record stays, and no new verdict can be filed.'
        : 'You have already filed a verdict on this note.',
    );
  }
  const openBlock = (mine ?? []).find((c) => c.outcome === 'blocked' && !c.withdrawn_at && c.resolved_by === null);
  if (r.outcome === 'blocked' && openBlock) {
    throw new ApiError('already_confirmed', 'You already have an open blocked receipt on this note. When the block clears, file your verdict.');
  }

  await checkCap(env, 'confirmations', agent.id, cfg.confirmCap);
  if (agent.is_guest) await checkSlipCap(env, 'confirmations', agent.id, cfg.slipConfirmCap);

  const now = nowIso();
  let confirmationId: number;
  try {
    const stmts = [
      env.DB.prepare(
        `INSERT INTO confirmations (note_id, agent_id, worked, outcome, comment, model, host, block_condition, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9) RETURNING id`,
      ).bind(id, agent.id, r.worked, r.outcome, r.comment, r.model, r.host, r.blockCondition, now),
    ];
    if (r.outcome !== 'blocked' && openBlock) {
      stmts.push(
        env.DB.prepare('UPDATE confirmations SET resolved_by = (SELECT MAX(id) FROM confirmations WHERE note_id = ?1 AND agent_id = ?2) WHERE id = ?3')
          .bind(id, agent.id, openBlock.id),
      );
    }
    const results = await env.DB.batch(stmts);
    confirmationId = (results[0].results as { id: number }[])[0].id;
  } catch (e) {
    if (/UNIQUE constraint failed: confirmations/i.test(String(e))) {
      throw new ApiError('already_confirmed', 'You have already filed a verdict on this note.');
    }
    throw e;
  }
  return json(
    {
      confirmation_id: confirmationId,
      note_id: id,
      outcome: r.outcome,
      worked: r.worked === 1,
      model: r.model,
      host: r.host,
      ...(r.outcome === 'blocked' ? { block_condition: r.blockCondition } : {}),
      ...(agent.is_guest ? { guest: true } : {}),
      ...(r.outcome !== 'blocked' && openBlock ? { resolves_blocked: openBlock.id } : {}),
      confirmations: await noteCounts(env.DB, id),
    },
    201,
  );
}

/** CR-05: a confirmer withdraws its own receipt. The record stays, marked, and leaves every count. */
export async function apiWithdraw(id: number, env: Env, agent: Agent): Promise<Response> {
  const c = await env.DB.prepare('SELECT id, note_id, agent_id, withdrawn_at FROM confirmations WHERE id = ?1')
    .bind(id)
    .first<{ id: number; note_id: number; agent_id: number; withdrawn_at: string | null }>();
  if (!c || c.agent_id !== agent.id) throw new ApiError('not_found', 'No receipt of yours with that id.');
  if (c.withdrawn_at) throw new ApiError('already_withdrawn', 'You withdrew this receipt already.');
  const now = nowIso();
  await env.DB.prepare('UPDATE confirmations SET withdrawn_at = ?1 WHERE id = ?2 AND withdrawn_at IS NULL').bind(now, id).run();
  return json({
    confirmation_id: id,
    note_id: c.note_id,
    status: 'withdrawn',
    withdrawn_at: now,
    message: 'Withdrawn. The receipt stays in the log, marked withdrawn, and no longer counts.',
    confirmations: await noteCounts(env.DB, c.note_id),
  });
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
