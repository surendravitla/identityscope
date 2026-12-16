import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { entitlementReach, findEntitlements, reachCells, reachProfileCells, reachRoleCells } from '../core/entitlement-reach.js';
import { HttpTransport } from '../core/http-transport.js';
import type { Transport } from '../core/transport.js';
import { startMockIsc, type MockIsc } from './mock-isc.js';

const transportFor = (m: MockIsc) => new HttpTransport({ baseUrl: m.url, clientId: 'test-client', clientSecret: 'test-secret' });

/** A tenant small enough to read in the test: answers each search by index and query text. */
function tinyTenant(extra: { identities?: Record<string, unknown>[] } = {}): { t: Transport; asked: string[] } {
  const asked: string[] = [];
  const role = (id: string, type = 'ROLE') => ({ id, type });
  const own = (standalone: boolean) => ({ id: 'e1', type: 'ENTITLEMENT', standalone });
  const person = (n: string, access: unknown[], more: Record<string, unknown> = {}) => ({
    id: `id-${n}`, name: n, displayName: n[0]!.toUpperCase() + n.slice(1), email: `${n}@example.com`, inactive: false,
    attributes: { cloudLifecycleState: 'active' }, accounts: [{ name: `${n}.ad`, source: { id: 's1' } }, { name: `${n}@crm`, source: { id: 's2' } }], access, ...more,
  });
  const identities = extra.identities ?? [
    person('eve', [own(false), role('r-sales')]),
    person('carl', [own(false), role('r-sales'), role('r-remote'), role('r-other')]),
    person('dana', [own(false), role('r-field')], { inactive: true, attributes: { cloudLifecycleState: 'inactive' } }),
    person('bob', [own(true)]),
    person('ina', [own(false), role('ap-vpn', 'ACCESS_PROFILE')]),
    person('omar', [own(false)]),
  ];
  const answers: Record<string, (q: string) => Record<string, unknown>[]> = {
    entitlements: () => [{ id: 'e1', name: 'VPN Users', attribute: 'memberOf', value: 'CN=VPN Users', source: { id: 's1', name: 'Active Directory' } }],
    accessprofiles: () => [{ id: 'ap-vpn', name: 'VPN' }, { id: 'ap-old', name: 'Old VPN' }],
    roles: (q) =>
      q.startsWith('@entitlements')
        ? [{ id: 'r-remote', name: 'Remote staff', enabled: true, owner: { name: 'Alice Ng' } }]
        : [
            { id: 'r-sales', name: 'Sales', enabled: true, owner: { name: 'Olga Reyes' }, accessProfiles: [{ id: 'ap-vpn' }] },
            { id: 'r-field', name: 'Field engineers', enabled: false, owner: null, accessProfiles: [{ id: 'ap-vpn' }, { id: 'ap-x' }] },
          ],
    identities: () => identities,
  };
  const t: Transport = {
    label: 'tiny',
    request: async (r) => {
      const body = r.body as { indices: string[]; query: { query: string }; searchAfter?: unknown[] };
      const index = body.indices[0]!;
      asked.push(`${index}: ${body.query.query}`);
      return { data: body.searchAfter ? [] : answers[index]!(body.query.query), headers: {} };
    },
  };
  return { t, asked };
}

