// Builds the Node.js edition: one script (identityscope.cjs) plus start files, for
// companies that do not allow unknown .exe files but have Node.js 22 or later installed.
//
//   node scripts/build-node-zip.mjs --out <folder>
//
// Run "npm run build" first. The folder can be zipped and copied as is.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync, chmodSync, cpSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';

const { values } = parseArgs({ options: { out: { type: 'string' }, 'update-url': { type: 'string' } } });
if (!values.out) {
  console.error('usage: node scripts/build-node-zip.mjs --out <folder>');
  process.exit(2);
}
const root = resolve(import.meta.dirname, '..');
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const out = resolve(values.out);
mkdirSync(out, { recursive: true });

await build({
  entryPoints: [join(root, 'dist', 'node', 'cli.js')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  outfile: join(out, 'identityscope.cjs'),
  define: { ISC_REPORTS_BUNDLE_VERSION: JSON.stringify(version), ...(values['update-url'] ? { ISC_REPORTS_UPDATE_URL: JSON.stringify(values['update-url']) } : {}) },
  logLevel: 'warning',
  logOverride: { 'empty-import-meta': 'silent' },
  legalComments: 'eof',
});

writeFileSync(
  join(out, 'IdentityScope.cmd'),
  [
    '@echo off',
    'rem Starts the IdentityScope screen with the Node.js installed on this computer (22 or later).',
    'where node >nul 2>nul || (echo Node.js was not found. Install Node.js 22 or later from https://nodejs.org and try again. & pause & exit /b 1)',
    'node "%~dp0identityscope.cjs" %*',
    'if "%~1"=="" pause',
    '',
  ].join('\r\n'),
);
writeFileSync(join(out, 'identityscope.sh'), '#!/bin/sh\n# Starts IdentityScope with the installed Node.js (22 or later).\nexec node "$(dirname "$0")/identityscope.cjs" "${@:-ui}"\n');
chmodSync(join(out, 'identityscope.sh'), 0o755);
writeFileSync(
  join(out, 'START-HERE.txt'),
  [
    `IdentityScope ${version}, Node.js edition`,
    '',
    'For computers where unknown .exe files are blocked but Node.js 22 or later is installed.',
    'It is the same program as IdentityScope.exe: read-only towards ISC, everything stays on this computer.',
    '',
    'Windows:  double-click IdentityScope.cmd, or run:  node identityscope.cjs ui',
    'macOS / Linux:  ./identityscope.sh',
    '',
    'All commands:  node identityscope.cjs --help',
    '',
  ].join('\r\n'),
);
for (const f of ['README.md', 'SECURITY.md', 'LICENSE', 'CHANGELOG.md']) copyFileSync(join(root, f), join(out, f));
cpSync(join(root, 'examples'), join(out, 'examples'), { recursive: true });
console.log(`built ${out} (identityscope ${version}, Node.js edition)`);
