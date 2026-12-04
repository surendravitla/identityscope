// Large-tenant stress test. Runs the heavy features against a made-up tenant of any size, each in
// its own process with a fixed memory limit, and reports time, peak memory and pass/fail.
//   npm run build && node scripts/stress.mjs            (200,000 people, 2 GB limit)
//   node scripts/stress.mjs --people 500000 --memory 3072 --only readPeople
// Nothing is sent anywhere: the "tenant" is generated in memory.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const PEOPLE = Number(arg('people', 200000));
const MEMORY = Number(arg('memory', 2048));
// How much access one person holds. Real tenants often have several hundred items per person.
const ACCESS = Number(arg('access', 40));
// How many entitlements the tenant has in all. Large tenants have one or two million.
const ENTS = Number(arg('entitlements', 20000));
const NOW = new Date('2026-11-20T12:00:00Z');
const day = (d) => new Date(NOW.getTime() - d * 86400000).toISOString();
const pad = (n) => String(n).padStart(8, '0');
const SOURCES = Array.from({ length: 60 }, (_, i) => ({ id: `src${i}`, name: `Source ${i}`, type: i === 0 ? 'Workday' : 'Active Directory', authoritative: i === 0, deleteThreshold: 10, owner: { id: 'i00000001', name: 'u1' }, connectorAttributes: {} }));
const DEPTS = ['Finance', 'Sales', 'IT', 'HR', 'Ops', 'Legal', 'R&D', 'Support'];

function identity(i) {
  const left = i % 20 === 0;
  return {
    id: `i${pad(i)}`, name: `u${i}`, displayName: `Person ${i}`, email: `u${i}@example.com`, inactive: left, isManager: i % 10 === 1,
    created: day(400 + (i % 300)), modified: day(i % 60),
    attributes: { cloudLifecycleState: left ? 'terminated' : 'active', department: DEPTS[i % 8], title: `Title ${i % 50}`, location: `Site ${i % 30}`, employeeType: i % 7 ? 'employee' : 'contractor', startDate: '2024-01-01', endDate: i % 7 ? null : '2026-12-01', firstname: 'A', lastname: 'B', uid: `u${i}`, phone: '555-0100', country: 'US', costCenter: `CC${i % 100}`, company: 'Acme', displayName: `Person ${i}`, email: `u${i}@example.com` },
    manager: i > 10 ? { id: `i${pad(i - (i % 10) + 1)}`, name: `u${i - (i % 10) + 1}`, displayName: `Person ${i - (i % 10) + 1}` } : null,
    identityProfile: { id: `p${i % 3}`, name: `Profile ${i % 3}` }, source: { id: 'src0', name: 'Source 0' },
    accounts: Array.from({ length: 4 }, (_, k) => ({ id: `a${i}-${k}`, accountId: `u${i}`, name: `u${i}`, source: { id: `src${k}`, name: `Source ${k}` }, disabled: left && k !== 2, privileged: k === 3 && i % 50 === 0 })),
    access: Array.from({ length: ACCESS }, (_, k) => k < ACCESS - 10
      ? { id: `e${(i * 7 + k * 131) % 20000}`, name: `Ent ${(i * 7 + k * 131) % 20000}`, displayName: `Ent ${(i * 7 + k * 131) % 20000}`, type: 'ENTITLEMENT', source: { id: `src${1 + (k % 5)}`, name: `Source ${1 + (k % 5)}` }, privileged: k === 0 && i % 40 === 0, standalone: k % 4 === 0, attribute: 'memberOf', value: `cn=g${k}` }
      : k < ACCESS - 4 ? { id: `ap${(i + k) % 5000}`, name: `AP ${(i + k) % 5000}`, displayName: `AP ${(i + k) % 5000}`, type: 'ACCESS_PROFILE', source: { name: 'Source 1' } }
      : { id: `r${(i + k) % 2000}`, name: `Role ${(i + k) % 2000}`, displayName: `Role ${(i + k) % 2000}`, type: 'ROLE' }),
  };
}
const activity = (i) => ({ id: `x${pad(i)}`, created: day((i % 14) + 0.5), modified: day((i % 14) + 0.4), stage: 'Completed', status: i % 30 ? 'Complete' : 'Failed', action: 'Modify', sources: `Source ${1 + (i % 5)}`, recipient: { id: `i${pad(1 + (i % PEOPLE))}`, name: `u${1 + (i % PEOPLE)}` }, requester: { name: 'SYSTEM' },
  accountRequests: [{ op: ['Modify', 'Disable', 'Create', 'Enable'][i % 4], source: { id: `src${1 + (i % 5)}`, name: `Source ${1 + (i % 5)}` }, accountId: `u${i}`, result: { status: 'COMMITTED' }, attributeRequests: [{ name: 'memberOf', op: i % 2 ? 'Add' : 'Remove', value: `cn=g${i % 300}` }, { name: 'title', op: 'Set', value: `T${i % 9}` }] }] });
