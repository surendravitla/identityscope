import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, it } from 'node:test';
import { ccgReader, hideSecrets, logPattern, parseCcgLine, sourceLog } from '../core/logs.js';
import { jmlPreview, stuckRequests } from '../core/preview.js';
import { accountsOutsideIsc, privilegedGained, riskByPerson, sensitiveChanges } from '../core/threat-watch.js';
import { assertReadOnly, type Request, type Transport } from '../core/transport.js';
import { linesOfFiles, logFilesAt } from '../node/log-files.js';
import { loadPrivileged, savePrivileged } from '../node/privileged-seen.js';

const NOW = new Date('2026-11-20T12:00:00Z');
type Route = (req: Request) => unknown;
function fake(routes: Record<string, Route>): Transport & { calls: Request[] } {
  const calls: Request[] = [];
  return {
    calls,
    async request(req) {
      assertReadOnly(req);
      calls.push(req);
      const key = Object.keys(routes).find((k) => new RegExp(`^${k}$`).test(req.path));
      if (!key) throw Object.assign(new Error(`no route ${req.path}`), { status: 404 });
      let out = routes[key]!(req);
      const q = req.query ?? {};
      const total = Array.isArray(out) ? out.length : 0;
      if (Array.isArray(out) && req.path !== '/search/v1') out = out.slice(Number(q['offset'] ?? 0), Number(q['offset'] ?? 0) + Number(q['limit'] ?? 250));
      return { data: out, headers: { 'x-total-count': String(total) } } as never;
    },
  };
}
const search = (by: Record<string, (q: string) => unknown[]>): Route => (req) => {
  const body = req.body as { indices: string[]; query: { query: string }; searchAfter?: unknown[] };
  return body.searchAfter ? [] : by[body.indices[0]!]?.(body.query.query) ?? [];
};

const line = (o: Record<string, unknown>) => JSON.stringify({ stack: 'ccg', org: 'acme', '@version': 1, ...o });
const AD = 'Active Directory [source]';

