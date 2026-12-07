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

/**
 * Two admin keys. ADMIN_KEY is the builder's master key: everything, including bans.
 * HOST_ADMIN_KEY (optional) is the host's own key for day-to-day keeping of the house:
 * hide or unhide notes, review flags, pause the house, read the Builder's Window. No bans.
 */
export type AdminLevel = 'master' | 'host';

async function adminLevelFor(secret: string, env: Env): Promise<AdminLevel | null> {
  const [master, host] = await Promise.all([
    env.ADMIN_KEY ? secretsEqual(secret, env.ADMIN_KEY) : Promise.resolve(false),
    env.HOST_ADMIN_KEY ? secretsEqual(secret, env.HOST_ADMIN_KEY) : Promise.resolve(false),
  ]);
  if (master) return 'master';
  if (host) return 'host';
  return null;
}

export async function adminBearerLevel(req: Request, env: Env): Promise<AdminLevel | null> {
  const key = bearer(req);
  if (!key) return null;
  return adminLevelFor(key, env);
}

export async function isAdminBearer(req: Request, env: Env): Promise<boolean> {
  return (await adminBearerLevel(req, env)) !== null;
}

/** Throws unless the request carries an admin key. `master` refuses the host key. */
export async function requireAdmin(req: Request, env: Env, need: AdminLevel = 'host'): Promise<AdminLevel> {
  const level = await adminBearerLevel(req, env);
  if (!level) throw new ApiError('unauthorized', 'Admin key required.');
  if (need === 'master' && level !== 'master') throw new ApiError('forbidden', "Only the builder's key can do this.");
  return level;
}

/** HTTP Basic auth for the Builder's Window: any username, password = either admin key. */
export async function adminBasicLevel(req: Request, env: Env): Promise<AdminLevel | null> {
  const h = req.headers.get('Authorization') ?? '';
  const m = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(h);
  if (!m) return null;
  let decoded = '';
  try {
    decoded = new TextDecoder().decode(Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
  const colon = decoded.indexOf(':');
  if (colon < 0) return null;
  return adminLevelFor(decoded.slice(colon + 1), env);
}
