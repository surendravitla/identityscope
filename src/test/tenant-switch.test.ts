import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

// Opening another tenant must leave no page showing the tenant before. Pages that make their data
// the first time they are opened are emptied by name, so a new one has to be added to that list.
describe('opening another tenant', () => {
  const dir = new URL('../../ui/js/', import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith('.js'));
  const text = (f: string) => readFileSync(new URL(f, dir), 'utf8');

  it('empties every page that makes its data on first use', () => {
    const listed = /var MADE_ON_FIRST_USE = \[([^\]]+)\]/.exec(text('02-connection.js'));
    assert.ok(listed, 'the list is in 02-connection.js');
    const names = new Set(listed[1]!.split(',').map((x) => x.trim().replace(/'/g, '')));
    // Where a page was last open is not tenant data, and report values are set again when a report opens.
    const notTenantData = new Set(['tabMemo', 'auMemo', 'secMemo', 'splitView', 'paramValues', 'roleTab']);
    const made = new Set<string>();
    for (const f of files) {
      const t = text(f);
      for (const m of t.matchAll(/if \(!state\.(\w+)\) state\.\1 = /g)) made.add(m[1]!);
      for (const m of t.matchAll(/state\.(\w+) \|\| \(state\.\1 = /g)) made.add(m[1]!);
      for (const m of t.matchAll(/state\.(\w+) = state\.\1 \|\| /g)) made.add(m[1]!);
    }
    const missing = [...made].filter((k) => !names.has(k) && !notTenantData.has(k));
    assert.deepEqual(missing, [], 'add these to MADE_ON_FIRST_USE in ui/js/02-connection.js');
    assert.ok(made.size >= 14, 'the patterns still match the pages');
  });

  it('accounts for everything the screen keeps', () => {
    const conn = text('02-connection.js');
    const start = conn.indexOf('var NOT_PAGE_DATA');
    const end = conn.indexOf('// Warns in the header');
    assert.ok(start > 0 && end > start);
    const clearing = conn.slice(start, end);
    const listed = new Set(/var MADE_ON_FIRST_USE = \[([^\]]+)\]/.exec(conn)![1]!.split(',').map((x) => x.trim().replace(/'/g, '')));
    // Not about a tenant: where the person was, how the screen looks, what this computer holds,
    // and what is read again from the program each time a tenant is opened.
    const notTenantData = new Set(['fresh', 'tenantNo', 'updateNoticed', 'signedIn', 'page', 'tab', 'homeCat', 'roleTab', 'tabMemo', 'auMemo', 'secMemo',
      'splitView', 'sortCol', 'sortDir', 'groupBy', 'sched', 'reports', 'catalog', 'pt', 'ptRun', 'consoleUrl', 'demo', 'diagnostics']);
    const unknown: string[] = [];
    const kept = new Set<string>();
    for (const f of files) for (const m of text(f).matchAll(/state\.(\w+) = [^=]/g)) kept.add(m[1]!);
    // Made when the screen loads: put back from the copy taken then.
    const atLoad = new Set<string>();
    for (const f of files) for (const m of text(f).matchAll(/^ {2}state\.(\w+) = \{/gm)) atLoad.add(m[1]!);
    for (const k of kept) {
      if (notTenantData.has(k) || listed.has(k) || atLoad.has(k)) continue;
      if (new RegExp(`state\\.${k}\\b[^;]* = `).test(clearing)) continue;
      unknown.push(k);
    }
    assert.deepEqual(unknown, [], 'say in ui/js/02-connection.js what happens to these when another tenant is opened');
    for (const k of ['chk', 'x', 'md', 'aptk', 'current', 'result']) assert.ok(kept.has(k), `the patterns still find ${k}`);
  });

  it('starts clean before anything else when a tenant is opened', () => {
    const t = text('02-connection.js');
    assert.match(t, /function showApp\(tenant, user\) \{\s+startClean\(\);/);
  });
});
