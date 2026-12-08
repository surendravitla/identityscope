import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { groupUsage, groupUsageCells, stepsNaming } from '../core/group-usage.js';
import { eventInWords, goneQuiet, mergeDays, triggerDeliveries } from '../core/trigger-deliveries.js';
import { accessProfileContents } from '../core/access-profile-contents.js';
import { manualTasks } from '../core/manual-tasks.js';
import { unusedAccess } from '../core/unused-access.js';
import { addToIndex, correlationDiagnosis, emptyIndex, lookUp } from '../core/correlation-diagnosis.js';
import { membersOf } from '../core/members.js';
import { describeCriteria, leafValues, normalizeCriteria, type Criteria } from '../core/roles.js';
import { assertReadOnly } from '../core/transport.js';
import { runChecks } from '../core/checks.js';
import { History } from '../node/history.js';
import { HttpTransport } from '../core/http-transport.js';
import { DEMO_DIAGNOSIS_ACCOUNTS } from '../demo/tenant.js';
import { runReport } from '../core/engine.js';
import { accessOutsideModel, governanceGroups, multipleAccounts, roleComposition } from '../core/model-insights.js';
import { entitlementOwners, provisioningLoops, sourceNamesById } from '../core/operations-watch.js';
import { provisioningSpeed } from '../core/audit-readiness.js';
import { approverChain } from '../core/governance-trail.js';
import { catalogQuality } from '../core/warnings.js';
import { findBuiltin } from '../reports/library.js';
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

describe('what is in every access profile', () => {
  let isc: MockIsc;
  before(async () => {
    isc = await startMockIsc({ tenantExtras: true });
  });
  after(() => isc.close());

  it('gives one row per access profile and entitlement, and one for an empty access profile', async () => {
    const p = await accessProfileContents(transportFor(isc));
    assert.equal(p.rows.length, 8);
    const empty = p.rows.find((r) => r.accessProfile === 'Old sales portal')!;
    assert.equal(empty.entitlement, '');
    assert.deepEqual(empty.findings, ['Empty: grants nothing', 'Disabled', 'Nobody holds it']);
    assert.deepEqual(p.totals, { accessProfiles: 5, entitlements: 5, shared: 2, empty: 1, nobody: 3 });
  });

  it('lists the entitlements that sit in more than one access profile', async () => {
    const p = await accessProfileContents(transportFor(isc));
    assert.deepEqual(p.overlaps, [
      { entitlement: 'Domain Users', source: 'Active Directory', profiles: ['Standard employee', 'VPN'] },
      { entitlement: 'SF Reports', source: 'Salesforce', profiles: ['Finance Apps', 'Finance Apps (read only)'] },
    ]);
    assert.deepEqual(p.rows.find((r) => r.accessProfile === 'VPN' && r.entitlement === 'Domain Users')!.findings, ['Also in Standard employee']);
  });

  it('reads only the chosen sources and can leave the counting out', async () => {
    const p = await accessProfileContents(transportFor(isc), { sourceIds: ['src-sf'], countHolders: false });
    assert.equal(p.totals.accessProfiles, 3);
    assert.equal(p.totals.nobody, null);
    assert.ok(p.rows.every((r) => r.source === 'Salesforce' && r.holders === null));
  });
});

describe('open manual tasks', () => {
  let isc: MockIsc;
  before(async () => {
    isc = await startMockIsc({ tenantExtras: true });
  });
  after(() => isc.close());

  it('asks source owners and group members once each and lists their open tasks, oldest first', async () => {
    const m = await manualTasks(transportFor(isc));
    assert.equal(m.totals.owners, 6);
    assert.deepEqual(m.rows.map((r) => r.days), [41, 23, 6, 2]);
    assert.deepEqual(m.rows.map((r) => r.forWhom), ['Eve Ward', 'Dana Fox', 'Eve Ward', 'Alice Ng']);
    assert.deepEqual(m.totals, { owners: 6, open: 4, old: 2, forLeavers: 1, ownerLeft: 1 });
  });

  it('flags a task for a leaver, a task held by someone who left and an old task', async () => {
    const m = await manualTasks(transportFor(isc));
    assert.deepEqual(m.rows[1]!.findings, ['For an identity who has left', 'Waiting 23 days']);
    assert.deepEqual(m.rows[2]!.findings, ['Held by someone who has left', 'Waiting 6 days']);
    assert.equal(m.rows[2]!.level, 'bad');
    assert.deepEqual(m.rows[3]!.findings, []);
    assert.deepEqual(m.perOwner[0], { owner: 'Alice Ng', open: 2, oldestDays: 41 });
  });

  it('asks only for the people named when both boxes are off', async () => {
    const m = await manualTasks(transportFor(isc), { sourceOwners: false, groupMembers: false, identityIds: ['id-carl', 'not an id'] });
    assert.deepEqual(m.asked, { sourceOwners: 0, groupMembers: 0, named: 1, skipped: 0 });
    assert.equal(m.rows.length, 1);
  });

  it('says so when ISC returns nobody\'s tasks', async () => {
    const plain = await startMockIsc({});
    try {
      await assert.rejects(() => manualTasks(transportFor(plain)), /org admin/);
    } finally {
      await plain.close();
    }
  });

  it('can list tasks but not complete, forward or approve one', () => {
    assertReadOnly({ method: 'GET', path: '/work-items/v1' });
    assert.throws(() => assertReadOnly({ method: 'POST', path: '/work-items/v1/abc-1' }));
    assert.throws(() => assertReadOnly({ method: 'POST', path: '/work-items/v1/abc-1/forward' }));
    assert.throws(() => assertReadOnly({ method: 'POST', path: '/work-items/v1/bulk-approve/abc-1' }));
    assert.throws(() => assertReadOnly({ method: 'GET', path: '/work-items/v1/completed' }));
  });
});

