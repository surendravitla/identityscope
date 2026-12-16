import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { HttpTransport } from '../core/http-transport.js';
import { ConfigError, parseConfig } from '../node/config.js';
import { runOnce, startScheduler } from '../node/runner.js';
import { NOW, startMockIsc, type MockIsc } from './mock-isc.js';

const run = promisify(execFile);
const CLI = fileURLToPath(new URL('../node/cli.js', import.meta.url));

let mock: MockIsc;
let transport: HttpTransport;
before(async () => {
  mock = await startMockIsc();
  transport = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
});
after(() => mock.close());

const env = { ISC_BASE_URL: 'https://acme.api.identitynow.com', ISC_CLIENT_ID: 'id', ISC_CLIENT_SECRET: 'secret', SMTP_PASSWORD: 'pw', HOOK: 'https://hooks.example.com/x' };

function config(jobs: unknown[], extra: Record<string, unknown> = {}, dir = mkdtempSync(join(tmpdir(), 'iscr-run-'))) {
  return parseConfig(
    {
      output: { dir: 'out' },
      email: { host: 'smtp.example.com', port: 587, user: 'reports', password: 'env:SMTP_PASSWORD', from: 'IAM Reports <iam@example.com>' },
      jobs,
      ...extra,
    },
    join(dir, 'schedules.yaml'),
    env,
  );
}

describe('runner configuration', () => {
  it('reads secrets from the environment and resolves paths next to the file', () => {
    const c = config([{ name: 'weekly', report: 'uncorrelated-accounts', schedule: '0 8 * * 1' }]);
    assert.equal(c.tenant.clientSecret, 'secret');
    assert.equal(c.email?.password, 'pw');
    assert.ok(c.output.dir.endsWith('/out'));
    assert.deepEqual(c.jobs[0]!.formats, ['xlsx']);
    assert.deepEqual(c.warnings, []);
  });

  it('warns when a secret is written in the file', () => {
    const c = parseConfig(
      { tenant: { baseUrl: 'acme', clientId: 'a', clientSecret: 'plain' }, jobs: [{ name: 'j', report: 'x' }] },
      '/tmp/c.yaml',
      {},
    );
    assert.match(c.warnings[0]!, /tenant.clientSecret is written in the file/);
  });

  it('lists every problem at once', () => {
    assert.throws(
      () =>
        parseConfig(
          {
            timezone: 'Mars/Base',
            jobs: [
              { name: 'a', report: 'r', formats: ['pdf'], schedule: 'weekly', email: { to: ['not-an-address'] } },
              { name: 'a', report: '' },
            ],
          },
          '/tmp/c.yaml',
          {},
        ),
      (e: ConfigError) => {
        const text = e.problems.join('\n');
        for (const s of ['ISC_BASE_URL is not set', 'unknown time zone', 'formats: choose from', 'schedule: use a cron', 'not an email address', 'add an "email" server section', 'used twice', 'report: required']) {
          assert.ok(text.includes(s), `missing: ${s}\n${text}`);
        }
        return true;
      },
    );
  });
});

