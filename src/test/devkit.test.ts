import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkRule, explain, reviewSource, RULE_STARTERS, workflowLibrary } from '../core/devkit.js';
import { assertReadOnly, type Transport } from '../core/transport.js';

describe('developer toolkit', () => {
  it('explains a transform and a workflow, and says what is broken', () => {
    const t = explain(JSON.stringify({ name: 'x', type: 'lower', attributes: { input: { type: 'accountAttribute', attributes: { sourceName: 'HR', attributeName: 'mail' } } } }));
    assert.equal(t.kind, 'transform');
    assert.ok(t.kind === 'transform' && t.steps.length > 0);
    const w = explain(JSON.stringify({ name: 'w', definition: { start: 'A', steps: { A: { actionId: 'sp:send-email', type: 'action', nextStep: 'Gone' } } } }));
    assert.equal(w.kind, 'workflow');
    assert.ok(w.notes.some((n) => /"Gone", which does not exist/.test(n)));
    assert.ok(w.notes.some((n) => /No step ends/.test(n)));
    assert.throws(() => explain('{'), /not valid JSON/);
    assert.throws(() => explain('{"a":1}'), /does not look like/);
  });

  it('has a starter for each rule type, and no starter trips its own check', () => {
    assert.ok(RULE_STARTERS.length >= 19);
    assert.equal(new Set(RULE_STARTERS.map((r) => r.type)).size, RULE_STARTERS.length);
    for (const r of RULE_STARTERS) assert.deepEqual(checkRule(r.code, r.type).filter((f) => f.level === 'Fix'), [], r.type);
  });

  it('finds common mistakes in a rule', () => {
    const bad = 'String token = "abcdef123456";\nlog.info("token " + token);\nnew java.net.URL("https://x");\ntry { x(); } catch (Exception e) {}\n';
    const f = checkRule(bad, 'IdentityAttribute').map((x) => x.text).join('\n');
    assert.match(f, /may write a password, secret or token/);
    assert.match(f, /cannot reach files, databases or the network/);
    assert.match(f, /empty catch/);
    assert.match(f, /has no "return"/);
    assert.match(checkRule('return idn.getIdentityById("x");', 'BuildMap').map((x) => x.text).join('\n'), /no "idn" helper/);
    assert.match(checkRule('st.executeUpdate("DELETE FROM u WHERE id=" + id); return result;', 'JDBCProvision').map((x) => x.text).join('\n'), /prepared statement/);
  });

  it('reviews a source with reads only and never shows a secret', async () => {
    const seen: string[] = [];
    const t: Transport = {
      label: 't',
      request: async (r) => {
        assertReadOnly(r);
        seen.push(`${r.method} ${r.path}`);
        const data = r.path.endsWith('/schemas')
          ? [{ name: 'account', identityAttribute: 'id', attributes: [{ name: 'id' }, { name: 'mail' }] }]
          : r.path.endsWith('/provisioning-policies')
            ? []
            : r.path.endsWith('/correlation-config')
              ? { attributeAssignments: [{ property: 'attribute.email', value: 'email' }] }
              : { id: 'src1', name: 'HR API', type: 'Web Services', features: ['PROVISIONING'], connectorAttributes: { password: 'hunter2', connectionParameters: [{ operationType: 'Account Aggregation', uniqueNameForEndPoint: 'List', httpMethodType: 'GET', contextUrl: '/users?api_key=sekret', resMappingObj: {} }] } };
        return { status: 200, headers: {}, data };
      },
    };
    const o = await reviewSource(t, 'src1');
    const all = JSON.stringify(o);
    assert.ok(!all.includes('hunter2') && !all.includes('sekret'));
    const fixes = o.findings.filter((f) => f.level === 'Fix').map((f) => f.text).join('\n');
    assert.match(fixes, /no owner/);
    assert.match(fixes, /"email", which is not in the account schema/);
    assert.match(fixes, /no Test Connection operation/);
    assert.match(fixes, /no response mapping/);
    assert.match(fixes, /no create policy/);
    assert.ok(seen.every((s) => s.startsWith('GET ')));
    await assert.rejects(reviewSource(t, '../x'), /Pick a source/);
  });

  it('reads the workflow library and carries on when a part is refused', async () => {
    const t: Transport = {
      label: 't',
      request: async (r) => {
        assertReadOnly(r);
        if (r.path.endsWith('/operators')) throw Object.assign(new Error('no'), { status: 403 });
        return { status: 200, headers: {}, data: (r.query?.['offset'] ?? 0) === 0 ? [{ id: 'sp:x', name: 'X', formFields: [{ name: 'a', required: true }] }] : [] };
      },
    };
    const lib = await workflowLibrary(t);
    assert.equal(lib.items.length, 2);
    assert.match(lib.notes.join(), /operators could not be read \(no permission\)/);
  });
});
