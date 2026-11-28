import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { assertNermReadOnly, nermBaseUrl, nermOverview, nermRisk, nermSessions, nermSync, nermUsers, parseNermDate, parseNermUser } from '../core/nerm.js';
import { attributeSyncDrift, changesOutsideIsc, groupApprovals, leaverRemovalTimes, managerLeft, massChange, provisioningLoops, ruleUsage } from '../core/operations-watch.js';
import { assertReadOnly, type Request, type Transport } from '../core/transport.js';
import { attributeChanges } from '../node/attribute-history.js';

const NOW = new Date('2026-11-20T12:00:00Z');
const ago = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

type Route = (req: Request) => unknown;
/** A fake API: routes by path (regex), applies the given read-only check, pages arrays by limit/offset. */
function fake(routes: Record<string, Route>, allow: (r: Request) => void = assertReadOnly): Transport & { calls: Request[] } {
  const calls: Request[] = [];
  return {
    calls,
    async request(req) {
      allow(req);
      calls.push(req);
      const key = Object.keys(routes).find((k) => new RegExp(`^${k}$`).test(req.path));
      if (!key) throw Object.assign(new Error(`no route ${req.path}`), { status: 404 });
      let out = routes[key]!(req);
      if (out instanceof Error) throw out;
      const headers: Record<string, string> = {};
      if (out && typeof out === 'object' && 'count' in (out as object) && 'docs' in (out as object)) {
        headers['x-total-count'] = String((out as { count: number }).count);
        out = (out as { docs: unknown[] }).docs;
      }
      const q = req.query ?? {};
      if (Array.isArray(out) && req.path !== '/search/v1') out = out.slice(Number(q['offset'] ?? 0), Number(q['offset'] ?? 0) + Number(q['limit'] ?? 250));
      return { data: out, headers };
    },
  };
}
/** Search route: picks documents per index with a predicate on the query text. */
const search = (by: Record<string, (q: string) => unknown[]>): Route => (req) => {
  const body = req.body as { indices: string[]; query: { query: string }; searchAfter?: unknown[] };
  if (body.searchAfter) return [];
  const docs = by[body.indices[0]!]?.(body.query.query) ?? [];
  return req.query?.['count'] ? { count: docs.length, docs: docs.slice(0, 1) } : docs;
};
/** NERM list route: { key: [...], _metadata } with limit/offset. */
const nlist = (key: string, items: unknown[]): Route => (req) => {
  const off = Number(req.query?.['offset'] ?? 0);
  const lim = Number(req.query?.['limit'] ?? 100);
  return { [key]: items.slice(off, off + lim), _metadata: { total: items.length } };
};

describe('NERM read-only guard', () => {
  it('allows only GETs on the listed read endpoints', () => {
    assert.doesNotThrow(() => assertNermReadOnly({ method: 'GET', path: '/profiles' }));
    assert.doesNotThrow(() => assertNermReadOnly({ method: 'GET', path: '/profile_types/abc-1/ne_attributes' }));
    for (const r of [
      { method: 'POST', path: '/profiles' },
      { method: 'GET', path: '/audit_events/query' },
      { method: 'GET', path: '/profiles/abc' },
      { method: 'GET', path: '/profiles', body: {} },
      { method: 'POST', path: '/workflow_sessions' },
    ] as Request[]) assert.throws(() => assertNermReadOnly(r), /read-only/, `${r.method} ${r.path}`);
    // And the ISC allow-list does not let NERM paths through.
    assert.throws(() => assertReadOnly({ method: 'GET', path: '/profiles' }));
  });
  it('turns what people type into the NERM API address', () => {
    assert.equal(nermBaseUrl('acme'), 'https://acme.nonemployee.com/api');
    assert.equal(nermBaseUrl('https://acme.nonemployee.com/dashboard'), 'https://acme.nonemployee.com/api');
    assert.equal(nermBaseUrl('http://127.0.0.1:9/nerm'), 'http://127.0.0.1:9/nerm');
    assert.throws(() => nermBaseUrl('http://evil.example.com'), /https/);
  });
  it('reads NERM dates and owner values', () => {
    assert.equal(parseNermDate('01/15/2026')!.toISOString().slice(0, 10), '2026-01-15');
    assert.equal(parseNermDate('15/01/2026', 'dd/mm/yyyy')!.toISOString().slice(0, 10), '2026-01-15');
    assert.equal(parseNermDate('2026-01-15')!.toISOString().slice(0, 10), '2026-01-15');
    assert.equal(parseNermDate('soon'), null);
    assert.deepEqual(parseNermUser('Bob Stone (Bob@x.com), Ann Lee (ann@x.com)'), [{ name: 'Bob Stone', email: 'bob@x.com' }, { name: 'Ann Lee', email: 'ann@x.com' }]);
  });
});

