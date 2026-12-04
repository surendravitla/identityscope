import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { checkLines, checksHeadline, gotWorse, runChecks } from '../core/checks.js';
import { HttpTransport } from '../core/http-transport.js';
import { findPeople, personDetail, sourceDetail, sourcesOverview } from '../core/lookup.js';
import { parseConfig } from '../node/config.js';
import { History } from '../node/history.js';
import { loadReport } from '../node/loader.js';
import { runOnce } from '../node/runner.js';
import { NOW, startMockIsc, type MockIsc } from './mock-isc.js';

let mock: MockIsc;
let t: HttpTransport;
before(async () => {
  mock = await startMockIsc();
  t = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
});
after(() => mock.close());

const base = { transport: undefined as unknown as HttpTransport, loadReport: (id: string) => loadReport(id), now: NOW };

describe('instant check', () => {
  it('runs every check and rates it against its limits', async () => {
    const r = await runChecks({ ...base, transport: t, settings: { 'campaigns-at-risk': { days: 14 } } });
    const by = Object.fromEntries(r.map((x) => [x.id, x]));
    assert.equal(r.length, 17);
    assert.deepEqual([by['va-clusters']!.value, by['va-clusters']!.status], [2, 'bad']);
    assert.deepEqual(by['workflow-failures']!.rows.map((x) => [x[0], x[2], x[4]]), [['Leaver notification', 'dana', 'No later run']]);
    // Four items failed; one went through on a later try and is counted apart.
    assert.deepEqual([by['provisioning-errors']!.value, by['provisioning-errors']!.status], [3, 'warn']);
    assert.deepEqual(by['provisioning-errors']!.top, [{ label: 'Duplicate username <email> (Salesforce)', count: 2 }, { label: 'Connection timed out (Active Directory)', count: 1 }], 'top causes, without names');
    const retry = by['provisioning-errors']!.retry!;
    assert.deepEqual([retry.failed, retry.later, retry.part, retry.still], [4, 1, 1, 2]);
    assert.deepEqual(retry.laterRows.map((x) => [x[2], x[4], x[6]]), [['Bob Stone', 'Add: memberOf = VPN Users', 'Succeeded later']]);
    assert.deepEqual(by['provisioning-errors']!.rows.map((x) => [x[2], x[4], x[6]]), [
      ['Eve Ward', '(the account)', 'Still failing'],
      ['Alice Ng', '(the account)', 'Still failing'],
      ['Bob Stone', 'Add: memberOf = Sales Share', 'Part succeeded'],
    ]);
    assert.match(by['provisioning-errors']!.summary, /1 more succeeded on a later try/);
    assert.deepEqual([by['aggregation-failures']!.value, by['aggregation-failures']!.top], [1, [{ label: 'Salesforce', count: 1 }]]);
    assert.deepEqual(by['stale-sources']!.rows.map((x) => x[0]), ['Salesforce', 'Workday'], 'file sources are skipped; AD aggregated');
    assert.deepEqual(by['campaigns-at-risk']!.rows, [['Q4 SOX Review', '2026-11-30', '25%', 3]]);
    assert.equal(by['identity-errors']!.value, 1);
    assert.equal(by['uncorrelated-growth']!.status, 'ok');
    assert.match(by['uncorrelated-growth']!.summary, /first measurement/);
    assert.ok(r.every((x) => x.status !== 'error'), r.filter((x) => x.status === 'error').map((x) => `${x.id}: ${x.error}`).join('; '));
    assert.match(checksHeadline(r), /to look at/);
    assert.match(checkLines(r).at(-1)!, /other checks? OK\./);
  });

  it('tells what is new since the previous check, and growth of uncorrelated accounts', async () => {
    const first = await runChecks({ ...base, transport: t, only: ['provisioning-errors', 'uncorrelated-growth'] });
    const previous = Object.fromEntries(first.map((x) => [x.id, { value: x.value, keys: x.keys.slice(1) }]));
    previous['uncorrelated-growth']!.value = (first[1]!.value ?? 0) - 5;
    const second = await runChecks({ ...base, transport: t, only: ['provisioning-errors', 'uncorrelated-growth'], previous, settings: { 'uncorrelated-growth': { warn: 1, bad: 5 } } });
    assert.equal(second[0]!.newCount, 1);
    assert.match(second[0]!.summary, /1 new since the previous check/);
    assert.equal(second[1]!.status, 'bad');
    assert.match(second[1]!.summary, /\+5 since the previous check/);
    assert.equal(gotWorse(second[0]!, 'warn'), true, 'new rows count as worse');
    assert.equal(gotWorse({ ...second[0]!, newCount: 0 }, 'warn'), false);
  });

  it('can switch checks off and change limits; a failing check does not stop the others', async () => {
    const r = await runChecks({ ...base, transport: t, settings: { 'aggregation-failures': { warn: 5, bad: 9 }, 'leavers-with-access': { enabled: false } }, only: ['aggregation-failures', 'leavers-with-access', 'stuck-requests'], loadReport: (id) => (id === 'stuck-access-requests' ? (() => { throw new Error('boom'); })() : loadReport(id)) });
    assert.deepEqual(r.map((x) => [x.id, x.status]), [['aggregation-failures', 'ok'], ['stuck-requests', 'error']]);
  });

  it('remembers results per tenant for trends', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'iscr-hist-')), 'history.json');
    const h = new History(file);
    h.recordChecks('acme', [{ id: 'x', value: 3, status: 'warn', keys: ['a'], summary: 's' } as never]);
    h.recordChecks('acme', [{ id: 'x', value: 1, status: 'warn', keys: ['b'], summary: 's' } as never]);
    const again = new History(file);
    assert.deepEqual(again.trends('ACME')['x']!.points.map((p) => p.value), [3, 1]);
    assert.deepEqual(again.previousChecks('acme')['x'], { value: 1, keys: ['b'], status: 'warn' });
    assert.deepEqual(again.trends('other'), {});
  });
});

