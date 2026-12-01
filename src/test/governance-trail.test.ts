import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { accountExpiry, approverChain, parseExpiry, personTimeline, requestTrail, revokesNotDone, trailOf, trailRows } from '../core/governance-trail.js';
import type { PersonDetail } from '../core/lookup.js';
import { assertReadOnly, type Request, type Transport } from '../core/transport.js';

const NOW = new Date('2026-11-20T12:00:00Z');
const ago = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

/** A fake tenant: routes by path, refuses anything the read-only allow-list refuses. */
function fake(routes: Record<string, (req: Request) => unknown>): Transport & { calls: Request[] } {
  const calls: Request[] = [];
  return {
    calls,
    async request(req) {
      assertReadOnly(req);
      calls.push(req);
      const key = Object.keys(routes).find((k) => new RegExp(`^${k}$`).test(req.path));
      if (!key) throw Object.assign(new Error(`no route ${req.path}`), { status: 404 });
      const out = routes[key]!(req);
      if (out instanceof Error) throw out;
      const q = req.query ?? {};
      const data = Array.isArray(out) ? out.slice(Number(q['offset'] ?? 0), Number(q['offset'] ?? 0) + Number(q['limit'] ?? 250)) : out;
      return { data, headers: {} };
    },
  };
}

describe('request trail', () => {
  const requests = [
    { accessRequestId: 'r1', name: 'VPN Users', type: 'ENTITLEMENT', requestType: 'GRANT_ACCESS', state: 'REQUEST_COMPLETED', created: ago(2), requester: { name: 'Dana' }, requestedFor: { name: 'Eve' }, requesterComment: { comment: 'remote work' },
      approvalDetails: [{ status: 'APPROVED', scheme: 'MANAGER', originalOwner: { name: 'Bob' }, currentOwner: { name: 'Frank' }, modified: ago(1.5), comment: 'ok for 90 days' }, { status: 'APPROVED', scheme: 'SOURCE_OWNER', currentOwner: { name: 'Ida' }, modified: ago(1) }] },
    { accessRequestId: 'r2', name: 'SF Admin', state: 'NOT_ALL_ITEMS_PROVISIONED', created: ago(3), requestedFor: { name: 'Carl' }, errorMessages: [{ locale: 'en-US', message: 'Connector timeout' }], approvalDetails: [] },
    { accessRequestId: 'r3', name: 'VPN Users', state: 'REJECTED', created: ago(60), requestedFor: { name: 'Old' }, approvalDetails: [{ status: 'REJECTED' }] },
  ];

  it('falls back when the date filter is refused, and keeps each step with approver, decision and comment', async () => {
    const t = fake({ '/access-request-status/v1': (r) => (r.query?.['filters'] ? Object.assign(new Error('bad filter'), { status: 400 }) : requests) });
    const tr = await requestTrail(t, { now: NOW, days: 30 });
    assert.equal(tr.requests.length, 2);
    assert.ok(tr.notes.some((n) => /date filter/.test(n)));
    const r1 = tr.requests.find((r) => r.id === 'r1')!;
    assert.equal(r1.steps.length, 2);
    assert.equal(r1.steps[0]!.approver, 'Frank');
    assert.equal(r1.steps[0]!.originalApprover, 'Bob');
    assert.equal(r1.steps[0]!.comment, 'ok for 90 days');
    assert.equal(r1.requesterComment, 'remote work');
    const r2 = tr.requests.find((r) => r.id === 'r2')!;
    assert.equal(r2.outcome, 'failed');
    assert.deepEqual(r2.errors, ['Connector timeout']);
    assert.equal(tr.totals.withoutApproval, 1);
    assert.equal(tr.totals.decisionsWithComment, 1);
    assert.equal(trailRows(tr).length, 3, 'one row per step, one for the request without steps');
    const frank = tr.approvers.find((x) => x.approver === 'Frank')!;
    assert.deepEqual([frank.decided, frank.medianHours], [1, 12], 'half a day from submission to the first decision');
    assert.equal(tr.approvers.find((x) => x.approver === 'Ida')!.medianHours, 12, 'timed from the step before');
  });

  it('filters by item and identity', async () => {
    const t = fake({ '/access-request-status/v1': () => requests });
    assert.equal((await requestTrail(t, { now: NOW, days: 30, item: 'vpn' })).requests.length, 1);
    assert.equal((await requestTrail(t, { now: NOW, days: 30, person: 'carl' })).requests.length, 1);
  });

  it('reads reviewedBy when ISC returns it', () => {
    assert.equal(trailOf({ approvalDetails: [{ status: 'APPROVED', reviewedBy: { name: 'Zed' }, currentOwner: { name: 'Group' } }] }).steps[0]!.approver, 'Zed');
  });
});