describe('scheduled jobs', () => {
  it('runs a job, saves files, emails attachments and posts a summary', async () => {
    const sent: Record<string, unknown>[] = [];
    const posts: { url: string; body: unknown }[] = [];
    const c = config([
      {
        name: 'orphans',
        report: 'uncorrelated-accounts',
        formats: ['xlsx', 'csv'],
        email: { to: 'alice@example.com, iam-team@example.com', subject: '{report} - {rows}', allowUnverified: ['iam-team@example.com'] },
        webhook: { url: 'env:HOOK', kind: 'teams' },
      },
    ]);
    const [o] = await runOnce(c, [], {
      transport,
      now: () => NOW,
      log: () => {},
      mailer: { sendMail: async (m) => void sent.push(m) },
      fetch: (async (url: string, init: RequestInit) => {
        posts.push({ url, body: JSON.parse(String(init.body)) });
        return new Response('1', { status: 200 });
      }) as unknown as typeof fetch,
    });
    assert.equal(o!.ok, true, o!.error);
    assert.equal(o!.rows, 4);
    assert.equal(o!.files.length, 2);
    for (const f of o!.files) assert.ok(existsSync(f));
    assert.match(o!.files[0]!, /orphans\/orphans-20261120-120000\.xlsx$/);
    assert.equal(sent.length, 1);
    const mail = sent[0]!;
    assert.deepEqual(mail['to'], ['alice@example.com', 'iam-team@example.com']);
    assert.equal(mail['subject'], 'Uncorrelated accounts (not linked to an identity) - 4');
    const attachments = mail['attachments'] as { filename: string }[];
    assert.deepEqual(
      attachments.map((a) => a.filename),
      ['orphans-20261120-120000.xlsx', 'orphans-20261120-120000.csv'],
    );
    assert.ok(!String(mail['html']).includes('svc-backup'), 'no row data in the email body by default');
    assert.equal(posts.length, 1);
    assert.equal(posts[0]!.url, 'https://hooks.example.com/x');
    assert.ok(!JSON.stringify(posts[0]!.body).includes('svc-backup'), 'no row data in chat messages');
    assert.match(JSON.stringify(posts[0]!.body), /AdaptiveCard/);
  });

  it('locks an application owner to their own source', async () => {
    const c = config([
      {
        name: 'sf-owner',
        report: 'application-accounts',
        params: { sources: ['src-sf'] },
        scope: { field: 'account.source.name', op: 'eq', value: 'Salesforce' },
        formats: ['json'],
      },
      {
        name: 'sf-owner-tries-ad',
        report: 'application-accounts',
        params: { sources: ['src-ad'] },
        scope: { field: 'account.source.name', op: 'eq', value: 'Salesforce' },
        formats: ['json'],
      },
    ]);
    const [own, other] = await runOnce(c, [], { transport, now: () => NOW, log: () => {} });
    assert.equal(own!.rows, 3);
    assert.equal(other!.rows, 0, 'the scope wins over the parameters');
    const json = JSON.parse(readFileSync(own!.files[0]!, 'utf8')) as { scope: unknown; rows: unknown[] };
    assert.deepEqual(json.scope, { field: 'account.source.name', op: 'eq', value: 'Salesforce' });
  });

  it('skips sending when there is nothing to report', async () => {
    let sent = 0;
    const c = config([{ name: 'quiet', report: 'uncorrelated-accounts', params: { sources: ['src-wd'] }, skipWhenEmpty: true, email: { to: ['a@example.com'] } }]);
    const [o] = await runOnce(c, [], { transport, now: () => NOW, log: () => {}, mailer: { sendMail: async () => void sent++ } });
    assert.equal(o!.ok, true);
    assert.equal(o!.skipped, 'no rows');
    assert.equal(sent, 0);
    assert.equal(o!.files.length, 0);
  });

  it('reports a failure without stopping the other jobs', async () => {
    const c = config([
      { name: 'broken', report: 'no-such-report' },
      { name: 'fine', report: 'sources-needing-attention', formats: ['csv'] },
    ]);
    const outcomes = await runOnce(c, [], { transport, now: () => NOW, log: () => {} });
    assert.equal(outcomes[0]!.ok, false);
    assert.match(outcomes[0]!.error!, /Unknown report "no-such-report"/);
    assert.equal(outcomes[1]!.ok, true);
    await assert.rejects(runOnce(c, ['nope'], { transport, log: () => {} }), /Unknown job\(s\): nope/);
  });

  it('keeps email failures visible', async () => {
    const c = config([{ name: 'mailfail', report: 'sources-needing-attention', email: { to: ['alice@example.com'] } }]);
    const [o] = await runOnce(c, [], {
      transport,
      now: () => NOW,
      log: () => {},
      mailer: {
        sendMail: async () => {
          throw new Error('535 authentication failed');
        },
      },
    });
    assert.equal(o!.ok, false);
    assert.match(o!.error!, /email failed: 535/);
    assert.equal(o!.files.length, 1, 'the file is still saved');
  });

  it('only emails active ISC identities, and records each delivery', async () => {
    const sent: Record<string, unknown>[] = [];
    const dir = mkdtempSync(join(tmpdir(), 'iscr-rcpt-'));
    const c = config(
      [{ name: 'guarded', report: 'sources-needing-attention', formats: ['csv'], email: { to: ['alice@example.com', 'carl@example.com', 'nobody@example.com', 'Alice@Example.com'] } }],
      {},
      dir,
    );
    const lines: string[] = [];
    const [o] = await runOnce(c, [], { transport, now: () => NOW, log: (l) => lines.push(l), mailer: { sendMail: async (m) => void sent.push(m) } });
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0]!['to'], ['alice@example.com', 'Alice@Example.com']);
    assert.equal(o!.ok, false, 'refused recipients are reported');
    assert.match(o!.error!, /carl@example\.com \(the identity with this email is inactive or has left\)/);
    assert.match(o!.error!, /nobody@example\.com \(no identity in ISC has this email\)/);
    const log = readFileSync(join(dir, 'logs', 'deliveries.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
    assert.equal(log.length, 1);
    assert.deepEqual(log[0]!['to'], ['alice@example.com', 'Alice@Example.com']);
    assert.equal(log[0]!['report'], 'sources-needing-attention');
  });

  it('sends nothing when no recipient passes the check', async () => {
    let sent = 0;
    const c = config([{ name: 'none', report: 'sources-needing-attention', email: { to: ['dana@example.com'] } }]);
    const [o] = await runOnce(c, [], { transport, now: () => NOW, log: () => {}, mailer: { sendMail: async () => void sent++ } });
    assert.equal(sent, 0, 'Dana is in lifecycle state "inactive"');
    assert.equal(o!.ok, false);
  });

  it('deletes only its own old files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'iscr-keep-'));
    const out = join(dir, 'out', 'keep');
    mkdirSync(out, { recursive: true });
    const old = join(out, 'keep-20250101-000000.csv');
    const foreign = join(out, 'notes.csv');
    writeFileSync(old, 'x');
    writeFileSync(foreign, 'x');
    const longAgo = new Date('2025-01-01T00:00:00Z');
    utimesSync(old, longAgo, longAgo);
    utimesSync(foreign, longAgo, longAgo);
    const c = config([{ name: 'keep', report: 'sources-needing-attention', formats: ['csv'] }], { output: { dir: 'out', keepDays: 30 } }, dir);
    await runOnce(c, [], { transport, now: () => NOW, log: () => {} });
    const files = readdirSync(out);
    assert.ok(!files.includes('keep-20250101-000000.csv'));
    assert.ok(files.includes('notes.csv'));
    assert.ok(files.some((f) => /^keep-20261120-120000\.csv$/.test(f)));
  });

  it('schedules jobs in their time zone', () => {
    const c = config([
      { name: 'monday', report: 'sources-needing-attention', schedule: '0 8 * * 1', timezone: 'America/New_York' },
      { name: 'manual', report: 'sources-needing-attention' },
    ]);
    const lines: string[] = [];
    const s = startScheduler(c, { transport, log: (l) => lines.push(l) });
    try {
      const next = s.next();
      assert.equal(next.length, 1);
      const at = new Date(next[0]!.at!);
      const local = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', hour12: false }).format(at);
      assert.equal(local, 'Mon, 08');
      assert.ok(lines.some((l) => l.includes('[manual] has no schedule')));
    } finally {
      s.stop();
    }
  });
});