const event = (i) => ({ id: `v${pad(i)}`, created: day(i % 30), name: ['Lifecycle State Changed', 'Aggregate Source Account Passed', 'Password Change Passed', 'Authentication Request Failed', 'Update Role Passed'][i % 5], technicalName: 'X', type: ['IDENTITY_MANAGEMENT', 'SOURCE_MANAGEMENT', 'PASSWORD_ACTIVITY', 'AUTH', 'SYSTEM_CONFIG'][i % 5], operation: 'UPDATE', status: i % 9 ? 'PASSED' : 'FAILED', actor: { name: `u${1 + (i % 500)}` }, target: { name: `u${1 + (i % PEOPLE)}` }, attributes: { sourceName: `Source ${i % 60}`, info: 'x'.repeat(80) } });
const account = (i) => ({ origin: i % 3 ? 'PROVISIONED' : 'AGGREGATED', hasEntitlements: i % 2 === 0, id: `acc${pad(i)}`, name: `u${i >> 2}`, nativeIdentity: `u${i >> 2}`, sourceId: `src${i % 4}`, sourceName: `Source ${i % 4}`, identityId: `i${pad(1 + (i >> 2))}`, identity: { id: `i${pad(1 + (i >> 2))}`, name: `Person ${1 + (i >> 2)}` }, disabled: i % 25 === 0, uncorrelated: i % 400 === 0, isMachine: i % 5000 === 0, hasEntitlements: true,
  attributes: { accountExpires: i % 3 ? '9223372036854775807' : String((NOW.getTime() + ((i % 90) - 10) * 86400000 + 11644473600000) * 10000), mail: `u${i >> 2}@example.com`, title: `Title ${(i >> 2) % 50}`, department: DEPTS[(i >> 2) % 8], sAMAccountName: `u${i >> 2}`, distinguishedName: `CN=u${i >> 2},OU=Users,DC=example,DC=com`, memberOf: ['cn=a', 'cn=b', 'cn=c'], lastLogonTimestamp: '133000000000000000', givenName: 'A', sn: 'B' } });