describe('alerts only when something is wrong', () => {
  const dirOf = () => mkdtempSync(join(tmpdir(), 'iscr-alert-'));
  const cfg = (dir: string, jobs: unknown[]) =>
    parseConfig(
      {
        output: { dir: 'out' },
        email: { host: 'smtp.example.com', port: 587, from: 'IAM <iam@example.com>' },
        jobs,
      },
      join(dir, 'schedules.yaml'),
      { ISC_BASE_URL: 'https://acme.api.identitynow.com', ISC_CLIENT_ID: 'id', ISC_CLIENT_SECRET: 's' },
    );

  it('instant check job: sends a summary, then only when something got worse', async () => {
    const dir = dirOf();
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ checks: { 'campaigns-at-risk': { enabled: false } } }));
    const sent: Record<string, unknown>[] = [];
    const hooks: unknown[] = [];
    const mailer = { sendMail: async (m: Record<string, unknown>) => void sent.push(m) };
    const fetchStub = (async (_u: string, init: { body: string }) => {
      hooks.push(JSON.parse(init.body));
      return new Response('ok');
    }) as unknown as typeof fetch;
    const c = cfg(dir, [{ name: 'daily-check', report: '@instant-check', sendWhen: 'new', email: { to: ['alice@example.com'], verifyRecipients: false }, webhook: { url: 'https://hooks.example.com/x', kind: 'slack' } }]);
    const deps = { transport: t, mailer, fetch: fetchStub, log: () => undefined, now: () => NOW };
    const [first] = await runOnce(c, [], deps);
    assert.equal(first!.ok, true, first!.error);
    assert.equal(sent.length, 1);
    assert.match(String(sent[0]!['subject']), /^Instant check: .*to look at \(2026-/);
    assert.match(String(sent[0]!['text']), /ATTENTION – Failed aggregations: 1 failed aggregation \(last 1 day\)/);
    assert.doesNotMatch(String(sent[0]!['text']), /Alice|alice@sf/, 'no personal data in the summary lines');
    assert.match(JSON.stringify(hooks[0]), /Provisioning errors/);
    const [second] = await runOnce(c, [], deps);
    assert.equal(second!.skipped, 'nothing new or worse since the previous check');
    assert.equal(sent.length, 1);
    assert.ok(JSON.parse(readFileSync(join(dir, 'history.json'), 'utf8')).tenants, 'history is kept next to the schedules');
  });

  it('report job: "only when something is new"', async () => {
    const dir = dirOf();
    const sent: unknown[] = [];
    const mailer = { sendMail: async (m: unknown) => void sent.push(m) };
    const c = cfg(dir, [{ name: 'leavers', report: 'terminated-users-with-active-accounts', sendWhen: 'new', email: { to: ['alice@example.com'], verifyRecipients: false } }]);
    const deps = { transport: t, mailer, log: () => undefined, now: () => NOW };
    assert.equal((await runOnce(c, [], deps))[0]!.ok, true);
    const [again] = await runOnce(c, [], deps);
    assert.equal(again!.skipped, 'nothing new since the previous run');
    assert.equal(sent.length, 1);
    assert.throws(() => cfg(dir, [{ name: 'x', report: 'y', sendWhen: 'sometimes' }]), /sendWhen: always, rows or new/);
  });
});

