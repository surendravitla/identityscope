import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { runChecks } from '../core/checks.js';
import { HttpTransport } from '../core/http-transport.js';
import { accessEnding, catalogQuality, identityGrowth, iscAdmins, peopleEnding, reviewerReminders, stuckOnLeavers } from '../core/warnings.js';
import { newAdmins, readCounts, recordCount } from '../node/keep.js';
import { startUiServer } from '../node/ui-server.js';
import { NOW, SEARCH_INDEXES, startMockIsc, type MockIsc } from './mock-isc.js';

let mock: MockIsc;
let t: HttpTransport;
before(async () => {
  mock = await startMockIsc();
  t = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
});
after(() => mock.close());

describe('warnings', () => {
  it('access that ISC will remove soon, with the manager', async () => {
    const a = await accessEnding(t, { now: NOW, days: 30 });
    assert.deepEqual(a.rows.map((r) => [r.person, r.access, r.daysLeft, r.manager, r.personStatus]), [['Dana Fox', 'VPN Users', 5, 'Bob Stone', 'left']]);
    assert.deepEqual(a.byManager, [{ manager: 'Bob Stone', count: 1, soonest: 5 }]);
    const wide = await accessEnding(t, { now: NOW, days: 60 });
    assert.deepEqual(wide.rows.map((r) => r.person), ['Dana Fox', 'Eve Ward'], 'past end dates are left out');
    assert.equal(wide.byManager.find((m) => m.manager === '(no manager)')?.count, 1);
  });

  it('reviews and approvals waiting on identities who left', async () => {
    const s = await stuckOnLeavers(t, { now: NOW });
    assert.deepEqual(s.totals, { reviews: 1, approvals: 1 });
    assert.deepEqual(s.rows.map((r) => [r.kind, r.waitingOn, r.status, r.detail]), [
      ['Access request approval', 'Bob Stone', 'no longer in ISC', 'waiting 10 days'],
      ['Certification review', 'Bob Stone', 'no longer in ISC', 'due in 10 days'],
    ]);
    assert.match(s.rows[1]!.item, /Q4 SOX Review: Bob Stone - Q4 \(9 decisions left\)/);
  });

  it('reviewer reminders by deadline, without emails of identities who left', async () => {
    assert.equal((await reviewerReminders(t, { now: NOW, days: 7 })).rows.length, 0);
    const r = await reviewerReminders(t, { now: NOW, days: 14 });
    assert.deepEqual(r.reviewers.map((x) => [x.reviewer, x.certifications, x.decisionsLeft, x.soonest, x.status]), [['Bob Stone', 1, 9, 10, 'no longer in ISC']]);
    assert.deepEqual(r.emails, []);
  });

  it('ISC admins from the IdentityNow source, including leavers', async () => {
    const a = await iscAdmins(t);
    assert.deepEqual(a.rows.map((r) => [r.person, r.levels, r.status, r.orgAdmin]), [['Carl Diaz', ['ORG_ADMIN'], 'left', true]]);
    assert.deepEqual(a.totals, { people: 1, orgAdmins: 1, left: 1 });
    assert.deepEqual(a.byLevel, [{ level: 'ORG_ADMIN', people: 1 }]);
    const q = mock.log.filter((l) => l.path === '/search/v1').length;
    assert.ok(q > 0);
  });

  it('catalog gaps per source with a score', async () => {
    const c = await catalogQuality(t);
    assert.equal(c.totals.items, 606);
    assert.equal(c.totals.complete, 0);
    assert.equal(c.totals.score, 0);
    assert.equal(c.totals.noOwner, 3, 'SF Admin, SF User and the VPN access profile');
    assert.equal(c.totals.ownerLeft, 600, 'Frank is no longer in ISC');
    assert.deepEqual(c.rows.find((r) => r.name === 'VPN')?.issues, ['No description', 'No owner']);
    assert.ok(c.bySource.some((s) => s.source === 'Active Directory' && s.items === 602), '600 groups, VPN Users and the VPN access profile');
    assert.deepEqual(c.unused, [{ type: 'Role', name: 'Operations', requestable: false, enabled: true }], 'roles and access profiles nobody holds');
    assert.equal(c.totals.unusedChecked, 4);
  });

  it('identities past and near their end date', async () => {
    const p = await peopleEnding(t, { now: NOW, days: 30 });
    assert.deepEqual(p.pastEnd.map((x) => [x.person, x.daysLeft]), [['Alice Ng', -5]]);
    assert.deepEqual(p.endingSoon.map((x) => [x.person, x.daysLeft]), [['Eve Ward', 10]]);
    assert.equal(p.withDate, 2);
    const none = await peopleEnding(t, { now: NOW, endDateAttribute: 'contractEnd' });
    assert.match(none.notes[0]!, /No active identity has a date in the attribute "contractEnd"/);
    const bad = await peopleEnding(t, { now: NOW, endDateAttribute: 'x) OR (y' });
    assert.equal(bad.attribute, 'endDate', 'an unsafe attribute name is not used');
  });

  it('identity count, pace and when the licensed number is reached', async () => {
    const total = SEARCH_INDEXES['identities']!.length;
    const g = await identityGrowth(t, { now: NOW, licensed: total + 300, history: [{ date: '2026-09-01', total: 100, active: 90 }, { date: '2026-11-01', total: 160, active: 150 }] });
    assert.equal(g.total, total);
    assert.equal(g.monthly.length, 12);
    assert.equal(g.monthly[11]!.month, '2026-11');
    assert.equal(g.forecastFrom, 'kept counts');
    assert.equal(g.netPerMonth, 30);
    assert.equal(g.monthsToLicensed, 10);
    const first = await identityGrowth(t, { now: NOW });
    assert.equal(first.forecastFrom, 'new identities');
    assert.equal(first.monthsToLicensed, null);
  });

  it('keeps counts and remembers admins per tenant', () => {
    const home = mkdtempSync(join(tmpdir(), 'keep-'));
    recordCount(home, 'a', { date: '2026-11-01', total: 1, active: 1 });
    recordCount(home, 'a', { date: '2026-11-01', total: 2, active: 2 });
    recordCount(home, 'b', { date: '2026-11-02', total: 9, active: 9 });
    assert.deepEqual(readCounts(home, 'a'), [{ date: '2026-11-01', total: 2, active: 2 }], 'one count per day');
    assert.equal(newAdmins(home, 'a', ['x', 'y'], 't1').fresh.size, 0, 'nothing is new on the first look');
    const second = newAdmins(home, 'a', ['x', 'y', 'z'], 't2');
    assert.deepEqual([...second.fresh], ['z']);
    assert.equal(second.since, 't1');
  });

  it('adds instant check tiles; the end-date tile only runs when turned on', async () => {
    const loadReport = () => {
      throw new Error('not used');
    };
    const res = await runChecks({ transport: t, now: NOW, loadReport, only: ['access-ending', 'stuck-on-leavers', 'admins-left', 'past-end-date'] });
    assert.deepEqual(res.map((r) => [r.id, r.value, r.status]), [['access-ending', 1, 'warn'], ['stuck-on-leavers', 2, 'warn'], ['admins-left', 1, 'bad']]);
    const on = await runChecks({ transport: t, now: NOW, loadReport, only: ['past-end-date'], settings: { 'past-end-date': { enabled: true } } });
    assert.deepEqual([on[0]!.value, on[0]!.rows[0]![0]], [1, 'Alice Ng']);
    const wrong = await runChecks({ transport: t, now: NOW, loadReport, only: ['past-end-date'], settings: { 'past-end-date': { enabled: true } }, people: { endDateAttribute: 'nope' } });
    assert.equal(wrong[0]!.status, 'error');
    assert.match(wrong[0]!.error ?? '', /set the end-date attribute/);
  });

  it('serves every tab, validates settings and turns the end-date tile on', async () => {
    const home = mkdtempSync(join(tmpdir(), 'wn-h-'));
    const ui = await startUiServer({ reportsDir: mkdtempSync(join(tmpdir(), 'wn-r-')), home, version: '9.9.9', now: () => NOW, env: { ISC_BASE_URL: mock.url, ISC_CLIENT_ID: 'test-client', ISC_CLIENT_SECRET: 'test-secret' } });
    const base = ui.url.split('/#')[0]!;
    const call = async (path: string, method = 'GET', body?: unknown) => {
      const res = await fetch(base + path, { method, headers: { 'x-isc-reports-key': ui.token, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, data: (await res.json()) as Record<string, unknown> };
    };
    const done = async (job: string) => {
      for (let i = 0; i < 200; i++) {
        const s = (await call(`/api/jobs/${job}`)).data;
        if (s['state'] !== 'running') return s;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error('job did not finish');
    };
    try {
      assert.equal((await call('/api/connect', 'POST', { useSaved: true })).status, 200);
      assert.equal((await call('/api/warnings/settings', 'PUT', { people: { endDateAttribute: 'end date' } })).status, 400);
      assert.equal((await call('/api/warnings/settings', 'PUT', { licensed: -3 })).status, 400);
      assert.equal((await call('/api/warnings/settings', 'PUT', { people: { endDateAttribute: 'endDate', query: 'attributes.department:Sales' }, licensed: 5000, basis: 'active' })).status, 200);
      assert.deepEqual((await call('/api/warnings/settings')).data, { people: { endDateAttribute: 'endDate', query: 'attributes.department:Sales' }, licensed: 5000, basis: 'active' });
      const saved = JSON.parse(readFileSync(join(home, 'settings.json'), 'utf8')) as { checks: Record<string, { enabled?: boolean }> };
      assert.equal(saved.checks['past-end-date']?.enabled, true, 'saving the attribute turns the tile on');
      const meta = (await call('/api/checks')).data['checks'] as { id: string; optIn: boolean }[];
      assert.equal(meta.find((c) => c.id === 'past-end-date')?.optIn, true);

      const expect: Record<string, (x: Record<string, unknown>) => void> = {
        'access-ending': (x) => assert.equal((x['rows'] as unknown[]).length, 1),
        stuck: (x) => assert.deepEqual(x['totals'], { reviews: 1, approvals: 1 }),
        reminders: (x) => assert.equal((x['rows'] as unknown[]).length, 1),
        admins: (x) => assert.deepEqual([(x['rows'] as { isNew: boolean }[])[0]!.isNew, x['since']], [false, null]),
        catalog: (x) => assert.equal((x['totals'] as { items: number }).items, 606),
        people: (x) => assert.equal(x['attribute'], 'endDate'),
        growth: (x) => assert.deepEqual([(x['history'] as unknown[]).length, x['licensed'], x['basis']], [1, 5000, 'active']),
      };
      for (const [kind, check] of Object.entries(expect)) {
        const r = await call(`/api/warnings/${kind}/run`, 'POST', kind === 'reminders' ? { days: 14 } : {});
        assert.equal(r.status, 202, kind);
        const s = await done(String(r.data['job']));
        assert.equal(s['state'], 'done', `${kind}: ${JSON.stringify(s).slice(0, 200)}`);
        check(s['extra'] as Record<string, unknown>);
      }
      // 0.22.0 tabs, end to end against the mock tenant.
      const run = async (kind: string, body: unknown) => {
        const r = await call(`/api/warnings/${kind}/run`, 'POST', body);
        assert.equal(r.status, 202, kind);
        const s = await done(String(r.data['job']));
        assert.equal(s['state'], 'done', `${kind}: ${JSON.stringify(s).slice(0, 300)}`);
        return s['extra'] as Record<string, unknown>;
      };
      assert.equal((await call('/api/warnings/account-expiry/run', 'POST', {})).status, 400, 'a source is required');
      assert.equal((await call('/api/warnings/account-expiry/run', 'POST', { sourceIds: ['src-ad'], attribute: 'bad name!' })).status, 400);
      const exp = await run('account-expiry', { sourceIds: ['src-ad'], days: 30 });
      assert.deepEqual((exp['totals'] as { expiring: number; expiredEnabled: number }), { ...(exp['totals'] as object), expiring: 1, expiredEnabled: 1 });
      const chain = await run('approver-chain', {});
      const rows = chain['rows'] as { name: string; request: string[]; flags: string[] }[];
      assert.deepEqual(rows.find((x) => x.name === 'VPN')!.request, ['1. Manager of the identity', '2. Governance group: IAM Team']);
      assert.ok(rows.find((x) => x.name === 'Finance')!.flags.some((f) => /no longer exists/.test(f)));
      const trail = await run('request-trail', { days: 60 });
      assert.ok((trail['requests'] as unknown[]).length >= 3);
      const rev = await run('revokes', { days: 90 });
      assert.equal((rev['totals'] as { revokes: number }).revokes, 1, 'Carl’s VPN revoke in Q3');
      // 0.23.0: watch routes and NERM over HTTP with the same sign-in.
      const job = async (path: string, body: unknown) => {
        const r = await call(path, 'POST', body);
        assert.equal(r.status, 202, path);
        const s = await done(String(r.data['job']));
        assert.equal(s['state'], 'done', `${path}: ${JSON.stringify(s).slice(0, 300)}`);
        return s['extra'] as Record<string, unknown>;
      };
      for (const k of ['mass-change', 'loops', 'leaver-times', 'rules', 'group-approvals', 'manager-left']) await job(`/api/watch/${k}/run`, { days: 7 });
      await job('/api/watch/outside/run', { sourceIds: ['src-ad'] });
      for (const k of ['signins', 'self-approvals', 'admin-activity', 'access-spikes', 'lifecycle-settings', 'gov-groups', 'outside-model', 'composition', 'agg-safety', 'multi-accounts', 'password-failures', 'reassigned']) await job(`/api/watch/${k}/run`, {});
      const svc = await job('/api/watch/service-accounts/run', {});
      assert.deepEqual((svc['totals'] as { noOwner: number; ownerLeft: number }), { ...(svc['totals'] as object), noOwner: 1, ownerLeft: 1 });
      assert.equal((await call('/api/watch/outside/run', 'POST', {})).status, 400);
      assert.equal((await call('/api/watch/attr-history/run', 'POST', { attributes: ['bad name'] })).status, 400);
      assert.equal(((await job('/api/watch/attr-history/run', { attributes: ['department'] }))['firstLook']), true);
      assert.equal((await call('/api/nerm/overview/run', 'POST', {})).status, 400, 'no NERM address yet');
      assert.equal((await call('/api/nerm/settings', 'PUT', { address: 'http://evil.example.com' })).status, 400);
      assert.equal((await call('/api/nerm/settings', 'PUT', { address: `${mock.url}/nerm` })).status, 200);
      const ov = await job('/api/nerm/overview/run', { days: 30 });
      assert.deepEqual((ov['pastEnd'] as { name: string }[]).map((x) => x.name), ['Vera Vendor']);
      assert.match((ov['sponsorIssues'] as { name: string; sponsorProblem: string }[])[0]!.sponsorProblem, /left/);
      const nu = await job('/api/nerm/users/run', {});
      assert.deepEqual((nu['rows'] as { user: string }[]).map((x) => x.user), ['Carl Diaz']);
      for (const k of ['sync', 'sessions', 'risk']) await job(`/api/nerm/${k}/run`, {});
      assert.ok(mock.log.filter((l) => l.path.startsWith('/nerm/')).every((l) => l.method === 'GET' && l.status !== 401), 'NERM got the ISC token and only GETs');
      // 0.27.0: logs, more threat signals, joiner and leaver preview, stuck requests.
      const posts = () => mock.log.filter((l) => l.method !== 'GET' && l.path !== '/search/v1' && l.path !== '/oauth/token').length;
      const before = posts();
      for (const k of ['jml-preview', 'stuck-requests', 'source-log', 'risk']) await job(`/api/watch/${k}/run`, { days: 7 });
      const oa = await job('/api/watch/outside-accounts/run', { days: 90 });
      assert.deepEqual((oa['rows'] as { account: string; signals: string[] }[]).map((r) => [r.account, r.signals]), [['old.admin@sf', ['Nobody owns it', 'Already has access']]]);
      const first = await job('/api/watch/priv-gained/run', {});
      assert.equal(first['baseline'], true, 'the first look only remembers');
      assert.equal(existsSync(join(home, 'privileged-seen')), true);
      const second = await job('/api/watch/priv-gained/run', {});
      assert.equal(second['baseline'], false);
      assert.deepEqual(second['findings'], [], 'nothing changed between the two looks');
      const sens = await job('/api/watch/sensitive/run', { days: 7 });
      assert.equal(sens['baseline'], true, 'no earlier configuration snapshot yet');
      assert.equal(posts(), before, 'nothing but searches was posted to ISC');
      // ccg.log: from a path on this computer, and uploaded.
      const logDir = mkdtempSync(join(tmpdir(), 'wn-log-'));
      const ccg = (o: Record<string, unknown>) => JSON.stringify({ '@timestamp': '2026-11-19T02:10:00Z', Application: 'Active Directory [source]', Operation: 'Aggregate', ...o });
      writeFileSync(join(logDir, 'ccg.log'), [ccg({ level: 'ERROR', message: 'Unable to connect to dc01 password=hunter2', exception: 'javax.naming.CommunicationException: dc01:636' }), ccg({ level: 'ERROR', message: 'Unable to connect to dc02 password=hunter2' }), ccg({ level: 'INFO', message: 'ok' }), 'not json'].join('\n'));
      assert.equal((await call('/api/logs/ccg/run', 'POST', {})).status, 400);
      assert.equal((await call('/api/logs/ccg/run', 'POST', { path: join(logDir, 'missing.log') })).status, 400);
      const lg = await job('/api/logs/ccg/run', { path: logDir, level: 'WARN' });
      assert.deepEqual([(lg['totals'] as { lines: number }).lines, (lg['totals'] as { errors: number }).errors, (lg['totals'] as { unreadable: number }).unreadable], [4, 2, 1]);
      assert.doesNotMatch(JSON.stringify(lg), /hunter2/, 'a password in a log line is never shown');
      const up = await fetch(`${base}/api/logs/ccg/upload?name=ccg.log&level=ERROR&source=active`, { method: 'POST', headers: { 'x-isc-reports-key': ui.token, 'content-type': 'application/octet-stream' }, body: readFileSync(join(logDir, 'ccg.log')) });
      assert.equal(up.status, 202);
      const upDone = await done(String(((await up.json()) as { job: string }).job));
      assert.equal(((upDone['extra'] as { totals: { errors: number } }).totals).errors, 2);
      assert.equal((await fetch(`${base}/api/logs/ccg/upload`, { method: 'POST', body: 'x' })).status, 401, 'an upload needs the key like everything else');
      // 0.25.3: if the program died last time, the next start says where (crash trail).
      assert.deepEqual((await call('/api/last-crash')).data, { crash: null });
      const again = await done(String((await call('/api/warnings/admins/run', 'POST', {})).data['job']));
      assert.ok((again['extra'] as { since: string | null }).since, 'the second look knows when the first was');
      assert.equal((await call('/api/warnings/nope/run', 'POST', {})).status, 404);
    } finally {
      await ui.close();
    }
  });
});
