/**
 * Where each governance group is used: what ISC lists as connected to it, plus the workflows whose
 * steps name it. Read-only (GET and the search).
 */
import { peopleById } from './operations-watch.js';
import { plainReason } from './plain.js';
import { pageList, type Transport } from './transport.js';

const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export interface GroupUse {
  kind: string;
  name: string;
  how: string;
}
export interface GroupMember {
  name: string;
  active: boolean;
  state: string;
}
export interface GroupUsageRow {
  id: string;
  group: string;
  description: string;
  owner: string;
  ownerState: string;
  members: number;
  activeMembers: number | null;
  memberList: GroupMember[];
  uses: GroupUse[];
  /** Places found. When ISC's list could not be read this is ISC's own count, without the list. */
  usedIn: number | null;
  findings: string[];
  /** bad: used but nobody can act. warn: a member or the owner left. info: not used. */
  level: 'bad' | 'warn' | 'info' | '';
}
export interface GroupUsage {
  rows: GroupUsageRow[];
  totals: { groups: number; used: number; unused: number; nobodyActive: number; noOwner: number };
  notes: string[];
}

const KINDS: Record<string, string> = { ACCESS_PROFILE: 'Access profile', ROLE: 'Role', SOD_POLICY: 'SoD policy', SOURCE: 'Source', ENTITLEMENT: 'Entitlement', CAMPAIGN: 'Campaign' };
const HOWS: Record<string, string> = { AccessRequestReviewer: 'Reviews access requests', Owner: 'Owner', ManagementWorkgroup: 'Manages it' };
const words = (s: string) => {
  const w = s.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return w.charAt(0).toUpperCase() + w.slice(1);
};

/** The steps of a workflow that mention a value, by name. */
export function stepsNaming(definition: unknown, value: string): string[] {
  const needle = JSON.stringify(value);
  const out: string[] = [];
  for (const [name, step] of Object.entries(obj(obj(definition)['steps']))) if (JSON.stringify(step).includes(needle)) out.push(name);
  return out;
}

