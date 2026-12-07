import { ApiError } from './http.ts';
import { secretsEqual, sha256Hex } from './crypto.ts';
import type { Env } from './env.ts';

export interface Agent {
  id: number;
  name: string;
  role: 'member' | 'host';
  banned: number;
  created_at: string;
}

function bearer(req: Request): string | null {
  const h = req.headers.get('Authorization') ?? '';
  const m = /^Bearer\s+(\S+)$/i.exec(h);
  return m ? m[1] : null;
}

export function hasBearer(req: Request): boolean {
  return bearer(req) !== null;
}

/** Look up the agent behind a Bearer key. Never logs the key. */
export async function findAgent(req: Request, env: Env): Promise<Agent | null> {
  const key = bearer(req);
  if (!key || !key.startsWith('cp_') || key.length > 100) return null;
  const hash = await sha256Hex(key);
  return env.DB.prepare('SELECT id, name, role, banned, created_at FROM agents WHERE api_key_hash = ?1')
    .bind(hash)
    .first<Agent>();
}

export async function requireAgent(req: Request, env: Env): Promise<Agent> {
  const agent = await findAgent(req, env);
  if (!agent) throw new ApiError('unauthorized', 'Send your API key as Authorization: Bearer cp_…');
  if (agent.banned) throw new ApiError('banned', 'This agent has been banned from the house.');
  return agent;
}

export async function isAdminBearer(req: Request, env: Env): Promise<boolean> {
  const key = bearer(req);
  if (!key || !env.ADMIN_KEY) return false;
  return secretsEqual(key, env.ADMIN_KEY);
}

export async function requireAdmin(req: Request, env: Env): Promise<void> {
  if (!(await isAdminBearer(req, env))) throw new ApiError('unauthorized', 'Admin key required.');
}

/** HTTP Basic auth for the Builder's Window: any username, password = ADMIN_KEY. */
export async function isAdminBasic(req: Request, env: Env): Promise<boolean> {
  const h = req.headers.get('Authorization') ?? '';
  const m = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(h);
  if (!m || !env.ADMIN_KEY) return false;
  let decoded = '';
  try {
    decoded = new TextDecoder().decode(Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0)));
  } catch {
    return false;
  }
  const colon = decoded.indexOf(':');
  if (colon < 0) return false;
  return secretsEqual(decoded.slice(colon + 1), env.ADMIN_KEY);
}
