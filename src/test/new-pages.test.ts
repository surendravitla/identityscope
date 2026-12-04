import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inflateRawSync } from 'node:zlib';
import { collectArchitecture, docBlocks, transformInWords, triggerInWords, workflowInWords, workflowNodes } from '../core/architecture.js';
import { auditSample, campaignPreview, drawSample, goLiveChecklist } from '../core/auditkit.js';
import { DEPRECATED } from '../core/deprecated-list.js';
import { deprecatedStatus, findApiCalls, scanWorkflows } from '../core/deprecated.js';
import { HttpTransport } from '../core/http-transport.js';
import { incidentPack, leaverProof, whatBreaks, whyInRole } from '../core/investigate.js';
import { assertReadOnly, type Transport } from '../core/transport.js';
import { architectureDocx } from '../node/doc-docx.js';
import { architecturePdf } from '../node/doc-pdf.js';
import { startMockIsc } from './mock-isc.js';

describe('audit sample', () => {
  it('draws the same items for the same sample number, whatever order the data came in', () => {
    const items = Array.from({ length: 200 }, (_, i) => ({ id: `id-${i}` }));
    const a = drawSample(items, 10, 4242, (x) => x.id).map((x) => x.id);
    const b = drawSample([...items].reverse(), 10, 4242, (x) => x.id).map((x) => x.id);
    const c = drawSample(items, 10, 4243, (x) => x.id).map((x) => x.id);
    assert.deepEqual(a, b);
    assert.notDeepEqual(a, c);
    assert.equal(new Set(a).size, 10);
    assert.equal(drawSample(items.slice(0, 3), 10, 1, (x) => x.id).length, 3);
  });
});

describe('deprecated APIs', () => {
  it('finds API calls in text and marks the deprecated ones', () => {
    const path = Object.keys(DEPRECATED).find((p) => p.startsWith('/beta/') && !p.includes('{'))!;
    const calls = findApiCalls(`Invoke-RestMethod -Method ${DEPRECATED[path]![0]} "https://acme.api.identitynow.com${path}"\ncurl https://acme.api.identitynow.com/v3/sources\nGET /cc/api/source/list`);
    assert.equal(calls.find((c) => c.path === path)?.status, 'deprecated');
    assert.equal(calls.find((c) => c.path === '/v3/sources')?.status, 'current');
    assert.equal(calls.find((c) => c.path.startsWith('/cc/api'))?.status, 'legacy');
  });
  it('matches a path with an ID in it against the pattern in the list', () => {
    const withId = Object.keys(DEPRECATED).find((p) => p.includes('{'))!;
    const real = withId.replace(/\{[^}]+\}/g, '2c9180835d2e5168015d32f890ca1581');
    assert.equal(deprecatedStatus(real).status, 'deprecated');
    assert.equal(deprecatedStatus('/v3/no-such-thing').status, 'current');
  });
  it('knows which of its own calls are deprecated: only form definitions today', () => {
    // When SailPoint deprecates another API this program reads, this test fails and says which.
    const own = ['/access-profiles/v1', '/access-request-status/v1', '/accounts/v1', '/campaigns/v1', '/certifications/v1', '/connector-rules/v1', '/entitlements/v1', '/form-definitions/v1', '/identity-attributes/v1', '/identity-profiles/v1', '/machine-accounts/v1', '/managed-clients/v1', '/managed-clusters/v1', '/oauth-clients/v1', '/password-policies/v1', '/personal-access-tokens/v1', '/roles/v1', '/search/v1', '/segments/v1', '/sod-policies/v1', '/sources/v1', '/transforms/v1', '/trigger-subscriptions/v1', '/workflows/v1', '/workgroups/v1'];
    for (const p of own) assert.doesNotThrow(() => assertReadOnly({ method: p === '/search/v1' ? 'POST' : 'GET', path: p }));
    assert.deepEqual(own.filter((p) => deprecatedStatus(p, p === '/search/v1' ? 'POST' : 'GET').status !== 'current'), ['/form-definitions/v1']);
  });
});

describe('architecture document in words', () => {
  it('describes a workflow and its trigger', () => {
    const def = { start: 'a', steps: { a: { actionId: 'sp:get-identity', nextStep: 'b' }, b: { actionId: 'sp:send-email', nextStep: 'c' }, c: { type: 'success' } } };
    assert.equal(workflowInWords(def), 'reads identity data, then sends an email');
    assert.equal(triggerInWords({ type: 'EVENT', attributes: { id: 'idn:identity-created' } }), 'when an identity is created');
    assert.match(triggerInWords({ type: 'SCHEDULED', attributes: { cronString: '0 8 * * *' } }), /schedule/);
  });
});

