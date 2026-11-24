import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LIST_CAP, pageList, type Request, type Response, type Transport } from '../core/transport.js';

/**
 * A pretend ISC list endpoint with the behaviour seen on a real tenant: offset +
 * limit beyond 10,000 is refused with HTTP 400, count=true fills X-Total-Count,
 * and filters understand source.id eq, created ge / lt, and "and" with brackets.
 */
function fakeList(items: { id: string; created?: string; source: string }[], delayMs = 0): Transport & { requests: Request[]; maxInFlight: number } {
  const requests: Request[] = [];
  let inFlight = 0;
  const state = { maxInFlight: 0 };
  const match = (filters: string | undefined, x: (typeof items)[number]) => {
    if (!filters) return true;
    const parts = filters.replace(/[()]/g, '').split(' and ');
    return parts.every((p) => {
      let m = /^source\.id eq "(.+)"$/.exec(p.trim());
      if (m) return x.source === m[1];
      m = /^created (ge|lt) (\S+)$/.exec(p.trim());
      if (m) {
        if (!x.created) return false;
        const a = Date.parse(x.created);
        const b = Date.parse(m[2]!);
        assert.ok(Number.isFinite(b), `bad date in filter: ${p}`);
        return m[1] === 'ge' ? a >= b : a < b;
      }
      throw new Error(`unexpected filter ${p}`);
    });
  };
  return {
    label: 'fake',
    requests,
    get maxInFlight() {
      return state.maxInFlight;
    },
    async request(r: Request): Promise<Response> {
      requests.push(r);
      inFlight++;
      state.maxInFlight = Math.max(state.maxInFlight, inFlight);
      if (delayMs) await new Promise((ok) => setTimeout(ok, delayMs));
      inFlight--;
      const q = r.query ?? {};
      const offset = Number(q['offset'] ?? 0);
      const limit = Number(q['limit'] ?? 250);
      if (offset + limit > LIST_CAP) throw Object.assign(new Error(`GET ${r.path} failed with HTTP 400: "10,000" count exceeded max limit of offset and limit`), { status: 400 });
      const all = items.filter((x) => match(q['filters'] as string | undefined, x));
      return { headers: q['count'] ? { 'x-total-count': String(all.length) } : {}, data: all.slice(offset, offset + limit) };
    },
  };
}

const day = 86_400_000;
const start = Date.UTC(2024, 0, 1);
const make = (n: number, at: (i: number) => number, source = 'src-ad') =>
  Array.from({ length: n }, (_, i) => ({ id: `e${String(i).padStart(6, '0')}`, created: new Date(at(i)).toISOString(), source }));

describe('reading lists longer than 10,000', () => {
  it('reads all 25,000 entitlements exactly once', async () => {
    const t = fakeList(make(25_000, (i) => start + Math.floor(i / 40) * day + (i % 40) * 1000));
    const ids: string[] = [];
    let total = 0;
    const warnings: string[] = [];
    for await (const e of pageList(t, '/entitlements/v1', {}, { withCount: true, onTotal: (x) => (total = x), onWarning: (m) => warnings.push(m) })) ids.push(String(e['id']));
    assert.equal(total, 25_000);
    assert.equal(ids.length, 25_000);
    assert.equal(new Set(ids).size, 25_000, 'no item twice');
    assert.deepEqual(warnings, []);
    assert.ok(t.requests.every((r) => Number(r.query?.['offset'] ?? 0) + Number(r.query?.['limit'] ?? 0) <= LIST_CAP), 'never asks beyond the limit');
    assert.ok(t.requests.length < 140, `a reasonable number of requests (${t.requests.length})`);
  });

  it('keeps the caller\'s own filter', async () => {
    const t = fakeList([...make(12_000, (i) => start + i * 60_000, 'src-ad'), ...make(3, (i) => start + i, 'src-sf').map((x) => ({ ...x, id: `sf${x.id}` }))]);
    const ids: string[] = [];
    for await (const e of pageList(t, '/accounts/v1', { filters: 'source.id eq "src-ad"' })) ids.push(String(e['id']));
    assert.equal(ids.length, 12_000);
    assert.ok(ids.every((x) => x.startsWith('e')));
    assert.ok(t.requests.some((r) => /^\(source\.id eq "src-ad"\) and created ge \d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ and created lt /.test(String(r.query?.['filters']))), 'filters are combined with brackets');
  });

  it('says so when more than 10,000 were created in the same second, or have no date', async () => {
    const same = make(10_500, () => start);
    const undated = [{ id: 'nodate1', source: 'src-ad' }, { id: 'nodate2', source: 'src-ad' }];
    const t = fakeList([...same, ...undated]);
    const warnings: string[] = [];
    let n = 0;
    for await (const _ of pageList(t, '/entitlements/v1', {}, { onWarning: (m) => warnings.push(m) })) n++;
    assert.equal(n, 10_000);
    assert.equal(warnings.length, 2);
    assert.match(warnings[0]!, /created in the same second/);
    assert.match(warnings[1]!, /502 of 10,502 items .* could not be read/);
  });

  it('other lists stop at the limit with a warning instead of failing', async () => {
    const t = fakeList(make(10_300, (i) => start + i));
    const warnings: string[] = [];
    let n = 0;
    for await (const _ of pageList(t, '/sources/v1', {}, { onWarning: (m) => warnings.push(m) })) n++;
    assert.equal(n, 10_000);
    assert.match(warnings[0]!, /stop at 10,000/);
  });

  it('reads up to four pages at a time, in a stable order', async () => {
    const t = fakeList(make(3_000, (i) => start + i), 15);
    const ids: string[] = [];
    for await (const e of pageList(t, '/accounts/v1', {})) ids.push(String(e['id']));
    assert.equal(ids.length, 3_000);
    assert.deepEqual(ids, [...ids].sort(), 'in id order');
    assert.equal(t.maxInFlight, 4);
    assert.ok(t.requests.slice(1).every((r) => r.query?.['sorters'] === 'id'), 'sorted by id so pages never overlap');
  });

  it('short lists are read as before, with one extra count request at most', async () => {
    const t = fakeList(make(600, (i) => start + i));
    let n = 0;
    for await (const _ of pageList(t, '/entitlements/v1', {})) n++;
    assert.equal(n, 600);
    assert.equal(t.requests.length, 1 + 3);
  });
});
