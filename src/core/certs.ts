/**
 * Certifications at a glance: campaign progress, reviewer progress and signs
 * of rubber-stamping (everything approved, signed off very fast). Read-only.
 */
import { pageList, type Transport } from './transport.js';

const str = (v: unknown) => (typeof v === 'string' && v !== '' ? v : undefined);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

export interface CampaignRow {
  id: string;
  name: string;
  type?: string;
  status?: string;
  deadline?: string;
  daysLeft: number | null;
  total: number;
  completed: number;
  percent: number;
  /** Active, past its deadline and not complete. */
  overdue: boolean;
  /** Active, due within 7 days and under 80% complete. */
  atRisk: boolean;
}

export interface ReviewerRow {
  name: string;
  email?: string;
  certifications: number;
  signed: number;
  decisionsMade: number;
  decisionsTotal: number;
  approved: number;
  revoked: number;
  approveRate: number | null;
  overdueOpen: number;
  campaigns: string[];
}

export interface StampFlag {
  reviewer: string;
  campaign: string;
  certification: string;
  decisions: number;
  approved: number;
  minutesToSignOff: number | null;
  reason: string;
}

export interface CertOverview {
  campaigns: CampaignRow[];
  reviewers: ReviewerRow[];
  flags: StampFlag[];
  totals: { active: number; overdue: number; atRisk: number; openDecisions: number; revokedInPeriod: number; approvedInPeriod: number };
  notes: string[];
}

export interface CertOptions {
  now?: Date;
  /** Completed campaigns with a deadline in the last N days are included. Default 90. */
  days?: number;
  /** Read every review item for approve/revoke counts (slower). Default true. */
  items?: boolean;
  /** Rubber-stamp limits. */
  minDecisions?: number;
  maxMinutes?: number;
  onProgress?: (m: string) => void;
}

