import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { HttpError, HttpTransport, deprecatedSeen, limitedSeen, sunsetSeen } from '../core/http-transport.js';
import { pageList } from '../core/transport.js';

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

  it('waits the whole time ISC asks for, two minutes at a time', async () => {
    const srv = await server((n, _q, res) => {
      if (n === 1) {
        res.writeHead(429, { 'retry-after': '300' });
        res.end();
      } else ok(res);
    });
    const waited: number[] = [];
    const reasons = new Set<string>();
    try {
      const t = new HttpTransport({ baseUrl: srv.url, clientId: 'c', clientSecret: 's', sleep: async (ms) => void waited.push(ms), onWait: (_ms, why) => reasons.add(why) });
      await t.request({ method: 'GET', path: '/accounts/v1' });
      assert.deepEqual(waited, [120_000, 120_000, 60_000]);
      assert.deepEqual([...reasons], ['ISC is limiting requests']);
      assert.equal(srv.calls(), 2, 'asked again only after the full wait');
    } finally {
      await srv.close();
    }
  });

  it('does not sit out a wait of more than ten minutes, and says how long ISC asked for', async () => {
    const srv = await server((_n, _q, res) => {
      res.writeHead(429, { 'retry-after': '3600', 'content-type': 'application/json' });
      res.end(JSON.stringify({ message: 'Rate Limit Exceeded' }));
    });
    const waited: number[] = [];
    try {
      const t = new HttpTransport({ baseUrl: srv.url, clientId: 'c', clientSecret: 's', sleep: async (ms) => void waited.push(ms) });
      await assert.rejects(t.request({ method: 'GET', path: '/accounts/v1' }), (e: HttpError) => {
        assert.equal(e.status, 429);
        assert.equal(e.kind, 'limited');
        assert.equal(e.retryAfterSeconds, 3600);
        assert.match(e.message, /ISC is limiting this read for your tenant.*asked to wait about 60 minutes/);
        return true;
      });
      assert.deepEqual(waited, []);
      assert.equal(srv.calls(), 1);
    } finally {
      await srv.close();
    }
  });
});