describe('command line', () => {
  const cliEnv = () => ({ ...process.env, ISC_BASE_URL: mock.url, ISC_CLIENT_ID: 'test-client', ISC_CLIENT_SECRET: 'test-secret' });

  it('lists reports and fields', async () => {
    const { stdout } = await run(process.execPath, [CLI, 'list']);
    assert.match(stdout, /terminated-users-with-active-accounts\s+Terminated identities with active accounts\s+\[lifecycleStates\?, sources\?\]/);
    const fields = await run(process.execPath, [CLI, 'fields', 'identities']);
    assert.match(fields.stdout, /identity\.attributes\.cloudLifecycleState\s+Lifecycle state/);
    assert.match(fields.stdout, /after "expand: identity\.accounts as account":/);
  });

  it('runs a report to a file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'iscr-cli-'));
    const { stdout, stderr } = await run(process.execPath, [CLI, 'run', 'privileged-access', '--format', 'csv,html', '--out', dir], { env: cliEnv() });
    const files = stdout.trim().split('\n');
    assert.equal(files.length, 2);
    assert.match(readFileSync(files[0]!, 'utf8'), /Alice Ng/);
    assert.match(stderr, /2 rows in/);
  });

  it('runs a custom report file with parameters', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'iscr-cli-'));
    const file = join(dir, 'my.yaml');
    writeFileSync(
      file,
      'id: my-report\nname: Mine\nparams:\n  dept: { type: string, required: true }\nfrom: { dataset: identities }\nwhere: { field: identity.attributes.department, op: eq, value: "${dept}" }\ncolumns:\n  - { field: identity.displayName, label: Name }\n',
    );
    const { stdout } = await run(process.execPath, [CLI, 'run', file, '--param', 'dept=it', '--format', 'json', '--out', join(dir, 'r.json')], { env: cliEnv() });
    const data = JSON.parse(readFileSync(stdout.trim(), 'utf8')) as { rows: string[][] };
    assert.deepEqual(data.rows, [['Dana Fox']]);
  });

  it('validates files and fails on errors', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'iscr-cli-'));
    const bad = join(dir, 'bad.yaml');
    writeFileSync(bad, 'id: x\nname: X\nfrom: { dataset: people }\ncolumns: []\n');
    await assert.rejects(run(process.execPath, [CLI, 'validate', bad]), (e: { code: number; stdout: string }) => {
      assert.equal(e.code, 1);
      assert.match(e.stdout, /from\.dataset: must be one of/);
      return true;
    });
  });

  it('explains missing credentials', async () => {
    const clean = { PATH: process.env['PATH'] ?? '' };
    await assert.rejects(run(process.execPath, [CLI, 'run', 'privileged-access'], { env: clean }), (e: { stderr: string }) => {
      assert.match(e.stderr, /Missing ISC_BASE_URL \(or ISC_TENANT\), ISC_CLIENT_ID, ISC_CLIENT_SECRET/);
      return true;
    });
  });

  it('runs scheduled jobs once and checks configurations', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'iscr-cli-'));
    const cfg = join(dir, 'schedules.yaml');
    writeFileSync(cfg, `output:\n  dir: out\njobs:\n  - name: srcs\n    report: sources-needing-attention\n    schedule: "0 8 * * 1"\n    formats: [csv]\n`);
    const check = await run(process.execPath, [CLI, 'check', cfg], { env: cliEnv() });
    assert.match(check.stdout, /ok {2}srcs: sources-needing-attention at "0 8 \* \* 1" -> csv/);
    const once = await run(process.execPath, [CLI, 'schedule', cfg, '--once'], { env: cliEnv() });
    assert.match(once.stdout, /1 of 1 job\(s\) succeeded/);
    assert.equal(readdirSync(join(dir, 'out', 'srcs')).length, 1);
  });
});