export async function certificationsOverview(t: Transport, o: CertOptions = {}): Promise<CertOverview> {
  const now = o.now ?? new Date();
  const days = o.days ?? 90;
  const minDecisions = o.minDecisions ?? 20;
  const maxMinutes = o.maxMinutes ?? 30;
  const notes: string[] = [];
  const campaigns: CampaignRow[] = [];
  const raw: Record<string, unknown>[] = [];
  for await (const c of pageList(t, '/campaigns/v1', { detail: 'FULL' })) raw.push(c);
  for (const c of raw) {
    const status = str(c['status']);
    const deadline = str(c['deadline']);
    const dl = deadline ? Date.parse(deadline) : NaN;
    const recent = status === 'ACTIVE' || status === 'STAGED' || (Number.isFinite(dl) && dl >= now.getTime() - days * 86_400_000);
    if (!recent) continue;
    const total = num(c['totalCertifications']);
    const completed = num(c['completedCertifications']);
    const percent = total ? Math.round((completed / total) * 100) : status === 'COMPLETED' ? 100 : 0;
    const daysLeft = Number.isFinite(dl) ? Math.ceil((dl - now.getTime()) / 86_400_000) : null;
    campaigns.push({
      id: String(c['id']),
      name: String(c['name'] ?? c['id']),
      type: str(c['type']),
      status,
      deadline,
      daysLeft,
      total,
      completed,
      percent,
      overdue: status === 'ACTIVE' && daysLeft !== null && daysLeft < 0 && percent < 100,
      atRisk: status === 'ACTIVE' && daysLeft !== null && daysLeft >= 0 && daysLeft <= 7 && percent < 80,
    });
  }
  campaigns.sort((a, b) => Number(b.status === 'ACTIVE') - Number(a.status === 'ACTIVE') || String(a.deadline ?? '').localeCompare(String(b.deadline ?? '')));

  const reviewers = new Map<string, ReviewerRow>();
  const flags: StampFlag[] = [];
  let openDecisions = 0;
  let approvedAll = 0;
  let revokedAll = 0;
  let certsSeen = 0;
  for (const c of campaigns.filter((x) => x.status === 'ACTIVE' || x.status === 'COMPLETED').slice(0, 30)) {
    o.onProgress?.(`Reading reviews of ${c.name}...`);
    for await (const cert of pageList(t, '/certifications/v1', { filters: `campaign.id eq ${JSON.stringify(c.id)}` })) {
      certsSeen++;
      const rv = obj(cert['reviewer']);
      const name = String(rv['name'] ?? 'Unknown reviewer');
      const r = reviewers.get(name) ?? { name, email: str(rv['email']), certifications: 0, signed: 0, decisionsMade: 0, decisionsTotal: 0, approved: 0, revoked: 0, approveRate: null, overdueOpen: 0, campaigns: [] };
      reviewers.set(name, r);
      r.certifications++;
      if (!r.campaigns.includes(c.name)) r.campaigns.push(c.name);
      const made = num(cert['decisionsMade']);
      const total = num(cert['decisionsTotal']);
      r.decisionsMade += made;
      r.decisionsTotal += total;
      const done = cert['completed'] === true;
      if (cert['signed']) r.signed++;
      if (!done) openDecisions += Math.max(0, total - made);
      const due = Date.parse(String(cert['due'] ?? c.deadline ?? ''));
      if (!done && Number.isFinite(due) && due < now.getTime()) r.overdueOpen++;
      let approved = 0;
      let revoked = 0;
      if (o.items !== false) {
        for await (const item of pageList(t, `/certifications/v1/${encodeURIComponent(String(cert['id']))}/access-review-items`)) {
          if (item['decision'] === 'APPROVE') approved++;
          else if (item['decision'] === 'REVOKE') revoked++;
        }
        r.approved += approved;
        r.revoked += revoked;
        approvedAll += approved;
        revokedAll += revoked;
      }
      const signedAt = Date.parse(String(cert['signed'] ?? ''));
      const opened = Date.parse(String(cert['created'] ?? ''));
      const minutes = Number.isFinite(signedAt) && Number.isFinite(opened) ? Math.max(0, Math.round((signedAt - opened) / 60_000)) : null;
      const decided = approved + revoked || made;
      if (o.items !== false && decided >= minDecisions && revoked === 0) {
        const fast = minutes !== null && minutes <= maxMinutes;
        if (fast || decided >= minDecisions * 5) {
          flags.push({
            reviewer: name,
            campaign: c.name,
            certification: String(cert['name'] ?? cert['id']),
            decisions: decided,
            approved,
            minutesToSignOff: minutes,
            reason: fast ? `Approved all ${decided} items and signed off ${minutes} min after the review opened` : `Approved all ${decided} items without a single revoke`,
          });
        }
      }
    }
  }
  for (const r of reviewers.values()) r.approveRate = r.approved + r.revoked ? Math.round((r.approved / (r.approved + r.revoked)) * 100) : null;
  const reviewerList = [...reviewers.values()].sort((a, b) => b.overdueOpen - a.overdueOpen || b.decisionsTotal - b.decisionsMade - (a.decisionsTotal - a.decisionsMade) || a.name.localeCompare(b.name));
  flags.sort((a, b) => (a.minutesToSignOff ?? 1e9) - (b.minutesToSignOff ?? 1e9) || b.decisions - a.decisions);
  const expected = campaigns.filter((c) => c.status === 'ACTIVE' || c.status === 'COMPLETED').reduce((n, c) => n + c.total, 0);
  if (expected > 0 && certsSeen === 0) notes.push('ISC returned the campaigns but none of their reviews. The reviews API may only show reviews to their reviewers or to a certification admin; run this with a certification admin\'s token for the reviewer view.');
  if (campaigns.filter((c) => c.status === 'ACTIVE' || c.status === 'COMPLETED').length > 30) notes.push('Only the 30 most relevant campaigns were read in detail.');
  return {
    campaigns,
    reviewers: reviewerList,
    flags,
    totals: {
      active: campaigns.filter((c) => c.status === 'ACTIVE').length,
      overdue: campaigns.filter((c) => c.overdue).length,
      atRisk: campaigns.filter((c) => c.atRisk).length,
      openDecisions,
      approvedInPeriod: approvedAll,
      revokedInPeriod: revokedAll,
    },
    notes,
  };
}
