import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compileCondition, validateCondition } from '../core/conditions.js';
import { applyParams, parseDefinition, pruneUnsetParams, resolveParams, validateDefinition } from '../core/definition.js';
import { formatCell, getPath, labelFor, toDate } from '../core/fields.js';
import type { Condition, ReportDefinition } from '../core/types.js';
import { builtinReports, builtinSource } from '../reports/library.js';

const NOW = new Date('2026-11-20T12:00:00Z');
const row = {
  identity: {
    name: 'Alice',
    inactive: false,
    attributes: { cloudLifecycleState: 'Active', 'employee.type': 'FTE' },
    created: '2026-11-15T00:00:00Z',
    accounts: [
      { source: { name: 'AD' }, disabled: false },
      { source: { name: 'Salesforce' }, disabled: true },
    ],
    manager: { id: 'm1', name: 'bob', displayName: 'Bob Stone' },
    count: 3,
  },
};
const test = (c: Condition) => compileCondition(c, NOW)(row);

describe('getPath', () => {
  it('reads nested values and flattens lists', () => {
    assert.equal(getPath(row, 'identity.name'), 'Alice');
    assert.deepEqual(getPath(row, 'identity.accounts.source.name'), ['AD', 'Salesforce']);
    assert.equal(getPath(row, 'identity.missing.deeper'), undefined);
    assert.equal(getPath(row, 'identity.attributes["employee.type"]'), 'FTE');
  });
});

describe('conditions', () => {
  it('compares strings without case by default', () => {
    assert.equal(test({ field: 'identity.attributes.cloudLifecycleState', op: 'eq', value: 'active' }), true);
    assert.equal(test({ field: 'identity.attributes.cloudLifecycleState', op: 'eq', value: 'active', ignoreCase: false }), false);
  });
  it('matches any element of a list, and requires none for negatives', () => {
    assert.equal(test({ field: 'identity.accounts.source.name', op: 'eq', value: 'salesforce' }), true);
    assert.equal(test({ field: 'identity.accounts.source.name', op: 'ne', value: 'salesforce' }), false);
    assert.equal(test({ field: 'identity.accounts.source.name', op: 'notIn', value: ['Okta'] }), true);
    assert.equal(test({ field: 'identity.accounts.disabled', op: 'isTrue' }), true);
  });
  it('supports in with a list or comma text', () => {
    assert.equal(test({ field: 'identity.attributes.cloudLifecycleState', op: 'in', value: ['inactive', 'active'] }), true);
    assert.equal(test({ field: 'identity.attributes.cloudLifecycleState', op: 'in', value: 'inactive, terminated' }), false);
  });
  it('compares references by id or name', () => {
    assert.equal(test({ field: 'identity.manager', op: 'eq', value: 'Bob Stone' }), true);
    assert.equal(test({ field: 'identity.manager', op: 'eq', value: 'm1' }), true);
  });
  it('handles exists, missing, booleans and text operators', () => {
    assert.equal(test({ field: 'identity.manager', op: 'exists' }), true);
    assert.equal(test({ field: 'identity.nothing', op: 'missing' }), true);
    assert.equal(test({ field: 'identity.inactive', op: 'isFalse' }), true);
    assert.equal(test({ field: 'identity.name', op: 'startsWith', value: 'al' }), true);
    assert.equal(test({ field: 'identity.name', op: 'endsWith', value: 'CE' }), true);
    assert.equal(test({ field: 'identity.name', op: 'contains', value: 'lic' }), true);
    assert.equal(test({ field: 'identity.name', op: 'notContains', value: 'lic' }), false);
    assert.equal(test({ field: 'identity.name', op: 'matches', value: '^a.+e$' }), true);
  });
  it('compares numbers and dates', () => {
    assert.equal(test({ field: 'identity.count', op: 'gt', value: 2 }), true);
    assert.equal(test({ field: 'identity.count', op: 'lte', value: 2 }), false);
    assert.equal(test({ field: 'identity.created', op: 'gte', value: '2026-11-01' }), true);
    assert.equal(test({ field: 'identity.created', op: 'newerThanDays', value: 7 }), true);
    assert.equal(test({ field: 'identity.created', op: 'olderThanDays', value: 7 }), false);
    assert.equal(test({ field: 'identity.missing', op: 'gt', value: 1 }), false);
  });
  it('combines with all, any and not', () => {
    assert.equal(test({ all: [{ field: 'identity.name', op: 'eq', value: 'alice' }, { not: { field: 'identity.inactive', op: 'isTrue' } }] }), true);
    assert.equal(test({ any: [{ field: 'identity.name', op: 'eq', value: 'x' }, { field: 'identity.name', op: 'eq', value: 'y' }] }), false);
  });
  it('reports malformed conditions', () => {
    assert.deepEqual(validateCondition({ field: 'a', op: 'eq' }, 'where'), ['where.value: required for "eq"']);
    assert.match(validateCondition({ field: 'a', op: 'like', value: 1 }, 'where')[0]!, /op: must be one of/);
    assert.match(validateCondition({ all: [] }, 'where')[0]!, /non-empty list/);
    assert.match(validateCondition({ field: 'a', op: 'matches', value: '(' }, 'w')[0]!, /invalid regular expression/);
  });
});

