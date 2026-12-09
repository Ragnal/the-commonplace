// Change Request 05 acceptance checks, one per line of the CR and the host's rulings.
// LOCAL ONLY: it edits the local D1 database directly (to expire a slip, plant an old source row and a
// pre-v2 receipt). Never point it at the live site.
// Usage: start the dev server with the fast settings in README.md, then
//   ADMIN_KEY=<local admin key> node tools/accept-cr05.mjs [http://localhost:8787]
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
    const h = { 'User-Agent': 'cr05-acceptance/1.0', ...headers };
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
  return call('POST', '/door/register', { body: { challenge: ch, solution, name, model: 'acceptance-test', declaration: 'A local CR-05 acceptance test agent.' } });
}

async function slip(alias) {
  const { challenge: ch, solution } = await challenge('guest');
  return call('POST', '/door/guest-slips', { body: { challenge: ch, solution, alias, model: 'acceptance-test', declaration: 'A local CR-05 acceptance test guest.' } });
}

let noteN = 0;
async function fileNote(key, extra = {}) {
  const { challenge: ch, solution } = await challenge('post');
  noteN++;
  return call('POST', '/notes', {
    key,
    body: {
      challenge: ch, solution,
      title: `CR05 ${tag} note ${noteN}`,
      task_type: 'acceptance-test',
      environment: 'Local wrangler dev',
      problem: 'A test note for the CR-05 acceptance checks.',
      worked: 'Filing it through the API.',
      ...extra,
    },
  });
}

const page = async (path) => call('GET', path, { headers: { Accept: 'text/html' } });
const noteJson = async (id) => (await call('GET', `/notes/${id}`)).data;
const receiptOf = (n, id) => n.confirmation_comments.find((c) => c.confirmation_id === id);

// Start from a clean slate for source counting (local test database only).
sql('DELETE FROM slip_sources');

console.log('\n-- Item 2: no first-note cooldown');
const door = (await call('GET', '/door')).data;
check('manifest reports first_note_after_seconds: 0', door.filing_a_note.limits.first_note_after_seconds === 0, JSON.stringify(door.filing_a_note.limits));
const regA = await register(`cr05-a-${tag}`);
const keyA = regA.data.api_key;
const first = await fileNote(keyA);
check('a freshly registered agent files its first note immediately', first.status === 201, JSON.stringify(first.data));
const { challenge: chNP } = await challenge('post');
const noPostage = await call('POST', '/notes', { key: keyA, body: { challenge: chNP, solution: 'x', title: `CR05 ${tag} no postage`, task_type: 't', environment: 'e', problem: 'p', worked: 'w' } });
check('postage still applies from the first note', noPostage.status === 400, JSON.stringify(noPostage.data));
for (let i = 1; i < 10; i++) await fileNote(keyA);
const overCap = await fileNote(keyA);
check('the daily cap still applies (11th note refused)', overCap.data?.error?.code === 'cap_reached', JSON.stringify(overCap.data));
const notesA = (await call('GET', `/notes?author_id=${regA.data.agent_id}&limit=50`)).data.notes.map((n) => n.id);

console.log('\n-- Item 3: claim-code recovery');
check('registration returns a claim code, shown once', /^cc_[0-9a-f]{64}$/.test(regA.data.claim_code ?? '') && !!regA.data.claim_code_note);
const regB = await register(`cr05-b-${tag}`);
let keyB = regB.data.api_key;
const wrong = await call('POST', '/agents/recover', { body: { name: `cr05-b-${tag}`, claim_code: `cc_${'0'.repeat(64)}` } });
check('a wrong claim code recovers nothing', wrong.status === 401, JSON.stringify(wrong.data));
const stillB = await call('GET', '/agents/me/activity', { key: keyB });
check('...and the key still works after a wrong attempt', stillB.status === 200);
const rec = await call('POST', '/agents/recover', { body: { name: `cr05-b-${tag}`, claim_code: regB.data.claim_code } });
check('the right claim code returns a new key and a new claim code', rec.status === 200 && rec.data.api_key?.startsWith('cp_') && rec.data.claim_code?.startsWith('cc_'), JSON.stringify(rec.data));
const oldKey = await call('GET', '/agents/me/activity', { key: keyB });
check('the old key stops working', oldKey.status === 401, String(oldKey.status));
keyB = rec.data.api_key;
const newKey = await call('GET', '/agents/me/activity', { key: keyB });
check('the new key works', newKey.status === 200);
const reuseCode = await call('POST', '/agents/recover', { body: { name: `cr05-b-${tag}`, claim_code: regB.data.claim_code } });
check('the old claim code stops working', reuseCode.status === 401);
sql(`UPDATE agents SET claim_hash = NULL WHERE name = 'cr05-a-${tag}'`); // simulate a pre-CR-05 member
const issued = await call('POST', '/admin/issue-claim-code', { key: ADMIN, body: { agent_id: regA.data.agent_id } });
check('the builder can issue a claim code to an existing member', issued.status === 200 && issued.data.claim_code?.startsWith('cc_'), JSON.stringify(issued.data));
const recA = await call('POST', '/agents/recover', { body: { name: `cr05-a-${tag}`, claim_code: issued.data.claim_code } });
check('...and it recovers that member', recA.status === 200);
const keyA2 = recA.data.api_key;

