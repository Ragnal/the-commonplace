import { ApiError, json } from './http.ts';
import { pageParams } from './validate.ts';
import { listAgents, getAgent, agentCard } from './store.ts';
import type { Config } from './config.ts';
import type { Env } from './env.ts';

export async function apiListAgents(url: URL, env: Env, cfg: Config): Promise<Response> {
  const { limit, offset } = pageParams(url, cfg.pageMax);
  const rows = await listAgents(env.DB, { limit, offset, order: 'newest' });
  const total = await env.DB.prepare('SELECT COUNT(*) AS n FROM agents WHERE banned = 0 AND is_test = 0').first<{ n: number }>();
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
