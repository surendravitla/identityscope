import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { HttpTransport } from '../core/http-transport.js';
import { credentialMap, credentialMapFrom } from '../core/lab/credential-map.js';
import { evaluate } from '../core/lab/jsonpath.js';
import { formatJavaDate, parseJavaDate } from '../core/lab/javadate.js';
import { readMappings, readTransforms, runOnPeople } from '../core/lab/transform-people.js';
import { TransformEngine } from '../core/lab/transforms.js';
import { renderTemplate } from '../core/lab/velocity.js';
import { startUiServer } from '../node/ui-server.js';
import { readHistory, allStepNames, replay, simulate, stepKey } from '../core/lab/workflows.js';
import { LEAVER_DEFINITION, SOURCES, WORKFLOWS, WORKFLOW_HISTORY, startMockIsc, type MockIsc } from './mock-isc.js';

const NOW = new Date('2026-11-20T12:00:00Z');
const engine = TransformEngine.fromList([{ name: 'Lower', type: 'lower', attributes: {} }], NOW);
type Tr = Record<string, unknown>;
const run = (tr: Tr, input = {}) => engine.run(tr, input);

describe('transform lab: documented examples', () => {
  const cases = JSON.parse(readFileSync(new URL('../../src/test/fixtures-transform-docs.json', import.meta.url), 'utf8')) as { file: string; transform: Tr; input: string; output: string; docIssue?: string }[];
  const findAcct = (t: unknown): Tr | null => {
    if (!t || typeof t !== 'object') return null;
    const o = t as Tr;
    if (o['type'] === 'accountAttribute') return o['attributes'] as Tr;
    for (const v of Object.values((o['attributes'] as Tr) ?? {})) {
      const r = findAcct(v);
      if (r) return r;
    }
    return null;
  };
  it('matches every SailPoint documentation example it can run offline', () => {
    let ok = 0;
    let iscOnly = 0;
    const wrong: string[] = [];
    for (const c of cases) {
      const acct = findAcct(c.transform);
      const input = acct ? { accounts: [{ source: String(acct['sourceName']), attributes: { [String(acct['attributeName'])]: c.input } }] } : { implicit: c.input };
      const r = engine.run(c.transform, input);
      const got = r.value === null ? 'null' : String(r.value);
      if (got === c.output) ok++;
      else if (c.docIssue) continue;
      else if (r.status === 'isc-only') iscOnly++;
      else wrong.push(`${c.file} ${JSON.stringify(c.input)} → want ${c.output}, got ${got} ${r.error ?? ''}`);
    }
    assert.deepEqual(wrong, []);
    assert.ok(cases.length >= 35, `only ${cases.length} cases`);
    assert.ok(ok >= 31, `${ok} matched`);
    assert.ok(iscOnly <= 3);
  });
});

