import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HttpTransport, normalizeBaseUrl } from '../core/http-transport.js';
import { assertReadOnly, pageList, pageSearch } from '../core/transport.js';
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

describe('lists longer than 10,000', () => {
  // A list like ISC's: refuses offsets from 10,000, honours created ranges, returns a count.
  const big = (all: number, undated = 0) => {
    const STEP = 60_000;
    const T0 = Math.floor((Date.now() - (all + 10) * STEP) / 1000) * 1000;
    const calls: string[] = [];
    const t = {
      async request(req: { method: string; path: string; query?: Record<string, string | number | boolean | undefined> }) {
        assertReadOnly(req as never);
        const q = req.query ?? {};
        const f = String(q['filters'] ?? '');
        calls.push(f);
        const off = Number(q['offset'] ?? 0);
        const lim = Number(q['limit'] ?? 250);
        if (off >= 10_000) throw Object.assign(new Error('offset too large'), { status: 400 });
        let lo = 0;
        let hi = all;
        const ranged = /created (ge|lt|le) /.test(f);
        for (const m of f.matchAll(/created ge ([^) ]+)/g)) lo = Math.max(lo, Math.ceil((Date.parse(m[1]!) - T0) / STEP));
        const lt = /created lt ([^) ]+)/.exec(f);
        const le = /created le ([^) ]+)/.exec(f);
        if (lt) hi = Math.min(hi, Math.ceil((Date.parse(lt[1]!) - T0) / STEP));
        if (le) hi = Math.min(hi, Math.floor((Date.parse(le[1]!) - T0) / STEP) + 1);
        lo = Math.max(0, lo);
        hi = Math.max(lo, hi);
        const n = Math.max(0, Math.min(lim, hi - lo - off));
        const total = hi - lo + (ranged ? 0 : undated);
        const data = Array.from({ length: n }, (_, k) => ({ id: `i${lo + off + k}`, name: `Item ${lo + off + k}`, created: new Date(T0 + (lo + off + k) * STEP).toISOString() }));
        return { status: 200, data, headers: { 'x-total-count': String(total) } };
      },
    };
    return { t: t as never, calls };
  };

  for (const path of ['/roles/v1', '/access-profiles/v1', '/access-request-status/v1', '/accounts/v1']) {
    it(`${path}: reads every item once`, async () => {
      const { t } = big(23_456);
      const seen = new Set<string>();
      let n = 0;
      for await (const item of pageList(t, path, {}, { max: 1_000_000 })) {
        seen.add(String(item['id']));
        n++;
      }
      assert.equal(n, 23_456);
      assert.equal(seen.size, 23_456, 'no item twice');
    });
  }

  it('keeps the caller\'s own filter', async () => {
    const { t, calls } = big(12_000);
    let n = 0;
    for await (const _ of pageList(t, '/roles/v1', { filters: 'enabled eq true' }, { max: 1_000_000 })) n++;
    assert.equal(n, 12_000);
    assert.ok(calls.every((f) => f.includes('enabled eq true')));
  });

  it('says so when items cannot be read, to the caller or to the shared sink', async () => {
    const { listWarnings } = await import('../core/transport.js');
    const { t } = big(12_000, 7);
    const own: string[] = [];
    for await (const _ of pageList(t, '/roles/v1', {}, { max: 1_000_000, onWarning: (m) => own.push(m) })) void _;
    assert.equal(own.length, 1);
    assert.match(own[0]!, /7 of 12,007/);
    const shared: string[] = [];
    listWarnings.sink = (m) => shared.push(m);
    try {
      for await (const _ of pageList(t, '/roles/v1', {}, { max: 1_000_000 })) void _;
    } finally {
      listWarnings.sink = undefined;
    }
    assert.match(shared[0]!, /7 of 12,007/);
  });

  it('a list that cannot be split says it stopped at 10,000', async () => {
    const { t } = big(15_000);
    const warned: string[] = [];
    let n = 0;
    for await (const _ of pageList(t, '/workgroups/v1', {}, { max: 1_000_000, onWarning: (m) => warned.push(m) })) n++;
    assert.equal(n, 10_000);
    assert.equal(warned.length, 1);
  });
});

