/**
 * The monthly management report: how the daily checks moved during a month,
 * from the local history the instant check keeps, plus a current snapshot of
 * the tenant. Produced as data (for the screen) and as a standalone HTML page
 * (to send or print to PDF).
 */
import { CHECKS, type CheckStatus } from '../core/checks.js';
import { escapeHtml } from '../core/output/html.js';
import type { TenantCounts } from '../core/tenant.js';
import type { History, TrendPoint } from './history.js';

export interface MonthlyCheck {
  id: string;
  label: string;
  unit: string;
  start: number | null;
  end: number | null;
  change: number | null;
  changePercent: number | null;
  best: number | null;
  worst: number | null;
  daysChecked: number;
  daysRed: number;
  daysAmber: number;
  /** Last value of each day checked. */
  days: { day: string; value: number | null; status: CheckStatus }[];
}

export interface MonthlyData {
  tenant: string;
  month: string;
  monthLabel: string;
  months: string[];
  checks: MonthlyCheck[];
  highlights: string[];
  snapshot?: TenantCounts[];
  generatedAt: string;
}

const monthLabel = (m: string) => new Date(`${m}-01T12:00:00Z`).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const fmt = (n: number) => n.toLocaleString('en-US');

export function monthlyData(history: History, tenant: string, month?: string, snapshot?: TenantCounts[]): MonthlyData {
  const trends = history.trends(tenant);
  const months = new Set<string>();
  for (const t of Object.values(trends)) for (const p of t.points) months.add(p.at.slice(0, 7));
  const sorted = [...months].sort().reverse();
  const m = month && /^\d{4}-\d{2}$/.test(month) ? month : sorted[0] ?? new Date().toISOString().slice(0, 7);
  const checks: MonthlyCheck[] = [];
  for (const spec of CHECKS) {
    const pts = (trends[spec.id]?.points ?? []).filter((p) => p.at.startsWith(m));
    const byDay = new Map<string, TrendPoint>();
    for (const p of pts) byDay.set(p.at.slice(0, 10), p);
    const days = [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([day, p]) => ({ day, value: p.value, status: p.status }));
    const values = days.map((d) => d.value).filter((v): v is number => v !== null);
    const start = values[0] ?? null;
    const end = values[values.length - 1] ?? null;
    const change = start !== null && end !== null ? end - start : null;
    checks.push({
      id: spec.id,
      label: spec.label,
      unit: spec.unit,
      start,
      end,
      change,
      changePercent: change !== null && start ? Math.round((change / start) * 100) : null,
      best: values.length ? Math.min(...values) : null,
      worst: values.length ? Math.max(...values) : null,
      daysChecked: days.length,
      daysRed: days.filter((d) => d.status === 'bad').length,
      daysAmber: days.filter((d) => d.status === 'warn').length,
      days,
    });
  }
  const highlights: string[] = [];
  const measured = checks.filter((c) => c.daysChecked > 0);
  if (!measured.length) highlights.push('No checks were recorded in this month. Schedule the instant check daily to build the history this report is made from.');
  for (const c of measured) {
    if (c.change === null || c.start === null || c.end === null) continue;
    if (c.change < 0) highlights.push(`${c.label} went down from ${fmt(c.start)} to ${fmt(c.end)}${c.changePercent !== null ? ` (${c.changePercent}%)` : ''}.`);
    else if (c.change > 0) highlights.push(`${c.label} went up from ${fmt(c.start)} to ${fmt(c.end)}${c.changePercent !== null ? ` (+${c.changePercent}%)` : ''}.`);
  }
  const clean = measured.filter((c) => c.daysRed === 0 && c.daysAmber === 0).map((c) => c.label);
  if (clean.length) highlights.push(`No problems all month: ${clean.join(', ')}.`);
  const worst = [...measured].sort((a, b) => b.daysRed - a.daysRed)[0];
  if (worst && worst.daysRed) highlights.push(`Most days in red: ${worst.label} (${worst.daysRed} of ${worst.daysChecked} days checked).`);
  return { tenant, month: m, monthLabel: monthLabel(m), months: sorted, checks, highlights, snapshot, generatedAt: new Date().toISOString() };
}