describe('approver chain', () => {
  it('describes steps and flags what cannot reach anyone', async () => {
    const t = fake({
      '/workgroups/v1': () => [{ id: 'g1', name: 'IAM Team', memberCount: 3 }, { id: 'g2', name: 'Empty Group', memberCount: 0 }],
      '/sources/v1': () => [{ id: 's1', name: 'AD', owner: { name: 'Sam' } }, { id: 's2', name: 'HR' }],
      '/access-profiles/v1': () => [
        { id: 'ap1', name: 'VPN', requestable: true, owner: { name: 'Olga' }, source: { id: 's1', name: 'AD' }, accessRequestConfig: { approvalSchemes: [{ approverType: 'MANAGER' }, { approverType: 'GOVERNANCE_GROUP', approverId: 'g1' }] }, revocationRequestConfig: { approvalSchemes: [{ approverType: 'OWNER' }] } },
        { id: 'ap2', name: 'Payroll', requestable: true, source: { id: 's2', name: 'HR' }, accessRequestConfig: { approvalSchemes: [] } },
        { id: 'ap3', name: 'Bad group', requestable: true, owner: { name: 'Olga' }, source: { id: 's2', name: 'HR' }, accessRequestConfig: { approvalSchemes: [{ approverType: 'GOVERNANCE_GROUP', approverId: 'g2' }, { approverType: 'GOVERNANCE_GROUP', approverId: 'gone' }, { approverType: 'SOURCE_OWNER' }] } },
      ],
      '/roles/v1': () => [{ id: 'r1', name: 'Finance', requestable: false, accessRequestConfig: { approvalSchemes: [{ approverType: 'OWNER' }] } }],
      '/entitlements/v1': () => [{ id: 'e1', name: 'Domain Admins', source: { id: 's1', name: 'AD' }, owner: { name: 'Sam' } }],
      '/entitlements/v1/e1/entitlement-request-config': () => ({ accessRequestConfig: { approvalSchemes: [{ approverType: 'ENTITLEMENT_OWNER' }], requestCommentRequired: true } }),
    });
    const c = await approverChain(t);
    const by = (n: string) => c.rows.find((r) => r.name === n)!;
    assert.deepEqual(by('VPN').request, ['1. Manager of the identity', '2. Governance group: IAM Team']);
    assert.deepEqual(by('VPN').revoke, ['1. Owner: Olga']);
    assert.equal(by('VPN').flags.length, 0);
    assert.ok(by('Payroll').flags.some((f) => /granted automatically/.test(f)));
    assert.ok(by('Payroll').flags.some((f) => /no owner/.test(f)));
    const bad = by('Bad group').flags.join(' | ');
    assert.match(bad, /no members/);
    assert.match(bad, /no longer exists/);
    assert.match(bad, /source has no owner/);
    assert.equal(by('Domain Admins').commentsRequired, true);
    assert.deepEqual(by('Domain Admins').request, ['1. Entitlement owner: Sam']);
    assert.equal(c.totals.noApproval, 1);
    assert.ok(t.calls.every((x) => x.method === 'GET'));
  });
});

