import { rememberSourceCounts } from './page-store.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { getHeapStatistics } from 'node:v8';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { OPERATORS } from '../core/conditions.js';
import { DATASETS } from '../core/datasets.js';
import { correlationDiagnosis, DIAGNOSIS_COLUMNS, diagnosisCells, REASON_TEXT } from '../core/correlation-diagnosis.js';
import { accessProfileContents, PROFILE_COLUMNS, profileCells } from '../core/access-profile-contents.js';
import { entitlementReach, findEntitlements, REACH_COLUMNS, reachCells } from '../core/entitlement-reach.js';
import { manualTasks, TASK_COLUMNS, taskCells } from '../core/manual-tasks.js';
import { sourceNamesById } from '../core/operations-watch.js';
import { GROUP_USAGE_COLUMNS, groupUsage, groupUsageCells } from '../core/group-usage.js';
import { DELIVERY_COLUMNS, deliveryCells, triggerDeliveries } from '../core/trigger-deliveries.js';
import { CHECKS, OVERVIEW_DEFAULT, checksHeadline, checksTable, runChecks, type CheckResult, type CheckSetting } from '../core/checks.js';
import { discoverFields, pickOptions } from '../core/discover.js';
import { findPeople, personDetail, sourceDetail, sourcesOverview } from '../core/lookup.js';
import { attributeChanges } from './attribute-history.js';
import { assertNermReadOnly, nermBaseUrl, nermOverview, nermRisk, nermSessions, nermSync, nermUsers, type NermProfileRow } from '../core/nerm.js';
import { attributeSyncDrift, changesOutsideIsc, entitlementOwners, groupApprovals, leaverRemovalTimes, managerLeft, massChange, provisioningLoops, ruleUsage } from '../core/operations-watch.js';
import { accessSpikes, adminActivity, selfApprovals, signInSignals } from '../core/threat-signals.js';
import { accountsOutsideIsc, privilegedGained, riskByPerson, sensitiveChanges, type PersonSignal } from '../core/threat-watch.js';
import { jmlPreview, stuckRequests } from '../core/preview.js';
import { ccgReader, sourceLog, type CcgFilter, type CcgResult } from '../core/logs.js';
import { linesOfFiles, linesOfStream, logFilesAt } from './log-files.js';
import { loadPrivileged, savePrivileged } from './privileged-seen.js';
import { accessOutsideModel, aggregationSafety, governanceGroups, lifecycleSettings, multipleAccounts, passwordFailures, reassignedReviews, roleComposition, serviceAccounts } from '../core/model-insights.js';
import { accountExpiry, approverChain, personTimeline, requestTrail, revokesNotDone, TRAIL_HEADERS, trailRows } from '../core/governance-trail.js';
import { certificationsOverview } from '../core/certs.js';
import { COMPARE_KINDS, applyIgnore, compareTenants, settingKey, type CompareKind } from '../core/compare.js';
import { ownershipOverview } from '../core/ownership.js';
import { reclaimOverview, requestInsights, roleMining, sodOverview, validateSodRules, type ReclaimSettings, type SodRule } from '../core/insights.js';
import { ChangeHistory, diffSnapshots, takeSnapshot } from './changes.js';
import { buildEvidencePack, EVIDENCE_SECTIONS, type EvidencePack } from './evidence.js';
import { makePack, readPack } from './packs.js';
import { supportFile } from './support.js';
import { IS_EXE, IS_NODE_BUNDLE, UPDATE_URL } from './runtime.js';
import { credentialsOverview, ownTokenExpiry, withoutSecrets } from '../core/credentials.js';
import { TransformEngine } from '../core/lab/transforms.js';
import { accountsOf, identityInput, readMappings, readTransforms, runOnPeople } from '../core/lab/transform-people.js';
import { allStepNames, readHistory, recordedSteps, replay, simulate, type ReplayResult } from '../core/lab/workflows.js';
import { credentialMap } from '../core/lab/credential-map.js';
import { transformImpact } from '../core/lab/transform-impact.js';
import { policyPreview } from '../core/lab/policy-preview.js';
import { listExecutions, workflowHealth } from '../core/lab/workflow-health.js';
import { Baselines, drift } from './drift.js';
import { pageList, pageSearch, listWarnings } from '../core/transport.js';
import { accessEnding, ATTRIBUTE_NAME, catalogQuality, identityGrowth, iscAdmins, levelLabel, peopleEnding, reviewerReminders, stuckOnLeavers, type PeopleEndingSettings } from '../core/warnings.js';
import { newAdmins, readCounts, recordCount } from './keep.js';
import { eachPerson, leaverWork, linkedAdminAccounts, missedJoiners, moverLeftoversStreamed, readPeople } from '../core/lifecycle-gaps.js';
import { joinerEvidence } from '../core/joiner-evidence.js';
import { acceptedFor, addException, endException, readExceptions, stateOf, validateException } from './exceptions.js';
import { accessOutliers, identityDataQuality, provisioningSpeed, reviewCoverage } from '../core/audit-readiness.js';
import { checkAllTenants, lastKnown, overviewHeadline, overviewTable, TenantRegistry, type TenantCheck } from './tenants.js';
import { monthlyData, monthlyHtml } from './monthly.js';
import { clusterHealth, consoleUrl, sourceConfiguration, sourceDiagnostic, tenantOverview, workflowsOverview, type DiagnosticAction, type TenantCounts } from '../core/tenant.js';
import { workflowRetries } from '../core/retries.js';
import { History } from './history.js';
import { compareRoles, criteriaProblems, getRole, roleImpact, sourceNameMap, tableResult, type Criteria } from '../core/roles.js';
import { DefinitionError, parseDefinition, toYaml, validateDefinition } from '../core/definition.js';
import { runReport } from '../core/engine.js';
import { HttpError, HttpTransport, normalizeBaseUrl } from '../core/http-transport.js';
import { extraRoutes } from './extra-routes.js';
import type { Transport } from '../core/transport.js';
import type { Cell, DatasetName, PickKind, ReportDefinition, ReportResult } from '../core/types.js';
import { builtinReports, builtinSource } from '../reports/library.js';
import { parseConfig } from './config.js';
import { createMailer, type Mailer } from './delivery.js';
import { runDoctor } from './doctor.js';
import { ALL_TENANTS_CHECK, INSTANT_CHECK, isSpecialJob, readCheckSettings, readOverviewChecks, readPeopleSettings, runJob, type JobOutcome } from './runner.js';
import {
  cronToWhen,
  describeWhen,
  disableTask,
  enableTask,
  queryTask,
  readLogTail,
  readSchedules,
  realExec,
  schedulesPath,
  SMTP_SECRET,
  validateWhen,
  webhookSecret,
  whenToCron,
  writeSchedules,
  type Exec,
  type RawJob,
  type When,
} from './schedules.js';
import { appHome, mergedEnv, readSecrets, secretsStatus, writeSecrets } from './secrets.js';
import { checkRecipients } from './recipients.js';
import { exchangeCode, SignInSession, startLogin, type PendingLogin } from './oauth-login.js';
import { listCustom } from './loader.js';
import { UI_PAGE } from './ui-page.js';
import { fileName, MIME, render, type Format } from './write.js';

/** The name the demo tenant goes by on screen and in files kept on this computer. */
export const DEMO_TENANT = 'demo-tenant';

export interface UiServerOptions {
  port?: number;
  /** Start connected to the made-up demo tenant. */
  demo?: boolean;
  /** Folder for reports saved from the screen. Default ~/.identityscope/reports */
  reportsDir?: string;
  env?: NodeJS.ProcessEnv;
  version?: string;
  /** Folder for schedules, saved secrets, output and logs. Default ~/.identityscope */
  home?: string;
  /** For tests: replaces schtasks. */
  exec?: Exec;
  /** For tests: replaces the mail server. */
  mailer?: Mailer;
  /** For tests: replaces webhook calls. */
  fetch?: typeof fetch;
  /** For tests: the address to ask for the latest release (normally set when the program is built). */
  updateUrl?: string;
  /** For tests: the current time for the Warnings page. */
  now?: () => Date;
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
  /** Structured output of the role tools, next to the table in `result`. */
  extra?: unknown;
  /** An instant check's results with every row, for the download of one check. Never sent to the page. */
  checks?: CheckResult[];
  /** Set by the Stop button: the job ends at its next request to ISC. */
  stopped?: boolean;
  /** Stopped by the memory guard, not by the person. */
  memoryStop?: boolean;
  /** Results that are ready while the job still runs (the instant check fills its tiles one by one). */
  partial?: unknown[];
  /** What the memory guard tells the person: how full the memory was and what was running. */
  memoryMessage?: string;
  /** Things the person must know about the result, such as a list ISC cut short. */
  warnings?: string[];
  /** Cancels the job's requests that are still waiting for ISC when Stop is pressed. */
  abort?: AbortController;
  /** Its error was added to the support file's list. */
  noted?: boolean;
}

/** The job a piece of work belongs to, so every ISC request can see whether it was stopped. */
const jobContext = new AsyncLocalStorage<Job>();
class Stopped extends Error {
  constructor() {
    super('Stopped.');
    this.name = 'Stopped';
  }
}
/** True when version a is newer than b (both x.y.z). */
/** The source IDs a page sent with its request, checked and capped. */
function sourceIdsOf(b: Record<string, unknown>): string[] {
  return (Array.isArray(b['sourceIds']) ? (b['sourceIds'] as unknown[]) : []).map(String).filter((x) => /^[A-Za-z0-9-]{1,64}$/.test(x)).slice(0, 20);
}

export function newerVersion(a: string, b: string): boolean {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  return false;
}
const reqWantsNow = (req: IncomingMessage) => /[?&]now=1\b/.test(req.url ?? '');

/** The current job's cancel signal, made on first use. */
function jobSignal(): AbortSignal | undefined {
  const j = jobContext.getStore();
  if (!j) return undefined;
  j.abort ??= new AbortController();
  return j.abort.signal;
}
const stoppedError = (e: unknown) => (jobContext.getStore()?.stopped ? new Stopped() : e);

/** Shows waits (rate limits, retries) in the current job's progress line. */
function noteWait(ms: number, reason: string): void {
  const j = jobContext.getStore();
  if (!j || j.state !== 'running') return;
  const base = (j.progress ?? '').replace(/ · waiting \d+ s \(.*\)$/, '');
  j.progress = `${base} · waiting ${Math.max(1, Math.round(ms / 1000))} s (${reason})`;
}