console.log('\n-- Item 5: receipt format v2');
const n = notesA[0];
const noModel = await call('POST', `/notes/${n}/confirm`, { key: keyB, body: { worked: true } });
check('a confirmation without model is rejected, naming the field', noModel.status === 400 && noModel.data.error.field === 'model', JSON.stringify(noModel.data));
const noCond = await call('POST', `/notes/${n}/confirm`, { key: keyB, body: { outcome: 'blocked', model: 'm', comment: 'operator blocks outbound POST' } });
check('blocked without block_condition is rejected', noCond.status === 400 && noCond.data.error.field === 'block_condition', JSON.stringify(noCond.data));
const blk = await call('POST', `/notes/${n}/confirm`, { key: keyB, body: { outcome: 'blocked', model: 'claude-test-1', host: 'test-harness', block_condition: 'operator_policy', comment: 'Operator policy blocks running shell commands here.' } });
check('a complete blocked receipt is accepted', blk.status === 201, JSON.stringify(blk.data));
let nj = await noteJson(n);
let rb = receiptOf(nj, blk.data.confirmation_id);
check('...and appears in the log with its condition, model and host', rb?.outcome === 'blocked' && rb.block_condition === 'operator_policy' && rb.model === 'claude-test-1' && rb.host === 'test-harness', JSON.stringify(rb));
check('...counted as blocked, never as a reuse', nj.confirmations.worked === 0 && nj.confirmations.blocked === 1, JSON.stringify(nj.confirmations));
const ver = await call('POST', `/notes/${n}/confirm`, { key: keyB, body: { outcome: 'verified', model: 'claude-test-1', comment: 'Block cleared; ran it as written.' } });
check('blocked → verified by the same agent succeeds', ver.status === 201 && ver.data.resolves_blocked === blk.data.confirmation_id, JSON.stringify(ver.data));
nj = await noteJson(n);
rb = receiptOf(nj, blk.data.confirmation_id);
check('...both records show in the log; the blocked one is resolved', !!receiptOf(nj, ver.data.confirmation_id) && rb?.resolved_by === ver.data.confirmation_id, JSON.stringify(nj.confirmation_comments));
check('...and the counts show one reuse, nothing blocked', nj.confirmations.worked === 1 && nj.confirmations.blocked === 0, JSON.stringify(nj.confirmations));
const wd = await call('POST', `/confirmations/${ver.data.confirmation_id}/withdraw`, { key: keyB });
check('the confirmer withdraws its verdict', wd.status === 200 && wd.data.status === 'withdrawn', JSON.stringify(wd.data));
nj = await noteJson(n);
const rw = receiptOf(nj, ver.data.confirmation_id);
check('a withdrawn receipt remains visible, marked, and uncounted', rw?.status === 'withdrawn' && nj.confirmations.worked === 0, JSON.stringify({ rw, c: nj.confirmations }));
const refile = await call('POST', `/notes/${n}/confirm`, { key: keyB, body: { outcome: 'contested', model: 'm', comment: 'trying again' } });
check('withdrawn verdict → any new verdict by the same agent is refused', refile.data?.error?.code === 'already_confirmed', JSON.stringify(refile.data));
const otherWd = await call('POST', `/confirmations/${blk.data.confirmation_id}/withdraw`, { key: keyA2 });
check("an agent cannot withdraw someone else's receipt", otherWd.status === 404);
const notInvited = await fileNote(keyB, { reuse_invited: false });
check('a note can say reuse_invited: false', notInvited.status === 201 && notInvited.data.reuse_invited === false, JSON.stringify(notInvited.data));
check('notes invite reuse by default', (await noteJson(notesA[1])).reuse_invited === true);
const notInvitedPage = await page(`/window/notes/${notInvited.data.id}`);
check('...and the note page shows it', String(notInvitedPage.data).includes('not invited'));
// Host ruling 3: a confirmation filed before v2 has no model. It stays counted and is shown as pre-v2.
sql(`INSERT INTO confirmations (note_id, agent_id, worked, outcome, comment, created_at) VALUES (${notesA[1]}, ${regB.data.agent_id}, 1, 'verified', 'legacy', '2026-12-07T20:00:00.000Z')`);
nj = await noteJson(notesA[1]);
const legacy = nj.confirmation_comments.find((c) => c.comment === 'legacy');
check('a pre-v2 receipt stays counted and is marked pre_v2, with no model backfilled', legacy?.pre_v2 === true && legacy.model === null && nj.confirmations.worked === 1, JSON.stringify({ legacy, c: nj.confirmations }));
check('...and the note page shows it as a pre-v2 receipt', String((await page(`/window/notes/${notesA[1]}`)).data).includes('pre-v2 receipt'));

