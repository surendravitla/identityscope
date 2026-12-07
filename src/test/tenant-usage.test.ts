import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { groupUsage, groupUsageCells, stepsNaming } from '../core/group-usage.js';
import { eventInWords, goneQuiet, mergeDays, triggerDeliveries } from '../core/trigger-deliveries.js';
import { assertReadOnly } from '../core/transport.js';
import { runChecks } from '../core/checks.js';
import { History } from '../node/history.js';
import { HttpTransport } from '../core/http-transport.js';
import { startMockIsc, type MockIsc } from './mock-isc.js';

const transportFor = (m: MockIsc) => new HttpTransport({ baseUrl: m.url, clientId: 'test-client', clientSecret: 'test-secret' });

describe('governance groups: where each one is used', () => {
  let isc: MockIsc;
  before(async () => {
    isc = await startMockIsc({ tenantExtras: true });
  });
  after(() => isc.close());

  it('lists what ISC connects to a group and the workflows that name it', async () => {
    const u = await groupUsage(transportFor(isc));
    const fin = u.rows.find((r) => r.group === 'Finance Approvers')!;
    assert.deepEqual(fin.uses.map((x) => `${x.kind}: ${x.name}: ${x.how}`), [
      'Access profile: Finance Apps: Reviews access requests',
      'Role: Finance: Reviews access requests',
      'SoD policy: Payroll vs Finance: Owner',
      'Workflow: Finance access: second approval: Named in step Ask the finance group',
    ]);
    assert.equal(fin.usedIn, 4);
    assert.equal(fin.activeMembers, 0);
    assert.equal(fin.level, 'bad');
    assert.deepEqual(fin.findings, ['Used in 4 places, but every member has left']);
    assert.equal(u.rows[0]!.group, 'Finance Approvers', 'the group nobody can act for comes first');
  });

  it('flags a missing owner, a member who left and a group that is not used', async () => {
    const u = await groupUsage(transportFor(isc));
    const by = (n: string) => u.rows.find((r) => r.group === n)!;
    assert.deepEqual(by('HR Data Owners').findings, ['No owner']);
    assert.deepEqual(by('Source Admins').findings, ['1 member has left']);
    assert.deepEqual(by('Old Project Team').findings, ['Not used anywhere IdentityScope can see']);
    assert.equal(by('Old Project Team').level, 'info');
    assert.equal(by('IAM Team').level, '');
    assert.deepEqual(u.totals, { groups: 5, used: 4, unused: 1, nobodyActive: 1, noOwner: 1 });
  });

  it('gives one download row per group and place', async () => {
    const cells = groupUsageCells(await groupUsage(transportFor(isc)));
    assert.equal(cells.filter((c) => c[0] === 'Finance Approvers').length, 4);
    assert.equal(cells.filter((c) => c[0] === 'Old Project Team').length, 1);
  });

  it('finds the steps of a workflow that name a value, and no others', () => {
    const def = { steps: { A: { attributes: { recipientId: 'wg-fin' } }, B: { attributes: { recipientId: 'wg-finance' } }, C: { type: 'success' } } };
    assert.deepEqual(stepsNaming(def, 'wg-fin'), ['A']);
  });

  it('only reads: the two new calls are GETs on the allow-list and nothing else was sent', async () => {
    assertReadOnly({ method: 'GET', path: '/workgroups/v1/abc-123/connections' });
    assertReadOnly({ method: 'GET', path: '/trigger-invocations/v1/status' });
    assert.throws(() => assertReadOnly({ method: 'POST', path: '/workgroups/v1/abc-123/members/bulk-add' }));
    assert.throws(() => assertReadOnly({ method: 'POST', path: '/trigger-invocations/v1/test' }));
  });
});

