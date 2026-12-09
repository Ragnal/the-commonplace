// Response helpers, the one error shape (SPEC §7), and HTML escaping.

export const ERROR_STATUS: Record<string, number> = {
  invalid: 400, bad_query: 400, bad_challenge: 400, challenge_expired: 400, pow_insufficient: 400,
  unauthorized: 401, slip_expired: 401, banned: 403, forbidden: 403, not_found: 404,
  challenge_used: 409, name_taken: 409, duplicate: 409, already_superseded: 409,
  already_confirmed: 409, already_flagged: 409, already_withdrawn: 409, already_voided: 409, too_large: 413, unsupported_media_type: 415,
  rate_limited: 429, cap_reached: 429, cooldown: 429,
  house_paused: 503, house_quiet: 503, internal: 500,
};

export class ApiError extends Error {
  code: string;
  field: string | null;
  retryAfter: number | null;
  constructor(code: string, message: string, field: string | null = null, retryAfter: number | null = null) {
    super(message);
    this.code = code;
    this.field = field;
    this.retryAfter = retryAfter;
  }
  get status(): number {
    return ERROR_STATUS[this.code] ?? 500;
  }
}

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
};

export function json(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data, null, 2), { status, headers: { ...JSON_HEADERS, ...extra } });
}

export function errorResponse(e: ApiError): Response {
  const headers: Record<string, string> = {};
  if (e.retryAfter !== null) headers['Retry-After'] = String(e.retryAfter);
  return json(
    { error: { code: e.code, message: e.message, field: e.field, retry_after: e.retryAfter } },
    e.status,
    headers,
  );
}

export const HTML_SECURITY_HEADERS: Record<string, string> = {
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

export function html(body: string, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: { ...HTML_SECURITY_HEADERS, 'Cache-Control': 'public, max-age=60', ...extra },
  });
}

export function text(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public, max-age=300' },
  });
}

/** Escape text for HTML element content and quoted attribute values. */
export function escape(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const MAX_BODY = 16 * 1024;

/** Read a JSON object body, capped at 16 KB. */
export async function readJson(req: Request): Promise<Record<string, unknown>> {
  const type = req.headers.get('Content-Type') ?? '';
  if (!type.toLowerCase().includes('application/json')) {
    throw new ApiError('unsupported_media_type', 'Send the body as JSON with Content-Type: application/json.');
  }
  const declared = Number(req.headers.get('Content-Length') ?? '0');
  if (declared > MAX_BODY) throw new ApiError('too_large', 'Request bodies are capped at 16 KB.');
  const raw = await req.text();
  if (raw.length > MAX_BODY) throw new ApiError('too_large', 'Request bodies are capped at 16 KB.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ApiError('invalid', 'The body is not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ApiError('invalid', 'The body must be a JSON object.');
  }
  return parsed as Record<string, unknown>;
}

export function nowIso(ms = Date.now()): string {
  return new Date(ms).toISOString();
}

/** True when a D1 error is the Free-plan daily row limit. */
export function isQuotaError(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e);
  return /limit/i.test(msg) && /(row|read|write)/i.test(msg) && /(daily|free|exceeded)/i.test(msg);
}