describe('ccg.log reader', () => {
  it('reads a line with the fields of the connector log', () => {
    const p = parseCcgLine(line({ '@timestamp': '2026-11-19T02:10:00.123Z', level: 'ERROR', message: 'Aggregation failed', Application: AD, AppType: 'Active Directory - Direct', Operation: 'Aggregate', logger_name: 'sailpoint.connector.ADLDAPConnector', exception: 'javax.naming.CommunicationException: dc01:636\n\tat x.y' }))!;
    assert.equal(p.source, 'Active Directory');
    assert.equal(p.operation, 'Aggregate');
    assert.equal(p.level, 'ERROR');
    assert.match(p.exception!, /CommunicationException/);
    assert.equal(parseCcgLine('not json at all'), undefined);
    assert.equal(parseCcgLine('{"broken": '), undefined);
  });

  it('hides passwords, tokens and keys', () => {
    assert.equal(hideSecrets('bind as cn=svc password=Sup3rSecret! ok'), 'bind as cn=svc password=(hidden) ok');
    assert.doesNotMatch(hideSecrets('Authorization: Bearer abcdefghijklmnop.qrst'), /abcdefghijklmnop/);
    assert.doesNotMatch(hideSecrets('{"clientSecret":"s3cr3tvalue","user":"x"}'), /s3cr3tvalue/);
    assert.doesNotMatch(hideSecrets('api_key: ABCDEF123456'), /ABCDEF123456/);
  });

  it('groups repeats that differ only in IDs, numbers and names', () => {
    assert.equal(logPattern('Failed to update CN=Ann Lee,OU=Staff,DC=acme,DC=com after 3000 ms'), logPattern('Failed to update CN=Bob Roe,OU=IT,DC=acme,DC=com after 4512 ms'));
    assert.equal(logPattern('user "ann" not found, request 2c9180878eaf4204018eb019c3570003'), logPattern('user "bob" not found, request 2c9180878eaf4204018eb019c3570999'));
    assert.notEqual(logPattern('Connection timed out'), logPattern('Access denied'));
  });

  it('counts, groups and filters, and keeps memory bounded', () => {
    const r = ccgReader({ level: 'WARN' });
    for (let i = 0; i < 400; i++) r.add(line({ '@timestamp': `2026-11-19T02:${String(i % 60).padStart(2, '0')}:00Z`, level: 'ERROR', message: `Failed to read object ${1000 + i}`, Application: AD, Operation: 'Aggregate', exception: 'java.net.SocketTimeoutException: Read timed out\n\tat a.b' }));
    for (let i = 0; i < 30; i++) r.add(line({ '@timestamp': '2026-11-19T03:05:00Z', level: 'WARN', message: 'Slow response', Application: 'Workday [source]', Operation: 'Aggregate' }));
    for (let i = 0; i < 1000; i++) r.add(line({ '@timestamp': '2026-11-19T03:06:00Z', level: 'DEBUG', message: `tick ${i}`, Application: AD }));
    r.add('garbage line');
    r.add('');
    const o = r.done();
    assert.equal(o.totals.lines, 1431);
    assert.equal(o.totals.unreadable, 1);
    assert.equal(o.totals.matched, 430, 'debug lines are below the level asked for');
    assert.equal(o.totals.errors, 400);
    assert.equal(o.totals.warnings, 30);
    assert.equal(o.groups.length, 2, '400 errors that differ in a number are one group');
    assert.deepEqual([o.groups[0]!.level, o.groups[0]!.count, o.groups[0]!.source], ['ERROR', 400, 'Active Directory']);
    assert.match(o.groups[0]!.exception!, /SocketTimeoutException/);
    assert.equal(o.groups[0]!.first, '2026-11-19T02:00:00Z');
    assert.deepEqual(o.bySource.map((s) => [s.source, s.errors, s.warnings]), [['Active Directory', 400, 0], ['Workday', 0, 30]]);
    assert.deepEqual(o.byHour.map((h) => [h.hour, h.errors]), [['2026-11-19T02', 400], ['2026-11-19T03', 0]]);
    assert.ok(o.latest.length <= 500);
    assert.ok(o.notes.some((n) => /1 of 1,431 lines/.test(n)));
  });

  it('filters by source, text and time', () => {
    const feed = (f: Parameters<typeof ccgReader>[0]) => {
      const r = ccgReader(f);
      r.add(line({ '@timestamp': '2026-11-19T02:00:00Z', level: 'ERROR', message: 'timeout talking to dc01', Application: AD }));
      r.add(line({ '@timestamp': '2026-11-19T08:00:00Z', level: 'ERROR', message: 'permission denied', Application: 'Workday [source]' }));
      r.add(line({ '@timestamp': '2026-11-19T09:00:00Z', level: 'INFO', message: 'done', Application: AD }));
      return r.done().totals.matched;
    };
    assert.equal(feed({}), 3);
    assert.equal(feed({ source: 'workday' }), 1);
    assert.equal(feed({ text: 'TIMEOUT' }), 1);
    assert.equal(feed({ from: '2026-11-19T07:00:00Z' }), 2);
    assert.equal(feed({ from: '2026-11-19T07:00:00Z', to: '2026-11-19T08:30:00Z' }), 1);
    assert.equal(feed({ level: 'ERROR' }), 2);
  });

  it('says so when the file is not a connector log', () => {
    const r = ccgReader();
    r.add('2026-11-19 plain text log');
    r.add('another line');
    assert.ok(r.done().notes.some((n) => /No line of this file/.test(n)));
  });

  it('reads a file, a folder with rotated and gzip files, and refuses a missing path', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ccg-'));
    writeFileSync(join(dir, 'ccg.log'), [line({ level: 'ERROR', message: 'one' }), line({ level: 'INFO', message: 'two' })].join('\n') + '\n');
    writeFileSync(join(dir, 'ccg.log.1.gz'), gzipSync(Buffer.from(line({ level: 'ERROR', message: 'three' }) + '\r\n')));
    writeFileSync(join(dir, 'notes.docx'), 'ignored');
    const one = logFilesAt(join(dir, 'ccg.log'));
    assert.equal(one.length, 1);
    const all = logFilesAt(dir);
    assert.equal(all.length, 2, 'other files in the folder are not read');
    const r = ccgReader();
    for await (const l of linesOfFiles(all)) r.add(l);
    assert.equal(r.done().totals.read, 3);
    // A file that is not a log (no line ends) is not held in memory and shows nothing.
    writeFileSync(join(dir, 'big.log'), Buffer.alloc(9 * 1024 * 1024, 0x41));
    const big = ccgReader();
    let longest = 0;
    for await (const l of linesOfFiles(logFilesAt(join(dir, 'big.log')))) {
      longest = Math.max(longest, l.length);
      big.add(l);
    }
    assert.ok(longest < 100);
    assert.deepEqual([big.done().totals.read, big.done().totals.unreadable], [0, 1]);
    assert.throws(() => logFilesAt(join(dir, 'nope.log')), /no file or folder/);
    assert.throws(() => logFilesAt(mkdtempSync(join(tmpdir(), 'empty-'))), /no log files/);
  });
});

