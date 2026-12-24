import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { HttpTransport } from '../core/http-transport.js';
import { recordedSteps } from '../core/lab/workflows.js';
import { addFlagged, nameMatcher, howText, nonHumanIdentities, unclassifiedAccounts, unclassifiedTable } from '../core/non-human.js';
import { provisioningRetries, subjectOf, workflowRetries } from '../core/retries.js';
import type { Request, Response, Transport } from '../core/transport.js';
import { forgetSaved, whatIsSaved } from '../node/forget.js';
import { cleanNonHumanSettings, readNonHumanSettings, rememberSourceCounts, saveNonHumanSettings, sourceCountHistory } from '../node/page-store.js';
import { accountsBehind } from '../core/accounts-behind.js';
import { plainReason } from '../core/plain.js';
import { runReport } from '../core/engine.js';
import { findBuiltin } from '../reports/library.js';
import { DEMO_EXTRA_ACCOUNTS } from '../demo/tenant.js';
import { NOW, startMockIsc, type MockIsc } from './mock-isc.js';

let mock: MockIsc;
let t: HttpTransport;
before(async () => {
  mock = await startMockIsc({ discovery: true, extraAccounts: DEMO_EXTRA_ACCOUNTS });
  t = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
});
after(() => mock.close());

describe('failures that went through later', () => {
  it('matches a retry on identity, source, operation and item', async () => {
    const r = await provisioningRetries(t, { now: NOW, days: 1 });
    assert.deepEqual(r.totals, { failed: 4, later: 1, part: 1, still: 2 });
    const bob = r.rows.filter((x) => x.person === 'Bob Stone');
    assert.deepEqual(bob.map((x) => [x.item, x.result]), [
      ['Add: memberOf = Sales Share', 'Part succeeded'],
      ['Add: memberOf = VPN Users', 'Succeeded later'],
    ]);
    assert.match(bob[1]!.note, /^2nd try/);
    assert.equal(r.rows.find((x) => x.person === 'Eve Ward')!.source, 'Salesforce');
  });

  it('finds the subject of a run in its trigger input', () => {
    assert.deepEqual(subjectOf({ identity: { id: 'i1', name: 'Ann' } }), { key: 'identity:i1', label: 'Ann' });
    assert.equal(subjectOf({ a: 1 }).key, subjectOf({ a: 1 }).key);
    assert.notEqual(subjectOf({ a: 1 }).key, subjectOf({ a: 2 }).key);
  });

  it('tells a failed run that completed later from one that did not', async () => {
    const history = (id: string, failed: boolean) => ({
      history: [
        { type: 'WorkflowExecutionStarted', attributes: { input: { identity: { id, name: id } } } },
        { type: 'ActivityTaskScheduled', attributes: { displayName: 'Send Email' } },
        failed ? { type: 'ActivityTaskFailed', attributes: { displayName: 'Send Email', error: 'mail server down' } } : { type: 'ActivityTaskCompleted', attributes: { displayName: 'Send Email', result: {} } },
      ],
    });
    const histories: Record<string, unknown> = { f1: history('ann', true), ok1: history('ann', false), f2: history('bo', true), f3: history('bo', true), f4: history('cy', true), other: history('dee', false) };
    const fake: Transport = {
      request: async (req: Request): Promise<Response> => {
        const id = /workflow-executions\/v1\/([^/]+)\/history-v2$/.exec(req.path)?.[1];
        if (!id || !histories[id]) throw Object.assign(new Error('not found'), { status: 404 });
        return { headers: {}, data: histories[id] } as Response;
      },
    };
    const run = (id: string, status: string, started: string) => ({ workflow: 'Welcome', workflowId: 'w1', id, status, started });
    const runs = [run('f1', 'Failed', '2026-11-20T01:00:00Z'), run('ok1', 'Completed', '2026-11-20T02:00:00Z'), run('f2', 'Failed', '2026-11-20T03:00:00Z'), run('f3', 'Failed', '2026-11-20T04:00:00Z'), run('f4', 'Failed', '2026-11-20T05:00:00Z'), run('other', 'Completed', '2026-11-20T06:00:00Z')];
    const r = await workflowRetries(fake, runs.filter((x) => x.status === 'Failed'), runs);
    assert.deepEqual(r.rows.map((x) => [x.id, x.subject, x.step, x.result]), [
      ['f1', 'ann', 'Send Email', 'Succeeded later'],
      ['f2', 'bo', 'Send Email', 'Still failing'],
      ['f3', 'bo', 'Send Email', 'No later run'],
      ['f4', 'cy', 'Send Email', 'No later run'],
    ]);
    assert.deepEqual(r.totals, { failed: 4, later: 1, still: 1, none: 2, unchecked: 0 });
  });
});

