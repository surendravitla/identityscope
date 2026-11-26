import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { HttpTransport } from '../core/http-transport.js';
import { COMPARE_KINDS, compareMaps, snapshot, textDifference } from '../core/compare.js';
import { CONFIG_LISTS, CONNECTOR_RULES, startMockIsc, type MockIsc } from './mock-isc.js';

describe('tenant comparison: text', () => {
  it('says where code first differs and how many lines', () => {
    assert.deepEqual(textDifference('script', 'a\nb\nreturn 1;', 'a\nB\nreturn 1;\n\n'), { path: 'script (line 2; 1 line differ; 3 lines)', a: 'b', b: 'B' });
    assert.equal(textDifference('s', 'a  \nb', 'a\nb').a, '(same apart from spacing)');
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
    for (const { kind, label } of COMPARE_KINDS) {
      const s = await snapshot(t, kind);
      assert.ok(s.size > 0, `${label} is empty`);
      assert.doesNotMatch(JSON.stringify([...s.values()]), /SHOULD-NEVER-LEAK/, label);
    }
    assert.deepEqual(mock.log.slice(before).filter((r) => r.method !== 'GET' && !r.path.includes('/search') && !r.path.includes('/oauth/token')), []);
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
      assert.match(rules.different[0]!.differences[0]!.path, /^script \(line 2; 1 line differ/);
      assert.deepEqual(compareMaps('identityAttributes', 'Identity attributes', a[1]!, b[1]!).onlyB, ['costCenter']);
      assert.deepEqual(compareMaps('ruleUsage', 'Where rules are used', a[2]!, b[2]!).onlyB, ['Cloud Cost Center']);
    } finally {
      CONNECTOR_RULES[0]!.sourceCode.script = script;
      CONFIG_LISTS['/identity-attributes/v1']!.pop();
    }
  });
});