describe('what ISC recorded about sources', () => {
  it('builds one timeline with aggregation events, provisioning errors and the appliances', async () => {
    const t = fake({
      '/sources/v1': () => [{ id: 's1', name: 'AD', type: 'Active Directory', cluster: { id: 'c1' } }, { id: 's2', name: 'Workday', type: 'Workday' }],
      '/managed-clusters/v1': () => [{ id: 'c1', name: 'Main cluster' }],
      '/managed-clients/v1': () => [{ id: 'm1', name: 'va-1', clusterId: 'c1', status: 'FAILED', alertKey: 'CLIENT_STATUS_FAILED', lastSeen: '2026-11-19T01:00:00Z' }],
      '/search/v1': search({
        events: () => [
          { created: '2026-11-19T02:00:00Z', name: 'Aggregate Source Account Started', technicalName: 'SOURCE_ACCOUNT_AGGREGATE_STARTED', operation: 'AGGREGATE', status: 'STARTED', attributes: { sourceName: 'AD' }, actor: { name: 'system' } },
          { created: '2026-11-19T02:10:00Z', name: 'Aggregate Source Account Failed', technicalName: 'SOURCE_ACCOUNT_AGGREGATE_FAILED', operation: 'AGGREGATE', status: 'FAILED', attributes: { sourceName: 'AD', errors: 'Unable to connect', pod: 'p1', password: 'x' }, actor: { name: 'system' } },
          { created: '2026-11-19T04:00:00Z', name: 'Update Source Passed', type: 'SOURCE_MANAGEMENT', operation: 'UPDATE', status: 'PASSED', target: { name: 'Workday' }, actor: { name: 'ann' } },
        ],
        accountactivities: () => [
          { created: '2026-11-19T05:00:00Z', action: 'Modify', status: 'Complete', errors: ['LDAP error 53: unwilling to perform'], sources: 'AD', recipient: { name: 'Bob' }, requester: { name: 'Ann' } },
          { created: '2026-11-19T06:00:00Z', action: 'Modify', status: 'Complete', errors: [], sources: 'AD', recipient: { name: 'Cy' } },
        ],
      }),
    });
    const o = await sourceLog(t, { now: NOW, days: 2 });
    assert.deepEqual(o.totals, { events: 3, failed: 1, provisioningErrors: 1, sources: 1, appliancesNotNormal: 1 });
    assert.deepEqual(o.rows.map((r) => [r.kind, r.source, r.status]), [['Provisioning', 'AD', 'Complete'], ['Source change', 'Workday', 'PASSED'], ['Aggregation', 'AD', 'FAILED'], ['Aggregation', 'AD', 'STARTED']]);
    const ad = o.bySource.find((s) => s.source === 'AD')!;
    assert.deepEqual([ad.aggregations, ad.failedAggregations, ad.provisioningErrors, ad.cluster, ad.clusterStatus], [1, 1, 1, 'Main cluster', 'FAILED']);
    const failed = o.rows.find((r) => r.status === 'FAILED')!;
    assert.match(failed.detail, /errors: Unable to connect/);
    assert.doesNotMatch(failed.detail, /pod/);
    assert.match(failed.detail, /password: \(hidden\)/);
    const only = await sourceLog(t, { now: NOW, days: 2, failedOnly: true, source: 'AD' });
    assert.deepEqual(only.rows.map((r) => r.kind), ['Provisioning', 'Aggregation']);
    assert.ok(t.calls.every((c) => c.method === 'GET' || c.path === '/search/v1'));
  });
});