describe('roles and access profiles nobody holds', () => {
  let isc: MockIsc;
  before(async () => {
    isc = await startMockIsc({ tenantExtras: true });
  });
  after(() => isc.close());

  it('lists what no identity holds, roles first, and says how many were checked', async () => {
    const r = await unusedAccess(transportFor(isc));
    assert.deepEqual(r.rows.map((x) => `${x.kind}: ${x.name}`), ['Role: Finance', 'Access profile: Standard employee', 'Access profile: Finance Apps (read only)', 'Access profile: Old sales portal']);
    assert.deepEqual(r.checked, { roles: 1, accessProfiles: 5, entitlements: 0 });
    const old = r.rows.find((x) => x.name === 'Old sales portal')!;
    assert.equal(old.state, 'disabled');
    assert.equal(old.contents, 'empty');
  });

  it('checks one kind only when asked, and entitlements only for chosen sources', async () => {
    const roles = await unusedAccess(transportFor(isc), { what: 'roles' });
    assert.ok(roles.rows.every((x) => x.kind === 'Role'));
    assert.equal(roles.checked.accessProfiles, 0);
    const withEnts = await unusedAccess(transportFor(isc), { what: 'roles', entitlementSourceIds: ['src-ad', 'not a source id!'] });
    assert.ok(withEnts.checked.entitlements > 0);
    assert.ok(withEnts.rows.some((x) => x.kind === 'Entitlement'));
  });
});

describe('uncorrelated account diagnosis', () => {
  let isc: MockIsc;
  before(async () => {
    isc = await startMockIsc({ tenantExtras: true, extraAccounts: DEMO_DIAGNOSIS_ACCOUNTS });
  });
  after(() => isc.close());

  it('reads how the source matches and gives each account one reason', async () => {
    const d = await correlationDiagnosis(transportFor(isc), { sourceId: 'src-sf' });
    assert.deepEqual(d.rules, [{ identityAttribute: 'email', accountAttribute: 'Email', operation: 'EQ', ignoreCase: false, evaluated: true }]);
    const by = (n: string) => d.rows.find((r) => r.account === n)!;
    assert.equal(by('j.temp').reason, 'empty');
    assert.equal(by('old.contractor').reason, 'none');
    assert.equal(by('ALICE.NG').reason, 'close');
    assert.match(by('ALICE.NG').meaning, /upper and lower case/);
    assert.equal(by('ALICE.NG').identity, 'Alice Ng');
    assert.match(by('carl.d').meaning, /spaces at the start or end/);
    assert.equal(by('dana.fox').reason, 'now');
    assert.match(by('svc-integration').meaning, /service account/);
    assert.equal(d.totals.accounts, d.rows.length);
    assert.equal(d.totals.empty + d.totals.none + d.totals.close + d.totals.several + d.totals.now, d.rows.length);
  });

  it('with upper and lower case ignored in the settings, a case difference is a match', async () => {
    const d = await correlationDiagnosis(transportFor(isc), { sourceId: 'src-ad' });
    assert.equal(d.rules[0]!.ignoreCase, true);
    assert.equal(d.rules[0]!.accountAttribute, 'mail');
  });

  it('looks a value up exactly, then loosely, and says what differs', () => {
    const ix = emptyIndex();
    addToIndex(ix, '91173', 'Robin');
    addToIndex(ix, 'Kim@Example.com', 'Kim');
    addToIndex(ix, '100311', 'Pat');
    addToIndex(ix, '100311', 'Pat (2)');
    assert.deepEqual(lookUp(ix, '91173', false), { reason: 'now', identities: ['Robin'] });
    assert.deepEqual(lookUp(ix, '0091173', false), { reason: 'close', identities: ['Robin'], why: 'leading zeros' });
    assert.deepEqual(lookUp(ix, 'kim@example.com', false), { reason: 'close', identities: ['Kim'], why: 'upper and lower case' });
    assert.deepEqual(lookUp(ix, 'kim@example.com', true), { reason: 'now', identities: ['Kim'] });
    assert.deepEqual(lookUp(ix, '100311', false), { reason: 'several', identities: ['Pat', 'Pat (2)'] });
    assert.deepEqual(lookUp(ix, '555', false), { reason: 'none', identities: [] });
  });
});

