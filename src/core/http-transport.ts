import { refusalAdvice, refusalKind, type RefusalKind } from './refusal.js';
import { assertReadOnly, type Request, type Response, type Transport } from './transport.js';

/** Calls this program made that ISC marked as deprecated (`X-Deprecated: true` or a `Deprecation` header). */
export const deprecatedSeen = new Set<string>();
/** For deprecated calls that came with a `Sunset` header: the date ISC gave. */
export const sunsetSeen = new Map<string, string>();
/** Calls ISC answered with "too many requests" since the program started, and how often. Kept in memory only. */
export const limitedSeen = new Map<string, number>();

/** The call without the IDs in its path, so the same call on different objects counts as one. */
const callName = (req: Request): string => `${req.method} ${req.path.replace(/\/[A-Za-z0-9-]{20,}(?=\/|$)/g, '/{id}')}`;

export interface HttpTransportOptions {
  /**
   * API base, e.g. `https://acme.api.identitynow.com`. A bare tenant name
   * (`acme`) expands to that form.
   */
  baseUrl: string;
  /** Client credentials (personal access token or API client). Not needed with tokenProvider. */
  clientId?: string;
  clientSecret?: string;
  /**
   * Supplies access tokens instead of client credentials, for example a user's
   * sign-in session. `force` asks for a new token after a 401.
   */
  tokenProvider?: (force: boolean) => Promise<string>;
  /** Retries for rate limits and temporary errors. Default 6. */
  maxRetries?: number;
  /** Requests running at the same time. Default 4. */
  concurrency?: number;
  /**
   * Once ISC has limited a request, later requests are spaced out so that no more than this
   * many start within `windowMs`. Default 80 in 10 seconds, a little under ISC's published
   * default of 100 per sign-in client.
   */
  perWindow?: number;
  windowMs?: number;
  fetch?: typeof fetch;
  /** Called before waiting, for progress output. */
  onWait?: (ms: number, reason: string) => void;
  /** How long one request may take, answer included, before it is tried again. Default 90 seconds. */
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /** The read-only check for every request. Default: the ISC allow-list (assertReadOnly). */
  allow?: (req: Request) => void;
}

/**
 * Turns what people type or copy into the tenant's API address:
 * - a short name: acme -> https://acme.api.identitynow.com
 * - the address of the ISC screen, as copied from the browser:
 *   https://acme.identitynow-demo.com/ui/d/mysailpoint -> https://acme.api.identitynow-demo.com
 * - an API address, with or without a version: https://acme.api.identitynow.com/v3 -> unchanged base
 */
export function normalizeBaseUrl(input: string): string {
  let v = input.trim();
  if (/^[a-z0-9-]+$/i.test(v)) return `https://${v}.api.identitynow.com`;
  if (!/^https?:\/\//i.test(v)) v = `https://${v}`;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return v.replace(/\/+$/, '');
  }
  // The ISC screen's address: insert ".api" for SailPoint's own domains.
  const m = /^([a-z0-9-]+)\.(identitynow(?:-demo)?\.com)$/i.exec(u.hostname);
  if (m) {
    u.hostname = `${m[1]}.api.${m[2]}`;
    u.pathname = '/';
  }
  const path = u.pathname.replace(/\/+$/, '').replace(/\/(v3|beta|v20\d\d)$/i, '');
  return `${u.protocol}//${u.host}${/\/(ui|oauth)\b/i.test(path) ? '' : path}`;
}

export class HttpError extends Error {
  /** Why ISC refused, as far as the status and its message tell. */
  readonly kind: RefusalKind;
  /** ISC's own message, when it sent one. */
  readonly detail: string;
  /** How long ISC asked to wait, when it said. */
  readonly retryAfterSeconds?: number;

  constructor(
    readonly status: number,
    message: string,
    info: { detail?: string; retryAfterSeconds?: number } = {},
  ) {
    super(message);
    this.name = 'HttpError';
    this.detail = info.detail ?? '';
    this.kind = refusalKind(status, this.detail);
    this.retryAfterSeconds = info.retryAfterSeconds;
  }
}

/**
 * Talks to ISC over HTTPS with OAuth client credentials (a personal access
 * token or API client). Handles token refresh, rate limits (429 + Retry-After)
 * and temporary server errors. Never logs credentials or tokens.
 */
