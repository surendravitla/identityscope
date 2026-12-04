import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { accessOutsideModel, aggregationSafety, governanceGroups, lifecycleSettings, multipleAccounts, passwordFailures, reassignedReviews, roleComposition, serviceAccounts } from '../core/model-insights.js';
import { assertReadOnly, type Request, type Transport } from '../core/transport.js';

const NOW = new Date('2026-11-20T12:00:00Z');
const ago = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
type Route = (req: Request) => unknown;
function fake(routes: Record<string, Route>): Transport & { calls: Request[] } {
  const calls: Request[] = [];
  return {
    calls,
    async request(req) {
      assertReadOnly(req);
      calls.push(req);
      const key = Object.keys(routes).find((k) => new RegExp(`^${k}$`).test(req.path));
      if (!key) throw Object.assign(new Error(`no route ${req.path}`), { status: 404 });
      let out = routes[key]!(req);
      if (out instanceof Error) throw out;
      const q = req.query ?? {};
      if (Array.isArray(out) && req.path !== '/search/v1') out = out.slice(Number(q['offset'] ?? 0), Number(q['offset'] ?? 0) + Number(q['limit'] ?? 250));
      return { data: out, headers: {} };
    },
  };
}
const search = (by: Record<string, (q: string) => unknown[]>): Route => (req) => {
  const body = req.body as { indices: string[]; query: { query: string }; searchAfter?: unknown[] };
  return body.searchAfter ? [] : by[body.indices[0]!]?.(body.query.query) ?? [];
};
const ent = (id: string, standalone: boolean, privileged = false) => ({ type: 'ENTITLEMENT', id, name: id, source: { name: 'AD' }, standalone, privileged });

describe('access model', () => {
  it('finds entitlements held directly, per entitlement and per identity', async () => {
    const t = fake({
      '/search/v1': search({
        identities: () => [
          { id: 'a', displayName: 'Ann', access: [ent('vpn', true), ent('mail', false), { type: 'ROLE', id: 'r' }] },
          { id: 'b', displayName: 'Ben', access: [ent('vpn', false), ent('admins', true, true)] },
          { id: 'c', displayName: 'Cat', inactive: true, access: [ent('vpn', true)] },
        ],
      }),
    });
    const o = await accessOutsideModel(t);
    assert.deepEqual(o.totals, { people: 2, assignments: 4, direct: 2, peopleWithDirect: 2, entitlementsOnlyDirect: 1 });
    assert.deepEqual(o.entitlements.map((e) => [e.entitlement, e.holders, e.direct]), [['admins', 1, 1], ['vpn', 2, 1]], 'privileged first');
    assert.deepEqual(o.people.map((p) => [p.person, p.entitlement]), [['Ann', 'vpn'], ['Ben', 'admins']]);
  });

  it('flattens roles into access profiles and entitlements', async () => {
    const t = fake({
      '/access-profiles/v1': () => [{ id: 'ap1', name: 'VPN', source: { name: 'AD' }, entitlements: [{ id: 'e1', name: 'vpn-users' }, { id: 'e2', name: 'vpn-admins' }] }, { id: 'ap2', name: 'Hollow', entitlements: [] }, { id: 'ap3', name: 'Loose', entitlements: [{ name: 'x' }] }],
      '/roles/v1': (r) => {
        if (r.query?.['limit'] !== 1) assert.equal(r.query?.['limit'], 50, 'roles are paged 50 at a time'); // limit 1 is the count call
        return [
          { id: 'r1', name: 'Sales', owner: { name: 'Olga' }, membership: { type: 'STANDARD' }, accessProfiles: [{ id: 'ap1' }, { id: 'ap2' }, { id: 'gone', name: 'Old AP' }], entitlements: [{ name: 'crm', source: { name: 'SF' } }] },
          { id: 'r2', name: 'Empty', enabled: false, accessProfiles: [] },
        ];
      },
    });
    const o = await roleComposition(t);
    assert.deepEqual(o.totals, { roles: 2, accessProfiles: 3, emptyRoles: 1, emptyProfiles: 1, profilesNotInARole: 1, disabledRoles: 1 });
    const sales = o.rows.filter((r) => r.role === 'Sales');
    assert.equal(sales.length, 5);
    assert.ok(sales.some((r) => r.accessProfile === 'VPN' && r.entitlement === 'vpn-admins' && r.source === 'AD'));
    assert.ok(sales.some((r) => r.note === 'Access profile no longer exists'));
    assert.ok(sales.some((r) => !r.accessProfile && r.entitlement === 'crm'));
    assert.equal(sales[0]!.assignment, 'by criteria');
    assert.equal(o.rows.find((r) => r.role === 'Empty')!.note, 'Empty role: grants nothing');
  });
});

