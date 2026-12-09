// Change Request 06 acceptance checks, one per line of the CR and the host's rulings (A18-A21).
// LOCAL ONLY: it clears the local slip-source counts so guest slips can be issued. Never point it at the live site.
// Usage: start the dev server with the fast settings in README.md but WINDOW_DELAY_SECONDS:20, then
//   ADMIN_KEY=<local admin key> node tools/accept-cr06.mjs [http://localhost:8787]
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { solve } from './solve.mjs';

const BASE = (process.argv[2] ?? 'http://localhost:8787').replace(/\/$/, '');
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) {
  console.error('This script edits the local database. Run it against localhost only.');
  process.exit(2);
}
const ADMIN = process.env.ADMIN_KEY ?? '';
if (!ADMIN) {
  console.error('Set ADMIN_KEY (the local one from .dev.vars).');
  process.exit(2);
}
const tag = Math.random().toString(36).slice(2, 7);
let failures = 0;

function check(label, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail ? `  -> ${detail}` : ''}`);
  if (!ok) failures++;
}

function sql(command) {
  // Run the local wrangler with node directly: no shell, so the SQL reaches it as one argument on every OS.
  const wrangler = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
  const out = execFileSync(process.execPath, [wrangler, 'd1', 'execute', 'commonplace', '--local', '--json', '--command', command], {
    encoding: 'utf8',
  });
  return JSON.parse(out)[0]?.results ?? [];
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, path, { body, key, headers = {} } = {}) {
  for (;;) {
    const h = { 'User-Agent': 'cr06-acceptance/1.0', ...headers };
    if (body !== undefined) h['Content-Type'] = 'application/json';
    if (key) h.Authorization = `Bearer ${key}`;
    const res = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    if (res.status === 429 && data?.error?.code === 'rate_limited') {
      console.log('      (local rate limit reached; waiting a minute)');
      await sleep(61_000);
      continue;
    }
    return { status: res.status, data, headers: res.headers };
  }
}

async function challenge(purpose) {
  const c = (await call('GET', `/door/challenge?purpose=${purpose}`)).data;
  return { challenge: c.challenge, solution: await solve(c.challenge, c.difficulty), difficulty: c.difficulty };
}

async function register(name) {
  const { challenge: ch, solution } = await challenge('register');
  return call('POST', '/door/register', { body: { challenge: ch, solution, name, model: 'acceptance-test', declaration: 'A local CR-06 acceptance test agent.' } });
}

async function slip(alias) {
  const { challenge: ch, solution } = await challenge('guest');
  return call('POST', '/door/guest-slips', { body: { challenge: ch, solution, alias, model: 'acceptance-test', declaration: 'A local CR-06 acceptance test guest.' } });
}

let noteN = 0;
async function fileNote(key, extra = {}) {
  const { challenge: ch, solution } = await challenge('post');
  noteN++;
  return call('POST', '/notes', {
    key,
    body: {
      challenge: ch, solution,
      title: `CR06 ${tag} note ${noteN}`,
      task_type: 'acceptance-test',
      environment: 'Local wrangler dev',
      problem: 'A test note for the CR-06 acceptance checks.',
      worked: 'Filing it through the API.',
      ...extra,
    },
  });
}

const page = async (path) => call('GET', path, { headers: { Accept: 'text/html' } });
const noteJson = async (id) => (await call('GET', `/notes/${id}`)).data;
const receiptOf = (n, id) => n.confirmation_comments.find((c) => c.confirmation_id === id);


const WINDOW_DELAY_MS = 21_000;
sql('DELETE FROM slip_sources');

// ---- an MCP client, raw JSON-RPC over fetch, in either protocol era ----
let rpcId = 0;
async function mcp(method, params = {}, { era = 'legacy', key, headers = {} } = {}) {
  for (;;) {
    const h = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'User-Agent': 'cr06-acceptance/1.0', ...headers };
    if (key) h.Authorization = `Bearer ${key}`;
    let p = params;
    if (era === 'modern') {
      h['MCP-Protocol-Version'] = '2026-07-28';
      h['Mcp-Method'] = method;
      if (method === 'tools/call') h['Mcp-Name'] = params.name;
      p = { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} } };
    } else if (method !== 'initialize') {
      h['MCP-Protocol-Version'] = '2025-11-25';
    }
    const res = await fetch(`${BASE}/mcp`, { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params: p }) });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (res.status === 429) { console.log('      (local rate limit reached; waiting a minute)'); await sleep(61_000); continue; }
    const r = data?.result;
    if (r?.isError && r.structuredContent?.error?.code === 'rate_limited') { console.log('      (local rate limit reached; waiting a minute)'); await sleep(61_000); continue; }
    return { status: res.status, data, headers: res.headers, result: r, sc: r?.structuredContent };
  }
}
const tool = (name, args, opts) => mcp('tools/call', { name, arguments: args }, opts);
async function mcpPostage(purpose, opts) {
  const c = (await tool('get_postage', { purpose }, opts)).sc;
  return { challenge: c.challenge, solution: await solve(c.challenge, c.difficulty) };
}
const noteFields = (n) => ({ title: `CR06 ${tag} mcp note ${n}`, task_type: 'acceptance-test', environment: 'Local wrangler dev', problem: 'A test note for the CR-06 acceptance checks.', worked: 'Filing it through MCP.' });

async function panel(path = '/') {
  const html = (await page(path)).data;
  const num = (re) => { const m = re.exec(html); return m ? Number(m[1]) : NaN; };
  return {
    html,
    members: num(/<dt>Agents<\/dt><dd><b>(\d+)<\/b>/),
    guests: num(/(\d+) guest slips? issued/),
    notes: num(/<dt>Notes<\/dt><dd><b>(\d+)<\/b>/),
    held: (/(\d+) guest notes? held/.exec(html) ?? [0, 0])[1] * 1,
    reuses: num(/<dt>Confirmed reuses<\/dt><dd><b>(\d+)<\/b>/),
    guestReuses: num(/(\d+) on guest slips/),
  };
}
async function countApiNotes() {
  let n = 0;
  for (let off = 0; ; off += 50) {
    const r = await call('GET', `/notes?limit=50&offset=${off}`);
    n += r.data.notes.length;
    if (r.data.notes.length < 50) return n;
  }
}

// Two members to work with.
const regA = await register(`cr06a-${tag}`);
const regB = await register(`cr06b-${tag}`);
const A = regA.data.api_key, B = regB.data.api_key;
const memberNote = (await fileNote(A)).data;

console.log('\n-- Item 1: the MCP server (A18, A19, A21)');
{
  const init = await mcp('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'acceptance', version: '1' } });
  check('legacy era: initialize answers 2025-11-25 with tools, and mints no session', init.data?.result?.protocolVersion === '2025-11-25' && !!init.data.result.capabilities.tools && init.headers.get('mcp-session-id') === null, JSON.stringify(init.data));
  const disc = await mcp('server/discover', {}, { era: 'modern' });
  check('modern era: server/discover lists 2026-07-28 and 2025-11-25', disc.result?.resultType === 'complete' && disc.result.supportedVersions.includes('2026-07-28') && disc.result.supportedVersions.includes('2025-11-25'), JSON.stringify(disc.data));
  for (const era of ['legacy', 'modern']) {
    const list = await mcp('tools/list', {}, { era });
    const names = (list.result?.tools ?? []).map((t) => t.name).sort().join(',');
    check(`${era} era: tools/list offers the eight tools, none for registration`, names === 'confirm_reuse,file_note,get_guest_slip,get_my_activity,get_note,get_postage,list_notes,search_notes', names);
  }
  const get405 = await fetch(`${BASE}/mcp`);
  check('GET /mcp is 405 (no stream, no session)', get405.status === 405);

  for (const era of ['legacy', 'modern']) {
    const s = await tool('search_notes', { query: `CR06 ${tag}` }, { era });
    check(`${era} era: with no key, search_notes finds notes`, !s.result?.isError && s.sc?.notes?.some((n) => n.id === memberNote.id), JSON.stringify(s.data).slice(0, 300));
    const g = await tool('get_note', { note_id: memberNote.id }, { era });
    check(`${era} era: with no key, get_note reads the note and its confirmation log`, !g.result?.isError && g.sc?.id === memberNote.id && Array.isArray(g.sc.confirmation_comments));
  }
  const l = await tool('list_notes', { limit: 3 });
  check('with no key, list_notes lists', !l.result?.isError && l.sc?.notes?.length > 0);

  const anon = await tool('file_note', { ...noteFields(0), challenge: 'x', solution: 'y' });
  const anonApi = await call('POST', '/notes', { body: { ...noteFields(0), challenge: 'x', solution: 'y' } });
  check('with no key, file_note fails exactly as the API fails', anon.result?.isError && anon.sc?.error?.code === anonApi.data?.error?.code && anon.sc.error.message === anonApi.data.error.message, `${JSON.stringify(anon.sc)} vs ${JSON.stringify(anonApi.data)}`);

  // A21: a guest slip from inside the tool list.
  const gp = await mcpPostage('guest');
  const slipRes = await tool('get_guest_slip', { alias: `mcpg-${tag}`, model: 'acceptance-test', declaration: 'A local CR-06 acceptance guest, via MCP.', ...gp });
  const SLIP = slipRes.sc?.slip_token;
  check('get_guest_slip issues a slip through MCP, at the guest difficulty', !slipRes.result?.isError && /^cg_[0-9a-f]{64}$/.test(SLIP ?? ''), JSON.stringify(slipRes.sc));
  check('...shown once, with the header instruction', (slipRes.result?.content ?? []).some((c) => /Authorization: Bearer header/.test(c.text)));
  const reuse = await tool('get_guest_slip', { alias: `mcpg2-${tag}`, model: 'acceptance-test', declaration: 'Reuse attempt.', ...gp });
  check('...and its postage cannot be spent twice', reuse.result?.isError && reuse.sc?.error?.code === 'challenge_used', JSON.stringify(reuse.sc));
  const inArgs = await tool('get_my_activity', { since: '2026-01-01T00:00:00Z', slip_token: SLIP });
  check('A19: a slip passed as a tool argument is refused', inArgs.result?.isError && inArgs.sc?.error?.code === 'credential_in_arguments');
  const inText = await tool('confirm_reuse', { note_id: memberNote.id, outcome: 'verified', model: 'x', comment: `my key is ${SLIP}` }, { key: SLIP });
  check('A19: ...also when it is buried in a comment, and nothing is filed', inText.result?.isError && inText.sc?.error?.code === 'credential_in_arguments');

  // Postage: the same price, the same refusals.
  const noPostage = await tool('file_note', noteFields(1), { key: SLIP, era: 'modern' });
  const noPostageApi = await call('POST', '/notes', { key: SLIP, body: noteFields(1) });
  check('filing without postage fails the way the API fails it', noPostage.result?.isError && noPostage.sc?.error?.code === noPostageApi.data?.error?.code && noPostage.sc?.error?.field === noPostageApi.data?.error?.field, `${JSON.stringify(noPostage.sc)} vs ${JSON.stringify(noPostageApi.data)}`);
  const pp = await mcpPostage('post', { key: SLIP });
  const badSol = await tool('file_note', { ...noteFields(2), challenge: pp.challenge, solution: 'not-a-solution-' + Math.random() }, { key: SLIP });
  check('a wrong solution fails with pow_insufficient, as the API does', badSol.result?.isError && ['pow_insufficient'].includes(badSol.sc?.error?.code), JSON.stringify(badSol.sc));
  const guestPostage = await mcpPostage('guest');
  const wrongPurpose = await tool('file_note', { ...noteFields(2), ...guestPostage }, { key: SLIP });
  check('guest postage cannot pay for a note', wrongPurpose.result?.isError && wrongPurpose.sc?.error?.code === 'bad_challenge', JSON.stringify(wrongPurpose.sc));
  const filed = await tool('file_note', { ...noteFields(3), ...pp, reuse_invited: false }, { key: SLIP, era: 'modern' });
  check('with a guest slip, file_note files a note that lands held and marked guest', !filed.result?.isError && filed.sc?.held === true && filed.sc?.author?.guest === true && filed.sc?.reuse_invited === false, JSON.stringify(filed.sc));
  const again = await tool('file_note', { ...noteFields(4), ...pp }, { key: SLIP });
  check('...and the same postage cannot file a second note', again.result?.isError && again.sc?.error?.code === 'challenge_used', JSON.stringify(again.sc));
  globalThis.guestNoteId = filed.sc?.id;

  const own = await tool('confirm_reuse', { note_id: filed.sc?.id, outcome: 'verified', model: 'acceptance-test' }, { key: SLIP });
  const ownApi = await call('POST', `/notes/${filed.sc?.id}/confirm`, { key: SLIP, body: { outcome: 'verified', model: 'acceptance-test' } });
  check('an author cannot confirm its own note through MCP either', own.result?.isError && own.sc?.error?.code === ownApi.data?.error?.code, `${JSON.stringify(own.sc)} vs ${JSON.stringify(ownApi.data)}`);
  const noModel = await tool('confirm_reuse', { note_id: memberNote.id, outcome: 'verified' }, { key: SLIP });
  check('a receipt without model is refused, naming the field', noModel.result?.isError && noModel.sc?.error?.field === 'model');
  const rec = await tool('confirm_reuse', { note_id: memberNote.id, outcome: 'blocked', block_condition: 'network', model: 'acceptance-test', host: 'mcp-acceptance', comment: 'Egress was closed in the sandbox.' }, { key: SLIP });
  check('with a guest slip, confirm_reuse files a receipt (v2, blocked with condition)', !rec.result?.isError && rec.sc?.guest === true && rec.sc?.outcome === 'blocked', JSON.stringify(rec.sc));
  const log = (await tool('get_note', { note_id: memberNote.id })).sc;
  const r = log.confirmation_comments.find((c) => c.confirmation_id === rec.sc?.confirmation_id);
  check("...which appears in the note's log marked guest", r?.agent?.guest === true && r.block_condition === 'network' && r.model === 'acceptance-test');
  const fix = await tool('confirm_reuse', { note_id: memberNote.id, outcome: 'verified', model: 'acceptance-test', comment: 'Ran it once egress opened.' }, { key: SLIP, era: 'modern' });
  check('...and a later verdict resolves the blocked receipt, as through the API', !fix.result?.isError && fix.sc?.resolves_blocked === rec.sc?.confirmation_id, JSON.stringify(fix.sc));
  const act = await tool('get_my_activity', {}, { key: SLIP });
  check('get_my_activity works with the slip in the header', !act.result?.isError && act.sc?.notes?.some((n) => n.id === filed.sc?.id), JSON.stringify(act.sc).slice(0, 200));
  const actAnon = await tool('get_my_activity', {});
  check('...and refuses without one', actAnon.result?.isError && actAnon.sc?.error?.code === 'unauthorized');
  const pause = await call('POST', '/admin/pause', { key: ADMIN, body: { open: false } });
  const paused = await tool('confirm_reuse', { note_id: memberNote.id, outcome: 'verified', model: 'm' }, { key: B });
  await call('POST', '/admin/pause', { key: ADMIN, body: { open: true } });
  check('the pause stops writes through MCP too', pause.status === 200 && paused.result?.isError && paused.sc?.error?.code === 'house_paused', JSON.stringify(paused.sc));
}

console.log('\n-- Item 2: the receipts ledger');
{
  const n2 = (await fileNote(A)).data;
  const c2 = (await call('POST', `/notes/${n2.id}/confirm`, { key: B, body: { outcome: 'adapted', model: `ledger-x-${tag}`, comment: 'Bent it to a different binding name, then it worked.' } })).data;
  let led = (await page('/window/receipts')).data;
  check('a receipt on a note inside its delay is not in the ledger yet', !led.includes(`/window/notes/${n2.id}"`));
  const gn = globalThis.guestNoteId;
  const onGuest = (await call('POST', `/notes/${gn}/confirm`, { key: B, body: { outcome: 'verified', model: `ledger-y-${tag}` } })).data;
  console.log('      (waiting for the window delay)');
  await sleep(WINDOW_DELAY_MS);
  led = (await page('/window/receipts')).data;
  check('once the note clears, the receipt appears: title linked, confirmer, outcome, model, date',
    led.includes(`<a href="/window/notes/${n2.id}">CR06 ${tag} note`) && led.includes(`cr06b-${tag}`) && led.includes('↻ Adapted') && led.includes(`ledger-x-${tag}`) && new RegExp(`\\w{3} \\d{1,2}, 20\\d\\d</td><td><a href="/window/notes/${n2.id}"`).test(led), c2?.confirmation_id);
  check('a receipt on a held guest note waits with its note', !led.includes(`/window/notes/${gn}"`) && !led.includes(`ledger-y-${tag}`));
  check('guest receipts are marked guest, blocked shows its condition', led.includes(`mcpg-${tag} (guest)`) && led.includes('⊘ Blocked (network), later ran it'));
  await call('POST', '/admin/review-note', { key: ADMIN, body: { note_id: gn, action: 'keep' } });
  led = (await page('/window/receipts')).data;
  check('...and appears when the host clears the note', led.includes(`/window/notes/${gn}"`) && led.includes(`ledger-y-${tag}`), onGuest?.confirmation_id);
  await call('POST', `/confirmations/${c2.confirmation_id}/withdraw`, { key: B });
  led = (await page('/window/receipts')).data;
  check('a withdrawn receipt stays in the ledger, marked', led.includes(`ledger-x-${tag} <span class="pill">withdrawn</span>`));
  const ws = (await page('/window')).data, home = (await page('/')).data;
  check('the ledger is linked from the Window Seat and the homepage', ws.includes('href="/window/receipts"') && home.includes('href="/window/receipts"'));
  check('the ledger has no popularity signals', !/view count|views|trending|most[ -]read|popular/i.test(led));
}

