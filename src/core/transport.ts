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
  /**
   * Set only by the screen's opt-in diagnostics (test connection, ping cluster,
   * peek), after the user turned diagnostics on and confirmed the action.
   */
  diagnostic?: boolean;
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
  { method: 'GET', pattern: /^\/identity-profiles\/v1$/ },
  { method: 'GET', pattern: /^\/roles\/v1\/[A-Za-z0-9-]+$/ },
  { method: 'GET', pattern: /^\/sources\/v1\/[A-Za-z0-9-]+$/ },
  { method: 'GET', pattern: /^\/managed-clusters\/v1$/ },
  { method: 'GET', pattern: /^\/managed-clients\/v1$/ },
  { method: 'GET', pattern: /^\/workflows\/v1$/ },
  { method: 'GET', pattern: /^\/workflows\/v1\/[A-Za-z0-9-]+\/executions$/ },
  { method: 'GET', pattern: /^\/transforms\/v1$/ },
];

/**
 * Connector diagnostics: they change nothing in ISC or in the target system, but
 * they make the Virtual Appliance contact the target, and "peek" returns live
 * data from it. Allowed only on requests marked `diagnostic`, which the screen
 * does only when diagnostics are switched on and the user confirmed.
 */
const DIAGNOSTICS: { method: Request['method']; pattern: RegExp }[] = [
  { method: 'POST', pattern: /^\/sources\/v1\/[A-Za-z0-9-]+\/connector\/check-connection$/ },
  { method: 'POST', pattern: /^\/sources\/v1\/[A-Za-z0-9-]+\/connector\/ping-cluster$/ },
  { method: 'POST', pattern: /^\/sources\/v1\/[A-Za-z0-9-]+\/connector\/peek-resource-objects$/ },
];

export function assertReadOnly(req: Request): void {
  const ok =
    READ_ONLY.some((r) => r.method === req.method && r.pattern.test(req.path)) ||
    (req.diagnostic === true && DIAGNOSTICS.some((r) => r.method === req.method && r.pattern.test(req.path)));
  if (!ok) throw new Error(`Refusing ${req.method} ${req.path}: identityscope only performs the read-only calls it needs`);
}

export const PAGE_SIZE = 250;

export class PagingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PagingError';
  }
}

export interface PageListOptions {
  /** Stop after this many items. */
  max?: number;
  /**
   * Ask ISC for the total (count=true, X-Total-Count header) on the first
   * page. Only for endpoints that document it. The total is used for progress
   * and to stop exactly when everything has been read.
   */
  withCount?: boolean;
  onTotal?: (total: number) => void;
}

/**
 * Offset paging for list APIs (limit at most 250). Stops when a page is short,
 * when the reported total is reached, or when ISC sends a page it already
 * sent, which would otherwise loop forever.
 */
export async function* pageList(
  t: Transport,
  path: string,
  query: Record<string, string | number | boolean | undefined> = {},
  maxOrOptions: number | PageListOptions = {},
): AsyncGenerator<Record<string, unknown>> {
  const opts: PageListOptions = typeof maxOrOptions === 'number' ? { max: maxOrOptions } : maxOrOptions;
  const max = opts.max ?? Infinity;
  let offset = 0;
  let seen = 0;
  let total: number | undefined;
  let previousIds = new Set<string>();
  for (;;) {
    const first = offset === 0;
    const res = await t.request({
      method: 'GET',
      path,
      query: { ...query, limit: PAGE_SIZE, offset, ...(first && opts.withCount ? { count: true } : {}) },
    });
    if (first && opts.withCount) {
      const header = Number(res.headers['x-total-count']);
      if (Number.isFinite(header) && header >= 0) {
        total = header;
        opts.onTotal?.(total);
      }
    }
    const page = Array.isArray(res.data) ? (res.data as Record<string, unknown>[]) : [];
    const ids = new Set(page.map((d) => d['id']).filter((id): id is string => typeof id === 'string'));
    if (!first && ids.size > 0 && [...ids].every((id) => previousIds.has(id))) {
      throw new PagingError(`ISC returned the same page twice for ${path} at offset ${offset}; stopped to avoid reading forever.`);
    }
    previousIds = ids;
    for (const item of page) {
      yield item;
      if (++seen >= max) return;
    }
    if (page.length < PAGE_SIZE) return;
    offset += page.length;
    if (total !== undefined && offset >= total) return;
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