describe('account expiry', () => {
  it('reads every form an expiry value comes in', () => {
    const ft = (d: Date) => String((d.getTime() + 11_644_473_600_000) * 10_000);
    const day = (v: unknown, df = false) => {
      const d = parseExpiry(v, df);
      return d instanceof Date ? d.toISOString().slice(0, 10) : d;
    };
    for (const never of ['0', '-1', '9223372036854775807', 'never', 'Never', 'NEVER', 'Never Expires', 'none', 'N/A', 'null', '', null, undefined, false, 'No expiry', 'does not expire', '9999-12-31', '12/31/9999', ft(new Date('1601-01-01T00:00:00Z')), '30828-09-14T02:48:05Z', '1970-01-01T00:00:00Z', ['never']]) assert.equal(day(never), null, `never: ${String(never)}`);
    const want = '2026-12-24';
    const D = new Date('2026-12-24T00:00:00Z');
    for (const v of [
      ft(D), String(D.getTime()), String(D.getTime() / 1000), `${D.getTime()}.0`, D.getTime(),
      '20261224', '20261224000000Z', '20261224000000.0Z', '20261224000000', '20261224000000+0000',
      '2026-12-24', '2026-12-24T00:00:00Z', '2026-12-24T00:00:00.000+00:00', '2026-12-24T10:15:00', '2026-12-24 10:15:00', '2026/12/24',
      '12/24/2026', '12/24/2026 12:00:00 AM', '12/24/2026 11:59 PM', '12-24-2026', '24/12/2026', '24.12.2026', '24-12-2026 08:00',
      '24-Dec-2026', '24 Dec 2026', 'Dec 24, 2026', 'December 24, 2026', 'Thu Dec 24 00:00:00 UTC 2026', 'Thu, 24 Dec 2026 00:00:00 GMT', 'Thursday, December 24, 2026 12:00:00 AM', '"2026-12-24"',
    ]) assert.equal(day(v), want, `date: ${String(v)}`);
    assert.equal(day('05/06/2026'), '2026-05-06', 'month first unless the source shows otherwise');
    assert.equal(day('05/06/2026', true), '2026-06-05', 'day first when the source writes 31/12/2026 somewhere');
    for (const bad of ['next tuesday', 'soonish', '123', '13/13/2026', 'abc']) assert.equal(day(bad), 'unreadable', `unreadable: ${bad}`);
  });

  it('tells never, missing and day-first sources apart', async () => {
    const t = fake({
      '/sources/v1': () => [{ id: 's1', name: 'AD' }, { id: 's2', name: 'HR' }],
      '/accounts/v1': (r) =>
        String(r.query?.['filters']).includes('s2')
          ? [{ name: 'x', attributes: { contractEndDate: '2026-12-01' } }]
          : [{ name: 'a', attributes: { accountExpires: 'never' } }, { name: 'b', attributes: { accountExpires: 'Never' } }, { name: 'c', attributes: { accountExpires: '25/11/2026' } }, { name: 'd', attributes: { accountExpires: '05/12/2026' } }],
    });
    const o = await accountExpiry(t, { now: NOW, days: 30, sourceIds: ['s1'] });
    assert.equal(o.totals.never, 2);
    assert.deepEqual(o.rows.map((r) => [r.account, r.expires]), [['c', '2026-11-25'], ['d', '2026-12-05']], '05/12 is 5 December because the source writes the day first');
    assert.ok(o.notes.some((n) => /never expiring/.test(n)));
    const none = await accountExpiry(t, { now: NOW, days: 30, sourceIds: ['s2'] });
    assert.equal(none.totals.missing, 1);
    assert.ok(none.notes.some((n) => /contractEndDate/.test(n)), 'suggests the attribute that looks like an end date');
  });

  it('lists accounts expiring soon and expired accounts still enabled', async () => {
    const ft = (days: number) => String((NOW.getTime() + days * 86_400_000 + 11_644_473_600_000) * 10_000);
    const t = fake({
      '/sources/v1': () => [{ id: 's1', name: 'AD' }],
      '/accounts/v1': (r) => {
        assert.equal(r.query?.['filters'], 'sourceId eq "s1"');
        return [
          { name: 'soon', identity: { name: 'Pat' }, attributes: { accountExpires: ft(5) } },
          { name: 'later', attributes: { accountExpires: ft(200) } },
          { name: 'never', attributes: { accountExpires: '0' } },
          { name: 'gone-enabled', attributes: { AccountExpires: ft(-3) } },
          { name: 'gone-disabled', disabled: true, attributes: { accountExpires: ft(-3) } },
          { name: 'odd', attributes: { accountExpires: 'soonish' } },
        ];
      },
    });
    const o = await accountExpiry(t, { now: NOW, days: 30, sourceIds: ['s1'] });
    assert.deepEqual(o.rows.map((r) => r.account), ['gone-enabled', 'soon']);
    assert.equal(o.rows[1]!.person, 'Pat');
    assert.equal(o.totals.expiring, 1);
    assert.equal(o.totals.expiredEnabled, 1);
    assert.equal(o.totals.unreadable, 1);
    assert.equal(o.totals.never, 1);
  });
});