export async function groupUsage(t: Transport, o: { maxGroups?: number; nameContains?: string; onProgress?: (m: string) => void } = {}): Promise<GroupUsage> {
  const notes: string[] = [];
  const groups: Record<string, unknown>[] = [];
  o.onProgress?.('Reading governance groups...');
  const part = o.nameContains?.trim().toLowerCase();
  for await (const g of pageList(t, '/workgroups/v1', {})) if (!part || String(g['name'] ?? '').toLowerCase().includes(part)) groups.push(g);
  const max = o.maxGroups ?? 500;
  const read = groups.slice(0, max);
  if (groups.length > max) notes.push(`${groups.length} groups; members and usage were read for the first ${max}.`);

  const members = new Map<string, { id: string; name: string }[]>();
  const uses = new Map<string, GroupUse[]>();
  let refused: string | undefined;
  for (const [i, g] of read.entries()) {
    const id = String(g['id']);
    if (i % 10 === 0) o.onProgress?.(`Reading members and usage (${i + 1} of ${read.length} groups)...`);
    if (g['memberCount'] !== 0) {
      try {
        const list: { id: string; name: string }[] = [];
        for await (const m of pageList(t, `/workgroups/v1/${encodeURIComponent(id)}/members`, {})) list.push({ id: String(m['id']), name: String(m['name'] ?? m['id']) });
        members.set(id, list);
      } catch (e) {
        notes.push(`Members of ${g['name']} could not be read (${plainReason(e)}).`);
      }
    } else members.set(id, []);
    if (g['connectionCount'] === 0 || refused) continue;
    try {
      const list: GroupUse[] = [];
      for await (const c of pageList(t, `/workgroups/v1/${encodeURIComponent(id)}/connections`, {})) {
        const what = obj(c['object']);
        const type = String(what['type'] ?? '');
        const how = String(c['connectionType'] ?? '');
        list.push({ kind: KINDS[type] ?? (type ? words(type) : 'Object'), name: String(what['name'] ?? what['id'] ?? ''), how: HOWS[how] ?? (how ? words(how) : '') });
      }
      uses.set(id, list);
    } catch (e) {
      refused = plainReason(e);
    }
  }
  if (refused) notes.push(`ISC's list of what a group is connected to could not be read (${refused}). "Used in" shows ISC's own count without the list.`);

  // Workflows are not in ISC's list: look for the group's ID in each step.
  let workflows = 0;
  try {
    o.onProgress?.('Looking for the groups in workflows...');
    for await (const w of pageList(t, '/workflows/v1', {})) {
      workflows++;
      const text = JSON.stringify(w['definition'] ?? {});
      for (const g of read) {
        const id = String(g['id']);
        if (!text.includes(JSON.stringify(id))) continue;
        const steps = stepsNaming(w['definition'], id);
        const list = uses.get(id) ?? [];
        list.push({ kind: 'Workflow', name: String(w['name'] ?? w['id']), how: steps.length ? `Named in ${steps.length > 1 ? 'steps' : 'step'} ${steps.slice(0, 3).join(', ')}${steps.length > 3 ? ` and ${steps.length - 3} more` : ''}` : 'Named in the workflow' });
        uses.set(id, list);
      }
    }
  } catch (e) {
    notes.push(`Workflows could not be read (${plainReason(e)}), so groups named in a workflow are not shown.`);
  }

  const people = await peopleById(t, [...[...members.values()].flat().map((m) => m.id), ...groups.map((g) => String(obj(g['owner'])['id'] ?? '')).filter(Boolean)], o.onProgress);
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const rows = groups.map((g): GroupUsageRow => {
    const id = String(g['id']);
    const ms = members.get(id);
    const memberList = (ms ?? []).map((m): GroupMember => {
      const p = people.get(m.id);
      return { name: p?.name ?? m.name, active: p?.active === true, state: p ? (p.active ? 'active' : p.lifecycle ?? 'inactive') : 'not found in ISC' };
    });
    const active = ms ? memberList.filter((m) => m.active).length : null;
    const ow = obj(g['owner']);
    const op = ow['id'] ? people.get(String(ow['id'])) : undefined;
    const ownerState = !ow['id'] ? 'none' : op ? (op.active ? 'active' : op.lifecycle ?? 'inactive') : 'not found in ISC';
    const list = uses.get(id) ?? [];
    const iscCount = typeof g['connectionCount'] === 'number' ? (g['connectionCount'] as number) : null;
    // The list when there is one; ISC's count when the list was refused or the group was past the limit.
    const listed = uses.has(id) || iscCount === 0;
    const usedIn = listed && !(refused && iscCount) ? list.length : iscCount === null ? (list.length || null) : iscCount + list.filter((u) => u.kind === 'Workflow').length;
    const findings: string[] = [];
    let level: GroupUsageRow['level'] = '';
    if (ms && usedIn) {
      if (!ms.length) findings.push(`Used in ${plural(usedIn, 'place', 'places')}, but has no members`);
      else if (active === 0) findings.push(`Used in ${plural(usedIn, 'place', 'places')}, but every member has left`);
      if (!ms.length || active === 0) level = 'bad';
    }
    if (ms && ms.length && active !== null && active > 0 && active < ms.length) findings.push(`${plural(ms.length - active, 'member has', 'members have')} left`);
    if (ms && !usedIn && ms.length > 0 && active === 0) findings.push('Every member has left');
    if (ownerState !== 'active') findings.push(ownerState === 'none' ? 'No owner' : `Owner has left (${ownerState})`);
    if (!level && findings.length) level = 'warn';
    if (usedIn === 0) {
      findings.push('Not used anywhere IdentityScope can see');
      if (!level) level = 'info';
    }
    return { id, group: String(g['name'] ?? id), description: str(g['description']) ?? '', owner: str(ow['displayName']) ?? str(ow['name']) ?? '', ownerState, members: ms?.length ?? Number(g['memberCount'] ?? 0), activeMembers: active, memberList, uses: list, usedIn, findings, level };
  });
  const order = { bad: 0, warn: 1, info: 2, '': 3 };
  rows.sort((a, b) => order[a.level] - order[b.level] || a.group.localeCompare(b.group));
  notes.push(
    `From ISC's own list of what each group is connected to (access profiles, roles, sources and SoD policies), and from the ${plural(workflows, 'workflow', 'workflows')} of the tenant, searched for each group's ID. Certification campaigns and forms are not searched.`,
  );
  return {
    rows,
    totals: {
      groups: rows.length,
      used: rows.filter((r) => (r.usedIn ?? 0) > 0).length,
      unused: rows.filter((r) => r.usedIn === 0).length,
      nobodyActive: rows.filter((r) => r.level === 'bad').length,
      noOwner: rows.filter((r) => r.ownerState !== 'active').length,
    },
    notes,
  };
}

/** One row per group and place, for the download. */
export function groupUsageCells(u: GroupUsage): (string | number | null)[][] {
  return u.rows.flatMap((r) => {
    const base = [r.group, r.owner || null, r.ownerState, r.members, r.activeMembers, r.usedIn];
    const tail = r.findings.join('; ') || null;
    return r.uses.length ? r.uses.map((x) => [...base, x.kind, x.name, x.how || null, tail]) : [[...base, null, null, null, tail]];
  });
}
export const GROUP_USAGE_COLUMNS = ['Group', 'Owner', 'Owner state', 'Members', 'Active members', 'Used in', 'Kind', 'Name', 'How the group is used', 'Findings'];