describe('formatting', () => {
  it('formats cells by column format', () => {
    assert.equal(formatCell(['b', 'a', 'b'], 'list'), 'b; a');
    assert.equal(formatCell([1, 2, 3], 'count'), 3);
    assert.equal(formatCell(undefined, 'count'), 0);
    assert.equal(formatCell('2026-11-20T08:30:00.000Z', 'date'), '2026-11-20');
    assert.equal(formatCell('2026-11-20T08:30:00.000Z', 'datetime'), '2026-11-20 08:30:00Z');
    assert.equal(formatCell('true', 'boolean'), true);
    assert.equal(formatCell({ id: '1', name: 'Bob' }), 'Bob');
    assert.equal(formatCell(null, 'text', 'None'), 'None');
    assert.equal(formatCell('12', 'number'), 12);
    assert.equal(formatCell('abc', 'number'), null);
  });
  it('reads ISC date forms', () => {
    assert.equal(toDate('1763640000000')?.toISOString(), '2025-11-20T12:00:00.000Z');
    assert.equal(toDate('not a date'), null);
  });
  it('builds readable default labels', () => {
    assert.equal(labelFor('identity.attributes.cloudLifecycleState'), 'Identity cloud lifecycle state');
    assert.equal(labelFor('account.source.name'), 'Account source name');
  });
});

const minimal = (extra: Partial<ReportDefinition> = {}): ReportDefinition => ({
  id: 'test-report',
  name: 'Test',
  from: { dataset: 'identities' },
  columns: [{ field: 'identity.name' }],
  ...extra,
});

describe('report definitions', () => {
  it('accepts a minimal definition', () => {
    assert.deepEqual(validateDefinition(minimal()), []);
  });
  it('explains what is wrong', () => {
    const problems = validateDefinition({
      id: 'Bad ID',
      from: { dataset: 'people', query: 1 },
      columns: [],
      joins: [{ dataset: 'sources', as: 'identity', on: {} }],
      sort: 'name',
    });
    assert.ok(problems.some((p) => p.startsWith('id:')));
    assert.ok(problems.some((p) => p.startsWith('name:')));
    assert.ok(problems.some((p) => p.startsWith('from.dataset:')));
    assert.ok(problems.some((p) => p.startsWith('columns:')));
    assert.ok(problems.some((p) => p.startsWith('joins[0].on')));
    assert.ok(problems.some((p) => p.startsWith('sort:')));
  });
  it('rejects a query on a list dataset and duplicate aliases', () => {
    const p = validateDefinition(
      minimal({
        from: { dataset: 'accounts', query: 'x' },
        expand: { path: 'account.x', as: 'account' },
      }),
    );
    assert.ok(p.some((x) => x.includes('only search-based datasets accept a search query')));
    assert.ok(p.some((x) => x.includes('"account" is already used')));
  });
  it('parses YAML and reports YAML errors', () => {
    assert.equal(parseDefinition('id: a\nname: A\nfrom: { dataset: sources }\ncolumns: [{ field: source.name }]').id, 'a');
    assert.throws(() => parseDefinition('id: [', 'x.yaml'), /Cannot read x\.yaml/);
    assert.throws(() => parseDefinition('id: a', 'x.yaml'), /Invalid report definition in x\.yaml/);
  });
});