describe('revokes not done', () => {
  it('finds revoked items still held after sign-off and ones waiting for sign-off', async () => {
    const item = (id: string, person: string, access: string, decision = 'REVOKE') => ({ decision, identitySummary: { identityId: person, name: person }, accessSummary: { access: { id: access, name: access, type: 'ENTITLEMENT' } } });
    const t = fake({
      '/campaigns/v1': () => [{ id: 'c1', name: 'Q4', status: 'COMPLETED', created: ago(40) }, { id: 'c0', name: 'Old', status: 'COMPLETED', created: ago(400) }],
      '/certifications/v1': () => [{ id: 'k1', name: 'Bob - Q4', reviewer: { name: 'Bob' }, signed: ago(20) }, { id: 'k2', name: 'Ann - Q4', reviewer: { name: 'Ann' } }],
      '/certifications/v1/k1/access-review-items': () => [item('k1a', 'p1', 'vpn'), item('k1b', 'p2', 'sf'), item('k1c', 'p1', 'mail', 'APPROVE')],
      '/certifications/v1/k2/access-review-items': () => [item('k2a', 'p3', 'vpn')],
      '/search/v1': () => [
        { id: 'p1', access: [{ id: 'vpn', type: 'ENTITLEMENT' }, { id: 'role1', type: 'ROLE' }] },
        { id: 'p2', access: [] },
        { id: 'p3', access: [{ id: 'vpn', type: 'ENTITLEMENT' }] },
      ],
    });
    const o = await revokesNotDone(t, { now: NOW, days: 90 });
    assert.equal(o.campaigns, 1, 'the old campaign is out of the period');
    assert.equal(o.totals.revokes, 3);
    assert.equal(o.totals.removed, 1);
    assert.equal(o.totals.stillHeld, 1);
    assert.equal(o.totals.notSignedOff, 1);
    assert.equal(o.rows[0]!.person, 'p1');
    assert.equal(o.rows[0]!.status, 'still held');
    assert.equal(o.rows[0]!.alsoFromRole, true);
    assert.equal(o.rows[0]!.daysSinceSignOff, 20);
    assert.equal(o.rows[1]!.status, 'not signed off');
  });
});

describe('identity timeline', () => {
  it('merges everything newest first and marks failures', () => {
    const d = {
      created: '2026-01-01T00:00:00Z',
      authoritativeSource: 'Workday',
      events: [{ created: '2026-11-10T00:00:00Z', name: 'Lifecycle State Changed', actor: 'system' }, { created: '2026-11-11T00:00:00Z', name: 'Password Change Passed' }],
      activities: [{ created: '2026-11-12T00:00:00Z', action: 'Create Account', sources: 'AD', status: 'COMPLETE', errors: ['boom'] }],
      requests: [{ created: '2026-11-09T00:00:00Z', name: 'VPN', type: 'ENTITLEMENT', state: 'REQUEST_COMPLETED' }],
    } as unknown as PersonDetail;
    const tl = personTimeline(d);
    assert.deepEqual(tl.map((x) => x.kind), ['Account change', 'Audit event', 'Lifecycle', 'Access request', 'Identity']);
    assert.equal(tl[0]!.failed, true);
    assert.equal(tl[4]!.detail, 'from Workday');
  });
});
