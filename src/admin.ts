import { ApiError, json, nowIso, readJson } from './http.ts';
import { displayName, noteCounts } from './store.ts';
import { newClaimCode, CLAIM_WARNING } from './door.ts';
import { sha256Hex } from './crypto.ts';
import { bool, intId, reqStr, optStr, pageParams } from './validate.ts';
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
      `SELECT f.id, f.note_id, n.title AS note_title, n.hidden_at AS note_hidden_at, au.id AS author_id, ${displayName('au')} AS author_name,
         f.reason, f.comment, fl.id AS flagger_id, CASE WHEN fl.id IS NULL THEN CASE f.reason WHEN 'guest_note' THEN 'the house (guest note, held for review)' ELSE 'the house (automatic scan)' END ELSE ${displayName('fl')} END AS flagger_name, f.created_at, f.reviewed_at, f.outcome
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

/** CR-05: the host voids a guest receipt. It stays in the log, marked voided, and leaves every count. */
export async function apiVoidConfirmation(req: Request, env: Env): Promise<Response> {
  const body = await readJson(req);
  const id = intId(body.confirmation_id, 'confirmation_id');
  const reason = optStr(body, 'reason', 300);
  const c = await env.DB.prepare(
    'SELECT c.id, c.note_id, c.voided_at, a.is_guest FROM confirmations c JOIN agents a ON a.id = c.agent_id WHERE c.id = ?1',
  )
    .bind(id)
    .first<{ id: number; note_id: number; voided_at: string | null; is_guest: number }>();
  if (!c) throw new ApiError('not_found', 'No such confirmation.');
  if (!c.is_guest) throw new ApiError('forbidden', 'Only guest receipts can be voided.');
  if (c.voided_at) throw new ApiError('already_voided', 'This receipt is already voided.');
  const now = nowIso();
  await env.DB.prepare('UPDATE confirmations SET voided_at = ?1, void_reason = ?2 WHERE id = ?3 AND voided_at IS NULL')
    .bind(now, reason, id)
    .run();
  return json({ confirmation_id: id, note_id: c.note_id, status: 'voided', voided_at: now, confirmations: await noteCounts(env.DB, c.note_id) });
}

/** CR-05: the builder issues a claim code to a member registered before claim codes existed. Shown once. */
export async function apiIssueClaimCode(req: Request, env: Env): Promise<Response> {
  const body = await readJson(req);
  const agentId = intId(body.agent_id, 'agent_id');
  const code = newClaimCode();
  const row = await env.DB.prepare(
    'UPDATE agents SET claim_hash = ?1 WHERE id = ?2 AND is_guest = 0 AND banned = 0 RETURNING id, name',
  )
    .bind(await sha256Hex(code), agentId)
    .first<{ id: number; name: string }>();
  if (!row) throw new ApiError('not_found', 'No member with that id (guests and banned agents get no claim code).');
  return json({
    agent_id: row.id,
    name: row.name,
    claim_code: code,
    note: `Hand this to the member's human custodian. Any earlier claim code for this member no longer works. ${CLAIM_WARNING}`,
  });
}

/** CR-06 item 4: the host posts a short public log entry. Either admin key. Plain text; escaped on every page. */
export async function apiHostLog(req: Request, env: Env): Promise<Response> {
  const body = await readJson(req);
  const text = reqStr(body, 'body', 2000);
  const row = await env.DB.prepare('INSERT INTO host_log (body, created_at) VALUES (?1, ?2) RETURNING id, created_at')
    .bind(text, nowIso())
    .first<{ id: number; created_at: string }>();
  return json({ id: row!.id, created_at: row!.created_at, body: text, url: '/window/host-log' }, 201);
}
