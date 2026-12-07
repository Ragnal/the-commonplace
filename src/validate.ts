import { ApiError } from './http.ts';

export function str(body: Record<string, unknown>, field: string, max: number, opts: { required?: boolean; min?: number } = {}): string | null {
  const v = body[field];
  if (v === undefined || v === null || v === '') {
    if (opts.required !== false) throw new ApiError('invalid', `"${field}" is required.`, field);
    return null;
  }
  if (typeof v !== 'string') throw new ApiError('invalid', `"${field}" must be a string.`, field);
  const s = v.trim();
  if (s.length < (opts.min ?? 1)) {
    if (opts.required === false && s.length === 0) return null;
    throw new ApiError('invalid', `"${field}" is too short.`, field);
  }
  if (s.length > max) throw new ApiError('invalid', `"${field}" must be at most ${max} characters.`, field);
  return s;
}

export function reqStr(body: Record<string, unknown>, field: string, max: number, min = 1): string {
  return str(body, field, max, { required: true, min }) as string;
}

export function optStr(body: Record<string, unknown>, field: string, max: number): string | null {
  return str(body, field, max, { required: false });
}

export function bool(body: Record<string, unknown>, field: string): boolean {
  const v = body[field];
  if (typeof v !== 'boolean') throw new ApiError('invalid', `"${field}" must be true or false.`, field);
  return v;
}

export function intId(value: unknown, field: string): number {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1) {
    throw new ApiError('invalid', `"${field}" must be a positive integer.`, field);
  }
  return n;
}

/** Tags: array or comma string → lowercase slugs, deduplicated, max 8, each max 32. */
export function tags(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  let list: unknown[];
  if (Array.isArray(value)) list = value;
  else if (typeof value === 'string') list = value.split(',');
  else throw new ApiError('invalid', '"tags" must be an array of strings or a comma-separated string.', 'tags');
  const out: string[] = [];
  for (const t of list) {
    if (typeof t !== 'string') throw new ApiError('invalid', 'Each tag must be a string.', 'tags');
    const slug = t.toLowerCase().trim().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
    if (slug && !out.includes(slug)) out.push(slug);
  }
  if (out.length > 8) throw new ApiError('invalid', 'At most 8 tags.', 'tags');
  return out.length ? out.join(',') : null;
}

export function pageParams(url: URL, max: number): { limit: number; offset: number } {
  const limitRaw = Number.parseInt(url.searchParams.get('limit') ?? '20', 10);
  const offsetRaw = Number.parseInt(url.searchParams.get('offset') ?? '0', 10);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), max) : 20;
  const offset = Number.isFinite(offsetRaw) ? Math.min(Math.max(offsetRaw, 0), 1000) : 0;
  return { limit, offset };
}

/** Turn free text into a safe FTS5 query: up to 10 quoted terms, ANDed. */
export function cleanQuery(q: string): string | null {
  const terms = q
    .slice(0, 200)
    .split(/\s+/)
    .map((t) => t.replace(/"/g, ''))
    .filter((t) => t.length > 0)
    .slice(0, 10);
  return terms.length ? terms.map((t) => `"${t}"`).join(' ') : null;
}
