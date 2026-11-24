import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { HttpTransport } from '../core/http-transport.js';
import { parseLoginDate, reclaimOverview, requestInsights, roleMining, sodOverview, validateSodRules } from '../core/insights.js';
import { ChangeHistory, diffSnapshots, takeSnapshot } from '../node/changes.js';
import { parseConfig } from '../node/config.js';
import { buildEvidencePack } from '../node/evidence.js';
import { loadReport } from '../node/loader.js';
import { makePack, readPack } from '../node/packs.js';
import { runOnce } from '../node/runner.js';
import { startUiServer, type UiServer } from '../node/ui-server.js';
import { FILLER_COUNT, NOW, startMockIsc, type MockIsc } from './mock-isc.js';

let mock: MockIsc;
let t: HttpTransport;
before(async () => {
  mock = await startMockIsc();
  t = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
});
after(() => mock.close());

/** Reads the stored (uncompressed) entries of a zip. */
function unzip(b: Uint8Array): Map<string, Buffer> {
  const buf = Buffer.from(b);
  const out = new Map<string, Buffer>();
  let i = 0;
  while (buf.readUInt32LE(i) === 0x04034b50) {
    const size = buf.readUInt32LE(i + 18);
    const n = buf.readUInt16LE(i + 26);
    const e = buf.readUInt16LE(i + 28);
    const name = buf.subarray(i + 30, i + 30 + n).toString('utf8');
    out.set(name, buf.subarray(i + 30 + n + e, i + 30 + n + e + size));
    i += 30 + n + e + size;
  }
  return out;
}

describe('sign-in dates', () => {
  it('reads the formats applications use', () => {
    const iso = '2026-05-01T10:00:00.000Z';
    const ms = Date.parse(iso);
    assert.equal(parseLoginDate(iso)?.toISOString(), iso);
    assert.equal(parseLoginDate(String((ms + 11_644_473_600_000) * 10_000))?.toISOString(), iso, 'AD FILETIME');
    assert.equal(parseLoginDate('20260501100000.0Z')?.toISOString(), iso, 'LDAP generalized time');
    assert.equal(parseLoginDate(ms)?.toISOString(), iso, 'milliseconds');
    assert.equal(parseLoginDate(ms / 1000)?.toISOString(), iso, 'seconds');
    assert.equal(parseLoginDate('0'), null);
    assert.equal(parseLoginDate('9223372036854775807'), null, 'AD "never"');
    assert.equal(parseLoginDate('not a date'), null);
    assert.equal(parseLoginDate(['2026-05-01T10:00:00Z'])?.toISOString(), iso, 'first value of a list');
  });
});

describe('license reclaim', () => {
  it('lists leavers’ enabled accounts and dormant accounts with their cost', async () => {
    const o = await reclaimOverview(t, { sources: { 'Active Directory': { cost: 12.5, lastLogin: 'lastLogonTimestamp' }, Salesforce: { cost: 150 } } }, { now: NOW });
    const left = o.rows.filter((r) => r.reason === 'Person has left');
    assert.deepEqual(left.map((r) => [r.person, r.source, r.account]), [['Carl Diaz', 'Active Directory', 'carl'], ['Dana Fox', 'Active Directory', 'dana']], 'Workday is authoritative and disabled accounts are skipped');
    const dormant = o.rows.filter((r) => r.reason !== 'Person has left');
    assert.deepEqual(dormant.map((r) => [r.account, r.reason, r.daysSince, r.person ?? null]), [['user3', 'Never signed in', null, null], ['user1', 'No sign-in for a long time', 200, 'User 0001']]);
    const ad = o.sources.find((s) => s.source === 'Active Directory')!;
    assert.deepEqual([ad.leaver, ad.dormant, ad.monthly, ad.yearly], [2, 2, 50, 600]);
    assert.deepEqual([o.totals.accounts, o.totals.monthly, o.totals.yearly, o.totals.priced], [4, 50, 600, true]);
  });
  it('says what to set up when no sign-in attribute or cost is known', async () => {
    const o = await reclaimOverview(t, {}, { now: NOW });
    assert.equal(o.totals.dormant, 0);
    assert.ok(o.notes.some((n) => /sign-in date attribute/.test(n)));
    assert.ok(o.notes.some((n) => /monthly cost/.test(n)));
    const typo = await reclaimOverview(t, { sources: { 'Active Directory': { lastLogin: 'lastLogin' } } }, { now: NOW });
    assert.ok(typo.notes.some((n) => /no account has the attribute "lastLogin"/.test(n)));
  });
});

