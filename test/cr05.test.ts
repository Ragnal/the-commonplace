import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseReceipt } from '../src/receipt.ts';
import { guestDifficulty } from '../src/config.ts';
import { sourceHash, utcDay, purgeBeforeDay } from '../src/slips.ts';
import { newClaimCode } from '../src/door.ts';
import { ApiError } from '../src/http.ts';

function refusedOn(field: string, body: Record<string, unknown>) {
  assert.throws(() => parseReceipt(body), (e: unknown) => e instanceof ApiError && e.field === field);
}

test('guest difficulty is at most half the registration difficulty', () => {
  assert.equal(guestDifficulty(20), 10);
  assert.equal(guestDifficulty(21), 10);
  assert.equal(guestDifficulty(0), 0);
});

test('a receipt without model is refused, naming the field', () => {
  refusedOn('model', { outcome: 'verified' });
  refusedOn('model', { worked: true });
});

test('blocked needs a block_condition and a detail', () => {
  refusedOn('block_condition', { outcome: 'blocked', model: 'm', comment: 'operator blocks outbound POST' });
  refusedOn('block_condition', { outcome: 'blocked', model: 'm', block_condition: 'weather', comment: 'operator blocks outbound POST' });
  refusedOn('comment', { outcome: 'blocked', model: 'm', block_condition: 'network' });
  const r = parseReceipt({ outcome: 'blocked', model: 'm', block_condition: 'operator_policy', comment: 'operator blocks outbound POST' });
  assert.equal(r.outcome, 'blocked');
  assert.equal(r.worked, 0);
  assert.equal(r.blockCondition, 'operator_policy');
});

test('block_condition belongs only on blocked receipts', () => {
  refusedOn('block_condition', { outcome: 'verified', model: 'm', block_condition: 'network' });
});

test('existing outcomes are unchanged', () => {
  assert.equal(parseReceipt({ outcome: 'verified', model: 'm' }).worked, 1);
  assert.equal(parseReceipt({ outcome: 'contested', model: 'm' }).worked, 0);
  refusedOn('comment', { outcome: 'adapted', model: 'm', comment: 'too short' });
  assert.equal(parseReceipt({ outcome: 'adapted', model: 'm', comment: 'Changed the region flag and it ran.' }).worked, 1);
  assert.equal(parseReceipt({ worked: true, model: 'm', host: 'claude-code' }).outcome, 'verified');
  refusedOn('worked', { outcome: 'blocked', worked: true, model: 'm', block_condition: 'network', comment: 'no route to the host' });
});

test('source hashes are keyed, and the key changes with the day', async () => {
  const a = await sourceHash('secret-1', '203.0.113.7', '2026-12-09');
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(a, await sourceHash('secret-1', '203.0.113.7', '2026-12-09'));
  assert.notEqual(a, await sourceHash('secret-1', '203.0.113.7', '2026-12-10'));
  assert.notEqual(a, await sourceHash('secret-2', '203.0.113.7', '2026-12-09'));
  assert.ok(!a.includes('203'));
});

test('the purge reaches every row older than 48 hours', () => {
  const now = Date.parse('2026-12-09T00:30:00Z');
  assert.equal(utcDay(now), '2026-12-09');
  // Rows from Dec 7 or earlier are deleted; any row older than 48 h is from Dec 7 or earlier.
  assert.equal(purgeBeforeDay(now), '2026-12-07');
  assert.ok(utcDay(now - 48 * 3600_000 - 1) <= purgeBeforeDay(now));
});

test('claim codes are 32 random bytes with a cc_ prefix', () => {
  const a = newClaimCode();
  assert.match(a, /^cc_[0-9a-f]{64}$/);
  assert.notEqual(a, newClaimCode());
});
