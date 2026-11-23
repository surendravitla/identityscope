import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { runReport } from '../core/engine.js';
import { HttpTransport } from '../core/http-transport.js';
import type { ReportDefinition, ReportResult } from '../core/types.js';
import { findBuiltin } from '../reports/library.js';
import { FILLER_COUNT, NOW, startMockIsc, type MockIsc } from './mock-isc.js';

let mock: MockIsc;
let transport: HttpTransport;

before(async () => {
  mock = await startMockIsc();
  transport = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
});
after(() => mock.close());

const run = async (id: string, params: Record<string, unknown> = {}): Promise<ReportResult> => {
  const def = findBuiltin(id);
  assert.ok(def, `built-in ${id}`);
  return runReport(def, { transport, params, now: NOW });
};

const col = (r: ReportResult, label: string) => {
  const i = r.columns.findIndex((c) => c.label === label);
  assert.ok(i >= 0, `column ${label}`);
  return r.rows.map((row) => row[i]);
};

describe('built-in reports against a simulated tenant', () => {
  it('terminated users with active accounts: only enabled, non-authoritative accounts of leavers', async () => {
    const r = await run('terminated-users-with-active-accounts');
    assert.deepEqual(col(r, 'Person'), ['Carl Diaz', 'Dana Fox']);
    assert.deepEqual(col(r, 'Source'), ['Active Directory', 'Active Directory']);
    assert.deepEqual(col(r, 'Account'), ['carl', 'dana']);
  });

  it('terminated users report narrows to one source with the optional parameter', async () => {
    const r = await run('terminated-users-with-active-accounts', { sourceName: 'Salesforce' });
    assert.equal(r.rows.length, 0, 'Carl\'s Salesforce account is disabled');
    const all = await run('terminated-users-with-active-accounts', { lifecycleStates: 'terminated' });
    assert.deepEqual(col(all, 'Person'), ['Carl Diaz'], 'Dana is only in lifecycle state "inactive"');
  });

  it('uncorrelated accounts with their source owner', async () => {
    const r = await run('uncorrelated-accounts');
    assert.deepEqual(col(r, 'Account'), ['svc_backup', 'svc_sql', 'test01', 'old.admin@sf']);
    assert.deepEqual(col(r, 'Source owner'), ['Frank Ito', 'Frank Ito', 'Frank Ito', null]);
    const filtered = mock.log.filter((l) => l.path === '/accounts/v1');
    assert.ok(filtered.every((l) => l.query['filters'] === 'uncorrelated eq true'), 'the filter is sent to ISC');
    assert.equal(filtered[0]!.query['count'], 'true', 'asks for the total on the first page');
    const sf = await run('uncorrelated-accounts', { sourceName: 'salesforce' });
    assert.deepEqual(col(sf, 'Account'), ['old.admin@sf']);
    const before = mock.log.length;
    const ad = await run('uncorrelated-accounts', { sourceId: 'src-ad' });
    assert.deepEqual(col(ad, 'Account'), ['svc_backup', 'svc_sql', 'test01']);
    const sent = mock.log.slice(before).find((l) => l.path === '/accounts/v1')!;
    assert.equal(sent.query['filters'], '(uncorrelated eq true) and (sourceId eq "src-ad")', 'the source ID is filtered in ISC');
  });

  it('entitlements without owner, across pages of 250', async () => {
    const before = mock.log.length;
    const r = await run('entitlements-without-owner');
    assert.deepEqual(col(r, 'Entitlement'), ['Domain Admins', 'SF Admin', 'SF User']);
    const calls = mock.log.slice(before).filter((l) => l.path === '/entitlements/v1');
    assert.deepEqual(
      calls.map((c) => c.query['offset']),
      ['0', '250', '500'],
    );
    assert.ok(calls.every((c) => c.query['limit'] === '250'));
  });

  it('entitlements still held by people who left', async () => {
    const r = await run('entitlements-held-by-inactive-identities');
    assert.deepEqual(col(r, 'Person'), ['Carl Diaz', 'Carl Diaz', 'Dana Fox']);
    assert.deepEqual(col(r, 'Entitlement'), ['VPN Users', 'SF Admin', 'VPN Users']);
    assert.deepEqual(col(r, 'Assigned directly'), [false, true, false]);
  });

  it('privileged access', async () => {
    const r = await run('privileged-access');
    assert.deepEqual(col(r, 'Person'), ['Alice Ng', 'Carl Diaz']);
    assert.deepEqual(col(r, 'Access'), ['Domain Admins', 'SF Admin']);
  });

  it('application accounts for one source, reading all identities with search paging', async () => {
    const before = mock.log.length;
    const r = await run('application-accounts', { sourceName: 'Active Directory' });
    assert.equal(r.rows.length, FILLER_COUNT + 3);
    const searches = mock.log.slice(before).filter((l) => l.path === '/search/v1');
    assert.equal(searches.length, 3, '2,604 identities in pages of 1,000');
    const bodies = searches.map((s) => s.body as { searchAfter?: string[]; sort: string[] });
    assert.equal(bodies[0]!.searchAfter, undefined);
    assert.ok(bodies[1]!.searchAfter?.[0], 'second page continues after the last id');
    assert.deepEqual(bodies[0]!.sort, ['id']);
    await assert.rejects(run('application-accounts'), /sourceName: required/);
  });

  it('application entitlements', async () => {
    const r = await run('application-entitlements', { sourceName: 'Salesforce' });
    assert.deepEqual(col(r, 'Person'), ['Carl Diaz', 'Eve Ward']);
  });

  it('certification decisions walk campaigns, certifications and items', async () => {
    const r = await run('certification-decisions');
    assert.equal(r.rows.length, 4);
    assert.deepEqual(col(r, 'Reviewer'), ['Bob Stone', 'Bob Stone', 'Frank Ito', 'Frank Ito']);
    assert.deepEqual(col(r, 'Decision'), ['APPROVE', 'REVOKE', 'No decision', 'APPROVE']);
    assert.deepEqual(col(r, 'Comment'), ['Needed for on-call', 'Left the company', null, null]);
    const all = await run('certification-decisions', { campaignFilter: 'status eq "ACTIVE"' });
    assert.deepEqual(col(all, 'Campaign'), ['Q4 SOX Review']);
  });

  it('campaign progress', async () => {
    const r = await run('campaign-progress');
    assert.deepEqual(col(r, 'Campaign'), ['Q4 SOX Review']);
    assert.deepEqual(col(r, 'Certifications done'), [1]);
  });

  it('active people without a manager', async () => {
    const r = await run('active-identities-without-manager');
    assert.deepEqual(col(r, 'Person'), ['Eve Ward']);
  });

  it('sources needing attention go by status, not the healthy flag alone', async () => {
    const r = await run('sources-needing-attention');
    assert.deepEqual(col(r, 'Source'), ['Salesforce']);
    assert.deepEqual(col(r, 'Owner'), ['None']);
    const all = await run('all-sources');
    assert.deepEqual(col(all, 'Source ID'), ['src-ad', 'src-csv', 'src-sf', 'src-wd']);
  });

  it('stuck access requests', async () => {
    const r = await run('stuck-access-requests');
    assert.deepEqual(col(r, 'Access'), ['SF Admin', 'Domain Admins']);
    assert.deepEqual(col(r, 'Waiting on'), ['Bob Stone', null]);
    assert.deepEqual(col(r, 'Errors'), [null, 'Timed out waiting for AD']);
    const r1 = await run('stuck-access-requests', { olderThanDays: 0 });
    assert.equal(r1.rows.length, 3);
  });

  it('only ever calls read-only endpoints', () => {
    for (const l of mock.log) {
      assert.ok(l.method === 'GET' || l.path === '/search/v1' || l.path === '/oauth/token', `${l.method} ${l.path}`);
    }
  });
});

