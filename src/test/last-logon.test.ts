import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runReport } from '../core/engine.js';
import { formatCell, toDate } from '../core/fields.js';
import { HttpTransport } from '../core/http-transport.js';
import type { Transport } from '../core/transport.js';
import { findBuiltin } from '../reports/library.js';
import { startMockIsc } from './mock-isc.js';

// 0.28.10: last logon reports. Active Directory sends lastLogonTimestamp as a count of
// 100-nanosecond steps since 1601, for example "131528007221057511".
describe('Active Directory dates', () => {
  it('reads an 18-digit lastLogonTimestamp as a date, and zero or "never" as no date', () => {
    assert.equal(toDate('131528007221057511')!.toISOString(), '2017-10-18T11:45:22.105Z');
    assert.equal(toDate('0'), null);
    assert.equal(toDate('9223372036854775807'), null);
    assert.equal(formatCell('131528007221057511', 'date'), '2017-10-18');
  });
  it('still reads the dates it read before', () => {
    assert.equal(toDate('1796000000000')!.toISOString().slice(0, 10), '2026-11-30');
    assert.equal(toDate('1796000000')!.toISOString().slice(0, 10), '2026-11-30');
    assert.equal(toDate('2026-11-01T10:00:00Z')!.toISOString().slice(0, 10), '2026-11-01');
    assert.equal(toDate('12345'), null);
  });
  it('counts whole days since a date', () => {
    const tenDaysAgo = new Date(Date.now() - 10 * 86_400_000 - 3_600_000).toISOString();
    assert.equal(formatCell(tenDaysAgo, 'daysAgo'), 10);
    assert.equal(formatCell(String((Date.now() - 3 * 86_400_000 - 60_000 + 11_644_473_600_000) * 10_000), 'daysAgo'), 3);
    assert.equal(formatCell('', 'daysAgo'), null);
  });
});

describe('last logon reports', () => {
  it('list accounts with their last logon, flag leavers that signed in, and narrow to a manager\'s team', async () => {
    const mock = await startMockIsc();
    const http = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
    const asked: string[] = [];
    const transport: Transport = { request: (r) => (asked.push(`${r.path} ${String(r.query?.['filters'] ?? '')}`), http.request(r)) };
    try {
      const col = (r: { columns: unknown[]; rows: unknown[][] }, label: string) => {
        const i = r.columns.findIndex((c) => (typeof c === 'string' ? c : (c as { label: string }).label) === label);
        assert.ok(i >= 0, `column ${label}`);
        return r.rows.map((row) => row[i]);
      };
      const all = await runReport(findBuiltin('last-logon-by-source')!, { transport, params: { sources: ['src-ad'] } });
      assert.equal(all.rows.length, 303, 'every account on the source');
      assert.deepEqual(col(all, 'Account').slice(0, 2), ['alice', 'carl'], 'most recent logon first');
      assert.ok(col(all, 'Last logon').includes('No date'), 'accounts without the attribute say so');

      const used = await runReport(findBuiltin('logon-after-leaving')!, { transport, params: { sources: ['src-ad'], days: 30 } });
      assert.deepEqual(col(used, 'Account'), ['carl'], 'only the inactive identity whose account signed in recently');
      assert.deepEqual(col(used, 'Identity state'), ['INACTIVE_LONG_TERM']);
      const wider = await runReport(findBuiltin('logon-after-leaving')!, { transport, params: { sources: ['src-ad'], days: 400 } });
      assert.deepEqual(col(wider, 'Account'), ['carl', 'dana']);

      asked.length = 0;
      const team = await runReport(findBuiltin('team-last-logon')!, { transport, params: { manager: 'Bob Stone', sources: ['src-ad'] } });
      assert.deepEqual(col(team, 'Identity'), ['Alice Ng', 'Carl Diaz', 'Dana Fox']);
      assert.deepEqual([...new Set(col(team, 'Manager'))], ['Bob Stone']);
      // A team of up to 60: ISC is asked for the accounts of those identities only.
      const def = findBuiltin('team-last-logon')!;
      const small = { ...def, joins: [{ ...def.joins![0]!, query: 'attributes.department:Finance' }] };
      asked.length = 0;
      const few = await runReport(small, { transport, params: { manager: 'x', sources: ['src-ad'] } });
      assert.deepEqual(col(few, 'Identity'), ['Alice Ng']);
      const accountCalls = asked.filter((a) => a.startsWith('/accounts/v1'));
      assert.ok(accountCalls.length > 0 && accountCalls.every((a) => /identityId in \("id-alice"\)/.test(a)), `only the team's accounts are asked for: ${accountCalls[0]}`);
      // Lifecycle states to choose from come from the identity profiles; a choice replaces the default rule.
      const { pickOptions } = await import('../core/discover.js');
      const states = await pickOptions(transport, 'lifecycleStates');
      assert.ok(states.length > 0 && states.every((o) => o.value !== '' && o.label !== ''), JSON.stringify(states).slice(0, 200));
      assert.equal(new Set(states.map((o) => o.value)).size, states.length, 'each state once');
      const onlyTerminated = await runReport(findBuiltin('logon-after-leaving')!, { transport, params: { sources: ['src-ad'], days: 400, states: ['terminated'] } });
      assert.deepEqual(col(onlyTerminated, 'Account'), ['carl'], 'the picked state only, not every inactive identity');
      const activeToo = await runReport(findBuiltin('logon-after-leaving')!, { transport, params: { sources: ['src-ad'], days: 30, states: ['active'] } });
      assert.deepEqual(col(activeToo, 'Account'), ['alice'], 'a state ISC holds as active can be picked too');
      const bySource = await runReport(findBuiltin('last-logon-by-source')!, { transport, params: { sources: ['src-ad'], states: ['terminated', 'inactive'], days: 30 } });
      assert.deepEqual(col(bySource, 'Account'), ['carl']);
      const teamStates = await runReport(findBuiltin('team-last-logon')!, { transport, params: { manager: 'Bob Stone', sources: ['src-ad'], states: ['inactive'] } });
      assert.deepEqual(col(teamStates, 'Identity'), ['Dana Fox']);
      const nobody = await runReport(findBuiltin('team-last-logon')!, { transport, params: { manager: 'Nobody At All', sources: ['src-ad'] } });
      assert.equal(nobody.rows.length, 0);
    } finally {
      await mock.close();
    }
  });
});
