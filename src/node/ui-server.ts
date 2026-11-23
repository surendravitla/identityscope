import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { OPERATORS } from '../core/conditions.js';
import { DATASETS } from '../core/datasets.js';
import { DefinitionError, parseDefinition, toYaml, validateDefinition } from '../core/definition.js';
import { runReport } from '../core/engine.js';
import { HttpError, HttpTransport } from '../core/http-transport.js';
import type { Transport } from '../core/transport.js';
import type { ReportDefinition, ReportResult } from '../core/types.js';
import { builtinReports, builtinSource } from '../reports/library.js';
import { runDoctor } from './doctor.js';
import { listCustom } from './loader.js';
import { UI_PAGE } from './ui-page.js';
import { fileName, MIME, render, type Format } from './write.js';

export interface UiServerOptions {
  port?: number;
  /** Folder for reports saved from the screen. Default ~/.isc-reports/reports */
  reportsDir?: string;
  env?: NodeJS.ProcessEnv;
  version?: string;
  /** For tests: build the transport differently. */
  transportFactory?: (c: { baseUrl: string; clientId: string; clientSecret: string }) => Transport;
  log?: (line: string) => void;
}

export interface UiServer {
  url: string;
  token: string;
  close(): Promise<void>;
}

interface Job {
  id: string;
  state: 'running' | 'done' | 'error';
  progress: string;
  started: number;
  result?: ReportResult;
  error?: string;
}

const SHOWN_ROWS = 500;
const MAX_BODY = 2 * 1024 * 1024;
const ID = /^[a-z0-9][a-z0-9-]*$/;

class HttpProblem extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * The report screen: a small web server on this computer only (127.0.0.1).
 * The browser page gets a random key in the address; every API call must
 * carry it, and requests for other host names are refused, so other web sites
 * cannot use the server. Credentials stay in this process's memory and are
 * never sent back to the page.
 */
