/** Reads script files in a folder on this computer and lists the ISC API calls in them. Nothing leaves the computer. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { findApiCalls, type ApiFinding } from '../core/deprecated.js';

const EXT = new Set(['.ps1', '.psm1', '.py', '.js', '.mjs', '.cjs', '.ts', '.sh', '.bat', '.cmd', '.json', '.yaml', '.yml', '.java', '.go', '.cs', '.rb', '.txt', '.md', '.groovy', '.bsh', '.xml']);
const SKIP = new Set(['node_modules', '.git', 'dist', 'build', '__pycache__', '.venv', 'venv']);

export function scanFolder(dir: string, onProgress?: (m: string) => void): { findings: ApiFinding[]; files: number; skipped: number } {
  if (!statSync(dir).isDirectory()) throw new Error('That is not a folder.');
  const findings: ApiFinding[] = [];
  let files = 0;
  let skipped = 0;
  const walk = (d: string, depth: number) => {
    if (depth > 8 || files >= 5000) return;
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (files >= 5000) return;
      const full = join(d, e.name);
      if (e.isDirectory()) {
        if (!SKIP.has(e.name) && !e.name.startsWith('.')) walk(full, depth + 1);
      } else if (e.isFile() && EXT.has(extname(e.name).toLowerCase())) {
        if (statSync(full).size > 2 * 1048576) {
          skipped++;
          continue;
        }
        files++;
        if (files % 200 === 0) onProgress?.(`Reading files... ${files}`);
        for (const c of findApiCalls(readFileSync(full, 'utf8'))) findings.push({ where: relative(dir, full), kind: 'File', ...c });
      }
    }
  };
  walk(dir, 0);
  return { findings, files, skipped };
}
