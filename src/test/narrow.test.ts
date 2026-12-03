import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runReport } from '../core/engine.js';
import { HttpTransport } from '../core/http-transport.js';
import { narrowing } from '../core/narrow.js';
import type { Condition, ReportDefinition } from '../core/types.js';
import { builtinReports, findBuiltin } from '../reports/library.js';
import { NOW, SEARCH_INDEXES, startMockIsc } from './mock-isc.js';

const n = (where: Condition | undefined, expand?: Parameters<typeof narrowing>[3]) => narrowing('identities', 'identity', where, expand, NOW).query;

describe('asking ISC for less (narrowing)', () => {
  it('says only what cannot leave out a row the report would keep', () => {
    assert.deepEqual(n({ field: 'identity.inactive', op: 'isTrue' }), ['inactive:true']);
    assert.deepEqual(n({ field: 'identity.inactive', op: 'isFalse' }), ['NOT inactive:true'], 'not "inactive:false": a record without the field stays in');
    assert.deepEqual(n({ field: 'identity.manager', op: 'missing' }), ['NOT _exists_:manager.name']);
    assert.deepEqual(n({ field: 'identity.manager', op: 'exists' }), ['_exists_:manager.name']);
    assert.deepEqual(n({ field: 'identity.email', op: 'exists' }), ['_exists_:email']);
    assert.deepEqual(n({ field: 'identity.someObject', op: 'exists' }), [], 'an unknown field may be an object: not said');
    assert.deepEqual(n({ field: 'identity.created', op: 'newerThanDays', value: 30 }), ['created:>=2026-10-20'], 'a day of slack');
    assert.deepEqual(n({ field: 'identity.created', op: 'olderThanDays', value: 30 }), ['created:<=2026-10-22']);
    assert.deepEqual(n({ field: 'identity.attributes.cloudLifecycleState', op: 'in', value: ['inactive', 'term"x'] }), ['attributes.cloudLifecycleState:("inactive" OR "term\\"x")']);
    assert.deepEqual(n({ field: 'identity.attributes.department', op: 'eq', value: 'IT', ignoreCase: false }), [], 'an exact-case comparison is not said');
    assert.deepEqual(n({ field: 'identity.name', op: 'contains', value: 'x' }), []);
    assert.deepEqual(n({ field: 'identity.accounts.disabled', op: 'isTrue' }), [], 'nested lists need @accounts(...)');
    assert.deepEqual(n({ field: 'other.inactive', op: 'isTrue' }), [], 'a field of another alias');
    assert.deepEqual(n({ field: 'identity.inactive) OR (x', op: 'isTrue' }), [], 'nothing odd reaches the query');
  });

  it('AND drops what it cannot say; OR says all or nothing; NOT says nothing', () => {
    assert.deepEqual(n({ all: [{ field: 'identity.inactive', op: 'isFalse' }, { field: 'identity.name', op: 'contains', value: 'x' }] }), ['NOT inactive:true']);
    assert.deepEqual(n({ any: [{ field: 'identity.inactive', op: 'isTrue' }, { field: 'identity.name', op: 'contains', value: 'x' }] }), []);
    assert.deepEqual(n({ any: [{ field: 'identity.inactive', op: 'isTrue' }, { field: 'identity.attributes.cloudLifecycleState', op: 'in', value: ['terminated'] }] }), ['(inactive:true OR attributes.cloudLifecycleState:("terminated"))']);
    assert.deepEqual(n({ not: { field: 'identity.inactive', op: 'isTrue' } }), []);
    assert.deepEqual(n({ all: [{ field: 'identity.inactive', op: 'isFalse' }, { any: [{ field: 'identity.email', op: 'missing' }, { field: 'identity.manager', op: 'missing' }] }] }), ['NOT inactive:true', '(NOT _exists_:email OR NOT _exists_:manager.name)']);
  });

  it('conditions on expanded accounts and access become nested terms, unless empty rows are kept', () => {
    const expand = { path: 'identity.access', as: 'access', where: { all: [{ field: 'access.privileged', op: 'isTrue' as const }, { field: 'access.source.id', op: 'in' as const, value: ['src-ad', 'src-sf'] }, { field: 'access.displayName', op: 'contains' as const, value: 'x' }] } };
    assert.deepEqual(n(undefined, expand), ['@access(privileged:true)', '@access(source.id:("src-ad" OR "src-sf"))']);
    assert.deepEqual(n(undefined, { ...expand, keepEmpty: true }), []);
    assert.deepEqual(n(undefined, { path: 'identity.accounts', as: 'account', where: { field: 'account.disabled', op: 'isFalse' } }), [], '"not disabled" is not said for nested items');
    assert.deepEqual(n(undefined, { path: 'identity.access', as: 'access', where: { field: 'access.source.id', op: 'in', value: ['bad id"'] } }), []);
  });

  it('lists use only filters ISC documents', () => {
    const f = (d: Parameters<typeof narrowing>[0], alias: string, where: Condition) => narrowing(d, alias, where, undefined, NOW).filter;
    assert.deepEqual(f('accounts', 'account', { all: [{ field: 'account.uncorrelated', op: 'isTrue' }, { field: 'account.sourceId', op: 'in', value: ['a1', 'b2'] }] }), ['uncorrelated eq true', 'sourceId in ("a1","b2")']);
    assert.deepEqual(f('accounts', 'account', { field: 'account.isMachine', op: 'isTrue' }), [], 'isMachine is not a documented filter');
    assert.deepEqual(f('entitlements', 'entitlement', { field: 'entitlement.source.id', op: 'in', value: ['a1'] }), ['source.id eq "a1"']);
    assert.deepEqual(f('accessRequests', 'request', { field: 'request.created', op: 'newerThanDays', value: 7 }), ['created ge 2026-11-12T12:00:00Z']);
    assert.deepEqual(f('roles', 'role', { field: 'role.owner', op: 'missing' }), []);
  });

  it('every built-in report gives the same rows with and without narrowing', async () => {
    const mock = await startMockIsc();
    try {
      const t = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
      const ids = SEARCH_INDEXES['identities'] as { name: string; manager?: { name?: string }; access?: { type: string; id: string; name: string }[] }[];
      const acc = (type: string) => ids.flatMap((i) => i.access ?? []).find((a) => a.type === type);
      const P: Record<string, Record<string, unknown>> = {
        'access-profile-members': { accessProfiles: [acc('ACCESS_PROFILE')!.id] },
        'application-accounts': { sources: ['src-ad'] },
        'last-logon-by-source': { sources: ['src-ad'] },
        'logon-after-leaving': { sources: ['src-ad'], days: 400 },
        'team-last-logon': { manager: 'Bob Stone', sources: ['src-ad'] },
        'application-entitlements': { sources: ['src-ad'] },
        'entitlement-holders': { entitlement: acc('ENTITLEMENT')!.name },
        'person-access': { people: ['alice'] },
        'role-members': { roles: [acc('ROLE')!.id] },
        'team-access': { manager: ids.find((i) => i.manager)!.manager!.name },
        'privileged-access': { sources: ['src-ad'] },
        'uncorrelated-accounts': { sources: ['src-ad', 'src-sf'] },
      };
      let narrowed = 0;
      for (const def of builtinReports()) {
        const off: ReportDefinition = { ...def, from: { ...def.from, options: { ...(def.from.options ?? {}), narrow: false } } };
        const before = mock.log.length;
        const a = await runReport(def, { transport: t, now: NOW, params: P[def.id] });
        const sentA = JSON.stringify(mock.log.slice(before).map((l) => [(l.body as { query?: unknown } | undefined)?.query, l.query['filters']]));
        const mid = mock.log.length;
        const b = await runReport(off, { transport: t, now: NOW, params: P[def.id] });
        const sentB = JSON.stringify(mock.log.slice(mid).map((l) => [(l.body as { query?: unknown } | undefined)?.query, l.query['filters']]));
        assert.deepEqual([a.columns, a.rows], [b.columns, b.rows], def.id);
        if (sentA !== sentB) narrowed++;
      }
      assert.ok(narrowed >= 20, `${narrowed} reports ask ISC for less`);
    } finally {
      await mock.close();
    }
  });

  it('"Active identities without a manager" no longer reads every identity', async () => {
    const mock = await startMockIsc();
    try {
      const t = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
      const r = await runReport(findBuiltin('active-identities-without-manager')!, { transport: t, now: NOW });
      const search = mock.log.filter((l) => l.path === '/search/v1');
      assert.equal(((search[0]!.body as { query: { query: string } }).query.query), '(NOT inactive:true) AND (NOT _exists_:manager.name)');
      assert.equal(search.length, 1, 'one small page instead of the whole tenant');
      assert.ok(r.rows.length >= 1);
    } finally {
      await mock.close();
    }
  });
});