describe('examples', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  it('the example configuration and custom report are valid', async () => {
    const { loadConfig } = await import('../node/config.js');
    const { loadReport } = await import('../node/loader.js');
    const c = loadConfig(join(root, 'examples', 'schedules.yaml'), {
      ISC_BASE_URL: 'acme', ISC_CLIENT_ID: 'a', ISC_CLIENT_SECRET: 'b', SMTP_USER: 'u', SMTP_PASSWORD: 'p',
      TEAMS_WEBHOOK_URL: 'https://example.com/t', SLACK_WEBHOOK_URL: 'https://example.com/s',
    });
    assert.equal(c.jobs.length, 6);
    for (const j of c.jobs) if (!j.report.startsWith('@')) loadReport(j.report, [join(root, 'examples', 'reports')]);
    const custom = loadReport('contractors-ending-soon', [join(root, 'examples', 'reports')]);
    assert.equal(custom.name, 'Contractors ending in the next 30 days');
  });
});

describe('doctor', () => {
  it('checks access, totals, source health and record shapes without names', async () => {
    const { runDoctor } = await import('../node/doctor.js');
    const text = await runDoctor(transport, '9.9.9');
    for (const s of [
      'OK   Access: Sources',
      'OK   Access: Accounts',
      'Identities: 2,604',
      'Inactive identities: 1',
      'Uncorrelated accounts: 4',
      'Privileged entitlements: 2',
      'Sources: 4, without owner: 1',
      'Source status: SOURCE_STATE_HEALTHY 2, SOURCE_STATE_ERROR_ACCOUNT_FILE_IMPORT 1, SOURCE_STATE_UNCHECKED_SOURCE 1',
      'Access item types: ENTITLEMENT',
      'privileged = true:',
    ]) {
      assert.ok(text.includes(s), `missing "${s}" in:\n${text}`);
    }
    for (const secret of ['Alice', 'alice@example.com', 'Carl', 'id-alice', 'test-secret']) assert.ok(!text.includes(secret), `leaked ${secret}`);
  });

  it('checks the other reads the reports rely on and says that nothing was limited', async () => {
    const { runDoctor } = await import('../node/doctor.js');
    const text = await runDoctor(transport, '9.9.9');
    for (const s of ['Access: Roles', 'Access: Access profiles', 'Access: Identity profiles', 'Access: Workflows', 'Access: Transforms', 'Access: Connector rules']) {
      assert.ok(text.includes(s), `missing "${s}" in:\n${text}`);
    }
    assert.match(text, /OK {3}ISC has not limited any request since the program started\./);
  });

  it('names the reason when a read is refused, and lists limited and deprecated calls', async () => {
    const { runDoctor } = await import('../node/doctor.js');
    const { HttpError, deprecatedSeen, limitedSeen, sunsetSeen } = await import('../core/http-transport.js');
    const refusing = {
      label: transport.label,
      request: (r: Parameters<typeof transport.request>[0]) => {
        if (r.path === '/workflows/v1') return Promise.reject(new HttpError(403, 'x', { detail: 'Usage of this feature is disabled for your tenant. Contact support to re-enable' }));
        if (r.path === '/connector-rules/v1') return Promise.reject(new HttpError(404, 'x'));
        if (r.path === '/transforms/v1') return Promise.reject(new HttpError(403, 'x', { detail: 'Forbidden' }));
        return transport.request(r);
      },
    };
    limitedSeen.set('GET /workflow-executions/v1/{id}', 3);
    deprecatedSeen.add('GET /old-things/v1');
    sunsetSeen.set('GET /old-things/v1', '2027-06-30');
    try {
      const text = await runDoctor(refusing, '9.9.9');
      assert.match(text, /WARN Access: Workflows: switched off for the tenant \(HTTP 403\), ISC says: Usage of this feature is disabled/);
      assert.match(text, /WARN Access: Connector rules: not offered \(HTTP 404\)/);
      assert.match(text, /WARN Access: Transforms: no permission, or switched off for the tenant \(HTTP 403\)/);
      assert.match(text, /WARN ISC limited requests since the program started: GET \/workflow-executions\/v1\/\{id\} \(3\)/);
      assert.match(text, /WARN ISC marks these calls as deprecated: GET \/old-things\/v1 \(ends 2027-06-30\)/);
    } finally {
      limitedSeen.clear();
      deprecatedSeen.delete('GET /old-things/v1');
      sunsetSeen.delete('GET /old-things/v1');
    }
  });

  it('warns when the sign-in sees fewer roles than search counts, or is not an org admin', async () => {
    const { runDoctor } = await import('../node/doctor.js');
    const partial = {
      label: transport.label,
      request: async (r: Parameters<typeof transport.request>[0]) => {
        if (r.path === '/roles/v1' && r.query?.['count']) return { data: [{ id: 'r1' }], headers: { 'x-total-count': '40' } };
        if (r.path === '/access-profiles/v1' && r.query?.['count']) return { data: [], headers: { 'x-total-count': '12' } };
        if (r.path === '/personal-access-tokens/v1') return { data: [{ id: 'test-client', name: 'reports', owner: { id: 'owner-1', name: 'Someone' } }], headers: {} };
        if (r.path === '/search/v1') {
          const q = String(((r.body as Record<string, unknown>)['query'] as Record<string, unknown>)['query']);
          const index = ((r.body as Record<string, unknown>)['indices'] as string[])[0];
          if (q === 'id:"owner-1"') return { data: [{ id: 'owner-1', access: [{ type: 'ENTITLEMENT', value: 'ROLE_SUBADMIN', source: { name: 'IdentityNow' } }, { type: 'ENTITLEMENT', value: 'Sales', source: { name: 'Active Directory' } }] }], headers: {} };
          if (r.query?.['count'] && index === 'roles') return { data: [], headers: { 'x-total-count': '312' } };
          if (r.query?.['count'] && index === 'accessprofiles') return { data: [], headers: { 'x-total-count': '12' } };
        }
        return transport.request(r);
      },
    };
    const text = await runDoctor(partial, '9.9.9', 'test-client');
    assert.match(text, /WARN User level of the token owner: ROLE_SUBADMIN, not org admin\./);
    assert.match(text, /WARN What the sign-in sees: the roles list has 40 and search counts 312\./);
    assert.match(text, /OK {3}What the sign-in sees: the access profiles list and search agree \(12\)\./);
    assert.ok(!text.includes('Someone'), 'no names');
    assert.ok(!text.includes('Sales'), 'only ISC user levels');
  });

  it('reports a failed sign-in clearly', async () => {
    const { runDoctor } = await import('../node/doctor.js');
    const bad = new HttpTransport({ baseUrl: mock.url, clientId: 'test-client', clientSecret: 'nope' });
    const text = await runDoctor(bad, '9.9.9');
    assert.match(text, /FAIL Sign-in failed: check ISC_BASE_URL/);
    assert.ok(!text.includes('Identities:'), 'stops after a failed sign-in');
  });
});