describe('engine features', () => {
  const base: ReportDefinition = {
    id: 'custom',
    name: 'Custom',
    from: { dataset: 'identities', query: 'attributes.department:Sales' },
    columns: [{ field: 'identity.displayName', label: 'Name' }],
  };

  it('sends the search query to ISC', async () => {
    const r = await runReport(base, { transport, now: NOW });
    assert.deepEqual(r.rows, [['Carl Diaz'], ['Eve Ward']]);
  });

  it('keeps rows with an empty list when asked', async () => {
    const def: ReportDefinition = {
      ...base,
      expand: { path: 'identity.accounts', as: 'account', where: { field: 'account.source.name', op: 'eq', value: 'Workday' }, keepEmpty: true },
      columns: [{ field: 'identity.displayName' }, { field: 'account.name', default: '(none)' }],
    };
    const r = await runReport(def, { transport, now: NOW });
    assert.deepEqual(r.rows, [
      ['Carl Diaz', 'W200'],
      ['Eve Ward', '(none)'],
    ]);
  });

  it('drops rows without a match on a required join', async () => {
    const def: ReportDefinition = {
      ...base,
      expand: { path: 'identity.accounts', as: 'account' },
      joins: [{ dataset: 'sources', as: 'source', on: { field: 'account.source.id', equals: 'id' }, filter: 'name eq "Salesforce"', required: true }],
      columns: [{ field: 'identity.displayName' }, { field: 'source.name' }],
    };
    const r = await runReport(def, { transport, now: NOW });
    assert.deepEqual(r.rows, [
      ['Carl Diaz', 'Salesforce'],
      ['Eve Ward', 'Salesforce'],
    ]);
  });

  it('sorts descending, limits and says so', async () => {
    const def: ReportDefinition = { ...base, from: { dataset: 'identities' }, sort: ['-identity.displayName'], limit: 2 };
    const r = await runReport(def, { transport, now: NOW });
    assert.deepEqual(r.rows, [['User 2600'], ['User 2599']]);
    assert.equal(r.stats.truncated, true);
    assert.match(r.warnings.join(' '), /Limited to the first 2 rows/);
  });

  it('applies the runner scope on top of the report, and it cannot be bypassed', async () => {
    const def = findBuiltin('application-accounts')!;
    const r = await runReport(def, {
      transport,
      now: NOW,
      params: { sourceName: 'Active Directory' },
      scope: { field: 'identity.attributes.department', op: 'eq', value: 'Finance' },
    });
    assert.equal(r.rows.length, 1);
    assert.deepEqual(r.scope, { field: 'identity.attributes.department', op: 'eq', value: 'Finance' });
  });

  it('previews stop early and say so', async () => {
    const r = await runReport({ ...base, from: { dataset: 'identities' } }, { transport, now: NOW, previewLimit: 10 });
    assert.equal(r.rows.length, 10);
    assert.match(r.warnings.join(' '), /Preview: only the first 10/);
  });

  it('rejects invalid definitions before calling ISC', async () => {
    const before = mock.log.length;
    await assert.rejects(runReport({ ...base, columns: [] }, { transport }), /columns: at least one column/);
    assert.equal(mock.log.length, before);
  });
});