describe('privileged access gained', () => {
  const idn = (id: string, name: string, access: unknown[], extra: Record<string, unknown> = {}) => ({ id, name, displayName: name, attributes: { cloudLifecycleState: 'active' }, access, ...extra });
  const ent = (id: string, name: string, more: Record<string, unknown> = {}) => ({ id, name, displayName: name, type: 'ENTITLEMENT', privileged: true, value: `CN=${name},DC=acme`, source: { name: 'AD' }, standalone: true, ...more });
  const tenant = (identities: unknown[], activities: unknown[] = []) => fake({ '/search/v1': search({ identities: () => identities, accountactivities: () => activities }) });

  it('the first look only remembers', async () => {
    const o = await privilegedGained(tenant([idn('p1', 'Ann', [ent('e1', 'Domain Admins'), { id: 'r1', type: 'ROLE', privileged: true }, { id: 'e9', type: 'ENTITLEMENT', privileged: false }])]), { now: NOW });
    assert.equal(o.baseline, true);
    assert.deepEqual(o.keys, ['p1|e1']);
    assert.equal(o.fresh.length, 0);
  });

  it('tells what ISC provisioned from what appeared on the application', async () => {
    const t = tenant(
      [
        idn('p1', 'Ann', [ent('e1', 'Domain Admins'), ent('e2', 'Schema Admins')]),
        idn('p2', 'Bob', [ent('e1', 'Domain Admins', { standalone: false })]),
        idn('p3', 'Cy', [ent('e3', 'Backup Operators')], { created: '2026-11-19T00:00:00Z' }),
      ],
      [
        { created: '2026-11-18T10:00:00Z', recipient: { id: 'p2' }, requester: { name: 'Dee' }, accountRequests: [{ attributeRequests: [{ op: 'Add', name: 'memberOf', value: 'CN=Domain Admins,DC=acme' }] }] },
        { created: '2026-11-18T11:00:00Z', recipient: { id: 'p1' }, accountRequests: [{ attributeRequests: [{ op: 'Remove', name: 'memberOf', value: 'CN=Schema Admins,DC=acme' }] }] },
      ],
    );
    const o = await privilegedGained(t, { now: NOW, previous: { taken: '2026-11-15T00:00:00Z', keys: ['p1|e1', 'p9|e1'] } });
    assert.equal(o.baseline, false);
    assert.deepEqual(o.totals, { holdings: 4, people: 3, fresh: 3, outside: 2, lost: 1 });
    assert.deepEqual(o.fresh.map((f) => [f.person, f.entitlement, f.how, f.via, f.newPerson]), [
      ['Ann', 'Schema Admins', 'No ISC record', 'direct', false],
      ['Cy', 'Backup Operators', 'No ISC record', 'direct', true],
      ['Bob', 'Domain Admins', 'Provisioned by ISC', 'through a role or access profile', false],
    ]);
    assert.equal(o.fresh[2]!.requestedBy, 'Dee');
    assert.ok(!('personId' in o.fresh[0]!));
  });

  it('keeps holdings and findings on this computer, owner-only, and drops what is no longer held', () => {
    const home = mkdtempSync(join(tmpdir(), 'priv-'));
    assert.equal(loadPrivileged(home, 'acme'), undefined);
    const f = (key: string, found: string) => ({ key, found, person: 'Ann', personState: 'active', entitlement: 'X', source: 'AD', via: 'direct' as const, how: 'No ISC record' as const, newPerson: false });
    savePrivileged(home, 'acme', '2026-11-20T00:00:00Z', ['a|1', 'a|2'], [f('a|2', '2026-11-20T00:00:00Z')], [f('a|1', '2026-11-01T00:00:00Z'), f('a|3', '2026-11-01T00:00:00Z'), f('a|2', '2026-06-01T00:00:00Z')]);
    const s = loadPrivileged(home, 'acme')!;
    assert.deepEqual(s.keys, ['a|1', 'a|2']);
    assert.deepEqual(s.findings.map((x) => x.key), ['a|2', 'a|1'], 'a|3 is no longer held; the old a|2 is replaced by the new one');
  });
});