const LISTS = {
  '/sources/v1': [SOURCES.length, (i) => SOURCES[i]],
  '/accounts/v1': [PEOPLE * 4, account],
  '/entitlements/v1': [ENTS, (i) => ({ id: `e${i}`, name: `Ent ${i}`, value: `cn=g${i}`, attribute: 'memberOf', source: { id: `src${1 + (i % 5)}`, name: `Source ${1 + (i % 5)}` }, privileged: i % 100 === 0, requestable: i % 50 === 0, owner: i % 3 ? { id: `i${pad(1 + (i % 300))}`, name: `u${1 + (i % 300)}` } : null, description: i % 4 ? 'd' : null })],
  '/roles/v1': [2000, (i) => ({ id: `r${i}`, name: `Role ${i}`, enabled: true, requestable: i % 2 === 0, owner: { id: 'i00000002', name: 'u2' }, membership: { type: 'STANDARD' }, accessProfiles: [{ id: `ap${i}` }, { id: `ap${i + 1}` }], entitlements: [], accessRequestConfig: { approvalSchemes: [{ approverType: 'MANAGER' }] } })],
  '/access-profiles/v1': [5000, (i) => ({ id: `ap${i}`, name: `AP ${i}`, enabled: true, requestable: true, owner: { id: 'i00000002', name: 'u2' }, source: { id: 'src1', name: 'Source 1' }, entitlements: Array.from({ length: 8 }, (_, k) => ({ id: `e${i + k}`, name: `Ent ${i + k}` })), accessRequestConfig: { approvalSchemes: [{ approverType: 'OWNER' }] } })],
  '/workgroups/v1': [50, (i) => ({ id: `g${i}`, name: `Group ${i}`, memberCount: 3, connectionCount: i % 4, owner: { id: 'i00000002', name: 'u2' } })],
  '/identity-profiles/v1': [3, (i) => ({ id: `p${i}`, name: `Profile ${i}`, authoritativeSource: { id: 'src0', name: 'Source 0' } })],
  '/campaigns/v1': [6, (i) => ({ id: `c${i}`, name: `Campaign ${i}`, status: 'COMPLETED', created: day(20 + i) })],
  '/certifications/v1': [400, (i) => ({ id: `k${i}`, name: `Cert ${i}`, reviewer: { id: `i${pad(1 + i)}`, name: `u${1 + i}` }, signed: day(5), decisionsMade: 5, decisionsTotal: 5, campaign: { id: 'c0' } })],
  '/access-request-status/v1': [Math.floor(PEOPLE / 4), (i) => ({ accessRequestId: `q${i}`, name: `Ent ${i % 500}`, type: 'ENTITLEMENT', requestType: 'GRANT_ACCESS', state: i % 11 ? 'REQUEST_COMPLETED' : 'EXECUTING', created: day(i % 300), modified: day(i % 300), requester: { id: `i${pad(1 + (i % 999))}`, name: `u${1 + (i % 999)}` }, requestedFor: { id: `i${pad(1 + (i % PEOPLE))}`, name: `u${1 + (i % PEOPLE)}` }, removeDate: i % 13 ? null : day(-5), approvalDetails: [{ status: i % 11 ? 'APPROVED' : 'PENDING', scheme: 'MANAGER', currentOwner: { type: 'IDENTITY', id: `i${pad(1 + (i % 50))}`, name: `u${1 + (i % 50)}` }, modified: day((i % 300) - 0.2), comment: 'ok' }] })],
};
export function bigTenant() {
  const calls = { n: 0 };
  const pick = (doc, fields) => {
    if (!fields) return doc;
    const out = {};
    for (const f of fields) { const top = f.split('.')[0]; if (top in doc) out[top] = doc[top]; }
    out.id = doc.id;
    return out;
  };
  return {
    calls,
    async request(req) {
      calls.n++;
      const q = req.query ?? {};
      if (req.path === '/search/v1') {
        const b = req.body; const index = b.indices[0]; const text = b.query.query; const limit = Number(q.limit ?? 250);
        const [total, make] = index === 'identities' ? [PEOPLE, (i) => identity(i + 1)] : index === 'accountactivities' ? [PEOPLE, activity] : [PEOPLE, event];
        const fields = b.queryResultFilter?.includes;
        const ids = /(?:^|\s|\()(?:id|recipient\.id):\(?("[^)]*")\)?/.exec(text);
        if (index === 'identities' && ids) return { data: [...ids[1].matchAll(/"i(\d+)"/g)].map((m) => pick(identity(Number(m[1])), fields)), headers: {} };
        if (q.count) return { data: [], headers: { 'x-total-count': String(/@access|created:\[/.test(text) ? 37 : total) } };
        if (ids || /target\.name:|recipient\.id:/.test(text)) return { data: b.searchAfter ? [] : Array.from({ length: 5 }, (_, i) => pick(make(i), fields)), headers: {} };
        const start = b.searchAfter ? Number(String(b.searchAfter[0]).slice(1)) + (index === 'identities' ? 0 : 1) : 0;
        return { data: Array.from({ length: Math.max(0, Math.min(limit, total - start)) }, (_, k) => pick(make(start + k), fields)), headers: {} };
      }
      const m = /^\/identity-profiles\/v1\/[^/]+\/lifecycle-states$/.test(req.path);
      if (m) return { data: [{ name: 'Active', technicalName: 'active', enabled: true, accountActions: [{ action: 'ENABLE', sourceIds: ['src1'] }], accessProfileIds: ['ap1'] }, { name: 'Terminated', technicalName: 'terminated', enabled: true, identityState: 'INACTIVE_LONG_TERM', accountActions: [{ action: 'DISABLE', sourceIds: ['src1', 'src2'] }] }], headers: {} };
      if (/\/members$/.test(req.path)) return { data: Number(q.offset ?? 0) ? [] : [{ id: 'i00000003', name: 'u3' }], headers: {} };
      if (/access-review-items$/.test(req.path)) return { data: Number(q.offset ?? 0) ? [] : Array.from({ length: 20 }, (_, k) => ({ decision: k % 4 ? 'APPROVE' : 'REVOKE', identitySummary: { identityId: `i${pad(100 + k)}`, name: `u${100 + k}` }, accessSummary: { access: { id: `e${k}`, name: `Ent ${k}`, type: 'ENTITLEMENT' } } })), headers: {} };
      if (/attribute-sync-config$/.test(req.path)) return { data: { attributes: [{ name: 'email', target: 'mail', enabled: true }, { name: 'title', target: 'title', enabled: true }] }, headers: {} };
      const L = LISTS[req.path];
      if (!L) return { data: [], headers: {} };
      const [all, make] = L;
      const f = String(q.filters ?? '');
      const off = Number(q.offset ?? 0); const lim = Number(q.limit ?? 250);
      if (off + lim > 10000 && off >= 10000) throw Object.assign(new Error('offset beyond 10,000 is refused, as in ISC'), { status: 400 });
      // Every item i was "created" at T0 + i minutes, so created ranges select a slice, as in ISC.
      const STEP = 60000; const T0 = Math.floor((NOW.getTime() - all * STEP) / 1000) * 1000;
      let lo = 0; let hi = all;
      for (const m of f.matchAll(/created ge "?([^") ]+)/g)) lo = Math.max(lo, Math.ceil((Date.parse(m[1]) - T0) / STEP));
      const lt = /created lt ([^) ]+)/.exec(f); const le = /created le ([^) ]+)/.exec(f);
      if (lt) hi = Math.min(hi, Math.ceil((Date.parse(lt[1]) - T0) / STEP));
      if (le) hi = Math.min(hi, Math.floor((Date.parse(le[1]) - T0) / STEP) + 1);
      lo = Math.max(0, lo); hi = Math.max(lo, hi);
      const sid = req.path === '/accounts/v1' ? /sourceId eq "src(\d+)"/.exec(f) : null;
      const keep = (i) => (!sid || i % 4 === Number(sid[1])) && (!/uncorrelated eq true/.test(f) || i % 400 === 0);
      const sparse = sid || /uncorrelated eq true/.test(f);
      let idx;
      if (!sparse) idx = Array.from({ length: Math.max(0, Math.min(lim, hi - lo - off)) }, (_, k) => lo + off + k);
      else { idx = []; let seen = 0; for (let i = lo; i < hi && idx.length < lim; i++) if (keep(i)) { if (seen++ >= off) idx.push(i); } }
      const total = !sparse ? hi - lo : (sid && Number(sid[1]) > 3 ? 0 : Math.floor((hi - lo) / (sid ? 4 : 1) / (/uncorrelated eq true/.test(f) ? 100 : 1)));
      if (sid && Number(sid[1]) > 3) idx = [];
      return { data: idx.map((i) => ({ ...make(i), created: new Date(T0 + i * STEP).toISOString() })), headers: { 'x-total-count': String(total) } };
    },
  };
}

