import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { credentialsOverview, isBroad, ownTokenExpiry, withoutSecrets } from '../core/credentials.js';
import { runChecks } from '../core/checks.js';
import { HttpTransport } from '../core/http-transport.js';
import { assertReadOnly, type Transport } from '../core/transport.js';
import { runDoctor } from '../node/doctor.js';
import { startUiServer } from '../node/ui-server.js';
import { NOW, startMockIsc, type MockIsc } from './mock-isc.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let mock: MockIsc;
let t: HttpTransport;
before(async () => {
  mock = await startMockIsc();
  t = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
});
after(() => mock.close());

describe('API credentials', () => {
  it('only reads: both lists are allowed GETs, nothing else on them', () => {
    assert.doesNotThrow(() => assertReadOnly({ method: 'GET', path: '/personal-access-tokens/v1' }));
    assert.doesNotThrow(() => assertReadOnly({ method: 'GET', path: '/oauth-clients/v1' }));
    assert.throws(() => assertReadOnly({ method: 'POST', path: '/personal-access-tokens/v1' }));
    assert.throws(() => assertReadOnly({ method: 'POST', path: '/oauth-clients/v1' }));
    assert.throws(() => assertReadOnly({ method: 'GET', path: '/oauth-clients/v1/oc-report' }));
  });

  it('drops secrets at any depth', () => {
    const o = withoutSecrets({ id: 'a', secret: 'x', nested: { clientSecret: 'y', ok: 1, accessToken: 'z' }, list: [{ password: 'p', name: 'n' }] });
    assert.deepEqual(o, { id: 'a', nested: { ok: 1 }, list: [{ name: 'n' }] });
  });

  it('knows broad scopes', () => {
    assert.equal(isBroad(['sp:scopes:all']), true);
    assert.equal(isBroad(['idn:sources:manage']), true);
    assert.equal(isBroad([]), true);
    assert.equal(isBroad(['sp:search:read', 'idn:sources:read']), false);
  });

  it('flags expiring, expired, never-expiring, unused, owner left and broad', async () => {
    const o = await credentialsOverview(t, { now: NOW, clientId: 'test-client' });
    assert.deepEqual(o.notes, []);
    const by = (id: string) => o.credentials.find((c) => c.id === id)!;
    assert.equal(o.totals.tokens, 6);
    assert.equal(o.totals.clients, 3);

    const mine = by('test-client');
    assert.equal(mine.thisConnection, true);
    assert.equal(mine.daysToExpiry, 10);
    assert.ok(mine.flags.includes('Expires in 10 days'));
    assert.equal(o.credentials[0]!.id, 'test-client', 'the one in use comes first');
    assert.deepEqual(o.thisConnection, { name: 'IdentityScope reporting', expires: mine.expires, daysToExpiry: 10 });

    const carl = by('pat-carl');
    assert.equal(carl.ownerStatus, 'left');
    assert.ok(carl.flags.includes('Never expires'));
    assert.ok(carl.flags.includes('Owner has left'));
    assert.ok(carl.flags.includes('Can change things'));

    const old = by('pat-old');
    assert.ok(old.flags.includes('Expired 5 days ago'));
    assert.ok(!old.flags.some((f) => /^Not used/.test(f)), 'expired tokens are not also called unused');

    assert.ok(by('pat-unused').flags.includes('Never used'));
    assert.deepEqual(by('pat-wf').flags, [], 'SailPoint-managed workflow token is not flagged');
    assert.equal(by('pat-ghost').ownerStatus, 'no longer in ISC');
    assert.ok(by('pat-ghost').flags.includes('Owner no longer in ISC'));

    assert.ok(by('oc-siem').flags.includes('Not used for 300 days'));
    assert.deepEqual(by('oc-off').flags, ['Disabled']);
    assert.equal(by('oc-report').expires, undefined, 'API clients have no expiry');

    assert.equal(o.totals.expiringSoon, 2);
    assert.equal(o.totals.expired, 1);
    assert.equal(o.totals.neverExpire, 2);
    assert.equal(o.totals.ownerLeft, 2);
    assert.ok(!JSON.stringify(o).includes('SHOULD-NEVER-LEAK'));
  });

  it('reads its own token with owner-id=me', async () => {
    const mine = await ownTokenExpiry(t, 'test-client', NOW);
    assert.deepEqual(mine && { n: mine.name, d: mine.daysToExpiry }, { n: 'IdentityScope reporting', d: 10 });
    assert.equal(await ownTokenExpiry(t, 'oc-report', NOW), undefined);
  });

  it('says what is missing when a list cannot be read', async () => {
    const denied: Transport = {
      label: 'x',
      request: (req) => (/personal-access-tokens|oauth-clients/.test(req.path) ? Promise.reject(Object.assign(new Error('HTTP 403'), { status: 403 })) : t.request(req)),
    } as Transport;
    const o = await credentialsOverview(denied, { now: NOW });
    assert.equal(o.credentials.length, 0);
    assert.match(o.notes.join('\n'), /sp:all-personal-access-tokens:read/);
    assert.match(o.notes.join('\n'), /sp:oauth-client:read/);
  });

  it('falls back to your own tokens when it cannot read all of them', async () => {
    const own: Transport = {
      label: 'x',
      request: (req) => (req.path === '/personal-access-tokens/v1' && req.query?.['owner-id'] !== 'me' ? Promise.reject(Object.assign(new Error('HTTP 403'), { status: 403 })) : t.request(req)),
    } as Transport;
    const o = await credentialsOverview(own, { now: NOW });
    assert.deepEqual(o.credentials.filter((c) => c.kind === 'Personal access token').map((c) => c.id).sort(), ['pat-wf', 'test-client']);
    assert.match(o.notes[0]!, /Only your own/);
  });

  it('is an instant check', async () => {
    const res = await runChecks({ transport: t, now: NOW, only: ['api-credentials'], loadReport: () => { throw new Error('not used'); } });
    const r = res.find((x) => x.id === 'api-credentials')!;
    // Expiring within 30 days: test-client (10), pat-ghost (20). Owner left: pat-carl, pat-ghost.
    assert.equal(r.value, 3);
    assert.equal(r.status, 'warn');
  });

  it('shows the token expiry in the Health check', async () => {
    const text = await runDoctor(t, '9.9.9', 'test-client');
    // The mock tenant lives on a fixed day and the health check reads the real clock, so after that day the token shows as expired.
    assert.match(text, /Token in use: (expires \d{4}-\d\d-\d\d \(in \d+ days?\)|expired \d+ days? ago \(\d{4}-\d\d-\d\d\))/);
  });

  it('serves the page data and the header warning', async () => {
    const ui = await startUiServer({ reportsDir: mkdtempSync(join(tmpdir(), 'cred-r-')), home: mkdtempSync(join(tmpdir(), 'cred-h-')), version: '9.9.9', env: { ISC_BASE_URL: mock.url, ISC_CLIENT_ID: 'test-client', ISC_CLIENT_SECRET: 'test-secret' } });
    const base = ui.url.split('/#')[0]!;
    const call = async (path: string, method = 'GET', body?: unknown) => {
      const res = await fetch(base + path, { method, headers: { 'x-isc-reports-key': ui.token, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, data: (await res.json()) as Record<string, unknown> };
    };
    try {
      assert.equal((await call('/api/connect', 'POST', { useSaved: true })).status, 200);
      const m = (await call('/api/credentials/mine')).data;
      assert.equal(m['kind'], 'token');
      assert.ok(Number(m['daysToExpiry']) <= 14);
      const job = String((await call('/api/credentials/run', 'POST', { expiringDays: 30 })).data['job']);
      let s: Record<string, unknown> = {};
      for (let i = 0; i < 200; i++) {
        s = (await call(`/api/jobs/${job}`)).data;
        if (s['state'] !== 'running') break;
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.equal(s['state'], 'done');
      assert.equal((s['extra'] as { totals: { tokens: number } }).totals.tokens, 6);
      assert.ok(!JSON.stringify(s).includes('SHOULD-NEVER-LEAK'));
    } finally {
      await ui.close();
    }
  });
});