describe('architecture document: transforms and workflows', () => {
  it('explains a transform step by step', () => {
    const t = { type: 'firstValid', attributes: { values: [{ type: 'accountAttribute', attributes: { sourceName: 'Workday', attributeName: 'WORK_EMAIL' } }, { type: 'static', attributes: { value: 'none' } }] } };
    assert.deepEqual(transformInWords(t), ['Takes WORK_EMAIL from Workday if it is filled.', 'Otherwise takes the fixed text "none".']);
    const nested = { type: 'lower', attributes: { input: { type: 'substring', attributes: { begin: 0, end: 3, input: { type: 'identityAttribute', attributes: { name: 'lastname' } } } } } };
    assert.deepEqual(transformInWords(nested), ['Takes the characters of the identity attribute lastname from position 0 up to position 3.', 'Writes the result so far in lower case.']);
    assert.match(transformInWords({ type: 'somethingNew', attributes: { a: 1 } })[0]!, /somethingNew/);
  });
  it('draws a workflow with its branches', () => {
    const def = { start: 'Get', steps: { Get: { actionId: 'sp:get-identity', nextStep: 'Has manager' }, 'Has manager': { type: 'choice', choices: [{ comparator: 'IsPresent', 'variableA.$': '$.manager', nextStep: 'Mail' }], defaultStep: 'End' }, Mail: { actionId: 'sp:send-email', nextStep: 'End' }, End: { type: 'success' } } };
    const n = workflowNodes({ type: 'EVENT', attributes: { id: 'idn:identity-attributes-changed' } }, def);
    assert.deepEqual(n.map((x) => x.kind), ['start', 'step', 'decision', 'step', 'end']);
    assert.match(n[2]!.text, /IsPresent .* → Mail; otherwise → End/);
  });
});

describe('new pages on the demo tenant (read-only)', () => {
  it('reads everything without a call outside the read allow-list', async () => {
    const mock = await startMockIsc();
    try {
      const http = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
      const asked: string[] = [];
      const t: Transport = { request: (r) => (asked.push(`${r.method} ${r.path}`), assertReadOnly(r), http.request(r)) };
      const arch = await collectArchitecture(t, { tenant: 'demo-tenant' });
      assert.ok(arch.chapters.length >= 10);
      assert.equal(arch.chapters[1]!.title, 'Gaps and risks');
      assert.ok(arch.chapters.some((c) => c.title.startsWith('Identity profile: ') && c.flows?.length === 2 && c.facts?.length === 4));
      assert.ok(arch.chapters.some((c) => c.title === 'Sources, one by one' && c.technical));
      const withNote = await collectArchitecture(t, { tenant: 'demo-tenant', chapterNotes: { 'Gaps and risks': 'Agreed with audit in May.' } });
      assert.ok(docBlocks(withNote, 'leadership').some((b) => b.type === 'note' && b.text === 'Agreed with audit in May.'));
      assert.ok(docBlocks(arch, 'full').some((b) => b.type === 'vflow') && !docBlocks(arch, 'leadership').some((b) => b.type === 'vflow' || b.type === 'kv'));
      assert.ok(arch.chapters.some((c) => c.flow && c.flow.length >= 3));
      const full = docBlocks(arch, 'full');
      const short = docBlocks(arch, 'leadership');
      assert.ok(full.length > short.length);
      const pdf = architecturePdf(arch, 'full');
      assert.equal(pdf.subarray(0, 5).toString('latin1'), '%PDF-');
      assert.match(pdf.subarray(-6).toString('latin1'), /%%EOF/);
      const docx = architectureDocx(arch, 'leadership');
      assert.equal(docx.readUInt32LE(0), 0x04034b50);
      // The first part of the zip is [Content_Types].xml and it unpacks to XML.
      const nameLen = docx.readUInt16LE(26);
      const size = docx.readUInt32LE(18);
      assert.match(inflateRawSync(docx.subarray(30 + nameLen, 30 + nameLen + size)).toString('utf8'), /^<\?xml/);

      const check = await goLiveChecklist(t);
      assert.ok(check.items.length >= 8);
      assert.ok(check.items.every((i) => i.ok !== null), check.items.filter((i) => i.ok === null).map((i) => `${i.label}: ${i.detail}`).join('; '));
      const sample = await auditSample(t, { population: 'leavers', days: 90, size: 5, seed: 7 });
      assert.ok(sample.rows.length <= 5 && sample.populationSize >= sample.rows.length);
      const again = await auditSample(t, { population: 'leavers', days: 90, size: 5, seed: 7 });
      assert.deepEqual(again.rows.map((r) => r.id), sample.rows.map((r) => r.id));
      await auditSample(t, { population: 'requests', days: 365, size: 5, seed: 7 });
      const camp = await campaignPreview(t, {});
      assert.ok(camp.identities > 0 && camp.reviewers.length > 0);
      const wf = await scanWorkflows(t);
      assert.ok(wf.workflows > 0);

      const breaks = await whatBreaks(t, 'role', 'role-fin');
      assert.equal(breaks.name, 'Finance');
      assert.ok(breaks.dependencies.some((d) => d.what === 'Identities who have it'));
      const people: Record<string, unknown>[] = [];
      for await (const d of (await import('../core/transport.js')).pageSearch(t, ['identities'], '*', { max: 3, includeNested: false, fields: ['id'] })) people.push(d);
      const why = await whyInRole(t, 'role-fin', String(people[0]!['id']));
      assert.ok(why.verdict.length > 10);
      const pack = await incidentPack(t, String(people[0]!['id']));
      assert.ok(pack.rows.length > 0);
      const proof = await leaverProof(t, String(people[0]!['id']));
      assert.ok(proof.verdict);
      assert.ok(asked.length > 20);
      assert.deepEqual([...new Set(asked.filter((l) => !/^(GET |POST \/search\/v1$)/.test(l)))], []);
    } finally {
      await mock.close();
    }
  });
});

