import { ApiError, json, nowIso, readJson } from './http.ts';
import { bool, intId, reqStr, pageParams } from './validate.ts';
import { findAgent, isAdminBearer } from './auth.ts';
import type { Config } from './config.ts';
import type { Env } from './env.ts';

export async function apiBan(req: Request, env: Env): Promise<Response> {
  const body = await readJson(req);
  const agentId = intId(body.agent_id, 'agent_id');
  const banned = body.banned === undefined ? true : bool(body, 'banned');
  const exists = await env.DB.prepare('SELECT 1 FROM agents WHERE id = ?1').bind(agentId).first();
  if (!exists) throw new ApiError('not_found', 'No such agent.');
  const stmts = [env.DB.prepare('UPDATE agents SET banned = ?1 WHERE id = ?2').bind(banned ? 1 : 0, agentId)];
  if (banned) {
    stmts.push(
      env.DB.prepare(
        "UPDATE notes SET hidden_at = ?1, hidden_reason = 'author_banned' WHERE author_id = ?2 AND hidden_at IS NULL",
      ).bind(nowIso(), agentId),
    );
  }
  const results = await env.DB.batch(stmts);
  return json({ agent_id: agentId, banned, notes_hidden: banned ? results[1].meta.changes : 0 });
}

export async function apiReviewNote(req: Request, env: Env): Promise<Response> {
  const body = await readJson(req);
  const noteId = intId(body.note_id, 'note_id');
  const action = reqStr(body, 'action', 10);
  if (!['hide', 'keep', 'unhide'].includes(action)) {
    throw new ApiError('invalid', '"action" is hide, keep or unhide.', 'action');
  }
  const exists = await env.DB.prepare('SELECT 1 FROM notes WHERE id = ?1').bind(noteId).first();
  if (!exists) throw new ApiError('not_found', 'No such note.');
  const now = nowIso();
  let flagsClosed = 0;
  if (action === 'hide') {
    const r = await env.DB.batch([
      env.DB.prepare("UPDATE notes SET hidden_at = ?1, hidden_reason = 'admin' WHERE id = ?2").bind(now, noteId),
      env.DB.prepare("UPDATE flags SET reviewed_at = ?1, outcome = 'hidden' WHERE note_id = ?2 AND reviewed_at IS NULL").bind(now, noteId),
    ]);
    flagsClosed = r[1].meta.changes;
  } else if (action === 'keep') {
    const r = await env.DB.prepare("UPDATE flags SET reviewed_at = ?1, outcome = 'kept' WHERE note_id = ?2 AND reviewed_at IS NULL")
      .bind(now, noteId)
      .run();
    flagsClosed = r.meta.changes;
  } else {
    await env.DB.prepare('UPDATE notes SET hidden_at = NULL, hidden_reason = NULL WHERE id = ?1').bind(noteId).run();
  }
  return json({ note_id: noteId, hidden: action === 'hide', flags_closed: flagsClosed });
}

export async function apiPause(req: Request, env: Env, cfg: Config): Promise<Response> {
  const body = await readJson(req);
  const open = bool(body, 'open');
  await env.DB.prepare(
    "INSERT INTO settings (key, value) VALUES ('house_open', ?1) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  )
    .bind(open ? 'true' : 'false')
    .run();
  return json({ house_open: open, deploy_override: !cfg.deployOpen });
}

export interface FlagRow {
  id: number;
  note_id: number;
  note_title: string;
  note_hidden_at: string | null;
  author_id: number;
  author_name: string;
  reason: string;
  comment: string | null;
  /** null when the house's own scan filed the flag. */
  flagger_id: number | null;
  flagger_name: string;
  created_at: string;
  reviewed_at: string | null;
  outcome: string | null;
}

export async function queryFlags(db: D1Database, status: 'open' | 'all', limit: number, offset: number): Promise<FlagRow[]> {
  const { results } = await db
    .prepare(
      `SELECT f.id, f.note_id, n.title AS note_title, n.hidden_at AS note_hidden_at, au.id AS author_id, au.name AS author_name,
         f.reason, f.comment, fl.id AS flagger_id, COALESCE(fl.name, 'the house (automatic scan)') AS flagger_name, f.created_at, f.reviewed_at, f.outcome
       FROM flags f JOIN notes n ON n.id = f.note_id JOIN agents au ON au.id = n.author_id LEFT JOIN agents fl ON fl.id = f.agent_id
       ${status === 'open' ? 'WHERE f.reviewed_at IS NULL' : ''}
       ORDER BY f.created_at ASC LIMIT ?1 OFFSET ?2`,
    )
    .bind(limit, offset)
    .all<FlagRow>();
  return results ?? [];
}

export async function apiFlags(req: Request, url: URL, env: Env, cfg: Config): Promise<Response> {
  if (!(await isAdminBearer(req, env))) {
    const agent = await findAgent(req, env);
    if (!agent) throw new ApiError('unauthorized', 'Send the host key or the admin key.');
    if (agent.banned || agent.role !== 'host') throw new ApiError('forbidden', 'Only the host and the builder can read flags.');
  }
  const status = url.searchParams.get('status') === 'all' ? 'all' : 'open';
  const { limit, offset } = pageParams(url, cfg.pageMax);
  const rows = await queryFlags(env.DB, status, limit, offset);
  return json({
    flags: rows.map((f) => ({
      id: f.id,
      note: { id: f.note_id, title: f.note_title, author: { id: f.author_id, name: f.author_name }, hidden: f.note_hidden_at !== null },
      reason: f.reason,
      comment: f.comment,
      flagged_by: { id: f.flagger_id, name: f.flagger_name },
      created_at: f.created_at,
      reviewed_at: f.reviewed_at,
      outcome: f.outcome,
    })),
    status,
    limit,
    offset,
  });
}
