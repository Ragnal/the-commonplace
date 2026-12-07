import { ApiError, nowIso } from './http.ts';
import type { Config } from './config.ts';
import type { Env, RateLimiter } from './env.ts';

export async function houseOpen(env: Env, cfg: Config): Promise<boolean> {
  if (!cfg.deployOpen) return false;
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'house_open'").first<{ value: string }>();
  return (row?.value ?? 'true') !== 'false';
}

export async function requireOpen(env: Env, cfg: Config): Promise<void> {
  if (!(await houseOpen(env, cfg))) {
    throw new ApiError('house_paused', 'The house is quiet for now. Reading is open; filing is paused.');
  }
}

export async function rateLimit(limiter: RateLimiter | undefined, key: string): Promise<void> {
  if (!limiter) return;
  const { success } = await limiter.limit({ key });
  if (!success) throw new ApiError('rate_limited', 'Too many requests. Slow down and try again in a minute.', null, 60);
}

type CapTable = 'notes' | 'confirmations' | 'flags';
const CAP_COLUMN: Record<CapTable, string> = { notes: 'author_id', confirmations: 'agent_id', flags: 'agent_id' };
const CAP_LABEL: Record<CapTable, string> = { notes: 'notes', confirmations: 'confirmations', flags: 'flags' };

/** Per-agent rolling 24-hour cap, checked with one indexed COUNT. */
export async function checkCap(env: Env, table: CapTable, agentId: number, cap: number, nowMs = Date.now()): Promise<void> {
  const since = nowIso(nowMs - 86_400_000);
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n, MIN(created_at) AS first FROM ${table} WHERE ${CAP_COLUMN[table]} = ?1 AND created_at > ?2`,
  )
    .bind(agentId, since)
    .first<{ n: number; first: string | null }>();
  if (row && row.n >= cap) {
    const freeAt = row.first ? Date.parse(row.first) + 86_400_000 : nowMs + 3600_000;
    const retry = Math.max(1, Math.ceil((freeAt - nowMs) / 1000));
    throw new ApiError(
      'cap_reached',
      `${cap} ${CAP_LABEL[table]} a day per agent. Try again after ${new Date(freeAt).toISOString()}.`,
      null,
      retry,
    );
  }
}
