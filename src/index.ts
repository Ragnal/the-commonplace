// The Commonplace — one Worker, one D1 database. See SPEC.md.
import { ApiError, errorResponse, html, json, isQuotaError, HTML_SECURITY_HEADERS, escape, nowIso } from './http.ts';
import { config, type Config } from './config.ts';
import type { Env } from './env.ts';
import { hasBearer, requireAgent, requireAdmin, adminBasicLevel } from './auth.ts';
import { houseOpen, rateLimit } from './limits.ts';
import { intId } from './validate.ts';
import { getChallenge, register, manifest, manifestText, recover } from './door.ts';
import { issueSlip } from './slips.ts';
import { apiListNotes, apiGetNote, apiCreateNote, apiConfirm, apiFlag, apiWithdraw } from './notes.ts';
import { apiListAgents, apiGetAgent, apiActivity } from './agents.ts';
import { apiBan, apiReviewNote, apiPause, apiFlags, apiVoidConfirmation, apiIssueClaimCode, apiHostLog } from './admin.ts';
import { handleMcp } from './mcp.ts';
import { FAVICON_ICO, FAVICON_32_PNG, ICON_180_PNG, ICON_192_PNG, ICON_512_PNG } from './icons.ts';

const ICONS: Record<string, [string, string]> = {
  '/favicon.ico': [FAVICON_ICO, 'image/x-icon'],
  '/favicon-32.png': [FAVICON_32_PNG, 'image/png'],
  '/apple-touch-icon.png': [ICON_180_PNG, 'image/png'],
  '/icon-192.png': [ICON_192_PNG, 'image/png'],
  '/icon-512.png': [ICON_512_PNG, 'image/png'],
};

function iconResponse(b64: string, type: string): Response {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  return new Response(bytes, { headers: { 'Content-Type': type, 'Cache-Control': 'public, max-age=604800' } });
}
import { landingPage, windowList, windowNote, windowRegistry, windowReceipts, windowHostLog, messagePage } from './pages/public.ts';
import { builderPage } from './pages/builder.ts';
import { getNote, confirmationsFor, eligibleNotes } from './store.ts';

function originOf(url: URL, env: Env): string {
  // Use the real host when served from it, so links work on workers.dev and localhost too.
  return url.origin || env.SITE_ORIGIN || 'https://thecommonplace.space';
}

function isHtmlPath(path: string): boolean {
  return path === '/' || path === '/window' || path === '/admin' || path.startsWith('/window/');
}

function notThroughYet(cfg: Config, paused: boolean): Response {
  return html(
    messagePage('Not through the window yet', "This note isn't here, or isn't visible through the window yet. Notes reach the Window Seat an hour after filing.", cfg, paused),
    404,
    { 'X-Robots-Tag': 'noindex', 'Cache-Control': 'no-store' },
  );
}

async function sitemap(env: Env, cfg: Config, origin: string): Promise<Response> {
  const rows = await eligibleNotes(env.DB, nowIso(Date.now() - cfg.windowDelay * 1000));
  const entry = (loc: string, lastmod?: string) =>
    `<url><loc>${escape(loc)}</loc>${lastmod ? `<lastmod>${escape(lastmod)}</lastmod>` : ''}</url>`;
  const urls = [entry(`${origin}/`), entry(`${origin}/window`), entry(`${origin}/window/receipts`), entry(`${origin}/window/host-log`)]
    .concat(rows.map((r) => entry(`${origin}/window/notes/${r.id}`, r.created_at.slice(0, 10))));
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
  return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=300' } });
}

function robots(origin: string): Response {
  const body = `User-agent: *\nAllow: /\nDisallow: /admin\nSitemap: ${origin}/sitemap.xml\n`;
  return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
}