describe('separation of duties', () => {
  it('finds people who hold both sides of a rule', async () => {
    const rules = [
      { name: 'Admin and VPN', sideA: ['Domain Admins (Active Directory)', 'SF Admin'], sideB: ['vpn users'] },
      { name: 'Finance and SF admin', sideA: ['Finance'], sideB: ['SF Admin (Workday)'] },
    ];
    const o = await sodOverview(t, rules);
    assert.deepEqual(o.violations.map((v) => [v.rule, v.person, v.heldA, v.heldB]), [['Admin and VPN', 'Carl Diaz', ['SF Admin (Salesforce)'], ['VPN Users (Active Directory)']]]);
    assert.deepEqual(o.rules.map((r) => r.violations), [1, 0], 'the source must match when one is given');
    assert.equal(o.peopleChecked, FILLER_COUNT + 4);
  });
  it('checks rules before saving them', () => {
    assert.deepEqual(validateSodRules([{ name: 'x', sideA: ['a'], sideB: [] }, { name: 'X', sideA: ['a'], sideB: ['b'] }, { sideA: ['a'], sideB: ['b'] }]).problems, ['x: both sides need at least one access item', 'X: the name is used twice', 'Rule 3: give the rule a name']);
    assert.deepEqual(validateSodRules('nope').problems, ['Rules must be a list']);
  });
});

describe('access request insights', () => {
  it('measures approval speed per approver and per item', async () => {
    const o = await requestInsights(t, { now: NOW, days: 90 });
    assert.deepEqual(o.totals, { requests: 6, completed: 2, rejected: 1, cancelled: 0, failed: 0, open: 3, medianHoursToApprove: 4.5, medianHoursToComplete: 18 });
    assert.deepEqual(o.approvers.map((a) => [a.name, a.decisions, a.approved, a.rejected, a.medianHours, a.pending, a.oldestPendingDays]), [
      ['Bob Stone', 2, 2, 0, 4.5, 1, 10],
      ['Frank Ito', 1, 0, 1, 48, 0, null],
    ]);
    const sf = o.items.find((i) => i.name === 'SF Admin')!;
    assert.deepEqual([sf.requests, sf.rejected, sf.rejectRate], [2, 1, 100]);
    assert.equal(o.weekly.reduce((n, w) => n + w.requests, 0), 6);
  });
});

describe('role mining', () => {
  it('suggests access most people in a group share, and marks what a role already gives', async () => {
    const o = await roleMining(t, { attribute: 'department', minGroup: 1, minShare: 80 });
    const ops = o.candidates.find((c) => c.value === 'Operations')!;
    assert.equal(ops.members, FILLER_COUNT);
    assert.deepEqual(ops.items.map((i) => [i.name, i.source, i.share, i.covered]), [['VPN Users', 'Active Directory', 100, true]], 'VPN comes with the Operations role');
    const sales = o.candidates.find((c) => c.value === 'Sales')!;
    assert.equal(sales.members, 1, 'Carl is inactive and left out');
    assert.deepEqual(sales.items.map((i) => [i.name, i.covered]), [['SF User <script>alert(1)</script>', false]]);
    assert.equal(o.candidates[0]!.newItems > 0, true, 'groups with new items come first');
    const none = await roleMining(t, { attribute: 'costCenter' });
    assert.deepEqual([none.candidates.length, /Nobody has a value/.test(none.notes[0]!)], [0, true]);
  });
});

