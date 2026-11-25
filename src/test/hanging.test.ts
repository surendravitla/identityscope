import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { HttpTransport } from '../core/http-transport.js';

/** A tiny tenant whose list answers can be made to hang, stop halfway or ask for long waits. */
async function server(handle: (n: number, req: IncomingMessage, res: ServerResponse) => void) {
  let n = 0;
  const open = new Set<ServerResponse>();
  const s = createServer((req, res) => {
    if (req.url?.startsWith('/oauth/token')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ access_token: 'tok', expires_in: 600 }));
      return;
    }
    open.add(res);
    res.on('close', () => open.delete(res));
    handle(++n, req, res);
  });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`,
    calls: () => n,
    close: () => {
      for (const r of open) r.destroy();
      return new Promise<void>((r) => s.close(() => r()));
    },
  };
}
const ok = (res: ServerResponse) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end('[{"id":"a"}]');
};

describe('requests that hang', () => {
  it('cuts a request that gets no answer and tries again', async () => {
    const srv = await server((n, _q, res) => (n === 1 ? undefined /* never answers */ : ok(res)));
    const waits: string[] = [];
    try {
      const t = new HttpTransport({ baseUrl: srv.url, clientId: 'c', clientSecret: 's', timeoutMs: 200, sleep: async () => {}, onWait: (_ms, why) => waits.push(why) });
      const res = await t.request({ method: 'GET', path: '/accounts/v1' });
      assert.deepEqual(res.data, [{ id: 'a' }]);
      assert.equal(srv.calls(), 2);
      assert.deepEqual(waits, ['no answer from ISC, trying again']);
    } finally {
      await srv.close();
    }
  });

  it('also cuts an answer that stops halfway', async () => {
    const srv = await server((n, _q, res) => {
      if (n === 1) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.write('[{"id":'); // and nothing more
      } else ok(res);
    });
    try {
      const t = new HttpTransport({ baseUrl: srv.url, clientId: 'c', clientSecret: 's', timeoutMs: 200, sleep: async () => {} });
      assert.deepEqual((await t.request({ method: 'GET', path: '/accounts/v1' })).data, [{ id: 'a' }]);
    } finally {
      await srv.close();
    }
  });

  it('gives up with a clear message instead of waiting forever', async () => {
    const srv = await server(() => undefined);
    try {
      const t = new HttpTransport({ baseUrl: srv.url, clientId: 'c', clientSecret: 's', timeoutMs: 100, maxRetries: 2, sleep: async () => {} });
      await assert.rejects(t.request({ method: 'GET', path: '/accounts/v1' }), /no answer within 0 seconds \(GET \/accounts\/v1, tried 3 times\)/);
      assert.equal(srv.calls(), 3);
    } finally {
      await srv.close();
    }
  });

  it('Stop cancels a request that is waiting for an answer, at once', async () => {
    const srv = await server(() => undefined);
    try {
      const t = new HttpTransport({ baseUrl: srv.url, clientId: 'c', clientSecret: 's', timeoutMs: 60_000 });
      const ctl = new AbortController();
      const started = Date.now();
      setTimeout(() => ctl.abort(), 100);
      await assert.rejects(t.request({ method: 'GET', path: '/accounts/v1', signal: ctl.signal }), { name: 'Stopped' });
      assert.ok(Date.now() - started < 5_000);
      assert.equal(srv.calls(), 1, 'not tried again after Stop');
    } finally {
      await srv.close();
    }
  });

  it('Stop also ends a wait before a retry', async () => {
    const srv = await server((_n, _q, res) => {
      res.writeHead(429, { 'retry-after': '100' });
      res.end();
    });
    try {
      const t = new HttpTransport({ baseUrl: srv.url, clientId: 'c', clientSecret: 's' });
      const ctl = new AbortController();
      const started = Date.now();
      setTimeout(() => ctl.abort(), 150);
      await assert.rejects(t.request({ method: 'GET', path: '/accounts/v1', signal: ctl.signal }), { name: 'Stopped' });
      assert.ok(Date.now() - started < 5_000);
    } finally {
      await srv.close();
    }
  });

  it('never waits longer than two minutes, whatever Retry-After says', async () => {
    const srv = await server((n, _q, res) => {
      if (n === 1) {
        res.writeHead(429, { 'retry-after': '3600' });
        res.end();
      } else ok(res);
    });
    const waited: number[] = [];
    try {
      const t = new HttpTransport({ baseUrl: srv.url, clientId: 'c', clientSecret: 's', sleep: async (ms) => void waited.push(ms) });
      await t.request({ method: 'GET', path: '/accounts/v1' });
      assert.deepEqual(waited, [120_000]);
    } finally {
      await srv.close();
    }
  });
});

describe('the Stop button with a request that hangs', () => {
  it('ends the job at once', async () => {
    const { startMockIsc } = await import('./mock-isc.js');
    const { startUiServer } = await import('../node/ui-server.js');
    const { mkdtempSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const mock = await startMockIsc();
    let hung = 0;
    const ui = await startUiServer({
      reportsDir: mkdtempSync(join(tmpdir(), 'hang-r-')),
      home: mkdtempSync(join(tmpdir(), 'hang-h-')),
      version: '9.9.9',
      env: {},
      transportFactory: (c) => {
        const real = new HttpTransport({ ...c, baseUrl: mock.url });
        return {
          label: real.label,
          // Account lists never answer, like the stalled connection seen on a large tenant.
          request: (r) =>
            r.path === '/accounts/v1'
              ? new Promise((_ok, fail) => {
                  hung++;
                  if (!r.signal) return; // without the job's signal this would hang for ever
                  r.signal.addEventListener('abort', () => fail(Object.assign(new Error('Stopped.'), { name: 'Stopped' })), { once: true });
                })
              : real.request(r),
        };
      },
    });
    const base = ui.url.split('/#')[0]!;
    const call = async (path: string, method = 'GET', body?: unknown) => {
      const res = await fetch(base + path, { method, headers: { 'x-isc-reports-key': ui.token, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return (await res.json()) as Record<string, unknown>;
    };
    try {
      await call('/api/connect', 'POST', { baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
      const job = String((await call('/api/run', 'POST', { id: 'uncorrelated-accounts' }))['job']);
      for (let i = 0; i < 100 && hung === 0; i++) await new Promise((r) => setTimeout(r, 20));
      assert.ok(hung > 0, 'the account list request is waiting');
      await call(`/api/jobs/${job}/stop`, 'POST', {});
      let s: Record<string, unknown> = {};
      for (let i = 0; i < 100; i++) {
        s = await call(`/api/jobs/${job}`);
        if (s['state'] !== 'running') break;
        await new Promise((r) => setTimeout(r, 20));
      }
      assert.notEqual(s['state'], 'running', 'the job ended');
      assert.match(String(s['error'] ?? ''), /Stopped/);
    } finally {
      await ui.close();
      await mock.close();
    }
  });
});