export class HttpTransport implements Transport {
  readonly label: string;
  private readonly base: string;
  private token: { value: string; expires: number } | undefined;
  private tokenPromise: Promise<string> | undefined;
  private active = 0;
  /** Set once ISC has limited a request; later requests are then spaced out. */
  private paced = false;
  private recent: number[] = [];
  private readonly queue: (() => void)[] = [];
  private readonly f: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly opts: HttpTransportOptions) {
    if (!opts.tokenProvider && (!opts.clientId || !opts.clientSecret)) throw new Error('Client ID and client secret are required');
    this.base = normalizeBaseUrl(opts.baseUrl);
    this.label = new URL(this.base).host;
    this.f = opts.fetch ?? fetch;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  async request(req: Request): Promise<Response> {
    (this.opts.allow ?? assertReadOnly)(req);
    if (req.signal?.aborted) throw cancelled();
    await this.acquire();
    try {
      await this.turn(req.signal);
      return await this.send(req);
    } finally {
      this.release();
    }
  }

  private async acquire(): Promise<void> {
    const limit = this.opts.concurrency ?? 4;
    if (this.active < limit) {
      this.active++;
      return;
    }
    await new Promise<void>((r) => this.queue.push(r));
    this.active++;
  }

  /**
   * Spaces requests out once ISC has limited one. Until then requests go as fast as the
   * tenant answers, because many tenants allow more than the default.
   */
  private async turn(signal?: AbortSignal): Promise<void> {
    const span = this.opts.windowMs ?? 10_000;
    const now = Date.now();
    while (this.recent.length && now - this.recent[0]! >= span) this.recent.shift();
    // Requests are counted from the start, so the count is right at the moment ISC first limits one.
    if (this.paced && this.recent.length >= (this.opts.perWindow ?? 80)) {
      const oldest = this.recent.shift()!;
      await this.wait(Math.max(0, oldest + span - now), "keeping under ISC's request limit", signal);
    }
    this.recent.push(Date.now());
  }

  private release(): void {
    this.active--;
    this.queue.shift()?.();
  }

  /** The current access token, for a second API that accepts it (NERM). Never logged or shown. */
  accessToken(force = false): Promise<string> {
    return this.getToken(force);
  }

  private async getToken(force = false): Promise<string> {
    if (this.opts.tokenProvider) return this.opts.tokenProvider(force);
    if (!force && this.token && this.token.expires > Date.now() + 60_000) return this.token.value;
    if (!this.tokenPromise) {
      this.tokenPromise = this.fetchToken().finally(() => (this.tokenPromise = undefined));
    }
    return this.tokenPromise;
  }

  private async fetchToken(): Promise<string> {
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: this.opts.clientId ?? '',
      client_secret: this.opts.clientSecret ?? '',
    });
    let res: globalThis.Response;
    try {
      res = await this.f(`${this.base}/oauth/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body,
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 90_000),
      });
    } catch (e) {
      const cause = (e as { cause?: { code?: string } }).cause?.code;
      throw new Error(
        `Cannot reach ${this.label}${cause ? ` (${cause})` : ''}. Check the tenant address, for example https://yourtenant.api.identitynow.com (demo and partner tenants: https://yourtenant.api.identitynow-demo.com; you can also paste the address of the ISC screen from your browser), and your network or proxy. Behind a company proxy, start the program with NODE_USE_ENV_PROXY=1 and HTTPS_PROXY set; if the proxy inspects traffic, also set NODE_EXTRA_CA_CERTS to your company's certificate file.`,
      );
    }
    if (!res.ok) {
      throw new HttpError(res.status, `Sign-in to ${this.label} failed (HTTP ${res.status}). Check the client ID and secret.`);
    }
    const data = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!data.access_token) throw new Error(`Sign-in to ${this.label} returned no access token`);
    this.token = { value: data.access_token, expires: Date.now() + (data.expires_in ?? 600) * 1000 };
    return this.token.value;
  }

  private async send(req: Request): Promise<Response> {
    const url = new URL(this.base + req.path);
    for (const [k, v] of Object.entries(req.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
    const maxRetries = this.opts.maxRetries ?? 6;
    const timeoutMs = this.opts.timeoutMs ?? 90_000;
    let refreshed = false;
    for (let attempt = 0; ; attempt++) {
      if (req.signal?.aborted) throw cancelled();
      const token = await this.getToken();
      // One limit for the whole exchange: a connection that stays open without
      // an answer (or stops halfway through the answer) is cut and tried again.
      const ctl = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        ctl.abort();
      }, timeoutMs);
      const relay = () => ctl.abort();
      req.signal?.addEventListener('abort', relay, { once: true });
      let res: globalThis.Response;
      let text: string;
      try {
        res = await this.f(url, {
          method: req.method,
          headers: {
            authorization: `Bearer ${token}`,
            accept: 'application/json',
            ...(req.body !== undefined ? { 'content-type': 'application/json' } : {}),
            ...(req.experimental ? { 'X-SailPoint-Experimental': 'true' } : {}),
          },
          body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
          signal: ctl.signal,
        });
        text = await res.text();
      } catch (e) {
        if (req.signal?.aborted) throw cancelled();
        const why = timedOut ? `no answer within ${Math.round(timeoutMs / 1000)} seconds` : (e as Error).message;
        if (attempt >= maxRetries) throw new Error(`Cannot reach ${this.label}: ${why} (${req.method} ${req.path}, tried ${attempt + 1} times).`);
        await this.wait(backoff(attempt), timedOut ? 'no answer from ISC, trying again' : 'network error, trying again', req.signal);
        continue;
      } finally {
        clearTimeout(timer);
        req.signal?.removeEventListener('abort', relay);
      }
      if (res.status === 401 && !refreshed) {
        refreshed = true;
        await this.getToken(true);
        continue;
      }
      const retryAfter = Number(res.headers.get('retry-after'));
      if (res.status === 429) {
        limitedSeen.set(callName(req), (limitedSeen.get(callName(req)) ?? 0) + 1);
        this.paced = true;
      }
      // A wait longer than this is not sat out: asking again early only uses up the allowance.
      const tooLong = res.status === 429 && retryAfter > LONG_WAIT / 1000;
      if ((res.status === 429 || res.status >= 500) && attempt < maxRetries && !tooLong) {
        if (res.status === 429 && retryAfter > 0) {
          // The whole time ISC asked for, in pieces of two minutes at most so that progress shows and Stop works.
          for (let left = retryAfter * 1000; left > 0; left -= MAX_WAIT) await this.wait(Math.min(left, MAX_WAIT), 'ISC is limiting requests', req.signal);
        } else {
          await this.wait(backoff(attempt), res.status === 429 ? 'ISC is limiting requests' : `HTTP ${res.status}`, req.signal);
        }
        continue;
      }
      if (!res.ok) {
        const detail = extractMessage(text);
        const info = { detail, ...(retryAfter > 0 ? { retryAfterSeconds: retryAfter } : {}) };
        const advice = refusalAdvice(refusalKind(res.status, detail), info.retryAfterSeconds);
        throw new HttpError(res.status, `${req.method} ${req.path} failed with HTTP ${res.status}${detail ? `: ${detail}` : ''}.${advice ? ` ${advice}` : ''}`, info);
      }
      const headers: Record<string, string> = {};
      res.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
      const deprecation = headers['deprecation'];
      if (/^true$/i.test(headers['x-deprecated'] ?? '') || (deprecation !== undefined && !/^false$/i.test(deprecation))) {
        deprecatedSeen.add(callName(req));
        if (headers['sunset']) sunsetSeen.set(callName(req), headers['sunset']);
      }
      return { data: text === '' ? null : JSON.parse(text), headers, bytes: text.length };
    }
  }

  private async wait(ms: number, reason: string, signal?: AbortSignal): Promise<void> {
    this.opts.onWait?.(ms, reason);
    if (!signal) return this.sleep(ms);
    if (signal.aborted) throw cancelled();
    let onAbort: () => void = () => {};
    const aborted = new Promise<void>((r) => (onAbort = r));
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      await Promise.race([this.sleep(ms), aborted]);
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
    if (signal.aborted) throw cancelled();
  }
}

const MAX_WAIT = 120_000;
/** ISC asking to wait longer than this ends the read with a message that says how long. */
const LONG_WAIT = 600_000;

/** Thrown when a request is cancelled (the Stop button). */
function cancelled(): Error {
  return Object.assign(new Error('Stopped.'), { name: 'Stopped' });
}

function backoff(attempt: number): number {
  return Math.min(30_000, 1000 * 2 ** attempt) + Math.floor(Math.random() * 250);
}

function extractMessage(text: string): string {
  try {
    const j = JSON.parse(text) as Record<string, unknown>;
    const msgs = j['messages'] as { text?: string }[] | undefined;
    if (Array.isArray(msgs) && msgs[0]?.text) return msgs[0].text;
    for (const k of ['detailCode', 'message', 'error_description', 'error']) if (typeof j[k] === 'string') return j[k] as string;
  } catch {
    /* not JSON */
  }
  return text.slice(0, 200);
}
