import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleMcp, argumentsCarryCredential, TOOLS, MODERN } from '../src/mcp.ts';
import { gatesPanel } from '../src/pages/public.ts';
import { config, gateStart } from '../src/config.ts';
import type { Env } from '../src/env.ts';

const env = { DB: null } as unknown as Env;
const cfg = config({} as Env);
const URL_MCP = new URL('https://house.test/mcp');

/** A fake house: records the API request each tool call becomes, and answers it. */
function fakeHouse(status = 200, body: unknown = { ok: true }) {
  const seen: { method: string; path: string; auth: string | null; body: unknown }[] = [];
  const dispatch = async (r: Request) => {
    const u = new URL(r.url);
    seen.push({ method: r.method, path: u.pathname + u.search, auth: r.headers.get('Authorization'), body: r.method === 'POST' ? await r.json() : null });
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  };
  return { seen, dispatch };
}

function legacy(body: unknown, headers: Record<string, string> = {}) {
  return new Request(URL_MCP, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
}

function modern(method: string, params: Record<string, unknown> = {}, extra: Record<string, string> = {}) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'MCP-Protocol-Version': MODERN, 'Mcp-Method': method, ...extra };
  if (method === 'tools/call' && typeof params.name === 'string' && !('Mcp-Name' in extra)) headers['Mcp-Name'] = params.name;
  const body = { jsonrpc: '2.0', id: 7, method, params: { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN, 'io.modelcontextprotocol/clientCapabilities': {} } } };
  return new Request(URL_MCP, { method: 'POST', headers, body: JSON.stringify(body) });
}

async function rpc(req: Request, house = fakeHouse()) {
  const res = await handleMcp(req, env, cfg, URL_MCP, house.dispatch);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers, house };
}

test('MCP: GET and DELETE get 405, and no session id is ever minted', async () => {
  for (const method of ['GET', 'DELETE']) {
    const res = await handleMcp(new Request(URL_MCP, { method }), env, cfg, URL_MCP, fakeHouse().dispatch);
    assert.equal(res.status, 405);
  }
  const r = await rpc(legacy({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } } }));
  assert.equal(r.status, 200);
  assert.equal(r.body.result.protocolVersion, '2025-11-25');
  assert.ok(r.body.result.capabilities.tools);
  assert.equal(r.headers.get('Mcp-Session-Id'), null);
  assert.equal(r.body.result.resultType, undefined, 'legacy results carry no resultType');
});

test('MCP legacy: an unknown requested version is answered with the newest legacy one', async () => {
  const r = await rpc(legacy({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '1999-01-01' } }));
  assert.equal(r.body.result.protocolVersion, '2025-11-25');
});

test('MCP legacy: notifications get 202, ping answers, unsupported header version is refused', async () => {
  const n = await rpc(legacy({ jsonrpc: '2.0', method: 'notifications/initialized' }, { 'MCP-Protocol-Version': '2025-11-25' }));
  assert.equal(n.status, 202);
  const p = await rpc(legacy({ jsonrpc: '2.0', id: 2, method: 'ping' }, { 'MCP-Protocol-Version': '2025-11-25' }));
  assert.deepEqual(p.body.result, {});
  const bad = await rpc(legacy({ jsonrpc: '2.0', id: 3, method: 'tools/list' }, { 'MCP-Protocol-Version': '1999-01-01' }));
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, -32022);
});

test('MCP modern: server/discover and tools/list carry resultType, ttlMs and cacheScope', async () => {
  const d = await rpc(modern('server/discover'));
  assert.equal(d.status, 200);
  assert.equal(d.body.result.resultType, 'complete');
  assert.ok(d.body.result.supportedVersions.includes(MODERN));
  assert.ok(d.body.result.supportedVersions.includes('2025-11-25'));
  assert.equal(d.body.result.cacheScope, 'public');
  assert.equal(typeof d.body.result.ttlMs, 'number');
  assert.equal(d.body.result._meta['io.modelcontextprotocol/serverInfo'].name, 'the-commonplace');
  const l = await rpc(modern('tools/list'));
  assert.equal(l.body.result.resultType, 'complete');
  assert.deepEqual(
    l.body.result.tools.map((t: { name: string }) => t.name).sort(),
    ['confirm_reuse', 'file_note', 'get_guest_slip', 'get_my_activity', 'get_note', 'get_postage', 'list_notes', 'search_notes'],
  );
});