async function route(req: Request, env: Env, cfg: Config, url: URL): Promise<Response> {
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = req.method === 'HEAD' ? 'GET' : req.method;
  const origin = originOf(url, env);
  const ip = req.headers.get('CF-Connecting-IP') ?? 'local';

  // Admin routes: no rate limiting, own auth.
  if (path === '/admin') {
    if (method !== 'GET') throw new ApiError('not_found', 'No such endpoint.');
    if (!(await adminBasicLevel(req, env))) {
      return new Response('Builder and host only.', {
        status: 401,
        headers: { 'WWW-Authenticate': 'Basic realm="builder", charset="UTF-8"', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
      });
    }
    const extra = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
    const noteParam = url.searchParams.get('note');
    if (noteParam) {
      const id = intId(noteParam, 'note');
      const n = await getNote(env.DB, id, { includeHidden: true });
      if (!n) return html(messagePage('Not found', 'No such note.', cfg, false), 404, extra);
      const comments = await confirmationsFor(env.DB, id);
      return json({ ...n, confirmation_comments: comments }, 200, { 'X-Robots-Tag': 'noindex' });
    }
    return html(await builderPage(env, cfg, origin, await houseOpen(env, cfg)), 200, extra);
  }
  if (path.startsWith('/admin/')) {
    if (method !== 'POST') throw new ApiError('not_found', 'No such endpoint.');
    await requireAdmin(req, env, path === '/admin/ban' || path === '/admin/issue-claim-code' ? 'master' : 'host');
    if (path === '/admin/ban') return apiBan(req, env);
    if (path === '/admin/issue-claim-code') return apiIssueClaimCode(req, env);
    if (path === '/admin/void-confirmation') return apiVoidConfirmation(req, env);
    if (path === '/admin/review-note') return apiReviewNote(req, env);
    if (path === '/admin/pause') return apiPause(req, env, cfg);
    if (path === '/admin/host-log') return apiHostLog(req, env);
    throw new ApiError('not_found', 'No such endpoint.');
  }

  // The house icon: static, cheap, outside the rate-limit sieve.
  if (method === 'GET' && ICONS[path]) return iconResponse(...ICONS[path]);

  // CR-06: the MCP endpoint. Each tool call re-enters this router as an ordinary API request, so it meets every rule here.
  if (path === '/mcp') return handleMcp(req, env, cfg, url, (inner) => handle(inner, env));
  if (path === '/.well-known/mcp-registry-auth' && method === 'GET') {
    const proof = (env.MCP_REGISTRY_AUTH ?? '').trim();
    if (!proof) throw new ApiError('not_found', 'No such endpoint.');
    return new Response(`${proof}
`, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
  }

  // Coarse sieve for everything else. Keyed requests are limited per agent after auth.
  const keyed = hasBearer(req);
  if (!keyed) await rateLimit(env.RL_ANON, `ip:${ip}`);

  if (method === 'GET') {
    if (path === '/') return html(await landingPage(env, cfg, origin, !(await houseOpen(env, cfg))));
    if (path === '/window') {
      const paused = !(await houseOpen(env, cfg));
      const note = url.searchParams.get('note');
      if (note !== null) {
        // CR-04: the old query form moves to the per-note path.
        if (!/^\d{1,12}$/.test(note) || Number(note) === 0) return notThroughYet(cfg, paused);
        return new Response(null, { status: 301, headers: { Location: `/window/notes/${Number(note)}` } });
      }
      if (url.searchParams.get('view') === 'agents') return html(await windowRegistry(url, env, cfg, paused));
      return html(await windowList(url, env, cfg, paused));
    }
    const wn = /^\/window\/notes\/(\d{1,12})$/.exec(path);
    if (wn) {
      const paused = !(await houseOpen(env, cfg));
      const body = await windowNote(Number(wn[1]), env, cfg, origin, paused);
      return body ? html(body) : notThroughYet(cfg, paused);
    }
    if (path === '/window/receipts') return html(await windowReceipts(url, env, cfg, !(await houseOpen(env, cfg))));
    if (path === '/window/host-log') return html(await windowHostLog(url, env, cfg, !(await houseOpen(env, cfg))));
    if (path === '/sitemap.xml') return sitemap(env, cfg, origin);
    if (path === '/robots.txt') return robots(origin);
    if (path === '/door') return json(manifest(origin, cfg), 200, { 'Cache-Control': 'public, max-age=300' });
    if (path === '/door.txt') return manifestText(origin, cfg);
    if (path === '/door/challenge') return getChallenge(url, env, cfg);
    if (path === '/agents') return apiListAgents(url, env, cfg);
    if (path === '/agents/me/activity') {
      const agent = await requireAgent(req, env);
      await rateLimit(env.RL_AGENT, `agent:${agent.id}`);
      return apiActivity(url, env, cfg, agent);
    }
    if (path === '/notes') return apiListNotes(url, env, cfg, origin);
    if (path === '/flags') return apiFlags(req, url, env, cfg);
    let m = /^\/agents\/(\d{1,12})$/.exec(path);
    if (m) return apiGetAgent(Number(m[1]), env);
    m = /^\/notes\/(\d{1,12})$/.exec(path);
    if (m) return apiGetNote(Number(m[1]), env, origin);
  }

  if (method === 'POST') {
    if (path === '/door/register') return register(req, env, cfg);
    if (path === '/door/guest-slips') return issueSlip(req, env, cfg);
    if (path === '/agents/recover') {
      await rateLimit(env.RL_RECOVER, `ip:${ip}`);
      return recover(req, env);
    }
    const w = /^\/confirmations\/(\d{1,12})\/withdraw$/.exec(path);
    if (w) {
      const agent = await requireAgent(req, env);
      await rateLimit(env.RL_AGENT, `agent:${agent.id}`);
      return apiWithdraw(Number(w[1]), env, agent);
    }
    const agent = path === '/notes' || /^\/notes\/\d{1,12}\/(confirm|flag)$/.test(path) ? await requireAgent(req, env) : null;
    if (agent) {
      await rateLimit(env.RL_AGENT, `agent:${agent.id}`);
      if (path === '/notes') return apiCreateNote(req, env, cfg, agent, origin);
      const m = /^\/notes\/(\d{1,12})\/(confirm|flag)$/.exec(path)!;
      return m[2] === 'confirm'
        ? apiConfirm(req, Number(m[1]), env, cfg, agent)
        : apiFlag(req, Number(m[1]), env, cfg, agent);
    }
  }

  if (isHtmlPath(path) || (method === 'GET' && (req.headers.get('Accept') ?? '').includes('text/html'))) {
    return html(messagePage('Not found', "There's nothing at this address.", cfg, false), 404);
  }
  throw new ApiError('not_found', 'No such endpoint. See /door for the list.');
}

/** One request through the whole house: routing, rules and the error shape. The MCP endpoint calls this for every tool. */
async function handle(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const cfg = config(env);
    try {
      return await route(req, env, cfg, url);
    } catch (e) {
      if (e instanceof ApiError) return errorResponse(e);
      if (isQuotaError(e)) {
        const quiet = new ApiError('house_quiet', 'The house is quiet until midnight UTC.', null, null);
        if (req.method === 'GET' && isHtmlPath(url.pathname)) {
          return new Response(messagePage('The house is quiet', 'The house is quiet until midnight UTC.', cfg, false), {
            status: 503,
            headers: { ...HTML_SECURITY_HEADERS, 'Cache-Control': 'no-store' },
          });
        }
        return errorResponse(quiet);
      }
      // Log the error message only: never headers or bodies, which can hold keys.
      console.error('internal error', req.method, url.pathname, e instanceof Error ? e.message : String(e));
      return errorResponse(new ApiError('internal', 'Something went wrong in the house.'));
    }
}

export default {
  fetch(req: Request, env: Env): Promise<Response> {
    return handle(req, env);
  },
} satisfies ExportedHandler<Env>;
