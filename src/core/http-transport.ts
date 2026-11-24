import { assertReadOnly, type Request, type Response, type Transport } from './transport.js';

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
  fetch?: typeof fetch;
  /** Called before waiting, for progress output. */
  onWait?: (ms: number, reason: string) => void;
  sleep?: (ms: number) => Promise<void>;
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
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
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
    assertReadOnly(req);
    await this.acquire();
    try {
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

  private release(): void {
    this.active--;
    this.queue.shift()?.();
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
      });
    } catch (e) {
      const cause = (e as { cause?: { code?: string } }).cause?.code;
      throw new Error(
        `Cannot reach ${this.label}${cause ? ` (${cause})` : ''}. Check the tenant address, for example https://yourtenant.api.identitynow.com (demo and partner tenants: https://yourtenant.api.identitynow-demo.com; you can also paste the address of the ISC screen from your browser), and your network or proxy.`,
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
    let refreshed = false;
    for (let attempt = 0; ; attempt++) {
      const token = await this.getToken();
      let res: globalThis.Response;
      try {
        res = await this.f(url, {
          method: req.method,
          headers: {
            authorization: `Bearer ${token}`,
            accept: 'application/json',
            ...(req.body !== undefined ? { 'content-type': 'application/json' } : {}),
          },
          body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
        });
      } catch (e) {
        if (attempt >= maxRetries) throw new Error(`Cannot reach ${this.label}: ${(e as Error).message}`);
        await this.wait(backoff(attempt), 'network error');
        continue;
      }
      if (res.status === 401 && !refreshed) {
        refreshed = true;
        await this.getToken(true);
        continue;
      }
      if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
        const retryAfter = Number(res.headers.get('retry-after'));
        const ms = res.status === 429 && retryAfter > 0 ? retryAfter * 1000 : backoff(attempt);
        await this.wait(ms, res.status === 429 ? 'rate limit' : `HTTP ${res.status}`);
        continue;
      }
      if (!res.ok) {
        let detail = '';
        try {
          const text = await res.text();
          detail = extractMessage(text);
        } catch {
          /* ignore */
        }
        const hint =
          res.status === 403
            ? ' The credential lacks permission for this data; see the permissions table in the README.'
            : '';
        throw new HttpError(res.status, `${req.method} ${req.path} failed with HTTP ${res.status}${detail ? `: ${detail}` : ''}.${hint}`);
      }
      const headers: Record<string, string> = {};
      res.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
      const text = await res.text();
      return { data: text === '' ? null : JSON.parse(text), headers };
    }
  }

  private async wait(ms: number, reason: string): Promise<void> {
    this.opts.onWait?.(ms, reason);
    await this.sleep(ms);
  }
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
