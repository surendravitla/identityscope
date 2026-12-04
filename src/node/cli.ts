#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { parseDefinition, toYaml } from '../core/definition.js';
import { DATASETS } from '../core/datasets.js';
import { runReport } from '../core/engine.js';
import type { DatasetName } from '../core/types.js';
import { builtinReports, builtinSource } from '../reports/library.js';
import { loadConfig } from './config.js';
import { mergedEnv } from './secrets.js';
import { runDoctor } from './doctor.js';
import { forgetSaved, whatIsSaved } from './forget.js';
import { redact } from './support.js';
import { startUiServer } from './ui-server.js';
import { spawn } from 'node:child_process';
import { totalmem } from 'node:os';
import { getHeapStatistics } from 'node:v8';

/**
 * Node.js gives a program a fixed amount of memory (often 2 to 4 GB) whatever the computer has,
 * and that amount can only be set when the program starts. So when the computer has clearly more,
 * IdentityScope starts itself once more with a higher ceiling: 70% of the computer's memory,
 * always leaving 1.5 GB free. IDENTITYSCOPE_MEMORY_MB sets the ceiling by hand; a
 * --max-old-space-size the person passed is left alone. Returns the ceiling to ask for, or
 * undefined when the program should run as it is.
 */
function memoryToAskFor(env: NodeJS.ProcessEnv, args: string[]): number | undefined {
  if (env['IDENTITYSCOPE_MEMORY_SET'] === '1') return undefined;
  if (/max-old-space-size/.test(`${env['NODE_OPTIONS'] ?? ''} ${process.execArgv.join(' ')}`)) return undefined;
  if (args.some((a) => a === '--version' || a === '-v' || a === '--help' || a === '-h') || ['list', 'show', 'help'].includes(args[0] ?? '')) return undefined;
  const now = getHeapStatistics().heap_size_limit / 1048576;
  const byHand = Number(env['IDENTITYSCOPE_MEMORY_MB']);
  if (byHand >= 256) return Math.floor(byHand);
  const ram = totalmem() / 1048576;
  const want = Math.floor(Math.min(ram * 0.7, ram - 1536));
  return want > now * 1.1 ? want : undefined;
}

function openBrowser(url: string): void {
  try {
    const child =
      process.platform === 'win32'
        ? spawn('cmd', ['/c', 'start', '""', url.replace(/&/g, '^&')], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true })
        : spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' });
    child.on('error', () => console.log('Open the address above in your browser.'));
    child.unref();
  } catch {
    console.log('Open the address above in your browser.');
  }
}
import { credentialsFromEnv, transportFor } from './credentials.js';
import { listCustom, loadReport } from './loader.js';
import { isSpecialJob, runOnce, startScheduler } from './runner.js';
import { BUNDLE_VERSION, EXE_VERSION, IS_EXE, IS_NODE_BUNDLE } from './runtime.js';
import { FORMATS, writeOutputs, type Format } from './write.js';

const VERSION = EXE_VERSION ?? BUNDLE_VERSION ?? (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }).version;