describe('accounts ISC has not classified', () => {
  it('matches a word only as a separate part of the name', () => {
    const m = nameMatcher(['svc', 'bot', 'sa']);
    assert.equal(m('svc_backup'), 'svc');
    assert.equal(m('bot-ticketing'), 'bot');
    assert.equal(m('SA.finance'), 'sa');
    assert.equal(m('bottle'), undefined);
    assert.equal(m('isabel'), undefined);
    assert.equal(m('svcBackup'), 'svc', 'a capital letter starts a new part');
    assert.equal(m('svcbackup'), undefined);
    const edge = nameMatcher(['svc', 'bot', 'sa'], 'edge');
    assert.equal(edge('svcbackup'), 'svc');
    assert.equal(edge('ticketbot'), 'bot');
    assert.equal(edge('mysvcacct'), undefined);
    assert.equal(edge('sam'), undefined, 'a two-letter word still has to be a separate part');
    assert.equal(nameMatcher(['svc'], 'any')('mysvcacct'), 'svc');
  });

  it('lists accounts named like a service account and what ISC suggests, and compares the two ISC numbers', async () => {
    const n = await nonHumanIdentities(t, { now: NOW });
    assert.equal(n.from, 'machine-accounts');
    const bySource = new Map<string, string[]>();
    for (const r of n.rows) if (r.kind === 'Machine account') bySource.set(r.where.toLowerCase(), [...(bySource.get(r.where.toLowerCase()) ?? []), r.name]);
    const u = await unclassifiedAccounts(t, { sourceIds: ['src-ad', 'src-sf'], machineBySource: bySource });
    assert.equal(u.discovery, 'on');
    assert.deepEqual(u.compare.map((c) => [c.source, c.inList, c.flagged, c.differ.length, c.suggested, c.named]), [
      ['Active Directory', 2, 2, 0, 2, 2],
      ['Salesforce', 0, 0, 0, 0, 2],
    ]);
    assert.deepEqual(u.found.filter((f) => f.how === 'Suggested by ISC').map((f) => [f.account, f.why]), [
      ['svc_sql', 'Never used to sign in interactively; Named like other machine accounts; name contains "svc"'],
      ['sql_agent', 'Never used to sign in interactively; Named like other machine accounts'],
    ]);
    assert.equal(u.found.filter((f) => f.account === 'svc_sql').length, 1, 'an account found both ways is one row');
    assert.deepEqual(u.found.filter((f) => f.suggested && f.named).map((f) => [f.account, howText(f)]), [['svc_sql', 'Suggested by ISC and named like one']]);
    assert.deepEqual(u.found.filter((f) => f.named).map((f) => [f.account, f.identity, f.disabled]), [
      ['svc_sql', 'not linked', false],
      ['batch-payroll', 'not linked', true],
      ['api.reports', 'linked to Bob Stone', false],
      ['bot-ticketing', 'not linked', false],
    ]);
    assert.ok(u.found.every((f) => f.account !== 'svc-backup'), 'accounts ISC already classified are left out');
  });

  it('says so when the tenant has no discovery and no machine account list', async () => {
    const plain = await startMockIsc({ extraAccounts: DEMO_EXTRA_ACCOUNTS });
    try {
      const u = await unclassifiedAccounts(new HttpTransport({ baseUrl: plain.url, clientId: 'test-client', clientSecret: 'test-secret' }), { sourceIds: ['src-sf'] });
      assert.equal(u.discovery, 'off');
      assert.equal(u.compare[0]!.inList, null);
      assert.equal(u.compare[0]!.suggested, null);
      assert.deepEqual(u.notes, [], 'a tenant without discovery gets no warning about it');
      assert.equal(u.compare[0]!.read, 3);
      assert.deepEqual(u.found.map((f) => f.account), ['api.reports', 'bot-ticketing']);
    } finally {
      plain.close();
    }
  });
});

