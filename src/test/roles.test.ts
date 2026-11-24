import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { HttpTransport } from '../core/http-transport.js';
import { compareRoles, criteriaProblems, describeCriteria, evaluateCriteria, getRole, roleImpact, type Criteria } from '../core/roles.js';
import { FILLER_COUNT, startMockIsc, type MockIsc } from './mock-isc.js';

let mock: MockIsc;
let t: HttpTransport;
before(async () => {
  mock = await startMockIsc();
  t = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
});
after(() => mock.close());

const dept = (v: string, op = 'EQUALS'): Criteria => ({ operation: op, key: { type: 'IDENTITY', property: 'attribute.department' }, stringValue: v });

describe('role criteria', () => {
  it('evaluates identity attributes, entitlements and account attributes like ISC, ignoring case', () => {
    const who = { id: 'x', attributes: { department: 'Finance', location: 'NYC' }, access: [{ type: 'ENTITLEMENT', source: { id: 's1' }, attribute: 'memberOf', value: 'CN=Admins' }] };
    assert.equal(evaluateCriteria(dept('finance'), who), true);
    assert.equal(evaluateCriteria(dept('Fin', 'STARTS_WITH'), who), true);
    assert.equal(evaluateCriteria(dept('Sales', 'NOT_EQUALS'), who), true);
    assert.equal(evaluateCriteria({ operation: 'NOT_EQUALS', key: { type: 'IDENTITY', property: 'attribute.missing' }, stringValue: 'a' }, who), true, 'an empty attribute is not equal to a value');
    const ent: Criteria = { operation: 'EQUALS', key: { type: 'ENTITLEMENT', property: 'attribute.memberOf', sourceId: 's1' }, stringValue: 'cn=admins' };
    assert.equal(evaluateCriteria(ent, who), true);
    assert.equal(evaluateCriteria({ ...ent, key: { ...ent.key!, sourceId: 's2' } }, who), false, 'the source must match');
    const both: Criteria = { operation: 'AND', children: [dept('Finance'), { operation: 'OR', children: [ent, dept('x')] }] };
    assert.equal(evaluateCriteria(both, who), true);
    const acc: Criteria = { operation: 'CONTAINS', key: { type: 'ACCOUNT', property: 'attribute.title', sourceId: 's1' }, stringValue: 'manager' };
    const accounts = new Map([['x', new Map([['s1', [{ attributes: { title: 'Senior Manager' } }]]])]]);
    assert.equal(evaluateCriteria(acc, who, accounts), true);
    assert.equal(evaluateCriteria(acc, who, new Map()), false);
  });

  it('describes criteria in words and finds incomplete ones', () => {
    const c: Criteria = { operation: 'OR', children: [{ operation: 'AND', children: [dept('Finance'), { operation: 'EQUALS', key: { type: 'ENTITLEMENT', property: 'attribute.memberOf', sourceId: 's1' }, stringValue: 'CN=VPN' }] }, dept('Audit')] };
    assert.equal(describeCriteria(c, new Map([['s1', 'Active Directory']])), '(department is "Finance" AND Active Directory entitlement memberOf is "CN=VPN") OR department is "Audit"');
    assert.deepEqual(criteriaProblems(c), []);
    assert.deepEqual(criteriaProblems({ operation: 'AND', children: [] }), ['criteria: an AND group needs at least one condition']);
    assert.match(criteriaProblems({ operation: 'EQUALS', key: { type: 'ACCOUNT', property: 'attribute.title' }, stringValue: 'x' }).join(), /sourceId: required for ACCOUNT/);
  });
});