describe('aggregation safety', () => {
  it('flags high thresholds, failures and sources that never aggregate', async () => {
    const ev = (d: number, src: string, ok: boolean) => ({ created: ago(d), name: `Aggregate Source Account ${ok ? 'Passed' : 'Failed'}`, technicalName: `SOURCE_ACCOUNT_AGGREGATE_${ok ? 'PASSED' : 'FAILED'}`, status: ok ? 'PASSED' : 'FAILED', attributes: { sourceName: src } });
    const t = fake({
      '/sources/v1': () => [{ name: 'AD', type: 'Active Directory', deleteThreshold: 10 }, { name: 'HR', type: 'Workday', authoritative: true, deleteThreshold: 100 }, { name: 'SF', type: 'Salesforce', deleteThreshold: 10 }, { name: 'Quiet', type: 'JDBC', deleteThreshold: 10 }, { name: 'HR2', authoritative: true, deleteThreshold: 25 }],
      '/search/v1': search({ events: () => [ev(5, 'AD', true), ev(1, 'AD', true), ev(2, 'HR', true), ev(2, 'HR2', true), ev(2, 'SF', false), ev(1, 'SF', false), { created: ago(1), name: 'Aggregate Source Entitlement Passed', technicalName: 'SOURCE_ENTITLEMENT_AGGREGATE_PASSED', status: 'PASSED', attributes: { sourceName: 'Quiet' } }] }),
    });
    const o = await aggregationSafety(t, { now: NOW });
    const by = Object.fromEntries(o.rows.map((r) => [r.source, r.findings.join(' | ')]));
    assert.equal(by['AD'], '');
    assert.match(by['HR']!, /every account/);
    assert.match(by['HR2']!, /Authoritative source with a 25%/);
    assert.match(by['SF']!, /Every aggregation failed/);
    assert.match(by['Quiet']!, /No account aggregation/);
    assert.deepEqual(o.totals, { sources: 5, flagged: 4, failed: 1, stale: 1, highThreshold: 1 });
  });
});

