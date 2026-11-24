import { parseDefinition } from '../core/definition.js';
import type { ReportDefinition } from '../core/types.js';
import { BUILTIN_SOURCES } from './builtin.generated.js';

let cache: ReportDefinition[] | undefined;

/** The reports that ship with identityscope, parsed and validated. */
export function builtinReports(): ReportDefinition[] {
  if (!cache) cache = Object.entries(BUILTIN_SOURCES).map(([file, text]) => parseDefinition(text, `built-in ${file}`));
  return cache.map((d) => structuredClone(d));
}

export function findBuiltin(id: string): ReportDefinition | undefined {
  return builtinReports().find((d) => d.id === id);
}

/** The YAML text of a built-in report, for "copy and customize". */
export function builtinSource(id: string): string | undefined {
  const entry = Object.entries(BUILTIN_SOURCES).find(([, text]) => new RegExp(`^id:\\s*${id}\\s*$`, 'm').test(text));
  return entry?.[1];
}
