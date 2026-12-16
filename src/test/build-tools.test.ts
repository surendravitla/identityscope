import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { HttpTransport } from '../core/http-transport.js';
import { policyPreview, previewFields } from '../core/lab/policy-preview.js';
import { impactFrom, referencesIn, transformImpact } from '../core/lab/transform-impact.js';
import { failureOf, httpStepsOf, normalizeError, workflowHealth } from '../core/lab/workflow-health.js';
import { startUiServer } from '../node/ui-server.js';
import { startMockIsc, type MockIsc } from './mock-isc.js';

const NOW = new Date();

describe('transform impact (pure)', () => {
  const transforms = [
    { id: 't1', name: 'Clean', type: 'trim', attributes: {} },
    { id: 't2', name: 'Build Email', type: 'static', attributes: { a: { type: 'reference', attributes: { id: 'Clean' } }, value: '$a@x.com' } },
    { id: 't3', name: 'Orphan', type: 'lower', attributes: {} },
  ];
  it('follows chains of references and finds unused transforms', () => {
    const r = impactFrom(
      transforms,
      [
        { kind: 'Identity profile', where: 'Employees', detail: 'email', def: { type: 'reference', attributes: { id: 'Build Email' } }, profileId: 'p1' },
        { kind: 'Provisioning policy', where: 'AD (CREATE)', detail: 'mail', def: { type: 'reference', attributes: { id: 't2' } }, sourceId: 's1' },
      ],
      new Map([['p1', 120]]),
    );
    const clean = r.transforms.find((x) => x.name === 'Clean')!;
    assert.deepEqual(clean.uses.map((u) => `${u.kind}|${u.where}|${u.via.join('>')}`), ['Transform|Build Email|', 'Identity profile|Employees|Build Email', 'Provisioning policy|AD (CREATE)|Build Email']);
    assert.equal(clean.direct, 1);
    assert.equal(clean.people, 120);
    assert.deepEqual(r.unused, ['Orphan']);
    assert.deepEqual([...referencesIn([{ x: { type: 'reference', attributes: { id: 'A' } } }])], ['A']);
  });
});

describe('policy preview (pure)', () => {
  it('works out fields, hides passwords and warns about empty required fields', () => {
    const r = previewFields(
      {
        usageType: 'CREATE',
        fields: [
          { name: 'login', transform: { type: 'static', attributes: { f: { type: 'identityAttribute', attributes: { name: 'firstname' } }, value: '$f.toLowerCase()' } }, isRequired: true },
          { name: 'mail', transform: { type: 'identityAttribute', attributes: { name: 'email' } }, isRequired: true },
          { name: 'userPassword', transform: { type: 'static', attributes: { value: 'Secret1!' } } },
          { name: 'notes' },
        ],
      },
      { identity: { firstname: 'Ana' } },
      [],
      NOW,
    );
    assert.deepEqual(r.fields.map((f) => [f.field, f.value ?? null, f.status]), [['login', 'ana', 'ok'], ['mail', null, 'ok'], ['userPassword', null, 'hidden'], ['notes', null, 'none']]);
    assert.ok(r.warnings.some((w) => /"mail" is required/.test(w)));
    assert.doesNotMatch(JSON.stringify(r), /Secret1!/);
  });
});

describe('workflow health (pure)', () => {
  it('groups the same error with different IDs and numbers', () => {
    const a = normalizeError('HTTP 401 Unauthorized: token for "isc-client-x" rejected (request 88421) at 2026-11-20T10:00:00Z');
    const b = normalizeError('HTTP 401 Unauthorized: token for "other" rejected (request 1234) at 2026-11-21T11:00:00Z');
    assert.equal(a, b);
    assert.match(a, /^HTTP 401 Unauthorized/);
    assert.deepEqual(failureOf({ history: [{ type: 'ActivityTaskFailed', attributes: { displayName: 'Send', error: 'boom' } }] }), { step: 'Send', message: 'boom' });
  });
});

