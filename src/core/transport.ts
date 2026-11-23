/**
 * The engine talks to ISC only through this interface. The CLI and scheduled
 * runner use HttpTransport; the UI Development Kit plugs in its own signed-in
 * SDK client. Every implementation must be read-only.
 */
export interface Request {
  method: 'GET' | 'POST';
  /** Path below the API base, e.g. `/search/v1`. */
  path: string;
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
}

export interface Response {
  data: unknown;
  /** Lower-cased header names. */
  headers: Record<string, string>;
}

export interface Transport {
  request(req: Request): Promise<Response>;
  /** Shown in report metadata, e.g. the tenant host. */
  readonly label?: string;
}

/** The only calls the tool makes. Anything else is refused, so the tool cannot change a tenant. */
const READ_ONLY: { method: Request['method']; pattern: RegExp }[] = [
  { method: 'POST', pattern: /^\/search\/v1$/ },
  { method: 'GET', pattern: /^\/accounts\/v1$/ },
  { method: 'GET', pattern: /^\/entitlements\/v1$/ },
  { method: 'GET', pattern: /^\/sources\/v1$/ },
  { method: 'GET', pattern: /^\/campaigns\/v1$/ },
  { method: 'GET', pattern: /^\/certifications\/v1$/ },
  { method: 'GET', pattern: /^\/certifications\/v1\/[A-Za-z0-9-]+\/access-review-items$/ },
  { method: 'GET', pattern: /^\/access-request-status\/v1$/ },
];

export function assertReadOnly(req: Request): void {
  const ok = READ_ONLY.some((r) => r.method === req.method && r.pattern.test(req.path));
  if (!ok) throw new Error(`Refusing ${req.method} ${req.path}: isc-reports only performs the read-only calls it needs`);
}

export const PAGE_SIZE = 250;

/** Offset paging for list APIs (limit at most 250). */
export async function* pageList(
  t: Transport,
  path: string,
  query: Record<string, string | number | boolean | undefined> = {},
  max = Infinity,
): AsyncGenerator<Record<string, unknown>> {
  let offset = 0;
  let seen = 0;
  for (;;) {
    const res = await t.request({ method: 'GET', path, query: { ...query, limit: PAGE_SIZE, offset } });
    const page = Array.isArray(res.data) ? (res.data as Record<string, unknown>[]) : [];
    for (const item of page) {
      yield item;
      if (++seen >= max) return;
    }
    if (page.length < PAGE_SIZE) return;
    offset += page.length;
  }
}

/**
 * Search paging. A single search window stops at 10,000 results, so pages are
 * sorted by id and continued with `searchAfter`, which has no such limit.
 */
export async function* pageSearch(
  t: Transport,
  indices: string[],
  query: string,
  options: { includeNested?: boolean; pageSize?: number; max?: number; fields?: string[] } = {},
): AsyncGenerator<Record<string, unknown>> {
  const pageSize = Math.min(options.pageSize ?? 1000, 10_000);
  const max = options.max ?? Infinity;
  let after: string | undefined;
  let seen = 0;
  for (;;) {
    const body: Record<string, unknown> = {
      indices,
      query: { query: query.trim() === '' ? '*' : query },
      sort: ['id'],
      includeNested: options.includeNested ?? true,
    };
    if (options.fields) body['queryResultFilter'] = { includes: options.fields };
    if (after !== undefined) body['searchAfter'] = [after];
    const res = await t.request({ method: 'POST', path: '/search/v1', query: { limit: pageSize }, body });
    const page = Array.isArray(res.data) ? (res.data as Record<string, unknown>[]) : [];
    for (const doc of page) {
      yield doc;
      if (++seen >= max) return;
    }
    if (page.length < pageSize) return;
    const last = page[page.length - 1]!['id'];
    if (typeof last !== 'string' || last === after) return;
    after = last;
  }
}
