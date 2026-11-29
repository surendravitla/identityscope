// Joins the report screen from its parts into one page (the screen's security policy
// allows only inline styles and scripts, so it is served as a single file):
//   ui/shell.html   the page markup, with /*@style*/ and /*@script*/ markers
//   ui/style.css    all styles
//   ui/js/*.js      the script, one file per screen, joined in file-name order inside
//                   one function, so names are shared between files but not with the page
// Writes build/page.html (for checking) and returns the page.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Windows checkouts may have CRLF line ends; the page is always built with LF, so it is the same
// on every computer.
const read = (file) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

export function buildUi(root) {
  const ui = join(root, 'ui');
  const shell = read(join(ui, 'shell.html'));
  const css = read(join(ui, 'style.css'));
  const files = readdirSync(join(ui, 'js')).filter((f) => /^\d\d-[a-z0-9-]+\.js$/.test(f)).sort();
  const script = "\n(function () {\n  'use strict';\n" + files.map((f) => read(join(ui, 'js', f))).join('') + '})();\n';
  if (!shell.includes('\n/*@style*/\n') || !shell.includes('\n/*@script*/\n')) throw new Error('ui/shell.html must contain the /*@style*/ and /*@script*/ markers');
  const page = shell.replace('\n/*@style*/\n', () => css).replace('\n/*@script*/\n', () => script);
  mkdirSync(join(root, 'build'), { recursive: true });
  writeFileSync(join(root, 'build', 'page.html'), page);
  writeFileSync(join(root, 'build', 'page.js'), script);
  return { page, files: files.length };
}