export async function startUiServer(opts: UiServerOptions = {}): Promise<UiServer> {
  const env = opts.env ?? process.env;
  const log = opts.log ?? (() => {});
  const token = randomBytes(24).toString('base64url');
  const reportsDir = opts.reportsDir ?? join(homedir(), '.isc-reports', 'reports');
  const jobs = new Map<string, Job>();
  let transport: Transport | undefined;
  let tenant: string | undefined;
  let port = 0;

  const makeTransport =
    opts.transportFactory ??
    ((c: { baseUrl: string; clientId: string; clientSecret: string }) => new HttpTransport({ ...c }));

  const envCreds = () => {
    const baseUrl = env['ISC_BASE_URL'] ?? env['ISC_TENANT'] ?? env['SAIL_BASE_URL'];
    const clientId = env['ISC_CLIENT_ID'] ?? env['SAIL_CLIENT_ID'];
    const clientSecret = env['ISC_CLIENT_SECRET'] ?? env['SAIL_CLIENT_SECRET'];
    return { baseUrl, clientId, clientSecret };
  };

  const allReports = (): { definition: ReportDefinition; custom: boolean; yaml: string }[] => {
    const custom = listCustom(reportsDir).map((r) => ({ definition: r.definition, custom: true, yaml: readFileSync(r.file, 'utf8') }));
    const builtin = builtinReports().map((d) => ({ definition: d, custom: false, yaml: builtinSource(d.id) ?? toYaml(d) }));
    return [...custom, ...builtin];
  };

  const findReport = (id: string) => allReports().find((r) => r.definition.id === id);

  const send = (res: ServerResponse, status: number, data: unknown) => {
    const body = JSON.stringify(data);
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    res.end(body);
  };

  const readJson = async (req: IncomingMessage): Promise<Record<string, unknown>> => {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > MAX_BODY) throw new HttpProblem(413, 'Request too large');
      chunks.push(c as Buffer);
    }
    const text = Buffer.concat(chunks).toString('utf8');
    if (text === '') return {};
    try {
      const v = JSON.parse(text) as unknown;
      if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error();
      return v as Record<string, unknown>;
    } catch {
      throw new HttpProblem(400, 'Invalid JSON');
    }
  };

  const keyOk = (given: string | undefined) => {
    if (!given) return false;
    const a = Buffer.from(given);
    const b = Buffer.from(token);
    return a.length === b.length && timingSafeEqual(a, b);
  };

  const definitionFrom = (body: Record<string, unknown>): ReportDefinition => {
    if (typeof body['yaml'] === 'string') return parseDefinition(body['yaml'], 'the YAML');
    if (body['definition'] && typeof body['definition'] === 'object') {
      const problems = validateDefinition(body['definition']);
      if (problems.length) throw new DefinitionError('The report has problems', problems);
      return body['definition'] as ReportDefinition;
    }
    if (typeof body['id'] === 'string') {
      const r = findReport(body['id']);
      if (!r) throw new HttpProblem(404, `Unknown report "${body['id']}"`);
      return r.definition;
    }
    throw new HttpProblem(400, 'Give a report id, definition or yaml');
  };

  const connect = async (c: { baseUrl?: string; clientId?: string; clientSecret?: string }) => {
    if (!c.baseUrl || !c.clientId || !c.clientSecret) throw new HttpProblem(400, 'Enter the tenant, client ID and client secret.');
    let t: Transport;
    try {
      t = makeTransport({ baseUrl: c.baseUrl, clientId: c.clientId, clientSecret: c.clientSecret });
    } catch (e) {
      throw new HttpProblem(400, (e as Error).message);
    }
    try {
      await t.request({ method: 'GET', path: '/sources/v1', query: { limit: 1 } });
    } catch (e) {
      if (e instanceof HttpError && e.status === 403) {
        // Signed in, but this token cannot read sources; reports on other data can still work.
      } else if (e instanceof HttpError && e.status === 401) {
        throw new HttpProblem(401, 'Sign-in failed. Check the client ID and secret, and that the token has not expired.');
      } else {
        throw new HttpProblem(502, (e as Error).message.replace(/Sign-in to (\S+) failed \(HTTP 401\)\./, 'Sign-in failed.'));
      }
    }
    transport = t;
    tenant = t.label;
    log(`connected to ${tenant}`);
  };

  const api = async (req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> => {
    const route = `${req.method} ${url.pathname}`;
    const need = () => {
      if (!transport) throw new HttpProblem(409, 'Connect to a tenant first.');
      return transport;
    };

    if (route === 'GET /api/state') {
      const e = envCreds();
      return send(res, 200, {
        version: opts.version ?? '',
        connected: Boolean(transport),
        tenant,
        reportsDir,
        saved: { baseUrl: e.baseUrl ?? '', hasCredentials: Boolean(e.baseUrl && e.clientId && e.clientSecret) },
      });
    }
    if (route === 'POST /api/connect') {
      const b = await readJson(req);
      if (b['useSaved'] === true) await connect(envCreds());
      else
        await connect({
          baseUrl: String(b['baseUrl'] ?? '').trim(),
          clientId: String(b['clientId'] ?? '').trim(),
          clientSecret: String(b['clientSecret'] ?? '').trim(),
        });
      return send(res, 200, { connected: true, tenant });
    }
    if (route === 'POST /api/disconnect') {
      transport = undefined;
      tenant = undefined;
      jobs.clear();
      return send(res, 200, { connected: false });
    }
    if (route === 'GET /api/reports') {
      return send(
        res,
        200,
        allReports().map((r) => ({ ...r })),
      );
    }
    if (route === 'GET /api/catalog') {
      return send(res, 200, { datasets: Object.values(DATASETS), operators: OPERATORS });
    }
    if (route === 'POST /api/yaml') {
      const b = await readJson(req);
      return send(res, 200, { yaml: toYaml(b['definition'] as ReportDefinition), problems: validateDefinition(b['definition']) });
    }
    if (route === 'POST /api/parse') {
      const b = await readJson(req);
      return send(res, 200, { definition: parseDefinition(String(b['yaml'] ?? ''), 'the YAML') });
    }
    if (route === 'POST /api/reports') {
      const b = await readJson(req);
      const def = definitionFrom(b);
      if (builtinReports().some((d) => d.id === def.id)) {
        throw new HttpProblem(400, `"${def.id}" is a built-in report. Give your copy another ID.`);
      }
      if (!ID.test(def.id)) throw new HttpProblem(400, 'The report ID may only use lowercase letters, digits and dashes.');
      mkdirSync(reportsDir, { recursive: true });
      writeFileSync(join(reportsDir, `${def.id}.yaml`), typeof b['yaml'] === 'string' ? b['yaml'] : toYaml(def));
      return send(res, 200, { saved: def.id });
    }
    const del = /^DELETE \/api\/reports\/([a-z0-9-]+)$/.exec(route);
    if (del) {
      const file = join(reportsDir, `${del[1]}.yaml`);
      if (!existsSync(file)) throw new HttpProblem(404, 'Only reports you saved can be deleted.');
      unlinkSync(file);
      return send(res, 200, { deleted: del[1] });
    }
    if (route === 'POST /api/run') {
      const t = need();
      const b = await readJson(req);
      const def = definitionFrom(b);
      const params = (b['params'] && typeof b['params'] === 'object' ? b['params'] : {}) as Record<string, unknown>;
      for (const k of Object.keys(params)) if (params[k] === '' || params[k] === null) delete params[k];
      const preview = typeof b['preview'] === 'number' && b['preview'] > 0 ? b['preview'] : undefined;
      const groupBy = Array.isArray(b['groupBy']) ? (b['groupBy'] as unknown[]).filter((x): x is string => typeof x === 'string' && x !== '') : undefined;
      const id = randomBytes(8).toString('hex');
      const job: Job = { id, state: 'running', progress: 'Starting...', started: Date.now() };
      jobs.set(id, job);
      while (jobs.size > 20) jobs.delete(jobs.keys().next().value as string);
      log(`running ${def.id}`);
      runReport(def, {
        transport: t,
        params,
        previewLimit: preview,
        groupBy: groupBy && groupBy.length ? groupBy : undefined,
        onProgress: (m) => (job.progress = m),
      }).then(
        (result) => {
          job.result = result;
          job.state = 'done';
        },
        (e: Error & { problems?: string[] }) => {
          job.error = e.problems ? `${e.message.split('\n')[0]}\n${e.problems.join('\n')}` : e.message;
          job.state = 'error';
        },
      );
      return send(res, 202, { job: id });
    }
    const jobRoute = /^GET \/api\/jobs\/([a-f0-9]+)$/.exec(route);
    if (jobRoute) {
      const job = jobs.get(jobRoute[1]!);
      if (!job) throw new HttpProblem(404, 'Unknown run');
      const r = job.result;
      return send(res, 200, {
        state: job.state,
        progress: job.progress,
        error: job.error,
        seconds: Math.round((Date.now() - job.started) / 100) / 10,
        result: r && {
          name: r.definition.name,
          columns: r.columns,
          rows: r.rows.slice(0, SHOWN_ROWS),
          total: r.rows.length,
          shown: Math.min(SHOWN_ROWS, r.rows.length),
          warnings: r.warnings,
          durationMs: r.stats.durationMs,
          generatedAt: r.generatedAt,
        },
      });
    }
    const dl = /^GET \/api\/jobs\/([a-f0-9]+)\/download$/.exec(route);
    if (dl) {
      const job = jobs.get(dl[1]!);
      if (!job?.result) throw new HttpProblem(404, 'Run the report first.');
      const format = (url.searchParams.get('format') ?? 'xlsx') as Format;
      if (!['xlsx', 'csv', 'html', 'json'].includes(format)) throw new HttpProblem(400, 'Unknown format');
      const bytes = render(job.result, format);
      res.writeHead(200, {
        'content-type': MIME[format],
        'content-disposition': `attachment; filename="${fileName(job.result.definition.id, job.result.generatedAt, format)}"`,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      res.end(Buffer.from(bytes));
      return;
    }
    if (route === 'POST /api/doctor') {
      const t = need();
      return send(res, 200, { text: await runDoctor(t, opts.version ?? '') });
    }
    throw new HttpProblem(404, 'Not found');
  };

  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      try {
        // Refuse other host names (protects against DNS rebinding) and other origins.
        const host = req.headers.host ?? '';
        if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) throw new HttpProblem(403, 'Forbidden');
        const origin = req.headers.origin;
        if (origin && origin !== `http://127.0.0.1:${port}` && origin !== `http://localhost:${port}`) throw new HttpProblem(403, 'Forbidden');
        if (url.pathname === '/' && req.method === 'GET') {
          res.writeHead(200, {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
            'x-frame-options': 'DENY',
            'referrer-policy': 'no-referrer',
            'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
          });
          res.end(UI_PAGE);
          return;
        }
        if (!url.pathname.startsWith('/api/')) throw new HttpProblem(404, 'Not found');
        const key = (req.headers['x-isc-reports-key'] as string | undefined) ?? (url.pathname.endsWith('/download') ? url.searchParams.get('k') ?? undefined : undefined);
        if (!keyOk(key)) throw new HttpProblem(401, 'This page is out of date. Open the address printed by "isc-reports ui" again.');
        await api(req, res, url);
      } catch (e) {
        const err = e as Error & { problems?: string[] };
        const status = e instanceof HttpProblem ? e.status : e instanceof DefinitionError ? 400 : 500;
        if (!res.headersSent) send(res, status, { error: err.message.split('\n')[0], problems: err.problems ?? [] });
      }
    })();
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? 0, '127.0.0.1', () => resolve());
  });
  port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}/#k=${token}`,
    token,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections?.();
        server.close(() => r());
      }),
  };
}
