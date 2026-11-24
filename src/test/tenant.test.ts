import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { HttpTransport } from '../core/http-transport.js';
import { clusterHealth, consoleUrl, redactSecrets, sourceConfiguration, sourceDiagnostic, tenantOverview, transformsOverview, workflowsOverview } from '../core/tenant.js';
import { assertReadOnly } from '../core/transport.js';
import { NOW, startMockIsc, type MockIsc } from './mock-isc.js';

let mock: MockIsc;
let t: HttpTransport;
before(async () => {
  mock = await startMockIsc();
  t = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
});
after(() => mock.close());

describe('tenant views', () => {
  it('flags VA clusters and appliances that are not normal', async () => {
    const c = await clusterHealth(t);
    assert.deepEqual(c.map((x) => [x.name, x.healthy]), [['DMZ Cluster', false], ['Main Cluster', true]]);
    assert.deepEqual(c[0]!.clients.map((v) => [v.name, v.status, v.healthy]), [['va-dmz-1', 'ERROR', false]]);
  });

  it('lists workflows with failed runs, asking runs only of enabled workflows', async () => {
    const before = mock.log.length;
    const w = await workflowsOverview(t, NOW, 1);
    assert.deepEqual(w.failed.map((r) => r.id), ['run-1']);
    assert.deepEqual(w.workflows.map((x) => [x.name, x.failedRecently, x.runsRecently]), [['Leaver notification', 1, 2], ['Old test flow', 0, 0]]);
    assert.equal(w.workflows[0]!.lastRun?.id, 'run-1');
    assert.ok(!mock.log.slice(before).some((l) => l.path.includes('wf-2')));
  });

  it('shows where transforms are used', async () => {
    const r = await transformsOverview(t);
    assert.deepEqual(r.transforms.map((x) => [x.name, x.usedByProfiles, x.usedByTransforms]), [
      ['Email Lower', [], []],
      ['Unused Trim', [], []],
      ['Department Lookup', ['Employees'], ['Email Lower']],
    ]);
    assert.match(r.notes.join(), /provisioning policies/);
  });

  it('counts the tenant', async () => {
    const o = await tenantOverview(t);
    const by = Object.fromEntries(o.counts.map((c) => [c.label, c.count]));
    assert.equal(by['Sources'], 4);
    assert.equal(by['Workflows'], 2);
    assert.equal(by['Roles'], 2);
    assert.ok((by['Identities'] ?? 0) > 2000);
  });

  it('shows a source configuration with secrets hidden', async () => {
    const c = (await sourceConfiguration(t, 'src-ad')) as { connectorAttributes: Record<string, unknown> };
    assert.equal(c.connectorAttributes['host'], 'dc1.corp.example.com');
    assert.equal(c.connectorAttributes['password'], '•••• (hidden)');
    assert.deepEqual(c.connectorAttributes['domainSettings'], [{ domain: 'corp.example.com', password: '•••• (hidden)' }]);
    assert.deepEqual(redactSecrets({ clientSecret: 'x', apiKey: 'y', tokenUrl: 'https://x', note: null }), { clientSecret: '•••• (hidden)', apiKey: '•••• (hidden)', tokenUrl: '•••• (hidden)', note: null });
    assert.equal(consoleUrl('https://acme.api.identitynow.com'), 'https://acme.identitynow.com');
    assert.equal(consoleUrl('http://127.0.0.1:5000'), null);
  });
});

describe('connector diagnostics', () => {
  it('are refused unless a request is marked as a diagnostic, and never allow other writes', () => {
    assert.throws(() => assertReadOnly({ method: 'POST', path: '/sources/v1/abc/connector/check-connection' }), /Refusing/);
    assert.doesNotThrow(() => assertReadOnly({ method: 'POST', path: '/sources/v1/abc/connector/check-connection', diagnostic: true }));
    assert.throws(() => assertReadOnly({ method: 'POST', path: '/sources/v1/abc/load-accounts', diagnostic: true }), /Refusing/);
    assert.throws(() => assertReadOnly({ method: 'POST', path: '/sources/v1/abc/connector/check-connection/../../load-accounts', diagnostic: true }), /Refusing/);
  });

  it('test, ping and peek (at most 25 objects, passwords hidden)', async () => {
    assert.equal(((await sourceDiagnostic(t, 'src-ad', 'test')) as { status: string }).status, 'SUCCESS');
    assert.equal(((await sourceDiagnostic(t, 'src-ad', 'ping')) as { status: string }).status, 'SUCCESS');
    const peek = (await sourceDiagnostic(t, 'src-ad', 'peek', { objectType: 'account', maxCount: 500 })) as { resourceObjects: { attributes: Record<string, unknown> }[] };
    assert.equal(peek.resourceObjects[0]!.attributes['userPassword'], '•••• (hidden)');
    const sent = mock.log.filter((l) => l.path.endsWith('peek-resource-objects')).at(-1)!;
    assert.deepEqual(sent.body, { objectType: 'account', maxCount: 25 });
  });
});