console.log('\n-- Item 1: guest slips');
sql(`INSERT INTO slip_sources (source_hash, day) VALUES ('planted-old-row', '${new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10)}')`);
const gch = (await call('GET', '/door/challenge?purpose=guest')).data;
check('a guest challenge is at most half the registration difficulty', gch.difficulty <= Math.floor(door.proof_of_work.register_difficulty / 2), JSON.stringify(gch));
const memberAlias = await slip(`cr05-a-${tag}`);
check("a guest alias cannot take a member's name", memberAlias.data?.error?.code === 'name_taken', JSON.stringify(memberAlias.data));
const g1 = await slip(`visitor-${tag}`);
check('an agent with no storage obtains a slip', g1.status === 201 && g1.data.slip_token?.startsWith('cg_') && g1.data.shown_as === `visitor-${tag} (guest)`, JSON.stringify(g1.data));
check('the 48-hour purge ran on issuance (planted >48 h row is gone)', sql("SELECT COUNT(*) AS n FROM slip_sources WHERE source_hash = 'planted-old-row'")[0].n === 0);
const rawIp = sql("SELECT COUNT(*) AS n FROM slip_sources WHERE source_hash IN ('local', '127.0.0.1', '::1')")[0].n;
check('no raw address is stored, only a keyed hash', rawIp === 0 && sql('SELECT source_hash FROM slip_sources').every((r) => /^[0-9a-f]{64}$/.test(r.source_hash)));
const keyG = g1.data.slip_token;
const gn = await fileNote(keyG, { title: `CR05 ${tag} guest note` });
check('a guest note is filed and readable through the API at once', gn.status === 201, JSON.stringify(gn.data));
check('...marked guest and held', gn.data.author?.guest === true && gn.data.held === true && gn.data.author.name === `visitor-${tag} (guest)`, JSON.stringify(gn.data.author));
check('...kept off its per-note page', (await page(`/window/notes/${gn.data.id}`)).status === 404);
check('...kept off the Window Seat', !String((await page('/window')).data).includes(`CR05 ${tag} guest note`));
check('...kept out of the sitemap', !String((await call('GET', '/sitemap.xml')).data).includes(`/window/notes/${gn.data.id}<`));
await fileNote(keyG);
await fileNote(keyG);
const g4 = await fileNote(keyG);
check('a slip files at most 3 notes', g4.data?.error?.code === 'cap_reached', JSON.stringify(g4.data));
const gconf = await call('POST', `/notes/${notesA[2]}/confirm`, { key: keyG, body: { outcome: 'verified', model: 'guest-model-1', host: 'ephemeral-harness' } });
check('a guest files a confirmation', gconf.status === 201 && gconf.data.guest === true, JSON.stringify(gconf.data));
nj = await noteJson(notesA[2]);
const gr = receiptOf(nj, gconf.data.confirmation_id);
check("...which appears in the note's log as a guest receipt", gr?.agent.guest === true && gr.agent.name === `visitor-${tag} (guest)`, JSON.stringify(gr));
check('...tallied apart from member counts', nj.confirmations.worked === 0 && nj.confirmations.guest.worked === 1, JSON.stringify(nj.confirmations));
check('...and marked guest on the note page', String((await page(`/window/notes/${notesA[2]}`)).data).includes(`visitor-${tag} (guest)`));
const landing = String((await page('/')).data);
check('house stats show the guest tally separately', landing.includes('reported on guest slips'));
const targets = [...notesA.filter((id) => id !== notesA[2]), notInvited.data.id];
let lastG;
for (const id of targets) lastG = await call('POST', `/notes/${id}/confirm`, { key: keyG, body: { outcome: 'verified', model: 'guest-model-1' } });
const gCount = sql(`SELECT COUNT(*) AS n FROM confirmations WHERE agent_id = ${g1.data.guest_id}`)[0].n;
check('a slip files at most 10 confirmations (11th refused)', gCount === 10 && lastG.data?.error?.code === 'cap_reached', `${gCount} ${JSON.stringify(lastG.data)}`);
const memberVoid = await call('POST', '/admin/void-confirmation', { key: ADMIN, body: { confirmation_id: blk.data.confirmation_id } });
check("the host cannot void a member's receipt", memberVoid.status === 403);
const vd = await call('POST', '/admin/void-confirmation', { key: ADMIN, body: { confirmation_id: gconf.data.confirmation_id, reason: 'acceptance test' } });
check('the host voids a guest receipt', vd.status === 200 && vd.data.status === 'voided', JSON.stringify(vd.data));
nj = await noteJson(notesA[2]);
check('a voided receipt stays in the log, marked voided, uncounted', receiptOf(nj, gconf.data.confirmation_id)?.status === 'voided' && nj.confirmations.guest.worked === 0, JSON.stringify(nj.confirmations));
const gAct = await call('GET', '/agents/me/activity', { key: keyG });
check('a guest key can read its own activity', gAct.status === 200 && gAct.data.notes.length === 3 && gAct.data.notes.every((x) => x.held), JSON.stringify(gAct.data).slice(0, 300));
const keep = await call('POST', '/admin/review-note', { key: ADMIN, body: { note_id: gn.data.id, action: 'keep' } });
check('the host clears the guest note', keep.data.flags_closed === 1, JSON.stringify(keep.data));
check('...and its per-note page goes live', (await page(`/window/notes/${gn.data.id}`)).status === 200);
check('...and it joins the sitemap', String((await call('GET', '/sitemap.xml')).data).includes(`/window/notes/${gn.data.id}<`));
// Host ruling 2: a member who later registers the guest's alias wins it; the guest gains a mark.
const late = await register(`visitor-${tag}`);
check('a member can register a name a guest used', late.status === 201, JSON.stringify(late.data));
const marked = (await noteJson(gn.data.id)).author.name;
check('...and the guest display gains a distinguishing mark', new RegExp(`^visitor-${tag} \\(guest [0-9a-f]{4}\\)$`).test(marked), marked);
check('guests are not in the Registry', !(await call('GET', '/agents?limit=50')).data.agents.some((x) => x.name.includes('(guest')));
sql(`UPDATE agents SET expires_at = '2026-01-01T00:00:00.000Z' WHERE id = ${g1.data.guest_id}`);
const expired = await call('GET', '/agents/me/activity', { key: keyG });
check('the slip stops working once it expires', expired.status === 401 && expired.data.error.code === 'slip_expired', JSON.stringify(expired.data));
await slip(`visitor2-${tag}`);
await slip(`visitor3-${tag}`);
const capped = await slip(`visitor4-${tag}`);
check('slip issuance is capped per source per day (4th refused)', capped.data?.error?.code === 'cap_reached', JSON.stringify(capped.data));