describe('accounts created outside ISC', () => {
  it('lists aggregated accounts on non-authoritative sources and marks newly connected sources', async () => {
    const acct = (i: number, more: Record<string, unknown>) => ({ id: `a${i}`, name: `acct${i}`, nativeIdentity: `CN=acct${i}`, sourceId: 's1', sourceName: 'AD', created: '2026-11-18T10:00:00Z', origin: 'AGGREGATED', ...more });
    const accounts = [
      acct(1, { uncorrelated: true, hasEntitlements: true }),
      acct(2, { identityId: 'p1', identity: { name: 'Ann' } }),
      acct(3, { identityId: 'p2', identity: { name: 'Carl' } }),
      acct(4, { origin: 'PROVISIONED', identityId: 'p1' }),
      acct(5, { origin: null, identityId: 'p1' }),
      acct(6, { sourceId: 'hr', sourceName: 'Workday', identityId: 'p1' }),
      acct(7, { created: '2026-10-01T00:00:00Z', identityId: 'p1' }),
      ...Array.from({ length: 30 }, (_, i) => acct(100 + i, { sourceId: 's3', sourceName: 'New App', identityId: 'p1' })),
    ];
    const t = fake({
      '/sources/v1': () => [{ id: 's1', name: 'AD' }, { id: 'hr', name: 'Workday', authoritative: true }, { id: 's3', name: 'New App' }],
      '/accounts/v1': (r) => {
        const f = String(r.query?.['filters'] ?? '');
        const sid = /sourceId eq "(\w+)"/.exec(f);
        if (sid) return sid[1] === 's1' ? Array.from({ length: 500 }, () => ({})) : accounts.filter((a) => a.sourceId === sid[1]);
        assert.match(f, /^created ge 2026-11-13T12:00:00Z/);
        return accounts;
      },
      '/search/v1': search({ identities: () => [{ id: 'p1', name: 'ann', displayName: 'Ann', attributes: { cloudLifecycleState: 'active' } }, { id: 'p2', name: 'carl', displayName: 'Carl', inactive: true, attributes: { cloudLifecycleState: 'terminated' } }] }),
    });
    const o = await accountsOutsideIsc(t, { now: NOW, days: 7 });
    assert.deepEqual(o.totals, { accounts: 3, uncorrelated: 1, ownerLeft: 1, withAccess: 1, sources: 2, provisioned: 1 });
    assert.deepEqual(o.rows.slice(0, 3).map((r) => [r.account, r.signals]), [['acct1', ['Nobody owns it', 'Already has access']], ['acct3', ['Owner has left']], ['acct2', []]]);
    assert.ok(o.rows.slice(3).every((r) => r.signals[0] === 'Source newly connected'));
    assert.match(o.bySource.find((b) => b.source === 'New App')!.note, /Most accounts/);
    assert.ok(o.notes.some((n) => /1 new accounts carry no origin/.test(n)));
  });
});

describe('sensitive changes', () => {
  it('picks the changes that touch a control, grades them and names who', () => {
    const k = (kind: string, label: string, more: Record<string, unknown>) => ({ kind, label, onlyA: [], onlyB: [], different: [], same: 0, ...more }) as never;
    const o = sensitiveChanges(
      [
        k('sources', 'Sources', { different: [{ name: 'AD', differences: [{ path: 'deleteThreshold', a: '10', b: '100' }] }, { name: 'SF', differences: [{ path: 'description', a: 'x', b: 'y' }] }], onlyA: ['Old LDAP'] }),
        k('lifecycleStates', 'Lifecycle states', { different: [{ name: 'Employees / terminated', differences: [{ path: 'accountActions', a: '[DISABLE]', b: '[]' }] }] }),
        k('triggerSubscriptions', 'Event trigger subscriptions', { onlyB: ['Send to webhook'] }),
        k('roles', 'Roles', { onlyB: ['New role'] }),
        k('workflows', 'Workflows', { error: 'No permission' }),
      ],
      {
        from: '2026-11-13T00:00:00Z',
        to: '2026-11-20T00:00:00Z',
        events: [{ when: '2026-11-18T09:00:00Z', actor: 'ann.admin', event: 'Update Source Passed', target: 'AD' }, { when: '2026-11-17T09:00:00Z', actor: 'bob', event: 'Update Source Passed', target: 'ad' }],
        credentials: [
          { kind: 'Personal access token', id: '1', name: 'new-broad', created: '2026-11-19T00:00:00Z', scopes: ['sp:scopes:all'], broad: true, thisConnection: false, flags: [], urgency: 0, owner: 'Carl', ownerStatus: 'left' },
          { kind: 'API client', id: '2', name: 'old', created: '2026-01-01T00:00:00Z', scopes: [], broad: true, thisConnection: false, flags: [], urgency: 0 },
          { kind: 'API client', id: '3', name: 'mine', created: '2026-11-19T00:00:00Z', scopes: [], broad: true, thisConnection: true, flags: [], urgency: 0 },
        ],
      },
    );
    assert.deepEqual(o.totals, { high: 5, medium: 1, credentials: 1, areas: 4 });
    const ad = o.rows.find((r) => r.object === 'AD')!;
    assert.deepEqual([ad.severity, ad.change, ad.who], ['high', 'deleteThreshold: 10 → 100', 'ann.admin']);
    assert.equal(o.rows.find((r) => r.object === 'SF')!.severity, 'medium');
    assert.equal(o.rows.find((r) => r.object === 'Old LDAP')!.change, 'Removed');
    assert.ok(!o.rows.some((r) => r.object === 'New role'), 'roles belong to Change history');
    assert.match(o.rows.find((r) => r.object === 'new-broad')!.change, /owner Carl \(left\)/);
    assert.deepEqual(o.skipped, ['Workflows: No permission']);
  });
});

