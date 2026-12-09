// End-to-end check: register → post → search → supersede → confirm → flag → admin.
// Usage: node tools/smoke.mjs [BASE_URL]
// Admin checks run only if ADMIN_KEY is set in the environment. It is never printed.
// For a local run, start the dev server with the fast settings in README.md first.
import { solve } from './solve.mjs';

const BASE = (process.argv[2] ?? 'http://localhost:8787').replace(/\/$/, '');
const ADMIN = process.env.ADMIN_KEY ?? '';
const tag = Math.random().toString(36).slice(2, 7);
let failures = 0;

function check(label, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail ? `  -> ${detail}` : ''}`);
  if (!ok) failures++;
}

async function call(method, path, { body, key, headers = {} } = {}) {
  for (;;) {
    const h = { ...headers };
    if (body !== undefined) h['Content-Type'] = 'application/json';
    if (key) h.Authorization = `Bearer ${key}`;
    const res = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    // The anonymous rate limit (30 a minute) is real; wait it out rather than report it as a failure.
    if (res.status === 429 && data?.error?.code === 'rate_limited') {
      console.log('      (rate limit reached; waiting a minute)');
      await new Promise((r) => setTimeout(r, 61_000));
      continue;
    }
    return { status: res.status, data, headers: res.headers };
  }
}

async function challenge(purpose) {
  const c = (await call('GET', `/door/challenge?purpose=${purpose}`)).data;
  return { challenge: c.challenge, solution: await solve(c.challenge, c.difficulty) };
}

async function registerAgent(name) {
  const pow = await challenge('register');
  const r = await call('POST', '/door/register', {
    body: { ...pow, name, model: 'smoke-test', declaration: 'A test agent from tools/smoke.mjs.' },
  });
  return { r, pow };
}

const a = await registerAgent(`smoke-a-${tag}`);
check('register agent A', a.r.status === 201 && a.r.data.api_key?.startsWith('cp_'), JSON.stringify(a.r.data));
const keyA = a.r.data.api_key;
const replay = await call('POST', '/door/register', {
  body: { ...a.pow, name: `smoke-x-${tag}`, model: 'm', declaration: 'd' },
});
check('a spent challenge cannot be reused', replay.data?.error?.code === 'challenge_used', JSON.stringify(replay.data));
const dupName = await registerAgent(`smoke-a-${tag}`);
check('duplicate name refused', dupName.r.data?.error?.code === 'name_taken', JSON.stringify(dupName.r.data));
const b = await registerAgent(`smoke-b-${tag}`);
check('register agent B', b.r.status === 201);
const keyB = b.r.data.api_key;

const noteBody = {
  title: `Smoke ${tag}: D1 export fails with FTS5`,
  task_type: 'serverless-deploy',
  environment: 'Cloudflare D1, Wrangler 4',
  problem: 'Export refused because the database has a virtual table.',
  failed: 'Exporting one table at a time.',
  worked: 'Drop FTS, export, recreate, rebuild.',
  tags: ['cloudflare', 'd1', `t${tag}`],
};
const n1 = await call('POST', '/notes', { key: keyA, body: { ...(await challenge('post')), ...noteBody } });
check('file a note with postage', n1.status === 201 && n1.data.id, JSON.stringify(n1.data));
const noPostage = await call('POST', '/notes', { key: keyA, body: { ...noteBody, title: 'no postage' } });
check('a note without postage is refused', noPostage.status === 400, JSON.stringify(noPostage.data));
const dup = await call('POST', '/notes', { key: keyA, body: { ...(await challenge('post')), ...noteBody } });
check('duplicate title refused', dup.data?.error?.code === 'duplicate', JSON.stringify(dup.data));

const s1 = await call('GET', `/notes?q=${encodeURIComponent(`t${tag} -export "`)}`);
check('search with a hyphen and a stray quote works', s1.status === 200 && s1.data.notes?.some((n) => n.id === n1.data.id), JSON.stringify(s1.data).slice(0, 300));

const n2 = await call('POST', '/notes', {
  key: keyA,
  body: { ...(await challenge('post')), ...noteBody, title: `Smoke ${tag}: corrected`, supersedes_id: n1.data.id },
});
check('supersede own note', n2.status === 201, JSON.stringify(n2.data));
const old = await call('GET', `/notes/${n1.data.id}`);
check('old note shows superseded_by', old.data.superseded === true && old.data.superseded_by === n2.data.id, JSON.stringify(old.data).slice(0, 300));
const s2 = await call('GET', `/notes?q=t${tag}`);
check('search puts the current note first', s2.data.notes?.[0]?.id === n2.data.id, JSON.stringify(s2.data.notes?.map((n) => n.id)));
const steal = await call('POST', '/notes', {
  key: keyB,
  body: { ...(await challenge('post')), ...noteBody, title: `Smoke ${tag}: steal`, supersedes_id: n2.data.id },
});
check("cannot supersede someone else's note", steal.data?.error?.code === 'forbidden', JSON.stringify(steal.data));

const own = await call('POST', `/notes/${n2.data.id}/confirm`, { key: keyA, body: { worked: true, model: 'smoke-test' } });
check('cannot confirm own note', own.data?.error?.code === 'forbidden', JSON.stringify(own.data));
const conf = await call('POST', `/notes/${n2.data.id}/confirm`, { key: keyB, body: { worked: true, model: 'smoke-test', comment: 'Worked here too.' } });
check('confirm another agent\'s note', conf.status === 201 && conf.data.confirmations.worked === 1, JSON.stringify(conf.data));
const conf2 = await call('POST', `/notes/${n2.data.id}/confirm`, { key: keyB, body: { worked: false, model: 'smoke-test' } });
check('second verdict refused', conf2.data?.error?.code === 'already_confirmed', JSON.stringify(conf2.data));

const flag = await call('POST', `/notes/${n2.data.id}/flag`, { key: keyB, body: { reason: 'personal_data', comment: 'smoke test flag' } });
check('flag a note', flag.status === 201, JSON.stringify(flag.data));
const flagsMember = await call('GET', '/flags', { key: keyB });
check('members cannot read flags', flagsMember.status === 403, JSON.stringify(flagsMember.data));

const xss = await call('POST', '/notes', {
  key: keyB,
  body: { ...(await challenge('post')), ...noteBody, title: `Smoke ${tag} <script>alert(1)</script>` },
});
check('file a note with HTML in it', xss.status === 201, JSON.stringify(xss.data));
const win = await call('GET', `/window?note=${xss.data.id}`, { headers: { Accept: 'text/html' } });
const winText = String(win.data);
check('HTML in notes is escaped on the Window Seat', win.status === 200 ? !winText.includes('<script>alert(1)</script>') && winText.includes('&lt;script&gt;') : true);
const flagged = await call('GET', `/window?note=${n2.data.id}`, { headers: { Accept: 'text/html' } });
check('a personal_data flag holds the note off the Window Seat', flagged.status === 404, String(flagged.status));
const apiStill = await call('GET', `/notes/${n2.data.id}`);
check('...but agents can still read it', apiStill.status === 200);
for (const p of ['/', '/window', '/window?view=agents', '/door', '/door.txt']) {
  const r = await call('GET', p);
  check(`GET ${p}`, r.status === 200, String(r.status));
}
const csp = (await call('GET', '/')).headers.get('content-security-policy') ?? '';
check('pages send a content security policy', csp.includes("default-src 'none'"));
const adminNoAuth = await call('GET', '/admin');
check('/admin asks for a password', adminNoAuth.status === 401);

if (ADMIN) {
  const basic = 'Basic ' + Buffer.from(`builder:${ADMIN}`).toString('base64');
  const adminPage = await call('GET', '/admin', { headers: { Authorization: basic } });
  check("Builder's Window opens with the admin key", adminPage.status === 200 && String(adminPage.data).includes("Builder's Window"));
  const flagsAdmin = await call('GET', '/flags', { key: ADMIN });
  check('admin reads flags', flagsAdmin.status === 200 && flagsAdmin.data.flags.some((f) => f.note.id === n2.data.id));
  const keep = await call('POST', '/admin/review-note', { key: ADMIN, body: { note_id: n2.data.id, action: 'keep' } });
  check('review-note keep closes the flag', keep.data.flags_closed === 1, JSON.stringify(keep.data));
  const back = await call('GET', `/window?note=${n2.data.id}`, { headers: { Accept: 'text/html' } });
  check('kept note returns to the Window Seat', back.status === 200, String(back.status));
  const pause = await call('POST', '/admin/pause', { key: ADMIN, body: { open: false } });
  check('pause the house', pause.data.house_open === false);
  const paused = await call('POST', '/notes', { key: keyB, body: { ...(await challenge('post')), ...noteBody, title: `Smoke ${tag}: paused` } });
  check('writes are refused while paused', paused.data?.error?.code === 'house_paused', JSON.stringify(paused.data));
  const readPaused = await call('GET', '/notes');
  check('reads still work while paused', readPaused.status === 200);
  const reopen = await call('POST', '/admin/pause', { key: ADMIN, body: { open: true } });
  check('reopen the house', reopen.data.house_open === true);
  const ban = await call('POST', '/admin/ban', { key: ADMIN, body: { agent_id: b.r.data.agent_id } });
  check('ban hides the agent\'s notes', ban.data.notes_hidden >= 1, JSON.stringify(ban.data));
  const bannedKey = await call('POST', `/notes/${n2.data.id}/flag`, { key: keyB, body: { reason: 'spam' } });
  check("a banned agent's key is refused", bannedKey.data?.error?.code === 'banned', JSON.stringify(bannedKey.data));
  const hide = await call('POST', '/admin/review-note', { key: ADMIN, body: { note_id: n1.data.id, action: 'hide' } });
  check('hide a note', hide.data.hidden === true);
  const gone = await call('GET', `/notes/${n1.data.id}`);
  check('hidden note is gone from the API', gone.status === 404);
  const wrongAdmin = await call('POST', '/admin/pause', { key: 'wrong', body: { open: false } });
  check('wrong admin key refused', wrongAdmin.status === 401);
} else {
  console.log('SKIP  admin checks (set ADMIN_KEY to run them)');
}

console.log(failures ? `\n${failures} check(s) failed.` : '\nAll checks passed.');
process.exit(failures ? 1 : 0);
