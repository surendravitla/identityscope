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
  /**
   * Set only when the user turned on "Compare cloud rule code": allows starting an SP-Config export
   * job of cloud rules (RULE) and nothing else. It reads configuration and changes none of it, but it
   * is a POST that creates a job in the tenant, so it is off unless asked for.
   */
  exportJob?: boolean;
  /** Sends X-SailPoint-Experimental: true, which some read endpoints (password policies) require. */
  experimental?: boolean;
  /** Cancels the request (and any wait before a retry), e.g. when the user presses Stop. */
  signal?: AbortSignal;
}

export interface Response {
  data: unknown;
  /** Lower-cased header names. */
  headers: Record<string, string>;
  /** Size of the answer as received, in characters. Used to keep pages of large records small. */
  bytes?: number;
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
  { method: 'GET', pattern: /^\/identity-profiles\/v1\/[A-Za-z0-9-]+\/lifecycle-states$/ },
  { method: 'GET', pattern: /^\/roles\/v1\/[A-Za-z0-9-]+$/ },
  { method: 'GET', pattern: /^\/roles\/v1$/ },
  { method: 'GET', pattern: /^\/access-profiles\/v1$/ },
  { method: 'GET', pattern: /^\/entitlements\/v1\/[A-Za-z0-9-]+\/entitlement-request-config$/ },
  { method: 'GET', pattern: /^\/sources\/v1\/[A-Za-z0-9-]+$/ },
  { method: 'GET', pattern: /^\/sources\/v1\/[A-Za-z0-9-]+\/provisioning-policies$/ },
  { method: 'GET', pattern: /^\/sources\/v1\/[A-Za-z0-9-]+\/correlation-config$/ },
  { method: 'GET', pattern: /^\/sources\/v1\/[A-Za-z0-9-]+\/schemas$/ },
  { method: 'GET', pattern: /^\/workflow-library\/v1\/(triggers|actions|operators)$/ },
  { method: 'GET', pattern: /^\/managed-clusters\/v1$/ },
  { method: 'GET', pattern: /^\/managed-clients\/v1$/ },
  { method: 'GET', pattern: /^\/workflows\/v1$/ },
  { method: 'GET', pattern: /^\/workflows\/v1\/[A-Za-z0-9-]+\/executions$/ },
  { method: 'GET', pattern: /^\/workflow-executions\/v1\/[A-Za-z0-9-]+\/history(-v2)?$/ },
  { method: 'GET', pattern: /^\/transforms\/v1$/ },
  // Configuration compared between tenants (Tenant > Compare tenants, change history, drift check).
  { method: 'GET', pattern: /^\/connector-rules\/v1$/ },
  { method: 'GET', pattern: /^\/identity-attributes\/v1$/ },
  { method: 'GET', pattern: /^\/workgroups\/v1$/ },
  { method: 'GET', pattern: /^\/machine-accounts\/v1$/ },
  // Machine account discovery: what ISC suggests for one account, and its list of reasons.
  { method: 'GET', pattern: /^\/accounts\/v1\/[A-Za-z0-9-]+\/recommendation$/ },
  { method: 'GET', pattern: /^\/ai-recommendations\/v1\/reasons\/machine-account-discovery$/ },
  { method: 'GET', pattern: /^\/workgroups\/v1\/[A-Za-z0-9-]+\/members$/ },
  // Where a governance group is used, and whether event trigger deliveries arrived.
  { method: 'GET', pattern: /^\/workgroups\/v1\/[A-Za-z0-9-]+\/connections$/ },
  { method: 'GET', pattern: /^\/trigger-invocations\/v1\/status$/ },
  // Open manual tasks of one owner. Listing only: the calls that complete or forward a task are not here.
  { method: 'GET', pattern: /^\/work-items\/v1$/ },
  { method: 'GET', pattern: /^\/sources\/v1\/[A-Za-z0-9-]+\/attribute-sync-config$/ },
  { method: 'GET', pattern: /^\/sod-policies\/v1$/ },
  { method: 'GET', pattern: /^\/password-policies\/v1$/ },
  { method: 'GET', pattern: /^\/trigger-subscriptions\/v1$/ },
  { method: 'GET', pattern: /^\/form-definitions\/v1$/ },
  { method: 'GET', pattern: /^\/notification-templates\/v1$/ },
  { method: 'GET', pattern: /^\/segments\/v1$/ },
  // Status and result of the opt-in cloud rule export (reads).
  { method: 'GET', pattern: /^\/sp-config\/v1\/export\/[A-Za-z0-9-]+(\/download)?$/ },
  { method: 'GET', pattern: /^\/personal-access-tokens\/v1$/ },
  { method: 'GET', pattern: /^\/oauth-clients\/v1$/ },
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

/** The one export the cloud rule comparison may start: cloud rules only, no other types, no options. */
export function isRuleExport(req: Request): boolean {
  if (req.method !== 'POST' || req.path !== '/sp-config/v1/export') return false;
  const b = req.body as Record<string, unknown> | undefined;
  if (!b || typeof b !== 'object' || Array.isArray(b)) return false;
  const keys = Object.keys(b).filter((k) => b[k] !== undefined);
  return keys.every((k) => k === 'description' || k === 'includeTypes') && typeof b['description'] === 'string' && Array.isArray(b['includeTypes']) && b['includeTypes'].length === 1 && b['includeTypes'][0] === 'RULE';
}

export function assertReadOnly(req: Request): void {
  const ok =
    READ_ONLY.some((r) => r.method === req.method && r.pattern.test(req.path)) ||
    (req.diagnostic === true && DIAGNOSTICS.some((r) => r.method === req.method && r.pattern.test(req.path))) ||
    (req.exportJob === true && isRuleExport(req));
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
  /** Told when part of a list could not be read (shown with the results). */
  onWarning?: (message: string) => void;
}

/** ISC list endpoints refuse offset + limit beyond this many items. */
export const LIST_CAP = 10_000;

/**
 * Lists that can be read past 10,000 items by splitting on creation date. Each one documents
 * count=true and a created filter with ge and an upper bound (lt, or only le), and whether it can
 * be sorted by id (needed to read several pages at once).
 */
const SPLIT: Record<string, { upper: 'lt' | 'le'; byId: boolean }> = {
  '/accounts/v1': { upper: 'lt', byId: true },
  '/entitlements/v1': { upper: 'lt', byId: true },
  '/access-request-status/v1': { upper: 'lt', byId: false },
  '/roles/v1': { upper: 'le', byId: false },
  '/access-profiles/v1': { upper: 'le', byId: false },
};

/** Where warnings go when the caller gave no onWarning (the local server points this at the running job). */
export const listWarnings: { sink?: (message: string) => void } = {};

/** The page size tried when ISC rejects a list page at the usual size. */
const SMALL_PAGE = 50;

/** Said when ISC answers a list call with something that is not a list, so an empty result is not taken at face value. */
export const unexpectedForm = (call: string): string =>
  `ISC answered ${call} in a form this program does not know (not a list). SailPoint may have changed the call; the result may be incomplete.`;

const isoSecond = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

function withRange(filters: string | undefined, from: number, to: number, upper: 'lt' | 'le' = 'lt'): string {
  const range = `created ge ${isoSecond(from)} and created ${upper} ${isoSecond(to)}`;
  if (!filters || !filters.trim()) return range;
  return `(${filters}) and ${range}`;
}

/**
 * Reads a list API completely. Most lists are read with offset paging (at most
 * 250 per page). ISC refuses offsets beyond 10,000, so accounts and entitlements
 * lists longer than that are read in creation-date ranges that each hold fewer
 * than 10,000 items: every item is read once, nothing is cut off.
 */
export async function* pageList(
  t: Transport,
  path: string,
  query: Record<string, string | number | boolean | undefined> = {},
  maxOrOptions: number | PageListOptions = {},
): AsyncGenerator<Record<string, unknown>> {
  const opts: PageListOptions = typeof maxOrOptions === 'number' ? { max: maxOrOptions } : maxOrOptions;
  const max = opts.max ?? Infinity;
  const split = SPLIT[path];
  if (!split || max <= LIST_CAP) {
    yield* pageOffset(t, path, query, opts);
    return;
  }
  const filters = typeof query['filters'] === 'string' ? (query['filters'] as string) : undefined;
  const countOf = async (f: string | undefined): Promise<number | undefined> => {
    const res = await t.request({ method: 'GET', path, query: { ...query, filters: f, limit: 1, offset: 0, count: true } });
    const n = Number(res.headers['x-total-count']);
    return Number.isFinite(n) && n >= 0 ? n : undefined;
  };
  const total = await countOf(filters);
  if (total !== undefined) opts.onTotal?.(total);
  if (total === undefined) {
    yield* pageOffset(t, path, query, { ...opts, withCount: false, onTotal: undefined });
    return;
  }
  if (total <= LIST_CAP) {
    // Roles, access profiles and requests cannot be sorted by ID (ISC answers 400); they sort by creation date.
    yield* pageKnown(t, path, query, total, max, split.byId ? 'id' : 'created');
    return;
  }
  // More than 10,000: read by creation date, oldest first.
  let seen = 0;
  let read = 0;
  const ids = new Set<string>();
  const from = Date.UTC(1990, 0, 1);
  const to = Math.ceil((Date.now() + 86_400_000) / 1000) * 1000;
  const ranges: { a: number; b: number; n: number | undefined }[] = [{ a: from, b: to, n: total }];
  while (ranges.length) {
    const r = ranges.shift()!;
    const n = r.n ?? (await countOf(withRange(filters, r.a, r.b, split.upper)));
    if (!n) continue;
    if (n > LIST_CAP && r.b - r.a > 1000) {
      const mid = r.a + Math.floor((r.b - r.a) / 2000) * 1000;
      const left = await countOf(withRange(filters, r.a, mid, split.upper));
      // With "le" both halves include the middle second, so the right half is counted again (and items are de-duplicated by id below).
      ranges.unshift({ a: r.a, b: mid, n: left }, { a: mid, b: r.b, n: left === undefined || split.upper === 'le' ? undefined : n - left });
      continue;
    }
    if (n > LIST_CAP) (opts.onWarning ?? listWarnings.sink)?.(`More than ${LIST_CAP.toLocaleString('en-US')} items of ${path} were created in the same second (${isoSecond(r.a)}); only the first ${LIST_CAP.toLocaleString('en-US')} of them were read.`);
    const ranged = { ...query, filters: withRange(filters, r.a, r.b, split.upper) };
    // Lists that cannot be sorted by id are read one page after another, oldest first.
    const items = split.byId ? pageKnown(t, path, ranged, n, Infinity) : pageOffset(t, path, { ...ranged, sorters: 'created' }, { ...opts, max: LIST_CAP, withCount: false, onTotal: undefined, onWarning: () => {} });
    for await (const item of items) {
      read++;
      const id = typeof item['id'] === 'string' ? item['id'] : typeof item['accessRequestId'] === 'string' ? `${item['accessRequestId']}|${item['name'] ?? ''}|${(item['requestedFor'] as { id?: string } | undefined)?.id ?? ''}|${item['created'] ?? ''}` : undefined;
      if (id) {
        if (ids.has(id)) continue;
        ids.add(id);
      }
      yield item;
      if (++seen >= max) return;
    }
  }
  if (read < total) {
    (opts.onWarning ?? listWarnings.sink)?.(`${(total - read).toLocaleString('en-US')} of ${total.toLocaleString('en-US')} items of ${path} could not be read by creation date (no date, or changed while reading).`);
  }
}

/** How many pages of one account or entitlement list are read at the same time. */
export const PARALLEL_PAGES = 4;

/**
 * Reads a list whose size is known (at most 10,000) with several page requests
 * at a time, in a stable order (sorted by id), and yields the items in order.
 */
async function* pageKnown(
  t: Transport,
  path: string,
  query: Record<string, string | number | boolean | undefined>,
  n: number,
  max: number,
  sorters = 'id',
): AsyncGenerator<Record<string, unknown>> {
  const offsets: number[] = [];
  for (let o = 0; o < Math.min(n, LIST_CAP, max === Infinity ? LIST_CAP : max + PAGE_SIZE); o += PAGE_SIZE) offsets.push(o);
  const fetchPage = (offset: number) =>
    t.request({ method: 'GET', path, query: { ...query, sorters, limit: Math.min(PAGE_SIZE, LIST_CAP - offset), offset } }).then((r) => (Array.isArray(r.data) ? (r.data as Record<string, unknown>[]) : []));
  const inFlight: Promise<Record<string, unknown>[]>[] = [];
  let next = 0;
  let seen = 0;
  while (next < offsets.length && inFlight.length < PARALLEL_PAGES) inFlight.push(fetchPage(offsets[next++]!));
  const seenIds = new Set<string>();
  let pageNo = 0;
  while (inFlight.length) {
    const page = await inFlight.shift()!;
    if (next < offsets.length) inFlight.push(fetchPage(offsets[next++]!));
    const ids = page.map((d) => d['id']).filter((id): id is string => typeof id === 'string');
    if (pageNo++ > 0 && ids.length > 0 && ids.every((id) => seenIds.has(id))) {
      await Promise.allSettled(inFlight);
      throw new PagingError(`ISC returned the same page twice for ${path} at offset ${offsets[pageNo - 1]}; stopped to avoid reading forever.`);
    }
    for (const id of ids) seenIds.add(id);
    for (const item of page) {
      yield item;
      if (++seen >= max) {
        await Promise.allSettled(inFlight);
        return;
      }
    }
    if (page.length < PAGE_SIZE) {
      // The list was shorter than counted (changed while reading): the rest are empty.
      await Promise.allSettled(inFlight);
      return;
    }
  }
}

/** Offset paging (at most 250 per page) up to ISC's 10,000 limit. */
/** Lists whose page size is smaller than the usual 250 (from the API specification). */
const PAGE_LIMITS: Record<string, number> = { '/roles/v1': 50 };

async function* pageOffset(
  t: Transport,
  path: string,
  query: Record<string, string | number | boolean | undefined>,
  opts: PageListOptions & { knownTotal?: number },
): AsyncGenerator<Record<string, unknown>> {
  const max = opts.max ?? Infinity;
  let offset = 0;
  let seen = 0;
  let total: number | undefined = opts.knownTotal;
  let previousIds = new Set<string>();
  let pageSize = PAGE_LIMITS[path] ?? PAGE_SIZE;
  let shrunk = false;
  for (;;) {
    const first = offset === 0;
    if (offset >= LIST_CAP) {
      (opts.onWarning ?? listWarnings.sink)?.(`ISC lists stop at ${LIST_CAP.toLocaleString('en-US')} items; only the first ${LIST_CAP.toLocaleString('en-US')} of ${path} were read.`);
      return;
    }
    let res;
    try {
      res = await t.request({
        method: 'GET',
        path,
        query: { ...query, limit: Math.min(pageSize, LIST_CAP - offset), offset, ...(first && opts.withCount ? { count: true } : {}) },
      });
    } catch (e) {
      // ISC rejects a page that is larger than the list allows. If SailPoint lowers that size, the
      // page is asked for once more at SMALL_PAGE, and that size is kept for the rest of the list.
      if ((e as { status?: number }).status !== 400 || shrunk || pageSize <= SMALL_PAGE) throw e;
      shrunk = true;
      pageSize = SMALL_PAGE;
      (opts.onWarning ?? listWarnings.sink)?.(`ISC did not accept a page of ${path} at the usual size, so it was read ${SMALL_PAGE} at a time. SailPoint may have lowered the page size of this list.`);
      continue;
    }
    if (first && opts.withCount) {
      const header = Number(res.headers['x-total-count']);
      if (Number.isFinite(header) && header >= 0) {
        total = header;
        opts.onTotal?.(total);
      }
    }
    // Most lists are arrays; a few (form definitions) wrap them in { results: [...] }.
    const body = res.data as Record<string, unknown> | unknown[] | undefined;
    const page = (Array.isArray(body) ? body : body && Array.isArray((body as Record<string, unknown>)['results']) ? (body as Record<string, unknown>)['results'] : []) as Record<string, unknown>[];
    if (first && body !== null && body !== undefined && !Array.isArray(body) && !Array.isArray((body as Record<string, unknown>)['results'])) {
      (opts.onWarning ?? listWarnings.sink)?.(unexpectedForm(`GET ${path}`));
    }
    const ids = new Set(page.map((d) => d['id']).filter((id): id is string => typeof id === 'string'));
    if (!first && ids.size > 0 && [...ids].every((id) => previousIds.has(id))) {
      throw new PagingError(`ISC returned the same page twice for ${path} at offset ${offset}; stopped to avoid reading forever.`);
    }
    previousIds = ids;
    for (const item of page) {
      yield item;
      if (++seen >= max) return;
    }
    if (page.length < Math.min(pageSize, LIST_CAP - offset)) return;
    offset += page.length;
    if (total !== undefined && offset >= total) return;
  }
}

/**
 * Search paging. A single search window stops at 10,000 results, so pages are
 * sorted by id and continued with `searchAfter`, which has no such limit.
 */
/** A page of search results larger than this (as received) makes the next pages smaller. */
export const PAGE_BIG = 8 * 1048576;
const PAGE_AIM = 4 * 1048576;
const PAGE_FIRST = 100;

export async function* pageSearch(
  t: Transport,
  indices: string[],
  query: string,
  options: { includeNested?: boolean; pageSize?: number; max?: number; fields?: string[] } = {},
): AsyncGenerator<Record<string, unknown>> {
  // ISC refuses a search page whose answer is too large (HTTP 413). The page is then asked for
  // again at half the size, down to one document, and the smaller size is kept.
  // How large a record is differs a lot between tenants: an identity with its access, or an
  // account activity with hundreds of attribute changes, can be hundreds of kilobytes. So the
  // first page is small (100), and the size of what arrives decides the following pages: they
  // double while pages stay small, up to 1,000, and shrink when a page arrives larger than
  // PAGE_BIG. One page never fills the memory, and small records are read in few calls.
  let most = Math.min(options.pageSize ?? 1000, 10_000);
  let pageSize = Math.min(most, PAGE_FIRST);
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
    const asked = pageSize;
    let res;
    try {
      res = await t.request({ method: 'POST', path: '/search/v1', query: { limit: asked }, body });
    } catch (e) {
      if ((e as { status?: number }).status !== 413) throw e;
      if (pageSize <= 1) throw Object.assign(new Error('ISC refuses to return one of these records because it is too large on its own (HTTP 413). Narrow the report to fewer fields, or leave that record out with a search query.'), { status: 413 });
      pageSize = Math.max(1, Math.floor(pageSize / 2));
      // A size ISC refused is not tried again.
      most = pageSize;
      continue;
    }
    if (res.bytes === undefined) pageSize = most;
    else if (res.bytes > PAGE_BIG && pageSize > 1) pageSize = Math.max(1, Math.floor((pageSize * PAGE_AIM) / res.bytes));
    else if (res.bytes * 2 <= PAGE_AIM && pageSize < most) pageSize = Math.min(most, pageSize * 2);
    const page = Array.isArray(res.data) ? (res.data as Record<string, unknown>[]) : [];
    if (res.data !== null && res.data !== undefined && !Array.isArray(res.data)) listWarnings.sink?.(unexpectedForm('POST /search/v1'));
    for (const doc of page) {
      yield doc;
      if (++seen >= max) return;
    }
    if (page.length < asked) return;
    const last = page[page.length - 1]!['id'];
    if (typeof last !== 'string' || last === after) return;
    after = last;
  }
}
