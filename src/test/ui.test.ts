import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { startUiServer, type UiServer } from '../node/ui-server.js';
import { startMockIsc, type MockIsc } from './mock-isc.js';

let mock: MockIsc;
let ui: UiServer;
let base: string;
const dir = mkdtempSync(join(tmpdir(), 'iscr-ui-'));
const home = mkdtempSync(join(tmpdir(), 'iscr-ui-home-'));

before(async () => {
  mock = await startMockIsc();
  ui = await startUiServer({ reportsDir: dir, home, version: '9.9.9', env: { ISC_BASE_URL: mock.url, ISC_CLIENT_ID: 'test-client', ISC_CLIENT_SECRET: 'test-secret' } });
  base = ui.url.split('/#')[0]!;
});
after(async () => {
  await ui.close();
  await mock.close();
});

const call = async (path: string, method = 'GET', body?: unknown, key: string | null = ui.token) => {
  const res = await fetch(base + path, {
    method,
    headers: { ...(key ? { 'x-isc-reports-key': key } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    /* not JSON */
  }
  return { status: res.status, data, text, res };
};

async function waitFor(job: string) {
  for (let i = 0; i < 100; i++) {
    const s = await call(`/api/jobs/${job}`);
    if (s.data['state'] !== 'running') return s.data;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('job did not finish');
}

describe('report screen server', () => {
  it('serves the page with a strict content security policy', async () => {
    const r = await call('/', 'GET', undefined, null);
    assert.equal(r.status, 200);
    assert.match(r.text, /<title>IdentityScope<\/title>/);
    assert.match(r.res.headers.get('content-security-policy') ?? '', /default-src 'none'/);
    assert.equal(r.res.headers.get('x-frame-options'), 'DENY');
  });

  it('refuses API calls without the key, and requests for other host names', async () => {
    assert.equal((await call('/api/state', 'GET', undefined, null)).status, 401);
    assert.equal((await call('/api/state', 'GET', undefined, 'wrong')).status, 401);
    const port = new URL(base).port;
    const status = await new Promise<number>((resolve) => {
      const req = request({ host: '127.0.0.1', port, path: '/api/state', headers: { host: `evil.example:${port}`, 'x-isc-reports-key': ui.token } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.end();
    });
    assert.equal(status, 403);
    const cross = await fetch(base + '/api/state', { headers: { 'x-isc-reports-key': ui.token, origin: 'https://evil.example' } });
    assert.equal(cross.status, 403);
  });

  it('starts disconnected and offers the saved tenant without revealing secrets', async () => {
    const r = await call('/api/state');
    assert.equal(r.data['connected'], false);
    assert.deepEqual(r.data['saved'], { baseUrl: mock.url, hasCredentials: true });
    assert.ok(!r.text.includes('test-secret'));
  });

  it('explains a wrong secret', async () => {
    const r = await call('/api/connect', 'POST', { baseUrl: mock.url, clientId: 'test-client', clientSecret: 'nope' });
    assert.equal(r.status, 401);
    assert.match(String(r.data['error']), /Sign-in failed/);
    assert.equal((await call('/api/run', 'POST', { id: 'all-sources' })).status, 409, 'running needs a connection');
  });

  it('connects with the saved tenant', async () => {
    const r = await call('/api/connect', 'POST', { useSaved: true });
    assert.equal(r.status, 200);
    assert.equal(r.data['connected'], true);
  });

  it('lists built-in reports with their YAML, and the field catalog', async () => {
    const r = await call('/api/reports');
    const list = r.data as unknown as { definition: { id: string }; custom: boolean; yaml: string }[];
    assert.ok(list.length >= 14);
    assert.match(list.find((x) => x.definition.id === 'uncorrelated-accounts')!.yaml, /^id: uncorrelated-accounts$/m);
    const cat = await call('/api/catalog');
    assert.ok((cat.data['datasets'] as unknown[]).length >= 12);
  });

  it('runs a report, shows rows, and downloads Excel and CSV', async () => {
    const started = await call('/api/run', 'POST', { id: 'privileged-access' });
    assert.equal(started.status, 202);
    const job = started.data['job'] as string;
    const done = (await waitFor(job)) as { state: string; result: { total: number; rows: unknown[][]; columns: { label: string }[] } };
    assert.equal(done.state, 'done');
    assert.equal(done.result.total, 2);
    assert.equal(done.result.columns[0]!.label, 'Identity');
    const xlsx = await fetch(`${base}/api/jobs/${job}/download?format=xlsx&k=${encodeURIComponent(ui.token)}`);
    assert.equal(xlsx.status, 200);
    assert.match(xlsx.headers.get('content-disposition') ?? '', /attachment; filename="privileged-access-\d{8}-\d{6}\.xlsx"/);
    const bytes = new Uint8Array(await xlsx.arrayBuffer());
    assert.equal(String.fromCharCode(bytes[0]!, bytes[1]!), 'PK');
    const csv = await fetch(`${base}/api/jobs/${job}/download?format=csv&k=${encodeURIComponent(ui.token)}`);
    assert.match(await csv.text(), /Alice Ng/);
    assert.equal((await fetch(`${base}/api/jobs/${job}/download?format=csv`)).status, 401, 'downloads need the key too');
  });

  it('offers tenant objects for drop-downs and discovers fields with their values', async () => {
    const s = await call('/api/pick/sources');
    assert.equal(s.status, 200);
    assert.deepEqual((s.data['options'] as { label: string }[]).map((o) => o.label), ['Active Directory', 'HR Extract', 'Salesforce', 'Workday']);
    assert.deepEqual((s.data['options'] as { value: string }[])[0]!.value, 'src-ad', 'the value is the ID');
    const r = await call('/api/pick/roles');
    assert.deepEqual(r.data['options'], [{ value: 'r-fin', label: 'Finance' }, { value: 'r-ops', label: 'Operations' }]);
    assert.equal((await call('/api/pick/identities')).status, 404, 'only the allowed kinds');
    const d = await call('/api/discover/identities');
    assert.equal(d.status, 200);
    const fields = d.data['fields'] as { path: string; known: boolean; values: string[] }[];
    const lc = fields.find((f) => f.path === 'attributes.cloudLifecycleState')!;
    assert.deepEqual(lc.values.slice(0, 1), ['active'], 'most common first');
    assert.ok(lc.values.includes('terminated'));
    assert.ok(fields.some((f) => f.path === 'attributes.department' && f.known));
    const items = (d.data['items'] as Record<string, { path: string }[]>)['accounts']!;
    assert.ok(items.some((f) => f.path === 'passwordLastSet'));
    assert.equal((await call('/api/discover/nothing')).status, 404);
  });

  it('role tools: read a role, compare roles and preview a change as runs with downloads', async () => {
    const r = await call('/api/roles/r-fin');
    assert.equal(r.status, 200);
    assert.equal(r.data['criteriaText'], 'department is "Finance"');
    assert.equal((await call('/api/roles/missing')).status, 404);
    const cmp = await waitFor((await call('/api/roles/compare', 'POST', { roles: ['r-fin', 'r-ops'] })).data['job'] as string);
    assert.equal((cmp as { extra: { similarity: number } }).extra.similarity, 0.5);
    const bad = await call('/api/roles/impact', 'POST', { criteria: { operation: 'AND', children: [] } });
    assert.equal(bad.status, 400);
    const startImpact = await call('/api/roles/impact', 'POST', { roleId: 'r-fin', criteria: { operation: 'OR', children: [{ operation: 'EQUALS', key: { type: 'IDENTITY', property: 'attribute.department' }, stringValue: 'Sales' }] } });
    const imp = (await waitFor(startImpact.data['job'] as string)) as { extra: { gain: number; lose: number }; result: { total: number } };
    assert.deepEqual([imp.extra.gain, imp.extra.lose, imp.result.total], [2, 1, 3]);
    const csv = await fetch(`${base}/api/jobs/${startImpact.data['job']}/download?format=csv&k=${ui.token}`);
    assert.match(await csv.text(), /Would lose the role,Alice Ng/);
  });

  it('counts API calls, links to the console, and keeps diagnostics off until switched on and confirmed', async () => {
    const st = await fetch(`${base}/api/state`, { headers: { 'x-isc-reports-key': ui.token } });
    const calls = Number(st.headers.get('x-isc-api-calls'));
    await call('/api/tenant/clusters');
    const after = await fetch(`${base}/api/state`, { headers: { 'x-isc-reports-key': ui.token } });
    assert.ok(Number(after.headers.get('x-isc-api-calls')) > calls);
    assert.equal((await call('/api/sources/src-ad/diagnostics', 'POST', { action: 'test', confirm: true })).status, 403);
    assert.equal((await call('/api/settings/diagnostics', 'PUT', { enabled: true })).data['diagnostics'], true);
    assert.equal((await call('/api/sources/src-ad/diagnostics', 'POST', { action: 'test' })).status, 400, 'needs confirmation');
    const ok = await call('/api/sources/src-ad/diagnostics', 'POST', { action: 'test', confirm: true });
    assert.equal((ok.data['result'] as { status: string }).status, 'SUCCESS');
    assert.match(readFileSync(join(home, 'logs', 'diagnostics.log'), 'utf8'), /"action":"test"/);
    await call('/api/settings/diagnostics', 'PUT', { enabled: false });
    const cfg = await call('/api/sources/src-ad/config');
    assert.match(JSON.stringify(cfg.data), /hidden/);
    assert.doesNotMatch(JSON.stringify(cfg.data), /secret-pw/);
    for (const w of ['overview', 'clusters']) assert.equal((await call(`/api/tenant/${w}`)).status, 200, w);
    // Workflows and transforms moved to Workflow health and Transform impact; their old views are gone.
    for (const w of ['workflows', 'transforms']) assert.equal((await call(`/api/tenant/${w}`)).status, 404, w);
  });

  it('runs with parameters, previews and counts', async () => {
    const a = await waitFor((await call('/api/run', 'POST', { id: 'application-accounts', params: { sources: ['src-sf'] } })).data['job'] as string);
    assert.equal((a as { result: { total: number } }).result.total, 3);
    const g = await waitFor((await call('/api/run', 'POST', { id: 'uncorrelated-accounts', groupBy: ['account.sourceName'] })).data['job'] as string);
    assert.deepEqual((g as { result: { rows: unknown[][] } }).result.rows, [
      ['Active Directory', 3],
      ['Salesforce', 1],
    ]);
    const missing = await waitFor((await call('/api/run', 'POST', { id: 'application-accounts' })).data['job'] as string);
    assert.equal(missing['state'], 'error');
    assert.match(String(missing['error']), /sources: required/);
  });

  it('turns designs into YAML and back', async () => {
    const def = { id: 'mine', name: 'Mine', from: { dataset: 'sources' }, columns: [{ field: 'source.name' }] };
    const y = await call('/api/yaml', 'POST', { definition: def });
    assert.match(String(y.data['yaml']), /dataset: sources/);
    assert.deepEqual(y.data['problems'], []);
    const p = await call('/api/parse', 'POST', { yaml: String(y.data['yaml']) });
    assert.deepEqual(p.data['definition'], def);
    const bad = await call('/api/parse', 'POST', { yaml: 'id: x\nname: X\nfrom: { dataset: people }\ncolumns: []' });
    assert.equal(bad.status, 400);
    assert.ok((bad.data['problems'] as string[]).some((x) => x.startsWith('from.dataset')));
  });

  it('saves, lists and deletes my reports, and protects built-ins', async () => {
    const def = { id: 'my-sources', name: 'My sources', from: { dataset: 'sources' }, columns: [{ field: 'source.name', label: 'Source' }] };
    assert.equal((await call('/api/reports', 'POST', { definition: def })).status, 200);
    assert.deepEqual(readdirSync(dir), ['my-sources.yaml']);
    const list = (await call('/api/reports')).data as unknown as { definition: { id: string }; custom: boolean }[];
    assert.equal(list.find((x) => x.definition.id === 'my-sources')?.custom, true);
    const builtin = await call('/api/reports', 'POST', { definition: { ...def, id: 'all-sources' } });
    assert.equal(builtin.status, 400);
    assert.match(String(builtin.data['error']), /built-in report/);
    assert.equal((await call('/api/reports/all-sources', 'DELETE')).status, 404, 'built-ins cannot be deleted');
    assert.equal((await call('/api/reports/my-sources', 'DELETE')).status, 200);
    assert.deepEqual(readdirSync(dir), []);
  });

  it('runs the health check', async () => {
    const r = await call('/api/doctor', 'POST', {});
    assert.match(String(r.data['text']), /OK {3}Access: Sources/);
  });

  it('disconnects', async () => {
    await call('/api/disconnect', 'POST', {});
    assert.equal((await call('/api/state')).data['connected'], false);
  });
});
