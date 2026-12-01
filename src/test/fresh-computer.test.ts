import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { startUiServer } from '../node/ui-server.js';

// 0.28.6: on a computer that never ran IdentityScope the settings folder does not exist.
// Saving the instant check limits failed there with "ENOENT ... settings.json".
describe('a computer that has never run IdentityScope', () => {
  it('saves every kind of setting although its folder did not exist', async () => {
    const home = join(mkdtempSync(join(tmpdir(), 'fresh-')), 'never', 'made', '.identityscope');
    const ui = await startUiServer({ reportsDir: join(home, 'reports'), home, env: {} });
    const base = ui.url.split('/#')[0]!;
    const call = async (path: string, method = 'GET', body?: unknown) => {
      const res = await fetch(base + path, { method, headers: { 'x-isc-reports-key': ui.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, data: (await res.json().catch(() => ({}))) as Record<string, unknown> };
    };
    try {
      const saves: [string, string, unknown][] = [
        ['/api/checks/settings', 'PUT', { checks: { 'va-clusters': { warn: 2, bad: 5 }, 'stuck-requests': { enabled: false } } }],
        ['/api/tenants/checks', 'PUT', { ids: ['va-clusters', 'leavers-with-access'] }],
        ['/api/reclaim/settings', 'PUT', { dormantDays: 60 }],
        ['/api/sod/rules', 'PUT', { rules: [] }],
        ['/api/settings/diagnostics', 'PUT', { enabled: true }],
        ['/api/updates', 'PUT', { enabled: false }],
        ['/api/warnings/settings', 'PUT', {}],
        ['/api/lab/tests', 'POST', { transform: 't1', cases: [] }],
      ];
      for (const [path, method, body] of saves) {
        const r = await call(path, method, body);
        assert.equal(r.status, 200, `${method} ${path}: ${JSON.stringify(r.data).slice(0, 200)}`);
      }
      const s = JSON.parse(readFileSync(join(home, 'settings.json'), 'utf8')) as { checks: Record<string, { warn?: number }>; overviewChecks: string[] };
      assert.equal(s.checks['va-clusters']!.warn, 2);
      assert.deepEqual(s.overviewChecks, ['va-clusters', 'leavers-with-access']);
      // The demo tenant works from the same empty start, with the instant check and an exception.
      assert.equal((await call('/api/demo/start', 'POST', {})).status, 200);
      const job = String((await call('/api/checks/run', 'POST', {})).data['job']);
      let state: Record<string, unknown> = {};
      for (let i = 0; i < 1200 && state['state'] !== 'done'; i++) {
        state = (await call(`/api/jobs/${job}`)).data;
        assert.notEqual(state['state'], 'error', String(state['error']));
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.equal(state['state'], 'done');
      assert.ok(existsSync(home));
    } finally {
      await ui.close();
      rmSync(join(home, '..', '..', '..'), { recursive: true, force: true });
    }
  });
});