/** Ends the current job's work once it was stopped, including requests still waiting for ISC. */
const stoppable = (t: Transport): Transport => ({
  label: t.label,
  request: (r) => {
    if (jobContext.getStore()?.stopped) return Promise.reject(new Stopped());
    return t.request({ ...r, signal: r.signal ?? jobSignal() }).catch((e) => Promise.reject(stoppedError(e)));
  },
});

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
  const home = opts.home ?? appHome();
  // A computer that has never run IdentityScope has no folder yet: everything that saves needs it.
  try {
    mkdirSync(home, { recursive: true });
  } catch {
    /* read-only place: each save reports its own error */
  }
  const baseEnv = opts.env ?? process.env;
  const env = () => mergedEnv(baseEnv, home);
  const exec = opts.exec ?? realExec;
  const log0 = opts.log ?? (() => {});
  const log = (l: string) => {
    doing = l.slice(0, 200);
    log0(l);
  };
  // The last errors, for the support file (redacted there).
  const recentErrors: string[] = [];
  const noteError = (m: string) => {
    recentErrors.push(`${new Date().toISOString().slice(11, 19)} ${m}`);
    if (recentErrors.length > 50) recentErrors.shift();
  };
  const token = randomBytes(24).toString('base64url');
  const reportsDir = opts.reportsDir ?? join(home, 'reports');
  let creds: { baseUrl: string; clientId: string; clientSecret: string } | undefined;
  let signedInAs: string | undefined;
  const pendingLogins = new Map<string, PendingLogin>();
  const settingsFile = join(home, 'settings.json');
  const readSettings = (): { signIn?: { baseUrl?: string; clientId?: string }; checks?: Record<string, CheckSetting> } => {
    try {
      return JSON.parse(readFileSync(settingsFile, 'utf8')) as { signIn?: { baseUrl?: string; clientId?: string }; checks?: Record<string, CheckSetting> };
    } catch {
      return {};
    }
  };
  // The folder does not exist on a computer that has never saved anything: make it first.
  const saveSettings = (all: unknown): void => {
    mkdirSync(home, { recursive: true });
    writeFileSync(settingsFile, JSON.stringify(all, null, 2));
  };
  const scheduleRuns = new Map<string, { state: 'running' | 'done'; outcome?: JobOutcome }>();
  const jobs = new Map<string, Job>();
  // A list ISC cut short must never pass silently: it becomes a yellow note on the result.
  listWarnings.sink = (m) => {
    const j = jobContext.getStore();
    if (!j) return;
    j.warnings ??= [];
    if (j.warnings.length < 20 && !j.warnings.includes(m)) j.warnings.push(m);
  };
  // ---------- staying alive on very large tenants ----------
  // 1. While something runs, a small file says what it was doing. If the program dies (the window
  //    just closes), the next start can say where it stopped. Nothing about people is in it.
  // 2. When memory is nearly full, running work is stopped with a clear message instead of a crash.
  const activityFile = join(home, 'last-activity.json');
  let lastCrash: Record<string, unknown> | undefined;
  try {
    if (existsSync(activityFile)) {
      lastCrash = JSON.parse(readFileSync(activityFile, 'utf8')) as Record<string, unknown>;
      unlinkSync(activityFile);
    }
  } catch {
    /* unreadable: ignore */
  }
  let doing = '';
  let lastWritten = '';
  const memoryStopText = (usedMB: number, limitMB: number, on: string): string =>
    `Stopped: IdentityScope ran out of memory (${usedMB.toLocaleString('en-US')} of ${limitMB.toLocaleString('en-US')} MB in use)${on ? ` while it was on "${on}"` : ''}. Nothing was changed in ISC. Close other programs and run it again. If it stops at the same place, please report it with the support file from Help; the README says how to give IdentityScope more memory.`;
  const guard = setInterval(() => {
    const running = [...jobs.values()].filter((j) => j.state === 'running');
    for (const j of jobs.values()) if (j.memoryStop && j.state === 'error' && j.error !== j.memoryMessage) j.error = j.memoryMessage;
    if (!running.length) {
      if (lastWritten) {
        lastWritten = '';
        try {
          unlinkSync(activityFile);
        } catch {
          /* already gone */
        }
      }
      return;
    }
    const h = getHeapStatistics();
    const mb = (n: number) => Math.round(n / 1048576);
    const line = JSON.stringify({ at: new Date().toISOString(), doing, progress: running.map((j) => j.progress).join(' | ').slice(0, 600), memoryMB: mb(h.used_heap_size), limitMB: mb(h.heap_size_limit), version: opts.version });
    if (line !== lastWritten) {
      lastWritten = line;
      try {
        writeFileSync(activityFile, line, { mode: 0o600 });
      } catch {
        /* the folder may be read-only */
      }
    }
    // IDENTITYSCOPE_MEMORY_STOP_MB sets the limit by hand (also used by the tests).
    const byHand = Number(env()['IDENTITYSCOPE_MEMORY_STOP_MB']);
    if (h.used_heap_size > (byHand > 0 ? byHand * 1048576 : 0.82 * h.heap_size_limit)) {
      for (const j of running) {
        j.memoryStop = true;
        j.memoryMessage = memoryStopText(mb(h.used_heap_size), mb(h.heap_size_limit), (j.progress || doing).slice(0, 160));
        j.stopped = true;
        j.abort?.abort();
      }
      noteError(`memory guard: stopped ${running.length} job(s) at ${mb(h.used_heap_size)} of ${mb(h.heap_size_limit)} MB while ${doing}`);
    }
  }, 1000);
  guard.unref();
  const evidencePacks = new Map<string, EvidencePack>();
  let partnerLast: { at: string; headline: string; results: TenantCheck[] } | undefined;
  let transport: Transport | undefined;
  /** The signed-in ISC transport itself (not wrapped), whose token NERM accepts. */
  let rawIsc: HttpTransport | undefined;
  let tenant: string | undefined;
  // A second tenant, only for comparing configuration (in memory only).
  let transportB: Transport | undefined;
  let tenantB: string | undefined;
  // Drop-down choices and discovered fields, per connection (cleared on connect and disconnect).
  const lookups = new Map<string, Promise<unknown>>();
  const cached = <T>(key: string, make: () => Promise<T>): Promise<T> => {
    let p = lookups.get(key) as Promise<T> | undefined;
    if (!p) {
      p = make();
      lookups.set(key, p);
      p.catch(() => lookups.delete(key));
    }
    return p;
  };
  let port = 0;

  const makeTransport =
    opts.transportFactory ??
    ((c: { baseUrl: string; clientId: string; clientSecret: string }) => new HttpTransport({ ...c, onWait: noteWait }));

  const envCreds = () => {
    const e = env();
    const baseUrl = e['ISC_BASE_URL'] ?? e['ISC_TENANT'] ?? e['SAIL_BASE_URL'];
    const clientId = e['ISC_CLIENT_ID'] ?? e['SAIL_CLIENT_ID'];
    const clientSecret = e['ISC_CLIENT_SECRET'] ?? e['SAIL_CLIENT_SECRET'];
    return { baseUrl, clientId, clientSecret };
  };

  const allReports = (): { definition: ReportDefinition; custom: boolean; yaml: string }[] => {
    const custom = listCustom(reportsDir).map((r) => ({ definition: r.definition, custom: true, yaml: readFileSync(r.file, 'utf8') }));
    const builtin = builtinReports().map((d) => ({ definition: d, custom: false, yaml: builtinSource(d.id) ?? toYaml(d) }));
    return [...custom, ...builtin];
  };

  const findReport = (id: string) => allReports().find((r) => r.definition.id === id);

  // Every call this screen makes to ISC is counted and shown in the header.
  let apiCalls = 0;
  let apiBase: string | undefined;
  const counted = (t: Transport): Transport => ({
    label: t.label,
    request: (r) => {
      if (jobContext.getStore()?.stopped) return Promise.reject(new Stopped());
      apiCalls++;
      return t.request({ ...r, signal: r.signal ?? jobSignal() }).catch((e) => Promise.reject(stoppedError(e)));
    },
  });
  const diagnosticsOn = () => (readSettings() as { diagnostics?: boolean }).diagnostics === true;
  const send = (res: ServerResponse, status: number, data: unknown) => {
    const body = JSON.stringify(data);
    res.writeHead(status, {
      'x-isc-api-calls': String(apiCalls),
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

  // Demo mode: a made-up tenant served from inside this program, so the tool can be tried without
  // connecting anything. It listens on this computer only and is stopped on disconnect.
  let demo: { url: string; close(): Promise<void> } | undefined;
  const stopDemo = async () => {
    const d = demo;
    demo = undefined;
    if (d) await d.close().catch(() => undefined);
  };
  const startDemo = async () => {
    await stopDemo();
    // The made-up data is dated relative to this moment (see demo/tenant.ts).
    if (!process.env['IDENTITYSCOPE_DEMO_NOW']) process.env['IDENTITYSCOPE_DEMO_NOW'] = new Date().toISOString();
    const { startMockIsc, DEMO_EXTRA_ACCOUNTS, DEMO_DIAGNOSIS_ACCOUNTS } = await import('../demo/tenant.js');
    const d = await startMockIsc({ keepLog: false, discovery: true, tenantExtras: true, reachShowcase: true, extraAccounts: [...DEMO_EXTRA_ACCOUNTS, ...DEMO_DIAGNOSIS_ACCOUNTS] });
    try {
      await connect({ baseUrl: d.url, clientId: 'test-client', clientSecret: 'test-secret' }, true);
    } catch (e) {
      await d.close().catch(() => undefined);
      throw e;
    }
    demo = d;
    tenant = DEMO_TENANT;
    log('connected to the demo tenant (made-up data)');
  };

  const connect = async (c: { baseUrl?: string; clientId?: string; clientSecret?: string }, forDemo = false) => {
    if (!forDemo) await stopDemo();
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
    transport = counted(t);
    rawIsc = t instanceof HttpTransport ? t : undefined;
    tenant = t.label;
    apiBase = normalizeBaseUrl(c.baseUrl);
    signedInAs = undefined;
    lookups.clear();
    creds = { baseUrl: c.baseUrl, clientId: c.clientId, clientSecret: c.clientSecret };
    log(`connected to ${tenant}`);
  };

  const api = async (req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> => {
    const route = `${req.method} ${url.pathname}`;
    const need = () => {
      if (!transport) throw new HttpProblem(409, 'Connect to a tenant first.');
      return transport;
    };

    if (route === 'GET /api/last-crash') return send(res, 200, { crash: lastCrash ?? null });
    if (route === 'POST /api/last-crash/dismiss') {
      lastCrash = undefined;
      return send(res, 200, {});
    }
    if (route === 'GET /api/state') {
      const e = envCreds();
      return send(res, 200, {
        version: opts.version ?? '',
        connected: Boolean(transport),
        tenant,
        demo: Boolean(demo),
        reportsDir,
        remembered: Boolean(readSecrets(home)['ISC_CLIENT_SECRET']),
        signedInAs,
        consoleUrl: apiBase && !demo ? consoleUrl(apiBase) : null,
        compareWith: tenantB ?? null,
        apiCalls,
        diagnostics: diagnosticsOn(),
        signIn: { ...(readSettings().signIn ?? {}), redirectUri: `http://localhost:${port}/callback` },
        windows: process.platform === 'win32' || opts.exec !== undefined,
        saved: { baseUrl: e.baseUrl ?? '', hasCredentials: Boolean(e.baseUrl && e.clientId && e.clientSecret) },
      });
    }
    if (route === 'POST /api/demo/start') {
      await startDemo();
      return send(res, 200, { connected: true, tenant, demo: true });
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
    if (route === 'POST /api/login/start') {
      const b = await readJson(req);
      const baseUrl = String(b['baseUrl'] ?? '').trim();
      const clientId = String(b['clientId'] ?? '').trim();
      const clientSecret = String(b['clientSecret'] ?? '').trim() || undefined;
      if (!baseUrl || !clientId) throw new HttpProblem(400, 'Enter the tenant and the OAuth client ID.');
      let p: PendingLogin;
      try {
        p = await startLogin({ baseUrl, clientId, clientSecret, redirectUri: `http://localhost:${port}/callback` }, opts.fetch);
      } catch (e) {
        throw new HttpProblem(400, (e as Error).message);
      }
      for (const [k, v] of pendingLogins) if (Date.now() - v.created > 10 * 60_000) pendingLogins.delete(k);
      pendingLogins.set(p.state, p);
      mkdirSync(home, { recursive: true });
      // The tenant and client ID are kept for next time only when the person ticked the box; otherwise anything kept earlier is removed.
      const { signIn: _old, ...rest } = readSettings();
      saveSettings(b['remember'] === true ? { ...rest, signIn: { baseUrl, clientId } } : rest);
      return send(res, 200, { authorizeUrl: p.authorizeUrl });
    }
    if (route === 'POST /api/remember') {
      const b = await readJson(req);
      if (b['remember'] === false) {
        writeSecrets({ ISC_BASE_URL: undefined, ISC_CLIENT_ID: undefined, ISC_CLIENT_SECRET: undefined }, home);
        return send(res, 200, { remembered: false });
      }
      if (demo) throw new HttpProblem(400, 'This is the demo tenant; there is nothing to remember. Connect to your own tenant first.');
      if (!creds && signedInAs !== undefined) {
        throw new HttpProblem(400, 'Automatic runs cannot use a sign-in, because sign-ins expire. Connect with a personal access token of a reporting identity, then remember it.');
      }
      if (!creds) throw new HttpProblem(409, 'Connect first.');
      writeSecrets({ ISC_BASE_URL: creds.baseUrl, ISC_CLIENT_ID: creds.clientId, ISC_CLIENT_SECRET: creds.clientSecret }, home);
      return send(res, 200, { remembered: true });
    }
    if (route.startsWith('GET /api/schedules') || route.startsWith('PUT /api/schedules') || route.startsWith('POST /api/schedules') || route.startsWith('DELETE /api/schedules')) {
      return schedulesApi(req, res, route);
    }
    const pick = /^GET \/api\/pick\/(sources|roles|accessProfiles|lifecycleStates)$/.exec(route);
    if (pick) {
      const t = need();
      const kind = pick[1] as PickKind;
      try {
        return send(res, 200, { options: await cached(`pick:${kind}`, () => pickOptions(t, kind)) });
      } catch (e) {
        throw new HttpProblem(e instanceof HttpError && e.status === 403 ? 403 : 502, `Could not read the list of ${kind === 'accessProfiles' ? 'access profiles' : kind === 'lifecycleStates' ? 'lifecycle states' : kind}: ${(e as Error).message}`);
      }
    }
    const disc = /^GET \/api\/discover\/([A-Za-z]+)$/.exec(route);
    if (disc) {
      const t = need();
      const ds = disc[1] as DatasetName;
      if (!(ds in DATASETS)) throw new HttpProblem(404, 'Unknown dataset');
      try {
        return send(res, 200, await cached(`discover:${ds}`, () => discoverFields(t, ds)));
      } catch (e) {
        throw new HttpProblem(e instanceof HttpError && e.status === 403 ? 403 : 502, `Could not read sample ${DATASETS[ds].label.toLowerCase()}: ${(e as Error).message}`);
      }
    }
    if (route === 'POST /api/disconnect') {
      await stopDemo();
      lookups.clear();
      transportB = undefined;
      tenantB = undefined;
      transport = undefined;
      rawIsc = undefined;
      tenant = undefined;
      creds = undefined;
      signedInAs = undefined;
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
      jobContext.run(job, () => runReport(def, {
        transport: t,
        params,
        previewLimit: preview,
        groupBy: groupBy && groupBy.length ? groupBy : undefined,
        onProgress: (m) => (job.progress = m),
      })).then(
        (result) => {
          job.result = result;
          job.state = 'done';
          // A full run of accounts per source becomes one point of its trend.
          if (!preview && !(groupBy && groupBy.length) && !job.stopped) {
            try {
              rememberSourceCounts(home, tenant ?? 'tenant', result, opts.now?.() ?? new Date());
            } catch {
              /* the trend is a convenience; the report itself is done */
            }
          }
        },
        (e: Error & { problems?: string[] }) => {
          job.error = e.problems ? `${e.message.split('\n')[0]}\n${e.problems.join('\n')}` : e.message;
          job.state = 'error';
        },
      );
      return send(res, 202, { job: id });
    }
    // ---------- instant check ----------
    if (route === 'GET /api/checks') {
      const settings = readCheckSettings(home);
      return send(res, 200, {
        checks: CHECKS.map((c) => ({ id: c.id, label: c.label, description: c.description, unit: c.unit, report: c.report, growth: c.growth === true, optIn: c.optIn === true, defaults: c.defaults, settings: settings[c.id] ?? {} })),
        trends: transport && tenant ? new History(join(home, 'history.json')).trends(tenant) : {},
      });
    }
    if (route === 'PUT /api/checks/settings') {
      const b = await readJson(req);
      const input = (b['checks'] && typeof b['checks'] === 'object' ? b['checks'] : {}) as Record<string, Record<string, unknown>>;
      const problems: string[] = [];
      const out: Record<string, CheckSetting> = {};
      const whole = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
      for (const c of CHECKS) {
        const v = input[c.id];
        if (!v) continue;
        const one: CheckSetting = {};
        if (v['enabled'] === false) one.enabled = false;
        else if (v['enabled'] === true && c.optIn) one.enabled = true;
        if (v['warn'] !== undefined) whole(v['warn'], 1, 1e9) ? (one.warn = v['warn'] as number) : problems.push(`${c.label}: the amber limit must be a whole number of at least 1`);
        if (v['bad'] !== undefined) whole(v['bad'], 1, 1e9) ? (one.bad = v['bad'] as number) : problems.push(`${c.label}: the red limit must be a whole number of at least 1`);
        if ((one.bad ?? c.defaults.bad) < (one.warn ?? c.defaults.warn)) problems.push(`${c.label}: the red limit must not be lower than the amber limit`);
        if (v['days'] !== undefined && c.defaults.days !== undefined) whole(v['days'], 1, 365) ? (one.days = v['days'] as number) : problems.push(`${c.label}: days must be 1 to 365`);
        out[c.id] = one;
      }
      if (problems.length) throw new DefinitionError('Some limits are not valid', problems);
      saveSettings({ ...readSettings(), checks: out });
      return send(res, 200, { saved: true });
    }
    if (route === 'POST /api/checks/run') {
      const t = need();
      const b = await readJson(req);
      const tenantKey = tenant ?? 'tenant';
      const history = new History(join(home, 'history.json'));
      const id = randomBytes(8).toString('hex');
      const job: Job = { id, state: 'running', progress: 'Starting the checks...', started: Date.now() };
      jobs.set(id, job);
      while (jobs.size > 20) jobs.delete(jobs.keys().next().value as string);
      const only = Array.isArray(b['only']) ? (b['only'] as unknown[]).map(String) : undefined;
      log('running the instant check');
      jobContext.run(job, () => runChecks({
        transport: t,
        loadReport: (rid) => {
          const r = findReport(rid);
          if (!r) throw new Error(`Report ${rid} is missing`);
          return r.definition;
        },
        settings: readCheckSettings(home),
        people: readPeopleSettings(home),
        accepted: acceptedFor(home, tenantKey, opts.now?.()),
        previous: history.previousChecks(tenantKey),
        only,
        onProgress: (m) => (job.progress = m),
        onResult: ({ keys: _k, allRows: _all, allLaterRows: _later, ...r }) => (job.partial ??= []).push(r),
      })).then(
        (results) => {
          if (job.stopped) {
            job.error = 'Stopped. Nothing was saved from this check.';
            job.state = 'error';
            return;
          }
          history.recordChecks(tenantKey, results);
          job.result = checksTable(results, job.started, tenantKey) as ReportResult;
          job.extra = { results: results.map(({ keys: _k, allRows: _all, allLaterRows: _later, ...r }) => r), headline: checksHeadline(results) };
          job.checks = results;
          job.state = 'done';
        },
        (e: Error) => {
          job.error = e.message;
          job.state = 'error';
        },
      );
      return send(res, 202, { job: id });
    }
    // ---------- background work with a downloadable table ----------
    const background = (label: string, work: (progress: (m: string) => void) => Promise<{ table: ReportResult; extra: unknown }>) => {
      const id = randomBytes(8).toString('hex');
      const job: Job = { id, state: 'running', progress: 'Starting...', started: Date.now() };
      jobs.set(id, job);
      while (jobs.size > 20) jobs.delete(jobs.keys().next().value as string);
      log(label);
      jobContext.run(job, () => work((m) => (job.progress = m))).then(
        (r) => {
          if (job.stopped) {
            job.error = 'Stopped.';
            job.state = 'error';
            return;
          }
          job.result = r.table;
          job.extra = r.extra;
          job.state = 'done';
        },
        (e: Error & { status?: number }) => {
          job.error = e.status === 403 ? 'No permission with the current sign-in or token.' : e.message;
          job.state = 'error';
        },
      );
      return id;
    };
    if (route === 'POST /api/certifications/run') {
      const t = need();
      const b = await readJson(req);
      const days = Math.min(365, Math.max(7, Number(b['days']) || 90));
      return send(res, 202, {
        job: background('reading certifications', async (progress) => {
          const o = await certificationsOverview(t, { days, items: b['items'] !== false, onProgress: progress });
          const rows = o.reviewers.map((r) => [r.name, r.campaigns.join(', '), r.certifications, r.decisionsMade, r.decisionsTotal, r.approved, r.revoked, r.approveRate, r.overdueOpen] as Cell[]);
          return { extra: o, table: tableResult('Certification reviewers', ['Reviewer', 'Campaigns', 'Reviews', 'Decisions made', 'Decisions total', 'Approved', 'Revoked', 'Approve %', 'Overdue reviews'], rows, Date.now()) };
        }),
      });
    }
    if (route === 'POST /api/ownership/run') {
      const t = need();
      return send(res, 202, {
        job: background('reading ownership', async (progress) => {
          const o = await ownershipOverview(t, progress);
          const rows = o.orphaned.map((x) => [x.type, x.name, x.source ?? null, x.ownerName ?? null, x.ownerStatus === 'not found' ? 'no longer in ISC' : x.ownerStatus, x.lifecycleState ?? null] as Cell[]);
          const { objects, ...rest } = o;
          return { extra: { ...rest, objects }, table: tableResult('Objects owned by identities who left', ['Type', 'Object', 'Source', 'Owner', 'Owner status', 'Owner lifecycle state'], rows, Date.now(), o.notes) };
        }),
      });
    }
    if (route === 'POST /api/compare/connect') {
      const b = await readJson(req);
      const c = { baseUrl: String(b['baseUrl'] ?? '').trim(), clientId: String(b['clientId'] ?? '').trim(), clientSecret: String(b['clientSecret'] ?? '').trim() };
      if (!c.baseUrl || !c.clientId || !c.clientSecret) throw new HttpProblem(400, 'Enter the other tenant, client ID and client secret.');
      let t2: Transport;
      try {
        t2 = makeTransport(c);
        await t2.request({ method: 'GET', path: '/sources/v1', query: { limit: 1 } });
      } catch (e) {
        if (!(e instanceof HttpError && e.status === 403)) throw new HttpProblem(e instanceof HttpError && e.status === 401 ? 401 : 400, (e as Error).message);
        t2 = makeTransport(c);
      }
      if (t2.label && t2.label === tenant) throw new HttpProblem(400, 'That is the tenant you are already connected to. Connect the other one (for example production).');
      transportB = counted(t2);
      tenantB = t2.label;
      log(`connected to ${tenantB} for comparison`);
      return send(res, 200, { tenant: tenantB });
    }
    if (route === 'POST /api/compare/disconnect') {
      transportB = undefined;
      tenantB = undefined;
      return send(res, 200, { ok: true });
    }
    // Settings the user chose to ignore when comparing tenants ("kind|setting"), kept on this computer.
    const ignoreFile = join(home, 'compare-ignore.json');
    const readIgnore = (): string[] => {
      try {
        const v = JSON.parse(readFileSync(ignoreFile, 'utf8')) as unknown;
        return Array.isArray(v) ? v.map(String).slice(0, 500) : [];
      } catch {
        return [];
      }
    };
    if (route === 'GET /api/compare') return send(res, 200, { tenant, other: tenantB ?? null, kinds: COMPARE_KINDS.filter((k) => !k.optIn), ignore: readIgnore() });
    if (route === 'POST /api/compare/ignore') {
      const b = await readJson(req);
      const kind = String(b['kind'] ?? '');
      if (!COMPARE_KINDS.some((k) => k.kind === kind)) throw new HttpProblem(400, 'Unknown kind.');
      const key = `${kind}|${settingKey(String(b['setting'] ?? '')).slice(0, 300)}`;
      const list = readIgnore().filter((x) => x !== key);
      if (b['ignore'] !== false) list.push(key);
      mkdirSync(home, { recursive: true });
      writeFileSync(ignoreFile, JSON.stringify(list, null, 2), { mode: 0o600 });
      return send(res, 200, { ignore: list });
    }
    if (route === 'POST /api/compare/run') {
      const t = need();
      if (!transportB) throw new HttpProblem(400, 'Connect the other tenant first.');
      const t2 = transportB;
      const b = await readJson(req);
      const plain = COMPARE_KINDS.filter((k) => !k.optIn);
      const kinds = (Array.isArray(b['kinds']) ? b['kinds'] : plain.map((k) => k.kind)).map(String).filter((k) => plain.some((x) => x.kind === k)) as CompareKind[];
      // Cloud rule code only when the user turned it on: it starts an SP-Config export job of rules in each tenant.
      if (b['cloudRuleCode'] === true) kinds.push('cloudRules');
      const [la, lb] = [tenant ?? 'this tenant', tenantB ?? 'other tenant'];
      return send(res, 202, {
        job: background('comparing tenants', async (progress) => {
          const ignored = readIgnore();
          const r = applyIgnore(await compareTenants(t, t2, kinds, progress), new Set(ignored));
          const rows: Cell[][] = [];
          for (const k of r) {
            for (const n of k.onlyA) rows.push([k.label, n, `only in ${la}`, null, null, null]);
            for (const n of k.onlyB) rows.push([k.label, n, `only in ${lb}`, null, null, null]);
            for (const d of k.different) for (const x of d.differences) rows.push([k.label, d.name, 'different', x.path, x.a, x.b]);
          }
          return { extra: { a: la, b: lb, kinds: r, ignored }, table: tableResult(`Tenant comparison: ${la} vs ${lb}`, ['Type', 'Object', 'Result', 'Setting', la, lb], rows, Date.now(), ignored.length ? [`Settings ignored (chosen on the compare screen): ${ignored.map((x) => x.replace('|', ': ')).join(', ')}`] : []) };
        }),
      });
    }
    // ---------- partner overview: many customer tenants ----------
    const registry = () => new TenantRegistry(home);
    const testTenant = async (c: { baseUrl: string; clientId: string; clientSecret: string }) => {
      let t: Transport;
      try {
        t = makeTransport(c);
      } catch (e) {
        throw new HttpProblem(400, (e as Error).message);
      }
      try {
        await t.request({ method: 'GET', path: '/sources/v1', query: { limit: 1 } });
      } catch (e) {
        if (e instanceof HttpError && e.status === 403) return 'Connected, but this token cannot read sources; some checks will show "no permission".';
        if (e instanceof HttpError && e.status === 401) throw new HttpProblem(400, 'Sign-in failed. Check the client ID and secret, and that the token has not expired.');
        throw new HttpProblem(400, `Could not reach the tenant: ${(e as Error).message.split('\n')[0]}`);
      }
      return undefined;
    };
    if (route === 'GET /api/tenants') {
      const r = registry();
      const history = new History(join(home, 'history.json'));
      return send(res, 200, {
        tenants: r.list().map((t) => ({ ...t, hasSecret: r.hasSecret(t.id), saved: r.isSaved(t.id) })),
        savedSecrets: Object.keys(readSecrets(home)).length,
        lastKnown: lastKnown(r, history),
        lastRun: partnerLast,
        checks: CHECKS.filter((c) => readOverviewChecks(home).includes(c.id)).map((c) => ({ id: c.id, label: c.label, unit: c.unit })),
        allChecks: CHECKS.map((c) => ({ id: c.id, label: c.label, quick: OVERVIEW_DEFAULT.includes(c.id) })),
        connectedTo: tenant ?? null,
      });
    }
    if (route === 'PUT /api/tenants/checks') {
      const b = await readJson(req);
      const known = new Set(CHECKS.map((c) => c.id));
      const ids = (Array.isArray(b['ids']) ? (b['ids'] as unknown[]) : []).map(String).filter((x) => known.has(x));
      if (!ids.length) throw new HttpProblem(400, 'Pick at least one check.');
      const same = ids.length === OVERVIEW_DEFAULT.length && OVERVIEW_DEFAULT.every((x) => ids.includes(x));
      saveSettings({ ...readSettings(), overviewChecks: same ? undefined : ids });
      return send(res, 200, { checks: readOverviewChecks(home) });
    }
    if (route === 'POST /api/login/forget') {
      const { signIn: _gone, ...rest } = readSettings();
      saveSettings(rest);
      return send(res, 200, { ok: true });
    }
    if (route === 'POST /api/secrets/forget') {
      // Removes every saved secret: tenant secrets, the tenant for automatic runs, the mail password and chat addresses.
      const names = Object.keys(readSecrets(home));
      if (names.length) writeSecrets(Object.fromEntries(names.map((n) => [n, undefined])), home);
      const { signIn: remembered, ...rest } = readSettings();
      if (remembered) saveSettings(rest);
      log(`saved secrets removed: ${names.length}`);
      return send(res, 200, { removed: names.length });
    }
    if (route === 'POST /api/tenants') {
      const b = await readJson(req);
      const input = { name: String(b['name'] ?? ''), baseUrl: String(b['baseUrl'] ?? '').trim(), clientId: String(b['clientId'] ?? '').trim(), clientSecret: String(b['clientSecret'] ?? '').trim(), notes: b['notes'] === undefined ? undefined : String(b['notes']), save: b['save'] === true };
      if (!input.baseUrl || !input.clientId || !input.clientSecret) throw new HttpProblem(400, 'Enter the tenant, client ID and client secret.');
      const note = await testTenant(input);
      try {
        const entry = registry().add(input);
        log(`all tenants: added tenant ${entry.name} (${input.save ? 'saved on this computer' : 'this session only'})`);
        return send(res, 200, { tenant: entry, note });
      } catch (e) {
        throw new HttpProblem(400, (e as Error).message);
      }
    }
    const partnerRoute = /^(PUT|DELETE|POST) \/api\/tenants\/([A-Z0-9]{8})(\/open)?$/.exec(route);
    if (partnerRoute && !(partnerRoute[1] === 'POST' && !partnerRoute[3])) {
      const [, method, id, open] = partnerRoute;
      const r = registry();
      if (!r.get(id!)) throw new HttpProblem(404, 'Unknown tenant.');
      if (method === 'DELETE') {
        r.remove(id!);
        if (partnerLast) partnerLast = { ...partnerLast, results: partnerLast.results.filter((x) => x.id !== id) };
        return send(res, 200, { removed: true });
      }
      if (method === 'POST' && open) {
        const c = r.credentials(id!);
        if (!c) throw new HttpProblem(400, 'No client secret saved for this tenant. Edit it and enter the secret.');
        await connect(c);
        return send(res, 200, { connected: true, tenant, name: r.get(id!)!.name });
      }
      if (method === 'PUT') {
        const b = await readJson(req);
        const cur = r.credentials(id!);
        const secret = String(b['clientSecret'] ?? '').trim();
        const next = { baseUrl: String(b['baseUrl'] ?? r.get(id!)!.baseUrl).trim(), clientId: String(b['clientId'] ?? r.get(id!)!.clientId).trim(), clientSecret: secret || cur?.clientSecret || '' };
        let note: string | undefined;
        if (secret || next.baseUrl !== r.get(id!)!.baseUrl || next.clientId !== r.get(id!)!.clientId) {
          if (!next.clientSecret) throw new HttpProblem(400, 'Enter the client secret.');
          note = await testTenant(next);
        }
        try {
          const entry = r.update(id!, { name: b['name'] === undefined ? undefined : String(b['name']), baseUrl: next.baseUrl, clientId: next.clientId, clientSecret: secret || undefined, save: typeof b['save'] === 'boolean' ? b['save'] : undefined, notes: b['notes'] === undefined ? undefined : String(b['notes']) });
          return send(res, 200, { tenant: entry, note });
        } catch (e) {
          throw new HttpProblem(400, (e as Error).message);
        }
      }
    }
    if (route === 'POST /api/tenants/run') {
      const b = await readJson(req);
      const ids = Array.isArray(b['ids']) ? (b['ids'] as unknown[]).map(String) : undefined;
      if (!registry().list().length) throw new HttpProblem(400, 'Add a tenant first.');
      return send(res, 202, {
        job: background('checking all tenants', async (progress) => {
          const started = Date.now();
          const history = new History(join(home, 'history.json'));
          const results = await checkAllTenants({
            registry: registry(),
            acceptedFor: (k) => acceptedFor(home, k, opts.now?.()),
            makeTransport: (c) => stoppable(makeTransport(c)),
            loadReport: (rid) => {
              const f = findReport(rid);
              if (!f) throw new Error(`Report ${rid} is missing`);
              return f.definition;
            },
            settings: readCheckSettings(home),
            only: readOverviewChecks(home),
            history,
            ids,
            // One tenant at a time: three large tenants side by side need three times the memory.
            concurrency: 1,
            onProgress: progress,
          });
          if (jobContext.getStore()?.stopped) throw new Stopped();
          const fresh = ids && partnerLast ? [...partnerLast.results.filter((x) => !ids.includes(x.id)), ...results] : results;
          partnerLast = { at: new Date().toISOString(), headline: overviewHeadline(fresh), results: fresh };
          log(`all tenants: ${partnerLast.headline}`);
          const shown = readOverviewChecks(home);
          return { extra: partnerLast, table: overviewTable(fresh, CHECKS.filter((c) => shown.includes(c.id)).map((c) => ({ id: c.id, label: c.label })), started) };
        }),
      });
    }
    // ---------- early warnings ----------
    type WarnSettings = { people?: PeopleEndingSettings; licensed?: number; basis?: 'all' | 'active' };
    const warnSettings = () => ((readSettings() as { warnings?: WarnSettings }).warnings ?? {}) as WarnSettings;
    // ---------- labs (evaluated on this computer; ISC is only read) ----------
    const labTestsFile = join(home, 'lab-tests.json');
    const readLabTests = (): Record<string, unknown> => {
      try {
        return JSON.parse(readFileSync(labTestsFile, 'utf8')) as Record<string, unknown>;
      } catch {
        return {};
      }
    };
    const tenantTransforms = async () => (transport ? await readTransforms(transport) : []);
    // Draft transforms typed into the lab; a draft overrides a saved transform with the same name.
    const labDrafts = (v: unknown): Record<string, unknown>[] => {
      if (v === undefined || v === null) return [];
      if (!Array.isArray(v) || v.length > 100 || v.some((x) => !x || typeof x !== 'object' || typeof (x as Record<string, unknown>)['name'] !== 'string')) throw new HttpProblem(400, 'Other transforms must be a JSON list of transforms, each with a "name".');
      return v as Record<string, unknown>[];
    };
    if (route === 'GET /api/lab/transforms') {
      const t = need();
      const [transforms, mappings] = await Promise.all([readTransforms(t), readMappings(t)]);
      return send(res, 200, withoutSecrets({ transforms, mappings }));
    }
    if (route === 'POST /api/lab/transform/run') {
      const b = await readJson(req);
      const transform = b['transform'];
      if (!transform || typeof transform !== 'object') throw new HttpProblem(400, 'The transform must be a JSON object.');
      const drafts = labDrafts(b['transforms']);
      const engine = TransformEngine.fromList([...(await tenantTransforms()), ...drafts], opts.now?.() ?? new Date());
      const input = (b['input'] && typeof b['input'] === 'object' ? b['input'] : {}) as Parameters<TransformEngine['run']>[1];
      const cases = Array.isArray(b['cases']) ? (b['cases'] as Record<string, unknown>[]).slice(0, 200) : [];
      return send(res, 200, {
        result: engine.run(transform as Record<string, unknown>, input),
        cases: cases.map((c) => {
          const r = engine.run(transform as Record<string, unknown>, (c['input'] ?? {}) as Parameters<TransformEngine['run']>[1]);
          const got = r.value === null || r.value === undefined ? '' : String(r.value);
          return { name: c['name'], expected: c['expected'] ?? '', got, status: r.status, error: r.error, pass: got === String(c['expected'] ?? '') };
        }),
      });
    }
    if (route === 'GET /api/lab/tests') return send(res, 200, readLabTests()[tenant ?? 'tenant'] ?? {});
    if (route === 'POST /api/lab/tests') {
      const b = await readJson(req);
      const name = String(b['transform'] ?? '').trim();
      if (!name) throw new HttpProblem(400, 'Name the transform these tests belong to.');
      const cases = Array.isArray(b['cases']) ? (withoutSecrets(b['cases']) as unknown[]).slice(0, 200) : [];
      const all = readLabTests();
      const mine = { ...((all[tenant ?? 'tenant'] as Record<string, unknown>) ?? {}), [name]: cases };
      if (!cases.length) delete mine[name];
      all[tenant ?? 'tenant'] = mine;
      mkdirSync(home, { recursive: true });
      writeFileSync(labTestsFile, JSON.stringify(all, null, 2), { mode: 0o600 });
      return send(res, 200, mine);
    }
    if (route === 'POST /api/lab/transform/people') {
      const t = need();
      const b = await readJson(req);
      const transform = b['transform'];
      if (!transform || typeof transform !== 'object') throw new HttpProblem(400, 'The transform must be a JSON object.');
      const attribute = typeof b['attribute'] === 'string' && b['attribute'].trim() ? b['attribute'].trim() : undefined;
      return send(res, 202, {
        job: background('trying a transform on identities', async (progress) => {
          const o = await runOnPeople(t, {
            transform: transform as Record<string, unknown>,
            transforms: [...(await readTransforms(t)), ...labDrafts(b['transforms'])],
            attribute,
            query: typeof b['query'] === 'string' ? b['query'] : undefined,
            count: Number(b['count']) || 200,
            now: opts.now?.() ?? new Date(),
            onProgress: progress,
          });
          const rows = o.rows.map((r) => [r.person, r.current ?? null, r.result ?? null, r.status === 'ok' ? (attribute ? (r.same ? 'same' : 'different') : 'ok') : r.status, r.error ?? null] as Cell[]);
          const cols = attribute ? ['Identity', `In ISC now (${attribute})`, 'Offline result', 'Result', 'Problem'] : ['Identity', 'Current', 'Offline result', 'Result', 'Problem'];
          return { extra: { ...o, rows: o.rows.slice(0, 2000) }, table: tableResult(attribute ? `Transform check: ${attribute}` : 'Transform trial run', cols, rows, Date.now(), [...o.assumptions, ...o.notes]) };
        }),
      });
    }
    if (route === 'GET /api/lab/identity') {
      // One real identity as transform input: its attributes and its accounts with their attributes.
      const t = need();
      const id = url.searchParams.get('id') ?? '';
      if (!/^[A-Za-z0-9-]+$/.test(id)) throw new HttpProblem(400, 'Pick an identity.');
      let found: Record<string, unknown> | undefined;
      for await (const d of pageSearch(t, ['identities'], `id:${id}`, { includeNested: false, max: 1, fields: ['id', 'name', 'displayName', 'email', 'attributes'] })) found = d;
      if (!found) throw new HttpProblem(404, 'ISC has no identity with that ID.');
      const input = identityInput(found, (await accountsOf(t, [id])).get(id) ?? []);
      return send(res, 200, withoutSecrets({ name: found['displayName'] ?? found['name'], identity: input.identity, accounts: input.accounts }));
    }
    if (route === 'GET /api/lab/workflows') {
      const t = need();
      const list: Record<string, unknown>[] = [];
      for await (const w of pageList(t, '/workflows/v1', {})) list.push({ id: w['id'], name: w['name'], enabled: w['enabled'], trigger: w['trigger'], definition: w['definition'] });
      return send(res, 200, withoutSecrets(list));
    }
    if (route === 'POST /api/lab/workflow/simulate') {
      const b = await readJson(req);
      const def = b['definition'];
      if (!def || typeof def !== 'object' || !(def as Record<string, unknown>)['steps']) throw new HttpProblem(400, 'The definition needs "start" and "steps".');
      const mocks = (b['mocks'] && typeof b['mocks'] === 'object' ? b['mocks'] : {}) as Record<string, unknown>;
      return send(res, 200, withoutSecrets(simulate(def as Parameters<typeof simulate>[0], b['trigger'] ?? {}, { mocks, now: opts.now?.() ?? new Date() })));
    }
    if (route === 'POST /api/lab/workflow/run') {
      // One real run, step by step, with the simulator's walk through the same trigger beside it.
      const t = need();
      const b = await readJson(req);
      const id = String(b['workflowId'] ?? '');
      if (!/^[A-Za-z0-9-]+$/.test(id)) throw new HttpProblem(400, 'Pick a workflow.');
      const list = await listExecutions(t, id, { max: 25 });
      const runs = list
        .map((r) => ({ id: String(r['id'] ?? ''), status: String(r['status'] ?? ''), started: String(r['startTime'] ?? ''), closed: String(r['closeTime'] ?? '') }))
        .filter((r) => /^[A-Za-z0-9-]+$/.test(r.id))
        .sort((x, y) => y.started.localeCompare(x.started));
      const wanted = String(b['executionId'] ?? '');
      const pick = runs.find((r) => r.id === wanted) ?? runs[0];
      if (!pick) return send(res, 200, { runs, run: null });
      let h: unknown;
      try {
        h = (await t.request({ method: 'GET', path: `/workflow-executions/v1/${pick.id}/history-v2` })).data;
      } catch (e) {
        if ((e as { status?: number }).status !== 404) throw e;
        return send(res, 200, { runs, run: { ...pick, missing: 'ISC has no history for this run. It keeps history for 90 days.' } });
      }
      const real = recordedSteps(h);
      const draft = b['definition'] && typeof b['definition'] === 'object' ? (b['definition'] as Parameters<typeof simulate>[0]) : undefined;
      const def = (b['useDraft'] === true ? draft : undefined) ?? ((h as Record<string, unknown>)['definition'] as Parameters<typeof simulate>[0] | undefined) ?? draft;
      let sim: ReturnType<typeof simulate> | undefined;
      let compared: ReplayResult | undefined;
      if (def && real.trigger !== undefined) {
        const rec = readHistory(h, allStepNames(def));
        const now = opts.now?.() ?? new Date();
        sim = simulate(def, rec.trigger, { recorded: rec.outputs, maxLoopItems: 0, now });
        compared = replay(def, rec, pick.id, { now });
      }
      return send(res, 200, withoutSecrets({ runs, run: { ...pick, status: pick.status || real.status, trigger: real.trigger, steps: real.steps, sim, compared, usedDraft: b['useDraft'] === true && Boolean(draft), noDefinition: !def } }));
    }
    if (route === 'POST /api/lab/workflow/replay') {
      const t = need();
      const b = await readJson(req);
      const id = String(b['workflowId'] ?? '');
      if (!/^[A-Za-z0-9-]+$/.test(id)) throw new HttpProblem(400, 'Pick a workflow.');
      const draft = b['definition'] && typeof b['definition'] === 'object' ? (b['definition'] as Parameters<typeof simulate>[0]) : undefined;
      const count = Math.min(Math.max(Number(b['count']) || 20, 1), 100);
      return send(res, 202, {
        job: background('replaying workflow runs', async (progress) => {
          progress('Reading recent runs...');
          const runs = await listExecutions(t, id, { max: count });
          const results: (ReplayResult & { status?: string; started?: string })[] = [];
          const notes: string[] = [];
          let archived = 0;
          for (const [i, r] of runs.entries()) {
            progress(`Replaying run ${i + 1} of ${runs.length}...`);
            const eid = String(r['id'] ?? '');
            if (!/^[A-Za-z0-9-]+$/.test(eid)) continue;
            let h: unknown;
            try {
              h = (await t.request({ method: 'GET', path: `/workflow-executions/v1/${eid}/history-v2` })).data;
            } catch (e) {
              if ((e as { status?: number }).status === 404) {
                archived++;
                continue;
              }
              throw e;
            }
            const recordedDef = (h as Record<string, unknown>)['definition'] as Parameters<typeof simulate>[0] | undefined;
            const def = draft ?? recordedDef;
            if (!def) {
              notes.push(`Run ${eid} has no definition in its history.`);
              continue;
            }
            const rec = readHistory(h, allStepNames(def));
            results.push({ ...replay(def, rec, eid, { now: opts.now?.() ?? new Date() }), status: String(r['status'] ?? rec.status ?? ''), started: String(r['startTime'] ?? '') });
          }
          if (archived) notes.push(`${archived} run${archived === 1 ? ' is' : 's are'} older than ISC keeps history for (90 days) or could not be found.`);
          const rows = results.map((x) => [x.started ?? null, x.status ?? null, x.realPath.join(' > '), x.simPath.join(' > '), x.same ? 'same path' : x.noTrigger ? 'no trigger recorded' : 'different', x.divergence ? `step ${x.divergence.index + 1}: ISC went to ${x.divergence.real ?? 'end'}, simulation to ${x.divergence.simulated ?? 'end'}` : null] as Cell[]);
          const same = results.filter((x) => x.same).length;
          return {
            extra: withoutSecrets({ results, same, total: results.length, draft: Boolean(draft), notes }),
            table: tableResult(draft ? 'Draft replayed on real runs' : 'Workflow replay', ['Started', 'Status in ISC', 'Path in ISC', draft ? 'Path with the draft' : 'Simulated path', 'Result', 'Where they part'], rows, Date.now(), notes),
          };
        }),
      });
    }
    if (route === 'POST /api/lab/credentials/run') {
      const t = need();
      const host = apiBase ? new URL(apiBase).host : '';
      return send(res, 202, {
        job: background('mapping credentials', async (progress) => {
          const m = await credentialMap(t, host, progress);
          const rows = m.uses.map((u) => [u.target || null, u.clientId ?? u.user ?? null, u.where, u.object, u.step ?? null, u.authType ?? null, u.parameterStorage ? 'Parameter Storage' : u.hasSecret ? 'typed in' : 'none', u.flags.join('; ') || null] as Cell[]);
          return { extra: m, table: tableResult('Credential map', ['Target', 'Client ID or user', 'Where', 'Name', 'Step', 'Auth', 'Secret kept as', 'Notes'], rows, Date.now(), m.notes) };
        }),
      });
    }
    if (route === 'GET /api/warnings/settings') return send(res, 200, warnSettings());
    if (route === 'PUT /api/warnings/settings') {
      const b = await readJson(req);
      const problems: string[] = [];
      const out: WarnSettings = { ...warnSettings() };
      const pp = (b['people'] && typeof b['people'] === 'object' ? b['people'] : undefined) as Record<string, unknown> | undefined;
      let turnOn = false;
      if (pp) {
        const people: PeopleEndingSettings = {};
        const a = String(pp['endDateAttribute'] ?? '').trim();
        if (a) ATTRIBUTE_NAME.test(a) ? ((people.endDateAttribute = a), (turnOn = true)) : problems.push('The end-date attribute may only have letters, digits and _');
        const q = String(pp['query'] ?? '').trim();
        if (q) q.length <= 500 ? (people.query = q) : problems.push('The search query is too long (500 characters at most)');
        out.people = people;
      }
      if (b['licensed'] !== undefined) {
        const n = b['licensed'] === '' || b['licensed'] === null ? undefined : Number(b['licensed']);
        if (n === undefined) delete out.licensed;
        else Number.isInteger(n) && n >= 1 && n <= 1e8 ? (out.licensed = n) : problems.push('The licensed number must be a whole number of at least 1');
      }
      if (b['basis'] !== undefined) b['basis'] === 'active' || b['basis'] === 'all' ? (out.basis = b['basis']) : problems.push('Count basis must be all or active');
      if (problems.length) throw new DefinitionError('Some settings are not valid', problems);
      const cur = readSettings() as { checks?: Record<string, CheckSetting> };
      const checks = { ...(cur.checks ?? {}) };
      // Saving an end-date attribute turns on the "Active after end date" tile, unless it was turned off on purpose.
      if (turnOn && checks['past-end-date']?.enabled !== false) checks['past-end-date'] = { ...(checks['past-end-date'] ?? {}), enabled: true };
      saveSettings({ ...cur, checks, warnings: out });
      return send(res, 200, { saved: true });
    }
    const wm = /^POST \/api\/warnings\/(access-ending|stuck|reminders|admins|catalog|people|growth|account-expiry|revokes|request-trail|approver-chain)\/run$/.exec(route);
    if (wm) {
      const t = need();
      const b = await readJson(req);
      const days = (min: number, max: number, dflt: number) => Math.min(max, Math.max(min, Math.round(Number(b['days'])) || dflt));
      const key = tenant ?? t.label ?? 'tenant';
      const kind = wm[1]!;
      const now = opts.now?.() ?? new Date();
      const expiryInput = { ids: (Array.isArray(b['sourceIds']) ? (b['sourceIds'] as unknown[]) : []).map(String).filter((x) => /^[A-Za-z0-9-]{1,64}$/.test(x)).slice(0, 20), attribute: typeof b['attribute'] === 'string' && b['attribute'].trim() ? b['attribute'].trim() : 'accountExpires' };
      if (kind === 'account-expiry') {
        if (!expiryInput.ids.length) return send(res, 400, { error: 'Pick at least one source.' });
        if (!ATTRIBUTE_NAME.test(expiryInput.attribute)) return send(res, 400, { error: 'The attribute name may only use letters, digits and _.' });
      }
      const work = async (progress: (m: string) => void) => {
        switch (kind) {
          case 'access-ending': {
            const o = await accessEnding(t, { now, days: days(1, 365, 30), onProgress: progress });
            const rows = o.rows.map((x) => [x.person, x.personStatus ?? null, x.access, x.type, x.removeDate.slice(0, 10), x.daysLeft, x.manager ?? null, x.requester ?? null] as Cell[]);
            return { extra: o, table: tableResult('Access ending', ['Identity', 'Identity status', 'Access', 'Type', 'Ends', 'Days left', 'Manager', 'Requested by'], rows, Date.now(), o.notes) };
          }
          case 'stuck': {
            const o = await stuckOnLeavers(t, { now, onProgress: progress });
            const rows = o.rows.map((x) => [x.kind, x.item, x.waitingOn, x.status, x.detail] as Cell[]);
            return { extra: o, table: tableResult('Waiting on identities who left', ['What', 'Item', 'Waiting on', 'Status', 'When'], rows, Date.now(), o.notes) };
          }
          case 'reminders': {
            const o = await reviewerReminders(t, { now, days: days(0, 90, 7), onProgress: progress });
            const rows = o.rows.map((x) => [x.reviewer, x.reviewerEmail ?? null, x.reviewerStatus ?? null, x.campaign, x.certification, x.due ? x.due.slice(0, 10) : null, x.daysLeft, x.decisionsLeft] as Cell[]);
            return { extra: o, table: tableResult('Certifications due soon', ['Reviewer', 'Email', 'Reviewer status', 'Campaign', 'Certification', 'Due', 'Days left', 'Decisions left'], rows, Date.now(), o.notes) };
          }
          case 'admins': {
            const o = await iscAdmins(t, { onProgress: progress });
            const seen = newAdmins(home, key, o.rows.map((r) => r.id), now.toISOString());
            const rows = o.rows.map((x) => ({ ...x, isNew: seen.fresh.has(x.id) }));
            const table = rows.map((x) => [x.person, x.email ?? null, x.levels.map(levelLabel).join(', '), x.status, x.lifecycle ?? null, x.isNew ? 'yes' : null] as Cell[]);
            return { extra: { ...o, rows, since: seen.since }, table: tableResult('ISC user levels', ['Identity', 'Email', 'User levels', 'Status', 'Lifecycle state', 'New since last look'], table, Date.now(), o.notes) };
          }
          case 'catalog': {
            const o = await catalogQuality(t, { sourceIds: sourceIdsOf(b), onProgress: progress });
            const rows = [...o.rows.map((x) => [x.type, x.name, x.source ?? null, x.owner ?? null, x.issues.join(', ')] as Cell[]), ...(o.unused ?? []).map((x) => [x.type, x.name, x.source ?? null, x.owner ?? null, 'Nobody has it'] as Cell[])];
            return { extra: { ...o, rows: o.rows.slice(0, 5000), more: Math.max(0, o.rows.length - 5000) }, table: tableResult('Access catalog gaps', ['Type', 'Name', 'Source', 'Owner', 'Missing'], rows, Date.now(), o.notes) };
          }
          case 'people': {
            const o = await peopleEnding(t, { ...(warnSettings().people ?? {}), now, days: days(1, 365, 30), onProgress: progress });
            const rows = [...o.pastEnd.map((x) => ['Past end date', x.person, x.endDate.slice(0, 10), x.daysLeft, x.manager ?? null, x.lifecycle ?? null] as Cell[]), ...o.endingSoon.map((x) => ['Ending soon', x.person, x.endDate.slice(0, 10), x.daysLeft, x.manager ?? null, x.lifecycle ?? null] as Cell[])];
            return { extra: o, table: tableResult('Identities at or past their end date', ['Group', 'Identity', 'End date', 'Days left', 'Manager', 'Lifecycle state'], rows, Date.now(), o.notes) };
          }
          case 'account-expiry': {
            const { ids, attribute } = expiryInput;
            const o = await accountExpiry(t, { now, days: days(1, 365, 30), sourceIds: ids, attribute, onProgress: progress });
            const rows = o.rows.map((x) => [x.account, x.person ?? null, x.source, x.expires, x.daysLeft, x.disabled ? 'disabled' : 'enabled', x.raw] as Cell[]);
            return { extra: { ...o, rows: o.rows.slice(0, 5000), more: Math.max(0, o.rows.length - 5000) }, table: tableResult(`Accounts expiring (${attribute})`, ['Account', 'Identity', 'Source', 'Expires', 'Days left', 'Account', 'Value in ISC'], rows, Date.now(), o.notes) };
          }
          case 'revokes': {
            const o = await revokesNotDone(t, { now, days: days(7, 365, 90), onProgress: progress });
            const rows = o.rows.map((x) => [x.person, x.access, x.accessType, x.campaign, x.certification, x.reviewer ?? null, x.signedOff ? x.signedOff.slice(0, 10) : null, x.daysSinceSignOff, x.status, x.alsoFromRole ? 'yes' : null] as Cell[]);
            return { extra: { ...o, rows: o.rows.slice(0, 5000), more: Math.max(0, o.rows.length - 5000) }, table: tableResult('Revoked in a certification but still held', ['Identity', 'Access', 'Type', 'Campaign', 'Certification', 'Reviewer', 'Signed off', 'Days since sign-off', 'Status', 'Identity also has roles or access profiles'], rows, Date.now(), o.notes) };
          }
          case 'request-trail': {
            const text = (k: string) => (typeof b[k] === 'string' ? (b[k] as string).slice(0, 200) : undefined);
            const o = await requestTrail(t, { now, days: days(1, 365, 30), item: text('item'), person: text('person'), onProgress: progress });
            return { extra: { ...o, requests: o.requests.slice(0, 3000), more: Math.max(0, o.requests.length - 3000) }, table: tableResult('Access request audit trail', TRAIL_HEADERS, trailRows(o) as Cell[][], Date.now(), o.notes) };
          }
          case 'approver-chain': {
            const o = await approverChain(t, { sourceIds: sourceIdsOf(b), onProgress: progress });
            const rows = o.rows.map((x) => [x.type, x.name, x.source ?? null, x.owner ?? null, x.requestable ? 'yes' : 'no', x.request.join(' → ') || null, x.revoke.join(' → ') || null, x.commentsRequired ? 'yes' : 'no', x.flags.join('; ') || null] as Cell[]);
            return { extra: o, table: tableResult('Approver chain', ['Type', 'Name', 'Source', 'Owner', 'Requestable', 'Request approvals', 'Revoke approvals', 'Comment required', 'Problems'], rows, Date.now(), o.notes) };
          }
          default: {
            const st = warnSettings();
            const o = await identityGrowth(t, { now, history: readCounts(home, key), licensed: st.licensed, basis: st.basis, onProgress: progress });
            const history = o.total !== null && o.active !== null ? recordCount(home, key, { date: now.toISOString().slice(0, 10), total: o.total, active: o.active }) : readCounts(home, key);
            const rows = o.monthly.map((m) => [m.month, m.added] as Cell[]);
            return { extra: { ...o, history }, table: tableResult('New identities per month', ['Month', 'New identities'], rows, Date.now(), o.notes) };
          }
        }
      };
      return send(res, 202, { job: background('reading ' + kind.replace('-', ' '), work) });
    }

    // ---------- logs: ccg.log from a file on this computer or an uploaded copy ----------
    const ccgFilter = (get: (k: string) => unknown): CcgFilter => {
      const s = (k: string, max = 200) => (typeof get(k) === 'string' && String(get(k)).trim() ? String(get(k)).trim().slice(0, max) : undefined);
      const level = s('level')?.toUpperCase();
      const date = (k: string) => (s(k) && Number.isFinite(Date.parse(s(k)!)) ? new Date(Date.parse(s(k)!)).toISOString() : undefined);
      return { source: s('source'), text: s('text'), operation: s('operation'), level: level === 'ERROR' || level === 'WARN' || level === 'INFO' || level === 'DEBUG' ? level : undefined, from: date('from'), to: date('to') };
    };
    const ccgJob = (o: CcgResult, files: string[]) => {
      const rows = o.groups.map((g) => [g.level, g.source, g.operation, g.count, g.first ? g.first.slice(0, 19).replace('T', ' ') : null, g.last ? g.last.slice(0, 19).replace('T', ' ') : null, g.example, g.exception ?? null, g.logger] as Cell[]);
      return { extra: { ...o, groups: o.groups.slice(0, 1000), moreGroups: Math.max(0, o.groups.length - 1000), files }, table: tableResult('Errors and warnings in the connector log', ['Level', 'Source', 'Operation', 'Times', 'First', 'Last', 'Message', 'Error detail', 'Logger'], rows, Date.now(), o.notes) };
    };
    if (route === 'POST /api/logs/ccg/run') {
      const b = await readJson(req);
      const path = typeof b['path'] === 'string' ? (b['path'] as string).trim().replace(/^"|"$/g, '') : '';
      if (!path || path.length > 1000) return send(res, 400, { error: 'Give the path of ccg.log, or of the folder that holds it, on this computer.' });
      let files: { file: string; size: number }[];
      try {
        files = logFilesAt(path);
      } catch (e) {
        throw new HttpProblem(400, (e as Error).message);
      }
      const filter = ccgFilter((k) => b[k]);
      return send(res, 202, {
        job: background('reading a connector log', async (progress) => {
          const r = ccgReader(filter);
          for await (const line of linesOfFiles(files, progress)) r.add(line);
          return ccgJob(r.done(), files.map((f) => f.file));
        }),
      });
    }
    if (route === 'POST /api/logs/ccg/upload') {
      // The file itself is the request body; it is read as it arrives and never written to disk.
      const filter = ccgFilter((k) => url.searchParams.get(k) ?? undefined);
      const name = (url.searchParams.get('name') ?? 'uploaded file').slice(0, 200);
      const r = ccgReader(filter);
      for await (const line of linesOfStream(req, /\.gz$/i.test(name))) r.add(line);
      const out = r.done();
      return send(res, 202, { job: background('reading an uploaded connector log', async () => ccgJob(out, [name])) });
    }

    // ---------- 0.23.0: drift, incidents and cleanup ----------
    const ow = /^POST \/api\/watch\/(mass-change|loops|outside|leaver-times|rules|sync-drift|group-approvals|owners|manager-left|attr-history|lifecycle-settings|gov-groups|group-usage|trigger-deliveries|ap-contents|entitlement-reach|manual-tasks|correlation-diagnosis|signins|self-approvals|admin-activity|access-spikes|outside-model|composition|agg-safety|service-accounts|multi-accounts|password-failures|reassigned|priv-gained|outside-accounts|sensitive|risk|jml-preview|stuck-requests|source-log)\/run$/.exec(route);
    if (ow) {
      const t = need();
      const b = await readJson(req);
      const num = (k: string, min: number, max: number, dflt: number) => {
        const v = Number(b[k]);
        return Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : dflt;
      };
      const ids = (Array.isArray(b['sourceIds']) ? (b['sourceIds'] as unknown[]) : []).map(String).filter((x) => /^[A-Za-z0-9-]{1,64}$/.test(x)).slice(0, 20);
      const kind = ow[1]!;
      if ((kind === 'outside' || kind === 'sync-drift') && !ids.length) return send(res, 400, { error: 'Pick a source.' });
      const attrs = (Array.isArray(b['attributes']) ? (b['attributes'] as unknown[]) : []).map(String).map((x) => x.trim()).filter(Boolean);
      if (kind === 'attr-history' && (!attrs.length || attrs.some((a) => !ATTRIBUTE_NAME.test(a)))) return send(res, 400, { error: 'Name one to ten attributes (letters, digits and _).' });
      const query = typeof b['query'] === 'string' ? (b['query'] as string).slice(0, 500) : undefined;
      const now = opts.now?.() ?? new Date();
      const key = tenant ?? t.label ?? 'tenant';
      const work = async (progress: (m: string) => void) => {
        switch (kind) {
          case 'priv-gained': {
            const before = loadPrivileged(home, key);
            const o = await privilegedGained(t, { now, previous: before ? { taken: before.taken, keys: before.keys } : undefined, onProgress: progress });
            // "Look without remembering" compares again with the same earlier look.
            const findings = b['remember'] === false ? [...o.fresh, ...(before?.findings ?? []).filter((f) => !o.fresh.some((x) => x.key === f.key))] : savePrivileged(home, key, o.taken, o.keys, o.fresh, before?.findings);
            const rows = findings.map((x) => [x.found.slice(0, 10), x.person, x.personState, x.entitlement, x.source, x.via, x.how, x.when ? x.when.slice(0, 16).replace('T', ' ') : null, x.requestedBy ?? null, x.newPerson ? 'new identity' : null] as Cell[]);
            return { extra: { ...o, keys: undefined, fresh: undefined, findings: findings.slice(0, 5000), more: Math.max(0, findings.length - 5000), freshKeys: o.fresh.slice(0, 5000).map((f) => f.key), remembered: b['remember'] !== false }, table: tableResult('Privileged access gained', ['Found on', 'Identity', 'State', 'Privileged entitlement', 'Source', 'Held', 'How it got there', 'Provisioned at', 'Requested by', 'Note'], rows, Date.now(), o.notes) };
          }
          case 'outside-accounts': {
            const o = await accountsOutsideIsc(t, { now, days: num('days', 1, 90, 7), onProgress: progress });
            const rows = o.rows.map((x) => [x.created.slice(0, 16).replace('T', ' '), x.account, x.source, x.owner || null, x.ownerState || null, x.hasEntitlements ? 'yes' : 'no', x.disabled ? 'disabled' : 'enabled', x.signals.join('; ') || null, x.nativeIdentity] as Cell[]);
            return { extra: { ...o, rows: o.rows.slice(0, 5000), more: o.more + Math.max(0, o.rows.length - 5000) }, table: tableResult('Accounts created outside ISC', ['Appeared', 'Account', 'Source', 'Owner', 'Owner state', 'Has access', 'Account state', 'Signals', 'Native identity'], rows, Date.now(), o.notes) };
          }
          case 'sensitive': {
            const days = num('days', 1, 365, 7);
            const history = new ChangeHistory(join(home, 'changes'));
            const key = tenant ?? 'tenant'; // the same name Change history uses
            const today = now.toISOString().slice(0, 10);
            const wanted = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
            const earlier = history.list(key).filter((d) => d < today);
            // The newest snapshot that is at least `days` old; failing that, the oldest there is.
            const baseDay = earlier.find((d) => d <= wanted) ?? earlier[earlier.length - 1];
            const snap = await takeSnapshot(t, key, now, progress);
            history.save(snap);
            const notes: string[] = [];
            if (!baseDay) {
              notes.push('This is the first configuration snapshot of this tenant on this computer, so there is nothing to compare with yet. Run it again tomorrow or later, or schedule a daily snapshot under Tenant > Change history.');
              return { extra: { baseline: true, rows: [], totals: { high: 0, medium: 0, credentials: 0, areas: 0 }, notes }, table: tableResult('Sensitive changes', ['Severity', 'Area', 'Object', 'Change', 'Why it matters', 'Who (from audit events)', 'When'], [], Date.now(), notes) };
            }
            const base = history.load(key, baseDay)!;
            progress('Reading API credentials...');
            const clientId = signedInAs === undefined ? creds?.clientId : undefined;
            const cr = await credentialsOverview(t, { clientId, onProgress: progress }).catch(() => undefined);
            if (!cr) notes.push('API credentials could not be read with this sign-in, so new tokens and API clients are not included.');
            const since = Math.max(1, Math.min(90, Math.ceil((now.getTime() - Date.parse(base.taken)) / 86_400_000)));
            const ev = await adminActivity(t, { now, days: since, onProgress: progress }).catch(() => undefined);
            if (!ev) notes.push('Audit events could not be searched with this sign-in, so who made each change is not shown.');
            const o = sensitiveChanges(diffSnapshots(base, snap), { from: base.taken, to: snap.taken, credentials: cr?.credentials, events: ev?.events });
            for (const x of o.skipped) notes.push(`Not compared: ${x}`);
            notes.push(`Configuration now compared with the snapshot of ${baseDay}. “Who” is the last identity ISC's audit log names for an object of the same name in that period; it is empty when the log names nobody.`);
            notes.push('Every other kind of change (roles, access profiles, forms, email templates) is under Tenant > Change history. New ISC admins are under Warnings > ISC admins.');
            const rows = o.rows.map((x) => [x.severity, x.area, x.object, x.change, x.why, x.who || null, x.when ? x.when.slice(0, 16).replace('T', ' ') : null] as Cell[]);
            return { extra: { baseline: false, from: baseDay, rows: o.rows.slice(0, 3000), more: Math.max(0, o.rows.length - 3000), totals: o.totals, notes }, table: tableResult('Sensitive changes', ['Severity', 'Area', 'Object', 'Change', 'Why it matters', 'Who (from audit events)', 'When'], rows, Date.now(), notes) };
          }
          case 'risk': {
            const days = num('days', 1, 30, 7);
            const sig: PersonSignal[] = [];
            const notes: string[] = [];
            const part = async (label: string, work: () => Promise<void>) => {
              try {
                await work();
              } catch (e) {
                notes.push(`${label} could not be read: ${(e as { status?: number }).status === 403 ? 'no permission with this sign-in' : (e as Error).message}`);
              }
            };
            await part('Sign-in signals', async () => {
              for (const r of (await signInSignals(t, { now, days, onProgress: progress })).rows) for (const s of r.signals) sig.push({ person: r.person, signal: s, from: 'Sign-in', weight: /left|after/i.test(s) ? 5 : 2 });
            });
            await part('Self-approvals', async () => {
              for (const r of (await selfApprovals(t, { now, days: Math.max(days, 30), onProgress: progress })).rows) sig.push({ person: r.approver, signal: `${r.kind}: ${r.access}`, from: 'Self-approval', weight: 3 });
            });
            await part('Admin activity', async () => {
              for (const a of (await adminActivity(t, { now, days, onProgress: progress })).actors) for (const s of a.signals) if (/left/i.test(s)) sig.push({ person: a.actor, signal: `${s}; ${a.changes} changes`, from: 'Admin activity', weight: 5 });
            });
            await part('Access spikes', async () => {
              for (const r of (await accessSpikes(t, { now, days, onProgress: progress })).rows) sig.push({ person: r.person, signal: `${r.added} access items on ${r.day}`, from: 'Access spike', weight: 2 });
            });
            await part('Accounts created outside ISC', async () => {
              for (const r of (await accountsOutsideIsc(t, { now, days, onProgress: progress })).rows) if (r.owner && !r.signals.includes('Source newly connected')) sig.push({ person: r.owner, signal: `${r.account} on ${r.source}${r.hasEntitlements ? ', already has access' : ''}`, from: 'Account created outside ISC', weight: r.hasEntitlements ? 3 : 2 });
            });
            const seen = loadPrivileged(home, key);
            const cutoff = new Date(now.getTime() - Math.max(days, 30) * 86_400_000).toISOString();
            for (const f of seen?.findings ?? []) if (f.how === 'No ISC record' && f.found >= cutoff && !f.newPerson) sig.push({ person: f.person, signal: `${f.entitlement} on ${f.source}`, from: 'Privileged access outside ISC', weight: 5 });
            if (!seen) notes.push('Privileged access gained has not been run on this computer yet, so it is not part of the score.');
            const all = riskByPerson(sig);
            notes.push(`Signals of the last ${days} days (self-approvals and privileged access: at least 30) from the threat screens, added up per identity by display name. An identity on several screens comes first. The score orders the list; it is not a measure of guilt, and two identities with the same name are counted as one.`);
            const rows = all.map((x) => [x.person, x.score, x.screens, x.signals.join(' | ')] as Cell[]);
            return { extra: { days, rows: all.slice(0, 3000), more: Math.max(0, all.length - 3000), totals: { people: all.length, several: all.filter((x) => x.screens > 1).length, signals: sig.length }, notes }, table: tableResult('Risk by identity', ['Identity', 'Score', 'Screens', 'Signals'], rows, Date.now(), notes) };
          }
          case 'jml-preview': {
            const a = (k: string) => (typeof b[k] === 'string' && ATTRIBUTE_NAME.test(String(b[k])) ? String(b[k]) : undefined);
            const o = await jmlPreview(t, { now, days: num('days', 1, 90, 14), startDateAttribute: a('startDateAttribute'), endDateAttribute: a('endDateAttribute'), query, onProgress: progress });
            const rows = o.rows.map((x) => [x.date, x.inDays === 0 ? 'today' : `in ${x.inDays} day${x.inDays === 1 ? '' : 's'}`, x.kind, x.person, x.email ?? null, x.manager ?? null, x.profile, x.lifecycle || null, x.stateNow || null, x.accounts, x.access, x.findings.join('; ') || null] as Cell[]);
            return { extra: { ...o, rows: o.rows.slice(0, 5000), more: Math.max(0, o.rows.length - 5000) }, table: tableResult('Joiners and leavers coming up', ['Date', 'When', 'Starts or ends', 'Identity', 'Email', 'Manager', 'Identity profile', 'Lifecycle state now', 'What that state does', 'Accounts', 'Access items', 'To check'], rows, Date.now(), o.notes) };
          }
          case 'stuck-requests': {
            const o = await stuckRequests(t, { now, hours: num('hours', 1, 24 * 90, 24), onProgress: progress });
            const rows = o.rows.map((x) => [x.submitted.slice(0, 16).replace('T', ' '), x.hours, x.access, x.type, x.requestedFor, x.requestedBy, x.phase, x.phaseHours, x.waitingOn || null, x.reason, x.errors || null] as Cell[]);
            return { extra: { ...o, rows: o.rows.slice(0, 5000), more: Math.max(0, o.rows.length - 5000) }, table: tableResult('Stuck access requests', ['Submitted', 'Hours running', 'Access', 'Type', 'Requested for', 'Requested by', 'Phase', 'Hours in phase', 'Waiting on', 'Why', 'Errors'], rows, Date.now(), o.notes) };
          }
          case 'source-log': {
            const source = typeof b['source'] === 'string' ? (b['source'] as string).trim().slice(0, 200) : '';
            const o = await sourceLog(t, { now, days: num('days', 1, 30, 2), source: source || undefined, failedOnly: b['failedOnly'] === true, onProgress: progress });
            const rows = o.rows.map((x) => [x.when.slice(0, 19).replace('T', ' '), x.source, x.kind, x.status, x.what, x.detail || null, x.who || null] as Cell[]);
            return { extra: { ...o, rows: o.rows.slice(0, 3000), more: o.more + Math.max(0, o.rows.length - 3000) }, table: tableResult('What ISC recorded about sources', ['When', 'Source', 'Kind', 'Status', 'What', 'Detail', 'Who'], rows, Date.now(), o.notes) };
          }
          case 'signins': {
            const o = await signInSignals(t, { now, days: num('days', 1, 90, 7), minFailed: num('minFailed', 3, 1000, 10), onProgress: progress });
            const rows = o.rows.map((x) => [x.person, x.username, x.state, x.failed, x.passed, x.worstDay, x.worstDayFailed, x.addresses, x.lastFailed ? x.lastFailed.slice(0, 16).replace('T', ' ') : null, x.signals.join('; ')] as Cell[]);
            return { extra: { ...o, rows: o.rows.slice(0, 5000), more: Math.max(0, o.rows.length - 5000) }, table: tableResult('Sign-in signals', ['Identity', 'Username', 'State', 'Failed sign-ins', 'Successful sign-ins', 'Worst day', 'Failed that day', 'Network addresses', 'Last failure', 'Signals'], rows, Date.now(), o.notes) };
          }
          case 'self-approvals': {
            const o = await selfApprovals(t, { now, days: num('days', 1, 730, 90), onProgress: progress });
            const rows = o.rows.map((x) => [x.when.slice(0, 16).replace('T', ' '), x.access, x.requestedFor, x.requestedBy, x.approver, x.kind, x.state] as Cell[]);
            return { extra: { ...o, rows: o.rows.slice(0, 5000), more: Math.max(0, o.rows.length - 5000) }, table: tableResult('Self-approvals', ['Approved at', 'Access', 'Requested for', 'Requested by', 'Approved by', 'Finding', 'Request state'], rows, Date.now(), o.notes) };
          }
          case 'admin-activity': {
            const o = await adminActivity(t, { now, days: num('days', 1, 90, 7), onProgress: progress });
            const rows = o.events.map((x) => [x.when.slice(0, 16).replace('T', ' '), x.actor, x.event, x.target, x.type] as Cell[]);
            return { extra: { ...o, events: o.events.slice(0, 3000), more: o.more + Math.max(0, o.events.length - 3000) }, table: tableResult('Administration changes by identities', ['When', 'Who', 'Event', 'On', 'Kind'], rows, Date.now(), o.notes) };
          }
          case 'access-spikes': {
            const o = await accessSpikes(t, { now, days: num('days', 1, 30, 7), min: num('min', 3, 1000, 15), onProgress: progress });
            const rows = o.rows.map((x) => [x.person, x.personState || null, x.day, x.added, x.sources, x.requestedBy, x.examples] as Cell[]);
            return { extra: o, table: tableResult('Access spikes per identity', ['Identity', 'State', 'Day', 'Access items added', 'Sources', 'Requested by', 'Examples'], rows, Date.now(), o.notes) };
          }
          case 'lifecycle-settings': {
            const o = await lifecycleSettings(t, { onProgress: progress });
            const rows = o.rows.map((x) => [x.profile, x.state, x.kind === 'leaver' ? 'leaver state' : 'active state', x.enabled ? 'on' : 'off', x.people, x.accounts, x.removesAccess ? 'yes' : 'no', x.grants, x.findings.join('; ') || null] as Cell[]);
            return { extra: o, table: tableResult('What each lifecycle state does', ['Identity profile', 'Lifecycle state', 'Kind', 'State is', 'Identities', 'Accounts', 'Removes all access', 'Access profiles granted', 'Findings'], rows, Date.now(), o.notes) };
          }
          case 'gov-groups': {
            const o = await governanceGroups(t, { nameContains: typeof b['group'] === 'string' ? b['group'].slice(0, 200) : undefined, onProgress: progress });
            const rows = o.rows.map((x) => [x.group, x.owner || null, x.ownerState, x.members, x.activeMembers, x.left.join(', ') || null, x.usedIn, x.findings.join('; ') || null] as Cell[]);
            return { extra: o, table: tableResult('Governance groups', ['Group', 'Owner', 'Owner state', 'Members', 'Active members', 'Members who left', 'Used in', 'Findings'], rows, Date.now(), o.notes) };
          }
          case 'correlation-diagnosis': {
            if (!ids[0]) throw Object.assign(new Error('Pick a source.'), { status: 400 });
            const o = await correlationDiagnosis(t, { sourceId: ids[0], onProgress: progress });
            return { extra: { ...o, rows: o.rows.slice(0, 5000), more: Math.max(0, o.rows.length - 5000), reasons: REASON_TEXT }, table: tableResult(`Uncorrelated account diagnosis: ${o.source}`, DIAGNOSIS_COLUMNS, diagnosisCells(o) as Cell[][], Date.now(), o.notes) };
          }
          case 'ap-contents': {
            const o = await accessProfileContents(t, { sourceIds: ids, countHolders: b['countHolders'] !== false, onProgress: progress });
            return { extra: { ...o, rows: o.rows.slice(0, 5000), overlaps: o.overlaps.slice(0, 5000), more: Math.max(0, o.rows.length - 5000) }, table: tableResult('What is in every access profile', PROFILE_COLUMNS, profileCells(o) as Cell[][], Date.now(), o.notes) };
          }
          case 'entitlement-reach': {
            const entitlementId = typeof b['entitlementId'] === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(b['entitlementId']) ? b['entitlementId'] : '';
            if (!entitlementId) throw Object.assign(new Error('Pick a source, then an entitlement.'), { status: 400 });
            const o = await entitlementReach(t, { entitlementId, onProgress: progress });
            return { extra: { ...o, rows: o.rows.slice(0, 5000), more: Math.max(0, o.rows.length - 5000) }, table: tableResult(`Who has ${o.entitlement} (${o.source})`, REACH_COLUMNS, reachCells(o) as Cell[][], Date.now(), o.notes) };
          }
          case 'manual-tasks': {
            const people = (Array.isArray(b['identityIds']) ? (b['identityIds'] as unknown[]) : []).map(String).filter((x) => /^[A-Za-z0-9-]{1,64}$/.test(x)).slice(0, 200);
            const o = await manualTasks(t, { now, olderDays: num('days', 0, 365, 3), sourceOwners: b['sourceOwners'] !== false, groupMembers: b['groupMembers'] !== false, identityIds: people, onProgress: progress });
            return { extra: { ...o, rows: o.rows.slice(0, 5000), more: Math.max(0, o.rows.length - 5000) }, table: tableResult('Open manual tasks', TASK_COLUMNS, taskCells(o) as Cell[][], Date.now(), o.notes) };
          }
          case 'group-usage': {
            const o = await groupUsage(t, { nameContains: typeof b['group'] === 'string' ? b['group'].slice(0, 200) : undefined, onProgress: progress });
            return { extra: o, table: tableResult('Where governance groups are used', GROUP_USAGE_COLUMNS, groupUsageCells(o) as Cell[][], Date.now(), o.notes) };
          }
          case 'trigger-deliveries': {
            const hist = new History(join(home, 'history.json'));
            const kept = hist.deliveries(key);
            const o = await triggerDeliveries(t, { now, history: kept.days, firstKept: kept.first, onProgress: progress });
            if (Object.keys(o.days).length) hist.recordDeliveries(key, o.days, now);
            const after = hist.deliveries(key);
            const since = after.first ? Math.max(0, Math.round((Date.parse(now.toISOString().slice(0, 10)) - Date.parse(after.first)) / 86_400_000)) + 1 : 0;
            return { extra: { ...o, failures: o.failures.slice(0, 2000), kept: after.days, keptDays: since }, table: tableResult('Event trigger deliveries', DELIVERY_COLUMNS, deliveryCells(o) as Cell[][], Date.now(), o.notes) };
          }
          case 'outside-model': {
            const o = await accessOutsideModel(t, { query, sourceIds: ids, onProgress: progress });
            const rows = o.people.map((x) => [x.person, x.entitlement, x.source, x.privileged ? 'yes' : null] as Cell[]);
            return { extra: { ...o, people: o.people.slice(0, 5000), entitlements: o.entitlements.slice(0, 5000), morePeople: Math.max(0, o.people.length - 5000) + o.more }, table: tableResult('Access held directly (outside roles and access profiles)', ['Identity', 'Entitlement', 'Source', 'Privileged'], rows, Date.now(), o.notes) };
          }
          case 'composition': {
            const o = await roleComposition(t, { roleIds: (Array.isArray(b['roleIds']) ? (b['roleIds'] as unknown[]) : []).map(String).filter((x) => /^[A-Za-z0-9-]{1,64}$/.test(x)).slice(0, 500), onProgress: progress });
            const rows = o.rows.map((x) => [x.role, x.roleOwner ?? null, x.roleState, x.assignment, x.accessProfile ?? null, x.entitlement ?? null, x.source ?? null, x.note ?? null] as Cell[]);
            return { extra: { ...o, rows: o.rows.slice(0, 5000), more: Math.max(0, o.rows.length - 5000) }, table: tableResult('What is in every role', ['Role', 'Role owner', 'Role state', 'Assigned', 'Access profile', 'Entitlement', 'Source', 'Note'], rows, Date.now(), o.notes) };
          }
          case 'agg-safety': {
            const o = await aggregationSafety(t, { now, days: num('days', 1, 90, 14), onProgress: progress });
            const rows = o.rows.map((x) => [x.source, x.type, x.authoritative ? 'yes' : null, x.deleteThreshold, x.runs, x.failed, x.lastOk ? x.lastOk.slice(0, 16).replace('T', ' ') : null, x.findings.join('; ') || null] as Cell[]);
            return { extra: o, table: tableResult('Aggregation safety', ['Source', 'Type', 'Authoritative', 'Delete threshold (%)', 'Aggregations', 'Failed', 'Last good aggregation', 'Findings'], rows, Date.now(), o.notes) };
          }
          case 'service-accounts': {
            const o = await serviceAccounts(t, { now, unusedDays: num('unusedDays', 7, 730, 90), onProgress: progress });
            const rows = o.rows.map((x) => [x.account, x.source, x.subtype ?? null, x.owner ?? null, x.ownerState ?? null, x.enabled ? 'enabled' : 'disabled', x.hasAccess === null ? null : x.hasAccess ? 'yes' : 'no', x.lastUsed ? x.lastUsed.slice(0, 10) : null, x.findings.join('; ') || null] as Cell[]);
            return { extra: { ...o, rows: o.rows.slice(0, 5000), more: Math.max(0, o.rows.length - 5000) }, table: tableResult('Service and machine accounts: ownership', ['Account', 'Source', 'Kind', 'Owner', 'Owner state', 'Account', 'Has access', 'Last used', 'Findings'], rows, Date.now(), o.notes) };
          }
          case 'multi-accounts': {
            const o = await multipleAccounts(t, { activeOnly: b['activeOnly'] !== false, sourceIds: ids, onProgress: progress });
            const rows = o.rows.map((x) => [x.person, x.personState, x.source, x.authoritative ? 'yes' : null, x.accounts, x.enabled, x.names] as Cell[]);
            return { extra: { ...o, rows: o.rows.slice(0, 5000), more: Math.max(0, o.rows.length - 5000) }, table: tableResult('Identities with several accounts on one source', ['Identity', 'Lifecycle state', 'Source', 'Authoritative source', 'Accounts', 'Enabled', 'Account names'], rows, Date.now(), o.notes) };
          }
          case 'password-failures': {
            const o = await passwordFailures(t, { now, days: num('days', 1, 90, 14), sourceNames: await sourceNamesById(t, ids), onProgress: progress });
            const rows = o.rows.map((x) => [x.when.slice(0, 16).replace('T', ' '), x.person, x.source, x.event, x.by || null, x.error || null] as Cell[]);
            return { extra: { ...o, rows: o.rows.slice(0, 5000), more: Math.max(0, o.rows.length - 5000) }, table: tableResult('Password changes and syncs that failed', ['When', 'Identity', 'Source', 'Event', 'Started by', 'Error'], rows, Date.now(), o.notes) };
          }
          case 'reassigned': {
            const o = await reassignedReviews(t, { now, days: num('days', 7, 730, 180), onProgress: progress });
            const rows = o.rows.map((x) => [x.campaign, x.certification, x.from, x.to, x.toState || null, x.comment || null, x.decisions, x.signed || null] as Cell[]);
            return { extra: o, table: tableResult('Reassigned reviews', ['Campaign', 'Certification', 'Reassigned from', 'Now with', 'Their state', 'Reason given', 'Decisions made', 'Signed off'], rows, Date.now(), o.notes) };
          }
          case 'mass-change': {
            const o = await massChange(t, { now, days: num('days', 7, 90, 30), factor: num('factor', 2, 20, 3), min: num('min', 5, 100_000, 50), onProgress: progress });
            const rows = o.series.flatMap((x) => x.daily.map((d) => [x.label, d.day, d.count] as Cell[]));
            return { extra: o, table: tableResult('Provisioning per day', ['Kind', 'Day', 'Changes'], rows, Date.now(), o.notes) };
          }
          case 'loops': {
            const o = await provisioningLoops(t, { now, days: num('days', 1, 30, 7), min: num('min', 3, 1000, 5), sourceNames: await sourceNamesById(t, ids), onProgress: progress });
            const rows = o.rows.map((x) => [x.person, x.source, x.op, x.change, x.times, x.first.slice(0, 16).replace('T', ' '), x.last.slice(0, 16).replace('T', ' '), x.lastStatus ?? null] as Cell[]);
            return { extra: { ...o, rows: o.rows.slice(0, 5000), more: Math.max(0, o.rows.length - 5000) }, table: tableResult('Provisioning loops', ['Identity', 'Source', 'Operation', 'Change', 'Times', 'First', 'Last', 'Last result'], rows, Date.now(), o.notes) };
          }
          case 'outside': {
            const o = await changesOutsideIsc(t, { now, days: num('days', 0, 3650, 0), sourceIds: ids, onProgress: progress });
            const rows = o.rows.map((x) => [x.person, x.personState, x.account, x.source, x.finding, x.lastIsc] as Cell[]);
            return { extra: { ...o, rows: o.rows.slice(0, 5000), more: Math.max(0, o.rows.length - 5000) }, table: tableResult('Changes made outside ISC', ['Identity', 'Identity state', 'Account', 'Source', 'Finding', 'Last disable or enable ISC sent'], rows, Date.now(), o.notes) };
          }
          case 'leaver-times': {
            const o = await leaverRemovalTimes(t, { now, days: num('days', 1, 90, 30), limitHours: num('limitHours', 1, 720, 24), sourceNames: await sourceNamesById(t, ids), onProgress: progress });
            const rows = o.rows.map((x) => [x.person, x.lifecycle ?? null, x.started ? x.started.slice(0, 16).replace('T', ' ') : null, x.startedBy, x.accounts, x.slowestHours, x.stillEnabled.join(', ') || null, x.late ? 'late' : 'on time'] as Cell[]);
            return { extra: o, table: tableResult('Leaver removal times', ['Identity', 'Lifecycle state', 'Started', 'Started by', 'Accounts', 'Slowest removal (hours)', 'Still enabled on', 'Result'], rows, Date.now(), o.notes) };
          }
          case 'rules': {
            const o = await ruleUsage(t, { cloudRules: b['cloudRules'] === true, onProgress: progress });
            const rows = o.rows.map((x) => [x.rule, x.kind, x.usedBy.join('; ') || null, x.finding ?? null] as Cell[]);
            return { extra: o, table: tableResult('Where rules are used', ['Rule', 'Kind', 'Used by', 'Finding'], rows, Date.now(), o.notes) };
          }
          case 'sync-drift': {
            const o = await attributeSyncDrift(t, { sourceId: ids[0]!, now, days: num('days', 1, 90, 14), onProgress: progress });
            const rows = o.rows.map((x) => [x.person, x.account, x.identityAttribute, x.accountAttribute, x.inIsc, x.onAccount] as Cell[]);
            return { extra: { ...o, rows: o.rows.slice(0, 5000), more: Math.max(0, o.rows.length - 5000) }, table: tableResult(`Attribute sync drift: ${o.source}`, ['Identity', 'Account', 'Identity attribute', 'Account attribute', 'Value in ISC', 'Value on the account'], rows, Date.now(), o.notes) };
          }
          case 'group-approvals': {
            const o = await groupApprovals(t, { now, onProgress: progress });
            const rows = o.rows.map((x) => [x.group, x.request, x.requestedFor, x.waitingDays, x.members, x.activeMembers, x.leftMembers.join(', ') || null] as Cell[]);
            return { extra: o, table: tableResult('Approvals waiting on governance groups', ['Group', 'Access', 'Requested for', 'Waiting (days)', 'Members', 'Active members', 'Members who left'], rows, Date.now(), o.notes) };
          }
          case 'owners': {
            const o = await entitlementOwners(t, { sourceIds: ids, onProgress: progress });
            const rows = o.rows.map((x) => [x.owner, x.entitlement, x.source, x.privileged ? 'yes' : null, x.holders] as Cell[]);
            return { extra: { ...o, rows: o.rows.slice(0, 5000), more: Math.max(0, o.rows.length - 5000) }, table: tableResult('Entitlements by owner', ['Owner', 'Entitlement', 'Source', 'Privileged', 'Holders'], rows, Date.now(), o.notes) };
          }
          case 'manager-left': {
            const o = await managerLeft(t, { query, onProgress: progress });
            const rows = o.rows.map((x) => [x.person, x.lifecycle ?? null, x.profile ?? null, x.manager, x.managerState] as Cell[]);
            return { extra: { ...o, rows: o.rows.slice(0, 5000), more: Math.max(0, o.rows.length - 5000) }, table: tableResult('Identities whose manager left', ['Identity', 'Lifecycle state', 'Identity profile', 'Manager', 'Manager state'], rows, Date.now(), o.notes) };
          }
          default: {
            const o = await attributeChanges(t, home, key, { attributes: attrs, now, onProgress: progress });
            const rows = o.changes.map((x) => [x.at.slice(0, 16).replace('T', ' '), x.person, x.attribute, x.from, x.to] as Cell[]);
            return { extra: { ...o, changes: o.changes.slice(0, 5000), more: Math.max(0, o.changes.length - 5000) }, table: tableResult('Attribute changes', ['Seen at', 'Identity', 'Attribute', 'From', 'To'], rows, Date.now(), o.notes) };
          }
        }
      };
      return send(res, 202, { job: background('reading ' + kind.replace('-', ' '), work) });
    }

    // ---------- 0.23.0: Non-Employee Risk Management (read-only) ----------
    const nermFile = join(home, 'nerm.json');
    const nermAddress = (): string | undefined => {
      // The demo tenant comes with a made-up NERM of its own; no other address is used with it.
      if (demo) return `${demo.url}/nerm`;
      const e = env()['ISC_NERM_URL'];
      if (e) return e;
      try {
        return (JSON.parse(readFileSync(nermFile, 'utf8')) as Record<string, string>)[tenant ?? ''];
      } catch {
        return undefined;
      }
    };
    if (route === 'GET /api/nerm/settings') {
      const a = nermAddress();
      return send(res, 200, { address: a ?? null, base: a ? nermBaseUrl(a) : null });
    }
    if (route === 'PUT /api/nerm/settings') {
      need();
      if (demo) throw new HttpProblem(400, 'The demo tenant comes with its own made-up NERM. Connect to your own tenant to set a NERM address.');
      const b = await readJson(req);
      const a = typeof b['address'] === 'string' ? b['address'].trim() : '';
      if (a) {
        try {
          nermBaseUrl(a);
        } catch (e) {
          return send(res, 400, { error: (e as Error).message });
        }
      }
      let all: Record<string, string> = {};
      try {
        all = JSON.parse(readFileSync(nermFile, 'utf8')) as Record<string, string>;
      } catch {
        /* first save */
      }
      if (a) all[tenant ?? ''] = a;
      else delete all[tenant ?? ''];
      writeFileSync(nermFile, JSON.stringify(all, null, 2), { mode: 0o600 });
      return send(res, 200, { address: a || null, base: a ? nermBaseUrl(a) : null });
    }
    const nm = /^POST \/api\/nerm\/(overview|sync|sessions|risk|users)\/run$/.exec(route);
    if (nm) {
      const t = need();
      const a = nermAddress();
      if (!a) return send(res, 400, { error: 'Enter your NERM address first (for example acme, or https://acme.nonemployee.com).' });
      if (!rawIsc) return send(res, 400, { error: 'NERM needs a sign-in with an API client or personal access token.' });
      const isc = rawIsc;
      const nerm = counted(new HttpTransport({ baseUrl: nermBaseUrl(a), tokenProvider: (force) => isc.accessToken(force), allow: assertNermReadOnly }));
      const b = await readJson(req);
      const now = opts.now?.() ?? new Date();
      const kind = nm[1]!;
      const work = async (progress: (m: string) => void) => {
        switch (kind) {
          case 'overview': {
            const days = Math.min(365, Math.max(1, Math.round(Number(b['days'])) || 30));
            const endAttribute = typeof b['endAttribute'] === 'string' ? (b['endAttribute'] as string).slice(0, 100) : undefined;
            const o = await nermOverview(nerm, t, { now, days, endAttribute, onProgress: progress });
            const row = (g: string, x: NermProfileRow) => [g, x.name, x.type, x.status, x.endDate ?? null, x.daysLeft ?? null, x.sponsors || null, x.sponsorProblem ?? null] as Cell[];
            const rows = [...o.pastEnd.map((x) => row('Past end date', x)), ...o.ending.map((x) => row('Ending soon', x)), ...o.sponsorIssues.map((x) => row('Sponsor', x))];
            return { extra: o, table: tableResult('Non-employees: end dates and sponsors', ['Finding', 'Profile', 'Type', 'Status', 'End date', 'Days left', 'Sponsor', 'Sponsor problem'], rows, Date.now(), o.notes) };
          }
          case 'sync': {
            const o = await nermSync(nerm, t, { onProgress: progress });
            const rows = o.rows.map((x) => [x.profile, x.type, x.nermStatus, x.iscPerson ?? null, x.iscState ?? null, x.problem] as Cell[]);
            return { extra: o, table: tableResult('NERM and ISC out of step', ['Profile', 'Type', 'Status in NERM', 'Identity in ISC', 'State in ISC', 'Problem'], rows, Date.now(), o.notes) };
          }
          case 'sessions': {
            const o = await nermSessions(nerm, { now, minDays: Math.max(0, Math.round(Number(b['minDays'])) || 0), onProgress: progress });
            const rows = o.waiting.map((x) => [x.workflow, x.status, x.profile ?? null, x.age ?? null, x.id] as Cell[]);
            return { extra: o, table: tableResult('NERM workflow sessions waiting', ['Workflow', 'Status', 'Profile', 'Age (days)', 'Session ID'], rows, Date.now(), o.notes) };
          }
          case 'risk': {
            const o = await nermRisk(nerm, { onProgress: progress });
            const rows = o.rows.map((x) => [x.profile, x.type, x.status, x.level, x.score] as Cell[]);
            return { extra: o, table: tableResult('High-risk non-employees', ['Profile', 'Type', 'Status', 'Risk level', 'Score'], rows, Date.now(), o.notes) };
          }
          default: {
            const o = await nermUsers(nerm, t, { onProgress: progress });
            const rows = o.rows.map((x) => [x.user, x.email ?? null, x.type, x.nermStatus, x.lastLogin ?? null, x.iscState] as Cell[]);
            return { extra: o, table: tableResult('NERM users who left', ['User', 'Email', 'Type', 'Status in NERM', 'Last login', 'State in ISC'], rows, Date.now(), o.notes) };
          }
        }
      };
      return send(res, 202, { job: background('reading NERM ' + kind, work) });
    }

    // ---------- joiner, mover and leaver gaps ----------
    const lm = /^POST \/api\/lifecycle\/(joiners|leavers|movers|accounts)\/run$/.exec(route);
    if (lm) {
      const t = need();
      const b = await readJson(req);
      const num = (k: string, min: number, max: number, dflt: number) => {
        const v = Number(b[k]);
        return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : dflt;
      };
      const attr = (k: string) => (typeof b[k] === 'string' && /^[A-Za-z0-9_]{1,100}$/.test(String(b[k])) ? String(b[k]) : undefined);
      const now = opts.now?.() ?? new Date();
      const kind = lm[1]!;
      return send(res, 202, {
        job: background('lifecycle: ' + kind, async (progress) => {
          if (kind === 'movers') {
            // Two passes over ISC instead of holding everyone's entitlements in memory.
            const o = await moverLeftoversStreamed(t, { groupBy: attr('groupBy'), maxShare: num('maxShare', 1, 25, 5) / 100, maxHolders: num('maxHolders', 1, 50, 3), onProgress: progress });
            const rows = o.rows.map((x) => [x.person, x.email ?? null, x.group, x.access, x.type, x.source ?? null, `${x.holders} of ${x.groupSize}`, x.privileged ? 'yes' : null] as Cell[]);
            return { extra: { ...o, rows: o.rows.slice(0, 5000), more: Math.max(0, o.rows.length - 5000) }, table: tableResult('Unusual access for the group', ['Identity', 'Email', `Group (${o.groupBy})`, 'Access', 'Type', 'Source', 'Holders in group', 'Privileged'], rows, Date.now(), o.notes) };
          }
          if (kind === 'leavers') {
            // One person at a time: nobody is kept in memory.
            const lw = leaverWork();
            for await (const p of eachPerson(t, { access: 'model', attributes: [], onProgress: progress })) lw.add(p);
            const o = lw.done();
            const rows = o.rows.map((x) => [x.person, x.email ?? null, x.lifecycle ?? null, x.kind, x.detail, x.source ?? null, x.lastChanged ? x.lastChanged.slice(0, 10) : null] as Cell[]);
            return { extra: { ...o, rows: o.rows.slice(0, 5000), more: Math.max(0, o.rows.length - 5000) }, table: tableResult('Missed leavers', ['Identity', 'Email', 'Lifecycle state', 'Gap', 'Detail', 'Source', 'Identity last changed'], rows, Date.now(), o.notes) };
          }
          // Joiners and leavers need accounts, roles and access profiles, and at most one identity attribute.
          const startAttr = attr('startDateAttribute');
          const people = await readPeople(t, { access: 'model', attributes: startAttr ? [startAttr] : [], onProgress: progress });
          progress('Comparing...');
          if (kind === 'joiners') {
            const graceDays = num('graceDays', 0, 90, 3);
            const o = missedJoiners(people, { now, share: num('share', 50, 100, 90) / 100, graceDays, startDateAttribute: attr('startDateAttribute') });
            if (b['verify'] === false) {
              const rows = o.rows.map((x) => [x.person, x.email ?? null, x.profile, x.lifecycle ?? null, x.created ? x.created.slice(0, 10) : null, x.reason, x.missing.join(', ') || null] as Cell[]);
              return { extra: { ...o, rows: o.rows.slice(0, 5000), more: Math.max(0, o.rows.length - 5000) }, table: tableResult('Missed joiners', ['Identity', 'Email', 'Identity profile', 'Lifecycle state', 'Created', 'Why', 'Missing accounts on'], rows, Date.now(), o.notes) };
            }
            // Check each finding against ISC's own records: lifecycle state configuration, joiner criteria and recorded activity.
            const ev = await joinerEvidence(t, people, { now, graceDays, recentDays: num('recentDays', 1, 365, 30), max: num('maxChecks', 1, 1000, 200), also: o.rows.map((x) => ({ id: x.id, reason: x.reason })), onProgress: progress });
            const rows = ev.rows.map((x) => [x.person, x.email ?? null, x.profile, x.lifecycle ?? null, x.criteria ?? x.criteriaNote ?? null, x.created ? x.created.slice(0, 10) : null, x.verdict, x.why, x.missing.join(', ') || null, x.evidence.map((e) => `${e.when ? e.when.slice(0, 10) + ' ' : ''}${e.what}${e.status ? ` [${e.status}]` : ''}${e.detail ? `: ${e.detail}` : ''}`).join(' | ') || null, x.reason] as Cell[]);
            return {
              extra: { ...o, rows: o.rows.slice(0, 5000), more: Math.max(0, o.rows.length - 5000), evidence: ev },
              table: tableResult('Joiner check', ['Identity', 'Email', 'Identity profile', 'Lifecycle state in ISC', 'Lifecycle state by the criteria', 'Created', 'Verdict', 'Why', 'Missing', 'Recorded by ISC', 'Checked because'], rows, Date.now(), [...ev.notes, ...o.notes]),
            };
          }
          const words = Array.isArray(b['words']) ? (b['words'] as unknown[]).map(String).filter((w) => /^[A-Za-z0-9]{1,20}$/.test(w)).slice(0, 30) : undefined;
          const o = linkedAdminAccounts(people, { words: words?.length ? words : undefined });
          const rows = o.rows.map((x) => [x.person, x.email ?? null, x.left ? 'left' : 'active', x.account, x.source, x.word, x.privileged ? 'yes' : null, x.disabled ? 'disabled' : 'enabled'] as Cell[]);
          return { extra: { ...o, rows: o.rows.slice(0, 5000), more: Math.max(0, o.rows.length - 5000) }, table: tableResult('Admin and service accounts linked to identities', ['Identity', 'Email', 'Identity status', 'Account', 'Source', 'Matched', 'Privileged', 'Account state'], rows, Date.now(), o.notes) };
        }),
      });
    }

    // ---------- accepted exceptions ----------
    if (route === 'GET /api/exceptions') {
      const now = opts.now?.() ?? new Date();
      return send(res, 200, { tenant: tenant ?? null, exceptions: readExceptions(home).map((e) => ({ ...e, state: stateOf(e, now) })).reverse() });
    }
    if (route === 'POST /api/exceptions') {
      need();
      const now = opts.now?.() ?? new Date();
      const v = validateException(await readJson(req), CHECKS, now);
      if (!v.value) throw new DefinitionError('The exception was not saved', v.problems);
      const e = addException(home, tenant ?? 'tenant', v.value, now);
      log(`exception accepted on ${tenant}: ${e.checkLabel} / ${e.key} until ${e.until}`);
      return send(res, 200, { exception: { ...e, state: stateOf(e, now) } });
    }
    const em = /^POST \/api\/exceptions\/([0-9a-f-]{36})\/end$/.exec(route);
    if (em) {
      const b = await readJson(req);
      const e = endException(home, em[1]!, String(b['by'] ?? '').trim(), opts.now?.() ?? new Date());
      if (!e) throw new HttpProblem(404, 'No such exception.');
      return send(res, 200, { exception: { ...e, state: stateOf(e) } });
    }

    // ---------- audit readiness ----------
    const am = /^POST \/api\/audit\/(outliers|coverage|speed|quality)\/run$/.exec(route);
    if (am) {
      const t = need();
      const b = await readJson(req);
      const num = (k: string, min: number, max: number, dflt: number) => {
        const v = Number(b[k]);
        return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : dflt;
      };
      const attr = (k: string) => (typeof b[k] === 'string' && /^[A-Za-z0-9_]{1,100}$/.test(String(b[k])) ? String(b[k]) : undefined);
      const now = opts.now?.() ?? new Date();
      const kind = am[1]!;
      const work = async (progress: (m: string) => void) => {
        switch (kind) {
          case 'outliers': {
            const o = await accessOutliers(t, { groupBy: attr('groupBy'), factor: num('factor', 1.5, 20, 3), minExtra: num('minExtra', 0, 10_000, 10), minGroup: num('minGroup', 3, 1000, 5), onProgress: progress });
            const rows = o.rows.map((x) => [x.person, x.email ?? null, x.group, x.access, x.groupMedian, x.times, x.entitlements, x.roles] as Cell[]);
            return { extra: o, table: tableResult('Access outliers', ['Identity', 'Email', `Group (${o.groupBy})`, 'Access items', 'Group median', 'Times the median', 'Entitlements', 'Roles'], rows, Date.now(), o.notes) };
          }
          case 'coverage': {
            const o = await reviewCoverage(t, { now, months: num('months', 1, 36, 12), onProgress: progress });
            const rows = [
              ...o.notReviewedSources.map((x) => ['Source not reviewed', x, null, null] as Cell[]),
              ...o.privileged.notReviewed.map((x) => ['Privileged entitlement not reviewed', x.name, x.source ?? null, null] as Cell[]),
              ...o.sources.map((x) => ['Source reviewed', x.source, x.reviewedItems, x.lastReviewed ? x.lastReviewed.slice(0, 10) : null] as Cell[]),
            ];
            return { extra: o, table: tableResult('Certification coverage', ['Finding', 'Name', 'Source / items reviewed', 'Latest review'], rows, Date.now(), o.notes) };
          }
          case 'speed': {
            const o = await provisioningSpeed(t, { now, days: num('days', 1, 90, 30), removalLimitHours: num('removalLimitHours', 1, 720, 24), otherLimitHours: num('otherLimitHours', 1, 720, 72), sourceNames: await sourceNamesById(t, sourceIdsOf(b)), onProgress: progress });
            const rows = o.slow.map((x) => [x.person, x.source, x.op, x.started.slice(0, 16).replace('T', ' '), x.state, x.hours, x.status ?? null] as Cell[]);
            return { extra: o, table: tableResult('Slow or open access removals', ['Identity', 'Source', 'Change', 'Started (UTC)', 'State', 'Hours', 'Status'], rows, Date.now(), o.notes) };
          }
          default: {
            const o = await identityDataQuality(t, { attribute: attr('attribute'), onProgress: progress });
            const rows = o.rows.map((x) => [x.person, x.email ?? null, x.lifecycle ?? null, x.issue] as Cell[]);
            return { extra: { ...o, rows: o.rows.slice(0, 5000), more: Math.max(0, o.rows.length - 5000), sharedEmails: o.sharedEmails.slice(0, 500) }, table: tableResult('Identity data quality', ['Identity', 'Email', 'Lifecycle state', 'Issue'], rows, Date.now(), o.notes) };
          }
        }
      };
      return send(res, 202, { job: background('audit: ' + kind, work) });
    }

    // ---------- API credentials ----------
    if (route === 'GET /api/credentials/mine') {
      const t = need();
      // Signed in with SailPoint: there is no token of ours to expire.
      if (!creds || signedInAs !== undefined) return send(res, 200, { kind: 'sign-in' });
      try {
        const mine = await ownTokenExpiry(t, creds.clientId);
        return send(res, 200, mine ? { kind: 'token', ...mine } : { kind: 'unknown' });
      } catch {
        return send(res, 200, { kind: 'unknown' });
      }
    }
    if (route === 'POST /api/credentials/run') {
      const t = need();
      const b = await readJson(req);
      const expiringDays = Math.min(365, Math.max(1, Number(b['expiringDays']) || 30));
      const unusedDays = Math.min(730, Math.max(7, Number(b['unusedDays']) || 90));
      const clientId = signedInAs === undefined ? creds?.clientId : undefined;
      return send(res, 202, {
        job: background('reading API credentials', async (progress) => {
          const o = await credentialsOverview(t, { expiringDays, unusedDays, clientId, onProgress: progress });
          const rows = o.credentials.map((c) => [c.kind, c.name, c.owner ?? null, c.ownerStatus ?? null, c.expires === undefined ? null : c.expires === null ? 'never' : c.expires.slice(0, 10), c.lastUsed ? c.lastUsed.slice(0, 10) : null, c.created ? c.created.slice(0, 10) : null, c.scopes.join(' ') || '(all of the owner\'s rights)', c.flags.join('; ')] as Cell[]);
          return { extra: o, table: tableResult('API credentials', ['Type', 'Name', 'Owner', 'Owner status', 'Expires', 'Last used', 'Created', 'Scopes', 'Needs attention'], rows, Date.now(), o.notes) };
        }),
      });
    }
    // ---------- insights: license reclaim, separation of duties, requests, role mining ----------
    const extraSettings = () => readSettings() as { reclaim?: ReclaimSettings; sod?: SodRule[] };
    if (route === 'GET /api/insights/settings') {
      const st = extraSettings();
      return send(res, 200, { reclaim: st.reclaim ?? {}, sod: st.sod ?? [] });
    }
    if (route === 'PUT /api/reclaim/settings') {
      const b = await readJson(req);
      const problems: string[] = [];
      const out: ReclaimSettings = {};
      if (b['dormantDays'] !== undefined) {
        const d = Number(b['dormantDays']);
        Number.isInteger(d) && d >= 7 && d <= 3650 ? (out.dormantDays = d) : problems.push('Days without sign-in must be a whole number from 7 to 3650');
      }
      if (Array.isArray(b['leaverStates'])) out.leaverStates = (b['leaverStates'] as unknown[]).map((x) => String(x).trim()).filter(Boolean).slice(0, 20);
      if (typeof b['currency'] === 'string') out.currency = b['currency'].trim().slice(0, 8);
      const srcs = (b['sources'] && typeof b['sources'] === 'object' ? b['sources'] : {}) as Record<string, Record<string, unknown>>;
      out.sources = {};
      for (const [name, v] of Object.entries(srcs).slice(0, 2000)) {
        const one: { cost?: number; lastLogin?: string } = {};
        if (v['cost'] !== undefined && v['cost'] !== null && v['cost'] !== '') {
          const c = Number(v['cost']);
          Number.isFinite(c) && c >= 0 && c <= 1e6 ? (one.cost = c) : problems.push(`${name}: the cost must be a number of 0 or more`);
        }
        if (typeof v['lastLogin'] === 'string' && v['lastLogin'].trim()) {
          /^[A-Za-z0-9_.:-]{1,100}$/.test(v['lastLogin'].trim()) ? (one.lastLogin = v['lastLogin'].trim()) : problems.push(`${name}: the sign-in attribute name has characters that are not allowed`);
        }
        if (one.cost !== undefined || one.lastLogin) out.sources[name] = one;
      }
      if (problems.length) throw new DefinitionError('Some settings are not valid', problems);
      saveSettings({ ...readSettings(), reclaim: out });
      return send(res, 200, { saved: true });
    }
    if (route === 'POST /api/reclaim/run') {
      const t = need();
      const st = extraSettings().reclaim ?? {};
      return send(res, 202, {
        job: background('looking for licenses to reclaim', async (progress) => {
          const o = await reclaimOverview(t, st, { onProgress: progress });
          const rows = o.rows.map((r) => [r.source, r.account, r.person ?? null, r.lifecycleState ?? null, r.reason, r.lastLogin ? r.lastLogin.slice(0, 10) : null, r.daysSince, r.privileged, r.monthlyCost] as Cell[]);
          return { extra: o, table: tableResult('Accounts to reclaim', ['Source', 'Account', 'Identity', 'Lifecycle state', 'Why', 'Last sign-in', 'Days since sign-in', 'Privileged', 'Monthly cost'], rows, Date.now(), o.notes) };
        }),
      });
    }
    if (route === 'PUT /api/sod/rules') {
      const b = await readJson(req);
      const { rules, problems } = validateSodRules(b['rules']);
      if (problems.length) throw new DefinitionError('Some rules are not valid', problems);
      saveSettings({ ...readSettings(), sod: rules });
      return send(res, 200, { saved: rules.length });
    }
    if (route === 'POST /api/sod/run') {
      const t = need();
      const rules = extraSettings().sod ?? [];
      if (!rules.length) throw new HttpProblem(400, 'Add a rule first.');
      return send(res, 202, {
        job: background('checking separation of duties', async (progress) => {
          const o = await sodOverview(t, rules, { onProgress: progress });
          const rows = o.violations.map((v) => [v.rule, v.person, v.username ?? null, v.email ?? null, v.lifecycleState ?? null, v.heldA.join('; '), v.heldB.join('; ')] as Cell[]);
          return { extra: o, table: tableResult('Separation of duties violations', ['Rule', 'Identity', 'Username', 'Email', 'Lifecycle state', 'Holds (side A)', 'Holds (side B)'], rows, Date.now()) };
        }),
      });
    }
    if (route === 'POST /api/requests/run') {
      const t = need();
      const b = await readJson(req);
      const days = Math.min(365, Math.max(7, Number(b['days']) || 90));
      return send(res, 202, {
        job: background('reading access requests', async (progress) => {
          const o = await requestInsights(t, { days, onProgress: progress });
          const rows = o.approvers.map((a) => [a.name, a.decisions, a.approved, a.rejected, a.medianHours, a.pending, a.oldestPendingDays] as Cell[]);
          return { extra: o, table: tableResult('Access request approvers', ['Approver', 'Decisions', 'Approved', 'Rejected', 'Median hours to decide', 'Waiting now', 'Oldest waiting (days)'], rows, Date.now(), o.notes) };
        }),
      });
    }
    if (route === 'POST /api/mining/run') {
      const t = need();
      const b = await readJson(req);
      const attribute = String(b['attribute'] ?? 'department').trim();
      if (!/^[A-Za-z0-9_.-]{1,100}$/.test(attribute)) throw new HttpProblem(400, 'Pick an identity attribute.');
      const minGroup = Math.min(10_000, Math.max(1, Math.floor(Number(b['minGroup']) || 5)));
      const minShare = Math.min(100, Math.max(50, Math.floor(Number(b['minShare']) || 80)));
      return send(res, 202, {
        job: background('looking for candidate roles', async (progress) => {
          const o = await roleMining(t, { attribute, minGroup, minShare, onProgress: progress });
          const rows: Cell[][] = [];
          for (const c of o.candidates) for (const i of c.items) rows.push([c.value, c.members, i.name, i.source ?? null, i.holders, i.share, i.covered]);
          return { extra: o, table: tableResult(`Candidate roles by ${attribute}`, [attribute, 'Identities in group', 'Entitlement', 'Source', 'Holders', 'Share %', 'Already in a role'], rows, Date.now(), o.notes) };
        }),
      });
    }
    // ---------- configuration change history ----------
    const changeHistory = () => new ChangeHistory(join(home, 'changes'));
    if (route === 'GET /api/changes') {
      if (!tenant) throw new HttpProblem(400, 'Connect to a tenant first.');
      return send(res, 200, { tenant, days: changeHistory().list(tenant) });
    }
    if (route === 'POST /api/changes/snapshot') {
      const t = need();
      const tk = tenant ?? 'tenant';
      return send(res, 202, {
        job: background('taking a configuration snapshot', async (progress) => {
          const snap = await takeSnapshot(t, tk, new Date(), progress);
          const day = changeHistory().save(snap);
          const rows = Object.entries(snap.kinds).map(([k, v]) => [k, Object.keys(v ?? {}).length] as Cell[]);
          return { extra: { day, errors: snap.errors }, table: tableResult('Configuration snapshot', ['Type', 'Objects'], rows, Date.now()) };
        }),
      });
    }
    if (route === 'GET /api/changes/diff') {
      if (!tenant) throw new HttpProblem(400, 'Connect to a tenant first.');
      const h = changeHistory();
      const [from, to] = [url.searchParams.get('from') ?? '', url.searchParams.get('to') ?? ''];
      const a = h.load(tenant, from);
      const b2 = h.load(tenant, to);
      if (!a || !b2) throw new HttpProblem(404, 'Pick two days that have a snapshot.');
      const [older, newer] = a.taken <= b2.taken ? [a, b2] : [b2, a];
      return send(res, 200, { from: older.taken.slice(0, 10), to: newer.taken.slice(0, 10), kinds: diffSnapshots(older, newer) });
    }
    // ---------- Build & test: impact, policy preview, workflow health, drift ----------
    if (route === 'POST /api/build/impact/run') {
      const t = need();
      return send(res, 202, {
        job: background('finding where transforms are used', async (progress) => {
          const o = await transformImpact(t, progress);
          const rows = o.transforms.flatMap((x) => (x.uses.length ? x.uses.map((u) => [x.name, u.kind, u.where, u.detail ?? null, u.via.length ? u.via.join(' → ') : 'directly'] as Cell[]) : [[x.name, 'Not used', null, null, null] as Cell[]]));
          return { extra: o, table: tableResult('Where transforms are used', ['Transform', 'Used by', 'Where', 'Attribute or field', 'How'], rows, Date.now(), o.notes) };
        }),
      });
    }
    if (route === 'GET /api/build/sources') {
      const t = need();
      const list: Record<string, unknown>[] = [];
      for await (const x of pageList(t, '/sources/v1', {})) list.push({ id: x['id'], name: x['name'], type: x['type'] ?? x['connectorName'] });
      return send(res, 200, list);
    }
    if (route === 'POST /api/build/policy/run') {
      const t = need();
      const b = await readJson(req);
      const sourceId = String(b['sourceId'] ?? '');
      const person = String(b['person'] ?? '').trim();
      if (!/^[A-Za-z0-9-]+$/.test(sourceId)) throw new HttpProblem(400, 'Pick a source.');
      if (!person) throw new HttpProblem(400, 'Name the identity (username, email or display name).');
      const usageType = /^[A-Z_]{2,40}$/.test(String(b['usageType'] ?? '')) ? String(b['usageType']) : 'CREATE';
      return send(res, 202, {
        job: background('previewing an account', async (progress) => {
          const o = await policyPreview(t, { sourceId, usageType, person, now: opts.now?.() ?? new Date(), onProgress: progress });
          const rows = o.fields.map((f) => [f.field, f.required ? 'yes' : null, f.value === undefined || f.value === null ? null : typeof f.value === 'string' ? f.value : JSON.stringify(f.value), f.status, f.error ?? f.note ?? null] as Cell[]);
          return { extra: o, table: tableResult(`${o.source} ${o.usageType} preview${o.person ? `: ${o.person.name}` : ''}`, ['Field', 'Required', 'Value', 'Result', 'Note'], rows, Date.now(), [...o.warnings, ...o.assumptions]) };
        }),
      });
    }
    if (route === 'POST /api/build/health/run') {
      const t = need();
      const b = await readJson(req);
      return send(res, 202, {
        job: background('reading workflow health', async (progress) => {
          const o = await workflowHealth(t, { days: Number(b['days']) || 30, now: opts.now?.() ?? new Date(), onProgress: progress });
          // Of the runs that failed in the last 7 days: which were followed by a completed run for the same subject.
          progress('Checking which failed runs succeeded later...');
          const recent = await workflowsOverview(t, opts.now?.() ?? new Date(), 7);
          const tried = await workflowRetries(t, recent.failed, recent.runs, { onProgress: progress });
          const perWorkflow: Record<string, { failed: number; later: number }> = {};
          for (const x of tried.rows) {
            const w = (perWorkflow[x.workflow] ??= { failed: 0, later: 0 });
            w.failed++;
            if (x.result === 'Succeeded later') w.later++;
          }
          (o as typeof o & { retry?: unknown }).retry = { ...tried.totals, days: 7, perWorkflow };
          const rows = o.workflows.map((w) => [w.name, w.enabled ? 'yes' : 'no', w.trigger ?? null, w.owner ?? null, w.failedOnly ? null : w.runs, w.failed, w.rate, w.weeks.map((x) => `${x.failed}/${x.runs}`).join(' '), w.lastRun ?? null, w.flags.join('; ') || null, w.topCause ?? null, w.httpSteps || null, w.httpTargets.join(', ') || null] as Cell[]);
          return { extra: o, table: tableResult(`Workflow health, last ${o.days} days`, ['Workflow', 'Enabled', 'Trigger', 'Owner', 'Runs', 'Failed', 'Failure %', 'Failed/runs per week', 'Last run', 'Flags', 'Most common cause', 'HTTP steps', 'HTTP steps call'], rows, Date.now(), o.notes) };
        }),
      });
    }
    const baselines = () => new Baselines(join(home, 'baselines'));
    if (route === 'GET /api/build/drift') {
      if (!tenant) throw new HttpProblem(400, 'Connect to a tenant first.');
      return send(res, 200, { baseline: baselines().get(tenant)?.baseline ?? null, days: changeHistory().list(tenant) });
    }
    if (route === 'POST /api/build/drift/baseline') {
      if (!tenant) throw new HttpProblem(400, 'Connect to a tenant first.');
      const b = await readJson(req);
      const day = String(b['day'] ?? '');
      if (!day) {
        baselines().clear(tenant);
        return send(res, 200, { baseline: null });
      }
      const snap = changeHistory().load(tenant, day);
      if (!snap) throw new HttpProblem(404, 'Pick a day that has a snapshot.');
      const baseline = { day, note: String(b['note'] ?? '').slice(0, 300), by: signedInAs ?? 'this computer', approvedAt: new Date().toISOString() };
      baselines().set(tenant, baseline, snap);
      return send(res, 200, { baseline });
    }
    if (route === 'POST /api/build/drift/run') {
      const t = need();
      const tk = tenant ?? 'tenant';
      const saved = baselines().get(tk);
      if (!saved) throw new HttpProblem(400, 'Approve a baseline first.');
      return send(res, 202, {
        job: background('checking for drift', async (progress) => {
          const now = await takeSnapshot(t, tk, opts.now?.() ?? new Date(), progress);
          const d = drift(saved.baseline, saved.snapshot, now);
          const rows: Cell[][] = d.kinds.flatMap((k) => [
            ...k.onlyB.map((n) => [k.label, 'Added since the baseline', n, null] as Cell[]),
            ...k.onlyA.map((n) => [k.label, 'Removed since the baseline', n, null] as Cell[]),
            ...k.different.map((x) => [k.label, 'Changed', x.name, x.differences.slice(0, 5).map((f) => `${f.path}: ${f.a} → ${f.b}`).join('; ')] as Cell[]),
          ]);
          const notes = d.kinds.filter((k) => k.error).map((k) => `${k.label}: ${k.error}`);
          return { extra: d, table: tableResult(`Drift since ${saved.baseline.day}`, ['Type', 'Change', 'Name', 'What changed'], rows, Date.now(), notes) };
        }),
      });
    }
    // ---------- audit evidence pack ----------
    if (route === 'GET /api/evidence') return send(res, 200, { sections: EVIDENCE_SECTIONS.map(({ id, label, description }) => ({ id, label, description })) });
    if (route === 'POST /api/evidence/run') {
      const t = need();
      const b = await readJson(req);
      const sections = Array.isArray(b['sections']) ? (b['sections'] as unknown[]).map(String) : [];
      const days = Math.min(730, Math.max(7, Number(b['days']) || 365));
      const tk = tenant ?? 'tenant';
      const by = signedInAs;
      let jobId = '';
      jobId = background('building the audit evidence pack', async (progress) => {
        const pack = await buildEvidencePack({
          transport: t,
          tenant: tk,
          loadReport: (rid) => {
            const r = findReport(rid);
            if (!r) throw new Error(`Report ${rid} is missing`);
            return r.definition;
          },
          sections,
          days,
          sodRules: extraSettings().sod ?? [],
          exceptions: readExceptions(home).filter((e) => e.tenant === tk),
          version: opts.version ?? '',
          generatedBy: by,
          onProgress: progress,
        });
        evidencePacks.set(jobId, pack);
        while (evidencePacks.size > 3) evidencePacks.delete(evidencePacks.keys().next().value as string);
        const rows = pack.files.map((f) => [f.section, f.error ? 'not included' : f.name, f.rows, f.error ?? f.sha256] as Cell[]);
        return { extra: { files: pack.files, fileName: pack.fileName }, table: tableResult('Audit evidence pack', ['Part', 'File', 'Rows', 'SHA-256 or problem'], rows, Date.now()) };
      });
      return send(res, 202, { job: jobId });
    }
    const evDl = /^GET \/api\/evidence\/([0-9a-f]{16})\/download$/.exec(route);
    if (evDl) {
      const pack = evidencePacks.get(evDl[1]!);
      if (!pack) throw new HttpProblem(404, 'The pack is no longer available. Build it again.');
      res.writeHead(200, {
        'content-type': 'application/zip',
        'content-disposition': `attachment; filename="${pack.fileName}"`,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      res.end(Buffer.from(pack.zip));
      return;
    }
    // ---------- report packs ----------
    if (route === 'GET /api/packs/download') {
      const ids = (url.searchParams.get('ids') ?? '').split(',').filter(Boolean);
      const chosen = allReports().filter((r) => ids.includes(r.definition.id));
      if (!chosen.length) throw new HttpProblem(400, 'Choose at least one report.');
      const pack = makePack(chosen.map((r) => ({ id: r.definition.id, name: r.definition.name, yaml: r.yaml })), url.searchParams.get('name') ?? undefined);
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': `attachment; filename="identityscope-reports-${new Date().toISOString().slice(0, 10)}.json"`,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      res.end(JSON.stringify(pack, null, 2));
      return;
    }
    const packExisting = () => ({ builtin: new Set(builtinReports().map((d) => d.id)), custom: new Set(listCustom(reportsDir).map((r) => r.definition.id)) });
    if (route === 'POST /api/packs/preview') {
      const b = await readJson(req);
      return send(res, 200, readPack(String(b['text'] ?? ''), packExisting()));
    }
    if (route === 'POST /api/packs/import') {
      const b = await readJson(req);
      const wanted = new Set(Array.isArray(b['ids']) ? (b['ids'] as unknown[]).map(String) : []);
      const p = readPack(String(b['text'] ?? ''), packExisting());
      const saved: string[] = [];
      mkdirSync(reportsDir, { recursive: true });
      for (const e of p.entries) {
        if (!wanted.has(e.id) || e.status === 'built in' || e.status === 'problem') continue;
        writeFileSync(join(reportsDir, `${e.id}.yaml`), e.yaml);
        saved.push(e.id);
      }
      return send(res, 200, { saved });
    }
    if (route === 'GET /api/monthly' || route === 'GET /api/monthly/download') {
      if (!tenant) throw new HttpProblem(400, 'Connect to a tenant first.');
      let snapshot: TenantCounts[] | undefined;
      if (transport) {
        const t = transport;
        snapshot = await cached('tenant:overview', () => tenantOverview(t)).then((o) => o.counts).catch(() => undefined);
      }
      const data = monthlyData(new History(join(home, 'history.json')), tenant, url.searchParams.get('month') ?? undefined, snapshot);
      if (route === 'GET /api/monthly') return send(res, 200, data);
      const html = monthlyHtml(data);
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-disposition': `attachment; filename="identity-operations-${data.month}.html"`,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      res.end(html);
      return;
    }
    // ---------- tenant ----------
    const tenantRoute = /^GET \/api\/tenant\/(overview|clusters)$/.exec(route);
    if (tenantRoute) {
      const t = need();
      const what = tenantRoute[1]!;
      try {
        if (what === 'overview') return send(res, 200, await cached('tenant:overview', () => tenantOverview(t)));
        return send(res, 200, { clusters: await clusterHealth(t) });
      } catch (e) {
        const st = (e as { status?: number }).status;
        throw new HttpProblem(st === 403 ? 403 : 502, `Could not read ${what}: ${(e as Error).message}`);
      }
    }
    const configRoute = /^GET \/api\/sources\/([A-Za-z0-9-]+)\/config$/.exec(route);
    if (configRoute) {
      const t = need();
      try {
        return send(res, 200, { config: await sourceConfiguration(t, configRoute[1]!) });
      } catch (e) {
        const st = (e as { status?: number }).status;
        throw new HttpProblem(st === 404 ? 404 : st === 403 ? 403 : 502, `Could not read the configuration: ${(e as Error).message}`);
      }
    }
    if (route === 'PUT /api/settings/diagnostics') {
      const b = await readJson(req);
      saveSettings({ ...readSettings(), diagnostics: b['enabled'] === true });
      log(`connector diagnostics turned ${b['enabled'] === true ? 'on' : 'off'}`);
      return send(res, 200, { diagnostics: diagnosticsOn() });
    }
    const diagRoute = /^POST \/api\/sources\/([A-Za-z0-9-]+)\/diagnostics$/.exec(route);
    if (diagRoute) {
      const t = need();
      const b = await readJson(req);
      if (!diagnosticsOn()) throw new HttpProblem(403, 'Connector diagnostics are off. Turn them on first.');
      if (b['confirm'] !== true) throw new HttpProblem(400, 'Confirm the action first.');
      const action = String(b['action'] ?? '') as DiagnosticAction;
      if (!['test', 'ping', 'peek'].includes(action)) throw new HttpProblem(400, 'Unknown diagnostic.');
      const entry = { time: new Date().toISOString(), tenant, user: signedInAs ?? 'token', source: diagRoute[1], action };
      try {
        mkdirSync(join(home, 'logs'), { recursive: true });
        appendFileSync(join(home, 'logs', 'diagnostics.log'), JSON.stringify(entry) + '\n');
      } catch {
        /* the action itself is what matters; the log is best effort */
      }
      log(`diagnostic "${action}" on source ${diagRoute[1]}`);
      try {
        const result = await sourceDiagnostic(t, diagRoute[1]!, action, { objectType: typeof b['objectType'] === 'string' ? b['objectType'] : undefined, maxCount: typeof b['maxCount'] === 'number' ? b['maxCount'] : undefined });
        return send(res, 200, { result });
      } catch (e) {
        const st = (e as { status?: number }).status;
        throw new HttpProblem(st === 403 ? 403 : 502, `${action === 'test' ? 'Test connection' : action === 'ping' ? 'Ping cluster' : 'Peek'} failed: ${(e as Error).message}`);
      }
    }
    // ---------- lookups ----------
    if (route === 'GET /api/people') {
      const t = need();
      return send(res, 200, { people: await findPeople(t, url.searchParams.get('q') ?? '') });
    }
    if (route === 'GET /api/entitlements/find') {
      const t = need();
      const source = url.searchParams.get('source') ?? '';
      if (!/^[A-Za-z0-9-]{1,64}$/.test(source)) return send(res, 400, { error: 'Pick a source first.' });
      return send(res, 200, await findEntitlements(t, source, (url.searchParams.get('q') ?? '').slice(0, 100)));
    }
    const personRoute = /^GET \/api\/people\/([A-Za-z0-9-]+)$/.exec(route);
    if (personRoute) {
      const t = need();
      try {
        const d = await personDetail(t, personRoute[1]!);
        return send(res, 200, { ...d, timeline: personTimeline(d) });
      } catch (e) {
        const st = (e as { status?: number }).status;
        throw new HttpProblem(st === 404 ? 404 : st === 403 ? 403 : 502, `Could not read this person: ${(e as Error).message}`);
      }
    }
    if (route === 'GET /api/sources') {
      const t = need();
      return send(res, 200, await sourcesOverview(t));
    }
    const sourceRoute = /^GET \/api\/sources\/([A-Za-z0-9-]+)$/.exec(route);
    if (sourceRoute) {
      const t = need();
      try {
        return send(res, 200, await sourceDetail(t, sourceRoute[1]!));
      } catch (e) {
        const st = (e as { status?: number }).status;
        throw new HttpProblem(st === 404 ? 404 : st === 403 ? 403 : 502, `Could not read this source: ${(e as Error).message}`);
      }
    }
    const roleGet = /^GET \/api\/roles\/([A-Za-z0-9-]+)$/.exec(route);
    if (roleGet) {
      const t = need();
      try {
        const names = await cached('sourceNames', () => sourceNameMap(t));
        return send(res, 200, await getRole(t, roleGet[1]!, names));
      } catch (e) {
        throw new HttpProblem(e instanceof HttpError ? (e.status === 404 ? 404 : e.status === 403 ? 403 : 502) : 400, `Could not read the role: ${(e as Error).message}`);
      }
    }
    if (route === 'POST /api/roles/compare' || route === 'POST /api/roles/impact') {
      const t = need();
      const b = await readJson(req);
      const compare = route.endsWith('compare');
      if (!compare) {
        const problems = criteriaProblems(b['criteria']);
        if (problems.length) throw new DefinitionError('The criteria are not complete', problems);
      }
      const id = randomBytes(8).toString('hex');
      const job: Job = { id, state: 'running', progress: 'Starting...', started: Date.now() };
      jobs.set(id, job);
      while (jobs.size > 20) jobs.delete(jobs.keys().next().value as string);
      const onProgress = (m: string) => (job.progress = m);
      const work: Promise<{ table: ReportResult }> = jobContext.run(job, () =>
        compare
          ? compareRoles(t, (Array.isArray(b['roles']) ? b['roles'] : []).map(String), onProgress)
          : roleImpact(t, { roleId: typeof b['roleId'] === 'string' && b['roleId'] ? b['roleId'] : undefined, criteria: b['criteria'] as Criteria }, onProgress),
      );
      log(compare ? 'comparing roles' : 'previewing a role change');
      work.then(
        (out) => {
          const { table, ...rest } = out;
          job.result = table;
          job.extra = rest;
          job.state = 'done';
        },
        (e: Error & { problems?: string[] }) => {
          job.error = e.problems ? `${e.message}\n${e.problems.join('\n')}` : e.message;
          job.state = 'error';
        },
      );
      return send(res, 202, { job: id });
    }
    if (route === 'GET /api/support/download') {
      const text = supportFile({
        home,
        version: opts.version ?? '',
        edition: IS_EXE ? 'Windows program' : IS_NODE_BUNDLE ? 'Node.js edition' : 'npm install',
        connected: Boolean(transport),
        signedIn: signedInAs !== undefined,
        apiCalls,
        tenantHosts: [tenant ?? '', tenantB ?? '', apiBase ? new URL(apiBase).host : ''].filter(Boolean),
        recentErrors,
      });
      res.writeHead(200, {
        'content-type': 'text/plain; charset=utf-8',
        'content-disposition': `attachment; filename="identityscope-support-${new Date().toISOString().slice(0, 10)}.txt"`,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      res.end(text);
      return;
    }
    // ---------- new version notice (off unless turned on, and only where the build names a release address) ----------
    if (route === 'GET /api/updates') {
      const url = opts.updateUrl ?? UPDATE_URL;
      const on = (readSettings() as { updateCheck?: boolean }).updateCheck === true;
      if (!url) return send(res, 200, { available: false, enabled: false, current: opts.version });
      if (!on && !reqWantsNow(req)) return send(res, 200, { available: true, enabled: false, current: opts.version });
      try {
        const r = await (opts.fetch ?? fetch)(url, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'IdentityScope' }, signal: AbortSignal.timeout(5000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const d = (await r.json()) as { tag_name?: string; html_url?: string; version?: string; url?: string };
        const latest = String(d.tag_name ?? d.version ?? '').replace(/^v/i, '');
        const page = String(d.html_url ?? d.url ?? '');
        if (!/^\d+\.\d+\.\d+$/.test(latest)) throw new Error('unexpected answer');
        return send(res, 200, { available: true, enabled: on, current: opts.version, latest, newer: newerVersion(latest, opts.version ?? '0.0.0'), page: /^https:\/\//.test(page) ? page : undefined });
      } catch (e) {
        return send(res, 200, { available: true, enabled: on, current: opts.version, error: `Could not check for a new version (${(e as Error).message}).` });
      }
    }
    if (route === 'PUT /api/updates') {
      const b = await readJson(req);
      saveSettings({ ...readSettings(), updateCheck: b['enabled'] === true });
      return send(res, 200, { enabled: b['enabled'] === true });
    }
    const stopRoute = /^POST \/api\/jobs\/([a-f0-9]+)\/stop$/.exec(route);
    if (stopRoute) {
      const job = jobs.get(stopRoute[1]!);
      if (!job) throw new HttpProblem(404, 'Unknown job');
      if (job.state === 'running') {
        job.stopped = true;
        job.progress = 'Stopping...';
        job.abort?.abort();
        log('a job was stopped from the screen');
      }
      return send(res, 200, { stopping: job.state === 'running' });
    }
    const jobRoute = /^GET \/api\/jobs\/([a-f0-9]+)$/.exec(route);
    if (jobRoute) {
      const job = jobs.get(jobRoute[1]!);
      if (!job) throw new HttpProblem(404, 'Unknown run');
      if (job.state === 'error' && !job.noted) {
        job.noted = true;
        noteError(`a job ended with: ${job.error ?? '?'}`);
      }
      const r = job.result;
      return send(res, 200, {
        state: job.state,
        progress: job.progress,
        partial: job.state === 'running' ? job.partial : undefined,
        error: job.memoryStop && job.state === "error" ? job.memoryMessage : job.error,
        seconds: Math.round((Date.now() - job.started) / 100) / 10,
        extra: job.state === 'done' ? job.extra : undefined,
        warnings: job.warnings,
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
    if (route === 'POST /api/table/download') {
      // A table the page already shows, as a file. Nothing is read from ISC for it.
      const b = await readJson(req);
      const format = String(b['format'] ?? 'xlsx') as Format;
      if (!['xlsx', 'csv', 'html'].includes(format)) throw new HttpProblem(400, 'Unknown format');
      const columns = (Array.isArray(b['columns']) ? b['columns'] : []).map((x) => String(x).slice(0, 200)).slice(0, 60);
      const cell = (v: unknown): Cell => (typeof v === 'number' || typeof v === 'boolean' || v === null ? v : v === undefined ? null : String(v).slice(0, 4000));
      const rows = (Array.isArray(b['rows']) ? b['rows'] : []).slice(0, 100_000).map((r) => (Array.isArray(r) ? r.slice(0, columns.length).map(cell) : []));
      if (!columns.length) throw new HttpProblem(400, 'The table has no columns.');
      const table = tableResult(String(b['title'] ?? 'Table').slice(0, 120), columns, rows, Date.now(), []);
      res.writeHead(200, { 'content-type': MIME[format], 'content-disposition': `attachment; filename="${fileName(table.definition.id, table.generatedAt, format)}"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      res.end(Buffer.from(render(table, format)));
      return;
    }
    const dl = /^GET \/api\/jobs\/([a-f0-9]+)\/download$/.exec(route);
    if (dl) {
      const job = jobs.get(dl[1]!);
      if (!job?.result) throw new HttpProblem(404, 'Run the report first.');
      const format = (url.searchParams.get('format') ?? 'xlsx') as Format;
      if (!['xlsx', 'csv', 'html', 'json'].includes(format)) throw new HttpProblem(400, 'Unknown format');
      // ?check=<id>: the rows of one check of an instant check, with the ones that succeeded later.
      let table = job.result;
      const checkId = url.searchParams.get('check');
      if (checkId) {
        const one = (job.checks ?? []).find((r) => r.id === checkId);
        if (!one) throw new HttpProblem(404, 'That check is not in this run.');
        const rows = [...(one.allRows ?? one.rows), ...(one.allLaterRows ?? one.retry?.laterRows ?? [])];
        const notes = [one.summary];
        if (one.retry) notes.push(`${one.retry.failed} failed in all, ${one.retry.later} succeeded on a later try, ${one.retry.failed - one.retry.later} not yet succeeded. The column Result says which.`);
        table = tableResult(one.label, one.columns, rows, job.started, notes);
      }
      const bytes = render(table, format);
      res.writeHead(200, {
        'content-type': MIME[format],
        'content-disposition': `attachment; filename="${fileName(table.definition.id, table.generatedAt, format)}"`,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      res.end(Buffer.from(bytes));
      return;
    }
    if (route === 'POST /api/doctor') {
      const t = need();
      const sec = secretsStatus(home);
      const how = sec.protection === 'windows-user' ? 'encrypted, key protected by Windows for this user on this computer' : sec.protection === 'file-permissions' ? 'encrypted, key protected by owner-only file permissions' : sec.protection === 'none' ? 'none saved' : 'NOT encrypted yet';
      const secLine = `Saved secrets on this computer: ${sec.count} (${how})${sec.problem ? `\n  Problem: ${sec.problem}` : ''}`;
      return send(res, 200, { text: `${await runDoctor(t, opts.version ?? '', signedInAs === undefined ? creds?.clientId : undefined)}\n\n${secLine}` });
    }
    if (
      await extraRoutes({
        route,
        url,
        req,
        res,
        need,
        background,
        send: (status, data) => send(res, status, data),
        readJson: () => readJson(req),
        now: () => opts.now?.() ?? new Date(),
        tenantKey: tenant ?? transport?.label ?? 'tenant',
        tenantLabel: tenant ?? transport?.label ?? 'this tenant',
        home,
      })
    )
      return;
    throw new HttpProblem(404, 'Not found');
  };

  // ---------- schedules ----------
  const jobView = async (j: RawJob) => {
    const when = cronToWhen(j.schedule);
    const secretName = webhookSecret(j.name);
    return {
      name: j.name,
      report: j.report,
      reportName: j.report === INSTANT_CHECK ? 'Instant check (all checks)' : j.report === ALL_TENANTS_CHECK ? 'All tenants (partner overview)' : findReport(j.report)?.definition.name ?? j.report,
      params: j.params ?? {},
      formats: j.formats ?? ['xlsx'],
      skipWhenEmpty: j.skipWhenEmpty === true,
      sendWhen: j.sendWhen ?? (j.skipWhenEmpty ? 'rows' : 'always'),
      when,
      whenText: describeWhen(when, j.schedule),
      emailTo: j.email?.to ?? [],
      allowUnverified: j.email?.allowUnverified ?? [],
      webhookKind: j.webhook?.kind ?? null,
      webhookSaved: Boolean(j.webhook && readSecrets(home)[secretName]),
      automatic: await queryTask(j.name, exec, home).catch(() => null),
      lastLog: readLogTail(j.name, home, 12),
    };
  };

  const schedulesApi = async (req: IncomingMessage, res: ServerResponse, route: string): Promise<void> => {
    const cfg = readSchedules(home);
    if (route === 'GET /api/schedules') {
      const secrets = readSecrets(home);
      return send(res, 200, {
        file: schedulesPath(home),
        outputDir: join(home, 'output'),
        email: cfg.email ? { host: cfg.email.host, port: cfg.email.port, user: cfg.email.user ?? '', from: cfg.email.from, passwordSaved: Boolean(secrets[SMTP_SECRET]) } : null,
        jobs: await Promise.all(cfg.jobs.map(jobView)),
        remembered: Boolean(secrets['ISC_CLIENT_SECRET']),
      });
    }
    if (route === 'PUT /api/schedules/email') {
      const b = await readJson(req);
      const host = String(b['host'] ?? '').trim();
      const from = String(b['from'] ?? '').trim();
      const port = Number(b['port'] ?? 587);
      if (!host || !from) throw new HttpProblem(400, 'Enter the mail server and the "from" address.');
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new HttpProblem(400, 'The port must be a number such as 587.');
      const user = String(b['user'] ?? '').trim();
      cfg.email = { host, port, from, ...(user ? { user } : {}), password: `env:${SMTP_SECRET}` };
      writeSchedules(cfg, home);
      if (typeof b['password'] === 'string' && b['password'] !== '') writeSecrets({ [SMTP_SECRET]: b['password'] }, home);
      return send(res, 200, { saved: true });
    }
    if (route === 'POST /api/schedules/recipients') {
      const b = await readJson(req);
      if (!transport) throw new HttpProblem(409, 'Connect to a tenant first, so recipients can be checked against ISC.');
      const emails = (Array.isArray(b['emails']) ? b['emails'] : String(b['emails'] ?? '').split(/[,;\s]+/)).map((x) => String(x).trim()).filter(Boolean);
      const allow = Array.isArray(b['allowUnverified']) ? b['allowUnverified'].map(String) : [];
      return send(res, 200, { recipients: await checkRecipients(transport, emails, allow) });
    }
    if (route === 'POST /api/schedules/email/test') {
      const b = await readJson(req);
      const to = String(b['to'] ?? '').trim();
      if (!/^[^\s@]+@[^\s@]+$/.test(to)) throw new HttpProblem(400, 'Enter an email address to send the test to.');
      if (!cfg.email) throw new HttpProblem(400, 'Save the email settings first.');
      if (!transport) throw new HttpProblem(409, 'Connect to a tenant first, so the address can be checked against ISC.');
      const [check] = await checkRecipients(transport, [to]);
      if (!check!.ok) throw new HttpProblem(400, `${to}: ${check!.reason}. Test emails only go to active identities in ISC.`);
      const pw = readSecrets(home)[SMTP_SECRET] ?? env()[SMTP_SECRET];
      const server = { host: cfg.email.host, port: cfg.email.port, secure: cfg.email.port === 465, user: cfg.email.user, password: pw, from: cfg.email.from };
      try {
        await (opts.mailer ?? createMailer(server)).sendMail({
          from: server.from,
          to,
          subject: 'identityscope test email',
          text: 'Email delivery from identityscope works.',
        });
      } catch (e) {
        throw new HttpProblem(502, `The mail server refused: ${(e as Error).message}`);
      }
      return send(res, 200, { sent: true });
    }
    if (route === 'POST /api/schedules/jobs') {
      const b = await readJson(req);
      const name = String(b['name'] ?? '').trim();
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/.test(name)) throw new HttpProblem(400, 'Name: letters, digits, dot, dash or underscore, no spaces.');
      const report = String(b['report'] ?? '');
      if (!isSpecialJob(report) && !findReport(report)) throw new HttpProblem(400, 'Choose a report.');
      const when = b['when'] as When;
      const problems = when ? validateWhen(when) : ['Choose when it runs.'];
      if (problems.length) throw new HttpProblem(400, problems.join(' '));
      const formats = (Array.isArray(b['formats']) ? b['formats'] : ['xlsx']).map(String).filter((f) => ['xlsx', 'csv', 'html', 'json'].includes(f));
      if (!formats.length) throw new HttpProblem(400, 'Choose at least one file type.');
      const to = (Array.isArray(b['emailTo']) ? b['emailTo'] : String(b['emailTo'] ?? '').split(/[,;\s]+/)).map((x) => String(x).trim()).filter(Boolean);
      for (const a of to) if (!/^[^\s@]+@[^\s@]+$/.test(a)) throw new HttpProblem(400, `"${a}" is not an email address.`);
      if (to.length && !cfg.email) throw new HttpProblem(400, 'Save the email settings first, or leave the recipients empty.');
      const lowerTo = to.map((a) => a.toLowerCase());
      const allowUnverified = (Array.isArray(b['allowUnverified']) ? b['allowUnverified'].map(String) : []).filter((a) => lowerTo.includes(a.toLowerCase()));
      if (to.length) {
        if (!transport) throw new HttpProblem(409, 'Connect to a tenant first, so the recipients can be checked against ISC.');
        const checks = await checkRecipients(transport, to, allowUnverified);
        const refused = checks.filter((c) => !c.ok);
        if (refused.length) {
          return send(res, 400, {
            error: 'Report files only go to active identities in ISC. Fix these addresses, or mark a shared mailbox or distribution list as allowed.',
            problems: refused.map((r) => `${r.email}: ${r.reason}`),
            recipients: checks,
          });
        }
      }
      const kind = b['webhookKind'] ? String(b['webhookKind']) : '';
      const hookUrl = typeof b['webhookUrl'] === 'string' ? b['webhookUrl'].trim() : '';
      if (kind && !['teams', 'slack', 'json'].includes(kind)) throw new HttpProblem(400, 'Unknown chat type.');
      if (hookUrl && !/^https:\/\//i.test(hookUrl)) throw new HttpProblem(400, 'The webhook address must start with https://');
      const previous = typeof b['previousName'] === 'string' ? b['previousName'] : undefined;
      const others = cfg.jobs.filter((j) => j.name !== (previous ?? name));
      if (others.some((j) => j.name === name)) throw new HttpProblem(400, `A schedule named "${name}" already exists.`);
      const params = (b['params'] && typeof b['params'] === 'object' ? b['params'] : {}) as Record<string, unknown>;
      for (const k of Object.keys(params)) if (params[k] === '' || params[k] === null) delete params[k];
      const job: RawJob = {
        name,
        report,
        schedule: whenToCron(when),
        ...(Object.keys(params).length ? { params } : {}),
        formats,
        ...(['rows', 'new'].includes(b['sendWhen'] as string) ? { sendWhen: b['sendWhen'] as 'rows' | 'new' } : b['skipWhenEmpty'] === true ? { sendWhen: 'rows' as const } : {}),
        ...(to.length ? { email: { to, ...(allowUnverified.length ? { allowUnverified } : {}) } } : {}),
        ...(kind ? { webhook: { url: `env:${webhookSecret(name)}`, kind: kind as 'teams' | 'slack' | 'json' } } : {}),
      };
      const secrets = readSecrets(home);
      if (kind && !hookUrl && !secrets[webhookSecret(previous ?? name)]) throw new HttpProblem(400, 'Paste the Teams or Slack webhook address.');
      if (!to.length && !kind) throw new HttpProblem(400, 'Add at least one email recipient or a Teams/Slack webhook, so the report goes somewhere.');
      // Move or set the webhook secret.
      const changes: Record<string, string | undefined> = {};
      if (previous && previous !== name) changes[webhookSecret(previous)] = undefined;
      if (kind) changes[webhookSecret(name)] = hookUrl || secrets[webhookSecret(previous ?? name)];
      else changes[webhookSecret(name)] = undefined;
      writeSecrets(changes, home);
      cfg.jobs = previous ? cfg.jobs.map((j) => (j.name === previous ? job : j)) : [...cfg.jobs, job];
      writeSchedules(cfg, home);
      // Keep an existing automatic run in step with the new time or name.
      if (previous && (await queryTask(previous, exec, home).catch(() => null))) {
        await disableTask(previous, exec, home);
        await enableTask(name, when, exec, home);
      }
      return send(res, 200, { saved: name });
    }
    const named = /^(DELETE|POST) \/api\/schedules\/jobs\/([A-Za-z0-9._-]+)(\/run|\/automatic|\/run-status)?$/.exec(route);
    if (named) {
      const [, method, name, action] = named;
      const job = cfg.jobs.find((j) => j.name === name);
      if (!job) throw new HttpProblem(404, 'Unknown schedule');
      if (method === 'DELETE' && !action) {
        await disableTask(name!, exec, home).catch(() => undefined);
        cfg.jobs = cfg.jobs.filter((j) => j.name !== name);
        writeSchedules(cfg, home);
        writeSecrets({ [webhookSecret(name!)]: undefined }, home);
        return send(res, 200, { deleted: name });
      }
      if (method === 'POST' && action === '/automatic') {
        const b = await readJson(req);
        if (b['on'] === false) {
          await disableTask(name!, exec, home);
          return send(res, 200, { automatic: null });
        }
        if (!readSecrets(home)['ISC_CLIENT_SECRET'] && !baseEnv['ISC_CLIENT_SECRET']) {
          throw new HttpProblem(400, 'Automatic runs need your tenant details saved on this computer. Click "Remember my tenant" first.');
        }
        const when = cronToWhen(job.schedule);
        if (!when) throw new HttpProblem(400, 'Edit the schedule and choose daily, weekly or monthly first.');
        await enableTask(name!, when, exec, home);
        return send(res, 200, { automatic: await queryTask(name!, exec, home) });
      }
      if (method === 'POST' && action === '/run') {
        const t = transport;
        if (!t) throw new HttpProblem(409, 'Connect to a tenant first.');
        const runId = randomBytes(6).toString('hex');
        scheduleRuns.set(runId, { state: 'running' });
        const e = { ...env(), ISC_BASE_URL: 'screen', ISC_CLIENT_ID: 'screen', ISC_CLIENT_SECRET: 'screen' };
        const config = parseConfig({ ...cfg, jobs: [job], tenant: undefined }, schedulesPath(home), e);
        runJob(config, config.jobs[0]!, { transport: t, mailer: opts.mailer, fetch: opts.fetch, log: (l) => log(l) }).then((outcome) => {
          scheduleRuns.set(runId, { state: 'done', outcome });
        });
        return send(res, 202, { run: runId });
      }
    }
    const status = /^GET \/api\/schedules\/runs\/([a-f0-9]+)$/.exec(route);
    if (status) {
      const r = scheduleRuns.get(status[1]!);
      if (!r) throw new HttpProblem(404, 'Unknown run');
      return send(res, 200, r);
    }
    throw new HttpProblem(404, 'Not found');
  };

  const page = (res: ServerResponse, status: number, title: string, text: string) => {
    res.writeHead(status, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
    });
    const esc = (x: string) => x.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    res.end(
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title>` +
        '<style>body{font:15px -apple-system,Segoe UI,Roboto,Arial,sans-serif;background:#f6f7fb;color:#1f2937;display:flex;align-items:center;justify-content:center;height:90vh}div{background:#fff;border:1px solid #e5e7eb;border-radius:10px;padding:28px 32px;max-width:520px}h1{font-size:19px;margin:0 0 8px}</style>' +
        `</head><body><div><h1>${esc(title)}</h1><p>${esc(text)}</p></div>` +
        (status === 200 ? '<script>setTimeout(function(){window.close()},1500)</script>' : '') +
        '</body></html>',
    );
  };

  /** ISC sends the user back here after sign-in. The one-time state proves the request came from this screen. */
  const callback = async (url: URL, res: ServerResponse) => {
    const state = url.searchParams.get('state') ?? '';
    const pending = pendingLogins.get(state);
    pendingLogins.delete(state);
    if (!pending || Date.now() - pending.created > 10 * 60_000) {
      return page(res, 400, 'Sign-in not completed', 'This sign-in link is unknown or expired. Go back to IdentityScope and click "Sign in with SailPoint" again.');
    }
    const error = url.searchParams.get('error');
    if (error) return page(res, 400, 'Sign-in not completed', `ISC answered: ${url.searchParams.get('error_description') ?? error}`);
    const code = url.searchParams.get('code');
    if (!code) return page(res, 400, 'Sign-in not completed', 'ISC did not send a sign-in code.');
    try {
      const tokens = await exchangeCode(pending, code, opts.fetch);
      const session = new SignInSession(pending, tokens, opts.fetch);
      const t = opts.transportFactory
        ? opts.transportFactory({ baseUrl: pending.baseUrl, clientId: '', clientSecret: '', tokenProvider: session.token } as never)
        : new HttpTransport({ baseUrl: pending.baseUrl, tokenProvider: session.token, onWait: noteWait });
      await stopDemo();
      transport = counted(t);
      rawIsc = t instanceof HttpTransport ? t : undefined;
      tenant = t.label;
      apiBase = normalizeBaseUrl(pending.baseUrl);
      creds = undefined;
      signedInAs = session.user ?? '';
      lookups.clear();
      log(`signed in to ${tenant}${signedInAs ? ` as ${signedInAs}` : ''}`);
      return page(res, 200, 'Signed in', 'You are signed in to IdentityScope. This tab closes by itself; if it does not, close it and go back to the IdentityScope tab.');
    } catch (e) {
      return page(res, 400, 'Sign-in not completed', (e as Error).message);
    }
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
        if (url.pathname === '/callback' && req.method === 'GET') {
          await callback(url, res);
          return;
        }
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
        if (!keyOk(key)) throw new HttpProblem(401, 'This page is out of date. Open the address printed by "identityscope ui" again.');
        await api(req, res, url);
      } catch (e) {
        const err = e as Error & { problems?: string[] };
        const status = e instanceof HttpProblem ? e.status : e instanceof DefinitionError ? 400 : 500;
        if (status !== 401 && status !== 404) noteError(`${status} ${url.pathname}: ${err.message.split('\n')[0]}`);
        if (!res.headersSent) send(res, status, { error: err.message.split('\n')[0], problems: err.problems ?? [] });
      }
    })();
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? 0, '127.0.0.1', () => resolve());
  });
  port = (server.address() as AddressInfo).port;
  if (opts.demo) await startDemo();
  return {
    url: `http://127.0.0.1:${port}/#k=${token}`,
    token,
    close: () =>
      new Promise<void>((r) => {
        void stopDemo();
        clearInterval(guard);
        try {
          unlinkSync(activityFile);
        } catch {
          /* nothing was running */
        }
        server.closeAllConnections?.();
        server.close(() => r());
      }),
  };
}