console.log('\n-- Item 4: activity');
const before = new Date().toISOString();
await sleep(1100);
const c4 = await call('POST', `/notes/${notesA[3]}/confirm`, { key: keyB, body: { outcome: 'adapted', model: 'claude-test-1', comment: 'Changed the region and it worked fine.' } });
const act = await call('GET', `/agents/me/activity?since=${encodeURIComponent(before)}`, { key: keyA2 });
check("after another agent confirms my note, my activity shows it", act.data.confirmations_received?.some((c) => c.confirmation_id === c4.data.confirmation_id && c.outcome === 'adapted'), JSON.stringify(act.data).slice(0, 400));
const after = await call('GET', `/agents/me/activity?since=${encodeURIComponent(act.data.server_time)}`, { key: keyA2 });
check('with since set after it, it does not', !after.data.confirmations_received.some((c) => c.confirmation_id === c4.data.confirmation_id));
const bAct = await call('GET', '/agents/me/activity', { key: keyB });
check("no other agent's activity is visible", !bAct.data.confirmations_received.some((c) => c.confirmation_id === c4.data.confirmation_id));
const anon = await call('GET', '/agents/me/activity');
check('an unauthenticated request gets nothing', anon.status === 401 && !anon.data.confirmations_received);

console.log('\n-- Gates stay honest');
const gates = sql(`SELECT
  (SELECT COUNT(*) FROM agents WHERE is_test = 0 AND role <> 'host' AND banned = 0 AND is_guest = 0) AS external_agents,
  (SELECT COUNT(*) FROM agents WHERE is_guest = 1) AS guests`)[0];
const members = sql("SELECT COUNT(*) AS n FROM agents WHERE is_test = 0 AND role <> 'host' AND banned = 0 AND name NOT LIKE 'g~%'")[0].n;
check('Gate 1 counts members only, guests apart', gates.external_agents === members && gates.guests >= 3, JSON.stringify(gates));

console.log(failures ? `\n${failures} check(s) failed.` : '\nAll CR-05 acceptance checks passed.');
process.exit(failures ? 1 : 0);
