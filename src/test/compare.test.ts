import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { HttpTransport } from '../core/http-transport.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportCloudRules } from '../core/cloud-rules.js';
import { COMPARE_KINDS, compareMaps, snapshot, textDifference } from '../core/compare.js';
import { assertReadOnly } from '../core/transport.js';
import { takeSnapshot } from '../node/changes.js';
import { startUiServer } from '../node/ui-server.js';
import { CONFIG_LISTS, CONNECTOR_RULES, SP_CONFIG, startMockIsc, type MockIsc } from './mock-isc.js';

describe('tenant comparison: text', () => {
  it('says where code first differs and how many lines', () => {
    assert.deepEqual(textDifference('script', 'a\nb\nreturn 1;', 'a\nB\nreturn 1;\n\n'), { path: 'script (from line 2: 1 line only in the first, 1 only in the second; 3 vs 3 lines)', a: 'b', b: 'B' });
    assert.equal(textDifference('s', 'a  \nb', 'a\nb').a, '(same apart from spacing)');
  });
});

describe('cloud rule export guard', () => {
  const ok = { method: 'POST' as const, path: '/sp-config/v1/export', body: { description: 'x', includeTypes: ['RULE'] }, exportJob: true };
  it('allows only an export of cloud rules, and only when asked for', () => {
    assert.doesNotThrow(() => assertReadOnly(ok));
    assert.throws(() => assertReadOnly({ ...ok, exportJob: undefined }), /Refusing/);
    assert.throws(() => assertReadOnly({ ...ok, body: { description: 'x', includeTypes: ['RULE', 'SOURCE'] } }), /Refusing/);
    assert.throws(() => assertReadOnly({ ...ok, body: { description: 'x', includeTypes: ['CONNECTOR_RULE'] } }), /Refusing/);
    assert.throws(() => assertReadOnly({ ...ok, body: { description: 'x', includeTypes: ['RULE'], objectOptions: {} } }), /Refusing/);
    assert.throws(() => assertReadOnly({ ...ok, path: '/sp-config/v1/import' }), /Refusing/);
    assert.throws(() => assertReadOnly({ ...ok, diagnostic: true, exportJob: undefined }), /Refusing/);
    assert.doesNotThrow(() => assertReadOnly({ method: 'GET', path: '/sp-config/v1/export/abc-1/download' }));
  });
});