describe('access map and non-human identities (read-only)', () => {
  it('draws paths for an identity, an entitlement and a source, and lists non-human identities', async () => {
    const { identityMap, entitlementMap, sourceMap, findEntitlements } = await import('../core/access-map.js');
    const { nonHumanIdentities } = await import('../core/non-human.js');
    const { pageSearch } = await import('../core/transport.js');
    const mock = await startMockIsc();
    try {
      const http = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
      const asked: string[] = [];
      const t: Transport = { request: (r) => (asked.push(`${r.method} ${r.path}`), assertReadOnly(r), http.request(r)) };
      let withAccess: Record<string, unknown> | undefined;
      for await (const d of pageSearch(t, ['identities'], '*', { includeNested: true, max: 50 })) if (!withAccess && Array.isArray(d['access']) && (d['access'] as unknown[]).length) withAccess = d;
      assert.ok(withAccess, 'the test tenant has an identity with access');
      const m = await identityMap(t, String(withAccess!['id']));
      assert.equal(m.nodes.filter((n) => n.kind === 'identity').length, 1);
      assert.ok(m.nodes.some((n) => n.kind === 'entitlement' || n.kind === 'accessProfile' || n.kind === 'role'));
      // Every line joins two boxes that exist, and every box except the identity is reached by a line.
      const ids = new Set(m.nodes.map((n) => n.id));
      assert.ok(m.edges.every(([a, z]) => ids.has(a) && ids.has(z)));
      const reached = new Set(m.edges.map((e) => e[1]));
      assert.deepEqual(m.nodes.filter((n) => n.kind !== 'identity' && !reached.has(n.id)).map((n) => n.label), []);

      const ent = (withAccess!['access'] as Record<string, unknown>[]).find((a) => String(a['type']).toUpperCase() === 'ENTITLEMENT');
      if (ent) {
        const em = await entitlementMap(t, String(ent['id']));
        assert.equal(em.start, 'entitlement');
        assert.ok(em.nodes.some((n) => n.kind === 'people'));
      }
      const src = String((await http.request({ method: 'GET', path: '/sources/v1', query: { limit: 1 } })).data instanceof Array ? ((await http.request({ method: 'GET', path: '/sources/v1', query: { limit: 1 } })).data as Record<string, unknown>[])[0]!['id'] : '');
      const sm = await sourceMap(t, src);
      assert.ok(sm.nodes.some((n) => n.kind === 'source'));
      assert.ok(Array.isArray(await findEntitlements(t, 'admin')));
      assert.deepEqual(await findEntitlements(t, 'a'), []);

      const nh = await nonHumanIdentities(t, { now: new Date() });
      assert.ok(nh.rows.length > 0);
      assert.equal(nh.totals.all, nh.rows.length);
      assert.ok(nh.rows.every((r) => typeof r.attention === 'boolean' && r.ownerStatus.length > 0));
      assert.deepEqual([...new Set(asked.filter((l) => !/^(GET |POST \/search\/v1$)/.test(l)))], []);
    } finally {
      await mock.close();
    }
  });
});
