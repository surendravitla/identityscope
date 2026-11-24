import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { HttpTransport } from '../core/http-transport.js';
import type { Transport } from '../core/transport.js';
import { startUiServer, type UiServer } from '../node/ui-server.js';
import { startMockIsc, type MockIsc } from './mock-isc.js';

describe('stopping a job', () => {
  let mock: MockIsc;
  let ui: UiServer;
  let base: string;
  let requests = 0;
  const home = mkdtempSync(join(tmpdir(), 'iscr-stop-'));
  before(async () => {
    mock = await startMockIsc();
    // Every request takes a moment, so the job is still running when it is stopped.
    const slow = (c: { baseUrl: string; clientId: string; clientSecret: string }): Transport => {
      const t = new HttpTransport({ ...c });
      return { label: t.label, request: async (r) => { requests++; await new Promise((ok) => setTimeout(ok, 40)); return t.request(r); } };
    };
    ui = await startUiServer({ reportsDir: mkdtempSync(join(tmpdir(), 'iscr-stop-r-')), home, version: '9', env: { ISC_BASE_URL: mock.url, ISC_CLIENT_ID: 'test-client', ISC_CLIENT_SECRET: 'test-secret' }, transportFactory: slow });
    base = ui.url.split('/#')[0]!;
  });
  after(async () => {
    ui.close();
    await mock.close();
  });
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const res = await fetch(base + path, { method, headers: { 'x-isc-reports-key': ui.token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: (await res.json()) as Record<string, unknown> };
  };

  it('ends at the next request and saves nothing partial', async () => {
    assert.equal((await call('/api/connect', 'POST', { useSaved: true })).status, 200);
    const job = String((await call('/api/checks/run', 'POST', {})).data['job']);
    await new Promise((ok) => setTimeout(ok, 120));
    assert.deepEqual((await call(`/api/jobs/${job}/stop`, 'POST', {})).data, { stopping: true });
    const at = requests;
    let s: Record<string, unknown> = {};
    for (let i = 0; i < 100; i++) {
      s = (await call(`/api/jobs/${job}`)).data;
      if (s['state'] !== 'running') break;
      await new Promise((ok) => setTimeout(ok, 30));
    }
    assert.equal(s['state'], 'error');
    assert.match(String(s['error']), /^Stopped\. Nothing was saved/);
    assert.ok(requests - at <= 4, `requests in flight may finish, no new ones start (${requests - at})`);
    const hist = join(home, 'history.json');
    assert.equal(existsSync(hist) ? readFileSync(hist, 'utf8').includes('"checks":{"') : false, false, 'no partial check in the history');
    assert.deepEqual((await call(`/api/jobs/${job}/stop`, 'POST', {})).data, { stopping: false }, 'a finished job has nothing to stop');
    assert.equal((await call('/api/jobs/0123456789abcdef/stop', 'POST', {})).status, 404);
  });
});
