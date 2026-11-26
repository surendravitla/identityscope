// Fixes from running 0.19 on a real tenant (a sandbox and a QA tenant).
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { HttpTransport } from '../core/http-transport.js';
import { applyIgnore, canonicalCode, compareMaps, normalize, settingKey, snapshot, textDifference } from '../core/compare.js';
import { credentialMapFrom } from '../core/lab/credential-map.js';
import { listExecutions, workflowHealth } from '../core/lab/workflow-health.js';
import { EXECUTIONS, WORKFLOWS, SOURCES, startMockIsc, type MockIsc } from './mock-isc.js';

describe('rule code compares by statement, not by layout', () => {
  const multi = 'import java.util.Map;\nimport sailpoint.object.Identity;\n\nif (a) {\n  return b;\n}\n';
  const oneLine = 'import java.util.Map;import sailpoint.object.Identity; if (a) { return b; }';
  it('the same code saved with different line breaks is the same', () => {
    assert.equal(canonicalCode(multi), canonicalCode(oneLine));
  });
  it('a real change shows the first different statement and counts only changed lines', () => {
    const changed = oneLine.replace('return b;', 'log.debug(a); return c;');
    const d = textDifference('script', canonicalCode(multi) as string, canonicalCode(changed) as string);
    assert.equal(d.path, 'script (from line 4: 1 line only in the first, 2 only in the second; 5 vs 6 lines)');
    assert.deepEqual([d.a, d.b], ['return b;', 'log.debug(a);']);
  });
  it('upload timestamps and epoch dates are not compared', () => {
    assert.deepEqual(normalize({ attributes: { sourceVersion: '2024-10-28 21:45:56', x: 1 }, lastSyncDate: 1730000000000, identityCount: 40 }), { attributes: { x: 1 } });
  });
});

describe('ignoring settings that are meant to differ', () => {
  it('takes them out and counts objects with nothing left as the same', () => {
    const a = new Map<string, unknown>([['AD', { cluster: 'sb-va', owner: 'x' }], ['HR', { cluster: 'sb-va', owner: 'x', type: 'A' }]]);
    const b = new Map<string, unknown>([['AD', { cluster: 'qa-va', owner: 'x' }], ['HR', { cluster: 'qa-va', owner: 'x', type: 'B' }]]);
    const k = compareMaps('sources', 'Sources', a, b);
    assert.equal(k.different.length, 2);
    const r = applyIgnore([k], new Set(['sources|cluster']))[0]!;
    assert.deepEqual([r.different.map((x) => x.name), r.same], [['HR'], 1]);
    assert.equal(settingKey('fields[3].transform (from line 2: ...)'), 'fields[].transform');
  });
});

describe('credential map counts this tenant and other tenants apart', () => {
  it('calls to the connected tenant by name are not "another tenant"', () => {
    const m = credentialMapFrom(WORKFLOWS as never[], SOURCES as never[], 'acme-sb.api.identitynow.com');
    assert.equal(m.totals.otherTenant, 0);
    assert.equal(m.totals.thisTenantByName, 1);
    const prod = credentialMapFrom(WORKFLOWS as never[], SOURCES as never[], 'acme-prod.api.identitynow.com');
    assert.deepEqual([prod.totals.otherTenant, prod.totals.thisTenantByName], [1, 0]);
  });
});

describe('against the simulated tenant', () => {
  let mock: MockIsc;
  let t: HttpTransport;
  before(async () => {
    mock = await startMockIsc();
    t = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
  });
  after(() => {
    EXECUTIONS.maxPage = 250;
    EXECUTIONS.onlyFiltered = false;
    return mock.close();
  });

  it('reads password policies with the experimental header', async () => {
    const s = await snapshot(t, 'passwordPolicies');
    assert.deepEqual([...s.keys()], ['Default']);
  });
  it('reads runs in smaller pages when ISC says "too much data"', async () => {
    EXECUTIONS.maxPage = 12;
    const runs = await listExecutions(t, 'wf-1');
    assert.equal(runs.length, 3);
    const pages = mock.log.filter((r) => r.path === '/workflows/v1/wf-1/executions').map((r) => Number(r.query['limit']));
    assert.ok(pages.includes(12) || pages.includes(6), JSON.stringify(pages));
  });
  it('falls back to failed runs only when ISC refuses every page', async () => {
    EXECUTIONS.maxPage = 250;
    EXECUTIONS.onlyFiltered = true;
    const o = await workflowHealth(t, { days: 30 });
    const wf2 = o.workflows.find((w) => w.id === 'wf-2')!;
    assert.equal(wf2.failedOnly, true);
    assert.equal(wf2.failed, 3);
    assert.equal(wf2.rate, null);
    assert.ok(wf2.flags.includes('ISC refused to list all runs: failed runs only'));
    assert.ok(o.notes.some((n) => /only their failed runs were read/.test(n)));
    assert.equal(o.causes.find((c) => c.workflow === 'Old test flow')!.runs, 3);
  });
});