describe('build tools against the simulated tenant', () => {
  let mock: MockIsc;
  let t: HttpTransport;
  before(async () => {
    mock = await startMockIsc();
    t = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
  });
  after(() => mock.close());

  it('finds every use of a transform, including in provisioning policies', async () => {
    const o = await transformImpact(t);
    const dl = o.transforms.find((x) => x.name === 'Department Lookup')!;
    assert.ok(dl.uses.some((u) => u.kind === 'Identity profile' && u.detail === 'department'));
    assert.ok(dl.uses.some((u) => u.kind === 'Transform' && u.where === 'Email Lower'));
    assert.ok(dl.uses.some((u) => u.kind === 'Provisioning policy' && u.detail === 'department' && u.via.join() === 'Email Lower'));
    assert.ok((dl.people ?? 0) > 0);
    assert.ok(o.unused.includes('Unused Trim'));
    assert.ok(o.policiesRead >= 2);
  });
  it('previews an account create policy for an identity', async () => {
    const o = await policyPreview(t, { sourceId: 'src-ad', person: 'alice', now: NOW });
    assert.equal(o.person?.name, 'Alice Ng');
    const v = Object.fromEntries(o.fields.map((f) => [f.field, f]));
    assert.equal(v['sAMAccountName']!.value, 'alice');
    assert.equal(v['mail']!.value, 'alice@example.com');
    assert.equal(v['distinguishedName']!.value, 'CN=Alice Ng,OU=Users,DC=acme,DC=com');
    assert.equal(v['password']!.status, 'hidden');
    assert.equal(v['description']!.status, 'none');
    assert.ok(o.warnings.some((w) => /already has an account/.test(w)));
    const none = await policyPreview(t, { sourceId: 'src-ad', person: 'nobody-here', now: NOW });
    assert.equal(none.person, null);
  });
  it('counts the HTTP Request steps of a workflow and where they call, without the rest of the address', () => {
    const wf = {
      definition: {
        steps: {
          'Get Identity': { actionId: 'sp:get-identity', attributes: {} },
          'Open ticket': { actionId: 'sp:http', attributes: { url: 'https://acme.service-now.com/api/now/table/task?token=abc' } },
          Loop: { actionId: 'sp:loop:iterator', attributes: { steps: { Notify: { actionId: 'sp:http', attributes: { 'url.$': '$.trigger.callback' } }, Again: { actionId: 'sp:http', attributes: { url: 'https://acme.service-now.com/other' } } } } },
        },
      },
    };
    assert.deepEqual(httpStepsOf(wf), { steps: 3, targets: ['(set at run time)', 'acme.service-now.com'] });
    assert.deepEqual(httpStepsOf({ definition: { steps: { A: { actionId: 'sp:send-email', attributes: {} } } } }), { steps: 0, targets: [] });
    assert.deepEqual(httpStepsOf({}), { steps: 0, targets: [] });
  });
  it('shows workflow failure trends and groups causes', async () => {
    const o = await workflowHealth(t, { days: 30, now: NOW });
    const wf2 = o.workflows.find((w) => w.id === 'wf-2')!;
    assert.equal(wf2.runs, 3);
    assert.equal(wf2.rate, 100);
    assert.ok(wf2.flags.includes('Fails every run'));
    const c = o.causes.find((x) => x.workflow === 'Old test flow')!;
    assert.equal(c.runs, 3);
    assert.equal(c.step, 'Call ISC');
    assert.equal(o.totals.historiesMissing, 1);
    const http = o.workflows.filter((w) => w.httpSteps > 0);
    assert.equal(o.totals.withHttp, http.length);
    assert.equal(o.notes.some((n) => /have an HTTP Request step/.test(n)), http.length > 0);
  });

  it('serves drift, impact, preview and health through the local screen with reads only', async () => {
    const home = mkdtempSync(join(tmpdir(), 'bt-h-'));
    const ui = await startUiServer({ reportsDir: mkdtempSync(join(tmpdir(), 'bt-r-')), home, version: '9.9.9', env: { ISC_BASE_URL: mock.url, ISC_CLIENT_ID: 'test-client', ISC_CLIENT_SECRET: 'test-secret' } });
    const base = ui.url.split('/#')[0]!;
    const call = async (path: string, method = 'GET', body?: unknown) => {
      const res = await fetch(base + path, { method, headers: { 'x-isc-reports-key': ui.token, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
      const text = await res.text();
      assert.doesNotMatch(text, /SHOULD-NEVER-LEAK/, path);
      return { status: res.status, data: JSON.parse(text) as Record<string, any> };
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
      const before = mock.log.length;
      assert.equal((await call('/api/build/drift/run', 'POST', {})).status, 400);
      const snap = await done((await call('/api/changes/snapshot', 'POST', {})).data['job']);
      assert.equal(snap['state'], 'done');
      const day = snap['extra'].day as string;
      const ok = await call('/api/build/drift/baseline', 'POST', { day, note: 'Release 12' });
      assert.equal(ok.data['baseline'].note, 'Release 12');
      assert.equal((await call('/api/build/drift')).data['baseline'].day, day);
      const d1 = await done((await call('/api/build/drift/run', 'POST', {})).data['job']);
      assert.equal(d1['state'], 'done', String(d1['error']));
      assert.deepEqual([d1['extra'].totals.added, d1['extra'].totals.removed, d1['extra'].totals.changed], [0, 0, 0]);
      // a change in the tenant after the baseline shows as drift
      const { TRANSFORMS } = await import('./mock-isc.js');
      TRANSFORMS.push({ id: 'tr-9', name: 'Hotfix', type: 'upper', internal: false, attributes: {} });
      try {
        const d2 = await done((await call('/api/build/drift/run', 'POST', {})).data['job']);
        assert.equal(d2['extra'].totals.added, 1);
        assert.ok((d2['result'].rows as unknown[][]).some((r) => r[2] === 'Hotfix'));
      } finally {
        TRANSFORMS.pop();
      }
      const im = await done((await call('/api/build/impact/run', 'POST', {})).data['job']);
      assert.equal(im['state'], 'done', String(im['error']));
      const srcs = (await call('/api/build/sources')).data as unknown as { id: string }[];
      assert.ok(srcs.some((s) => s.id === 'src-ad'));
      const pp = await done((await call('/api/build/policy/run', 'POST', { sourceId: 'src-ad', person: 'carl' })).data['job']);
      assert.equal(pp['state'], 'done', String(pp['error']));
      assert.equal(pp['extra'].person.name, 'Carl Diaz');
      const wh = await done((await call('/api/build/health/run', 'POST', { days: 30 })).data['job']);
      assert.equal(wh['state'], 'done', String(wh['error']));
      assert.equal((await call('/api/build/drift/baseline', 'POST', { day: '' })).data['baseline'], null);
      const writes = mock.log.slice(before).filter((r) => r.method !== 'GET' && !r.path.includes('/search') && !r.path.includes('/oauth/token'));
      assert.deepEqual(writes, []);
    } finally {
      await ui.close();
    }
  });
});
