import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { runChecks } from '../core/checks.js';
import { HttpTransport } from '../core/http-transport.js';
import { linkedAdminAccounts, missedJoiners, missedLeavers, moverLeftovers, readPeople, type Person } from '../core/lifecycle-gaps.js';
import { buildEvidencePack } from '../node/evidence.js';
import { acceptedFor, addException, endException, readExceptions, stateOf, validateException } from '../node/exceptions.js';
import { startUiServer } from '../node/ui-server.js';
import { NOW, startMockIsc, type MockIsc } from './mock-isc.js';

let mock: MockIsc;
let t: HttpTransport;
let people: Person[];
before(async () => {
  mock = await startMockIsc();
  t = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
  people = await readPeople(t);
});
after(() => mock.close());
const loadReport = () => {
  throw new Error('not used');
};

describe('joiner, mover and leaver gaps', () => {
  it('works out birthright accounts and finds missed joiners', () => {
    const j = missedJoiners(people, { now: NOW });
    assert.deepEqual(j.birthright.find((b) => b.profile === 'Employees')?.sources, [{ source: 'Active Directory', share: 100 }]);
    assert.deepEqual(j.rows.map((r) => [r.person, r.missing]), [['User 0004', ['Active Directory']]]);
    assert.equal(missedJoiners(people, { now: new Date(Date.parse(String(people.find((p) => p.name === 'User 0004')!.created)) + 86_400_000), graceDays: 3 }).rows.length, 0, 'not within the grace period');
  });

  it('finds identities past their start date still in pre-hire', () => {
    const copy = people.map((p) => (p.name === 'User 0006' ? { ...p, lifecycle: 'prehire', attributes: { ...p.attributes, startDate: '2026-11-01' } } : p));
    const j = missedJoiners(copy, { now: NOW, startDateAttribute: 'startDate' });
    assert.ok(j.rows.some((r) => r.person === 'User 0006' && /Start date 2026-11-01 passed, still prehire/.test(r.reason)));
    assert.match(missedJoiners(people, { now: NOW, startDateAttribute: 'hireDate' }).notes.join(' '), /No active identity has a date in the attribute "hireDate"/);
  });

  it('finds missed leavers of three kinds', () => {
    const l = missedLeavers(people);
    assert.deepEqual(l.totals, { hrDisabled: 1, enabledAccounts: 2, roles: 1, leavers: 2 });
    assert.deepEqual(l.rows.map((r) => [r.person, r.kind, r.detail]), [
      ['Carl Diaz', 'Left, account still enabled', 'carl'],
      ['Carl Diaz', 'Left, still holds a role or access profile', 'Access profile: VPN'],
      ['Dana Fox', 'Left, account still enabled', 'dana'],
      ['User 0005', 'HR account disabled, identity active', 'Workday account W0005 is disabled'],
    ].sort((a, b) => (people.findIndex((p) => p.name === a[0]) - people.findIndex((p) => p.name === b[0]))));
  });

  it('finds access almost no one in the group has', () => {
    const m = moverLeftovers(people);
    assert.deepEqual(m.rows.map((r) => [r.person, r.group, r.access, r.holders, r.groupSize]), [['User 0003', 'Operations', 'Payroll Admin', 1, 2600]]);
    assert.equal(moverLeftovers(people, { groupBy: 'nope' }).groups, 0);
  });

  it('finds admin and service accounts linked to identities', () => {
    const a = linkedAdminAccounts(people);
    assert.deepEqual(a.rows.map((r) => [r.person, r.account, r.word, r.privileged]), [['User 0003', 'svc_user0003', 'svc', true]]);
    assert.equal(linkedAdminAccounts(people, { words: ['zzz'] }).rows.length, 0);
    assert.deepEqual(linkedAdminAccounts(people, { words: ['user0003', 'x|y'] }).words, ['user0003'], 'unsafe words are dropped');
  });

  it('adds a "Joiner and leaver gaps" tile', async () => {
    const [r] = await runChecks({ transport: t, now: NOW, loadReport, only: ['lifecycle-gaps'] });
    assert.deepEqual([r!.value, r!.status, r!.rowKeys], [2, 'warn', ['User 0004 | Missed joiner', 'User 0005 | HR says gone']]);
  });
});