describe('lookups', () => {
  it('finds identities by part of a name, username or email', async () => {
    assert.deepEqual((await findPeople(t, 'alice')).map((p) => p.name), ['Alice Ng']);
    assert.deepEqual((await findPeople(t, 'CARL@example')).map((p) => p.name), ['Carl Diaz']);
    assert.deepEqual(await findPeople(t, 'a'), [], 'two characters at least');
  });

  it('shows one identity with accounts, access, recent failures and hints', async () => {
    const p = await personDetail(t, 'id-alice', NOW);
    assert.equal(p.name, 'Alice Ng');
    assert.deepEqual(p.accounts.map((a) => [a.source, a.disabled]), [['Active Directory', false], ['Salesforce', true], ['Workday', false]]);
    assert.equal(p.access.length, 3);
    assert.deepEqual(p.activities.map((a) => a.action), ['Create Account']);
    assert.deepEqual(p.events.map((e) => e.name), ['Create Account Failed']);
    const texts = p.flags.map((f) => f.text).join('\n');
    assert.match(texts, /Disabled account: Salesforce/);
    assert.match(texts, /1 provisioning change failed in the last 30 days. Latest: Create Account on Salesforce: Duplicate username/);
    await assert.rejects(personDetail(t, 'nobody', NOW), /not found/);
  });

  it('lists sources with their last aggregation and shows one source', async () => {
    const o = await sourcesOverview(t, NOW);
    const sf = o.sources.find((s) => s.name === 'Salesforce')!;
    assert.equal(sf.healthy, false);
    assert.equal(sf.lastAggregation?.status, 'FAILED');
    assert.equal(sf.lastSuccess, undefined);
    assert.ok(o.sources.find((s) => s.name === 'Active Directory')!.lastSuccess);
    const d = await sourceDetail(t, 'src-sf', NOW);
    assert.deepEqual(d.counts, { accounts: 1, uncorrelated: 1, entitlements: 2, entitlementsWithoutOwner: 2 });
    assert.deepEqual(d.causes, [{ cause: 'Duplicate username <email>', count: 2 }]);
    assert.equal(d.aggregations[0]!.errors, 'Login failed');
    const wd = await sourceDetail(t, 'src-wd', NOW);
    assert.deepEqual(wd.usedBy.identityProfiles, [{ name: 'Employees', how: 'authoritative source' }]);
    assert.equal(wd.usedBy.mappedAttributes, 3, 'three Employees mappings read Workday (email, department, lifecycle state)');
    assert.equal(d.usedBy.accessProfiles, 1, 'Finance Apps is on Salesforce');
  });
});

describe('instant check while it runs', () => {
  it('hands over each result when it is ready and names the checks still running', async () => {
    const { runChecks } = await import('../core/checks.js');
    const { findBuiltin } = await import('../reports/library.js');
    const { startMockIsc } = await import('./mock-isc.js');
    const { HttpTransport } = await import('../core/http-transport.js');
    const mock = await startMockIsc();
    try {
      const transport = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
      const ready: string[] = [];
      const said: string[] = [];
      const results = await runChecks({ transport, loadReport: (id) => findBuiltin(id)!, only: ['va-clusters', 'sources-in-error', 'lifecycle-gaps'], onResult: (r) => ready.push(r.id), onProgress: (m) => said.push(m) });
      assert.equal(results.length, 3);
      assert.deepEqual([...ready].sort(), ['lifecycle-gaps', 'sources-in-error', 'va-clusters'], 'every result was handed over once');
      assert.ok(said.some((m) => /Still running: .*Joiner/.test(m) || /Still running: /.test(m)), 'the line names what is still running');
      assert.ok(said.some((m) => /reading every identity, pass [12] of 2: [\d,]+/.test(m)), 'the long check says how far it is');
      assert.match(said[said.length - 1]!, /^Checked 3 of 3$/);
      assert.ok(!said.some((m) => /^Checked \d+ of \d+: /.test(m)), 'never the name of the check that just finished, which read as if it were still running');
    } finally {
      await mock.close();
    }
  });
});
