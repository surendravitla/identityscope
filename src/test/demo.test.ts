import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { DEMO_TENANT, startUiServer } from '../node/ui-server.js';

// The made-up tenant is loaded by the program itself here, never by the test, so its dates are
// worked out from today as in real use.
describe('demo mode', () => {
  it('connects to a made-up tenant inside the program, dated today, and cleans up', async () => {
    const home = mkdtempSync(join(tmpdir(), 'demo-h-'));
    const ui = await startUiServer({ reportsDir: mkdtempSync(join(tmpdir(), 'demo-r-')), home, env: {} });
    const base = ui.url.split('/#')[0]!;
    const call = async (path: string, method = 'GET', body?: unknown) => {
      const res = await fetch(base + path, { method, headers: { 'x-isc-reports-key': ui.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, data: (await res.json().catch(() => ({}))) as Record<string, unknown> };
    };
    const done = async (job: string) => {
      for (let i = 0; i < 600; i++) {
        const s = (await call(`/api/jobs/${job}`)).data;
        if (s['state'] === 'done') return s;
        if (s['state'] === 'error') throw new Error(String(s['error']));
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error('timed out');
    };
    try {
      assert.equal((await call('/api/state')).data['demo'], false);
      assert.equal((await fetch(`${base}/api/demo/start`, { method: 'POST' })).status, 401, 'the demo needs the key like everything else');
      const started = await call('/api/demo/start', 'POST', {});
      assert.deepEqual([started.status, started.data['tenant'], started.data['demo']], [200, DEMO_TENANT, true]);
      const st = (await call('/api/state')).data;
      assert.deepEqual([st['connected'], st['demo'], st['tenant'], st['consoleUrl']], [true, true, DEMO_TENANT, null]);

      // Reports work, and the data is dated around today: people joined in the last 30 days.
      const joiners = await done(String((await call('/api/run', 'POST', { id: 'new-identities' })).data['job']));
      const rows = ((joiners['result'] ?? joiners['extra']) as { rows: unknown[][] });
      assert.ok(rows.rows.length > 0, 'the made-up tenant has recent joiners');
      const created = rows.rows.flatMap((r) => r.map(String).filter((c) => /^\d{4}-\d\d-\d\d/.test(c))).sort().pop()!;
      assert.ok(Date.now() - Date.parse(created) < 31 * 86_400_000, `joiner dated ${created}`);
      const checks = await done(String((await call('/api/checks/run', 'POST', {})).data['job']));
      assert.ok(((checks['extra'] as { results: unknown[] }).results ?? []).length >= 9);

      // Nothing of the demo is remembered as the user's tenant, and its NERM is its own.
      assert.equal((await call('/api/remember', 'POST', { remember: true })).status, 400);
      assert.match(String((await call('/api/nerm/settings')).data['base']), /^http:\/\/127\.0\.0\.1:\d+\/nerm$/);
      assert.equal((await call('/api/nerm/settings', 'PUT', { address: 'acme' })).status, 400);
      const nerm = await done(String((await call('/api/nerm/overview/run', 'POST', {})).data['job']));
      assert.ok(nerm['extra']);

      // Disconnecting stops the made-up tenant.
      const demoUrl = String((await call('/api/nerm/settings')).data['base']).replace('/nerm', '');
      assert.equal((await call('/api/disconnect', 'POST', {})).status, 200);
      assert.equal((await call('/api/state')).data['demo'], false);
      await assert.rejects(fetch(`${demoUrl}/sources/v1`), 'the demo tenant no longer answers');

      // Connecting to something else also leaves the demo.
      await call('/api/demo/start', 'POST', {});
      assert.equal((await call('/api/connect', 'POST', { baseUrl: 'https://acme.api.identitynow.com', clientId: 'x', clientSecret: 'y' })).status >= 400, true);
      assert.equal((await call('/api/state')).data['demo'], false);
    } finally {
      await ui.close();
    }
  });

  it('can start already connected to the demo (identityscope ui --demo)', async () => {
    const ui = await startUiServer({ reportsDir: mkdtempSync(join(tmpdir(), 'demo-r-')), home: mkdtempSync(join(tmpdir(), 'demo-h-')), env: {}, demo: true });
    try {
      const st = (await (await fetch(`${ui.url.split('/#')[0]}/api/state`, { headers: { 'x-isc-reports-key': ui.token } })).json()) as Record<string, unknown>;
      assert.deepEqual([st['connected'], st['demo'], st['tenant']], [true, true, DEMO_TENANT]);
    } finally {
      await ui.close();
    }
  });
});