describe('parameters', () => {
  const def = minimal({
    params: {
      states: { type: 'list', default: ['inactive'] },
      days: { type: 'number', default: 30 },
      source: { type: 'string' },
      flag: { type: 'boolean' },
      must: { type: 'string', required: true },
    },
  });
  it('applies defaults and types', () => {
    const p = resolveParams(def, { must: 'x', days: '7', flag: 'yes', states: 'a, b' });
    assert.deepEqual(p, { states: ['a', 'b'], days: 7, flag: true, must: 'x' });
  });
  it('rejects missing, unknown and malformed values', () => {
    assert.throws(() => resolveParams(def, {}), /must: required/);
    assert.throws(() => resolveParams(def, { must: 'x', nope: 1 }), /nope: this report has no parameter/);
    assert.throws(() => resolveParams(def, { must: 'x', days: 'many' }), /days: must be a number/);
  });
  it('substitutes placeholders with types, quoting and dates', () => {
    const out = applyParams(
      { a: '${states}', b: 'state in ${states}', c: 'name eq ${must|q}', d: 'created:[${daysAgo:7} TO *]', n: '${days}' },
      { states: ['x', 'y'], must: 'O"Brien', days: 3 },
      NOW,
    );
    assert.deepEqual(out, { a: ['x', 'y'], b: 'state in x,y', c: 'name eq "O\\"Brien"', d: 'created:[2026-11-13 TO *]', n: 3 });
    assert.throws(() => applyParams({ a: '${nope}' }, {}), /\$\{nope\} has no value/);
  });
  it('quotes lists for API filters and search queries, and takes days from a parameter', () => {
    const out = applyParams(
      { f: 'sourceId in ${ids|list}', q: '@accounts(source.id:${ids|or})', d: 'created:>=${daysAgo:days}' },
      { ids: ['a', 'b"c'], days: 10 },
      NOW,
    );
    assert.deepEqual(out, { f: 'sourceId in ("a","b\\"c")', q: '@accounts(source.id:("a" OR "b\\"c"))', d: 'created:>=2026-11-10' });
  });
  it('treats an empty list as not set, and checks fixed choices', () => {
    const d = minimal({ params: { ids: { type: 'list', pick: 'sources' }, need: { type: 'list', required: true }, mode: { type: 'string', options: ['a', 'b'] } } });
    assert.deepEqual(resolveParams(d, { ids: [], need: ['x'] }), { need: ['x'] });
    assert.throws(() => resolveParams(d, { need: [] }), /need: required/);
    assert.throws(() => resolveParams(d, { need: ['x'], mode: 'c' }), /mode: must be one of a, b/);
    assert.deepEqual(validateDefinition(minimal({ params: { x: { type: 'list', pick: 'users' as never } } })), ['params.x.pick: must be sources, roles, accessProfiles or lifecycleStates']);
  });
  it('drops filters whose optional parameter is not set', () => {
    const c: Condition = {
      all: [
        { field: 'a', op: 'eq', value: '${source}' },
        { field: 'b', op: 'isTrue' },
        { any: [{ field: 'c', op: 'eq', value: '${source}' }] },
      ],
    };
    assert.deepEqual(pruneUnsetParams(c, {}), { all: [{ field: 'b', op: 'isTrue' }] });
    assert.deepEqual(pruneUnsetParams(c, { source: 'AD' }), c);
    assert.equal(pruneUnsetParams({ field: 'a', op: 'eq', value: '${source}' }, {}), undefined);
  });
});

describe('built-in library', () => {
  it('ships valid, uniquely named reports', () => {
    const all = builtinReports();
    assert.ok(all.length >= 12);
    assert.equal(new Set(all.map((r) => r.id)).size, all.length);
    for (const r of all) {
      assert.deepEqual(validateDefinition(r), [], r.id);
      assert.ok(r.description && r.description.length > 20, `${r.id} needs a description`);
      assert.ok(r.category, `${r.id} needs a category`);
    }
  });
  it('returns copies so callers cannot change the library', () => {
    const a = builtinReports()[0]!;
    a.name = 'changed';
    assert.notEqual(builtinReports()[0]!.name, 'changed');
  });
  it('gives the YAML source for copy and customize', () => {
    assert.match(builtinSource('uncorrelated-accounts') ?? '', /^id: uncorrelated-accounts$/m);
    assert.equal(builtinSource('nope'), undefined);
  });
});

import { errorPattern } from '../core/patterns.js';
describe('error causes', () => {
  it('removes names, emails, IDs, numbers and quoted values', () => {
    assert.equal(errorPattern('Duplicate username alice@corp.com'), 'Duplicate username <email>');
    assert.equal(errorPattern("Failed to add CN=Alice Ng,OU=Users,DC=corp,DC=com to group 'Finance'"), 'Failed to add <dn> to group <value>');
    assert.equal(errorPattern('Account 2c9180835d191a86015d28455b4b232a not found after 3 retries'), 'Account <id> not found after <n> retries');
    assert.equal(errorPattern(errorPattern('x 12')), 'x <n>');
  });
});
