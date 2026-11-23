import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HttpTransport, normalizeBaseUrl } from '../core/http-transport.js';
import { assertReadOnly } from '../core/transport.js';
import { startMockIsc } from './mock-isc.js';

describe('HttpTransport', () => {
  it('normalizes tenant addresses', () => {
    assert.equal(normalizeBaseUrl('acme'), 'https://acme.api.identitynow.com');
    assert.equal(normalizeBaseUrl('https://acme.api.identitynow.com/v3/'), 'https://acme.api.identitynow.com');
    assert.equal(normalizeBaseUrl('acme.api.identitynow-demo.com'), 'https://acme.api.identitynow-demo.com');
  });

  it('signs in once and reuses the token', async () => {
    const mock = await startMockIsc();
    try {
      const t = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
      await t.request({ method: 'GET', path: '/sources/v1' });
      await t.request({ method: 'GET', path: '/sources/v1' });
      assert.equal(mock.tokensIssued, 1);
      const tokenCall = mock.log.find((l) => l.path === '/oauth/token');
      assert.ok(tokenCall);
    } finally {
      await mock.close();
    }
  });

  it('gets a new token once when ISC says the token expired', async () => {
    const mock = await startMockIsc({ expireTokenOnce: true });
    try {
      const t = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
      const res = await t.request({ method: 'GET', path: '/sources/v1' });
      assert.equal((res.data as unknown[]).length, 3);
      assert.equal(mock.tokensIssued, 2);
    } finally {
      await mock.close();
    }
  });

  it('waits as long as Retry-After says when rate limited', async () => {
    const mock = await startMockIsc({ rateLimitFirst: 2 });
    const waits: number[] = [];
    try {
      const t = new HttpTransport({
        baseUrl: mock.url,
        clientId: 'test-client',
        clientSecret: 'test-secret',
        sleep: async (ms) => {
          waits.push(ms);
        },
      });
      const res = await t.request({ method: 'GET', path: '/sources/v1' });
      assert.equal((res.data as unknown[]).length, 3);
      assert.deepEqual(waits, [2000, 2000]);
    } finally {
      await mock.close();
    }
  });

  it('gives up after the retry limit with a clear message', async () => {
    const mock = await startMockIsc({ rateLimitFirst: 100 });
    try {
      const t = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret', maxRetries: 2, sleep: async () => {} });
      await assert.rejects(t.request({ method: 'GET', path: '/sources/v1' }), /HTTP 429/);
    } finally {
      await mock.close();
    }
  });

  it('reports a failed sign-in without revealing the secret', async () => {
    const mock = await startMockIsc();
    try {
      const t = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'wrong-secret-value' });
      await assert.rejects(t.request({ method: 'GET', path: '/sources/v1' }), (e: Error) => {
        assert.match(e.message, /Sign-in to 127\.0\.0\.1:\d+ failed \(HTTP 401\)/);
        assert.ok(!e.message.includes('wrong-secret-value'));
        return true;
      });
    } finally {
      await mock.close();
    }
  });

  it('refuses anything that could change the tenant', () => {
    assert.throws(() => assertReadOnly({ method: 'POST', path: '/accounts/v1' }), /Refusing POST \/accounts\/v1/);
    assert.throws(() => assertReadOnly({ method: 'GET', path: '/accounts/v1/abc/disable' }), /Refusing/);
    assert.throws(() => assertReadOnly({ method: 'POST', path: '/search/v1/aggregate' }), /Refusing/);
    assert.doesNotThrow(() => assertReadOnly({ method: 'GET', path: '/certifications/v1/abc-123/access-review-items' }));
  });

  it('explains permission errors', async () => {
    const fake: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/oauth/token')) return new Response(JSON.stringify({ access_token: 't', expires_in: 600 }), { status: 200 });
      return new Response(JSON.stringify({ messages: [{ text: 'The server understood the request but refuses to authorize it.' }] }), { status: 403 });
    };
    const t = new HttpTransport({ baseUrl: 'acme', clientId: 'a', clientSecret: 'b', fetch: fake });
    await assert.rejects(t.request({ method: 'GET', path: '/sources/v1' }), /HTTP 403: The server understood.*permissions table/);
  });
});