describe('what ISC says when it refuses', () => {
  const refuse = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    server((_n, _q, res) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(body));
    });
  const failure = async (status: number, body: unknown): Promise<HttpError> => {
    const srv = await refuse(status, body);
    try {
      const t = new HttpTransport({ baseUrl: srv.url, clientId: 'c', clientSecret: 's', maxRetries: 0, sleep: async () => undefined });
      let thrown: unknown;
      await t.request({ method: 'GET', path: '/workflows/v1' }).catch((e) => (thrown = e));
      assert.ok(thrown instanceof HttpError);
      return thrown;
    } finally {
      await srv.close();
    }
  };

  it('tells a switched-off feature from a missing permission', async () => {
    const off = await failure(403, { messages: [{ text: 'Usage of the External HTTP Action is disabled for your tenant. Contact support to re-enable' }] });
    assert.equal(off.kind, 'switched-off');
    assert.match(off.message, /disabled for your tenant.*SailPoint has switched this off for the tenant/);
    const denied = await failure(403, { message: 'Forbidden' });
    assert.equal(denied.kind, 'refused');
    assert.match(denied.message, /lacks permission.*or SailPoint has switched the feature off/);
  });

  it('names a call that is gone, a request ISC no longer accepts and a problem at ISC', async () => {
    assert.match((await failure(404, {})).message, /found nothing at this address.*moved or removed/);
    assert.equal((await failure(410, {})).kind, 'gone');
    assert.match((await failure(400, { detailCode: '400.1 Bad request content' })).message, /Bad request content.*may have changed what the call accepts/);
    assert.match((await failure(503, {})).message, /ISC had a problem answering/);
  });

  it('remembers which calls were limited and spaces requests out from then on', async () => {
    const srv = await server((n, _q, res) => {
      if (n === 1) {
        res.writeHead(429, { 'retry-after': '1' });
        res.end();
      } else ok(res);
    });
    const waits: [number, string][] = [];
    limitedSeen.clear();
    try {
      const t = new HttpTransport({ baseUrl: srv.url, clientId: 'c', clientSecret: 's', perWindow: 2, windowMs: 60_000, allow: () => undefined, sleep: async () => undefined, onWait: (ms, why) => waits.push([ms, why]) });
      await t.request({ method: 'GET', path: '/accounts/v1/2c9180867745f3b10177469563be7451' });
      assert.deepEqual([...limitedSeen.entries()], [['GET /accounts/v1/{id}', 1]]);
      await t.request({ method: 'GET', path: '/accounts/v1' });
      await t.request({ method: 'GET', path: '/accounts/v1' });
      const pacing = waits.filter(([, why]) => why === "keeping under ISC's request limit");
      assert.equal(pacing.length, 1, 'the third request in the window waits');
      assert.ok(pacing[0]![0] > 50_000);
    } finally {
      limitedSeen.clear();
      await srv.close();
    }
  });

  it('does not space requests out on a tenant that has not limited anything', async () => {
    const srv = await server((_n, _q, res) => ok(res));
    const waits: string[] = [];
    try {
      const t = new HttpTransport({ baseUrl: srv.url, clientId: 'c', clientSecret: 's', perWindow: 1, windowMs: 60_000, sleep: async () => undefined, onWait: (_ms, why) => waits.push(why) });
      for (let i = 0; i < 5; i++) await t.request({ method: 'GET', path: '/accounts/v1' });
      assert.deepEqual(waits, []);
    } finally {
      await srv.close();
    }
  });

  it('notes a call ISC marks as deprecated, with the date when ISC gives one', async () => {
    const srv = await server((_n, _q, res) => {
      res.writeHead(200, { 'content-type': 'application/json', deprecation: 'true', sunset: 'Wed, 30 Jun 2027 00:00:00 GMT' });
      res.end('[]');
    });
    deprecatedSeen.delete('GET /old-things/v1');
    try {
      const t = new HttpTransport({ baseUrl: srv.url, clientId: 'c', clientSecret: 's', allow: () => undefined });
      await t.request({ method: 'GET', path: '/old-things/v1' });
      assert.ok(deprecatedSeen.has('GET /old-things/v1'));
      assert.equal(sunsetSeen.get('GET /old-things/v1'), 'Wed, 30 Jun 2027 00:00:00 GMT');
    } finally {
      deprecatedSeen.delete('GET /old-things/v1');
      sunsetSeen.delete('GET /old-things/v1');
      await srv.close();
    }
  });

  it('reads a list in smaller pages when ISC rejects the usual size', async () => {
    const limits: string[] = [];
    const srv = await server((_n, q, res) => {
      const u = new URL(q.url ?? '', 'http://x');
      const limit = Number(u.searchParams.get('limit'));
      const offset = Number(u.searchParams.get('offset'));
      limits.push(`${limit}@${offset}`);
      if (limit > 50) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ detailCode: '400.1.0 Limit must be 50 or less' }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(Array.from({ length: offset < 100 ? 50 : 20 }, (_x, i) => ({ id: `w${offset + i}` }))));
    });
    const warnings: string[] = [];
    try {
      const t = new HttpTransport({ baseUrl: srv.url, clientId: 'c', clientSecret: 's' });
      const got = [];
      for await (const x of pageList(t, '/workflows/v1', {}, { onWarning: (w) => warnings.push(w) })) got.push(x);
      assert.equal(got.length, 120);
      assert.deepEqual(limits, ['250@0', '50@0', '50@50', '50@100']);
      assert.match(warnings[0]!, /read 50 at a time/);
    } finally {
      await srv.close();
    }
  });

  it('does not hide a request ISC rejects for another reason', async () => {
    const srv = await server((_n, _q, res) => {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ detailCode: '400.1 Bad filter' }));
    });
    try {
      const t = new HttpTransport({ baseUrl: srv.url, clientId: 'c', clientSecret: 's' });
      const read = async () => {
        for await (const x of pageList(t, '/workflows/v1', { filters: 'nonsense' }, { onWarning: () => undefined })) void x;
      };
      await assert.rejects(read(), /Bad filter/);
      assert.equal(srv.calls(), 2, 'tried once more at the smaller size, then gave up');
    } finally {
      await srv.close();
    }
  });

  it('warns when a list call answers with something that is not a list', async () => {
    const srv = await server((_n, _q, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ items: [{ id: 'a' }], next: 'abc' }));
    });
    const warnings: string[] = [];
    try {
      const t = new HttpTransport({ baseUrl: srv.url, clientId: 'c', clientSecret: 's' });
      const got = [];
      for await (const x of pageList(t, '/workflows/v1', {}, { onWarning: (w) => warnings.push(w) })) got.push(x);
      assert.equal(got.length, 0);
      assert.equal(warnings.length, 1);
      assert.match(warnings[0]!, /ISC answered GET \/workflows\/v1 in a form this program does not know/);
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