describe('accounts', () => {
  const people = [{ id: 'o1', displayName: 'Olga', attributes: { cloudLifecycleState: 'active' } }, { id: 'o2', displayName: 'Gone', inactive: true, attributes: { cloudLifecycleState: 'terminated' } }];
  it('service accounts: owner missing, owner left, unused; falls back without Machine Identity Security', async () => {
    const t = fake({
      '/machine-accounts/v1': (r) => {
        assert.equal(r.experimental, true);
        return [
          { name: 'svc-ok', source: { name: 'AD' }, ownerIdentity: { id: 'o1', name: 'Olga' }, enabled: true, lastUsedAt: ago(2) },
          { name: 'svc-orphan', source: { name: 'AD' }, enabled: true },
          { name: 'svc-left', source: { name: 'AD' }, ownerIdentity: { id: 'o2', name: 'Gone' }, enabled: true, lastUsedAt: ago(200) },
        ];
      },
      '/search/v1': search({ identities: () => people }),
    });
    const o = await serviceAccounts(t, { now: NOW });
    assert.equal(o.from, 'machine-accounts');
    const by = Object.fromEntries(o.rows.map((r) => [r.account, r.findings.join(' | ')]));
    assert.equal(by['svc-ok'], '');
    assert.equal(by['svc-orphan'], 'No owner');
    assert.equal(by['svc-left'], 'Owner has left (terminated) | Not used for 200 days');
    assert.deepEqual(o.totals, { accounts: 3, noOwner: 1, ownerLeft: 1, unused: 1, enabledNoOwner: 1 });
    const t2 = fake({ '/machine-accounts/v1': () => Object.assign(new Error('forbidden'), { status: 403 }), '/accounts/v1': (r) => (assert.equal(r.query?.['filters'], undefined), [{ name: 'svc-x', sourceName: 'AD', isMachine: true }, { name: 'ann', sourceName: 'AD' }]), '/search/v1': search({ identities: () => [] }) });
    const f = await serviceAccounts(t2, { now: NOW, readAll: true });
    assert.equal((await serviceAccounts(fake({ '/machine-accounts/v1': () => Object.assign(new Error('gone'), { status: 404 }) }), { now: NOW })).rows.length, 0, 'without sources nothing is read');
    assert.equal(f.from, 'accounts');
    assert.deepEqual(f.rows.map((r) => r.account), ['svc-x'], 'only accounts ISC marks as machine accounts');
    assert.equal(f.rows[0]!.findings[0], 'No owner');
  });

  it('identities with several accounts on one source', async () => {
    const t = fake({
      '/sources/v1': () => [{ name: 'HR', authoritative: true }, { name: 'AD' }],
      '/search/v1': search({
        identities: () => [
          { id: 'a', displayName: 'Ann', accounts: [{ source: { name: 'HR' }, name: 'E1' }, { source: { name: 'HR' }, name: 'E2' }, { source: { name: 'AD' }, name: 'ann' }, { source: { name: 'IdentityNow' }, name: 'ann' }] },
          { id: 'b', displayName: 'Ben', accounts: [{ source: { name: 'AD' }, name: 'ben' }, { source: { name: 'AD' }, name: 'ben-adm', disabled: true }] },
          { id: 'c', displayName: 'Cat', accounts: [{ source: { name: 'AD' }, name: 'cat' }] },
        ],
      }),
    });
    const o = await multipleAccounts(t);
    assert.deepEqual(o.rows.map((r) => [r.person, r.source, r.accounts, r.enabled, r.authoritative]), [['Ann', 'HR', 2, 2, true], ['Ben', 'AD', 2, 1, false]]);
    assert.deepEqual(o.totals, { people: 3, withDuplicates: 2, onAuthoritative: 1 });
  });

  it('password failures per source', async () => {
    const t = fake({
      '/search/v1': search({
        events: (q) => {
          assert.match(q, /type:PASSWORD_ACTIVITY/);
          return [
            { created: ago(1), name: 'Password Change Passed', status: 'PASSED', target: { name: 'ann' }, attributes: { sourceName: 'AD' } },
            { created: ago(1), name: 'Password Change Failed', status: 'FAILED', target: { name: 'ann' }, attributes: { sourceName: 'SF', errors: 'policy' } },
            { created: ago(2), name: 'Password Sync Failed', status: 'FAILED', target: { name: 'ben' }, attributes: { sourceName: 'SF' } },
          ];
        },
      }),
    });
    const o = await passwordFailures(t, { now: NOW });
    assert.deepEqual(o.totals, { events: 3, passed: 1, failed: 2, people: 2 });
    assert.deepEqual(o.bySource[0], { source: 'SF', passed: 0, failed: 2 });
    assert.equal(o.rows[0]!.error, 'policy');
  });

  it('reassigned reviews', async () => {
    const t = fake({
      '/campaigns/v1': () => [{ id: 'c1', name: 'Q4', created: ago(20) }, { id: 'c0', name: 'Old', created: ago(900) }],
      '/certifications/v1': () => [
        { id: 'k1', name: 'Mgr review', reviewer: { id: 'o2', name: 'Gone' }, reassignment: { from: { reviewer: { name: 'Bob' } }, comment: 'on leave' }, decisionsMade: 3, decisionsTotal: 9 },
        { id: 'k2', name: 'Other', reviewer: { id: 'o1', name: 'Olga' }, reassignment: { from: { reviewer: { name: 'Bob' } } } },
        { id: 'k3', name: 'Normal', reviewer: { id: 'o1', name: 'Olga' } },
      ],
      '/search/v1': search({ identities: () => people }),
    });
    const o = await reassignedReviews(t, { now: NOW });
    assert.equal(o.campaigns, 1);
    assert.deepEqual(o.totals, { certifications: 3, reassigned: 2, toSomeoneWhoLeft: 1, withoutComment: 1 });
    assert.deepEqual([o.rows[0]!.certification, o.rows[0]!.from, o.rows[0]!.to, o.rows[0]!.toState, o.rows[0]!.decisions], ['Mgr review', 'Bob', 'Gone', 'terminated', '3 of 9']);
  });
});

