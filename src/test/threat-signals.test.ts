import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { accessSpikes, adminActivity, selfApprovals, signInSignals } from '../core/threat-signals.js';
import { assertReadOnly, type Request, type Transport } from '../core/transport.js';

const NOW = new Date('2026-11-20T12:00:00Z');
const at = (day: number, hhmm: string) => `2026-11-${String(day).padStart(2, '0')}T${hhmm}:00Z`;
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
const people = [
  { id: 'a', name: 'ann', displayName: 'Ann', attributes: { cloudLifecycleState: 'active' } },
  { id: 'c', name: 'carl', displayName: 'Carl', inactive: true, attributes: { cloudLifecycleState: 'terminated' } },
  { id: 'd', name: 'dan', displayName: 'Dan', attributes: { cloudLifecycleState: 'active' } },
];

describe('threat signals', () => {
  it('sign-ins: many failures, success after failures, leavers, one address trying many identities', async () => {
    const ev = (who: string, when: string, ok: boolean, ip = '10.0.0.1') => ({ created: when, status: ok ? 'PASSED' : 'FAILED', actor: { name: who }, attributes: { hostName: ip } });
    const events = [
      ...Array.from({ length: 12 }, (_, i) => ev('ann', at(19, `08:${String(10 + i)}`), false, '9.9.9.9')),
      ev('ann', at(19, '09:00'), true, '9.9.9.9'),
      ev('carl', at(18, '10:00'), true),
      ev('dan', at(18, '10:00'), true),
      ev('dan', at(18, '11:00'), false),
      ...['p1', 'p2', 'p3', 'p4', 'p5'].map((p) => ev(p, at(17, '03:00'), false, '6.6.6.6')),
    ];
    const t = fake({ '/search/v1': search({ events: (q) => (assert.match(q, /^type:AUTH/), events.slice().reverse()), identities: () => people }) });
    const o = await signInSignals(t, { now: NOW, days: 7, minFailed: 10 });
    const by = Object.fromEntries(o.rows.map((r) => [r.username, r.signals]));
    assert.deepEqual(by['ann'], ['12 failed sign-ins on 2026-11-19', 'Signed in after 5 or more failures the same day']);
    assert.deepEqual(by['carl'], ['Signed in although the identity has left (terminated)']);
    assert.equal(by['dan'], undefined, 'one failure is nothing');
    assert.deepEqual(o.byAddress, [{ address: '6.6.6.6', people: 5, failed: 5 }]);
    assert.deepEqual(o.totals, { events: 21, failed: 18, people: 8, flagged: 2, leaversSignedIn: 1 });
  });

  it('self-approvals: own access, and requested-for-someone-and-approved', async () => {
    const req = (id: string, forId: string, byId: string, approverId: string, status = 'APPROVED', type = 'IDENTITY') => ({ accessRequestId: id, name: `Item ${id}`, state: 'REQUEST_COMPLETED', created: at(10, '09:00'), requestedFor: { id: forId, name: forId }, requester: { id: byId, name: byId }, approvalDetails: [{ status, currentOwner: { type, id: approverId, name: approverId }, modified: at(10, '10:00') }] });
    const t = fake({ '/access-request-status/v1': () => [req('1', 'dan', 'dan', 'dan'), req('2', 'eve', 'ann', 'ann'), req('3', 'eve', 'ann', 'bob'), req('4', 'dan', 'dan', 'dan', 'PENDING'), req('5', 'dan', 'dan', 'dan', 'APPROVED', 'GOVERNANCE_GROUP'), { ...req('6', 'dan', 'dan', 'dan'), created: '2025-01-01T00:00:00Z' }] });
    const o = await selfApprovals(t, { now: NOW, days: 90 });
    assert.deepEqual(o.rows.map((r) => [r.access, r.kind]).sort(), [['Item 1', 'Approved their own access'], ['Item 2', 'Requested it for someone else and approved it']]);
    assert.deepEqual(o.totals, { requests: 5, approvedSteps: 4, selfApproved: 1, requesterApproved: 1 });
  });

  it('admin activity: who changed what, leavers and non-people flagged, system left out', async () => {
    const ev = (who: string, type: string, name: string) => ({ created: at(18, '10:00'), type, name, actor: { name: who }, target: { name: 'AD' } });
    const t = fake({
      '/search/v1': search({
        events: (q) => (assert.match(q, /type:\(SYSTEM_CONFIG OR SOURCE_MANAGEMENT OR USER_MANAGEMENT OR ACCESS_ITEM\)/), [ev('ann', 'SOURCE_MANAGEMENT', 'Update Source Passed'), ev('ann', 'ACCESS_ITEM', 'Update Role Passed'), ev('carl', 'SYSTEM_CONFIG', 'Create API Client Passed'), ev('svc-client', 'USER_MANAGEMENT', 'Add User Level Passed'), ev('SYSTEM', 'SOURCE_MANAGEMENT', 'x')]),
        identities: () => people,
      }),
    });
    const o = await adminActivity(t, { now: NOW });
    const by = Object.fromEntries(o.actors.map((a) => [a.actor, a]));
    assert.equal(by['Ann']!.changes, 2);
    assert.equal(by['Ann']!.signals.length, 0);
    assert.match(by['Carl']!.signals[0]!, /has left \(terminated\)/);
    assert.match(by['svc-client']!.signals[0]!, /Not an identity in ISC/);
    assert.deepEqual(o.totals, { events: 4, actors: 3, byLeavers: 1, unknownActors: 1 });
    assert.ok(o.events.some((e) => e.event === 'Create API Client Passed'), 'event names are shown as ISC wrote them');
  });

  it('access spikes: many items added to one identity in a day', async () => {
    const act = (id: string, day: number, adds: number, by = 'SYSTEM') => ({ created: at(day, '10:00'), recipient: { id, name: id }, requester: { name: by }, accountRequests: [{ op: 'Modify', source: { name: 'AD' }, attributeRequests: [...Array.from({ length: adds }, (_, i) => ({ op: 'Add', name: 'memberOf', value: `cn=g${i}` })), { op: 'Remove', name: 'memberOf', value: 'x' }] }] });
    const t = fake({ '/search/v1': search({ accountactivities: () => [act('a', 19, 10, 'ann'), act('a', 19, 8, 'ann'), act('d', 19, 3), act('d', 18, 3)], identities: () => people }) });
    const o = await accessSpikes(t, { now: NOW, min: 15 });
    assert.deepEqual(o.rows.map((r) => [r.person, r.day, r.added, r.requestedBy]), [['Ann', '2026-11-19', 18, 'ann']]);
    assert.deepEqual(o.totals, { activities: 4, people: 2, flagged: 1 });
  });
});
