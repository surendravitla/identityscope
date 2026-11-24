import nodemailer from 'nodemailer';
import { escapeHtml, summaryText, toHtml } from '../core/output/html.js';
import type { ReportResult } from '../core/types.js';
import type { EmailServer, JobEmail, JobWebhook } from './config.js';
import { fileName, MIME, render, type Format } from './write.js';

/** Mail servers commonly reject messages over about 25 MB; stay well below. */
const MAX_ATTACHMENTS_BYTES = 15 * 1024 * 1024;

export interface Mailer {
  sendMail(message: Record<string, unknown>): Promise<unknown>;
}

export function createMailer(server: EmailServer): Mailer {
  return nodemailer.createTransport({
    host: server.host,
    port: server.port,
    secure: server.secure,
    auth: server.user ? { user: server.user, pass: server.password ?? '' } : undefined,
    // Never send report data in clear text: STARTTLS is required when the connection does not start encrypted.
    requireTLS: !server.secure,
  });
}

function subjectFor(template: string | undefined, result: ReportResult): string {
  const t = template ?? '{report}: {rows} rows ({date})';
  return t
    .replace(/\{report\}/g, result.definition.name)
    .replace(/\{rows\}/g, result.stats.rows.toLocaleString('en-US'))
    .replace(/\{date\}/g, result.generatedAt.slice(0, 10))
    .replace(/[\r\n]+/g, ' ');
}

export async function sendEmail(
  mailer: Mailer,
  server: EmailServer,
  email: JobEmail,
  result: ReportResult,
  formats: Format[],
  base: string,
  extra: string[] = [],
): Promise<string> {
  const attachments: { filename: string; content: Buffer; contentType: string }[] = [];
  let size = 0;
  const skipped: string[] = [];
  for (const f of formats) {
    const content = Buffer.from(render(result, f));
    if (size + content.length > MAX_ATTACHMENTS_BYTES) {
      skipped.push(f);
      continue;
    }
    size += content.length;
    attachments.push({ filename: fileName(base, result.generatedAt, f), content, contentType: MIME[f] });
  }
  const notes = skipped.length
    ? [`The ${skipped.join(', ')} file was too large to attach; it is saved in the report output folder.`]
    : [];
  const text = [summaryText(result), ...extra, ...notes, '', 'Sent by identityscope.'].join('\n');
  const preview =
    email.previewRows && email.previewRows > 0
      ? toHtml(result, { maxRows: email.previewRows }).replace('<body>', `<body>${extra.length ? `<ul>${extra.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>` : ''}`)
      : undefined;
  const html =
    preview ??
    `<p><strong>${escapeHtml(result.definition.name)}</strong></p>` +
      `<p>${escapeHtml(summaryText(result)).replace(/\n/g, '<br>')}</p>` +
      (extra.length ? `<ul>${extra.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>` : '') +
      notes.map((n) => `<p>${escapeHtml(n)}</p>`).join('') +
      '<p style="color:#6b7280;font-size:12px">The data is in the attachment. Sent by identityscope.</p>';
  await mailer.sendMail({
    from: server.from,
    to: email.to,
    cc: email.cc && email.cc.length ? email.cc : undefined,
    subject: subjectFor(email.subject, result),
    text,
    html,
    attachments,
  });
  return `email to ${email.to.length + (email.cc?.length ?? 0)} recipient(s)`;
}

/** Posts a summary (counts only, never rows) to Teams, Slack or any JSON endpoint. */
export async function sendWebhook(hook: JobWebhook, result: ReportResult, fetchImpl: typeof fetch = fetch, extra: string[] = [], headline?: string): Promise<string> {
  const title = result.definition.name;
  const line = `${headline ?? `${result.stats.rows.toLocaleString('en-US')} rows`}${result.tenant ? ` from ${result.tenant}` : ''}, generated ${result.generatedAt.replace('T', ' ').slice(0, 16)} UTC`;
  let body: unknown;
  if (hook.kind === 'slack') {
    body = { text: `*${title}*\n${line}${extra.length ? `\n${extra.join('\n')}` : ''}${result.warnings.length ? `\n${result.warnings.join('\n')}` : ''}` };
  } else if (hook.kind === 'teams') {
    body = {
      type: 'message',
      attachments: [
        {
          contentType: 'application/vnd.microsoft.card.adaptive',
          content: {
            $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
            type: 'AdaptiveCard',
            version: '1.4',
            body: [
              { type: 'TextBlock', text: title, weight: 'Bolder', size: 'Medium', wrap: true },
              { type: 'TextBlock', text: line, wrap: true },
              ...extra.map((l) => ({ type: 'TextBlock', text: l, wrap: true, spacing: 'Small' })),
              ...result.warnings.map((w) => ({ type: 'TextBlock', text: w, wrap: true, isSubtle: true })),
            ],
          },
        },
      ],
    };
  } else {
    body = {
      report: { id: result.definition.id, name: title },
      rows: result.stats.rows,
      summary: extra,
      tenant: result.tenant,
      generatedAt: result.generatedAt,
      warnings: result.warnings,
    };
  }
  const res = await fetchImpl(hook.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`Webhook returned HTTP ${res.status}`);
  return `${hook.kind} message`;
}