describe('members behind a count', () => {
  let isc: MockIsc;
  before(async () => {
    isc = await startMockIsc({ tenantExtras: true });
  });
  after(() => isc.close());

  it('lists the identities who hold an access profile, found by its name', async () => {
    const m = await membersOf(transportFor(isc), { kind: 'ACCESS_PROFILE', name: 'VPN', source: 'Active Directory' });
    assert.equal(m.kind, 'Access profile');
    assert.ok(m.rows.length > 0);
    assert.ok(m.rows.every((r) => r.identity));
  });

  it('says so when the name is not in ISC any more', async () => {
    await assert.rejects(() => membersOf(transportFor(isc), { kind: 'ROLE', name: 'No such role' }), /was not found in ISC/);
  });
});

describe('role criteria values', () => {
  const key = { type: 'IDENTITY' as const, property: 'attribute.cloudLifecycleState' };

  it('finds the value under the documented name and under others', () => {
    assert.deepEqual(leafValues({ operation: 'EQUALS', key, stringValue: 'active' }), ['active']);
    assert.deepEqual(leafValues({ operation: 'EQUALS', key, stringValue: '', value: 'active' }), ['active']);
    assert.deepEqual(leafValues({ operation: 'EQUALS', key, values: ['active', 'terminated'] }), ['active', 'terminated']);
    assert.deepEqual(leafValues({ operation: 'EQUALS', key, somethingNew: 'active' }), ['active']);
    assert.deepEqual(leafValues({ operation: 'EQUALS', key, stringValue: null }), []);
  });

  it('turns several values into a group and shows a missing value plainly', () => {
    const raw = { operation: 'AND', children: [{ operation: 'EQUALS', key, values: ['active', 'terminated'] }, { operation: 'NOT_EQUALS', key, values: ['a', 'b'] }, { operation: 'EQUALS', key }] } as unknown as Criteria;
    const c = normalizeCriteria(raw)!;
    assert.equal(c.children![0]!.operation, 'OR');
    assert.equal(c.children![1]!.operation, 'AND');
    assert.equal(describeCriteria(c), '(cloudLifecycleState is "active" OR cloudLifecycleState is "terminated") AND (cloudLifecycleState is not "a" AND cloudLifecycleState is not "b") AND cloudLifecycleState is (no value)');
  });
});

describe('report options that narrow what is read', () => {
  let isc: MockIsc;
  before(async () => {
    isc = await startMockIsc({ tenantExtras: true });
  });
  after(() => isc.close());
  const rows = async (id: string, params: Record<string, unknown> = {}) => (await runReport(findBuiltin(id)!, { transport: transportFor(isc), params })).rows;

  it('member counts can be limited to chosen roles, access profiles and sources', async () => {
    assert.deepEqual(await rows('role-membership-counts', { roles: ['r-fin'] }), [['Finance', 1]]);
    assert.deepEqual(await rows('role-membership-counts', { roles: ['no-such-role'] }), []);
    assert.deepEqual(await rows('role-membership-counts'), [['Finance', 1]]);
    assert.deepEqual((await rows('access-profile-membership-counts', { sources: ['src-sf'] })).map((r) => r[1]), ['Salesforce']);
    assert.deepEqual((await rows('access-profile-membership-counts', { accessProfiles: ['ap-vpn'] })).map((r) => r[0]), ['VPN']);
  });

  it('operations reports take sources by name, because the events only carry the name', async () => {
    const all = await rows('provisioning-errors', { days: 30, show: 'everything' });
    const ad = await rows('provisioning-errors', { days: 30, show: 'everything', sources: ['Active Directory'] });
    assert.ok(ad.length > 0 && ad.length < all.length);
    assert.ok(ad.every((r) => r[3] === 'Active Directory'));
    assert.equal((await rows('aggregation-failures', { days: 30 })).length, 1);
    assert.equal((await rows('aggregation-failures', { days: 30, sources: ['Active Directory'] })).length, 0);
    assert.equal(findBuiltin('aggregation-failures')!.params!['sources']!.pickValue, 'name');
  });

  it('request and certification reports filter by part of a name', async () => {
    assert.equal((await rows('recent-access-requests', { days: 90, requestedFor: 'alice' })).length, 1);
    assert.equal((await rows('recent-access-requests', { days: 90, access: 'vpn' })).length, 2);
    assert.equal((await rows('stuck-access-requests', { olderThanDays: 0, access: 'no such access' })).length, 0);
    assert.equal((await rows('pending-reviews-by-reviewer', { campaign: 'sox' })).length, 1);
    assert.equal((await rows('pending-reviews-by-reviewer', { reviewer: 'nobody' })).length, 0);
  });

  it('identity reports take lifecycle states and a manager, and still give everything when left empty', async () => {
    assert.equal((await rows('identities-with-processing-errors')).length, 1);
    assert.equal((await rows('identities-with-processing-errors', { states: ['active'] })).length, 0);
    assert.equal((await rows('direct-reports-per-manager', { manager: 'Bob Stone' })).length, 1);
    assert.equal((await rows('direct-reports-per-manager', { manager: 'Nobody Here' })).length, 0);
    assert.equal((await rows('access-nobody-holds', { accessProfileSources: ['src-sf'] })).filter((r) => r[0] === 'Access profile').every((r) => r[2] === 'Salesforce'), true);
  });
});