describe('when ISC does not accept the narrower request', () => {
  it('reads the report the way it was written and says so', async () => {
    const mock = await startMockIsc();
    try {
      const real = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
      // A tenant that refuses "_exists_".
      const t = {
        request: (req: Parameters<HttpTransport['request']>[0]) => {
          const q = (req.body as { query?: { query?: string } } | undefined)?.query?.query ?? '';
          if (q.includes('_exists_')) return Promise.reject(Object.assign(new Error('bad query'), { status: 400 }));
          return real.request(req);
        },
      };
      const def = findBuiltin('active-identities-without-manager')!;
      const a = await runReport(def, { transport: t as never, now: NOW });
      const b = await runReport({ ...def, from: { ...def.from, options: { narrow: false } } }, { transport: real, now: NOW });
      assert.deepEqual(a.rows, b.rows);
      assert.ok((a.warnings ?? []).some((w) => /did not accept the shorter request/.test(w)));
      assert.equal((b.warnings ?? []).length, 0);
    } finally {
      await mock.close();
    }
  });
});

describe('the documented scopes', () => {
  it('README and the sign-in screen list the same read scopes, and nothing but read scopes', async () => {
    const { readFileSync } = await import('node:fs');
    const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const block = /\*\*All read scopes in one list\*\* \(29\)[^`]*```\n([\s\S]*?)```/.exec(readme)![1]!.trim().split('\n');
    assert.equal(block.length, 29);
    assert.equal(new Set(block).size, 29);
    assert.ok(block.every((s) => /^[a-z]+:[a-z-]+:read$/.test(s)), 'read scopes only');
    const shell = readFileSync(new URL('../../ui/shell.html', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const shown = [.../<code style="display:block[^>]*>([^<]+)<\/code>/g[Symbol.matchAll](shell)].map((m) => m[1]!.trim().split(/\s+/));
    assert.equal(shown.length, 2, 'under both ways to sign in');
    for (const list of shown) assert.deepEqual(list, block);
    assert.ok(!block.includes('idn:notification-templates:read'), 'ISC does not offer this scope for a personal access token');
  });
});