const HELP = `identityscope ${VERSION} - custom reports for SailPoint Identity Security Cloud (read-only)

Usage:
  identityscope ui [--port <n>] [--no-open]      Open the report screen in your browser
  identityscope ui --demo                        The same on a made-up tenant: try it without signing in
  identityscope doctor [--out <folder>]          Check the connection, permissions and data; prints a summary safe to share
  identityscope list [--dir <folder>]            Built-in and custom reports
  identityscope show <report>                    Print a report definition (YAML), to copy and customize
  identityscope fields [dataset]                 Datasets and the fields you can use
  identityscope validate <file...>               Check report definition files
  identityscope run <report> [options]           Run a report and save it
      --param name=value     Report parameter (repeatable)
      --format xlsx,csv      Output formats: ${FORMATS.join(', ')} (default xlsx)
      --out <path>           Folder, or a file name when there is one format (default .)
      --preview <n>          Read only the first n records (quick test)
      --group-by <field>     Count rows per value instead of listing them (repeatable)
      --dir <folder>         Folder with custom report definitions
      --tenant <url|name>    Overrides ISC_BASE_URL
  identityscope schedule <config.yaml>           Run the scheduler (keeps running)
      --once                 Run the jobs now and exit (for cron, CI, Task Scheduler)
      --job <name>           Only this job (repeatable, with --once)
  identityscope check <config.yaml>              Check a scheduler configuration
  identityscope forget [--yes]                   Show what this computer has saved about tenants; with --yes, remove it

Credentials (environment): ISC_BASE_URL (https://<tenant>.api.identitynow.com or the tenant name),
ISC_CLIENT_ID, ISC_CLIENT_SECRET. Use a personal access token of a read-only reporting identity.
The SailPoint CLI variables SAIL_BASE_URL, SAIL_CLIENT_ID and SAIL_CLIENT_SECRET also work.
`;

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      param: { type: 'string', multiple: true },
      format: { type: 'string' },
      out: { type: 'string' },
      preview: { type: 'string' },
      'group-by': { type: 'string', multiple: true },
      dir: { type: 'string', multiple: true },
      tenant: { type: 'string' },
      once: { type: 'boolean' },
      port: { type: 'string' },
      'no-open': { type: 'boolean' },
      demo: { type: 'boolean' },
      yes: { type: 'boolean' },
      job: { type: 'string', multiple: true },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });
  if (values.version) {
    console.log(VERSION);
    return 0;
  }
  const [cmd, ...rest] = positionals;
  if (values.help || !cmd || cmd === 'help') {
    console.log(HELP);
    return 0;
  }
  const dirs = values.dir ?? [];

  switch (cmd) {
    case 'ui': {
      // A fixed port, so the sign-in redirect URL registered in ISC (http://localhost:4317/callback) matches.
      const port = values.port !== undefined ? Number(values.port) : 4317;
      if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('--port needs a number between 1 and 65535');
      const uiOpts = { version: VERSION, reportsDir: dirs[0], log: (l: string) => console.log(`  ${l}`), demo: values.demo === true };
      let ui;
      try {
        ui = await startUiServer({ ...uiOpts, port });
      } catch (e) {
        if ((e as { code?: string }).code !== 'EADDRINUSE') throw e;
        console.log(`Port ${port} is in use (is IdentityScope already open?). Using another port; "Sign in with SailPoint" needs port ${port}.`);
        ui = await startUiServer({ ...uiOpts, port: 0 });
      }
      // One failed background read must not close the tool. Say what happened (secrets redacted) and keep serving.
      const survive = (kind: string) => (err: unknown) => {
        const text = redact(String((err as Error)?.stack ?? err)).split('\n').slice(0, 6).join('\n');
        console.error(`\n[${new Date().toISOString().slice(11, 19)}] ${kind} (IdentityScope keeps running):\n${text}\n`);
      };
      process.on('unhandledRejection', survive('A background task failed'));
      process.on('uncaughtException', survive('Unexpected error'));
      console.log(`IdentityScope is running at:\n  ${ui.url}\n`);
      console.log('Keep this window open while you use it. Close it (or press Ctrl+C) to stop.');
      console.log(`Memory it may use: ${Math.round(getHeapStatistics().heap_size_limit / 1048576).toLocaleString('en-US')} MB (set IDENTITYSCOPE_MEMORY_MB to change).`);
      if (!values['no-open']) openBrowser(ui.url);
      const stop = () => {
        void ui.close().then(() => process.exit(0));
      };
      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
      return await new Promise<number>(() => {
        /* runs until stopped */
      });
    }
    case 'doctor': {
      const dc = credentialsFromEnv(mergedEnv(process.env), values.tenant);
      const transport = transportFor(dc, (ms, reason) =>
        process.stderr.write(`  waiting ${Math.round(ms / 1000)}s (${reason})\n`),
      );
      process.stderr.write(`Checking ${transport.label}...\n`);
      const text = await runDoctor(transport, VERSION, dc.clientId);
      console.log(text);
      const dir = values.out ?? '.';
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `doctor-${new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}.txt`);
      writeFileSync(file, text);
      process.stderr.write(`Saved to ${file}\n`);
      return text.includes('\nFAIL ') ? 1 : 0;
    }
    case 'list': {
      const rows = [
        ...dirs.flatMap((d) => listCustom(d).map((r) => ({ ...r.definition, origin: r.file }))),
        ...builtinReports().map((r) => ({ ...r, origin: 'built-in' })),
      ];
      const width = Math.max(...rows.map((r) => r.id.length));
      for (const r of rows) {
        const params = Object.entries(r.params ?? {})
          .map(([k, v]) => (v.required ? k : `${k}?`))
          .join(', ');
        console.log(`${r.id.padEnd(width)}  ${r.name}${params ? `  [${params}]` : ''}${r.origin !== 'built-in' ? `  (${r.origin})` : ''}`);
      }
      return 0;
    }
    case 'show': {
      if (!rest[0]) throw new Error('Which report? See "identityscope list".');
      const source = builtinSource(rest[0]);
      console.log(source ?? toYaml(loadReport(rest[0], dirs)));
      return 0;
    }
    case 'fields': {
      const names = rest[0] ? [rest[0] as DatasetName] : (Object.keys(DATASETS) as DatasetName[]);
      for (const n of names) {
        const d = DATASETS[n];
        if (!d) throw new Error(`Unknown dataset "${n}". Datasets: ${Object.keys(DATASETS).join(', ')}`);
        console.log(`${d.name} - ${d.label}: ${d.description}`);
        console.log(`  alias: ${d.alias}   needs: ${d.scopes.join(', ')}${d.hint ? `\n  ${d.kind === 'search' ? 'query' : 'filter'}: ${d.hint}` : ''}`);
        for (const f of d.fields) console.log(`    ${d.alias}.${f.path.padEnd(34)} ${f.label}${f.expandable ? `  (expand as "${f.itemAlias}")` : ''}`);
        for (const [list, items] of Object.entries(d.itemFields ?? {})) {
          const alias = d.fields.find((f) => f.path === list)?.itemAlias ?? 'item';
          console.log(`  after "expand: ${d.alias}.${list} as ${alias}":`);
          for (const f of items) console.log(`    ${alias}.${f.path.padEnd(34)} ${f.label}`);
        }
        console.log('');
      }
      return 0;
    }
    case 'validate': {
      if (rest.length === 0) throw new Error('Give one or more report files.');
      let bad = 0;
      for (const file of rest) {
        try {
          const d = parseDefinition(readFileSync(file, 'utf8'), file);
          console.log(`ok    ${file} (${d.id})`);
        } catch (e) {
          bad++;
          console.log(`error ${(e as Error).message}`);
        }
      }
      return bad ? 1 : 0;
    }
    case 'run': {
      if (!rest[0]) throw new Error('Which report? See "identityscope list".');
      const def = loadReport(rest[0], dirs);
      const params: Record<string, string> = {};
      for (const p of values.param ?? []) {
        const i = p.indexOf('=');
        if (i < 1) throw new Error(`--param needs name=value, got "${p}"`);
        params[p.slice(0, i)] = p.slice(i + 1);
      }
      const formats = (values.format ?? 'xlsx').split(',').map((s) => s.trim()) as Format[];
      for (const f of formats) if (!FORMATS.includes(f)) throw new Error(`Unknown format "${f}". Use ${FORMATS.join(', ')}.`);
      const preview = values.preview !== undefined ? Number(values.preview) : undefined;
      if (preview !== undefined && (!Number.isInteger(preview) || preview < 1)) throw new Error('--preview needs a positive whole number');
      const transport = transportFor(credentialsFromEnv(mergedEnv(process.env), values.tenant), (ms, reason) =>
        process.stderr.write(`  waiting ${Math.round(ms / 1000)}s (${reason})\n`),
      );
      process.stderr.write(`Running "${def.name}" on ${transport.label}\n`);
      const result = await runReport(def, {
        transport,
        params,
        previewLimit: preview,
        groupBy: values['group-by'],
        onProgress: (m) => process.stderr.write(`  ${m}\n`),
      });
      for (const w of result.warnings) process.stderr.write(`  note: ${w}\n`);
      const files = writeOutputs(result, formats, values.out ?? '.');
      process.stderr.write(`${result.stats.rows} rows in ${(result.stats.durationMs / 1000).toFixed(1)}s\n`);
      for (const f of files) console.log(f);
      return 0;
    }
    case 'forget': {
      const saved = whatIsSaved();
      console.log(`Folder: ${saved.home}`);
      if (!saved.secrets && !saved.tenants && !saved.signIn) {
        console.log('Nothing about a tenant is saved here.');
        return 0;
      }
      if (!values.yes) {
        if (saved.secrets) console.log('- saved secrets (tokens, mail password, chat addresses)');
        if (saved.tenants) console.log(`- ${saved.tenants} saved tenant${saved.tenants === 1 ? '' : 's'}`);
        if (saved.signIn) console.log('- tenant and client ID remembered for Sign in with SailPoint');
        console.log('Run "identityscope forget --yes" to remove these. Close IdentityScope first. Scheduled runs stop working until a token is saved again.');
        return 0;
      }
      for (const line of forgetSaved()) console.log(`removed: ${line}`);
      if (process.env['ISC_CLIENT_SECRET'] || process.env['SAIL_CLIENT_SECRET']) console.log('Note: a client secret is also set as an environment variable on this computer. This command does not change environment variables.');
      return 0;
    }
    case 'check': {
      if (!rest[0]) throw new Error('Give the configuration file.');
      const config = loadConfig(rest[0], mergedEnv(process.env));
      for (const w of config.warnings) console.log(`warning: ${w}`);
      for (const j of config.jobs) {
        if (!isSpecialJob(j.report)) loadReport(j.report, config.reportsDir ? [config.reportsDir] : []);
        const to = [j.email ? `email ${j.email.to.join(', ')}` : '', j.webhook ? `${j.webhook.kind} webhook` : ''].filter(Boolean).join(' + ');
        console.log(`ok  ${j.name}: ${j.report} ${j.schedule ? `at "${j.schedule}"` : '(manual)'} -> ${j.formats.join(', ')}${to ? `, ${to}` : ''}${j.scope ? ', restricted' : ''}`);
      }
      return 0;
    }
    case 'schedule': {
      if (!rest[0]) throw new Error('Give the configuration file.');
      const config = loadConfig(rest[0], mergedEnv(process.env));
      for (const w of config.warnings) console.log(`warning: ${w}`);
      if (values.once) {
        const outcomes = await runOnce(config, values.job ?? []);
        const failed = outcomes.filter((o) => !o.ok);
        console.log(`${outcomes.length - failed.length} of ${outcomes.length} job(s) succeeded`);
        return failed.length ? 1 : 0;
      }
      const s = startScheduler(config);
      const stop = () => {
        s.stop();
        process.exit(0);
      };
      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
      return await new Promise<number>(() => {
        /* runs until stopped */
      });
    }
    default:
      throw new Error(`Unknown command "${cmd}". Run "identityscope --help".`);
  }
}