describe('risk by identity', () => {
  it('adds up signals and puts identities on several screens first', () => {
    const rows = riskByPerson([
      { person: 'Ann', signal: '12 failures', from: 'Sign-in', weight: 2 },
      { person: 'ann', signal: 'VPN Admins', from: 'Self-approval', weight: 3 },
      { person: 'Bob', signal: 'Domain Admins on AD', from: 'Privileged access outside ISC', weight: 5 },
      { person: 'system', signal: 'x', from: 'Admin activity', weight: 5 },
      { person: '', signal: 'x', from: 'Admin activity', weight: 5 },
    ]);
    assert.deepEqual(rows.map((r) => [r.person, r.score, r.screens]), [['Ann', 8, 2], ['Bob', 5, 1]]);
    assert.deepEqual(rows[0]!.signals, ['Sign-in: 12 failures', 'Self-approval: VPN Admins']);
  });
});

describe('joiners and leavers coming up', () => {
  it('lists who starts and ends in the period with what their lifecycle state does', async () => {
    const p = (id: string, name: string, attrs: Record<string, unknown>, more: Record<string, unknown> = {}) => ({ id, name, displayName: name, identityProfile: { name: 'Employees' }, accountCount: 3, accessCount: 12, manager: { displayName: 'Mia' }, attributes: { cloudLifecycleState: 'active', ...attrs }, ...more });
    const t = fake({
      '/search/v1': search({
        identities: () => [
          p('1', 'Starts Soon', { cloudLifecycleState: 'prehire', startDate: '2026-11-23' }, { accountCount: 1, manager: undefined }),
          p('2', 'Ends Soon', { endDate: '2026-11-25T00:00:00Z' }),
          p('3', 'Ends Today', { endDate: '2026-11-20' }),
          p('4', 'Far Away', { endDate: '2027-06-01', startDate: '2020-01-01' }),
          p('5', 'Already Left', { cloudLifecycleState: 'terminated', endDate: '2026-11-21' }, { inactive: true }),
          p('6', 'No Dates', {}),
        ],
      }),
      '/sources/v1': () => [{ id: 'hr', name: 'Workday', authoritative: true }, { id: 'ad', name: 'AD' }],
      '/identity-profiles/v1': () => [{ id: 'ip1', name: 'Employees' }],
      '/identity-profiles/v1/ip1/lifecycle-states': () => [
        { name: 'Active', technicalName: 'active', enabled: true, identityState: 'ACTIVE', accountActions: [], identityCount: 5 },
        { name: 'Prehire', technicalName: 'prehire', enabled: true, identityState: 'ACTIVE', accountActions: [], identityCount: 1 },
        { name: 'Terminated', technicalName: 'terminated', enabled: true, identityState: 'INACTIVE_LONG_TERM', accountActions: [], identityCount: 1 },
      ],
    });
    const o = await jmlPreview(t, { now: NOW, days: 14 });
    assert.deepEqual(o.rows.map((r) => [r.person, r.kind, r.inDays]), [['Ends Today', 'Ends', 0], ['Starts Soon', 'Starts', 3], ['Ends Soon', 'Ends', 5]]);
    assert.deepEqual(o.totals, { starts: 1, ends: 2, checked: 6, withStart: 2, withEnd: 4, findings: 3 });
    const starter = o.rows.find((r) => r.kind === 'Starts')!;
    assert.ok(starter.findings.some((f) => /No manager/.test(f)));
    assert.ok(starter.findings.some((f) => /No account yet/.test(f)));
    assert.match(o.rows.find((r) => r.person === 'Ends Soon')!.findings.join(), /Leaver state with a gap: Terminated/);
    assert.match(o.rows[0]!.stateNow, /keeps access/);
    assert.equal(o.perDay.length, 15);
    assert.deepEqual(o.perDay.filter((d) => d.starts || d.ends).map((d) => [d.day, d.starts, d.ends]), [['2026-11-20', 0, 1], ['2026-11-23', 1, 0], ['2026-11-25', 0, 1]]);
    assert.equal(o.states.length, 3);
  });

  it('says which attribute holds no dates', async () => {
    const t = fake({ '/search/v1': search({ identities: () => [{ id: '1', name: 'x', attributes: {} }] }), '/sources/v1': () => [], '/identity-profiles/v1': () => [] });
    const o = await jmlPreview(t, { now: NOW, startDateAttribute: 'hireDate', endDateAttribute: 'bad name!' });
    assert.equal(o.endAttribute, 'endDate', 'an attribute name with other characters is not used');
    assert.ok(o.notes.some((n) => /"hireDate"/.test(n)));
  });
});

