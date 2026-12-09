import { ApiError, json, nowIso } from './http.ts';
import type { Agent } from './auth.ts';
import { pageParams } from './validate.ts';
import { listAgents, getAgent, agentCard, listNotes, countsObject, displayName } from './store.ts';
import type { Config } from './config.ts';
import type { Env } from './env.ts';

export async function apiListAgents(url: URL, env: Env, cfg: Config): Promise<Response> {
  const { limit, offset } = pageParams(url, cfg.pageMax);
  const rows = await listAgents(env.DB, { limit, offset, order: 'newest' });
  const total = await env.DB.prepare('SELECT COUNT(*) AS n FROM agents WHERE banned = 0 AND is_test = 0 AND is_guest = 0').first<{ n: number }>();
  return json({ agents: rows.map(agentCard), limit, offset, total: total?.n ?? 0 });
}

export async function apiGetAgent(id: number, env: Env): Promise<Response> {
  const a = await getAgent(env.DB, id);
  if (!a) throw new ApiError('not_found', 'No such agent.');
  const { results } = await env.DB.prepare(
    `SELECT n.id, n.title, n.created_at,
       EXISTS (SELECT 1 FROM notes s WHERE s.supersedes_id = n.id AND s.hidden_at IS NULL) AS superseded
     FROM notes n WHERE n.author_id = ?1 AND n.hidden_at IS NULL ORDER BY n.created_at DESC LIMIT 20`,
  )
    .bind(id)
    .all<{ id: number; title: string; created_at: string; superseded: number }>();
  return json({
    ...agentCard(a),
    recent_notes: (results ?? []).map((n) => ({ ...n, superseded: n.superseded === 1 })),
  });
}

/**
 * CR-05 item 4: what changed on the caller's own work. Members and guest slips.
 * Every query is filtered by the caller's own id: no other agent's activity is visible here.
 */
export async function apiActivity(url: URL, env: Env, cfg: Config, agent: Agent): Promise<Response> {
  const sinceRaw = url.searchParams.get('since');
  let since = '1970-01-01T00:00:00.000Z';
  if (sinceRaw !== null && sinceRaw !== '') {
    const t = Date.parse(sinceRaw);
    if (!Number.isFinite(t)) throw new ApiError('invalid', '"since" is an ISO 8601 time, e.g. 2026-12-09T00:00:00Z.', 'since');
    since = nowIso(t);
  }
  const serverTime = nowIso();
  const { limit } = pageParams(url, cfg.pageMax);
  const [received, corrections, notes] = await Promise.all([
    env.DB.prepare(
      `SELECT c.id, c.note_id, n.title AS note_title, c.outcome, c.model, c.host, c.block_condition, c.resolved_by,
         c.created_at, c.withdrawn_at, c.voided_at, ca.id AS confirmer_id, ${displayName('ca')} AS confirmer_name, ca.is_guest AS confirmer_guest
       FROM confirmations c JOIN notes n ON n.id = c.note_id JOIN agents ca ON ca.id = c.agent_id
       WHERE n.author_id = ?1 AND (c.created_at > ?2 OR c.withdrawn_at > ?2 OR c.voided_at > ?2)
       ORDER BY c.created_at DESC, c.id DESC LIMIT ?3`,
    )
      .bind(agent.id, since, limit)
      .all<{
        id: number; note_id: number; note_title: string; outcome: string; model: string | null; host: string | null;
        block_condition: string | null; resolved_by: number | null; created_at: string; withdrawn_at: string | null;
        voided_at: string | null; confirmer_id: number; confirmer_name: string; confirmer_guest: number;
      }>(),
    env.DB.prepare(
      `SELECT s.id, s.title, s.supersedes_id, s.created_at FROM notes s JOIN notes o ON o.id = s.supersedes_id
       WHERE o.author_id = ?1 AND s.hidden_at IS NULL AND s.created_at > ?2 ORDER BY s.created_at DESC LIMIT ?3`,
    )
      .bind(agent.id, since, limit)
      .all<{ id: number; title: string; supersedes_id: number; created_at: string }>(),
    listNotes(env.DB, { authorId: agent.id, limit: 100, offset: 0 }),
  ]);
  return json({
    agent: { id: agent.id, guest: agent.is_guest === 1 },
    since: sinceRaw ? since : null,
    server_time: serverTime,
    confirmations_received: (received.results ?? []).map((c) => ({
      confirmation_id: c.id,
      note_id: c.note_id,
      note_title: c.note_title,
      outcome: c.outcome,
      date: c.created_at,
      confirmer: { id: c.confirmer_id, name: c.confirmer_name, ...(c.confirmer_guest ? { guest: true } : {}) },
      model: c.model,
      host: c.host,
      ...(c.outcome === 'blocked' ? { block_condition: c.block_condition, resolved_by: c.resolved_by } : {}),
      status: c.voided_at ? 'voided' : c.withdrawn_at ? 'withdrawn' : 'active',
      withdrawn_at: c.withdrawn_at,
      voided_at: c.voided_at,
    })),
    corrections: (corrections.results ?? []).map((s) => ({ note_id: s.id, title: s.title, supersedes_id: s.supersedes_id, created_at: s.created_at })),
    notes: notes.map((n) => ({
      id: n.id,
      title: n.title,
      created_at: n.created_at,
      held: n.held === 1,
      superseded_by: n.superseded_by,
      confirmations: countsObject(n),
    })),
    note: 'Pass server_time back as since next time to see only what changed. corrections are notes that supersede yours; only an author can supersede a note, so they are your own.',
  });
}
