import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { accessOutliers, identityDataQuality, median, opKind, percentile, provisioningSpeed, reviewCoverage } from '../core/audit-readiness.js';
import { runChecks } from '../core/checks.js';
import { HttpTransport } from '../core/http-transport.js';
import { buildEvidencePack } from '../node/evidence.js';
import { startUiServer } from '../node/ui-server.js';
import { unzip } from './unzip.js';
import { NOW, startMockIsc, type MockIsc } from './mock-isc.js';

let mock: MockIsc;
let t: HttpTransport;
before(async () => {
  mock = await startMockIsc();
  t = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
});
after(() => mock.close());

describe('audit readiness', () => {
  it('small helpers', () => {
    assert.equal(median([5, 1, 3]), 3);
    assert.equal(median([1, 2, 3, 4]), 2.5);
    assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90), 9);
    assert.deepEqual(['Disable', 'Delete Account', 'Create', 'Enable', 'Modify', 'Add Entitlement', 'Lock'].map(opKind), ['Disable', 'Delete', 'Create', 'Enable', 'Modify', 'Modify', undefined]);
  });

  it('finds identities with far more access than their group', async () => {
    const o = await accessOutliers(t);
    assert.deepEqual(o.rows.map((r) => [r.person, r.group, r.access, r.groupMedian, r.times]), [['User 0003', 'Operations', 25, 1, 25]]);
    assert.deepEqual(o.groups, [{ group: 'Operations', people: 2600, median: 1, outliers: 1 }]);
    assert.ok(o.skippedSmallGroups > 0, 'Finance and Sales have too few identities to compare');
    const strict = await accessOutliers(t, { factor: 30 });
    assert.equal(strict.rows.length, 0);
    const other = await accessOutliers(t, { groupBy: 'costCenter' });
    assert.match(other.notes.join(' '), /No group of at least 5 active identities shares a value in "costCenter"/);
    assert.equal((await accessOutliers(t, { groupBy: 'x) OR (y' })).groupBy, 'department', 'an unsafe attribute name is not used');
  });

  it('shows which sources and privileged entitlements no review covered', async () => {
    const c = await reviewCoverage(t, { now: NOW });
    assert.equal(c.campaigns, 2);
    assert.equal(c.reviewItems, 6, 'each certification read once, under its own campaign');
    assert.deepEqual(c.sources.map((s) => [s.source, s.reviewedItems, s.lastReviewed?.slice(0, 10)]), [['Active Directory', 3, '2026-11-15'], ['Salesforce', 1, '2026-10-19']]);
    assert.deepEqual(c.notReviewedSources, ['HR Extract', 'Workday']);
    assert.deepEqual(c.privileged, { total: 2, reviewed: 1, notReviewed: [{ name: 'SF Admin', source: 'Salesforce' }] });
    const short = await reviewCoverage(t, { now: NOW, months: 1 });
    assert.equal(short.campaigns, 1, 'the older campaign is outside one month');
  });

  it('times account changes and lists slow or open removals', async () => {
    const s = await provisioningSpeed(t, { now: NOW });
    assert.deepEqual(s.rows.map((r) => [r.source, r.op, r.count, r.medianHours, r.slower]), [['Salesforce', 'Delete', 1, 72, 1], ['Active Directory', 'Disable', 1, 2.4, 0]]);
    assert.deepEqual(s.slow.map((x) => [x.person, x.source, x.op, x.state, x.hours]), [['Dana Fox', 'Salesforce', 'Disable', 'not done', 48], ['Carl Diaz', 'Salesforce', 'Delete', 'done', 72]]);
    assert.deepEqual(s.totals, { changes: 10, removals: 3, slowRemovals: 1, openRemovals: 1 });
    const relaxed = await provisioningSpeed(t, { now: NOW, removalLimitHours: 96 });
    assert.equal(relaxed.slow.length, 0);
  });

  it('finds gaps in identity data and shared emails', async () => {
    const q = await identityDataQuality(t);
    assert.deepEqual(q.totals, { noManager: 1, noEmail: 0, noAttribute: 0, sharedEmail: 2, peopleWithIssues: 1 });
    assert.deepEqual(q.sharedEmails, [{ email: 'user0001@example.com', people: ['User 0001', 'User 0002'] }]);
    assert.ok(q.rows.some((r) => r.person === 'Eve Ward' && r.issue === 'No manager'));
    const none = await identityDataQuality(t, { attribute: 'costCenter' });
    assert.equal(none.totals.noAttribute, none.checked);
    assert.match(none.notes[0]!, /No active identity has the attribute "costCenter"/);
  });

  it('adds a "Slow access removals" tile', async () => {
    const [r] = await runChecks({ transport: t, now: NOW, loadReport: () => { throw new Error('not used'); }, only: ['slow-removals'] });
    assert.deepEqual([r!.value, r!.status, r!.rows.map((x) => x[0])], [2, 'warn', ['Dana Fox', 'Carl Diaz']]);
  });

  it('adds coverage and removal times to the evidence pack', async () => {
    const pack = await buildEvidencePack({ transport: t, tenant: 'acme', loadReport: () => { throw new Error('not used'); }, sections: ['coverage', 'removals'], days: 30, sodRules: [], version: '1', now: NOW });
    assert.deepEqual(pack.files.map((f) => [f.name, f.rows, f.error ?? 'ok']), [['01-coverage.xlsx', 5, 'ok'], ['02-removals.xlsx', 2, 'ok']]);
    const files = unzip(pack.zip);
    assert.ok(files.has('01-coverage.xlsx') && files.has('SHA256SUMS.txt'));
  });

  it('serves the four views', async () => {
    const ui = await startUiServer({ reportsDir: mkdtempSync(join(tmpdir(), 'ar-r-')), home: mkdtempSync(join(tmpdir(), 'ar-h-')), version: '9.9.9', now: () => NOW, env: { ISC_BASE_URL: mock.url, ISC_CLIENT_ID: 'test-client', ISC_CLIENT_SECRET: 'test-secret' } });
    const base = ui.url.split('/#')[0]!;
    const call = async (path: string, method = 'GET', body?: unknown) => {
      const res = await fetch(base + path, { method, headers: { 'x-isc-reports-key': ui.token, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, data: (await res.json()) as Record<string, unknown> };
    };
    try {
      assert.equal((await call('/api/connect', 'POST', { useSaved: true })).status, 200);
      const expect: Record<string, [unknown, (x: Record<string, unknown>) => void]> = {
        outliers: [{ groupBy: 'department', factor: 3 }, (x) => assert.equal((x['rows'] as unknown[]).length, 1)],
        coverage: [{ months: 12 }, (x) => assert.deepEqual(x['notReviewedSources'], ['HR Extract', 'Workday'])],
        speed: [{ days: 30, removalLimitHours: 24 }, (x) => assert.equal((x['slow'] as unknown[]).length, 2)],
        quality: [{ attribute: 'department; drop' }, (x) => assert.equal(x['attribute'], 'department', 'unsafe names fall back to the default')],
      };
      for (const [kind, [body, check]] of Object.entries(expect)) {
        const r = await call(`/api/audit/${kind}/run`, 'POST', body);
        assert.equal(r.status, 202, kind);
        let s: Record<string, unknown> = {};
        for (let i = 0; i < 200; i++) {
          s = (await call(`/api/jobs/${String(r.data['job'])}`)).data;
          if (s['state'] !== 'running') break;
          await new Promise((res) => setTimeout(res, 50));
        }
        assert.equal(s['state'], 'done', `${kind}: ${JSON.stringify(s).slice(0, 200)}`);
        check(s['extra'] as Record<string, unknown>);
      }
    } finally {
      await ui.close();
    }
  });
});