describe('event trigger deliveries', () => {
  let isc: MockIsc;
  before(async () => {
    isc = await startMockIsc({ tenantExtras: true });
  });
  after(() => isc.close());

  it('counts what worked and what went wrong per subscription, without test deliveries', async () => {
    const d = await triggerDeliveries(transportFor(isc));
    const by = (n: string) => d.rows.find((r) => r.name === n)!;
    assert.equal(by('Leaver webhook').failed, 14);
    assert.equal(by('Leaver webhook').delivered, 0, 'the test delivery is not counted');
    assert.equal(by('Leaver webhook').level, 'bad');
    assert.match(by('Leaver webhook').findings[0]!, /^Every delivery failed \(14/);
    assert.deepEqual(by('Access request audit feed').findings, ['3 of 33 failed']);
    assert.equal(by('Access request audit feed').sentTo, 'Event bus (Amazon EventBridge)');
    assert.deepEqual(by('Old pilot hook').findings, ['Switched off']);
    assert.deepEqual(by('VA down alert').findings, []);
    assert.equal(d.totals.failing, 2);
    assert.equal(d.failures.length, 17);
    assert.equal(d.rows[0]!.name, 'Leaver webhook');
  });

  it('keeps counts per day and never the content of an event', async () => {
    const d = await triggerDeliveries(transportFor(isc));
    const total = Object.values(d.days['ts-2']!).reduce((n, c) => n + c.ok + c.failed, 0);
    assert.equal(total, 33);
    assert.doesNotMatch(JSON.stringify({ days: d.days, failures: d.failures }), /Carl Diaz|id-carl/);
  });

  it('lists the subscriptions without counts when the results cannot be read', async () => {
    const plain = await startMockIsc({});
    try {
      const d = await triggerDeliveries(transportFor(plain));
      assert.equal(d.rows.length, 1);
      assert.equal(d.rows[0]!.failed, null);
      assert.match(d.notes.join(' '), /could not be read/);
    } finally {
      await plain.close();
    }
  });

  it('a day read twice keeps the larger count, and old days fall out', () => {
    const now = new Date('2026-12-07T12:00:00Z');
    const kept = { a: { '2026-12-06': { ok: 5, failed: 1 }, '2026-06-01': { ok: 9, failed: 0 } } };
    const out = mergeDays(kept, { a: { '2026-12-06': { ok: 3, failed: 2 }, '2026-12-07': { ok: 1, failed: 0 } } }, now);
    assert.deepEqual(out, { a: { '2026-12-06': { ok: 5, failed: 2 }, '2026-12-07': { ok: 1, failed: 0 } } });
  });

  it('gone quiet needs two weeks of counts, regular deliveries before and none for a week', () => {
    const now = new Date('2026-12-21T12:00:00Z');
    const days: Record<string, { ok: number; failed: number }> = {};
    for (const d of ['2026-12-01', '2026-12-03', '2026-12-05', '2026-12-08', '2026-12-10']) days[d] = { ok: 2, failed: 0 };
    assert.equal(goneQuiet(days, '2026-11-20', now), 11);
    assert.equal(goneQuiet(days, '2026-12-15', now), undefined, 'not enough history yet');
    assert.equal(goneQuiet({ ...days, '2026-12-18': { ok: 1, failed: 0 } }, '2026-11-20', now), undefined, 'it fired this week');
    assert.equal(goneQuiet({ '2026-12-02': { ok: 1, failed: 0 } }, '2026-11-20', now), undefined, 'it never fired regularly');
  });

  it('names an event in words', () => {
    assert.equal(eventInWords('idn:identity-attributes-changed'), 'Identity attributes changed');
    assert.equal(eventInWords('idn:va-cluster-status-change'), 'VA cluster status change');
  });

  it('the opt-in check counts failing subscriptions and its counts land in the history file', async () => {
    const t = transportFor(isc);
    const off = await runChecks({ transport: t, loadReport: () => { throw new Error('not needed'); }, only: ['event-triggers'] });
    assert.equal(off.length, 0, 'it does not run unless switched on');
    const res = await runChecks({ transport: t, loadReport: () => { throw new Error('not needed'); }, only: ['event-triggers'], settings: { 'event-triggers': { enabled: true } } });
    assert.equal(res[0]!.value, 2);
    assert.equal(res[0]!.status, 'bad');
    const h = new History(join(mkdtempSync(join(tmpdir(), 'is-hist-')), 'history.json'));
    h.recordChecks('demo', res);
    const kept = h.deliveries('demo');
    assert.ok(kept.first);
    assert.equal(Object.values(kept.days['ts-1']!).reduce((n, c) => n + c.failed, 0), 14);
  });
});
