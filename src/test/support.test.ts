import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { writeSecrets } from '../node/secrets.js';
import { redact, supportFile } from '../node/support.js';
import { TenantRegistry } from '../node/tenants.js';
import { newerVersion, startUiServer, type UiServer } from '../node/ui-server.js';
import { startMockIsc, type MockIsc } from './mock-isc.js';

describe('support file', () => {
  it('removes secrets, emails, tenant addresses, IDs and user folders', () => {
    const line = [
      'Bearer eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sig',
      'client_secret=abc123def',
      'mail to alice.ng@acme.com failed',
      'GET https://acme.api.identitynow.com/v3/sources/2c9180835d2e5168015d32f890ca1581 timed out',
      'tenant acme-sb.identitynow-demo.com',
      'id 2c9180835d2e5168015d32f890ca1581 and 3f1a2b3c-4d5e-6f70-8192-a3b4c5d6e7f8',
      `file ${join(homedir(), 'reports', 'x.yaml')}`,
      'C:\\Users\\jdoe\\AppData\\x',
      'secret-host.example.org',
    ].join('\n');
    const r = redact(line, ['secret-host.example.org']);
    for (const bad of ['eyJhbGci', 'abc123def', 'alice.ng@acme.com', 'acme.api', 'acme-sb', '2c9180835d2e', '3f1a2b3c', 'jdoe', 'secret-host']) assert.equal(r.includes(bad), false, `${bad} was not removed:\n${r}`);
    assert.match(r, /Bearer <redacted>/);
    assert.match(r, /https:\/\/<host>\/v3\/sources\/<id> timed out/, 'paths stay readable');
  });

  it('describes the setup without any secret or customer detail', () => {
    const home = mkdtempSync(join(tmpdir(), 'iscr-sup-'));
    writeSecrets({ ISC_CLIENT_SECRET: 'super-secret-value' }, home);
    new TenantRegistry(home).add({ name: 'Acme Corp', baseUrl: 'https://acme.api.identitynow.com', clientId: 'cid-1', clientSecret: 'tenant-secret-value', save: true });
    writeFileSync(join(home, 'settings.json'), JSON.stringify({ signIn: { baseUrl: 'https://globex.api.identitynow.com', clientId: 'oauth-client-9' }, sod: [{ name: 'x' }], checks: { 'va-clusters': { warn: 1 } } }));
    writeFileSync(join(home, 'schedules.yaml'), 'jobs:\n  - name: daily-instant-check\n    report: "@instant-check"\n    sendWhen: new\n    webhook:\n      url: env:TEAMS\n');
    mkdirSync(join(home, 'logs'));
    writeFileSync(join(home, 'logs', 'daily.log'), '2026-11-20 [daily] sent to bob@globex.com via https://globex.api.identitynow.com\n');
    const text = supportFile({ home, version: '1.2.3', edition: 'Windows program', connected: true, signedIn: false, apiCalls: 7, tenantHosts: ['acme.api.identitynow.com'], recentErrors: ['500 /api/run: Cannot reach acme.api.identitynow.com'] });
    for (const bad of ['super-secret-value', 'tenant-secret-value', 'Acme Corp', 'acme.api', 'globex', 'bob@', 'oauth-client-9', 'cid-1']) assert.equal(text.includes(bad), false, `${bad} leaked:\n${text}`);
    assert.match(text, /Version:\s+1\.2\.3 \(Windows program\)/);
    assert.match(text, /Count: 2/);
    assert.match(text, /Partner overview tenants: 1 \(1 with a saved secret\)/);
    assert.match(text, /- daily-instant-check: @instant-check, send new, webhook/);
    assert.match(text, /Instant check limits changed: va-clusters/);
    assert.match(text, /Cannot reach <tenant>/);
  });
});

describe('new version notice', () => {
  let mock: MockIsc;
  let ui: UiServer;
  let base: string;
  let asked = 0;
  before(async () => {
    mock = await startMockIsc();
    const fakeFetch = (async (u: string) => {
      asked++;
      assert.equal(String(u), 'https://api.github.com/repos/example/identityscope/releases/latest');
      return new Response(JSON.stringify({ tag_name: 'v1.4.0', html_url: 'https://github.com/example/identityscope/releases/tag/v1.4.0' }), { status: 200 });
    }) as unknown as typeof fetch;
    ui = await startUiServer({ reportsDir: mkdtempSync(join(tmpdir(), 'iscr-up-r-')), home: mkdtempSync(join(tmpdir(), 'iscr-up-')), version: '1.3.9', env: {}, fetch: fakeFetch, updateUrl: 'https://api.github.com/repos/example/identityscope/releases/latest' });
    base = ui.url.split('/#')[0]!;
  });
  after(async () => {
    ui.close();
    await mock.close();
  });
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const res = await fetch(base + path, { method, headers: { 'x-isc-reports-key': ui.token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return (await res.json()) as Record<string, unknown>;
  };

  it('asks nothing unless the user clicks Check now or turned checking on', async () => {
    assert.deepEqual(await call('/api/updates'), { available: true, enabled: false, current: '1.3.9' });
    assert.equal(asked, 0);
    const now = await call('/api/updates?now=1');
    assert.deepEqual([now['latest'], now['newer'], asked], ['1.4.0', true, 1]);
    await call('/api/updates', 'PUT', { enabled: true });
    assert.equal((await call('/api/updates'))['newer'], true);
    assert.equal(asked, 2);
  });

  it('compares versions number by number', () => {
    assert.equal(newerVersion('0.10.0', '0.9.0'), true);
    assert.equal(newerVersion('0.9.0', '0.9.0'), false);
    assert.equal(newerVersion('0.8.9', '0.9.0'), false);
  });

  it('downloads the support file with the key only', async () => {
    const res = await fetch(`${base}/api/support/download?k=${ui.token}`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-disposition') ?? '', /identityscope-support-/);
    assert.match(await res.text(), /IdentityScope support file/);
    assert.equal((await fetch(`${base}/api/support/download`)).status, 401);
  });
});
