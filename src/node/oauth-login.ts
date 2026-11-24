import { createHash, randomBytes } from 'node:crypto';
import { normalizeBaseUrl } from '../core/http-transport.js';

/**
 * "Sign in with SailPoint": the OAuth 2.0 authorization code flow with PKCE.
 * The user signs in on the tenant's own login page (SSO and MFA included),
 * ISC redirects back to this computer (http://localhost:<port>/callback), and
 * the code is exchanged for a token that carries only that user's permissions.
 * Needs an API client in ISC with the Authorization Code and Refresh Token
 * grant types and that redirect URL.
 */

export interface LoginRequest {
  baseUrl: string;
  clientId: string;
  /** Only for confidential clients; public clients rely on PKCE alone. */
  clientSecret?: string;
  redirectUri: string;
  scope?: string;
}

export interface PendingLogin extends LoginRequest {
  state: string;
  verifier: string;
  authorizeUrl: string;
  created: number;
}

export interface TokenSet {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
}

const b64url = (b: Buffer) => b.toString('base64url');

export function pkce(): { verifier: string; challenge: string } {
  const verifier = b64url(randomBytes(32));
  return { verifier, challenge: b64url(createHash('sha256').update(verifier).digest()) };
}

/** Asks the tenant where its sign-in page is (GET {api}/oauth/info). */
export async function discoverAuthorizeEndpoint(baseUrl: string, f: typeof fetch = fetch): Promise<string> {
  const base = normalizeBaseUrl(baseUrl);
  let res: globalThis.Response;
  try {
    res = await f(`${base}/oauth/info`, { headers: { accept: 'application/json' } });
  } catch {
    throw new Error(`Cannot reach ${new URL(base).host}. Check the tenant address.`);
  }
  if (!res.ok) throw new Error(`The tenant did not return its sign-in address (HTTP ${res.status}). Check the tenant address.`);
  const info = (await res.json()) as { authorizeEndpoint?: string };
  const url = info.authorizeEndpoint;
  if (!url || !/^https?:\/\//.test(url)) throw new Error('The tenant did not return a sign-in address.');
  if (url.startsWith('http://') && !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error('The tenant sign-in address is not HTTPS.');
  return url;
}

export async function startLogin(req: LoginRequest, f: typeof fetch = fetch): Promise<PendingLogin> {
  if (!req.clientId) throw new Error('Enter the OAuth client ID your ISC admin created for identityscope.');
  const endpoint = await discoverAuthorizeEndpoint(req.baseUrl, f);
  const { verifier, challenge } = pkce();
  const state = b64url(randomBytes(24));
  const url = new URL(endpoint);
  url.searchParams.set('client_id', req.clientId);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('redirect_uri', req.redirectUri);
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  if (req.scope) url.searchParams.set('scope', req.scope);
  return { ...req, baseUrl: normalizeBaseUrl(req.baseUrl), state, verifier, authorizeUrl: url.toString(), created: Date.now() };
}

async function tokenRequest(baseUrl: string, form: URLSearchParams, f: typeof fetch): Promise<TokenSet> {
  let res: globalThis.Response;
  try {
    res = await f(`${normalizeBaseUrl(baseUrl)}/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: form,
    });
  } catch {
    throw new Error('Cannot reach the tenant to finish signing in.');
  }
  const data = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!res.ok || !data.access_token) {
    const why = data.error_description ?? data.error ?? `HTTP ${res.status}`;
    throw new Error(`Sign-in was not accepted: ${why}`);
  }
  return { accessToken: data.access_token, refreshToken: data.refresh_token, expiresAt: Date.now() + (data.expires_in ?? 600) * 1000 };
}

export function exchangeCode(p: PendingLogin, code: string, f: typeof fetch = fetch): Promise<TokenSet> {
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: p.redirectUri,
    client_id: p.clientId,
    code_verifier: p.verifier,
  });
  if (p.clientSecret) form.set('client_secret', p.clientSecret);
  return tokenRequest(p.baseUrl, form, f);
}

/** Keeps a signed-in user's token fresh with the refresh token. */
export class SignInSession {
  private tokens: TokenSet;
  private refreshing: Promise<string> | undefined;

  constructor(
    private readonly login: LoginRequest,
    tokens: TokenSet,
    private readonly f: typeof fetch = fetch,
  ) {
    this.tokens = tokens;
  }

  get user(): string | undefined {
    try {
      const payload = JSON.parse(Buffer.from(this.tokens.accessToken.split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>;
      return typeof payload['user_name'] === 'string' ? payload['user_name'] : undefined;
    } catch {
      return undefined;
    }
  }

  token = async (force: boolean): Promise<string> => {
    if (!force && this.tokens.expiresAt > Date.now() + 60_000) return this.tokens.accessToken;
    if (!this.tokens.refreshToken) {
      if (!force && this.tokens.expiresAt > Date.now()) return this.tokens.accessToken;
      throw new Error('Your sign-in has expired. Sign in again.');
    }
    if (!this.refreshing) {
      const form = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: this.tokens.refreshToken, client_id: this.login.clientId });
      if (this.login.clientSecret) form.set('client_secret', this.login.clientSecret);
      this.refreshing = tokenRequest(this.login.baseUrl, form, this.f)
        .then((t) => {
          this.tokens = { ...t, refreshToken: t.refreshToken ?? this.tokens.refreshToken };
          return this.tokens.accessToken;
        })
        .catch(() => {
          throw new Error('Your sign-in has expired. Sign in again.');
        })
        .finally(() => (this.refreshing = undefined));
    }
    return this.refreshing;
  };
}
