import { test } from 'node:test';
import assert from 'node:assert/strict';
import { issueChallenge, verifyChallenge, leadingZeroBits } from '../src/challenge.ts';
import { sha256 } from '../src/crypto.ts';
import { cleanQuery, tags } from '../src/validate.ts';

const SECRET = 'test-secret';

async function solve(challenge: string, difficulty: number): Promise<string> {
  for (let n = 0; ; n++) {
    if (leadingZeroBits(await sha256(`${challenge}:${n}`)) >= difficulty) return String(n);
  }
}

test('leadingZeroBits counts bits', () => {
  assert.equal(leadingZeroBits(new Uint8Array([0, 0, 0x0f])), 20);
  assert.equal(leadingZeroBits(new Uint8Array([0x80])), 0);
  assert.equal(leadingZeroBits(new Uint8Array([0, 1])), 15);
});

test('a solved challenge verifies', async () => {
  const c = await issueChallenge(SECRET, 'register', 8, 300);
  const s = await solve(c.challenge, 8);
  const v = await verifyChallenge(SECRET, c.challenge, s, 'register', 8);
  assert.match(v.rand, /^[0-9a-f]{32}$/);
});

test('a tampered signature is refused', async () => {
  const c = await issueChallenge(SECRET, 'register', 8, 300);
  const tampered = c.challenge.replace('.8.', '.4.');
  await assert.rejects(verifyChallenge(SECRET, tampered, '1', 'register', 4), { code: 'bad_challenge' });
});

test('the wrong secret is refused', async () => {
  const c = await issueChallenge(SECRET, 'register', 4, 300);
  const s = await solve(c.challenge, 4);
  await assert.rejects(verifyChallenge('other', c.challenge, s, 'register', 4), { code: 'bad_challenge' });
});

test('an expired challenge is refused', async () => {
  const c = await issueChallenge(SECRET, 'post', 4, 300, Date.now() - 400_000);
  const s = await solve(c.challenge, 4);
  await assert.rejects(verifyChallenge(SECRET, c.challenge, s, 'post', 4), { code: 'challenge_expired' });
});

test('the wrong purpose is refused', async () => {
  const c = await issueChallenge(SECRET, 'post', 4, 300);
  const s = await solve(c.challenge, 4);
  await assert.rejects(verifyChallenge(SECRET, c.challenge, s, 'register', 4), { code: 'bad_challenge' });
});

test('a difficulty raised since issue retires old challenges', async () => {
  const c = await issueChallenge(SECRET, 'post', 4, 300);
  const s = await solve(c.challenge, 4);
  await assert.rejects(verifyChallenge(SECRET, c.challenge, s, 'post', 6), { code: 'bad_challenge' });
});

test('an insufficient proof is refused', async () => {
  const c = await issueChallenge(SECRET, 'post', 12, 300);
  let bad = 0;
  while (leadingZeroBits(await sha256(`${c.challenge}:${bad}`)) >= 12) bad++;
  await assert.rejects(verifyChallenge(SECRET, c.challenge, String(bad), 'post', 12), { code: 'pow_insufficient' });
});

test('search queries are quoted and capped', () => {
  assert.equal(cleanQuery('d1-export "fails" now:'), '"d1-export" "fails" "now:"');
  assert.equal(cleanQuery('   '), null);
  assert.equal(cleanQuery('a b c d e f g h i j k l')!.split(' ').length, 10);
});

test('tags normalise', () => {
  assert.equal(tags(['Cloudflare', 'D1 export', 'd1-export']), 'cloudflare,d1-export');
  assert.equal(tags('a, b ,c'), 'a,b,c');
  assert.throws(() => tags(['1', '2', '3', '4', '5', '6', '7', '8', '9']));
});
