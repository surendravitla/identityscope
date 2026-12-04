import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { pkce } from '../node/oauth-login.js';
import { startUiServer } from '../node/ui-server.js';
import { startMockIsc, type MockOptions } from './mock-isc.js';

async function setup(mockOpts: MockOptions = {}) {
  const mock = await startMockIsc(mockOpts);
  const home = mkdtempSync(join(tmpdir(), 'iscr-signin-'));
  const ui = await startUiServer({ home, env: {} });
  const base = ui.url.split('/#')[0]!;
  const port = new URL(base).port;
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'x-isc-reports-key': ui.token, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: (await res.json()) as Record<string, any> };
  };
  /** Plays the browser: open the sign-in page, follow ISC's redirect back to the screen. */
  const browserSignIn = async (clientId = 'reports-app') => {
    const start = await call('/api/login/start', 'POST', { baseUrl: mock.url, clientId });
    assert.equal(start.status, 200, JSON.stringify(start.data));
    const authorize = await fetch(start.data['authorizeUrl'], { redirect: 'manual' });
    const back = authorize.headers.get('location');
    assert.ok(back, `ISC did not redirect (${authorize.status})`);
    const page = await fetch(back);
    return { start, back, page, html: await page.text() };
  };
  return {
    mock,
    ui,
    home,
    port,
    call,
    browserSignIn,
    close: async () => {
      await ui.close();
      await mock.close();
    },
  };
}

describe('Sign in with SailPoint', () => {
  it('builds a PKCE pair as RFC 7636 describes', async () => {
    const { verifier, challenge } = pkce();
    assert.match(verifier, /^[A-Za-z0-9_-]{43}$/);
    const { createHash } = await import('node:crypto');
    assert.equal(challenge, createHash('sha256').update(verifier).digest('base64url'));
  });

  it('signs in through the tenant, then runs reports with the user\'s own token', async () => {
    const t = await setup();
    try {
      const { start, back, page, html } = await t.browserSignIn();
      const auth = new URL(start.data['authorizeUrl']);
      assert.equal(auth.pathname, '/oauth/authorize', 'uses the address the tenant publishes in /oauth/info');
      assert.equal(auth.searchParams.get('client_id'), 'reports-app');
      assert.equal(auth.searchParams.get('redirect_uri'), `http://localhost:${t.port}/callback`);
      assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
      assert.ok((auth.searchParams.get('state') ?? '').length >= 32);
      assert.match(back, /^http:\/\/localhost:\d+\/callback\?state=.+&code=/);
      assert.equal(page.status, 200);
      assert.match(html, /You are signed in/);
      const st = await t.call('/api/state');
      assert.equal(st.data['connected'], true);
      assert.equal(st.data['signedInAs'], 'alice');
      const run = await t.call('/api/run', 'POST', { id: 'privileged-access' });
      assert.equal(run.status, 202);
      // Without the "remember" tick nothing about the tenant is kept for next time.
      assert.deepEqual(JSON.parse(readFileSync(join(t.home, 'settings.json'), 'utf8')), {});
      // With the tick the tenant and client ID are kept, never a secret; forgetting removes them.
      const kept = await t.call('/api/login/start', 'POST', { baseUrl: t.mock.url, clientId: 'reports-app', remember: true });
      assert.equal(kept.status, 200);
      assert.deepEqual(JSON.parse(readFileSync(join(t.home, 'settings.json'), 'utf8')), { signIn: { baseUrl: t.mock.url, clientId: 'reports-app' } });
      await t.call('/api/login/forget', 'POST', {});
      assert.deepEqual(JSON.parse(readFileSync(join(t.home, 'settings.json'), 'utf8')), {});
      assert.equal(existsSync(join(t.home, 'secrets.json')), false);
      // The same sign-in link cannot be used twice.
      const replay = await fetch(back);
      assert.equal(replay.status, 400);
      assert.match(await replay.text(), /unknown or expired/);
    } finally {
      await t.close();
    }
  });

  it('refuses a callback that this screen did not start', async () => {
    const t = await setup();
    try {
      const forged = await fetch(`http://localhost:${t.port}/callback?state=made-up&code=stolen`);
      assert.equal(forged.status, 400);
      assert.equal((await t.call('/api/state')).data['connected'], false);
    } finally {
      await t.close();
    }
  });

  it('reports a refused sign-in', async () => {
    const t = await setup({ denyLogin: true });
    try {
      const { page, html } = await t.browserSignIn();
      assert.equal(page.status, 400);
      assert.match(html, /ISC answered: access_denied/);
      assert.equal((await t.call('/api/state')).data['connected'], false);
    } finally {
      await t.close();
    }
  });

  it('explains a wrong tenant address', async () => {
    const t = await setup();
    try {
      const r = await t.call('/api/login/start', 'POST', { baseUrl: 'http://127.0.0.1:1', clientId: 'x' });
      assert.equal(r.status, 400);
      assert.match(r.data['error'], /Cannot reach 127\.0\.0\.1:1/);
    } finally {
      await t.close();
    }
  });

  it('refreshes the token when it is about to expire', async () => {
    const t = await setup({ signInTokenSeconds: 5 });
    try {
      await t.browserSignIn();
      const r = await t.call('/api/doctor', 'POST', {});
      assert.match(r.data['text'], /OK {3}Access: Sources/);
      assert.ok(t.mock.refreshes >= 1, 'a short-lived token was refreshed');
    } finally {
      await t.close();
    }
  });

  it('does not let a sign-in be saved for automatic runs', async () => {
    const t = await setup();
    try {
      await t.browserSignIn();
      const r = await t.call('/api/remember', 'POST', { remember: true });
      assert.equal(r.status, 400);
      assert.match(r.data['error'], /sign-ins expire/);
    } finally {
      await t.close();
    }
  });
});
