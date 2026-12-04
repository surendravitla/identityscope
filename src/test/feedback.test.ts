import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { HttpTransport } from '../core/http-transport.js';
import { recordedSteps } from '../core/lab/workflows.js';
import { addFlagged, nameMatcher, nonHumanIdentities, unclassifiedAccounts } from '../core/non-human.js';
import { provisioningRetries, subjectOf, workflowRetries } from '../core/retries.js';
import type { Request, Response, Transport } from '../core/transport.js';
import { forgetSaved, whatIsSaved } from '../node/forget.js';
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
      ['sql_agent', 'Never used to sign in interactively; Named like other machine accounts'],
      ['svc_sql', 'Never used to sign in interactively; Named like other machine accounts'],
    ]);
    assert.deepEqual(u.found.filter((f) => f.how === 'Named like one').map((f) => [f.account, f.identity, f.disabled]), [
      ['batch-payroll', 'not linked', true],
      ['svc_sql', 'not linked', false],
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