describe('transform lab: engine', () => {
  it('runs Velocity in static values', () => {
    const r = run({ type: 'static', attributes: { t: 'Employee', value: '#if($t == "Employee")E#{else}C#end-$!missing-$missing' } });
    assert.equal(r.value, 'E--$missing');
    assert.equal(renderTemplate('$a.substring(0,1).toUpperCase()$b', { a: 'jo', b: 'X' }, NOW), 'JX');
    assert.equal(run({ type: 'static', attributes: { value: "$__dateTool.format('yyyy-MM-dd', $__dateTool.date) $__mathTool.add(2, 3)" } }).value, '2026-11-20 5');
  });
  it('handles conditional, firstValid, reference and split', () => {
    assert.equal(run({ type: 'conditional', attributes: { expression: '$d eq Sales', d: 'Sales', positiveCondition: 'yes', negativeCondition: 'no' } }).value, 'yes');
    assert.equal(run({ type: 'firstValid', attributes: { values: [{ type: 'accountAttribute', attributes: { sourceName: 'AD', attributeName: 'mail' } }, 'fallback'] } }, { accounts: [] }).value, 'fallback');
    assert.equal(run({ type: 'reference', attributes: { id: 'Lower' } }, { implicit: 'ABC' }).value, 'abc');
    assert.equal(run({ type: 'split', attributes: { delimiter: ',', index: 1 } }, { implicit: 'a,b' }).value, 'b');
  });
  it('does date maths in GMT like ISC', () => {
    assert.equal(run({ type: 'dateMath', attributes: { expression: 'now+1M/d', roundUp: false } }).value, '2026-12-20T00:00');
    assert.equal(run({ type: 'dateMath', attributes: { expression: '+3M' } }, { implicit: '2026-01-31T10:00:00.000Z' }).value, '2026-04-30T10:00');
    assert.equal(formatJavaDate(parseJavaDate('02/03/2025', 'MM/dd/yyyy')!, 'yyyyMMdd'), '20250203');
  });
  it('picks the account with accountAttribute and says what it assumed', () => {
    const r = run(
      { type: 'accountAttribute', attributes: { sourceName: 'AD', attributeName: 'mail' } },
      { accounts: [{ source: 'AD', created: '2025-01-01', attributes: { mail: 'new@x' } }, { source: 'AD', created: '2020-01-01', attributes: { mail: 'old@x' } }] },
    );
    assert.equal(r.value, 'old@x');
    assert.ok(r.trace.length > 0);
  });
  it('marks custom rules and uniqueness checks as only knowable in ISC', () => {
    assert.equal(run({ type: 'rule', attributes: { name: 'My Rule' } }).status, 'isc-only');
    assert.equal(run({ type: 'usernameGenerator', attributes: { fn: 'a', ln: 'b', patterns: ['$fn.$ln${uniqueCounter}'] } }).status, 'isc-only');
  });
});

describe('lab examples shown on the page', () => {
  const ex = new Function(readFileSync(new URL('../../ui/js/32-lab-examples.js', import.meta.url), 'utf8') + '; return { TRANSFORM_EXAMPLES, WORKFLOW_EXAMPLES, TRIGGER_SAMPLES };')() as {
    TRANSFORM_EXAMPLES: { title: string; transform: Tr; implicit?: string; identity?: Tr; accounts?: never[]; drafts?: never[] }[];
    WORKFLOW_EXAMPLES: { title: string; definition: Parameters<typeof simulate>[0]; trigger: number; mocks: Record<string, unknown> }[];
    TRIGGER_SAMPLES: { input: unknown }[];
  };
  it('every transform example works offline and gives the value its help text describes', () => {
    const want: Record<string, string> = {
      'Account attribute from one source': 'FIN',
      'Pick one of several accounts': 'jose.garcia@acme.com',
      'Use another transform (reference)': 'garcianunez',
      'Chain of transforms: email from names': 'jose.garcianunez@acme.com',
      'Lifecycle state from HR dates': 'active',
      'Lookup table with a default': 'Finance',
      'Conditional on an account value': 'C',
      'First value that exists': 'jose.garcia@acme.com',
    };
    for (const x of ex.TRANSFORM_EXAMPLES) {
      const r = TransformEngine.fromList(x.drafts ?? [], NOW).run(x.transform, { implicit: x.implicit, identity: x.identity, accounts: x.accounts });
      assert.equal(r.status, 'ok', `${x.title}: ${r.error ?? ''}`);
      assert.equal(r.value, want[x.title], x.title);
    }
  });
  it('every workflow example runs to its end in the simulator', () => {
    for (const x of ex.WORKFLOW_EXAMPLES) {
      const r = simulate(x.definition, ex.TRIGGER_SAMPLES[x.trigger]!.input, { mocks: x.mocks, now: NOW });
      assert.equal(r.outcome, 'success', x.title);
      assert.deepEqual(r.warnings, [], x.title);
      assert.ok(!r.steps.some((s) => s.warning), x.title);
    }
  });
});