describe('summaries', () => {
  it('counts accounts per source from ISC totals, without reading the accounts', async () => {
    const before = mock.log.length;
    const r = await run('accounts-by-source');
    assert.deepEqual(col(r, 'Source'), ['Active Directory', 'Salesforce', 'HR Extract', 'Workday']);
    assert.deepEqual(col(r, 'Accounts'), [303, 1, 0, 0]);
    assert.deepEqual(col(r, 'Uncorrelated'), [3, 1, 0, 0]);
    assert.deepEqual(col(r, 'Uncorrelated %'), [1, 100, 0, 0]);
    const calls = mock.log.slice(before).filter((l) => l.path === '/accounts/v1');
    assert.equal(calls.length, 8, 'two counts per source');
    assert.ok(calls.every((c) => c.query['limit'] === '1' && c.query['count'] === 'true'));
  });

  it('groups any report by a field, largest first', async () => {
    const def = findBuiltin('uncorrelated-accounts')!;
    const r = await runReport(def, { transport, now: NOW, groupBy: ['account.sourceName'] });
    assert.deepEqual(r.columns.map((c) => c.label), ['Source', 'Count']);
    assert.deepEqual(r.rows, [
      ['Active Directory', 3],
      ['Salesforce', 1],
    ]);
  });

  it('supports grouping in a definition, with several fields and empty values', async () => {
    const r = await runReport(
      {
        id: 'by-dept',
        name: 'By department and manager',
        from: { dataset: 'identities', query: 'attributes.department:Sales' },
        group: { by: ['identity.attributes.department', 'identity.manager.displayName'], countLabel: 'People' },
        columns: [{ field: 'identity.manager.displayName', label: 'Manager' }],
      },
      { transport, now: NOW },
    );
    assert.deepEqual(r.columns.map((c) => c.label), ['Identity department', 'Manager', 'People']);
    assert.deepEqual(r.rows, [
      ['Sales', '(empty)', 1],
      ['Sales', 'Bob Stone', 1],
    ]);
  });
});