describe('NERM features', () => {
  const nerm = fake(
    {
      '/profile_types': nlist('profile_types', [{ id: 'pt1', name: 'Contractor', category: 'non-employee', isc_synced: true }, { id: 'pt2', name: 'Old', archived: true }]),
      '/profile_types/pt1/ne_attributes': nlist('ne_attributes', [
        { uid: 'end_date', label: 'End Date', type: 'DateAttribute', date_format: 'mm/dd/yyyy' },
        { uid: 'sponsor', label: 'Sponsor', type: 'OwnerSelectAttribute' },
        { uid: 'notes', label: 'Notes', type: 'TextFieldAttribute' },
      ]),
      '/profiles': nlist('profiles', [
        { id: 'p1', name: 'Past End', profile_type_id: 'pt1', status: 'Active', attributes: { end_date: '11/01/2026', sponsor: 'Bob Stone (bob@x.com)' } },
        { id: 'p2', name: 'Soon', profile_type_id: 'pt1', status: 'Active', attributes: { end_date: '11/28/2026', sponsor: 'Carl Diaz (carl@x.com)' } },
        { id: 'p3', name: 'Gone', profile_type_id: 'pt1', status: 'Terminated', attributes: {} },
        { id: 'p4', name: 'Nobody', profile_type_id: 'pt1', status: 'Active', attributes: { end_date: '12/31/2027' } },
      ]),
      '/users': nlist('users', [
        { id: 'u1', name: 'Carl Diaz', email: 'carl@x.com', status: 'Active', type: 'NeprofileUser', sailpoint_identity_id: 'id-carl', last_login: ago(100) },
        { id: 'u2', name: 'Bob Stone', status: 'Active', sailpoint_identity_id: 'id-bob' },
        { id: 'u3', name: 'Off', status: 'Disabled', sailpoint_identity_id: 'id-carl' },
      ]),
      '/workflow_sessions': nlist('workflow_sessions', [
        { id: 's1', workflow_id: 'w1', status: 'pending_approval', created_at: ago(12), profile_id: 'p1' },
        { id: 's2', workflow_id: 'w1', status: 'completed', created_at: ago(30) },
        { id: 's3', workflow_id: 'w2', status: 'pending_review', created_at: ago(1) },
      ]),
      '/risk_levels': nlist('risk_levels', [{ id: 'l1', label: 'Low', points: 1 }, { id: 'l3', label: 'High', points: 3 }]),
      '/risk_scores': nlist('risk_scores', [{ object_type: 'Profile', object_id: 'p1', overall_score: 90, overall_risk_level_id: 'l3' }, { object_type: 'Profile', object_id: 'p3', overall_score: 88, overall_risk_level_id: 'l3' }, { object_type: 'Profile', object_id: 'p2', overall_risk_level_id: 'l1' }]),
    },
    assertNermReadOnly,
  );
  const people = [
    { id: 'id-bob', displayName: 'Bob Stone', email: 'bob@x.com', attributes: { cloudLifecycleState: 'active' } },
    { id: 'id-carl', displayName: 'Carl Diaz', email: 'carl@x.com', inactive: true, attributes: { cloudLifecycleState: 'terminated' } },
    { id: 'id-gone', displayName: 'Gone Person', attributes: { cloudLifecycleState: 'active' } },
  ];
  const isc = fake({
    '/search/v1': search({ identities: (q) => people.filter((p) => q.includes(p.email ?? '§') || q.includes(p.id)) }),
    '/sources/v1': () => [{ id: 's-ad', name: 'AD', type: 'Active Directory - Direct' }, { id: 's-ne', name: 'NERM', type: 'Non-Employee Risk Management' }],
    '/accounts/v1': (r) => (String(r.query?.['filters']).includes('s-ne') ? [{ nativeIdentity: 'p3', identityId: 'id-gone' }, { nativeIdentity: 'p1', identityId: 'id-bob' }] : []),
  });

  it('end dates and sponsors', async () => {
    const o = await nermOverview(nerm, isc, { now: NOW, days: 30 });
    assert.deepEqual(o.pastEnd.map((r) => r.name), ['Past End']);
    assert.deepEqual(o.ending.map((r) => r.name), ['Soon']);
    assert.equal(o.totals.active, 3);
    const issues = Object.fromEntries(o.sponsorIssues.map((r) => [r.name, r.sponsorProblem]));
    assert.match(issues['Soon']!, /left/);
    assert.equal(issues['Nobody'], 'No sponsor');
    assert.equal(issues['Past End'], undefined);
    assert.equal(o.byType.length, 1, 'archived types are left out');
  });
  it('NERM vs ISC', async () => {
    const o = await nermSync(nerm, isc);
    assert.deepEqual(o.sources, ['NERM']);
    const by = Object.fromEntries(o.rows.map((r) => [r.profile, r.problem]));
    assert.match(by['Gone']!, /Terminated in NERM but active in ISC/);
    assert.equal(by['Soon'], 'Active in NERM but no identity in ISC');
    assert.equal(by['Past End'], undefined);
  });
  it('waiting sessions, risk and portal users', async () => {
    const s = await nermSessions(nerm, { now: NOW, minDays: 7 });
    assert.deepEqual(s.waiting.map((x) => [x.id, x.age]), [['s1', 12]]);
    const r = await nermRisk(nerm);
    assert.deepEqual(r.rows.map((x) => x.profile), ['Past End', 'Gone'], 'active first');
    assert.equal(r.totals.highActive, 1);
    const u = await nermUsers(nerm, isc);
    assert.deepEqual(u.rows.map((x) => [x.user, x.iscState]), [['Carl Diaz', 'terminated']]);
    assert.ok(nerm.calls.every((c) => c.method === 'GET'));
  });
});

