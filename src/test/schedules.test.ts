import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { cronToWhen, describeWhen, planTask, validateWhen, whenToCron, type Exec } from '../node/schedules.js';
import { mergedEnv, readSecrets, writeSecrets } from '../node/secrets.js';
import { startUiServer, type UiServer } from '../node/ui-server.js';
import { startMockIsc, type MockIsc } from './mock-isc.js';

describe('schedule times', () => {
  it('turns daily, weekly and monthly choices into cron and back', () => {
    const cases = [
      { every: 'day', time: '07:30' },
      { every: 'week', time: '08:00', weekday: 1 },
      { every: 'month', time: '06:05', day: 15 },
    ] as const;
    assert.deepEqual(cases.map((w) => whenToCron(w)), ['30 7 * * *', '0 8 * * 1', '5 6 15 * *']);
    for (const w of cases) assert.deepEqual(cronToWhen(whenToCron(w)), w);
    assert.equal(cronToWhen('0 8 * * 1-5'), null, 'other patterns are shown as custom');
    assert.equal(describeWhen(cronToWhen('0 8 * * 1')), 'Every Monday at 08:00');
    assert.equal(describeWhen(null, '0 8 * * 1-5'), 'custom (0 8 * * 1-5)');
    assert.deepEqual(validateWhen({ every: 'month', time: '25:00', day: 31 }), ['Time must look like 08:00.', 'Day of the month must be 1 to 28.']);
  });

  it('plans a Windows task that runs one job through a short .cmd file', () => {
    const p = planTask('weekly-leavers', { every: 'week', time: '08:00', weekday: 1 }, 'C:\\Users\\Surendra Vitla\\.isc-reports', 'C:\\Program Files\\nodejs\\node.exe', 'C:\\npm\\cli.js');
    assert.deepEqual(p.create, ['/Create', '/F', '/TN', 'ISC Reports\\weekly-leavers', '/TR', `"${p.wrapperPath}"`, '/SC', 'WEEKLY', '/ST', '08:00', '/D', 'MON']);
    assert.match(p.wrapper, /"C:\\Program Files\\nodejs\\node\.exe" "C:\\npm\\cli\.js" schedule ".*schedules\.yaml" --once --job "weekly-leavers" >> ".*weekly-leavers\.log" 2>&1/);
    assert.ok(p.wrapper.includes('\r\n'), 'Windows line endings');
    assert.ok(`"${p.wrapperPath}"`.length < 261, 'fits Task Scheduler\'s command limit');
    const exe = planTask('daily', { every: 'day', time: '07:00' }, 'C:\\h', 'C:\\Tools\\ISC Reports.exe', null);
    assert.match(exe.wrapper, /"C:\\Tools\\ISC Reports\.exe" schedule "C:\\h.schedules\.yaml" --once --job "daily"/);
    const monthly = planTask('m', { every: 'month', time: '06:00', day: 1 }, 'C:\\h');
    assert.deepEqual(monthly.create.slice(-4), ['MONTHLY', '/ST', '06:00', '/D', '1'].slice(-4));
  });
});

describe('saved secrets', () => {
  it('are stored owner-only and lose to environment variables', () => {
    const home = mkdtempSync(join(tmpdir(), 'iscr-sec-'));
    writeSecrets({ ISC_CLIENT_SECRET: 'saved', SMTP: 'pw' }, home);
    if (process.platform !== 'win32') assert.equal(statSync(join(home, 'secrets.json')).mode & 0o777, 0o600);
    assert.equal(mergedEnv({ ISC_CLIENT_SECRET: 'from-env' }, home)['ISC_CLIENT_SECRET'], 'from-env');
    assert.equal(mergedEnv({}, home)['ISC_CLIENT_SECRET'], 'saved');
    writeSecrets({ SMTP: undefined }, home);
    assert.deepEqual(readSecrets(home), { ISC_CLIENT_SECRET: 'saved' });
  });
});