describe('stuck requests', () => {
  it('names the phase each request waits in and the churning sources', async () => {
    const req = (name: string, created: string, more: Record<string, unknown>) => ({ name, type: 'ENTITLEMENT', created, state: 'EXECUTING', requestedFor: { name: 'Kim' }, requester: { name: 'Kim' }, ...more });
    const loop = (i: number) => ({ id: `l${i}`, created: `2026-11-19T0${i}:00:00Z`, recipient: { id: 'p1', name: 'Ann' }, status: 'Complete', accountRequests: [{ op: 'Modify', source: { name: 'AD' }, attributeRequests: [{ op: 'Set', name: 'title', value: 'Engineer' }] }] });
    const t = fake({
      '/access-request-status/v1': (r) => {
        assert.equal(r.query?.['request-state'], 'EXECUTING');
        return [
          req('VPN', '2026-11-17T12:00:00Z', { accessRequestPhases: [{ name: 'APPROVAL_PHASE', state: 'COMPLETED', started: '2026-11-17T12:00:00Z', finished: '2026-11-17T13:00:00Z' }, { name: 'PROVISIONING_PHASE', state: 'EXECUTING', started: '2026-11-17T13:00:00Z' }] }),
          req('SAP', '2026-11-18T12:00:00Z', { accessRequestPhases: [{ name: 'APPROVAL_PHASE', state: 'EXECUTING', started: '2026-11-18T12:00:00Z' }], approvalDetails: [{ status: 'PENDING', currentOwner: { name: 'Mia' } }] }),
          req('CRM', '2026-11-18T12:00:00Z', { accessRequestPhases: [{ name: 'PROVISIONING_PHASE', state: 'EXECUTING', started: '2026-11-18T13:00:00Z' }], errorMessages: [[{ locale: 'en-US', text: 'Connector timed out' }]] }),
          req('Fresh', '2026-11-20T11:00:00Z', {}),
          req('Done', '2026-11-10T11:00:00Z', { state: 'REQUEST_COMPLETED' }),
        ];
      },
      '/search/v1': search({ accountactivities: () => Array.from({ length: 6 }, (_, i) => loop(i + 1)), identities: () => [] }),
    });
    const o = await stuckRequests(t, { now: NOW, hours: 24 });
    assert.equal(o.totals.running, 4);
    assert.equal(o.totals.stuck, 3);
    assert.deepEqual(o.rows.map((r) => [r.access, r.phase, r.reason, r.waitingOn]), [
      ['VPN', 'Provisioning', 'Approved; waiting for the change to be made on the application', ''],
      ['SAP', 'Approval', 'Waiting for an approver', 'Mia'],
      ['CRM', 'Provisioning', 'ISC recorded an error', ''],
    ]);
    assert.equal(o.rows[0]!.hours, 72);
    assert.equal(o.rows[0]!.phaseHours, 71);
    assert.deepEqual(o.byPhase, [{ phase: 'Provisioning', requests: 2, oldestHours: 72 }, { phase: 'Approval', requests: 1, oldestHours: 48 }]);
    assert.deepEqual(o.churn.map((c) => [c.source, c.changes]), [['AD', 6]]);
    assert.ok(o.notes.some((n) => /2 requests are waiting in provisioning while ISC keeps re-sending/.test(n)));
  });
});