describe('mover leftovers, two passes', () => {
  it('gives the same result as the in-memory version', async () => {
    const { startMockIsc } = await import('./mock-isc.js');
    const { HttpTransport } = await import('../core/http-transport.js');
    const { moverLeftovers, moverLeftoversStreamed, readPeople } = await import('../core/lifecycle-gaps.js');
    const m = await startMockIsc();
    try {
      const t = new HttpTransport({ baseUrl: m.url, clientId: 'test-client', clientSecret: 'test-secret' });
      const a = moverLeftovers(await readPeople(t), { groupBy: 'department' });
      const b = await moverLeftoversStreamed(t, { groupBy: 'department' });
      assert.equal(b.people, a.people);
      assert.equal(b.groups, a.groups);
      const key = (r: { person: string; access: string; group: string; holders: number }) => `${r.person}|${r.group}|${r.access}|${r.holders}`;
      assert.deepEqual(b.rows.map(key).sort(), a.rows.map(key).sort());
    } finally {
      await m.close();
    }
  });
});

describe('operations watch', () => {
  it('flags a spike in disables and breaks it down by source', async () => {
    const t = fake({
      '/search/v1': (req) => {
        const body = req.body as { query: { query: string }; searchAfter?: unknown };
        const q = body.query.query;
        if (!req.query?.['count']) return body.searchAfter ? [] : Array.from({ length: 4 }, () => ({ accountRequests: [{ op: 'Disable', source: { name: 'AD' } }] }));
        const day = /created:\[(\S+) TO/.exec(q)![1]!;
        const spike = day === '2026-11-20' && q.includes('op:Disable');
        const n = spike ? 900 : q.includes('op:Disable') ? 20 : q.includes('op:') ? 0 : 100;
        return { count: n, docs: [] };
      },
    });
    const o = await massChange(t, { now: NOW, days: 14, factor: 3, min: 50 });
    const dis = o.series.find((s) => s.kind === 'disable')!;
    assert.equal(dis.spike, true);
    assert.equal(dis.latest, 900);
    assert.equal(dis.usual, 20);
    assert.deepEqual(dis.bySource, [{ source: 'AD', count: 4 }]);
    assert.equal(o.series.find((s) => s.kind === 'all')!.spike, false);
    assert.equal(o.spikes, 1);
  });

  it('finds the same change sent again and again', async () => {
    const act = (d: number, value: string) => ({ recipient: { id: 'p1', name: 'Pat' }, created: ago(d), accountRequests: [{ op: 'Modify', source: { name: 'AD' }, attributeRequests: [{ name: 'title', op: 'Set', value }], result: { status: 'COMMITTED' } }] });
    const t = fake({ '/search/v1': search({ accountactivities: () => [act(1, 'CFO'), act(2, 'CFO'), act(3, 'CFO'), act(4, 'CFO'), act(5, 'CFO'), act(1, 'CEO')] }) });
    const o = await provisioningLoops(t, { now: NOW, days: 7, min: 5 });
    assert.equal(o.rows.length, 1);
    assert.equal(o.rows[0]!.times, 5);
    assert.equal(o.rows[0]!.change, 'Set title=CFO');
  });

  it('finds account states ISC did not cause', async () => {
    const t = fake({
      '/sources/v1': () => [{ id: 's1', name: 'AD' }],
      '/accounts/v1': () => [
        { name: 'ann', identityId: 'a', disabled: true },
        { name: 'ben', identityId: 'b', disabled: true },
        { name: 'cat', identityId: 'c', disabled: false },
        { name: 'dan', identityId: 'd', disabled: false },
      ],
      '/search/v1': search({
        identities: () => [
          { id: 'a', displayName: 'Ann', attributes: { cloudLifecycleState: 'active' } },
          { id: 'b', displayName: 'Ben', attributes: { cloudLifecycleState: 'active' } },
          { id: 'c', displayName: 'Cat', inactive: true, attributes: { cloudLifecycleState: 'terminated' } },
          { id: 'd', displayName: 'Dan', inactive: true, attributes: { cloudLifecycleState: 'terminated' } },
        ],
        accountactivities: () => [
          { recipient: { id: 'b' }, created: ago(3), accountRequests: [{ op: 'Disable', source: { name: 'AD' } }] },
          { recipient: { id: 'c' }, created: ago(5), accountRequests: [{ op: 'Disable', source: { name: 'AD' } }] },
        ],
      }),
    });
    const o = await changesOutsideIsc(t, { now: NOW, sourceIds: ['s1'] });
    assert.ok(t.calls.filter((c) => c.path === '/search/v1' && JSON.stringify(c.body).includes('accountactivities')).every((c) => !JSON.stringify(c.body).includes('created:')), 'all history by default: no date limit');
    assert.equal(o.rows.find((r) => r.person === 'Ann')!.lastIsc, 'Nothing on record');
    const by = Object.fromEntries(o.rows.map((r) => [r.person, r.finding]));
    assert.match(by['Ann']!, /^Disabled, but ISC has sent no disable on record/);
    assert.equal(by['Cat'], `Enabled again after ISC disabled it on ${ago(5).slice(0, 10)}`);
    assert.equal(by['Ben'], undefined, 'ISC disabled Ben itself');
    assert.equal(by['Dan'], undefined, 'Dan was never disabled by ISC: covered by the leaver checks');
    assert.equal(o.totals.disabledOutside, 1);
    assert.equal(o.totals.enabledOutside, 1);
  });

  it('compares synced attributes, with the experimental header', async () => {
    const t = fake({
      '/sources/v1': () => [{ id: 's1', name: 'AD' }],
      '/sources/v1/s1/attribute-sync-config': (r) => {
        assert.equal(r.experimental, true);
        return { attributes: [{ name: 'email', target: 'mail', enabled: true }, { name: 'title', target: 'title', enabled: true }, { name: 'phone', target: 'tel', enabled: false }] };
      },
      '/accounts/v1': () => [{ name: 'ann', identityId: 'a', attributes: { mail: 'ANN@x.com', title: 'Clerk', tel: '1' } }, { name: 'ben', identityId: 'b', attributes: { mail: 'old@x.com', title: 'Boss' } }],
      '/search/v1': search({ identities: () => [{ id: 'a', displayName: 'Ann', attributes: { email: 'ann@x.com', title: 'Clerk', phone: '2' } }, { id: 'b', displayName: 'Ben', attributes: { email: 'ben@x.com', title: 'Boss' } }], events: () => [] }),
    });
    const o = await attributeSyncDrift(t, { sourceId: 's1', now: NOW });
    assert.deepEqual(o.mappings.map((m) => m.identityAttribute), ['email', 'title']);
    assert.deepEqual(o.rows.map((r) => [r.person, r.identityAttribute, r.inIsc, r.onAccount]), [['Ben', 'email', 'ben@x.com', 'old@x.com']], 'case differences and disabled mappings are ignored');
  });

  it('lists unused and missing rules', async () => {
    const t = fake({
      '/sources/v1': () => [{ id: 's1', name: 'AD', connectorAttributes: { beforeProvisioningRule: 'BP Rule', nativeRules: ['Gone Rule'] } }],
      '/sources/v1/s1/provisioning-policies': () => [],
      '/transforms/v1': () => [],
      '/identity-profiles/v1': () => [],
      '/identity-attributes/v1': () => [],
      '/connector-rules/v1': () => [{ name: 'BP Rule' }, { name: 'Unused Rule' }],
    });
    const o = await ruleUsage(t);
    const by = Object.fromEntries(o.rows.map((r) => [r.rule, r.finding ?? 'ok']));
    assert.equal(by['BP Rule'], 'ok');
    assert.match(by['Unused Rule']!, /Not used/);
    assert.equal(by['Gone Rule'], 'ok', 'without the cloud rule list an unknown rule may be a cloud rule');
    assert.ok(!t.calls.some((c) => c.method === 'POST' && c.path !== '/search/v1'), 'no export unless asked');
  });

  it('approvals waiting on a group whose members left', async () => {
    const t = fake({
      '/access-request-status/v1': (r) => {
        assert.equal(r.query?.['request-state'], 'EXECUTING');
        return [{ name: 'VPN', created: ago(9), requestedFor: { name: 'Eve' }, approvalDetails: [{ status: 'PENDING', currentOwner: { type: 'GOVERNANCE_GROUP', id: 'g1', name: 'Ops' } }] }];
      },
      '/workgroups/v1/g1/members': () => [{ id: 'm1', name: 'mia' }, { id: 'm2', name: 'max' }],
      '/search/v1': search({ identities: () => [{ id: 'm1', displayName: 'Mia', inactive: true, attributes: {} }, { id: 'm2', displayName: 'Max', attributes: { cloudLifecycleState: 'terminated' } }] }),
    });
    const o = await groupApprovals(t, { now: NOW });
    assert.equal(o.rows[0]!.activeMembers, 0);
    assert.deepEqual(o.rows[0]!.leftMembers, ['Mia', 'Max']);
    assert.equal(o.rows[0]!.waitingDays, 9);
    assert.equal(o.totals.noActiveMember, 1);
  });

  it('people whose manager left; leaver removal time', async () => {
    const t = fake({
      '/search/v1': search({
        identities: () => [
          { id: 'a', displayName: 'Ann', name: 'ann', attributes: { cloudLifecycleState: 'active' }, manager: { id: 'm', name: 'Moe' } },
          { id: 'm', displayName: 'Moe', name: 'moe', inactive: true, modified: ago(2), attributes: { cloudLifecycleState: 'terminated' }, accounts: [{ source: { name: 'AD' }, disabled: true }, { source: { name: 'SF' }, disabled: false }] },
        ],
        events: (q) =>
          q.includes('operation')
            ? [
                { created: ago(3), name: 'Delete Role Passed', target: { name: 'Finance' }, actor: { name: 'admin' } },
                { created: ago(3), name: 'Remove Role Assignment Passed', target: { name: 'x' } },
                { created: ago(3), name: 'Remove Role Passed', technicalName: 'ROLE_REMOVE_PASSED', target: { name: 'Aisla Astred' }, actor: { name: 'SYSTEM' } },
                { created: ago(3), name: 'Remove Entitlement Passed', target: { name: 'Anny Fit' }, actor: { name: 'SYSTEM' } },
                { created: ago(4), name: 'Delete Access Profile Failed', status: 'FAILED', target: { name: 'y' } },
              ]
            : [{ name: 'Lifecycle State Changed', created: ago(2) }],
        accountactivities: () => [{ created: ago(2), modified: new Date(Date.parse(ago(2)) + 5 * 3_600_000).toISOString(), accountRequests: [{ op: 'Disable', source: { name: 'AD' }, result: { status: 'COMMITTED' } }] }],
      }),
    });
    const ml = await managerLeft(t);
    assert.deepEqual(ml.rows.map((r) => [r.person, r.manager, r.managerState]), [['Ann', 'Moe', 'terminated']]);
    const lv = await leaverRemovalTimes(t, { now: NOW, limitHours: 24 });
    assert.equal(lv.rows.length, 1);
    assert.equal(lv.rows[0]!.startedBy, 'lifecycle state change');
    assert.equal(lv.rows[0]!.slowestHours, 5);
    assert.deepEqual(lv.rows[0]!.stillEnabled, ['SF']);
    assert.equal(lv.rows[0]!.late, true, 'an account still enabled makes it late');
  });

  it('remembers attribute values on this computer and lists changes between looks', async () => {
    const home = mkdtempSync(join(tmpdir(), 'ah-'));
    let title = 'Clerk';
    const t = fake({ '/search/v1': search({ identities: () => [{ id: 'a', displayName: 'Ann', attributes: { title, department: 'Ops' }, manager: { displayName: 'Moe' } }] }) });
    const first = await attributeChanges(t, home, 'acme', { attributes: ['title', 'manager'], now: NOW });
    assert.equal(first.firstLook, true);
    assert.equal(first.changes.length, 0);
    title = 'Boss';
    const second = await attributeChanges(t, home, 'acme', { attributes: ['title', 'manager'], now: new Date(NOW.getTime() + 86_400_000) });
    assert.equal(second.firstLook, false);
    assert.deepEqual(second.changes.map((c) => [c.person, c.attribute, c.from, c.to]), [['Ann', 'title', 'Clerk', 'Boss']]);
    const third = await attributeChanges(t, home, 'acme', { attributes: ['title', 'manager'] });
    assert.equal(third.newChanges, 0);
    assert.equal(third.changes.length, 1, 'history is kept');
  });
});