/** Double-clicked IdentityScope.exe: keep the window open so the message can be read. */
function waitForEnter(): Promise<void> {
  if (!IS_EXE || !process.stdin.isTTY) return Promise.resolve();
  console.error('\nPress Enter to close this window.');
  return new Promise((resolve) => {
    process.stdin.resume();
    process.stdin.once('data', () => resolve());
  });
}

// Double-clicking IdentityScope.exe passes no arguments: open the report screen.
const argv = process.argv.slice(2);
const start = (): void => {
  main((IS_EXE || IS_NODE_BUNDLE) && argv.length === 0 ? ['ui'] : argv).then(
    (code) => process.exit(code),
    async (e: Error) => {
      console.error(`error: ${e.message}`);
      await waitForEnter();
      process.exit(1);
    },
  );
};
const more = memoryToAskFor(process.env, argv);
if (more === undefined) start();
else {
  // The same program again, with the higher ceiling. The exe takes it from NODE_OPTIONS.
  const childEnv = { ...process.env, IDENTITYSCOPE_MEMORY_SET: '1', ...(IS_EXE ? { NODE_OPTIONS: `${process.env['NODE_OPTIONS'] ?? ''} --max-old-space-size=${more}`.trim() } : {}) };
  const childArgs = IS_EXE ? argv : [`--max-old-space-size=${more}`, ...process.execArgv, process.argv[1]!, ...argv];
  const child = spawn(process.execPath, childArgs, { stdio: 'inherit', env: childEnv });
  let started = false;
  child.on('spawn', () => (started = true));
  child.on('error', () => {
    if (!started) start();
  });
  child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
  // Ctrl+C reaches both; this one waits for the other to finish.
  process.on('SIGINT', () => undefined);
  process.on('SIGTERM', () => child.kill('SIGTERM'));
  // If this one ends for any other reason, the other must not stay behind.
  process.on('exit', () => {
    if (child.exitCode === null) child.kill();
  });
}
