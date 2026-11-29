import type { Cell, ReportResult } from '../types.js';

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function cell(v: Cell): string {
  if (v === null) return '<td class="empty"></td>';
  if (typeof v === 'boolean') return `<td>${v ? 'Yes' : 'No'}</td>`;
  if (typeof v === 'number') return `<td class="num">${v.toLocaleString('en-US')}</td>`;
  return `<td>${escapeHtml(v)}</td>`;
}

/**
 * A self-contained HTML page (no external resources). Column headers sort the
 * table when clicked. All values are escaped, since they come from source systems.
 */
export function toHtml(result: ReportResult, opts: { maxRows?: number } = {}): string {
  const max = opts.maxRows ?? Infinity;
  const shown = result.rows.slice(0, max);
  const d = result.definition;
  const meta = [
    result.tenant ? `Tenant: ${escapeHtml(result.tenant)}` : '',
    `Generated ${escapeHtml(result.generatedAt.replace('T', ' ').slice(0, 16))} UTC`,
    `${result.stats.rows.toLocaleString('en-US')} rows`,
  ]
    .filter(Boolean)
    .join(' · ');
  const notes = [
    ...result.warnings,
    ...(shown.length < result.rows.length ? [`Showing the first ${shown.length.toLocaleString('en-US')} rows; the attachment has all of them.`] : []),
  ];
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(d.name)}</title>
<style>
body{font:14px/1.45 -apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#1f2937;margin:24px}
h1{font-size:20px;margin:0 0 4px}p{margin:0 0 6px;color:#4b5563}.meta{font-size:12px;color:#6b7280;margin-bottom:12px}
.note{background:#fff7e6;border:1px solid #f5d48b;padding:6px 10px;border-radius:4px;font-size:13px;margin:6px 0}
table{border-collapse:collapse;width:100%;font-size:13px}th,td{border-bottom:1px solid #e5e7eb;padding:6px 8px;text-align:left;vertical-align:top}
th{background:#f3f6fb;position:sticky;top:0;cursor:pointer;white-space:nowrap}td.num{text-align:right}td.empty{color:#9ca3af}
tr:hover td{background:#fafbfd}
</style></head><body>
<h1>${escapeHtml(d.name)}</h1>
${d.description ? `<p>${escapeHtml(d.description)}</p>` : ''}
<div class="meta">${meta}</div>
${notes.map((n) => `<div class="note">${escapeHtml(n)}</div>`).join('\n')}
<table id="r"><thead><tr>${result.columns.map((c) => `<th>${escapeHtml(c.label)}</th>`).join('')}</tr></thead>
<tbody>
${shown.map((r) => `<tr>${r.map(cell).join('')}</tr>`).join('\n')}
</tbody></table>
<script>
(function(){var t=document.getElementById('r');var dir={};t.tHead.addEventListener('click',function(e){var th=e.target.closest('th');if(!th)return;var i=[].indexOf.call(th.parentNode.children,th);dir[i]=-(dir[i]||-1);var rows=[].slice.call(t.tBodies[0].rows);rows.sort(function(a,b){var x=a.cells[i].textContent,y=b.cells[i].textContent;var nx=parseFloat(x.replace(/,/g,'')),ny=parseFloat(y.replace(/,/g,''));if(!isNaN(nx)&&!isNaN(ny))return(nx-ny)*dir[i];return x.localeCompare(y,undefined,{numeric:true})*dir[i]});rows.forEach(function(r){t.tBodies[0].appendChild(r)})})})();
</script>
</body></html>
`;
}

/** Short summary for an email body or chat message: no row data, only counts. */
export function summaryText(result: ReportResult): string {
  const lines = [
    `${result.definition.name}`,
    `${result.stats.rows.toLocaleString('en-US')} rows${result.tenant ? ` from ${result.tenant}` : ''}, generated ${result.generatedAt.replace('T', ' ').slice(0, 16)} UTC.`,
    ...result.warnings,
  ];
  return lines.join('\n');
}