describe('tenant health', () => {
  it('lifecycle states: leaver states that leave accounts on', async () => {
    const t = fake({
      '/sources/v1': () => [{ id: 'hr', name: 'HR', authoritative: true }, { id: 'ad', name: 'AD' }, { id: 'sf', name: 'SF' }],
      '/identity-profiles/v1': () => [{ id: 'p1', name: 'Employees' }],
      '/identity-profiles/v1/p1/lifecycle-states': () => [
        { name: 'Active', technicalName: 'active', enabled: true, identityCount: 90, accountActions: [{ action: 'ENABLE', sourceIds: ['ad'] }], accessProfileIds: ['x', 'y'] },
        { name: 'Terminated', technicalName: 'terminated', enabled: true, identityState: 'INACTIVE_LONG_TERM', identityCount: 5, accountActions: [{ action: 'DISABLE', sourceIds: ['ad'] }] },
        { name: 'Leave', technicalName: 'loa', enabled: true, identityState: 'INACTIVE_SHORT_TERM', accountActions: [] },
        { name: 'Gone for good', technicalName: 'inactive', enabled: true, accountActions: [{ action: 'DISABLE', allSources: true }], accessActionConfiguration: { removeAllAccessEnabled: true } },
        { name: 'Prehire', technicalName: 'prehire', enabled: false, identityCount: 3 },
      ],
    });
    const o = await lifecycleSettings(t);
    const by = Object.fromEntries(o.rows.map((r) => [r.state, r]));
    assert.deepEqual(by['Active']!.findings, []);
    assert.equal(by['Active']!.accounts, 'turns on AD');
    assert.deepEqual(by['Terminated']!.findings, ['Accounts stay on for: SF'], 'the authoritative source is not expected to be turned off');
    assert.match(by['Leave']!.findings[0]!, /nothing is turned off/);
    assert.deepEqual(by['Gone for good']!.findings, []);
    assert.equal(by['Gone for good']!.accounts, 'turns off every source');
    assert.match(by['Prehire']!.findings[0]!, /switched off but 3 identities/);
    assert.deepEqual(o.totals, { profiles: 1, states: 5, leaverStates: 3, flagged: 3 });
  });

  it('governance groups: empty, all left, owner left, unused', async () => {
    const t = fake({
      '/workgroups/v1': () => [
        { id: 'g1', name: 'Ops', owner: { id: 'o1', name: 'Olga' }, memberCount: 2, connectionCount: 4 },
        { id: 'g2', name: 'Empty', owner: { id: 'o2', name: 'Gone' }, memberCount: 0, connectionCount: 0 },
        { id: 'g3', name: 'Ghosts', owner: { id: 'o1', name: 'Olga' }, memberCount: 1, connectionCount: 1 },
      ],
      '/workgroups/v1/g1/members': () => [{ id: 'o1', name: 'olga' }, { id: 'o2', name: 'gone' }],
      '/workgroups/v1/g3/members': () => [{ id: 'o2', name: 'gone' }],
      '/search/v1': search({ identities: () => [{ id: 'o1', displayName: 'Olga', attributes: { cloudLifecycleState: 'active' } }, { id: 'o2', displayName: 'Gone', inactive: true, attributes: { cloudLifecycleState: 'terminated' } }] }),
    });
    const o = await governanceGroups(t);
    const by = Object.fromEntries(o.rows.map((r) => [r.group, r.findings.join(' | ')]));
    assert.equal(by['Ops'], '1 member has left');
    assert.equal(by['Empty'], 'No members: anything sent to this group reaches nobody | Owner has left (terminated) | Not used anywhere');
    assert.equal(by['Ghosts'], 'Every member has left');
    assert.deepEqual(o.totals, { groups: 3, empty: 1, nobodyActive: 1, ownerLeft: 1, unused: 1 });
    assert.ok(!t.calls.some((c) => c.path === '/workgroups/v1/g2/members'), 'empty groups need no member call');
  });
});
