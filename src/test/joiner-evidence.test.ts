import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { HttpTransport } from '../core/http-transport.js';
import { joinerEvidence, judge, missingFor, type StateConfig } from '../core/joiner-evidence.js';
import { missedJoiners, readPeople, type Person } from '../core/lifecycle-gaps.js';
import { startUiServer } from '../node/ui-server.js';
import { startMockIsc, type MockIsc } from './mock-isc.js';

const person = (over: Partial<Person> = {}): Person => ({ id: 'p1', name: 'Pat', left: false, profile: 'Employees', profileId: 'ip1', lifecycle: 'active', attributes: {}, accounts: [], access: [], ...over });
const cfg: StateConfig = { profileId: 'ip1', profile: 'Employees', state: 'active', name: 'Active', enabled: true, accessProfiles: [{ id: 'ap1', name: 'Birthright AD', sourceId: 's-ad', source: 'AD' }], enableSources: [{ id: 's-ad', name: 'AD' }] };

describe('joiner evidence (pure)', () => {
  it('lists what the lifecycle state grants that the identity lacks', () => {
    assert.deepEqual(missingFor(person(), cfg).missing, ['access profile Birthright AD', 'account on AD']);
    const ok = person({ access: [{ id: 'ap1', name: 'Birthright AD', type: 'ACCESS_PROFILE', privileged: false }], accounts: [{ id: 'a', name: 'pat', sourceId: 's-ad', source: 'AD', disabled: false, privileged: false }] });
    assert.deepEqual(missingFor(ok, cfg).missing, []);
    const disabled = person({ access: ok.access, accounts: [{ ...ok.accounts[0]!, disabled: true }] });
    assert.deepEqual(missingFor(disabled, cfg).missing, ['enabled account on AD (it is disabled)']);
  });
  it('gives one verdict from criteria, missing access and recorded activity', () => {
    const base = { lifecycle: 'active', expected: ['x'], missing: ['account on AD'] };
    assert.equal(judge({ ...base, lifecycle: 'prehire', criteria: 'active', missing: [], evidence: [] }).verdict, 'Criteria met, state not applied');
    assert.equal(judge({ ...base, lifecycle: 'active', criteria: 'prehire', missing: [], evidence: [] }).verdict, 'State does not match the criteria');
    assert.equal(judge({ ...base, criteria: 'active', evidence: [{ what: 'Create Account Failed', status: 'FAILED', detail: 'boom' }] }).verdict, 'Joiner ran, provisioning failed');
    assert.match(judge({ ...base, evidence: [{ what: 'Create Account Failed', status: 'FAILED', detail: 'boom' }] }).why, /boom/);
    assert.equal(judge({ ...base, evidence: [{ what: 'Lifecycle State Refresh', status: 'PENDING' }] }).verdict, 'Joiner ran, still in progress');
    assert.equal(judge({ ...base, evidence: [{ what: 'Lifecycle State Refresh', status: 'COMPLETE' }] }).verdict, 'Joiner ran, access not in place');
    assert.equal(judge({ ...base, evidence: [] }).verdict, 'No joiner activity recorded');
    assert.equal(judge({ ...base, missing: [], evidence: [] }).verdict, 'Joiner complete');
    assert.equal(judge({ ...base, expected: [], missing: [], evidence: [] }).verdict, 'Could not tell');
    assert.equal(judge({ ...base, criteria: 'terminated', missing: [], evidence: [] }).verdict, 'Joiner complete', 'a leaver result is not a joiner question');
  });
});

describe('joiner evidence against the simulated tenant', () => {
  let mock: MockIsc;
  let t: HttpTransport;
  before(async () => {
    mock = await startMockIsc();
    t = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
  });
  after(() => mock.close());

  it('checks each identity three ways and explains the verdict', async () => {
    const people = await readPeople(t);
    const o = missedJoiners(people, { startDateAttribute: 'startDate' });
    const before = mock.log.length;
    const ev = await joinerEvidence(t, people, { also: o.rows.map((x) => ({ id: x.id, reason: x.reason })) });
    const by = Object.fromEntries(ev.rows.map((r) => [r.person, r]));
    assert.equal(by['User 0007']!.verdict, 'Criteria met, state not applied');
    assert.equal(by['User 0007']!.criteria, 'active');
    assert.equal(by['User 0004']!.verdict, 'Joiner ran, provisioning failed');
    assert.match(by['User 0004']!.why, /Password does not meet the domain policy/);
    assert.equal(by['User 0008']!.verdict, 'Joiner complete');
    assert.ok(by['User 0008']!.evidence.some((e) => /prehire → active/.test(e.what)));
    assert.equal(ev.states.find((s) => s.state === 'active')!.enableSources[0]!.name, 'Active Directory');
    assert.equal(ev.rows.filter((r) => r.verdict === 'Joiner complete').length, ev.totals['Joiner complete']);
    assert.deepEqual(mock.log.slice(before).filter((r) => r.method !== 'GET' && !r.path.includes('/search') && !r.path.includes('/oauth/token')), []);
  });

  it('runs from the Missed joiners screen', async () => {
    const ui = await startUiServer({ reportsDir: mkdtempSync(join(tmpdir(), 'je-r-')), home: mkdtempSync(join(tmpdir(), 'je-h-')), version: '9.9.9', env: { ISC_BASE_URL: mock.url, ISC_CLIENT_ID: 'test-client', ISC_CLIENT_SECRET: 'test-secret' } });
    const base = ui.url.split('/#')[0]!;
    const call = async (path: string, method = 'GET', body?: unknown) => {
      const res = await fetch(base + path, { method, headers: { 'x-isc-reports-key': ui.token, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return (await res.json()) as Record<string, any>;
    };
    try {
      await call('/api/connect', 'POST', { useSaved: true });
      const job = (await call('/api/lifecycle/joiners/run', 'POST', { graceDays: 3, startDateAttribute: 'startDate' }))['job'];
      let s: Record<string, any> = {};
      for (let i = 0; i < 300; i++) {
        s = await call(`/api/jobs/${job}`);
        if (s['state'] !== 'running') break;
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.equal(s['state'], 'done', String(s['error']));
      assert.ok(s['extra'].evidence.rows.length >= 3);
      assert.deepEqual(s['result'].columns.map((c: { label: string }) => c.label).slice(6, 8), ['Verdict', 'Why']);
    } finally {
      await ui.close();
    }
  });
});