describe('configuration change history', () => {
  it('keeps a snapshot per day and shows what changed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'iscr-changes-'));
    const h = new ChangeHistory(dir);
    const s1 = await takeSnapshot(t, 'acme', new Date('2026-11-01T08:00:00Z'));
    assert.deepEqual(Object.keys(s1.errors), []);
    assert.equal(h.save(s1), '2026-11-01');
    const s2 = JSON.parse(JSON.stringify(s1)) as typeof s1;
    s2.taken = '2026-11-02T08:00:00.000Z';
    delete s2.kinds.transforms!['Unused Trim'];
    s2.kinds.transforms!['New Lower'] = { type: 'lower' };
    (s2.kinds.roles!['Finance'] as Record<string, unknown>)['requestable'] = false;
    h.save(s2);
    assert.deepEqual(h.list('acme'), ['2026-11-02', '2026-11-01']);
    const file = join(dir, 'acme', '2026-11-01.json');
    if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
    const d = diffSnapshots(h.load('acme', '2026-11-01')!, h.load('acme', '2026-11-02')!);
    const tr = d.find((k) => k.kind === 'transforms')!;
    assert.deepEqual([tr.onlyA, tr.onlyB], [['Unused Trim'], ['New Lower']], 'removed and added');
    assert.deepEqual(d.find((k) => k.kind === 'roles')!.different, [{ name: 'Finance', differences: [{ path: 'requestable', a: 'true', b: 'false' }] }]);
    assert.equal(JSON.stringify(s1).includes('secret-pw'), false, 'secrets are not stored');
    assert.equal(h.load('acme', '../etc'), undefined);
  });
  it('the scheduled instant check saves one snapshot a day', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'iscr-runner-'));
    const config = parseConfig(
      { output: { dir: 'out' }, jobs: [{ name: 'daily', report: '@instant-check', formats: ['csv'] }, { name: 'quiet', report: '@instant-check', formats: ['csv'], configSnapshot: false }] },
      join(dir, 'schedules.yaml'),
      { ISC_BASE_URL: 'https://acme.api.identitynow.com', ISC_CLIENT_ID: 'id', ISC_CLIENT_SECRET: 's' },
    );
    await runOnce(config, ['daily'], { transport: t, now: () => NOW, log: () => {} });
    const days = new ChangeHistory(join(dir, 'changes')).list(t.label);
    assert.deepEqual(days, [NOW.toISOString().slice(0, 10)]);
    assert.equal(config.jobs[1]!.configSnapshot, false);
  });
});

