import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { HttpTransport } from '../core/http-transport.js';
import { parseConfig } from '../node/config.js';
import { History } from '../node/history.js';
import { loadReport } from '../node/loader.js';
import { runOnce } from '../node/runner.js';
import { readSecrets } from '../node/secrets.js';
import { checkAllTenants, overviewHeadline, overviewLines, TenantRegistry } from '../node/tenants.js';
import { startUiServer, type UiServer } from '../node/ui-server.js';
import { NOW, startMockIsc, type MockIsc } from './mock-isc.js';

let acme: MockIsc;
let globex: MockIsc;
before(async () => {
  acme = await startMockIsc();
  globex = await startMockIsc();
});
after(async () => {
  await acme.close();
  await globex.close();
});

const make = (c: { baseUrl: string; clientId: string; clientSecret: string }) => new HttpTransport({ ...c });

describe('tenant list', () => {
  it('keeps names in tenants.json and each secret only in the owner-only secrets file', () => {
    const home = mkdtempSync(join(tmpdir(), 'iscr-tn-'));
    const r = new TenantRegistry(home);
    const a = r.add({ name: 'Acme Corp', baseUrl: acme.url, clientId: 'test-client', clientSecret: 'test-secret', notes: 'renewal in June', save: true });
    assert.match(a.id, /^[A-Z0-9]{8}$/);
    const file = readFileSync(join(home, 'tenants.json'), 'utf8');
    assert.equal(file.includes('test-secret'), false, 'no secret in the list');
    assert.equal(readSecrets(home)[`ISC_TENANT_${a.id}_SECRET`], 'test-secret');
    if (process.platform !== 'win32') assert.equal(statSync(join(home, 'tenants.json')).mode & 0o777, 0o600);
    assert.deepEqual(r.credentials(a.id), { baseUrl: acme.url, clientId: 'test-client', clientSecret: 'test-secret' });
    assert.throws(() => r.add({ name: 'Acme again', baseUrl: acme.url, clientId: 'x', clientSecret: 'y' }), /already in the list/);
    const unnamed = r.add({ name: '', baseUrl: 'acme-sb', clientId: 'x', clientSecret: 'y' });
    assert.equal(unnamed.name, 'acme-sb', 'no name given: the tenant\'s own name');
    r.remove(unnamed.id);
    assert.throws(() => r.add({ name: 'n'.repeat(81), baseUrl: 'acme', clientId: 'x', clientSecret: 'y' }), /80 characters/);
    assert.throws(() => r.add({ name: 'Plain', baseUrl: 'http://evil.example.com', clientId: 'x', clientSecret: 'y' }), /Enter the tenant/, 'only https (or this computer, for tests)');
    const b = r.add({ name: 'Globex', baseUrl: 'globex', clientId: 'c', clientSecret: 's', save: true });
    assert.equal(r.get(b.id)!.baseUrl, 'https://globex.api.identitynow.com');
    r.update(b.id, { name: 'Globex Inc', clientSecret: 'new-secret' });
    assert.equal(r.get(b.id)!.name, 'Globex Inc');
    assert.equal(r.credentials(b.id)!.clientSecret, 'new-secret');
    assert.equal(r.remove(b.id), true);
    assert.equal(readSecrets(home)[`ISC_TENANT_${b.id}_SECRET`], undefined, 'the secret goes with it');
    assert.deepEqual(r.list().map((t) => t.name), ['Acme Corp']);
  });
});

