import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HttpTransport, normalizeBaseUrl } from '../core/http-transport.js';
import { assertReadOnly, pageList } from '../core/transport.js';
import { runReport } from '../core/engine.js';
import { findBuiltin } from '../reports/library.js';
import { startMockIsc } from './mock-isc.js';

describe('HttpTransport', () => {
  it('normalizes tenant addresses', () => {
    assert.equal(normalizeBaseUrl('acme'), 'https://acme.api.identitynow.com');
    assert.equal(normalizeBaseUrl('https://acme.api.identitynow.com/v3/'), 'https://acme.api.identitynow.com');
    assert.equal(normalizeBaseUrl('acme.api.identitynow-demo.com'), 'https://acme.api.identitynow-demo.com');
    assert.equal(normalizeBaseUrl('https://partner12345.identitynow-demo.com/ui/d/mysailpoint'), 'https://partner12345.api.identitynow-demo.com', 'the browser address of a demo tenant');
    assert.equal(normalizeBaseUrl('partner12345.identitynow-demo.com'), 'https://partner12345.api.identitynow-demo.com');
    assert.equal(normalizeBaseUrl('https://acme.identitynow.com/ui/a/admin/dashboard'), 'https://acme.api.identitynow.com');
    assert.equal(normalizeBaseUrl('  https://acme.api.identitynow.com/beta  '), 'https://acme.api.identitynow.com');
    assert.equal(normalizeBaseUrl('http://127.0.0.1:4000'), 'http://127.0.0.1:4000', 'test servers stay as they are');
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
      assert.equal((res.data as unknown[]).length, 4);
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
      assert.equal((res.data as unknown[]).length, 4);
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

  it('stops instead of looping when ISC repeats a page', async () => {
    const mock = await startMockIsc({ repeatPages: true });
    try {
      const t = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
      const read = async () => {
        let n = 0;
        for await (const _ of pageList(t, '/accounts/v1')) n++;
        return n;
      };
      await assert.rejects(read(), /returned the same page twice for \/accounts\/v1 at offset 250/);
      assert.equal(mock.log.filter((l) => l.path === '/accounts/v1').length, 3, 'one count request, then two pages');
    } finally {
      await mock.close();
    }
  });

  it('reports the total and stops when it is reached', async () => {
    const mock = await startMockIsc();
    try {
      const t = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
      let total: number | undefined;
      let n = 0;
      for await (const _ of pageList(t, '/accounts/v1', {}, { withCount: true, onTotal: (x) => (total = x) })) n++;
      assert.equal(total, 304);
      assert.equal(n, 304);
      const calls = mock.log.filter((l) => l.path === '/accounts/v1');
      assert.equal(calls[0]!.query['count'], 'true');
      assert.equal(calls[1]!.query['count'], undefined, 'only the first page asks for the count');
    } finally {
      await mock.close();
    }
  });

  it('the uncorrelated report stays correct when ISC ignores the filter', async () => {
    const mock = await startMockIsc({ ignoreAccountFilters: true });
    try {
      const t = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
      const lines: string[] = [];
      const r = await runReport(findBuiltin('uncorrelated-accounts')!, { transport: t, onProgress: (m) => lines.push(m) });
      assert.equal(r.rows.length, 4);
      assert.ok(lines.some((l) => /^Accounts: 0 of 304 read$/.test(l)), lines.join('\n'));
      assert.ok(lines.some((l) => /^Accounts: 304 of 304 read$/.test(l)), lines.join('\n'));
      assert.equal(new Set(lines).size, lines.length, 'no line is printed twice');
    } finally {
      await mock.close();
    }
  });
});

describe('unreachable tenants', () => {
  it('says the address cannot be reached instead of "fetch failed"', async () => {
    const t = new HttpTransport({ baseUrl: 'http://127.0.0.1:1', clientId: 'a', clientSecret: 'b', maxRetries: 0 });
    await assert.rejects(t.request({ method: 'GET', path: '/sources/v1' }), /Cannot reach 127\.0\.0\.1:1( \(\w+\))?\. Check the tenant address/);
  });
});