describe('tenant comparison against the simulated tenant', () => {
  let mock: MockIsc;
  let t: HttpTransport;
  before(async () => {
    mock = await startMockIsc();
    t = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
  });
  after(() => mock.close());

  it('reads every kind with reads only and hides secrets', async () => {
    const before = mock.log.length;
    for (const { kind, label } of COMPARE_KINDS.filter((k) => !k.optIn)) {
      const s = await snapshot(t, kind);
      assert.ok(s.size > 0, `${label} is empty`);
      assert.doesNotMatch(JSON.stringify([...s.values()]), /SHOULD-NEVER-LEAK/, label);
    }
    assert.deepEqual(mock.log.slice(before).filter((r) => r.method !== 'GET' && !r.path.includes('/search') && !r.path.includes('/oauth/token')), []);
  });

  it('reads cloud rule code with one export job of rules', async () => {
    SP_CONFIG.started.length = 0;
    const rules = await exportCloudRules(t, { sleep: async () => {} });
    assert.deepEqual(SP_CONFIG.started, [{ description: 'IdentityScope: compare cloud rules (reads only)', includeTypes: ['RULE'] }]);
    assert.deepEqual([...rules.keys()].sort(), ['AD Before Provisioning', 'Cloud Promote Department']);
    assert.match(String(rules.get('Cloud Promote Department')!.script), /DEPT/);
    assert.doesNotMatch(JSON.stringify([...rules.values()]), /sig-/, 'signatures of the tenant copy are not compared');
  });

  it('the comparison, change history and drift never start the export unless asked', async () => {
    SP_CONFIG.started.length = 0;
    for (const { kind } of COMPARE_KINDS.filter((k) => !k.optIn)) await snapshot(t, kind);
    await takeSnapshot(t, 'acme', new Date());
    assert.equal(SP_CONFIG.started.length, 0);
    const home = mkdtempSync(join(tmpdir(), 'cmp-h-'));
    const ui = await startUiServer({ reportsDir: mkdtempSync(join(tmpdir(), 'cmp-r-')), home, version: '9.9.9', env: { ISC_BASE_URL: mock.url, ISC_CLIENT_ID: 'test-client', ISC_CLIENT_SECRET: 'test-secret' } });
    const other = await startMockIsc();
    const base = ui.url.split('/#')[0]!;
    const call = async (path: string, method = 'GET', body?: unknown) => {
      const res = await fetch(base + path, { method, headers: { 'x-isc-reports-key': ui.token, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, data: (await res.json()) as Record<string, any> };
    };
    const done = async (job: string) => {
      for (let i = 0; i < 600; i++) {
        const s = (await call(`/api/jobs/${job}`)).data;
        if (s['state'] !== 'running') return s;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error('job did not finish');
    };
    try {
      await call('/api/connect', 'POST', { useSaved: true });
      assert.ok(!(await call('/api/compare')).data['kinds'].some((k: { kind: string }) => k.kind === 'cloudRules'));
      const cc = await call('/api/compare/connect', 'POST', { baseUrl: other.url, clientId: 'test-client', clientSecret: 'test-secret' });
      assert.equal(cc.status, 200, JSON.stringify(cc.data));
      const plain = await done((await call('/api/compare/run', 'POST', { kinds: ['transforms'] })).data['job']);
      assert.deepEqual(plain['extra'].kinds.map((k: { kind: string }) => k.kind), ['transforms']);
      assert.equal(SP_CONFIG.started.length, 0);
      const withCode = await done((await call('/api/compare/run', 'POST', { kinds: [], cloudRuleCode: true })).data['job']);
      assert.equal(withCode['state'], 'done', String(withCode['error']));
      const k = withCode['extra'].kinds[0];
      assert.deepEqual([k.kind, k.same, k.error], ['cloudRules', 2, undefined]);
      assert.equal(SP_CONFIG.started.length, 2, 'one export per tenant');
    } finally {
      await ui.close();
      await other.close();
    }
  });

  it('lists where every rule is used, cloud and connector', async () => {
    const s = await snapshot(t, 'ruleUsage');
    assert.deepEqual(s.get('AD Before Provisioning'), { usedBy: ['Source Active Directory: beforeProvisioningRule'] });
    assert.deepEqual(s.get('AD After Create'), { usedBy: ['Source Active Directory: nativeRules'] });
    assert.deepEqual(s.get('Cloud Promote Department'), { usedBy: ['Identity attribute department'] });
  });

  it('compares lifecycle states by access profile and source names, not IDs', async () => {
    const s = await snapshot(t, 'lifecycleStates');
    assert.deepEqual((s.get('Employees / active') as Record<string, unknown>)['accountActions'], [{ action: 'ENABLE', sources: ['Active Directory'] }]);
  });

  it('finds a changed connector rule, a new identity attribute and a rule used only in one tenant', async () => {
    const kinds = ['connectorRules', 'identityAttributes', 'ruleUsage'] as const;
    const a = await Promise.all(kinds.map((k) => snapshot(t, k)));
    const script = CONNECTOR_RULES[0]!.sourceCode.script;
    CONNECTOR_RULES[0]!.sourceCode.script = script.replace('created ', 'made ');
    CONFIG_LISTS['/identity-attributes/v1']!.push({ name: 'costCenter', displayName: 'Cost center', type: 'string', sources: [{ type: 'rule', properties: { ruleName: 'Cloud Cost Center' } }] });
    try {
      const b = await Promise.all(kinds.map((k) => snapshot(t, k)));
      const rules = compareMaps('connectorRules', 'Connector rules', a[0]!, b[0]!);
      assert.equal(rules.different.length, 1);
      assert.match(rules.different[0]!.differences[0]!.path, /^script \(from line 2: 1 line only in the first, 1 only in the second/);
      assert.deepEqual(compareMaps('identityAttributes', 'Identity attributes', a[1]!, b[1]!).onlyB, ['costCenter']);
      assert.deepEqual(compareMaps('ruleUsage', 'Where rules are used', a[2]!, b[2]!).onlyB, ['Cloud Cost Center']);
    } finally {
      CONNECTOR_RULES[0]!.sourceCode.script = script;
      CONFIG_LISTS['/identity-attributes/v1']!.pop();
    }
  });
});