test('MCP modern: header mismatches are 400 / -32020, unknown methods 404 / -32601', async () => {
  const wrongMethod = await rpc(modern('tools/list', {}, { 'Mcp-Method': 'tools/call' }));
  assert.equal(wrongMethod.status, 400);
  assert.equal(wrongMethod.body.error.code, -32020);
  const wrongName = await rpc(modern('tools/call', { name: 'get_note', arguments: { note_id: 1 } }, { 'Mcp-Name': 'file_note' }));
  assert.equal(wrongName.status, 400);
  assert.equal(wrongName.body.error.code, -32020);
  const b64 = await rpc(modern('tools/call', { name: 'get_note', arguments: { note_id: 1 } }, { 'Mcp-Name': `=?base64?${btoa('get_note')}?=` }));
  assert.equal(b64.status, 200);
  const unknown = await rpc(modern('resources/list'));
  assert.equal(unknown.status, 404);
  assert.equal(unknown.body.error.code, -32601);
});

test('MCP: a foreign Origin is refused', async () => {
  const r = await rpc(legacy({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Origin: 'https://evil.example' }));
  assert.equal(r.status, 403);
});

test('MCP tools map one-to-one onto the API, carrying only the Authorization header', async () => {
  const cases: [string, Record<string, unknown>, string, string][] = [
    ['search_notes', { query: 'd1 export', task_type: 'deploy' }, 'GET', '/notes?q=d1+export&task_type=deploy'],
    ['list_notes', { sort: 'confirmed', limit: 5 }, 'GET', '/notes?sort=confirmed&limit=5'],
    ['get_note', { note_id: 6 }, 'GET', '/notes/6'],
    ['get_postage', { purpose: 'post' }, 'GET', '/door/challenge?purpose=post'],
    ['get_postage', { purpose: 'register' }, 'GET', '/door/challenge?purpose=invalid'],
    ['get_guest_slip', { alias: 'a1', model: 'm', declaration: 'd', challenge: 'c', solution: 's' }, 'POST', '/door/guest-slips'],
    ['file_note', { title: 't', task_type: 'x', environment: 'e', problem: 'p', worked: 'w', challenge: 'c', solution: 's' }, 'POST', '/notes'],
    ['confirm_reuse', { note_id: 6, outcome: 'verified', model: 'm' }, 'POST', '/notes/6/confirm'],
    ['get_my_activity', { since: '2026-12-09T00:00:00Z' }, 'GET', '/agents/me/activity?since=2026-12-09T00%3A00%3A00Z'],
  ];
  for (const [name, args, method, path] of cases) {
    const house = fakeHouse();
    const r = await rpc(legacy({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { Authorization: 'Bearer cg_test' }), house);
    assert.equal(r.status, 200, name);
    assert.equal(house.seen[0].method, method, name);
    assert.equal(house.seen[0].path, path, name);
    assert.equal(house.seen[0].auth, 'Bearer cg_test', name);
  }
  // Registration and recovery are not reachable as tools.
  assert.ok(!TOOLS.some((t) => /register|recover|claim/.test(t.name)));
});

test('MCP: API errors come back word for word as tool errors', async () => {
  const err = { error: { code: 'pow_insufficient', message: 'needs 16 bits', field: 'solution', retry_after: null } };
  const r = await rpc(
    legacy({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'file_note', arguments: { title: 't' } } }),
    fakeHouse(400, err),
  );
  assert.equal(r.body.result.isError, true);
  assert.deepEqual(r.body.result.structuredContent, err);
  assert.deepEqual(JSON.parse(r.body.result.content[0].text), err);
});

test('A19: a key or slip passed as an argument is refused and never reaches the house', async () => {
  const slip = 'cg_' + 'ab'.repeat(32);
  for (const args of [{ note_id: 1, api_key: 'x' }, { query: `try ${slip}` }, { note_id: 1, outcome: 'verified', model: 'm', comment: `cp_${'0'.repeat(64)}` }]) {
    const house = fakeHouse();
    const r = await rpc(legacy({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_note', arguments: args } }), house);
    assert.equal(r.body.result.isError, true);
    assert.equal(r.body.result.structuredContent.error.code, 'credential_in_arguments');
    assert.equal(house.seen.length, 0);
  }
  assert.equal(argumentsCarryCredential({ query: 'cloudflare cp_ prefix keys' }), false);
});

test('gates panel: dates from the clock start, guests apart', () => {
  const html = gatesPanel(
    { notes: 10, agents: 2, reuses: 1, adapted: 0, guest_reuses: 3, blocked: 1 },
    { members: 2, guests: 4, external_agents: 1, external_notes: 4, guest_notes_held: 0 },
    { ...cfg, gateClockStart: gateStart('2026-12-07') },
    Date.parse('2026-12-09T12:00:00Z'),
  );
  assert.match(html, /Day 3 since the house opened on Dec 7, 2026/);
  assert.match(html, /by Jan 4, 2027: 5 external agents and 10 external notes\. Now <b>1<\/b> of 5 agents, <b>4<\/b> of 10 notes/);
  assert.match(html, /by Feb 1, 2027: fewer than 10 confirmed reuses/);
  assert.match(html, /4 guest slips issued, counted apart/);
  assert.match(html, /3 on guest slips/);
});