describe('accepted exceptions', () => {
  it('leaves accepted rows out of a tile, until the end date', async () => {
    const accepted = { 'lifecycle-gaps': ['User 0004 | Missed joiner'] };
    const [r] = await runChecks({ transport: t, now: NOW, loadReport, only: ['lifecycle-gaps'], accepted });
    assert.deepEqual([r!.value, r!.accepted, r!.rows.map((x) => x[0])], [1, 1, ['User 0005']]);
    assert.match(r!.summary, /\(1 accepted as exception\)/);
    assert.deepEqual(r!.top, [{ label: 'HR says gone', count: 1 }]);
  });

  it('validates, stores per tenant, expires and ends', () => {
    const home = mkdtempSync(join(tmpdir(), 'exc-'));
    const checks = [{ id: 'lifecycle-gaps', label: 'Joiner and leaver gaps' }];
    assert.deepEqual(validateException({ check: 'x', key: '', reason: 'no', acceptedBy: '', until: '2020-01-01' }, checks, NOW).problems, ['Unknown check', 'The item to accept is missing or too long', 'Give a reason of 5 to 500 characters', 'Say who accepted it (2 to 120 characters)', 'The end date is in the past']);
    assert.deepEqual(validateException({ check: 'lifecycle-gaps', key: 'k', reason: 'vendor managed', acceptedBy: 'Priya', until: '2030-01-01' }, checks, NOW).problems, ['Accept for at most two years; review it again then']);
    const v = validateException({ check: 'lifecycle-gaps', key: 'User 0004 | Missed joiner', reason: 'Joins next week', acceptedBy: 'Priya Shah, IAM lead', until: '2026-12-31' }, checks, NOW).value!;
    const e = addException(home, 'acme', v, NOW);
    addException(home, 'other', v, NOW);
    assert.deepEqual(acceptedFor(home, 'acme', NOW), { 'lifecycle-gaps': ['User 0004 | Missed joiner'] });
    assert.deepEqual(acceptedFor(home, 'acme', new Date('2027-01-01')), {}, 'expired after the end date');
    assert.equal(stateOf(e, new Date('2027-01-01')), 'expired');
    const again = addException(home, 'acme', { ...v, until: '2026-12-15' }, NOW);
    assert.equal(readExceptions(home).filter((x) => x.tenant === 'acme' && stateOf(x, NOW) === 'in force').length, 1, 'accepting again replaces');
    endException(home, again.id, 'Priya', NOW);
    assert.deepEqual(acceptedFor(home, 'acme', NOW), {});
    assert.equal(readExceptions(home).length, 3, 'ended ones stay on record');
  });

  it('accept from the screen, see it applied, end it, and find it in the evidence pack', async () => {
    const home = mkdtempSync(join(tmpdir(), 'exc-ui-'));
    const ui = await startUiServer({ reportsDir: mkdtempSync(join(tmpdir(), 'exc-r-')), home, version: '9.9.9', now: () => NOW, env: { ISC_BASE_URL: mock.url, ISC_CLIENT_ID: 'test-client', ISC_CLIENT_SECRET: 'test-secret' } });
    const base = ui.url.split('/#')[0]!;
    const call = async (path: string, method = 'GET', body?: unknown) => {
      const res = await fetch(base + path, { method, headers: { 'x-isc-reports-key': ui.token, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, data: (await res.json()) as Record<string, unknown> };
    };
    const done = async (job: string) => {
      for (let i = 0; i < 300; i++) {
        const s = (await call(`/api/jobs/${job}`)).data;
        if (s['state'] !== 'running') return s;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error('job did not finish');
    };
    try {
      assert.equal((await call('/api/connect', 'POST', { useSaved: true })).status, 200);
      assert.equal((await call('/api/exceptions', 'POST', { check: 'lifecycle-gaps', key: 'User 0004 | Missed joiner', reason: 'x', acceptedBy: 'P', until: '2026-12-31' })).status, 400);
      const ok = await call('/api/exceptions', 'POST', { check: 'lifecycle-gaps', key: 'User 0004 | Missed joiner', reason: 'Starts on Monday', acceptedBy: 'Priya Shah', until: '2026-12-31' });
      assert.equal(ok.status, 200);
      const id = String((ok.data['exception'] as { id: string }).id);
      assert.ok(readFileSync(join(home, 'exceptions.json'), 'utf8').includes('Starts on Monday'));

      const run = await call('/api/checks/run', 'POST', { only: ['lifecycle-gaps'] });
      const s = await done(String(run.data['job']));
      const r = ((s['extra'] as { results: { id: string; value: number; accepted: number }[] }).results).find((x) => x.id === 'lifecycle-gaps')!;
      assert.deepEqual([r.value, r.accepted], [1, 1]);

      const list = (await call('/api/exceptions')).data['exceptions'] as { id: string; state: string }[];
      assert.deepEqual(list.map((e) => e.state), ['in force']);
      for (const kind of ['joiners', 'leavers', 'movers', 'accounts']) {
        const j = await call(`/api/lifecycle/${kind}/run`, 'POST', {});
        assert.equal(j.status, 202);
        assert.equal((await done(String(j.data['job'])))['state'], 'done', kind);
      }
      assert.equal((await call(`/api/exceptions/${id}/end`, 'POST', { by: 'Priya Shah' })).status, 200);
      assert.deepEqual(((await call('/api/exceptions')).data['exceptions'] as { state: string }[]).map((e) => e.state), ['ended']);
    } finally {
      await ui.close();
    }
    const pack = await buildEvidencePack({ transport: t, tenant: 'acme', loadReport, sections: ['exceptions'], days: 30, sodRules: [], version: '1', now: NOW, exceptions: readExceptions(home) });
    assert.deepEqual(pack.files.map((f) => [f.name, f.rows]), [['01-exceptions.xlsx', 1]]);
  });
});