const D = (m) => import(new URL(`../dist/${m}`, import.meta.url).href);
const CASES = {
  'Instant check (all checks)': async (t) => { const { runChecks } = await D('core/checks.js'); const { parseDefinition } = await D('core/definition.js'); const r = await runChecks({ transport: t, now: NOW, only: process.env.STRESS_CHECK ? [process.env.STRESS_CHECK] : undefined, loadReport: (id) => parseDefinition(readFileSync(new URL(`../reports/${id}.yaml`, import.meta.url), 'utf8')) }); const bad = r.filter((x) => x.status === 'error'); if (bad.length) throw new Error(bad.map((x) => `${x.id}: ${x.error}`).join('; ')); return `${r.length} checks`; },
  'Missed joiners (with evidence data)': async (t) => { const m = await D('core/lifecycle-gaps.js'); const p = await m.readPeople(t, { access: 'model', attributes: [] }); return `${m.missedJoiners(p, { now: NOW }).rows.length} rows`; },
  'Missed leavers': async (t) => { const m = await D('core/lifecycle-gaps.js'); const w = m.leaverWork(); for await (const p of m.eachPerson(t, { access: 'model', attributes: [] })) w.add(p); return `${w.done().rows.length} rows`; },
  'Mover leftovers': async (t) => { const m = await D('core/lifecycle-gaps.js'); return `${(await m.moverLeftoversStreamed(t, { groupBy: 'department' })).rows.length} rows`; },
  'Outside roles': async (t) => { const m = await D('core/model-insights.js'); const o = await m.accessOutsideModel(t); return `${o.totals.direct} direct`; },
  'Several accounts': async (t) => { const m = await D('core/model-insights.js'); return `${(await m.multipleAccounts(t)).rows.length} rows`; },
  'What is in every role': async (t) => { const m = await D('core/model-insights.js'); return `${(await m.roleComposition(t)).rows.length} rows`; },
  'Service accounts (no MIS)': async (t) => { const m = await D('core/model-insights.js'); const t2 = { request: (r) => (r.path === '/machine-accounts/v1' ? Promise.reject(Object.assign(new Error('x'), { status: 403 })) : t.request(r)) }; return `${(await m.serviceAccounts(t2, { now: NOW })).rows.length} rows`; },
  'Manager left': async (t) => { const m = await D('core/operations-watch.js'); return `${(await m.managerLeft(t)).rows.length} rows`; },
  'Provisioning loops': async (t) => { const m = await D('core/operations-watch.js'); return `${(await m.provisioningLoops(t, { now: NOW })).rows.length} rows`; },
  'Changed outside ISC': async (t) => { const m = await D('core/operations-watch.js'); return `${(await m.changesOutsideIsc(t, { now: NOW, sourceIds: ['src1'] })).rows.length} rows`; },
  'Attribute sync drift': async (t) => { const m = await D('core/operations-watch.js'); return `${(await m.attributeSyncDrift(t, { now: NOW, sourceId: 'src1' })).totals.drifted} drifted`; },
  'Leaver removal times': async (t) => { const m = await D('core/operations-watch.js'); return `${(await m.leaverRemovalTimes(t, { now: NOW })).rows.length} rows`; },
  'Accounts expiring': async (t) => { const m = await D('core/governance-trail.js'); return `${(await m.accountExpiry(t, { now: NOW, sourceIds: ['src1'] })).rows.length} rows`; },
  'Request trail (365 days)': async (t) => { const m = await D('core/governance-trail.js'); return `${(await m.requestTrail(t, { now: NOW, days: 365 })).requests.length} requests`; },
  'Self-approvals': async (t) => { const m = await D('core/threat-signals.js'); const o = await m.selfApprovals(t, { now: NOW, days: 365 }); return `${o.totals.requests} requests`; },
  'Sign-in signals': async (t) => { const m = await D('core/threat-signals.js'); return `${(await m.signInSignals(t, { now: NOW, days: 30 })).totals.events} events`; },
  'Admin activity': async (t) => { const m = await D('core/threat-signals.js'); return `${(await m.adminActivity(t, { now: NOW, days: 30 })).totals.events} events`; },
  'Access spikes': async (t) => { const m = await D('core/threat-signals.js'); return `${(await m.accessSpikes(t, { now: NOW, days: 14 })).totals.activities} activities`; },
  'Privileged access gained (second look)': async (t) => { const m = await D('core/threat-watch.js'); const first = await m.privilegedGained(t, { now: NOW }); const o = await m.privilegedGained(t, { now: NOW, previous: { taken: day(7), keys: first.keys.filter((_, i) => i % 50 !== 0) } }); return `${o.totals.holdings} held, ${o.totals.fresh} new`; },
  'Accounts created outside ISC': async (t) => { const m = await D('core/threat-watch.js'); const o = await m.accountsOutsideIsc(t, { now: NOW, days: 7 }); return `${o.rows.length + o.more} accounts`; },
  'Joiners and leavers coming up': async (t) => { const m = await D('core/preview.js'); const o = await m.jmlPreview(t, { now: NOW, days: 14 }); return `${o.totals.checked} read, ${o.rows.length} rows`; },
  'Stuck requests': async (t) => { const m = await D('core/preview.js'); const o = await m.stuckRequests(t, { now: NOW, hours: 24 }); return `${o.totals.running} running`; },
  'What ISC recorded (30 days)': async (t) => { const m = await D('core/logs.js'); const o = await m.sourceLog(t, { now: NOW, days: 30 }); return `${o.rows.length + o.more} entries`; },
  'ccg.log reader (5,000,000 lines)': async () => { const m = await D('core/logs.js'); const r = m.ccgReader({ level: 'WARN' }); for (let i = 0; i < 5_000_000; i++) r.add(JSON.stringify({ '@timestamp': new Date(NOW.getTime() - i * 50).toISOString(), level: i % 7 === 0 ? 'ERROR' : i % 5 === 0 ? 'WARN' : 'INFO', message: i % 7 === 0 ? `Failed to read CN=User ${i},OU=Staff,DC=acme,DC=com (${i % 300} of kind ${i % 4000})` : `Processed object ${i}`, Application: `Source ${i % 60} [source]`, Operation: 'Aggregate', exception: i % 7 === 0 ? 'java.net.SocketTimeoutException: Read timed out\n\tat a.b.c' : undefined })); const o = r.done(); return `${o.totals.errors} errors in ${o.totals.groups} groups`; },
  'Approver chain': async (t) => { const m = await D('core/governance-trail.js'); return `${(await m.approverChain(t)).rows.length} rows`; },
  'Provisioning speed': async (t) => { const m = await D('core/audit-readiness.js'); return `${(await m.provisioningSpeed(t, { now: NOW })).totals?.changes ?? 'ok'}`; },
  'Access outliers': async (t) => { const m = await D('core/audit-readiness.js'); return `${(await m.accessOutliers(t, {})).rows?.length ?? 'ok'} rows`; },
  'Identity data': async (t) => { const m = await D('core/audit-readiness.js'); await m.identityDataQuality(t, {}); return 'ok'; },
  'Find candidate roles': async (t) => { const m = await D('core/insights.js'); await m.roleMining(t, {}); return 'ok'; },
  'Ownership (reads every entitlement)': async (t) => { const m = await D('core/ownership.js'); const o = await m.ownershipOverview(t); return `${o.objects.length} owned objects, ${o.owners.length} owners`; },
  'Entitlement owners': async (t) => { const m = await D('core/operations-watch.js'); const o = await m.entitlementOwners(t); return `${o.owners.length} owners`; },
  'Report: entitlements without owner': async (t) => report(t, 'entitlements-without-owner'),
  'Report: managers and direct reports': async (t) => report(t, 'managers-and-direct-reports'),
  'Report: entitlement holders (every assignment)': async (t) => report(t, 'role-membership-counts'),
};
async function report(t, id) { const { runReport } = await D('core/engine.js'); const { parseDefinition } = await D('core/definition.js'); const r = await runReport(parseDefinition(readFileSync(new URL(`../reports/${id}.yaml`, import.meta.url), 'utf8')), { transport: t, now: NOW }); return `${r.rows.length} rows`; }