describe('search answers ISC refuses as too large (HTTP 413)', () => {
  it('asks for smaller pages and still reads every record once', async () => {
    const mock = await startMockIsc({ searchLimitBytes: 60_000 });
    try {
      const t = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
      const ids = new Set<string>();
      const { pageSearch } = await import('../core/transport.js');
      for await (const d of pageSearch(t, ['identities'], '*')) ids.add(String(d['id']));
      const all = await startMockIsc();
      try {
        const t2 = new HttpTransport({ baseUrl: all.url, clientId: 'test-client', clientSecret: 'test-secret' });
        let n = 0;
        for await (const _ of pageSearch(t2, ['identities'], '*')) n++;
        assert.equal(ids.size, n, 'the same records as without the limit');
      } finally {
        await all.close();
      }
      const searches = mock.log.filter((l) => l.path === '/search/v1');
      assert.ok(searches.some((l) => l.status === 413), 'the first, large page was refused');
      assert.ok(searches.filter((l) => l.status === 413).length < 12, 'the smaller size is kept, not rediscovered for every page');
    } finally {
      await mock.close();
    }
  });

  it('says so plainly when a single record is too large', async () => {
    const mock = await startMockIsc({ searchLimitBytes: 10 });
    try {
      const t = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
      const { pageSearch } = await import('../core/transport.js');
      await assert.rejects(async () => {
        for await (const _ of pageSearch(t, ['identities'], '*')) void _;
      }, /too large on its own/);
    } finally {
      await mock.close();
    }
  });

  it('a report asks only for the fields it names, and still pages by id', async () => {
    const mock = await startMockIsc();
    try {
      const t = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
      const r = await runReport(findBuiltin('direct-reports-per-manager')!, { transport: t });
      assert.ok(r.rows.length > 0);
      const asked = mock.log.filter((l) => l.path === '/search/v1').map((l) => ((l.body as { queryResultFilter?: { includes?: string[] } }).queryResultFilter?.includes ?? []).slice().sort());
      assert.deepEqual(asked[0], ['id', 'inactive', 'manager'], 'not the accounts and access of every identity');
      // Summarising by another field in the screen asks for that field too.
      const g = await runReport(findBuiltin('new-identities')!, { transport: t, groupBy: ['identity.attributes.department'] });
      assert.ok(g.rows.length > 0);
      const last = mock.log.filter((l) => l.path === '/search/v1').pop()!;
      assert.ok(((last.body as { queryResultFilter: { includes: string[] } }).queryResultFilter.includes).includes('attributes'));
    } finally {
      await mock.close();
    }
  });
});

describe('search pages of very large records', () => {
  it('asks for smaller pages once a page arrives very large, and still returns every record', async () => {
    const asked: number[] = [];
    const t = {
      request: async (r: { query?: Record<string, unknown>; body?: unknown }) => {
        const n = Number(r.query!['limit']);
        asked.push(n);
        const after = (r.body as { searchAfter?: string[] }).searchAfter;
        const start = after ? Number(after[0]) + 1 : 0;
        const data = Array.from({ length: Math.max(0, Math.min(n, 900 - start)) }, (_, k) => ({ id: String(start + k).padStart(6, '0') }));
        // Each record "weighs" 100,000 characters.
        return { data, headers: {}, bytes: data.length * 100_000 };
      },
    };
    let n = 0;
    for await (const _ of pageSearch(t as never, ['identities'], '*')) n++;
    assert.equal(n, 900);
    assert.equal(asked[0], 100, 'the first page is small');
    assert.ok(asked.slice(1).every((x) => x <= 45), 'after a 10 MB page the following pages hold about 4 MB');
  });
  it('grows the pages when the records are small', async () => {
    const asked: number[] = [];
    let sent = 0;
    const t = {
      request: async (r: { query?: Record<string, unknown> }) => {
        const n = Math.min(Number(r.query!['limit']), 5000 - sent);
        asked.push(Number(r.query!['limit']));
        const data = Array.from({ length: n }, () => ({ id: String(sent++).padStart(6, '0') }));
        return { data, headers: {}, bytes: n * 300 };
      },
    };
    for await (const _ of pageSearch(t as never, ['identities'], '*', { fields: ['id', 'name', 'attributes'] })) void _;
    assert.deepEqual(asked.slice(0, 6), [100, 200, 400, 800, 1000, 1000], 'small records: pages grow to 1,000');
    asked.length = 0;
    sent = 0;
    for await (const _ of pageSearch(t as never, ['identities'], '*')) void _;
    assert.deepEqual(asked.slice(0, 5), [100, 200, 400, 800, 1000], 'the size of the answer decides, not the kind of record');
  });
});