describe('Schedules page API', () => {
  let mock: MockIsc;
  let ui: UiServer;
  let base: string;
  const home = mkdtempSync(join(tmpdir(), 'iscr-home-'));
  const tasks: string[][] = [];
  const mails: Record<string, unknown>[] = [];
  const posts: string[] = [];
  const existing = new Set<string>();
  const exec: Exec = async (_cmd, args) => {
    tasks.push(args);
    const name = args[args.indexOf('/TN') + 1]!;
    if (args[0] === '/Create') existing.add(name);
    if (args[0] === '/Delete') existing.delete(name);
    if (args[0] === '/Query') {
      return existing.has(name)
        ? { code: 0, stdout: 'TaskName: x\nNext Run Time:      11/30/2026 8:00:00 AM\n', stderr: '' }
        : { code: 1, stdout: '', stderr: 'ERROR: not found' };
    }
    return { code: 0, stdout: 'SUCCESS', stderr: '' };
  };

  before(async () => {
    mock = await startMockIsc();
    ui = await startUiServer({
      home,
      env: {},
      exec,
      mailer: { sendMail: async (m) => void mails.push(m) },
      fetch: (async (url: string) => {
        posts.push(url);
        return new Response('1', { status: 200 });
      }) as unknown as typeof fetch,
    });
    base = ui.url.split('/#')[0]!;
  });
  after(async () => {
    await ui.close();
    await mock.close();
  });

  const call = async (path: string, method = 'GET', body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'x-isc-reports-key': ui.token, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: (await res.json()) as Record<string, any> };
  };

  it('starts empty', async () => {
    const r = await call('/api/schedules');
    assert.deepEqual(r.data['jobs'], []);
    assert.equal(r.data['email'], null);
    assert.equal(r.data['remembered'], false);
  });

  it('saves email settings with the password kept out of the schedules file, and sends a test', async () => {
    assert.equal((await call('/api/schedules/email', 'PUT', { host: '', from: '' })).status, 400);
    const r = await call('/api/schedules/email', 'PUT', { host: 'smtp.example.com', port: 587, user: 'reports', password: 'pw123', from: 'Reports <r@example.com>' });
    assert.equal(r.status, 200);
    const file = readFileSync(join(home, 'schedules.yaml'), 'utf8');
    assert.ok(!file.includes('pw123'));
    assert.match(file, /password: env:ISC_REPORTS_SMTP_PASSWORD/);
    assert.equal(readSecrets(home)['ISC_REPORTS_SMTP_PASSWORD'], 'pw123');
    const s = await call('/api/schedules');
    assert.equal(s.data['email'].passwordSaved, true);
    assert.equal(JSON.stringify(s.data).includes('pw123'), false, 'the password is never sent to the page');
    assert.equal((await call('/api/schedules/email/test', 'POST', { to: 'alice@example.com' })).status, 409, 'needs a connection to check the address');
    await call('/api/connect', 'POST', { baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
    const refused = await call('/api/schedules/email/test', 'POST', { to: 'nobody@example.com' });
    assert.equal(refused.status, 400);
    assert.match(refused.data['error'], /no identity in ISC has this email/);
    assert.equal((await call('/api/schedules/email/test', 'POST', { to: 'alice@example.com' })).status, 200);
    assert.equal(mails.at(-1)!['to'], 'alice@example.com');
  });

  it('validates and saves a schedule, keeping the webhook address secret', async () => {
    const bad = await call('/api/schedules/jobs', 'POST', { name: 'has space', report: 'all-sources', when: { every: 'day', time: '08:00' } });
    assert.equal(bad.status, 400);
    const nowhere = await call('/api/schedules/jobs', 'POST', { name: 'x', report: 'all-sources', when: { every: 'day', time: '08:00' }, formats: ['xlsx'] });
    assert.match(nowhere.data['error'], /goes somewhere/);
    const job = {
      name: 'weekly-orphans',
      report: 'uncorrelated-accounts',
      params: { sourceName: 'Salesforce', sourceId: '' },
      when: { every: 'week', time: '08:00', weekday: 1 },
      formats: ['xlsx', 'csv'],
      emailTo: 'alice@example.com; audit@example.com; carl@example.com',
      webhookKind: 'teams',
      webhookUrl: 'https://hooks.example.com/secret-path',
    };
    const refused = await call('/api/schedules/jobs', 'POST', job);
    assert.equal(refused.status, 400);
    assert.deepEqual(refused.data['problems'], [
      'audit@example.com: no identity in ISC has this email',
      'carl@example.com: the identity with this email is inactive or has left',
    ]);
    assert.equal(refused.data['recipients'][0].identity, 'Alice Ng');
    const leaverAllowed = await call('/api/schedules/jobs', 'POST', { ...job, allowUnverified: ['audit@example.com', 'carl@example.com'] });
    assert.equal(leaverAllowed.status, 400, 'a leaver is not a shared mailbox');
    const ok = await call('/api/schedules/jobs', 'POST', { ...job, emailTo: 'alice@example.com; audit@example.com', allowUnverified: ['audit@example.com'] });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    const file = readFileSync(join(home, 'schedules.yaml'), 'utf8');
    assert.ok(!file.includes('secret-path'));
    assert.match(file, /schedule: 0 8 \* \* 1/);
    const list = (await call('/api/schedules')).data['jobs'] as any[];
    assert.equal(list[0].whenText, 'Every Monday at 08:00');
    assert.deepEqual(list[0].emailTo, ['alice@example.com', 'audit@example.com']);
    assert.deepEqual(list[0].allowUnverified, ['audit@example.com']);
    assert.deepEqual(list[0].params, { sourceName: 'Salesforce' });
    assert.equal(list[0].webhookSaved, true);
    assert.equal(list[0].automatic, null);
  });

  it('runs a schedule now through the signed-in session', async () => {
    await call('/api/disconnect', 'POST', {});
    assert.equal((await call('/api/schedules/jobs/weekly-orphans/run', 'POST', {})).status, 409, 'needs a connection');
    await call('/api/connect', 'POST', { baseUrl: mock.url, clientId: 'test-client', clientSecret: 'test-secret' });
    const started = await call('/api/schedules/jobs/weekly-orphans/run', 'POST', {});
    assert.equal(started.status, 202);
    let s: Record<string, any> = {};
    for (let i = 0; i < 100; i++) {
      s = (await call(`/api/schedules/runs/${started.data['run']}`)).data;
      if (s['state'] === 'done') break;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.equal(s['outcome'].ok, true, s['outcome'].error);
    assert.equal(s['outcome'].rows, 1);
    assert.equal(mails.at(-1)!['subject'], 'Accounts not linked to any person: 1 rows (2026-11-23)'.replace('2026-11-23', String((mails.at(-1)!['subject'] as string).slice(-11, -1))));
    assert.deepEqual(posts, ['https://hooks.example.com/secret-path']);
    assert.ok(existsSync(join(home, 'output', 'weekly-orphans')));
  });

  it('turns automatic runs on only after the tenant is remembered, and off again', async () => {
    const refused = await call('/api/schedules/jobs/weekly-orphans/automatic', 'POST', { on: true });
    assert.equal(refused.status, 400);
    assert.match(refused.data['error'], /Remember my tenant/);
    assert.equal((await call('/api/remember', 'POST', { remember: true })).status, 200);
    assert.equal(readSecrets(home)['ISC_CLIENT_SECRET'], 'test-secret');
    const on = await call('/api/schedules/jobs/weekly-orphans/automatic', 'POST', { on: true });
    assert.equal(on.status, 200, JSON.stringify(on.data));
    assert.deepEqual(on.data['automatic'], { next: '11/30/2026 8:00:00 AM' });
    const create = tasks.find((a) => a[0] === '/Create')!;
    assert.deepEqual(create.slice(0, 4), ['/Create', '/F', '/TN', 'ISC Reports\\weekly-orphans']);
    assert.ok(existsSync(join(home, 'tasks', 'weekly-orphans.cmd')));
    const list = (await call('/api/schedules')).data['jobs'] as any[];
    assert.equal(list[0].automatic.next, '11/30/2026 8:00:00 AM');
    await call('/api/schedules/jobs/weekly-orphans/automatic', 'POST', { on: false });
    assert.ok(tasks.some((a) => a[0] === '/Delete'));
    assert.ok(!existsSync(join(home, 'tasks', 'weekly-orphans.cmd')));
  });

  it('renames a schedule and deletes it with its secret', async () => {
    const r = await call('/api/schedules/jobs', 'POST', {
      previousName: 'weekly-orphans',
      name: 'orphans',
      report: 'uncorrelated-accounts',
      when: { every: 'day', time: '07:00' },
      formats: ['xlsx'],
      webhookKind: 'teams',
      webhookUrl: '',
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(readSecrets(home)['ISC_REPORTS_WEBHOOK_ORPHANS'], 'https://hooks.example.com/secret-path', 'the saved webhook moves with the rename');
    assert.equal(readSecrets(home)['ISC_REPORTS_WEBHOOK_WEEKLY_ORPHANS'], undefined);
    assert.equal((await call('/api/schedules/jobs/orphans', 'DELETE')).status, 200);
    assert.deepEqual((await call('/api/schedules')).data['jobs'], []);
    assert.equal(readSecrets(home)['ISC_REPORTS_WEBHOOK_ORPHANS'], undefined);
  });
});