describe('a tenant without Machine Identity Security', () => {
  it('reads only the chosen sources, and lists the accounts ISC flags there', async () => {
    const plain = await startMockIsc({ noMachineList: true, extraAccounts: DEMO_EXTRA_ACCOUNTS });
    try {
      const tx = new HttpTransport({ baseUrl: plain.url, clientId: 'test-client', clientSecret: 'test-secret' });
      const before = plain.log.length;
      const n = await nonHumanIdentities(tx, { now: NOW });
      assert.equal(plain.log.slice(before).filter((l) => l.path === '/accounts/v1').length, 0, 'no account is read before a source is chosen');
      assert.equal(n.from, 'accounts');
      assert.equal(n.totals.accounts, 0);
      assert.ok(n.notes.some((x) => /Choose sources/.test(x)) && n.notes.every((x) => !/HTTP 404|GET \//.test(x)), 'plain words, no raw error');
      const at = plain.log.length;
      const u = await unclassifiedAccounts(tx, { sourceIds: ['src-sf'], mode: 'edge' });
      const reads = plain.log.slice(at).filter((l) => l.path === '/accounts/v1');
      assert.ok(reads.length > 0 && reads.every((l) => l.query['filters'] === 'sourceId eq "src-sf"'), 'only the chosen source');
      const all = await unclassifiedAccounts(tx, { sourceIds: ['src-ad'] });
      addFlagged(n, all);
      assert.deepEqual(n.rows.filter((r) => r.kind === 'Service account').map((r) => r.name), ['svc-backup', 'svc-reports']);
      assert.equal(n.totals.accounts, 2);
      assert.equal(u.mode, 'edge');
    } finally {
      plain.close();
    }
  });
});

describe('a real run, step by step', () => {
  it('reads input, output, error and time of each step', () => {
    const r = recordedSteps({
      status: 'Failed',
      history: [
        { type: 'WorkflowExecutionStarted', timestamp: '2026-11-20T10:00:00.000Z', attributes: { input: { identity: { id: 'i1' } } } },
        { type: 'ActivityTaskScheduled', timestamp: '2026-11-20T10:00:00.000Z', attributes: { displayName: 'Get Identity', input: { id: 'i1' } } },
        { type: 'ActivityTaskCompleted', timestamp: '2026-11-20T10:00:00.400Z', attributes: { displayName: 'Get Identity', result: { name: 'Ann' } } },
        { type: 'ActivityTaskScheduled', timestamp: '2026-11-20T10:00:01.000Z', attributes: { displayName: 'HTTP Request', input: { url: 'https://example.com' }, attempt: 3 } },
        { type: 'ActivityTaskFailed', timestamp: '2026-11-20T10:00:31.000Z', attributes: { displayName: 'HTTP Request', error: '503 Service Unavailable' } },
      ],
    });
    assert.deepEqual(r.trigger, { identity: { id: 'i1' } });
    assert.deepEqual(r.steps, [
      { step: 'Get Identity', at: '2026-11-20T10:00:00.000Z', input: { id: 'i1' }, output: { name: 'Ann' }, seconds: 0.4 },
      { step: 'HTTP Request', at: '2026-11-20T10:00:01.000Z', input: { url: 'https://example.com' }, attempts: 3, error: '503 Service Unavailable', seconds: 30 },
    ]);
  });

  it('leaves blank what ISC did not record', () => {
    const r = recordedSteps({ history: [{ type: 'ActivityTaskScheduled', attributes: { displayName: 'Send Email' } }] });
    assert.equal(r.steps.length, 1);
    assert.equal(r.steps[0]!.step, 'Send Email');
    assert.equal(r.steps[0]!.input, undefined);
    assert.equal(r.steps[0]!.output, undefined);
    assert.equal(r.steps[0]!.seconds, undefined);
    assert.equal(r.trigger, undefined);
  });
});

describe('identityscope forget', () => {
  it('lists and removes what is saved about tenants, and keeps other settings', () => {
    const home = mkdtempSync(join(tmpdir(), 'forget-'));
    assert.deepEqual(whatIsSaved(home), { home, secrets: false, tenants: 0, signIn: false });
    assert.deepEqual(forgetSaved(home), []);
    writeFileSync(join(home, 'secrets.json'), '{}');
    writeFileSync(join(home, 'secrets.key'), 'x');
    writeFileSync(join(home, 'tenants.json'), JSON.stringify({ tenants: [{ id: 'AAAAAAAA', name: 'acme-sb' }] }));
    writeFileSync(join(home, 'settings.json'), JSON.stringify({ signIn: { baseUrl: 'https://acme-sb.api.identitynow.com', clientId: 'c' }, checks: { 'stale-sources': { days: 3 } } }));
    assert.deepEqual(whatIsSaved(home), { home, secrets: true, tenants: 1, signIn: true });
    assert.equal(forgetSaved(home).length, 3);
    assert.ok(!existsSync(join(home, 'secrets.json')) && !existsSync(join(home, 'secrets.key')) && !existsSync(join(home, 'tenants.json')));
    assert.deepEqual(JSON.parse(readFileSync(join(home, 'settings.json'), 'utf8')), { checks: { 'stale-sources': { days: 3 } } });
    assert.deepEqual(whatIsSaved(home), { home, secrets: false, tenants: 0, signIn: false });
  });
});

describe('accounts ISC suggests get the same last sign-in as accounts found by name', () => {
  const day = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
  const accounts = [
    { id: 'g1', name: 'svc_both', sourceId: 'src-x', sourceName: 'App', uncorrelated: true, disabled: false, suggestMachine: true, attributes: { lastLogonTimestamp: day(200) } },
    { id: 'g2', name: 'reporting', sourceId: 'src-x', sourceName: 'App', uncorrelated: true, disabled: false, suggestMachine: true, attributes: { lastLogonTimestamp: day(3) } },
    { id: 'g3', name: 'scanner', sourceId: 'src-x', sourceName: 'App', uncorrelated: true, disabled: false, suggestMachine: true, attributes: {} },
    { id: 'g4', name: 'archive', sourceId: 'src-x', sourceName: 'App', uncorrelated: true, disabled: true, suggestMachine: true, attributes: {} },
  ];
  it('dates and flags them by the same rule, and lists an account once', async () => {
    const mock = await startMockIsc({ discovery: true, extraAccounts: accounts });
    try {
      const tx = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
      const u = await unclassifiedAccounts(tx, { sourceIds: ['src-x'], now: NOW, unusedDays: 90 });
      assert.deepEqual(u.found.map((f) => [f.account, f.named, f.suggested, f.lastSignIn === null ? 'never' : f.lastSignIn ? 'date' : 'unknown', f.unused ?? '', f.attention]), [
        ['svc_both', true, true, 'date', 'not used for 200 days', true],
        ['archive', false, true, 'never', '', false],
        ['reporting', false, true, 'date', '', false],
        ['scanner', false, true, 'never', 'never signed in', true],
      ]);
      assert.equal(u.compare[0]!.suggested, 4);
      assert.equal(u.found.find((f) => f.account === 'reporting')!.why, 'Never used to sign in interactively; Named like other machine accounts; high privilege grant', 'a reason the catalog does not explain is shown by its name');
      assert.equal(u.compare[0]!.named, 1);
      const table = unclassifiedTable(u);
      assert.equal(table.rows.length, 4, 'the download has one row per account too');
      assert.equal(table.rows[0]![0], 'Suggested by ISC and named like one');
    } finally {
      mock.close();
    }
  });
  it('flags nothing when the source sends no sign-in date', async () => {
    const mock = await startMockIsc({ discovery: true, extraAccounts: accounts });
    try {
      const tx = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
      const u = await unclassifiedAccounts(tx, { sourceIds: ['src-x'], now: NOW, signIn: { 'src-x': '' } });
      assert.ok(u.found.length === 4 && u.found.every((f) => f.lastSignIn === undefined && !f.unused && !f.attention));
      assert.ok(unclassifiedTable(u).rows.every((r) => r[7] === 'not known'));
    } finally {
      mock.close();
    }
  });
});

describe('last sign-in of accounts found by name', () => {
  it('reads it from the attribute most accounts have a date in, and marks enabled accounts that are unused', async () => {
    const day = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
    const accounts = [
      { id: 's1', name: 'svcOld', sourceId: 'src-x', sourceName: 'App', uncorrelated: true, disabled: false, attributes: { lastLogonTimestamp: day(200), whenCreated: day(900) } },
      { id: 's2', name: 'svc_new', sourceId: 'src-x', sourceName: 'App', uncorrelated: true, disabled: false, attributes: { lastLogonTimestamp: day(3) } },
      { id: 's3', name: 'svc-never', sourceId: 'src-x', sourceName: 'App', uncorrelated: true, disabled: false, attributes: { lastLogonTimestamp: '0' } },
      { id: 's4', name: 'svc-off', sourceId: 'src-x', sourceName: 'App', uncorrelated: true, disabled: true, attributes: { lastLogonTimestamp: day(400) } },
      { id: 's5', name: 'jane', sourceId: 'src-x', sourceName: 'App', uncorrelated: false, disabled: false, attributes: { lastLogonTimestamp: day(1) } },
    ];
    const plain = await startMockIsc({ noMachineList: true, extraAccounts: accounts });
    try {
      const tx = new HttpTransport({ baseUrl: plain.url, clientId: 'test-client', clientSecret: 'test-secret' });
      const u = await unclassifiedAccounts(tx, { sourceIds: ['src-x'], now: NOW, unusedDays: 90 });
      const c = u.compare[0]!;
      assert.deepEqual([c.signIn.attribute, c.signIn.withValue, c.read], ['lastLogonTimestamp', 4, 5]);
      assert.deepEqual(u.found.map((f) => [f.account, f.unused ?? '', f.lastSignIn === null ? 'never' : f.lastSignIn ? 'date' : 'unknown']), [
        ['svc_new', '', 'date'],
        ['svc-never', 'never signed in', 'never'],
        ['svc-off', '', 'date'],
        ['svcOld', 'not used for 200 days', 'date'],
      ]);
      const none = await unclassifiedAccounts(tx, { sourceIds: ['src-x'], now: NOW, signIn: { 'src-x': '' } });
      assert.ok(none.found.every((f) => f.lastSignIn === undefined && !f.unused), 'no attribute chosen: nothing is called unused');
    } finally {
      plain.close();
    }
  });
});

describe('what the pages keep on this computer', () => {
  it('keeps the Non-human identities settings per tenant, and only in the shapes the page sends', () => {
    const home = mkdtempSync(join(tmpdir(), 'store-'));
    const clean = cleanNonHumanSettings({ words: ['svc', 'bad word!', 'bot'], mode: 'any', askLimit: 99999, unusedDays: 1, signIn: { 'src-1': 'lastLogon', 'bad id!': 'x', 'src-2': 5 }, other: 'ignored' });
    assert.deepEqual(clean, { words: ['svc', 'bot'], mode: 'any', askLimit: 2000, unusedDays: 7, signIn: { 'src-1': 'lastLogon' } });
    saveNonHumanSettings(home, 'acme-sb', clean);
    assert.deepEqual(readNonHumanSettings(home, 'acme-sb'), clean);
    assert.deepEqual(readNonHumanSettings(home, 'acme-prod'), {});
  });

  it('keeps one point per full run of accounts per source, and nothing for other reports', async () => {
    const home = mkdtempSync(join(tmpdir(), 'counts-'));
    const r = await runReport(findBuiltin('accounts-by-source')!, { transport: t, now: NOW });
    assert.equal(rememberSourceCounts(home, 'acme-sb', await runReport(findBuiltin('all-sources')!, { transport: t, now: NOW }), NOW), false);
    assert.equal(rememberSourceCounts(home, 'acme-sb', r, new Date(NOW.getTime() - 500 * 86_400_000)), true);
    assert.equal(rememberSourceCounts(home, 'acme-sb', r, new Date(NOW.getTime() - 10 * 86_400_000)), true);
    assert.equal(rememberSourceCounts(home, 'acme-sb', r, NOW), true);
    const some = await runReport(findBuiltin('accounts-by-source')!, { transport: t, now: NOW, params: { sources: ['src-sf'] } });
    assert.deepEqual(some.rows.map((x) => x[0]), ['Salesforce'], 'only the chosen source is counted');
    assert.equal(rememberSourceCounts(home, 'acme-sb', some, new Date(NOW.getTime() - 5 * 86_400_000)), true);
    const h = sourceCountHistory(home, 'acme-sb', 60, NOW);
    assert.deepEqual(h.map((p) => [Boolean(p.partial), Object.keys(p.sources).length]), [[false, 4], [true, 1], [false, 4]], 'a run for chosen sources is a point for those sources only');
    h.splice(1, 1);
    assert.equal(h.length, 2, 'the run of 500 days ago is no longer kept');
    assert.deepEqual(Object.keys(h[1]!.sources['src-ad']!).sort(), ['accounts', 'disabled', 'name', 'uncorrelated', 'uncorrelatedActive']);
    assert.equal(h[1]!.sources['src-ad']!.name, 'Active Directory');
    assert.deepEqual(sourceCountHistory(home, 'acme-prod', 60, NOW), []);
    assert.ok(!readFileSync(join(home, 'source-counts.json'), 'utf8').includes('svc-backup'), 'numbers only, no account names');
  });
});

describe('the accounts behind a number', () => {
  it('lists the accounts of a source, narrowed to linked or not and active or disabled', async () => {
    const all = await accountsBehind(t, { sourceId: 'src-sf' });
    const un = await accountsBehind(t, { sourceId: 'src-ad', uncorrelated: true, disabled: false });
    const off = await accountsBehind(t, { sourceId: 'src-ad', uncorrelated: true, disabled: true });
    assert.equal(all.what, 'all accounts');
    assert.equal(un.what, 'uncorrelated and active accounts');
    assert.ok(un.rows.length > 0 && un.rows.every((r) => r.uncorrelated && !r.disabled));
    assert.ok(off.rows.every((r) => r.uncorrelated && r.disabled));
    assert.equal(un.rows.length + off.rows.length, un.read, 'ISC narrowed to uncorrelated; active and disabled are split here');
    assert.equal(un.source, 'Active Directory');
  });
});

describe('error notes in plain words', () => {
  it('never shows the method, path or status of a failed call', () => {
    const e = (status: number) => Object.assign(new Error(`GET /machine-accounts/v1 failed with HTTP ${status}: something`), { status });
    assert.equal(plainReason(e(403)), 'no permission');
    assert.equal(plainReason(e(404)), 'this tenant does not have it');
    for (const s of [400, 401, 404, 429, 500, 503]) assert.doesNotMatch(plainReason(e(s)), /GET|HTTP|\/v1/);
    assert.equal(plainReason(new Error('fetch failed')), 'ISC could not be reached');
  });
});