function chart(c: MonthlyCheck): string {
  const w = 220;
  const h = 46;
  const vals = c.days.filter((d) => d.value !== null);
  if (vals.length < 2) return '<span style="color:#94a3b8;font-size:12px">not enough checks for a chart</span>';
  const max = Math.max(...vals.map((d) => d.value!));
  const min = Math.min(...vals.map((d) => d.value!));
  const span = max - min || 1;
  const pts = vals.map((d, i) => `${((i * (w - 4)) / (vals.length - 1) + 2).toFixed(1)},${(h - 3 - ((d.value! - min) / span) * (h - 6)).toFixed(1)}`).join(' ');
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><polyline points="${pts}" fill="none" stroke="#2457d6" stroke-width="2" stroke-linejoin="round"/></svg>`;
}

export function monthlyHtml(d: MonthlyData): string {
  const rows = d.checks
    .map((c) => {
      const ch = c.change === null ? '—' : c.change === 0 ? 'no change' : `${c.change > 0 ? '+' : '−'}${fmt(Math.abs(c.change))}${c.changePercent !== null ? ` (${c.changePercent > 0 ? '+' : ''}${c.changePercent}%)` : ''}`;
      const color = c.change === null || c.change === 0 ? '#334155' : c.change < 0 ? '#067647' : '#b42318';
      return `<tr><td><b>${escapeHtml(c.label)}</b><div class="u">${escapeHtml(c.unit)}</div></td><td class="n">${c.start === null ? '—' : fmt(c.start)}</td><td class="n">${c.end === null ? '—' : fmt(c.end)}</td><td class="n" style="color:${color}">${ch}</td><td class="n">${c.daysChecked}</td><td class="n">${c.daysRed ? `<span class="red">${c.daysRed}</span>` : 0} / ${c.daysAmber ? `<span class="amber">${c.daysAmber}</span>` : 0}</td><td>${chart(c)}</td></tr>`;
    })
    .join('');
  const snap = d.snapshot?.length
    ? `<h2>The tenant today</h2><div class="grid">${d.snapshot.map((s) => `<div class="k"><b>${s.count === null ? '—' : fmt(s.count)}</b><span>${escapeHtml(s.label)}</span></div>`).join('')}</div>`
    : '';
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Identity operations report: ${escapeHtml(d.monthLabel)}</title>
<style>
body{font:14px/1.5 "Segoe UI",-apple-system,Roboto,Arial,sans-serif;color:#0f172a;max-width:1000px;margin:32px auto;padding:0 24px}
h1{font-size:24px;margin:0 0 4px}h2{font-size:16px;margin:28px 0 10px}.sub{color:#64748b;margin:0 0 20px}
ul.h{background:#f3f6fb;border-radius:10px;padding:14px 18px 14px 34px;margin:0}ul.h li{margin:4px 0}
table{border-collapse:collapse;width:100%;font-size:13px}th,td{border-bottom:1px solid #e3e8ef;padding:8px 10px;text-align:left;vertical-align:middle}th{background:#f6f8fb;font-size:12px;color:#334155}
td.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.u{color:#64748b;font-size:12px}.red{color:#b42318;font-weight:700}.amber{color:#8a5a00;font-weight:700}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}.k{border:1px solid #e3e8ef;border-radius:10px;padding:10px 12px}.k b{display:block;font-size:20px}.k span{color:#64748b;font-size:12px}
.foot{color:#94a3b8;font-size:12px;margin-top:28px}@media print{body{margin:0}}
</style></head><body>
<h1>Identity operations report: ${escapeHtml(d.monthLabel)}</h1>
<p class="sub">${escapeHtml(d.tenant)} · generated ${escapeHtml(d.generatedAt.slice(0, 16).replace('T', ' '))} UTC by identityscope</p>
<h2>Highlights</h2><ul class="h">${d.highlights.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}</ul>
<h2>Daily checks during the month</h2>
<table><thead><tr><th>Check</th><th>First day</th><th>Last day</th><th>Change</th><th>Days checked</th><th>Days red / amber</th><th>Trend</th></tr></thead><tbody>${rows}</tbody></table>
${snap}
<p class="foot">Lower is better for every check. Numbers come from the instant checks recorded on the computer that runs identityscope (one value per day: the last check of the day). Read-only: nothing was changed in the tenant.</p>
</body></html>`;
}