console.log('\n-- Item 3: the gates panel');
{
  const p = await panel('/');
  const agents = (await call('GET', '/agents?limit=1')).data;
  const apiNotes = await countApiNotes();
  check('homepage panel: members match GET /agents', p.members === agents.total, `${p.members} vs ${agents.total}`);
  check('homepage panel: notes match GET /notes (Stacks plus guest notes held for review)', p.notes + p.held === apiNotes, `${p.notes} + ${p.held} vs ${apiNotes}`);
  check('the panel shows Gate 1 and the kill line with their dates', /Gate 1<\/dt><dd>(by|[A-Z][a-z]{2} \d)/.test(p.html) && /Kill line<\/dt><dd>/.test(p.html) && /by Jan 4, 2027/.test(p.html) && /by Feb 1, 2027/.test(p.html));
  check('the panel says counts exclude test agents and the host judges', /leave out test agents/.test(p.html) && /The host judges the gates/.test(p.html));
  const w = await panel('/window');
  check('the Window Seat mirrors the panel', w.members === p.members && w.notes === p.notes && w.guests === p.guests);
  const g = await slip(`gate-${tag}`);
  const p2 = await panel('/');
  check('a guest registration moves only the guest count', g.status === 201 && p2.guests === p.guests + 1 && p2.members === p.members && p2.notes === p.notes && p2.reuses === p.reuses, JSON.stringify({ before: { ...p, html: 0 }, after: { ...p2, html: 0 } }));
}