describe('workflow lab', () => {
  it('evaluates JSONPath', () => {
    assert.deepEqual(evaluate('$.a[*].b', { a: [{ b: 1 }, { b: 2 }] }), [1, 2]);
    assert.equal(evaluate('$.a.length()', { a: [1, 2, 3] }), 3);
    assert.equal(stepKey('HTTP Request'), 'hTTPRequest');
  });
  it('simulates a leaver run without calling anything', () => {
    const r = simulate(LEAVER_DEFINITION, { identity: { id: 'id1', name: 'alice' }, changes: [{ attribute: 'cloudLifecycleState', newValue: 'inactive' }] }, { now: NOW });
    assert.equal(r.outcome, 'success');
    assert.deepEqual(r.path, ['Get Identity', 'Define Variable', 'Is Leaver', 'HTTP Request', 'End Step - Success']);
    const http = r.steps.find((s) => s.step === 'HTTP Request')!;
    assert.match(JSON.stringify(http), /Leaver alice \(ali\)/);
    assert.doesNotMatch(JSON.stringify(r), /SHOULD-NEVER-LEAK/);
  });
  it('takes the default branch when the condition is false', () => {
    const r = simulate(LEAVER_DEFINITION, { identity: { id: 'id1', name: 'bob' }, changes: [{ attribute: 'department', newValue: 'IT' }] }, { now: NOW });
    assert.deepEqual(r.path, ['Get Identity', 'Define Variable', 'Is Leaver', 'End Step - Success']);
  });
  it('replays recorded runs and finds the same path', () => {
    for (const id of ['run-1', 'run-2']) {
      const rec = readHistory(WORKFLOW_HISTORY[id], allStepNames(LEAVER_DEFINITION));
      const r = replay(LEAVER_DEFINITION, rec, id, { now: NOW });
      assert.equal(r.same, true, `${id}: ${r.divergence ?? ''}`);
    }
  });
});

describe('credential map', () => {
  it('lists every use without keeping any secret', () => {
    const m = credentialMapFrom(WORKFLOWS as Tr[], SOURCES as Tr[], 'acme-prod.api.identitynow.com');
    const text = JSON.stringify(m);
    assert.doesNotMatch(text, /SHOULD-NEVER-LEAK/);
    const sn = m.uses.filter((u) => u.target === 'acme.service-now.com');
    assert.equal(sn.length, 2);
    assert.ok(sn.some((u) => u.parameterStorage));
    assert.ok(sn.some((u) => u.hasSecret && u.flags.some((f) => /typed into/i.test(f))));
    assert.ok(m.uses.some((u) => u.flags.some((f) => /another ISC tenant/i.test(f))));
    assert.ok(m.uses.some((u) => u.where === 'Source' && u.clientId === 'sf-client-1' && u.hasSecret));
  });
});