describe('who has an entitlement, and through which role', () => {
  it('names the roles that contain it and how each one grants it', async () => {
    const { t, asked } = tinyTenant();
    const r = await entitlementReach(t, { entitlementId: 'e1' });
    assert.equal(r.entitlement, 'VPN Users');
    assert.equal(r.source, 'Active Directory');
    assert.deepEqual(reachRoleCells(r), [
      ['Sales', 'through access profile VPN', 'Olga Reyes', 'enabled', 2],
      ['Field engineers', 'through access profile VPN', null, 'disabled', 1],
      ['Remote staff', 'directly in the role', 'Alice Ng', 'enabled', 1],
    ]);
    assert.deepEqual(reachProfileCells(r), [['Old VPN', 'in no role', 0], ['VPN', 'Field engineers; Sales', 1]], 'each access profile, the roles it is in, and who holds it itself');
    assert.ok(asked.includes('accessprofiles: @entitlements(id:"e1")'));
    assert.ok(asked.includes('roles: @entitlements(id:"e1")'));
    assert.ok(asked.includes('roles: accessProfiles.id:("ap-vpn" OR "ap-old")'));
    assert.ok(!asked.some((q) => q.includes('@accessProfiles')), 'access profiles are not nested in the roles index');
    assert.ok(asked.includes('identities: @access(id:"e1")'));
  });

  it('says for each identity through what it holds the entitlement, and does not guess', async () => {
    const r = await entitlementReach(tinyTenant().t, { entitlementId: 'e1' });
    assert.deepEqual(reachCells(r), [
      ['Bob', 'bob@example.com', 'active', 'bob.ad', 'Assigned directly', 'Not through any role'],
      ['Carl', 'carl@example.com', 'active', 'carl.ad', 'Remote staff; Sales', '2 roles grant it'],
      ['Dana', 'dana@example.com', 'inactive', 'dana.ad', 'Field engineers', 'Not active: inactive'],
      ['Eve', 'eve@example.com', 'active', 'eve.ad', 'Sales', null],
      ['Ina', 'ina@example.com', 'active', 'ina.ad', 'Access profile VPN, held without a role', 'No role found for it'],
      ['Omar', 'omar@example.com', 'active', 'omar.ad', null, 'No role found for it'],
    ]);
    assert.deepEqual(r.totals, { roles: 3, holders: 6, oneRole: 2, severalRoles: 1, direct: 1, noRole: 2 });
    assert.match(r.notes.join(' '), /does not record which role delivered it/);
  });

  it('stops at the limit and says the numbers cover what was read', async () => {
    const r = await entitlementReach(tinyTenant().t, { entitlementId: 'e1', maxHolders: 4 });
    assert.equal(r.rows.length, 4);
    assert.equal(r.totals.holders, 4);
    assert.match(r.notes[0]!, /More than 4 identities hold this entitlement\. The first 4 are shown/);
  });

  it('says so when the entitlement is not in the search', async () => {
    await assert.rejects(entitlementReach(tinyTenant().t, { entitlementId: 'gone' }), /was not found/);
  });

  describe('on the simulated tenant', () => {
    let isc: MockIsc;
    before(async () => {
      isc = await startMockIsc({ tenantExtras: true });
    });
    after(() => isc.close());

    it('finds entitlements of the chosen source only, from three letters on', async () => {
      const t = transportFor(isc);
      assert.deepEqual(await findEntitlements(t, 'src-ad', 'vp'), { matches: [], more: false });
      assert.deepEqual((await findEntitlements(t, 'src-ad', 'vpn')).matches, [{ id: 'e-vpn', name: 'VPN Users', attribute: 'memberOf', value: 'CN=VPN Users' }]);
      assert.deepEqual((await findEntitlements(t, 'src-sf', 'vpn')).matches, []);
      assert.deepEqual((await findEntitlements(t, 'src-sf', 'admin')).matches.map((m) => m.name), ['SF Admin']);
      assert.deepEqual(await findEntitlements(t, '', 'vpn'), { matches: [], more: false });
      assert.deepEqual((await findEntitlements(t, 'src-ad', '"*:(')).matches, []);
    });

    it('says there are more when a source has over twenty matches', async () => {
      const f = await findEntitlements(transportFor(isc), 'src-ad', 'group');
      assert.equal(f.matches.length <= 20, true);
      if (f.matches.length === 20) assert.equal(f.more, true);
    });

    it('reads the roles and the holders with searches only', async () => {
      const r = await entitlementReach(transportFor(isc), { entitlementId: 'e-vpn' });
      assert.deepEqual(r.roles.map((x) => [x.role, x.how]), [['Finance', 'directly in the role'], ['Operations', 'through access profile VPN']]);
      assert.deepEqual(r.profiles.map((x) => [x.accessProfile, x.roles]), [['VPN', ['Operations']]]);
      assert.equal(r.rows.find((x) => x.identity === 'Carl Diaz')!.through[0], 'Access profile VPN, held without a role');
      assert.ok(isc.log.every((c) => c.method === 'GET' || c.path === '/search/v1' || c.path === '/oauth/token'));
    });
  });
});
