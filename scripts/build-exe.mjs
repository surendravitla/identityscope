// Builds "IdentityScope.exe": one file with Node.js and identityscope inside
// (Node.js single executable application, https://nodejs.org/api/single-executable-applications.html).
//
//   node scripts/build-exe.mjs --target <node or node.exe to embed into> --blob-node <node of the same version> --out <file>
//
// The target and blob-node must be the same Node.js version. Run "npm run build" first.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync, chmodSync, statSync, truncateSync, openSync, readSync, writeSync, closeSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';

const { values } = parseArgs({ options: { target: { type: 'string' }, 'blob-node': { type: 'string' }, out: { type: 'string' }, 'update-url': { type: 'string' } } });
if (!values.target || !values['blob-node'] || !values.out) {
  console.error('usage: node scripts/build-exe.mjs --target <node binary> --blob-node <node binary> --out <file>');
  process.exit(2);
}
const root = resolve(import.meta.dirname, '..');
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const work = join(root, 'build', 'exe');
mkdirSync(work, { recursive: true });

// 1. One CommonJS file with the program and its three dependencies.
const bundle = join(work, 'identityscope.cjs');
await build({
  entryPoints: [join(root, 'dist', 'node', 'cli.js')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  outfile: bundle,
  define: { ISC_REPORTS_EXE_VERSION: JSON.stringify(version), ...(values['update-url'] ? { ISC_REPORTS_UPDATE_URL: JSON.stringify(values['update-url']) } : {}) },
  logLevel: 'warning',
  logOverride: { 'empty-import-meta': 'silent' },
  legalComments: 'eof',
});

// 2. The blob Node.js loads at start-up.
const blob = join(work, 'sea-prep.blob');
const config = join(work, 'sea-config.json');
// Relative names, run from the work folder: the path of the main script is stored in the program,
// and it should not carry the folder of whoever built it.
writeFileSync(config, JSON.stringify({ main: basename(bundle), output: basename(blob), disableExperimentalSEAWarning: true, useCodeCache: false, useSnapshot: false }));
execFileSync(resolve(values['blob-node']), ['--experimental-sea-config', basename(config)], { stdio: 'inherit', cwd: work });

// 3. A copy of the Node.js binary with the blob injected.
const out = resolve(values.out);
mkdirSync(dirname(out), { recursive: true });
copyFileSync(values.target, out);
chmodSync(out, 0o755);
const isPe = readFileSync(out).subarray(0, 2).toString() === 'MZ';
if (isPe) removeSignature(out);
execFileSync(process.execPath, [
  join(root, 'node_modules', 'postject', 'dist', 'cli.js'), out, 'NODE_SEA_BLOB', blob,
  '--sentinel-fuse', 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2', '--overwrite',
], { stdio: 'inherit' });
console.log(`built ${out} (${(statSync(out).size / 1048576).toFixed(1)} MB, identityscope ${version})`);

/**
 * Node's own signature no longer matches once the program is injected, so it is
 * removed (the Windows "signtool remove /s" step, done here so the build runs anywhere).
 */
function removeSignature(file) {
  const fd = openSync(file, 'r+');
  try {
    const head = Buffer.alloc(4096);
    readSync(fd, head, 0, head.length, 0);
    const pe = head.readUInt32LE(0x3c);
    if (head.toString('latin1', pe, pe + 4) !== 'PE\0\0') throw new Error('not a PE file');
    const opt = pe + 24;
    const magic = head.readUInt16LE(opt);
    const dirs = opt + (magic === 0x20b ? 112 : 96);
    const sec = dirs + 4 * 8; // IMAGE_DIRECTORY_ENTRY_SECURITY
    const at = head.readUInt32LE(sec);
    const size = head.readUInt32LE(sec + 4);
    if (!size) return;
    if (at + size !== statSync(file).size) throw new Error('signature is not at the end of the file');
    const zero = Buffer.alloc(8);
    writeSync(fd, zero, 0, 8, sec);
    writeSync(fd, Buffer.alloc(4), 0, 4, opt + 64); // CheckSum
    closeSync(fd);
    truncateSync(file, at);
    console.log(`removed Node.js signature (${size} bytes)`);
    return;
  } catch (e) {
    closeSync(fd);
    throw e;
  }
}