describe('transform lab against the simulated tenant', () => {
  let mock: MockIsc;
  let t: HttpTransport;
  before(async () => {
    mock = await startMockIsc();
    t = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
  });
  after(() => mock.close());

  it('reads mappings and checks one against what ISC holds', async () => {
    const maps = await readMappings(t);
    const email = maps.find((m) => m.attribute === 'email')!;
    assert.ok(email);
    const r = await runOnPeople(t, { transform: email.transformDefinition, transforms: await readTransforms(t), attribute: 'email', count: 50, now: NOW });
    const alice = r.rows.find((x) => /alice/i.test(x.person));
    assert.ok(alice, JSON.stringify(r.rows.map((x) => x.person)));
    assert.equal(alice!.result, 'alice@example.com');
    assert.equal(alice!.same, true);
  });
  it('serves the labs through the local screen, reads only and never shows a secret', async () => {
    const home = mkdtempSync(join(tmpdir(), 'lab-h-'));
    const ui = await startUiServer({ reportsDir: mkdtempSync(join(tmpdir(), 'lab-r-')), home, version: '9.9.9', now: () => NOW, env: { ISC_BASE_URL: mock.url, ISC_CLIENT_ID: 'test-client', ISC_CLIENT_SECRET: 'test-secret' } });
    const base = ui.url.split('/#')[0]!;
    const call = async (path: string, method = 'GET', body?: unknown) => {
      const res = await fetch(base + path, { method, headers: { 'x-isc-reports-key': ui.token, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
      const text = await res.text();
      assert.doesNotMatch(text, /SHOULD-NEVER-LEAK/, path);
      return { status: res.status, data: JSON.parse(text) as Record<string, any> };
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
      // offline, before connecting
      const off = await call('/api/lab/transform/run', 'POST', { transform: { type: 'upper', attributes: {} }, input: { implicit: 'ab' }, cases: [{ name: 'x', input: { implicit: 'q' }, expected: 'Q' }] });
      assert.equal(off.data['result'].value, 'AB');
      assert.equal(off.data['cases'][0].pass, true);
      assert.equal((await call('/api/connect', 'POST', { useSaved: true })).status, 200);
      const before = mock.log.length;
      const tr = (await call('/api/lab/transforms')).data;
      assert.ok(tr['mappings'].some((m: { attribute: string }) => m.attribute === 'email'));
      const ref = await call('/api/lab/transform/run', 'POST', { transform: { type: 'reference', attributes: { id: 'Department Lookup' } }, input: { implicit: 'IT' } });
      assert.equal(ref.data['result'].value, 'Information Technology');
      const drafted = await call('/api/lab/transform/run', 'POST', { transform: { type: 'reference', attributes: { id: 'Department Lookup' } }, input: { implicit: 'IT' }, transforms: [{ name: 'Department Lookup', type: 'lookup', attributes: { table: { IT: 'Tech (draft)' } } }] });
      assert.equal(drafted.data['result'].value, 'Tech (draft)', 'a draft overrides the saved transform of the same name');
      assert.equal((await call('/api/lab/transform/run', 'POST', { transform: { type: 'upper' }, transforms: [{ type: 'lower' }] })).status, 400);
      const wfs = (await call('/api/lab/workflows')).data as unknown as Record<string, any>[];
      assert.equal(wfs.length, 2);
      assert.equal(wfs[0]!['definition'].steps['HTTP Request'].attributes.oAuthClientSecret, undefined);
      const sim = (await call('/api/lab/workflow/simulate', 'POST', { definition: wfs[0]!['definition'], trigger: { identity: { id: 'x', name: 'zed' }, changes: [{ attribute: 'cloudLifecycleState', newValue: 'inactive' }] } })).data;
      assert.equal(sim['outcome'], 'success');
      const rep = await done((await call('/api/lab/workflow/replay', 'POST', { workflowId: 'wf-1', count: 10 })).data['job']);
      assert.equal(rep['state'], 'done', String(rep['error']));
      assert.equal(rep['extra'].total, 2);
      assert.equal(rep['extra'].same, 2);
      assert.ok(rep['extra'].notes.some((n: string) => /90 days/.test(n)));
      const draft = structuredClone(wfs[0]!['definition']);
      draft.steps['Is Leaver'].choiceList[0].variableB = 'terminated';
      const rep2 = await done((await call('/api/lab/workflow/replay', 'POST', { workflowId: 'wf-1', definition: draft })).data['job']);
      assert.equal(rep2['extra'].same, 1);
      const cm = await done((await call('/api/lab/credentials/run', 'POST', {})).data['job']);
      assert.equal(cm['state'], 'done', String(cm['error']));
      const ppl = await done((await call('/api/lab/transform/people', 'POST', { transform: { type: 'accountAttribute', attributes: { sourceName: 'Workday', attributeName: 'EMAIL' } }, attribute: 'email', count: 50 })).data['job']);
      assert.equal(ppl['state'], 'done', String(ppl['error']));
      assert.ok(ppl['extra'].summary.same > 0);
      assert.equal((await call('/api/lab/tests', 'POST', { transform: 'Upper', cases: [{ name: 'a', implicit: 'x', expected: 'X' }] })).status, 200);
      assert.deepEqual(Object.keys((await call('/api/lab/tests')).data), ['Upper']);
      const writes = mock.log.slice(before).filter((r) => r.method !== 'GET' && !r.path.includes('/search') && !r.path.includes('/oauth/token'));
      assert.deepEqual(writes, []);
    } finally {
      await ui.close();
    }
  });
  it('maps credentials from the tenant with reads only', async () => {
    const m = await credentialMap(t, 'acme-prod.api.identitynow.com');
    assert.ok(m.uses.length >= 4);
    assert.ok(mock.log.every((r) => r.method === 'GET' || r.path.includes('/search') || r.path.includes('/oauth/token')));
  });
});
