import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { parseDefinition } from '../core/definition.js';
import type { ReportDefinition } from '../core/types.js';
import { builtinReports, findBuiltin } from '../reports/library.js';

/** Finds a report by file path, by id in the given folders, or among the built-in reports. */
export function loadReport(ref: string, dirs: string[] = []): ReportDefinition {
  if (/\.ya?ml$/i.test(ref) || existsSync(ref)) {
    const path = resolve(ref);
    if (!existsSync(path)) throw new Error(`Report file not found: ${ref}`);
    return parseDefinition(readFileSync(path, 'utf8'), path);
  }
  for (const d of dirs) {
    const custom = listCustom(d).find((r) => r.definition.id === ref);
    if (custom) return custom.definition;
  }
  const builtin = findBuiltin(ref);
  if (builtin) return builtin;
  const known = [...dirs.flatMap((d) => listCustom(d).map((r) => r.definition.id)), ...builtinReports().map((r) => r.id)];
  throw new Error(`Unknown report "${ref}". Available: ${known.join(', ')}`);
}

export function listCustom(dir: string): { file: string; definition: ReportDefinition }[] {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
  return readdirSync(dir)
    .filter((f) => ['.yaml', '.yml'].includes(extname(f).toLowerCase()))
    .sort()
    .map((f) => {
      const file = join(dir, f);
      return { file, definition: parseDefinition(readFileSync(file, 'utf8'), file) };
    });
}