describe('audit evidence pack', () => {
  it('builds a zip with a README, a manifest and SHA-256 fingerprints', async () => {
    const pack = await buildEvidencePack({
      transport: t,
      tenant: 'acme.api.identitynow.com',
      loadReport: (id) => loadReport(id),
      sections: ['leavers-active', 'privileged', 'sod', 'access-by-application'],
      days: 365,
      sodRules: [{ name: 'Admin and VPN', sideA: ['SF Admin'], sideB: ['VPN Users'] }],
      version: '9.9.9',
      generatedBy: 'Alice Ng',
      now: NOW,
    });
    assert.equal(pack.fileName, 'audit-evidence-acme.api.identitynow.com-2026-11-20.zip');
    const files = unzip(pack.zip);
    assert.deepEqual([...files.keys()], ['README.txt', 'manifest.json', '01-access-by-application.xlsx', '02-leavers-active.xlsx', '03-privileged.xlsx', '04-sod.xlsx', 'SHA256SUMS.txt'], 'in the order of the pack, whatever order was asked');
    const sums = files.get('SHA256SUMS.txt')!.toString('utf8').trim().split('\n');
    assert.equal(sums.length, 6);
    for (const line of sums) {
      const [hash, name] = line.split('  ');
      assert.equal(createHash('sha256').update(files.get(name!)!).digest('hex'), hash, name);
    }
    const readme = files.get('README.txt')!.toString('utf8');
    assert.match(readme, /Produced by:   Alice Ng/);
    assert.match(readme, /04-sod\.xlsx: Separation of duties violations \(1 rows\)/);
    assert.equal(pack.files.find((f) => f.section.startsWith('Leavers'))!.rows, 2);
    const manifest = JSON.parse(files.get('manifest.json')!.toString('utf8')) as { files: { sha256: string; name: string }[] };
    assert.equal(manifest.files[0]!.sha256, sums.find((l) => l.endsWith('01-access-by-application.xlsx'))!.split('  ')[0]);
  });
  it('notes a part it could not build and keeps the rest', async () => {
    const pack = await buildEvidencePack({ transport: t, tenant: 'acme', loadReport: (id) => loadReport(id), sections: ['sod', 'orphans'], days: 30, sodRules: [], version: '1', now: NOW });
    assert.deepEqual(pack.files.map((f) => [f.section, f.error ?? 'ok']), [['Accounts not linked to any person', 'ok'], ['Separation of duties violations', 'No separation of duties rules are defined yet.']]);
    assert.match(unzip(pack.zip).get('README.txt')!.toString('utf8'), /NOT INCLUDED \(No separation of duties rules/);
    await assert.rejects(buildEvidencePack({ transport: t, tenant: 'acme', loadReport: (id) => loadReport(id), sections: [], days: 30, sodRules: [], version: '1' }), /at least one/);
  });
});

describe('report packs', () => {
  it('round-trips reports and says what each one would do', () => {
    const mine = 'id: my-vpn\nname: VPN users\nfrom: { dataset: identities }\ncolumns:\n  - { field: identity.name }\n';
    const text = JSON.stringify(makePack([{ id: 'my-vpn', name: 'VPN users', yaml: mine }, { id: 'all-sources', name: 'All sources', yaml: 'id: all-sources\nname: All sources\nfrom: { dataset: sources }\ncolumns: [{ field: name }]\n' }, { id: 'bad', name: 'Bad', yaml: 'id: bad\nname: Bad\nfrom: { dataset: nothing }\n' }]));
    const r = readPack(text, { builtin: new Set(['all-sources']), custom: new Set() });
    assert.deepEqual(r.entries.map((e) => e.status), ['new', 'built in', 'problem']);
    assert.ok(r.entries[2]!.problems.length > 0);
    assert.equal(readPack(text, { builtin: new Set(), custom: new Set(['my-vpn']) }).entries[0]!.status, 'replaces yours');
    assert.throws(() => readPack('{"reports":[]}', { builtin: new Set(), custom: new Set() }), /not an IdentityScope report pack/);
    assert.throws(() => readPack('nope', { builtin: new Set(), custom: new Set() }), /not valid JSON/);
  });
});

describe('screen endpoints', () => {
  let ui: UiServer;
  let base: string;
  const reportsDir = mkdtempSync(join(tmpdir(), 'iscr-ins-r-'));
  const home = mkdtempSync(join(tmpdir(), 'iscr-ins-h-'));
  before(async () => {
    ui = await startUiServer({ reportsDir, home, version: '9.9.9', env: { ISC_BASE_URL: mock.url, ISC_CLIENT_ID: 'test-client', ISC_CLIENT_SECRET: 'test-secret' } });
    base = ui.url.split('/#')[0]!;
  });
  after(() => ui.close());
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const res = await fetch(base + path, { method, headers: { 'x-isc-reports-key': ui.token, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const buf = Buffer.from(await res.arrayBuffer());
    let data: Record<string, unknown> = {};
    try {
      data = JSON.parse(buf.toString('utf8')) as Record<string, unknown>;
    } catch {
      /* binary */
    }
    return { status: res.status, data, buf, res };
  };
  const done = async (job: string) => {
    for (let i = 0; i < 200; i++) {
      const s = await call(`/api/jobs/${job}`);
      if (s.data['state'] !== 'running') return s.data;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('job did not finish');
  };

  it('saves settings, runs every insight and downloads the evidence pack', async () => {
    assert.equal((await call('/api/connect', 'POST', { useSaved: true })).status, 200);
    const bad = await call('/api/reclaim/settings', 'PUT', { dormantDays: 2, sources: { AD: { cost: -1, lastLogin: 'a b' } } });
    assert.equal(bad.status, 400);
    assert.equal((await call('/api/reclaim/settings', 'PUT', { dormantDays: 90, currency: 'USD', sources: { 'Active Directory': { cost: 10, lastLogin: 'lastLogonTimestamp' }, Workday: { cost: '' } } })).status, 200);
    assert.equal((await call('/api/sod/run', 'POST', {})).status, 400, 'no rules yet');
    assert.equal((await call('/api/sod/rules', 'PUT', { rules: [{ name: 'Admin and VPN', sideA: ['SF Admin'], sideB: ['VPN Users'] }] })).status, 200);
    const st = await call('/api/insights/settings');
    assert.deepEqual(st.data['reclaim'], { dormantDays: 90, currency: 'USD', sources: { 'Active Directory': { cost: 10, lastLogin: 'lastLogonTimestamp' } } });

    const reclaim = await done(String((await call('/api/reclaim/run', 'POST', {})).data['job']));
    assert.equal((reclaim['extra'] as { totals: { monthly: number } }).totals.monthly, 40);
    const sod = await done(String((await call('/api/sod/run', 'POST', {})).data['job']));
    assert.equal((sod['extra'] as { violations: unknown[] }).violations.length, 1);
    const req = await done(String((await call('/api/requests/run', 'POST', { days: 90 })).data['job']));
    assert.equal((req['extra'] as { totals: { requests: number } }).totals.requests >= 4, true);
    assert.equal((await call('/api/mining/run', 'POST', { attribute: 'bad name!' })).status, 400);
    const mining = await done(String((await call('/api/mining/run', 'POST', { attribute: 'department', minGroup: 1 })).data['job']));
    assert.ok((mining['extra'] as { candidates: unknown[] }).candidates.length >= 1);

    const snap = await done(String((await call('/api/changes/snapshot', 'POST', {})).data['job']));
    assert.equal(snap['state'], 'done');
    const days = (await call('/api/changes')).data['days'] as string[];
    assert.equal(days.length, 1);
    const diff = await call(`/api/changes/diff?from=${days[0]}&to=${days[0]}`);
    assert.equal((diff.data['kinds'] as { different: unknown[] }[]).every((k) => k.different.length === 0), true);
    assert.equal((await call('/api/changes/diff?from=2020-01-01&to=2020-01-02')).status, 404);

    const ev = String((await call('/api/evidence/run', 'POST', { sections: ['privileged', 'sod'], days: 90 })).data['job']);
    await done(ev);
    const zipRes = await call(`/api/evidence/${ev}/download`);
    assert.equal(zipRes.res.headers.get('content-type'), 'application/zip');
    assert.ok(unzip(zipRes.buf).has('SHA256SUMS.txt'));
    const noKey = await fetch(`${base}/api/evidence/${ev}/download`);
    assert.equal(noKey.status, 401, 'downloads need the key too');
  });

  it('exports and imports report packs', async () => {
    const exp = await call('/api/packs/download?ids=all-sources,privileged-access');
    const text = exp.buf.toString('utf8');
    assert.match(exp.res.headers.get('content-disposition') ?? '', /identityscope-reports-/);
    const changed = text.replace(/id: all-sources/, 'id: my-sources');
    const pre = await call('/api/packs/preview', 'POST', { text: changed });
    assert.deepEqual((pre.data['entries'] as { status: string }[]).map((e) => e.status), ['new', 'built in']);
    const imp = await call('/api/packs/import', 'POST', { text: changed, ids: ['my-sources', 'privileged-access'] });
    assert.deepEqual(imp.data['saved'], ['my-sources'], 'built-in reports are never overwritten');
    assert.deepEqual(readdirSync(reportsDir), ['my-sources.yaml']);
  });
});