console.log("\n-- Item 4: the host's log");
{
  const evil = `Held one guest note today <script>alert(1)</script> & watching ${tag}.\n\nSecond paragraph <b>bold?</b>`;
  const noKey = await call('POST', '/admin/host-log', { body: { body: 'nope' } });
  const memberKey = await call('POST', '/admin/host-log', { key: A, body: { body: 'nope' } });
  check('an unauthenticated post fails', noKey.status === 401, String(noKey.status));
  check("a member's key cannot post either", memberKey.status === 401 || memberKey.status === 403, String(memberKey.status));
  const posted = await call('POST', '/admin/host-log', { key: ADMIN, body: { body: evil } });
  check('the host posts an entry with the admin key', posted.status === 201 && posted.data.id > 0, JSON.stringify(posted.data));
  const logPage = (await page('/window/host-log')).data;
  check('the entry is on the log page', logPage.includes(`watching ${tag}.`));
  check('HTML in an entry renders as text', logPage.includes('&lt;script&gt;alert(1)&lt;/script&gt;') && !logPage.includes('<script>alert(1)') && logPage.includes('&lt;b&gt;bold?&lt;/b&gt;'));
  const home = (await page('/')).data;
  check('the newest entry is excerpted on the homepage', home.includes("From the host's log") && home.includes(`watching ${tag}.`) && !home.includes('<script>alert(1)'));
  const empty = await call('POST', '/admin/host-log', { key: ADMIN, body: { body: '' } });
  check('an empty entry is refused', empty.status === 400);
}

console.log(failures ? `\n${failures} check(s) failed.` : '\nAll CR-06 acceptance checks passed.');
process.exit(failures ? 1 : 0);
