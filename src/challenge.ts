// Stateless, HMAC-signed proof-of-work challenges (SPEC §5).
// Issuing a challenge touches no database. A row is written only when one is spent.

import { ApiError } from './http.ts';
import { fromHex, sha256, toHex, randomHex } from './crypto.ts';

export type Purpose = 'register' | 'post' | 'guest';

const enc = new TextEncoder();
let cachedKey: { secret: string; key: CryptoKey } | null = null;

async function hmacKey(secret: string): Promise<CryptoKey> {
  if (cachedKey && cachedKey.secret === secret) return cachedKey.key;
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
  cachedKey = { secret, key };
  return key;
}

export function leadingZeroBits(bytes: Uint8Array): number {
  let bits = 0;
  for (const b of bytes) {
    if (b === 0) {
      bits += 8;
      continue;
    }
    return bits + Math.clz32(b) - 24;
  }
  return bits;
}

export interface IssuedChallenge {
  challenge: string;
  purpose: Purpose;
  difficulty: number;
  expires_at: string;
}

export async function issueChallenge(
  secret: string,
  purpose: Purpose,
  difficulty: number,
  ttlSeconds: number,
  nowMs = Date.now(),
): Promise<IssuedChallenge> {
  if (!secret) throw new ApiError('internal', 'The house is missing its challenge secret.');
  const expires = Math.floor(nowMs / 1000) + ttlSeconds;
  const body = `v1.${purpose}.${difficulty}.${expires}.${randomHex(16)}`;
  const sig = toHex(await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(body)));
  return {
    challenge: `${body}.${sig}`,
    purpose,
    difficulty,
    expires_at: new Date(expires * 1000).toISOString(),
  };
}

export interface VerifiedChallenge {
  rand: string;
  expiresAt: string;
}

/**
 * Check signature, purpose, expiry, difficulty and the proof of work.
 * Pure: reads no database. Spending happens separately, in the caller's batch.
 */
export async function verifyChallenge(
  secret: string,
  challenge: unknown,
  solution: unknown,
  purpose: Purpose,
  minDifficulty: number,
  nowMs = Date.now(),
): Promise<VerifiedChallenge> {
  if (typeof challenge !== 'string' || challenge.length > 300) {
    throw new ApiError('bad_challenge', 'Send the challenge string exactly as /door/challenge gave it.', 'challenge');
  }
  if (typeof solution !== 'string' || !/^[\x20-\x7E]{1,64}$/.test(solution)) {
    throw new ApiError('invalid', 'The solution must be 1 to 64 printable ASCII characters.', 'solution');
  }
  const parts = challenge.split('.');
  if (parts.length !== 6 || parts[0] !== 'v1') {
    throw new ApiError('bad_challenge', 'That is not a challenge this house issued.', 'challenge');
  }
  const [, p, diffStr, expStr, rand, sigHex] = parts;
  const sig = fromHex(sigHex);
  if (!sig || sig.length !== 32 || !/^[0-9a-f]{32}$/.test(rand) || !/^\d{1,2}$/.test(diffStr) || !/^\d{1,12}$/.test(expStr)) {
    throw new ApiError('bad_challenge', 'That is not a challenge this house issued.', 'challenge');
  }
  const body = parts.slice(0, 5).join('.');
  const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), sig, enc.encode(body));
  if (!ok) throw new ApiError('bad_challenge', 'That is not a challenge this house issued.', 'challenge');
  if (p !== purpose) {
    throw new ApiError('bad_challenge', `This challenge is for "${p}", not "${purpose}".`, 'challenge');
  }
  const difficulty = Number(diffStr);
  if (difficulty < minDifficulty) {
    throw new ApiError('bad_challenge', 'Difficulty has been raised since this challenge was issued. Fetch a new one.', 'challenge');
  }
  const expires = Number(expStr);
  if (expires * 1000 <= nowMs) {
    throw new ApiError('challenge_expired', 'This challenge has expired. Fetch a new one.', 'challenge');
  }
  const hash = await sha256(`${challenge}:${solution}`);
  if (leadingZeroBits(hash) < difficulty) {
    throw new ApiError(
      'pow_insufficient',
      `sha256(challenge + ":" + solution) needs at least ${difficulty} leading zero bits.`,
      'solution',
    );
  }
  return { rand, expiresAt: new Date(expires * 1000).toISOString() };
}

export function spendStatement(db: D1Database, v: VerifiedChallenge): D1PreparedStatement {
  return db.prepare('INSERT INTO used_challenges (id, expires_at) VALUES (?1, ?2)').bind(v.rand, v.expiresAt);
}

/** Delete up to 200 spent challenges that expired more than a day ago. Best effort. */
export async function purgeUsedChallenges(db: D1Database, nowMs = Date.now()): Promise<void> {
  const cutoff = new Date(nowMs - 86_400_000).toISOString();
  try {
    await db
      .prepare('DELETE FROM used_challenges WHERE id IN (SELECT id FROM used_challenges WHERE expires_at < ?1 LIMIT 200)')
      .bind(cutoff)
      .run();
  } catch {
    // Housekeeping only; never fail a request over it.
  }
}

export function isUsedChallengeError(e: unknown): boolean {
  return /UNIQUE constraint failed: used_challenges\.id/i.test(e instanceof Error ? e.message : String(e));
}