describe('role tools against a simulated tenant', () => {
  it('reads a role with its criteria in words', async () => {
    const r = await getRole(t, 'r-fin');
    assert.equal(r.criteriaText, 'department is "Finance"');
    assert.deepEqual(r.accessProfiles.map((a) => a.name), ['Finance Apps']);
    await assert.rejects(getRole(t, 'bad id!'), /Invalid role ID/);
  });

  it('compares roles: shared and different access, similarity and members', async () => {
    const c = await compareRoles(t, ['r-fin', 'r-ops']);
    assert.deepEqual(c.items.map((x) => [x.type, x.name, x.inRole]), [
      ['Entitlement', 'VPN Users', [true, true]],
      ['Access profile', 'Finance Apps', [true, false]],
      ['Access profile', 'VPN', [false, true]],
      ['Entitlement', 'SF User', [true, false]],
    ]);
    assert.deepEqual(c.items[0]!.via, ['directly', 'VPN'], 'how each role grants it');
    assert.equal(c.similarity, 0.5);
    assert.deepEqual(c.members, { inAll: 0, only: [1, 0] });
    assert.deepEqual(c.roles.map((r) => [r.name, r.members, r.effectiveEntitlements]), [['Finance', 1, 2], ['Operations', 0, 1]]);
    assert.deepEqual(c.table.columns.map((x) => x.label), ['Type', 'Access', 'Source', 'Finance', 'Operations', 'In every role', 'Granted through']);
    await assert.rejects(compareRoles(t, ['r-fin']), /at least two/);
  });

  it('previews who would gain and lose a role when its criteria change', async () => {
    const r = await roleImpact(t, { roleId: 'r-fin', criteria: { operation: 'OR', children: [dept('Sales')] } });
    assert.equal(r.role?.currentCriteria, 'department is "Finance"');
    assert.equal(r.newCriteria, 'department is "Sales"');
    assert.deepEqual(r.people.map((p) => [p.change, p.name]), [['lose', 'Alice Ng'], ['gain', 'Carl Diaz'], ['gain', 'Eve Ward']]);
    assert.deepEqual([r.holdersNow, r.matchNew, r.gain, r.lose, r.keepOther], [1, 2, 2, 1, 0]);
    assert.equal(r.identitiesChecked, FILLER_COUNT + 4);
    assert.equal(r.table.rows[0]![0], 'Would lose the role');
    assert.deepEqual(r.conditions.map((c) => [c.text, c.matches]), [['department is "Sales"', 2]]);
    assert.equal(r.conditions[0]!.withValue, FILLER_COUNT + 4);
  });

  it('explains why nobody matches: unknown attribute or a value nobody has', async () => {
    const r = await roleImpact(t, { criteria: { operation: 'AND', children: [
      { operation: 'EQUALS', key: { type: 'IDENTITY', property: 'attribute.cloudLifecycleState' }, stringValue: 'gone' },
      { operation: 'EQUALS', key: { type: 'IDENTITY', property: 'attribute.domain' }, stringValue: 'AP' },
    ] } });
    assert.equal(r.matchNew, 0);
    assert.deepEqual(r.conditions.map((c) => [c.matches, c.withValue]), [[0, FILLER_COUNT + 4], [0, 0]]);
    assert.equal(r.conditions[0]!.topValues[0]!.value, 'active');
    assert.match(r.warnings.join('\n'), /Nobody matches cloudLifecycleState is "gone". Most common values in your tenant: "active"/);
    assert.match(r.warnings.join('\n'), /No identity has a value for "domain"/);
  });

  it('previews a new role, including entitlement and account conditions', async () => {
    const ops = await roleImpact(t, { roleId: 'r-ops', criteria: (await getRole(t, 'r-ops')).criteria! });
    assert.equal(ops.gain, FILLER_COUNT, 'everyone in Operations with VPN Users matches');
    const acc = await roleImpact(t, { criteria: { operation: 'EQUALS', key: { type: 'ACCOUNT', property: 'attribute.title', sourceId: 'src-ad' }, stringValue: 'controller' } });
    assert.deepEqual(acc.people.map((p) => p.name), ['Alice Ng']);
    assert.ok(mock.log.some((l) => l.path === '/accounts/v1' && l.query['filters'] === 'sourceId eq "src-ad"'), 'accounts of that source were read');
    await assert.rejects(roleImpact(t, { criteria: { operation: 'OR', children: [] } }), /not complete/);
  });
});