describe('pages that can be narrowed', () => {
  let isc: MockIsc;
  before(async () => {
    isc = await startMockIsc({ tenantExtras: true });
  });
  after(() => isc.close());

  it('what is in every role reads only the chosen roles', async () => {
    const t = transportFor(isc);
    assert.equal((await roleComposition(t, { roleIds: ['role-fin'] })).rows.length, (await roleComposition(t)).rows.length);
    const none = await roleComposition(t, { roleIds: ['no-such-role'] });
    assert.equal(none.rows.length, 0);
    assert.equal(none.totals.roles, 0);
  });

  it('access outside roles and several accounts count only the chosen sources', async () => {
    const t = transportFor(isc);
    const all = await accessOutsideModel(t);
    const sf = await accessOutsideModel(t, { sourceIds: ['src-sf'] });
    assert.ok(sf.totals.people < all.totals.people);
    assert.ok(sf.entitlements.every((e) => e.source === 'Salesforce'));
    assert.equal((await multipleAccounts(t, { sourceIds: ['src-sf'] })).rows.length, 0);
    assert.ok((await multipleAccounts(t, { sourceIds: ['src-ad'] })).rows.every((r) => r.source === 'Active Directory'));
  });

  it('governance groups can be limited by part of the name, whatever the case', async () => {
    const t = transportFor(isc);
    assert.equal((await governanceGroups(t)).rows.length, 5);
    assert.deepEqual((await governanceGroups(t, { nameContains: 'FINANCE' })).rows.map((r) => r.group), ['Finance Approvers']);
    const u = await groupUsage(t, { nameContains: 'finance' });
    assert.equal(u.rows.length, 1);
    assert.equal(u.rows[0]!.usedIn, 4);
  });

  it('provisioning pages take source names, looked up from the IDs the screen sends', async () => {
    const t = transportFor(isc);
    const names = await sourceNamesById(t, ['src-ad', 'not-a-source']);
    assert.deepEqual(names, ['Active Directory']);
    const loops = await provisioningLoops(t, { days: 30, min: 1, sourceNames: names });
    assert.ok(loops.rows.length > 0 && loops.rows.every((r) => r.source === 'Active Directory'));
    assert.ok((await provisioningLoops(t, { days: 30, min: 1 })).rows.length > loops.rows.length);
    const speed = await provisioningSpeed(t, { days: 90, sourceNames: names });
    assert.ok(speed.rows.every((r) => r.source === 'Active Directory'));
  });

  it('with sources chosen, the catalog and the approval settings leave roles out', async () => {
    const t = transportFor(isc);
    const chain = await approverChain(t, { sourceIds: ['src-ad'] });
    assert.ok(chain.rows.length > 0 && chain.rows.every((r) => r.source === 'Active Directory'));
    const cat = await catalogQuality(t, { sourceIds: ['src-ad'] });
    assert.ok(cat.totals.items < (await catalogQuality(t)).totals.items);
    assert.ok(cat.rows.every((r) => r.type !== 'Role'));
    assert.ok((await entitlementOwners(t, { sourceIds: ['src-ad'], maxCount: 5 })).rows.every((r) => r.source === 'Active Directory'));
  });
});
