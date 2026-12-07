// Builds the Node.js edition: one script (identityscope.cjs) plus start files, for
// companies that do not allow unknown .exe files but have Node.js 22 or later installed.
//
//   node scripts/build-node-zip.mjs --out <folder>
//
// With --with-node <node.exe> it builds the signed edition instead: the same script next to an
// untouched node.exe from nodejs.org, which carries the OpenJS Foundation's signature. Windows
// then starts a signed program from a known publisher, and nothing needs installing.
//
//   node scripts/build-node-zip.mjs --out <folder> --with-node <node.exe> --node-license <LICENSE>
//
// Run "npm run build" first. The folder can be zipped and copied as is.
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync, chmodSync, cpSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';

const { values } = parseArgs({ options: { out: { type: 'string' }, 'update-url': { type: 'string' }, 'with-node': { type: 'string' }, 'node-license': { type: 'string' }, 'node-version': { type: 'string' } } });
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

const files = ['README.md', 'SECURITY.md', 'LICENSE', 'CHANGELOG.md'];
if (values['with-node']) {
  // The signed edition. node.exe is copied byte for byte: changing one byte would break its signature.
  if (!values['node-license']) {
    console.error('--with-node needs --node-license <path to the LICENSE file of that Node.js>');
    process.exit(2);
  }
  const exe = readFileSync(resolve(values['with-node']));
  const signature = authenticode(exe);
  if (!signature) {
    console.error(`${values['with-node']} carries no signature. Use node.exe from https://nodejs.org/dist/, unchanged.`);
    process.exit(1);
  }
  writeFileSync(join(out, 'node.exe'), exe);
  copyFileSync(resolve(values['node-license']), join(out, 'NODE-LICENSE.txt'));
  const sha = createHash('sha256').update(exe).digest('hex');
  const nodeVersion = values['node-version'] ?? 'see node.exe --version';
  writeFileSync(
    join(out, 'IdentityScope.cmd'),
    [
      '@echo off',
      'rem Starts the IdentityScope screen with the node.exe in this folder (signed by the OpenJS Foundation).',
      'title IdentityScope',
      'if not exist "%~dp0node.exe" (echo node.exe is missing from this folder. Unzip the whole zip and try again. & pause & exit /b 1)',
      'if "%~1"=="" ("%~dp0node.exe" "%~dp0identityscope.cjs" ui) else ("%~dp0node.exe" "%~dp0identityscope.cjs" %*)',
      'if "%~1"=="" pause',
      '',
    ].join('\r\n'),
  );
  writeFileSync(
    join(out, 'START-HERE.txt'),
    [
      `IdentityScope ${version}, signed edition for Windows`,
      '',
      'The Windows download to start with. It also runs on computers that refuse the unsigned IdentityScope.exe.',
      'It is the same program: read-only towards ISC, everything stays on this computer.',
      '',
      'Start:  double-click IdentityScope.cmd',
      'Or, from a command prompt in this folder:  node.exe identityscope.cjs ui',
      'All commands:  node.exe identityscope.cjs --help',
      '',
      'What is in this folder',
      `  node.exe            Node.js ${nodeVersion}, exactly as published on nodejs.org. Signed by the OpenJS Foundation.`,
      '                      Right-click > Properties > Digital Signatures shows the signature.',
      `                      SHA-256: ${sha}`,
      '  identityscope.cjs   IdentityScope itself, as one readable script. Not signed; node.exe runs it.',
      '  IdentityScope.cmd   Three lines that start node.exe with that script.',
      '  NODE-LICENSE.txt    The licence of Node.js.',
      '',
      'Nothing is installed and no administrator rights are needed. To remove it, delete the folder.',
      'Your saved settings are in the folder .identityscope in your user folder, as with IdentityScope.exe.',
      '',
      'If your company only allows programs from an approved list, this will be refused too.',
      'docs/FOR-SECURITY-TEAMS.md is written for the team that decides on such a request.',
      '',
    ].join('\r\n'),
  );
} else {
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
  writeFileSync(join(out, 'START-HERE.txt'), startHere());
}

function startHere() {
  return [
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
  ].join('\r\n');
}

for (const f of files) copyFileSync(join(root, f), join(out, f));
cpSync(join(root, 'examples'), join(out, 'examples'), { recursive: true });
console.log(`built ${out} (identityscope ${version}, ${values['with-node'] ? 'signed edition with node.exe' : 'Node.js edition'})`);

/** The signature block of a Windows program, or undefined when it has none. Only its presence is checked here. */
function authenticode(exe) {
  const pe = exe.readUInt32LE(0x3c);
  if (exe.toString('latin1', pe, pe + 2) !== 'PE') return undefined;
  const optional = pe + 24;
  const directories = optional + (exe.readUInt16LE(optional) === 0x20b ? 112 : 96);
  const offset = exe.readUInt32LE(directories + 4 * 8);
  const size = exe.readUInt32LE(directories + 4 * 8 + 4);
  return size > 0 && offset + size <= exe.length ? exe.subarray(offset, offset + size) : undefined;
}
