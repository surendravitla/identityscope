import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { certificationsOverview } from '../core/certs.js';
import { compareTenants, differences, normalize } from '../core/compare.js';
import { HttpTransport } from '../core/http-transport.js';
import { ownershipOverview } from '../core/ownership.js';
import type { Transport } from '../core/transport.js';
import { History } from '../node/history.js';
import { monthlyData, monthlyHtml } from '../node/monthly.js';
import { NOW, startMockIsc, type MockIsc } from './mock-isc.js';

let mock: MockIsc;
let t: HttpTransport;
before(async () => {
  mock = await startMockIsc();
  t = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
});
after(() => mock.close());

/** A "production" tenant: the same data with a few deliberate differences. */
function production(base: Transport): Transport {
  return {
    label: 'prod.example',
    async request(req) {
      const res = await base.request(req);
      if (req.path === '/transforms/v1') {
        const list = (res.data as Record<string, unknown>[]).filter((x) => x['name'] !== 'Unused Trim').map((x) => (x['name'] === 'Department Lookup' ? { ...x, id: 'other-id', attributes: { table: { IT: 'IT Department' } } } : { ...x, id: `p-${x['id']}` }));
        return { ...res, data: [...list, { id: 'p-new', name: 'Prod Only', type: 'upper', attributes: {} }] };
      }
      if (req.path === '/sources/v1') {
        return { ...res, data: (res.data as Record<string, unknown>[]).map((s) => (s['name'] === 'Salesforce' ? { ...s, id: 'prod-sf', modified: '2030-01-01T00:00:00Z', description: 'Production Salesforce' } : s)) };
      }
      return res;
    },
  };
}

describe('tenant comparison', () => {
  it('ignores IDs, timestamps and reference IDs, and sorts named lists', () => {
    const a = normalize({ id: '2c9180835d191a86015d28455b4b232a', name: 'x', modified: '2026-01-01T00:00:00Z', owner: { type: 'IDENTITY', id: 'a1', name: 'Bob' }, items: [{ name: 'b' }, { name: 'a' }] });
    assert.deepEqual(a, { items: [{ name: 'a' }, { name: 'b' }], name: 'x', owner: 'Bob' });
    assert.deepEqual(differences({ a: 1, list: ['x', 'y'] }, { a: 2, list: ['y', 'z'] }), [
      { path: 'a', a: '1', b: '2' },
      { path: 'list', a: 'only here: x', b: 'only here: z' },
    ]);
  });

  it('finds objects only in one tenant and settings that differ, secrets never shown', async () => {
    const r = await compareTenants(t, production(t), ['sources', 'transforms', 'roles']);
    const tr = r.find((k) => k.kind === 'transforms')!;
    assert.deepEqual([tr.onlyA, tr.onlyB], [['Unused Trim'], ['Prod Only']]);
    assert.deepEqual(tr.different, [{ name: 'Department Lookup', differences: [{ path: 'attributes.table.IT', a: 'Information Technology', b: 'IT Department' }] }]);
    assert.equal(tr.same, 1);
    const src = r.find((k) => k.kind === 'sources')!;
    assert.deepEqual(src.different.map((d) => [d.name, d.differences.map((x) => x.path)]), [['Salesforce', ['description']]], 'IDs and timestamps are ignored');
    assert.equal(r.find((k) => k.kind === 'roles')!.same, 2);
  });
});

describe('certifications', () => {
  it('shows campaign progress, reviewers with approve and revoke counts', async () => {
    const c = await certificationsOverview(t, { now: NOW });
    assert.deepEqual(c.campaigns.map((x) => [x.name, x.status, x.percent, x.daysLeft]), [['Q4 SOX Review', 'ACTIVE', 25, 10], ['Q3 Manager Review', 'COMPLETED', 100, -30]]);
    assert.deepEqual(c.reviewers.map((r) => [r.name, r.approved, r.revoked, r.approveRate]), [['Bob Stone', 2, 1, 67], ['Frank Ito', 1, 0, 100]]);
    const soon = await certificationsOverview(t, { now: new Date(NOW.getTime() + 5 * 86_400_000), items: false });
    assert.equal(soon.campaigns[0]!.atRisk, true, 'due in 5 days and 25% done');
    const late = await certificationsOverview(t, { now: new Date(NOW.getTime() + 12 * 86_400_000), items: false });
    assert.equal(late.totals.overdue, 1);
  });
});

describe('ownership', () => {
  it('lists what each owner holds and flags owners who are gone', async () => {
    const o = await ownershipOverview(t);
    assert.equal(o.totals['Source'], 4);
    assert.equal(o.unowned['Source'], 1, 'Salesforce has no owner');
    assert.deepEqual(o.owners.map((x) => [x.name, x.status]), [['Frank Ito', 'not found'], ['Bob Stone', 'not found']]);
    assert.ok(o.orphaned.some((x) => x.type === 'Source' && x.name === 'Workday' && x.ownerName === 'Bob Stone'));
  });
});

describe('monthly management report', () => {
  it('summarises how each check moved during the month', () => {
    const h = new History(join(mkdtempSync(join(tmpdir(), 'iscr-month-')), 'history.json'));
    const rec = (at: string, v: number, status: 'ok' | 'warn' | 'bad') => h.recordChecks('acme', [{ id: 'provisioning-errors', value: v, status, keys: [], summary: '' } as never], at);
    rec('2026-10-30T08:00:00Z', 99, 'bad');
    rec('2026-11-02T08:00:00Z', 40, 'bad');
    rec('2026-11-02T17:00:00Z', 30, 'bad');
    rec('2026-11-15T08:00:00Z', 12, 'warn');
    rec('2026-11-28T08:00:00Z', 3, 'warn');
    const d = monthlyData(h, 'acme', '2026-11');
    const pe = d.checks.find((c) => c.id === 'provisioning-errors')!;
    assert.deepEqual([pe.start, pe.end, pe.change, pe.changePercent, pe.daysChecked, pe.daysRed, pe.daysAmber], [30, 3, -27, -90, 3, 1, 2], 'last value of each day');
    assert.deepEqual(d.months, ['2026-11', '2026-10']);
    assert.match(d.highlights.join('\n'), /Provisioning errors went down from 30 to 3 \(-90%\)/);
    const html = monthlyHtml(d);
    assert.match(html, /Identity operations report: November 2026/);
    assert.match(html, /<polyline/);
    assert.match(monthlyData(h, 'other', '2026-11').highlights[0]!, /No checks were recorded/);
  });
});