if (process.env.STRESS_CASE) {
  const t = bigTenant();
  let peak = 0; const tick = setInterval(() => { peak = Math.max(peak, process.memoryUsage().heapUsed); }, 100);
  const t0 = Date.now();
  try {
    const out = await CASES[process.env.STRESS_CASE](t);
    peak = Math.max(peak, process.memoryUsage().heapUsed);
    console.log(JSON.stringify({ ok: true, out, seconds: Math.round((Date.now() - t0) / 1000), peakMB: Math.round(peak / 1048576), calls: t.calls.n }));
  } catch (e) { console.log(JSON.stringify({ ok: false, out: String(e.message).slice(0, 160), seconds: Math.round((Date.now() - t0) / 1000), peakMB: Math.round(peak / 1048576) })); }
  clearInterval(tick);
} else {
  const only = arg('only');
  console.log(`Made-up tenant: ${PEOPLE.toLocaleString('en-US')} people, ${(PEOPLE * 4).toLocaleString('en-US')} accounts, ${(PEOPLE * 40).toLocaleString('en-US')} access assignments. Memory limit per feature: ${MEMORY} MB.\n`);
  let failed = 0;
  for (const name of Object.keys(CASES)) {
    if (only && !name.toLowerCase().includes(only.toLowerCase())) continue;
    const r = spawnSync(process.execPath, [`--max-old-space-size=${MEMORY}`, fileURLToPath(import.meta.url), '--people', String(PEOPLE), '--access', String(ACCESS), '--entitlements', String(ENTS)], { env: { ...process.env, STRESS_CASE: name }, encoding: 'utf8', timeout: 1800000 });
    let res; try { res = JSON.parse(r.stdout.trim().split('\n').pop()); } catch { res = { ok: false, out: /heap out of memory/.test(r.stderr) ? 'OUT OF MEMORY (process died)' : (r.stderr || 'no output').slice(-160), seconds: '?', peakMB: '?' }; }
    if (!res.ok) failed++;
    console.log(`${res.ok ? 'ok  ' : 'FAIL'} ${name.padEnd(46)} ${String(res.seconds).padStart(5)} s ${String(res.peakMB).padStart(6)} MB  ${res.out}`);
  }
  process.exitCode = failed ? 1 : 0;
}