describe('checking all tenants', () => {
  it('checks each tenant separately, puts problems first and keeps going when one fails', async () => {
    const home = mkdtempSync(join(tmpdir(), 'iscr-tn-'));
    const r = new TenantRegistry(home);
    r.add({ name: 'Acme Corp', baseUrl: acme.url, clientId: 'test-client', clientSecret: 'test-secret' });
    r.add({ name: 'Broken Ltd', baseUrl: globex.url, clientId: 'test-client', clientSecret: 'wrong' });
    const history = new History(join(home, 'history.json'));
    const res = await checkAllTenants({ registry: r, makeTransport: make, loadReport: (id) => loadReport(id), history, now: NOW });
    assert.deepEqual(res.map((t) => [t.name, t.status]), [['Broken Ltd', 'error'], ['Acme Corp', 'bad']], 'errors first, then problems');
    assert.match(res[0]!.error!, /Sign-in failed/);
    const acmeRes = res[1]!;
    assert.equal(acmeRes.results.length, 17);
    assert.equal('rows' in acmeRes.results[0]!, false, 'only counts and statuses leave the check');
    assert.deepEqual([acmeRes.first, acmeRes.worse], [true, []], 'the first check marks nothing as new');
    assert.equal(acmeRes.token?.daysToExpiry, 10, 'when the token used for this tenant expires');
    assert.match(overviewLines(res).find((l) => l.startsWith('Acme Corp'))!, /IdentityScope's token for this tenant expires in 10 days/);
    assert.match(overviewHeadline(res), /^2 with problems \(of 2 tenants\)$/);
    assert.deepEqual(overviewLines(res).map((l) => l.split(':')[0]), ['Broken Ltd', 'Acme Corp']);
    const again = await checkAllTenants({ registry: r, makeTransport: make, loadReport: (id) => loadReport(id), history: new History(join(home, 'history.json')), now: NOW });
    assert.deepEqual([again.find((t) => t.name === 'Acme Corp')!.first, again.find((t) => t.name === 'Acme Corp')!.worse], [false, []], 'the second check remembers each tenant separately');
  });
  it('the scheduled "all tenants" job sends one summary, only when something is new or worse', async () => {
    const home = mkdtempSync(join(tmpdir(), 'iscr-tn-'));
    const r = new TenantRegistry(home);
    r.add({ name: 'Acme Corp', baseUrl: acme.url, clientId: 'test-client', clientSecret: 'test-secret' });
    const config = parseConfig(
      { output: { dir: 'out' }, jobs: [{ name: 'daily-all-tenants', report: '@all-tenants-check', formats: ['csv'], sendWhen: 'new', webhook: { url: 'https://chat.example.com/hook', kind: 'slack' } }] },
      join(home, 'schedules.yaml'),
      { ISC_BASE_URL: acme.url, ISC_CLIENT_ID: 'test-client', ISC_CLIENT_SECRET: 'test-secret' },
    );
    const posts: string[] = [];
    const fakeFetch = (async (_u: string, init?: { body?: string }) => {
      posts.push(String(init?.body ?? ''));
      return new Response('ok', { status: 200 });
    }) as unknown as typeof fetch;
    const lines: string[] = [];
    const first = await runOnce(config, ['daily-all-tenants'], { transport: make({ baseUrl: acme.url, clientId: 'test-client', clientSecret: 'test-secret' }), tenantTransport: make, fetch: fakeFetch, now: () => NOW, log: (l) => lines.push(l) });
    assert.equal(first[0]!.ok, true);
    assert.equal(posts.length, 1);
    assert.match(posts[0]!, /1 with problems \(of 1 tenants\)/);
    assert.match(posts[0]!, /Acme Corp/);
    assert.equal(/Alice|Carl|Dana/.test(posts[0]!), false, 'no identity names in chat');
    const second = await runOnce(config, ['daily-all-tenants'], { transport: make({ baseUrl: acme.url, clientId: 'test-client', clientSecret: 'test-secret' }), tenantTransport: make, fetch: fakeFetch, now: () => NOW, log: () => {} });
    assert.equal(second[0]!.skipped, 'nothing new or worse in any tenant');
    assert.equal(posts.length, 1);
  });
});

describe('partner screen', () => {
  let ui: UiServer;
  let base: string;
  const home = mkdtempSync(join(tmpdir(), 'iscr-tn-h-'));
  before(async () => {
    ui = await startUiServer({ reportsDir: mkdtempSync(join(tmpdir(), 'iscr-tn-r-')), home, version: '9.9.9', env: {} });
    base = ui.url.split('/#')[0]!;
  });
  after(() => ui.close());
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const res = await fetch(base + path, { method, headers: { 'x-isc-reports-key': ui.token, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: (await res.json().catch(() => ({}))) as Record<string, unknown> };
  };
  const done = async (job: string) => {
    for (let i = 0; i < 300; i++) {
      const s = await call(`/api/jobs/${job}`);
      if (s.data['state'] !== 'running') return s.data;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('job did not finish');
  };

  it('adds tenants after testing them, checks all, and opens one, without connecting first', async () => {
    assert.equal((await call('/api/tenants/run', 'POST', {})).status, 400, 'nothing to check yet');
    const bad = await call('/api/tenants', 'POST', { name: 'Broken', baseUrl: globex.url, clientId: 'test-client', clientSecret: 'wrong' });
    assert.equal(bad.status, 400);
    assert.match(String(bad.data['error']), /Sign-in failed/);
    const ok = await call('/api/tenants', 'POST', { name: 'Acme Corp', baseUrl: acme.url, clientId: 'test-client', clientSecret: 'test-secret' });
    assert.equal(ok.status, 200);
    const id = (ok.data['tenant'] as { id: string }).id;
    await call('/api/tenants', 'POST', { name: 'Globex', baseUrl: globex.url, clientId: 'test-client', clientSecret: 'test-secret' });
    const list = await call('/api/tenants');
    const tenants = list.data['tenants'] as { name: string; hasSecret: boolean; clientSecret?: string }[];
    assert.deepEqual(tenants.map((t) => [t.name, t.hasSecret]), [['Acme Corp', true], ['Globex', true]]);
    assert.equal(JSON.stringify(list.data).includes('test-secret'), false, 'secrets never reach the screen');
    const run = await done(String((await call('/api/tenants/run', 'POST', {})).data['job']));
    const extra = run['extra'] as { headline: string; results: { name: string }[] };
    assert.equal(extra.results.length, 2);
    assert.match(extra.headline, /of 2 tenants/);
    const known = (await call('/api/tenants')).data['lastKnown'] as { status: Record<string, string> }[];
    assert.equal(Object.keys(known[0]!.status).length, 9, 'the last results are kept per tenant: the nine quick checks');
    // 0.27.1: the overview runs the quick checks unless others are picked.
    const shown = (await call('/api/tenants')).data;
    assert.equal((shown['checks'] as unknown[]).length, 9);
    assert.equal((shown['allChecks'] as { quick: boolean }[]).filter((c) => !c.quick).length, 10);
    assert.ok(!(shown['checks'] as { id: string }[]).some((c) => c.id === 'lifecycle-gaps' || c.id === 'leavers-with-access'));
    assert.equal((await call('/api/tenants/checks', 'PUT', { ids: ['nope'] })).status, 400);
    assert.deepEqual((await call('/api/tenants/checks', 'PUT', { ids: ['leavers-with-access', 'va-clusters', 'nope'] })).data['checks'], ['va-clusters', 'leavers-with-access']);
    const two = await done(String((await call('/api/tenants/run', 'POST', {})).data['job']));
    assert.deepEqual((two['extra'] as { results: { results: { id: string }[] }[] }).results[0]!.results.map((c) => c.id), ['va-clusters', 'leavers-with-access']);
    assert.equal(((await call('/api/tenants/checks', 'PUT', { ids: ['provisioning-errors', 'aggregation-failures', 'stale-sources', 'va-clusters', 'workflow-failures', 'sources-in-error', 'identity-errors', 'stuck-requests', 'api-credentials'] })).data['checks'] as unknown[]).length, 9);
    assert.equal(JSON.parse(readFileSync(join(home, 'settings.json'), 'utf8')).overviewChecks, undefined, 'the default set is not written down');
    assert.equal((await call('/api/state')).data['connected'], false);
    const open = await call(`/api/tenants/${id}/open`, 'POST', {});
    assert.equal(open.status, 200);
    assert.equal((await call('/api/state')).data['connected'], true);
    const edit = await call(`/api/tenants/${id}`, 'PUT', { name: 'Acme Corporation' });
    assert.equal((edit.data['tenant'] as { name: string }).name, 'Acme Corporation');
    assert.equal((await call(`/api/tenants/${id}`, 'PUT', { clientSecret: 'wrong' })).status, 400, 'a new secret is tested before it is saved');
    assert.equal((await call(`/api/tenants/${id}`, 'DELETE')).status, 200);
    assert.equal(((await call('/api/tenants')).data['tenants'] as unknown[]).length, 1);
    assert.equal((await call('/api/tenants/ZZZZZZZZ', 'DELETE')).status, 404);
  });
});

describe('a tenant is kept for this session only unless saving is chosen', () => {
  it('writes nothing to this computer without the tick, and moves on and off disk with it', async () => {
    const { existsSync, readdirSync } = await import('node:fs');
    const home = mkdtempSync(join(tmpdir(), 'iscr-session-'));
    const r = new TenantRegistry(home);
    const t = r.add({ name: 'Acme Corp', baseUrl: 'acme', clientId: 'cid', clientSecret: 'only-in-memory' });
    assert.deepEqual(readdirSync(home), [], 'no file at all: not the name, the address, the client ID or the secret');
    assert.equal(r.isSaved(t.id), false);
    assert.equal(r.hasSecret(t.id), true);
    assert.equal(new TenantRegistry(home).credentials(t.id)?.clientSecret, 'only-in-memory', 'usable until the program closes');
    assert.equal(r.list().length, 1);

    // Ticking the box later stores it; unticking takes it off the computer again.
    r.update(t.id, { save: true });
    assert.equal(r.isSaved(t.id), true);
    assert.ok(existsSync(join(home, 'tenants.json')));
    assert.equal(Object.values(readSecrets(home)).includes('only-in-memory'), true);
    assert.equal(readFileSync(join(home, 'secrets.json'), 'utf8').includes('only-in-memory'), false, 'encrypted on disk');
    r.update(t.id, { save: false });
    assert.equal(r.isSaved(t.id), false);
    assert.deepEqual(Object.keys(readSecrets(home)), []);
    assert.equal(readFileSync(join(home, 'tenants.json'), 'utf8').includes('Acme'), false);
    assert.equal(r.credentials(t.id)?.clientSecret, 'only-in-memory');

    assert.equal(r.remove(t.id), true);
    assert.equal(r.list().length, 0);
  });
});
