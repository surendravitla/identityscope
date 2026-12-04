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
    assert.deepEqual(col(r, 'Identity'), ['Carl Diaz', 'Dana Fox']);
    assert.deepEqual(col(r, 'Source'), ['Active Directory', 'Active Directory']);
    assert.deepEqual(col(r, 'Account'), ['carl', 'dana']);
  });

  it('terminated users report narrows to one source with the optional parameter', async () => {
    const r = await run('terminated-users-with-active-accounts', { sources: ['src-sf'] });
    assert.equal(r.rows.length, 0, 'Carl\'s Salesforce account is disabled');
    const all = await run('terminated-users-with-active-accounts', { lifecycleStates: 'terminated' });
    assert.deepEqual(col(all, 'Identity'), ['Carl Diaz'], 'Dana is only in lifecycle state "inactive"');
  });

  it('uncorrelated accounts with their source owner', async () => {
    const r = await run('uncorrelated-accounts');
    assert.deepEqual(col(r, 'Account'), ['svc-backup', 'svc-reports', 'test01', 'old.admin@sf']);
    assert.deepEqual(col(r, 'Source owner'), ['Frank Ito', 'Frank Ito', 'Frank Ito', null]);
    const filtered = mock.log.filter((l) => l.path === '/accounts/v1');
    assert.ok(filtered.every((l) => l.query['filters'] === 'uncorrelated eq true'), 'the filter is sent to ISC');
    assert.equal(filtered[0]!.query['count'], 'true', 'asks for the total on the first page');
    const sf = await run('uncorrelated-accounts', { sources: ['src-sf'] });
    assert.deepEqual(col(sf, 'Account'), ['old.admin@sf']);
    const before = mock.log.length;
    const both = await run('uncorrelated-accounts', { sources: ['src-ad', 'src-sf'] });
    assert.equal(both.rows.length, 4);
    const sent = mock.log.slice(before).find((l) => l.path === '/accounts/v1')!;
    assert.equal(sent.query['filters'], '(uncorrelated eq true) and (sourceId in ("src-ad","src-sf"))', 'the sources are filtered in ISC');
    const none = await run('uncorrelated-accounts', { sources: [] });
    assert.equal(none.rows.length, 4, 'an empty selection means all sources');
  });

  it('entitlements without owner, across pages of 250', async () => {
    const before = mock.log.length;
    const r = await run('entitlements-without-owner');
    assert.deepEqual(col(r, 'Entitlement'), ['Domain Admins', 'SF Admin', 'SF User']);
    const calls = mock.log.slice(before).filter((l) => l.path === '/entitlements/v1');
    assert.deepEqual(
      calls.map((c) => c.query['offset']),
      ['0', '0', '250', '500'],
    );
    assert.deepEqual([calls[0]!.query['limit'], calls[0]!.query['count']], ['1', 'true'], 'first: how many are there (to read more than 10,000 by date)');
    assert.ok(calls.slice(1).every((c) => c.query['limit'] === '250'));
  });

  it('entitlements still held by identities who left', async () => {
    const r = await run('entitlements-held-by-inactive-identities');
    assert.deepEqual(col(r, 'Identity'), ['Carl Diaz', 'Carl Diaz', 'Carl Diaz', 'Dana Fox'], 'includes his ISC admin right');
    assert.deepEqual(col(r, 'Entitlement'), ['VPN Users', 'ORG_ADMIN', 'SF Admin', 'VPN Users']);
    assert.deepEqual(col(r, 'Assigned directly'), [false, null, true, false]);
  });

  it('privileged access', async () => {
    const r = await run('privileged-access');
    assert.deepEqual(col(r, 'Identity'), ['Alice Ng', 'Carl Diaz']);
    assert.deepEqual(col(r, 'Access'), ['Domain Admins', 'SF Admin']);
  });

  it('application accounts for one source, reading all identities with search paging', async () => {
    const before = mock.log.length;
    const r = await run('application-accounts', { sources: ['src-ad'] });
    assert.equal(r.rows.length, FILLER_COUNT + 2, 'User 0004 (missed joiner) and User 0007 (pre-hire) have no AD account');
    const searches = mock.log.slice(before).filter((l) => l.path === '/search/v1');
    assert.equal(searches.length, 6, '2,604 identities with their accounts: pages of 100, 200, 400, 800, then 1,000');
    const bodies = searches.map((s) => s.body as { searchAfter?: string[]; sort: string[] });
    assert.equal(bodies[0]!.searchAfter, undefined);
    assert.ok(bodies[1]!.searchAfter?.[0], 'second page continues after the last id');
    assert.deepEqual(bodies[0]!.sort, ['id']);
    assert.equal((searches[0]!.body as { query: { query: string } }).query.query, '@accounts(source.id:("src-ad"))');
    await assert.rejects(run('application-accounts'), /sources: required/);
  });

  it('application entitlements', async () => {
    const r = await run('application-entitlements', { sources: 'src-sf' });
    assert.deepEqual(col(r, 'Identity'), ['Carl Diaz', 'Eve Ward']);
  });

  it('identities by lifecycle state', async () => {
    const r = await run('identities-by-lifecycle-state');
    assert.deepEqual(r.rows[0], ['active', 'Employees', FILLER_COUNT], 'User 0007 is pre-hire');
    assert.equal(r.rows.reduce((n, row) => n + (row[2] as number), 0), FILLER_COUNT + 4);
  });

  it('new identities and recent leavers use the number of days', async () => {
    const r = await run('new-identities', { days: 30 });
    assert.deepEqual(col(r, 'Identity'), ['User 0008', 'User 0007', 'Alice Ng']);
    const q = (mock.log.filter((l) => l.path === '/search/v1').at(-1)!.body as { query: { query: string } }).query.query;
    assert.equal(q, 'created:>=2026-10-21', 'the days parameter becomes a date in the search query');
    assert.equal((await run('new-identities', { days: 5 })).rows.length, 0);
    const leavers = await run('recent-leavers', { days: 7 });
    assert.deepEqual(col(leavers, 'Identity'), ['Dana Fox', 'Carl Diaz']);
  });

  it('everything an identity can access, by username or email', async () => {
    const r = await run('person-access', { people: ['alice', 'carl@example.com'] });
    assert.deepEqual(col(r, 'Identity'), ['Alice Ng', 'Alice Ng', 'Alice Ng', 'Carl Diaz', 'Carl Diaz', 'Carl Diaz', 'Carl Diaz']);
    assert.deepEqual(col(r, 'Type'), ['ACCESS_PROFILE', 'ENTITLEMENT', 'ROLE', 'ACCESS_PROFILE', 'ENTITLEMENT', 'ENTITLEMENT', 'ENTITLEMENT']);
  });

  it('team access, role and access profile members, entitlement holders', async () => {
    const team = await run('team-access', { manager: 'Bob Stone' });
    assert.equal(team.rows.length, 3 + 4 + 1 + FILLER_COUNT + 1, 'Carl\'s VPN access profile; User 0003\'s Payroll Admin');
    assert.deepEqual(col(await run('role-members', { roles: ['r-fin'] }), 'Identity'), ['Alice Ng']);
    assert.deepEqual(col(await run('access-profile-members', { accessProfiles: ['ap-fin'] }), 'Identity'), ['Alice Ng']);
    const holders = await run('entitlement-holders', { entitlement: 'sf ', sources: ['src-sf'] });
    assert.deepEqual(col(holders, 'Identity'), ['Carl Diaz', 'Eve Ward']);
  });

  it('roles and access profiles without an owner', async () => {
    assert.deepEqual(col(await run('roles-without-owner'), 'Role'), ['Operations']);
    assert.deepEqual(col(await run('access-profiles-without-owner'), 'Access profile'), ['VPN']);
  });

  it('failed changes and audit events in the last days', async () => {
    assert.deepEqual(col(await run('provisioning-failures', { days: 7 }), 'About'), ['Salesforce [source]', 'alice']);
    assert.deepEqual(col(await run('recent-activity', { days: 1 }), 'Event'), ['Aggregate Source Account Failed', 'Add Entitlement Passed', 'Aggregate Source Account Passed']);
    assert.equal((await run('recent-activity', { days: 30, about: 'carl' })).rows.length, 1);
  });

  it('account hygiene: old passwords, disabled accounts of active identities, machine accounts', async () => {
    assert.deepEqual(col(await run('old-passwords', { days: 90 }), 'Account'), ['alice']);
    assert.equal((await run('old-passwords', { days: 10 })).rows.length, FILLER_COUNT - 1, 'User 0004 and User 0007 have no AD account');
    assert.deepEqual(col(await run('disabled-accounts-of-active-people'), 'Account'), ['alice@sf', 'W0005']);
    assert.deepEqual(col(await run('machine-accounts', { sources: ['src-ad'] }), 'Account'), ['svc-backup', 'svc-reports']);
  });

  it('daily provisioning and aggregation failures', async () => {
    const p = await run('provisioning-errors', { days: 1 });
    // One row per item, without the item that went through on a later try.
    assert.deepEqual(col(p, 'For'), ['Bob Stone', 'Eve Ward', 'Alice Ng']);
    assert.deepEqual(col(p, 'Result'), ['Part succeeded', 'Still failing', 'Still failing']);
    assert.deepEqual(col(p, 'Error'), ['Connection timed out', 'Duplicate username eve@sf.example.com', 'Duplicate username alice@sf.example.com']);
    assert.match(p.warnings.join(' '), /1 more failed and succeeded on a later try/);
    const all = await run('provisioning-errors', { days: 1, show: 'everything' });
    assert.deepEqual(col(all, 'Result'), ['Part succeeded', 'Still failing', 'Still failing', 'Succeeded later']);
    assert.equal((await run('provisioning-errors', { days: 7 })).rows.length, 4, 'the failure of four days ago was never retried');
    const wf = await run('workflow-failures', { days: 1 });
    assert.deepEqual(wf.rows.map((x) => [x[0], x[2], x[3], x[4]]), [['Leaver notification', 'dana', 'HTTP Request', 'No later run']]);
    const causes = await run('provisioning-error-causes', { days: 7 });
    assert.deepEqual(causes.rows, [
      ['Duplicate username <email>', 'Salesforce', 'Create Account', 2],
      ['Connection timed out', 'Active Directory', 'Modify Account', 1],
      ['Timed out', 'Active Directory', 'Modify Account', 1],
    ]);
    assert.deepEqual(col(await run('aggregation-failures', { days: 1 }), 'Source'), ['Salesforce']);
    assert.deepEqual((await run('aggregation-history', { days: 7 })).rows, [
      ['Active Directory', 'Aggregate Source Account Passed', 'PASSED', 2],
      ['Salesforce', 'Aggregate Source Account Failed', 'FAILED', 1],
    ]);
  });

  it('identity attribute mappings from identity profiles', async () => {
    const r = await run('identity-attribute-mappings');
    assert.deepEqual(r.rows, [
      ['Contractors', 'HR Extract', 'email', 'Source attribute', 'HR Extract', 'mail', null],
      ['Employees', 'Workday', 'cloudLifecycleState', 'Transform', null, null, 'dateCompare'],
      ['Employees', 'Workday', 'department', 'Saved transform', 'Workday', 'DEPT', 'Department Lookup'],
      ['Employees', 'Workday', 'email', 'Source attribute', 'Workday', 'EMAIL', null],
    ]);
    assert.equal((await run('identity-attribute-mappings', { attribute: 'email' })).rows.length, 2);
  });

  it('identity data quality: missing attributes, processing errors, duplicate emails', async () => {
    assert.deepEqual(col(await run('identities-missing-key-attributes'), 'Identity'), ['Eve Ward']);
    const err = await run('identities-with-processing-errors');
    assert.deepEqual(col(err, 'Error'), ['Attribute promotion failed for manager']);
    assert.deepEqual((await run('duplicate-emails')).rows, [['user0001@example.com', 2]]);
  });

  it('members per role and per access profile', async () => {
    assert.deepEqual((await run('role-membership-counts')).rows, [['Finance', 1]]);
    assert.deepEqual((await run('access-profile-membership-counts')).rows, [['Finance Apps', 'Salesforce', 1], ['VPN', 'Active Directory', 1]]);
  });

  it('identities with the most access, access requests and open reviews', async () => {
    const top = await run('most-access');
    assert.equal(top.rows.length, 100);
    assert.deepEqual(col(top, 'Identity').slice(0, 2), ['User 0003', 'Alice Ng'], 'most access first');
    assert.deepEqual(col(await run('recent-access-requests', { days: 7 }), 'Access'), ['Finance', 'Domain Admins']);
    const open = await run('pending-reviews-by-reviewer');
    assert.deepEqual(open.rows, [['Q4 SOX Review', 'Bob Stone', '2026-11-30', 1]]);
  });

  it('certification decisions walk campaigns, certifications and items', async () => {
    const r = await run('certification-decisions');
    assert.equal(r.rows.length, 4);
    assert.deepEqual(col(r, 'Reviewer'), ['Bob Stone', 'Bob Stone', 'Frank Ito', 'Frank Ito']);
    assert.deepEqual(col(r, 'Decision'), ['APPROVE', 'REVOKE', 'No decision', 'APPROVE']);
    assert.deepEqual(col(r, 'Comment'), ['Needed for on-call', 'Left the company', null, null]);
    const all = await run('certification-decisions', { campaignFilter: 'status eq "ACTIVE"' });
    assert.deepEqual(col(all, 'Campaign'), ['Q4 SOX Review', 'Q4 SOX Review']);
  });

  it('campaign progress', async () => {
    const r = await run('campaign-progress');
    assert.deepEqual(col(r, 'Campaign'), ['Q4 SOX Review']);
    assert.deepEqual(col(r, 'Certifications done'), [1]);
  });

  it('active identities without a manager', async () => {
    const r = await run('active-identities-without-manager');
    assert.deepEqual(col(r, 'Identity'), ['Eve Ward']);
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
      params: { sources: ['src-ad'] },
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
    assert.deepEqual(col(r, 'Correlated'), [300, 0, 0, 0]);
    assert.deepEqual(col(r, 'Active'), [302, 1, 0, 0]);
    assert.deepEqual(col(r, 'Disabled'), [1, 0, 0, 0]);
    assert.deepEqual(col(r, 'Uncorrelated and active'), [2, 1, 0, 0]);
    assert.deepEqual(col(r, 'Uncorrelated and disabled'), [1, 0, 0, 0]);
    assert.deepEqual(col(r, 'Counted by'), ['ISC totals', 'ISC totals', 'ISC totals', 'ISC totals']);
    const calls = mock.log.slice(before).filter((l) => l.path === '/accounts/v1');
    assert.equal(calls.length, 14, 'two counts per source, and three more for each source that has accounts');
    assert.ok(calls.every((c) => c.query['limit'] === '1' && c.query['count'] === 'true'));
  });

  it('reads the accounts of a source when ISC cannot count by disabled', async () => {
    const strict = await startMockIsc({ noDisabledFilter: true });
    try {
      const r = await runReport(findBuiltin('accounts-by-source')!, { transport: new HttpTransport({ baseUrl: strict.url, clientId: 'test-client', clientSecret: 'test-secret' }), now: NOW });
      assert.deepEqual(col(r, 'Disabled'), [1, 0, 0, 0]);
      assert.deepEqual(col(r, 'Uncorrelated and active'), [2, 1, 0, 0]);
      assert.deepEqual(col(r, 'Counted by'), ['reading the accounts', 'reading the accounts', 'ISC totals', 'ISC totals']);
      assert.match(r.warnings.join(' '), /did not give totals of disabled accounts for 2 sources/);
    } finally {
      strict.close();
    }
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
        group: { by: ['identity.attributes.department', 'identity.manager.displayName'], countLabel: 'Identities' },
        columns: [{ field: 'identity.manager.displayName', label: 'Manager' }],
      },
      { transport, now: NOW },
    );
    assert.deepEqual(r.columns.map((c) => c.label), ['Identity department', 'Manager', 'Identities']);
    assert.deepEqual(r.rows, [
      ['Sales', '(empty)', 1],
      ['Sales', 'Bob Stone', 1],
    ]);
  });
});
