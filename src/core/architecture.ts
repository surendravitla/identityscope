/**
 * Architecture document: how this tenant handles joiners, movers and leavers, written from what
 * the tenant itself returns. Read-only: list calls only. The same content feeds the PDF and Word files.
 */
import { describeCriteria, type Criteria } from './roles.js';
import { pageList, type Transport } from './transport.js';

const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : []);
const num = (n: number) => n.toLocaleString('en-US');
const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
const reason = (e: unknown) => ((e as { status?: number }).status === 403 ? 'no permission' : (e as Error).message.split('\n')[0]!);
const short = (s: string, max = 160) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
const list = (xs: string[], max = 6) => (xs.length <= max ? xs.join(', ') : `${xs.slice(0, max).join(', ')} and ${xs.length - max} more`);

export interface DocTable {
  columns: string[];
  rows: string[][];
  /** Relative column widths; equal when left out. */
  widths?: number[];
}
export interface FlowStep {
  title: string;
  text: string;
}
export interface DocSection {
  title: string;
  /** One sentence; this is what the leadership version shows. */
  summary: string;
  paragraphs: string[];
  table?: DocTable;
  /** Detail for the technical team; left out of the leadership version. */
  technical?: boolean;
}
export interface DocChapter {
  title: string;
  lead: string;
  flow?: FlowStep[];
  sections: DocSection[];
}
export interface Architecture {
  title: string;
  tenant: string;
  generated: string;
  /** The page a leader reads first. */
  summary: string[];
  facts: { label: string; value: string }[];
  chapters: DocChapter[];
  notes: string[];
}

/** What a workflow step does, in plain words, from its action or operator ID. */
const STEP_WORDS: [RegExp, string][] = [
  [/send-email/, 'sends an email'],
  [/^sp:http/, 'calls a web address'],
  [/get-identity|get-identities|list-identities/, 'reads identity data'],
  [/get-access|get-list-access|list-access/, 'reads access'],
  [/access:manage|manage-access|access-request/, 'adds or removes access'],
  [/get-manager|manager/, 'looks up the manager'],
  [/update-identity|refresh-identit|process-identit/, 'refreshes the identity'],
  [/account.*(disable|enable|unlock)|(disable|enable|unlock).*account|manage-accounts?/, 'enables, disables or unlocks accounts'],
  [/get-accounts?|list-accounts?/, 'reads accounts'],
  [/forms?/, 'asks someone to fill in a form'],
  [/approval/, 'asks for an approval'],
  [/campaign|certif/, 'starts or reads a certification campaign'],
  [/wait|sleep/, 'waits'],
  [/compare|choice|operator:c/, 'takes a decision'],
  [/loop/, 'repeats steps for each item'],
  [/define-variable|operator:d|variable/, 'works out a value'],
  [/success/, 'ends successfully'],
  [/failure|error/, 'ends with an error'],
  [/sod|violation/, 'checks separation of duties'],
  [/service-?desk|ticket/, 'opens a ticket'],
  [/password/, 'handles a password'],
];
function stepWords(s: Record<string, unknown>): string {
  const id = `${str(s['actionId']) ?? ''} ${str(s['type']) ?? ''}`.toLowerCase();
  for (const [re, words] of STEP_WORDS) if (re.test(id)) return words;
  return str(s['actionId']) ?? str(s['type']) ?? 'does a step';
}
/** The steps of a workflow in the order they run (the first path at each decision). */
export function workflowInWords(definition: unknown): string {
  const def = obj(definition);
  const steps = obj(def['steps']);
  const out: string[] = [];
  const seen = new Set<string>();
  let cur = str(def['start']);
  while (cur && !seen.has(cur) && out.length < 12) {
    seen.add(cur);
    const s = obj(steps[cur]);
    const w = stepWords(s);
    if (!/^ends /.test(w) && out[out.length - 1] !== w) out.push(w);
    cur = str(s['nextStep']) ?? str(obj(arr(s['choices'])[0])['nextStep']) ?? str(s['defaultStep']);
  }
  const total = Object.keys(steps).length;
  if (!out.length) return total ? `${plural(total, 'step')}` : 'no steps';
  return `${out.join(', then ')}${total > seen.size ? ` (${plural(total, 'step')} in all, with branches)` : ''}`;
}
const TRIGGER_WORDS: [RegExp, string][] = [
  [/identity-created/, 'an identity is created'],
  [/identity-attributes-changed/, 'an identity attribute changes'],
  [/identity-deleted/, 'an identity is deleted'],
  [/access-request-(submitted|dynamic-approver|pre-approval)/, 'an access request is submitted'],
  [/access-request-decision|post-approval/, 'an access request is decided'],
  [/provisioning-(action-)?completed/, 'provisioning finishes'],
  [/account-aggregation-completed/, 'an account aggregation finishes'],
  [/source-(created|updated|deleted)/, 'a source is created, changed or deleted'],
  [/campaign-(activated|ended|generated)/, 'a certification campaign starts or ends'],
  [/certification-signed-off/, 'a certification is signed off'],
  [/va-cluster-status/, 'a Virtual Appliance cluster changes state'],
  [/saved-search-complete/, 'a scheduled search finishes'],
  [/form-submitted/, 'a form is submitted'],
  [/account-(uncorrelated|correlated|attributes-changed)/, 'an account is linked, unlinked or changes'],
  [/outlier/, 'an access outlier is found'],
];
export function triggerInWords(trigger: unknown): string {
  const t = obj(trigger);
  const type = (str(t['type']) ?? '').toUpperCase();
  const a = obj(t['attributes']);
  const id = (str(a['id']) ?? '').toLowerCase();
  if (type === 'SCHEDULED') return `on a schedule${str(a['cronString']) ? ` (${str(a['cronString'])})` : str(a['frequency']) ? ` (${String(a['frequency']).toLowerCase()})` : ''}`;
  if (type === 'EXTERNAL') return 'when another system calls it';
  for (const [re, words] of TRIGGER_WORDS) if (re.test(id)) return `when ${words}${str(a['filter.$']) ?? str(a['filter']) ? ', with a filter' : ''}`;
  return id ? `on the event ${id}` : type ? type.toLowerCase() : 'not set';
}

/** How one identity attribute is filled, in words. */
function mappingInWords(m: Record<string, unknown>, transformNames: Map<string, string>): { from: string; through: string; transform?: string } {
  const td = obj(m['transformDefinition']);
  const a = obj(td['attributes']);
  const type = str(td['type']) ?? '';
  const source = str(a['sourceName']) ?? str(obj(a['input'])['sourceName']);
  const attr = str(a['attributeName']) ?? str(obj(obj(a['input'])['attributes'])['attributeName']);
  const id = str(a['id']);
  if (type === 'accountAttribute') return { from: `${attr ?? '?'} on ${source ?? '?'}`, through: 'copied as it is' };
  if (type === 'reference') return { from: source ? `${attr ?? '?'} on ${source}` : 'several inputs', through: `transform ${transformNames.get(id ?? '') ?? id ?? '?'}`, transform: transformNames.get(id ?? '') ?? id };
  if (type === 'rule') return { from: source ? `${attr ?? '?'} on ${source}` : 'a rule', through: `rule ${str(a['name']) ?? id ?? '?'}` };
  if (type === 'static') return { from: 'a fixed value', through: 'static' };
  return { from: source ? `${attr ?? '?'} on ${source}` : '—', through: type || '—' };
}

function approvalInWords(cfg: unknown, groups: Map<string, string>): string {
  const schemes = arr(obj(cfg)['approvalSchemes']).map(obj);
  if (!schemes.length) return 'no approval';
  return schemes
    .map((s) => {
      const t = String(s['approverType'] ?? '').toUpperCase();
      if (t === 'MANAGER') return 'manager';
      if (t === 'OWNER') return 'owner';
      if (t === 'SOURCE_OWNER') return 'source owner';
      if (t === 'APP_OWNER') return 'application owner';
      if (t === 'GOVERNANCE_GROUP') return `group ${groups.get(String(s['approverId'])) ?? 'not found'}`;
      if (t === 'WORKFLOW') return 'a workflow decides';
      return t.toLowerCase().replace(/_/g, ' ') || 'approval';
    })
    .join(', then ');
}

function criteriaAttributes(c: Criteria | null | undefined, out: Set<string>): void {
  if (!c) return;
  if (c.key?.type === 'IDENTITY') out.add(c.key.property.replace(/^attribute\./, ''));
  for (const k of c.children ?? []) criteriaAttributes(k, out);
}

export async function collectArchitecture(t: Transport, o: { tenant: string; now?: Date; onProgress?: (m: string) => void }): Promise<Architecture> {
  const notes: string[] = [];
  const read = async (label: string, path: string, query: Record<string, string | number | boolean> = {}, max = 20_000): Promise<Record<string, unknown>[]> => {
    o.onProgress?.(`Reading ${label}...`);
    const out: Record<string, unknown>[] = [];
    try {
      for await (const x of pageList(t, path, query, { max })) {
        out.push(x);
        if (out.length % 1000 === 0) o.onProgress?.(`Reading ${label}... ${num(out.length)}`);
      }
      if (out.length >= max) notes.push(`Only the first ${num(max)} ${label} were read.`);
    } catch (e) {
      notes.push(`${label[0]!.toUpperCase()}${label.slice(1)} could not be read (${reason(e)}); that part of the document is empty.`);
    }
    return out;
  };

  const sources = await read('sources', '/sources/v1');
  const profiles = await read('identity profiles', '/identity-profiles/v1');
  const transforms = await read('transforms', '/transforms/v1');
  const roles = await read('roles', '/roles/v1');
  const aps = await read('access profiles', '/access-profiles/v1');
  const workflows = await read('workflows', '/workflows/v1');
  const sod = await read('separation-of-duties policies', '/sod-policies/v1');
  const rules = await read('connector rules', '/connector-rules/v1');
  const groups = await read('governance groups', '/workgroups/v1');
  const subscriptions = await read('event subscriptions', '/trigger-subscriptions/v1');

  const sourceName = new Map(sources.map((s) => [String(s['id']), String(s['name'])]));
  const apName = new Map(aps.map((a) => [String(a['id']), String(a['name'])]));
  const groupName = new Map(groups.map((g) => [String(g['id']), String(g['name'])]));
  const transformName = new Map(transforms.flatMap((x) => [[String(x['id']), String(x['name'])], [String(x['name']), String(x['name'])]] as [string, string][]));

  // Lifecycle states of every identity profile.
  const states = new Map<string, Record<string, unknown>[]>();
  for (const p of profiles) {
    const id = String(p['id']);
    if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) continue;
    states.set(id, await read(`lifecycle states of ${String(p['name'])}`, `/identity-profiles/v1/${id}/lifecycle-states`));
  }
  // How accounts are created, for the sources that have a create policy.
  const createPolicies = new Map<string, Record<string, unknown>>();
  const targets = sources.filter((s) => s['authoritative'] !== true).slice(0, 150);
  let pi = 0;
  for (const s of targets) {
    const id = String(s['id']);
    if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) continue;
    if (++pi % 10 === 1) o.onProgress?.(`Reading how accounts are created... ${pi} of ${targets.length} sources`);
    try {
      for await (const pol of pageList(t, `/sources/v1/${id}/provisioning-policies`, {}, { max: 20 })) if (String(pol['usageType']).toUpperCase() === 'CREATE') createPolicies.set(id, pol);
    } catch (e) {
      if (!notes.some((n) => n.startsWith('How accounts are created'))) notes.push(`How accounts are created could not be read for some sources (${reason(e)}).`);
    }
  }
  if (sources.filter((s) => s['authoritative'] !== true).length > targets.length) notes.push(`Account creation was read for the first ${targets.length} sources.`);

  const authoritative = sources.filter((s) => s['authoritative'] === true);
  const ruleRoles = roles.filter((r) => String(obj(r['membership'])['type']) === 'STANDARD' && obj(r['membership'])['criteria']);
  const requestableRoles = roles.filter((r) => r['requestable'] === true);
  const requestableAps = aps.filter((a) => a['requestable'] === true);
  const enabledWf = workflows.filter((w) => w['enabled'] === true);
  const totalIdentities = profiles.reduce((n, p) => n + (Number(p['identityCount']) || 0), 0);

  // Which transforms each identity profile uses.
  const transformUse = new Map<string, Set<string>>();
  const mappingRows: string[][] = [];
  for (const p of profiles) {
    for (const m of arr(obj(p['identityAttributeConfig'])['attributeTransforms']).map(obj)) {
      const w = mappingInWords(m, transformName);
      mappingRows.push([String(p['name']), String(m['identityAttributeName'] ?? '?'), w.from, w.through]);
      if (w.transform) (transformUse.get(w.transform) ?? transformUse.set(w.transform, new Set()).get(w.transform)!).add(String(p['name']));
    }
  }
  const stateRows: string[][] = [];
  const leaverSteps: FlowStep[] = [];
  for (const p of profiles) {
    for (const s of states.get(String(p['id'])) ?? []) {
      const actions = arr(s['accountActions']).map(obj).map((a) => {
        const act = String(a['action'] ?? '').toLowerCase();
        const ids = arr(a['sourceIds']).map(String);
        const ex = arr(a['excludeSourceIds']).map(String);
        const where = a['allSources'] === true || (!ids.length && !ex.length) ? 'all sources' : ids.length ? list(ids.map((i) => sourceName.get(i) ?? i), 4) : `all sources except ${list(ex.map((i) => sourceName.get(i) ?? i), 4)}`;
        return `${act} accounts on ${where}`;
      });
      const access = arr(s['accessProfileIds']).map((i) => apName.get(String(i)) ?? String(i));
      const mail = obj(s['emailNotificationOption']);
      const told = [mail['notifyManagers'] === true ? 'the manager' : '', mail['notifyAllAdmins'] === true ? 'all admins' : '', mail['notifySpecificUsers'] === true ? plural(arr(mail['emailAddressList']).length, 'named address', 'named addresses') : ''].filter(Boolean);
      stateRows.push([String(p['name']), `${str(s['name']) ?? '?'}${s['enabled'] === false ? ' (switched off)' : ''}`, s['identityCount'] === undefined ? '—' : num(Number(s['identityCount']) || 0), actions.join('; ') || 'nothing', access.length ? list(access, 4) : 'none', told.join(', ') || 'nobody']);
      const leaves = /inactive|terminat|leaver|disabled|offboard/i.test(`${String(s['technicalName'] ?? '')} ${String(s['identityState'] ?? '')}`) || actions.some((a) => /^(disable|delete)/.test(a));
      if (leaves && s['enabled'] !== false && leaverSteps.length < 6) leaverSteps.push({ title: `State "${str(s['name']) ?? '?'}"`, text: short(`${String(p['name'])}: ${actions.join('; ') || 'changes no accounts'}${told.length ? `; tells ${told.join(' and ')}` : ''}`, 150) });
    }
  }

  const depends = new Map<string, string[]>();
  for (const r of ruleRoles) {
    const set = new Set<string>();
    criteriaAttributes(obj(r['membership'])['criteria'] as Criteria, set);
    for (const a of set) (depends.get(a) ?? depends.set(a, []).get(a)!).push(String(r['name']));
  }
  const wfBy = (re: RegExp) => workflows.filter((w) => w['enabled'] === true && re.test(String(obj(obj(w['trigger'])['attributes'])['id'] ?? '')));
  const wfCreated = wfBy(/identity-created/);
  const wfChanged = wfBy(/identity-attributes-changed/);
  const wfRequest = wfBy(/access-request/);

  const approvals = new Map<string, number>();
  for (const a of requestableAps) {
    const w = approvalInWords(a['accessRequestConfig'], groupName);
    approvals.set(w, (approvals.get(w) ?? 0) + 1);
  }
  for (const r of requestableRoles) {
    const w = approvalInWords(r['accessRequestConfig'], groupName);
    approvals.set(w, (approvals.get(w) ?? 0) + 1);
  }
  const noOwner = (xs: Record<string, unknown>[]) => xs.filter((x) => !str(obj(x['owner'])['id'])).length;

  const chapters: DocChapter[] = [];
  chapters.push({
    title: 'The big picture',
    lead: `Identities enter ISC from ${plural(authoritative.length, 'authoritative source')}${authoritative.length ? ` (${list(authoritative.map((s) => String(s['name'])), 4)})` : ''}. ISC builds each identity through ${plural(profiles.length, 'identity profile')}, gives access through ${plural(roles.length, 'role')} and ${plural(aps.length, 'access profile')}, and manages accounts on ${plural(sources.length - authoritative.length, 'connected source')}.`,
    flow: [
      { title: 'Authoritative sources', text: authoritative.length ? list(authoritative.map((s) => String(s['name'])), 3) : 'None marked authoritative' },
      { title: 'Identity profiles', text: `${plural(profiles.length, 'profile')} build ${totalIdentities ? num(totalIdentities) : 'the'} identities and set the lifecycle state` },
      { title: 'Access model', text: `${plural(ruleRoles.length, 'role')} given by rule, ${plural(requestableRoles.length + requestableAps.length, 'item')} on request` },
      { title: 'Connected sources', text: `Accounts and access on ${plural(sources.length - authoritative.length, 'source')}` },
    ],
    sections: [
      {
        title: 'Sources',
        summary: `${plural(sources.length, 'source')}: ${plural(authoritative.length, 'authoritative source')} that identities come from and ${num(sources.length - authoritative.length)} that ISC manages accounts on. ${noOwner(sources) ? `${plural(noOwner(sources), 'source has', 'sources have')} no owner.` : 'Every source has an owner.'}`,
        paragraphs: [],
        table: { columns: ['Source', 'Kind', 'Role', 'Owner'], widths: [3, 2.4, 1.6, 2], rows: sources.map((s) => [String(s['name']), str(s['type']) ?? str(s['connectorName']) ?? '—', s['authoritative'] === true ? 'Authoritative' : 'Managed', str(obj(s['owner'])['name']) ?? 'none']) },
        technical: true,
      },
    ],
  });

  const createSources = [...createPolicies.keys()].map((i) => sourceName.get(i) ?? i);
  chapters.push({
    title: 'Joiner: a new identity',
    lead: `When a record appears in an authoritative source, ISC creates an identity, calculates its attributes, puts it in a lifecycle state, gives the roles whose rules it meets and creates the accounts that access needs.`,
    flow: [
      { title: '1. Record arrives', text: authoritative.length ? `In ${list(authoritative.map((s) => String(s['name'])), 2)}` : 'In the authoritative source' },
      { title: '2. Identity is built', text: `${plural(mappingRows.length, 'attribute mapping')} across ${plural(profiles.length, 'profile')}` },
      { title: '3. Lifecycle state is set', text: `${plural(stateRows.length, 'state')} defined in all` },
      { title: '4. Roles by rule', text: `${plural(ruleRoles.length, 'role')} can be given automatically` },
      { title: '5. Accounts are created', text: createSources.length ? `Create rules on ${plural(createSources.length, 'source')}` : 'No create policy was found' },
      { title: '6. Automation starts', text: wfCreated.length ? `${plural(wfCreated.length, 'workflow')} on "identity created"` : 'No workflow starts on "identity created"' },
    ],
    sections: [
      {
        title: 'Identity profiles',
        summary: `${plural(profiles.length, 'identity profile')}: ${list(profiles.map((p) => `${String(p['name'])} from ${str(obj(p['authoritativeSource'])['name']) ?? '?'}`), 4)}.`,
        paragraphs: ['Each profile reads one authoritative source. When an identity could belong to more than one profile, the profile with the lowest priority number wins.'],
        table: { columns: ['Identity profile', 'Authoritative source', 'Identities', 'Priority', 'Owner'], widths: [3, 3, 1.4, 1.2, 2], rows: profiles.map((p) => [String(p['name']), str(obj(p['authoritativeSource'])['name']) ?? '—', p['identityCount'] === undefined ? '—' : num(Number(p['identityCount']) || 0), String(p['priority'] ?? '—'), str(obj(p['owner'])['name']) ?? 'none']) },
      },
      {
        title: 'How identity attributes are filled',
        summary: `${plural(mappingRows.length, 'identity attribute')} are filled: ${num(mappingRows.filter((r) => r[3] === 'copied as it is').length)} copied as they are and ${num(mappingRows.filter((r) => r[3] !== 'copied as it is').length)} through a transform or rule.`,
        paragraphs: [],
        table: { columns: ['Identity profile', 'Identity attribute', 'Comes from', 'Through'], widths: [2.2, 2.2, 3, 2.6], rows: mappingRows },
        technical: true,
      },
      {
        title: 'Roles given by rule (birthright)',
        summary: ruleRoles.length ? `${plural(ruleRoles.length, 'role')} are given automatically when an identity meets the role's rule.` : 'No role is given by rule; all access is requested or assigned.',
        paragraphs: [],
        table: { columns: ['Role', 'Given when', 'Gives', 'Owner'], widths: [2.4, 4.4, 1.8, 1.6], rows: ruleRoles.slice(0, 400).map((r) => [String(r['name']) + (r['enabled'] === false ? ' (off)' : ''), short(describeCriteria(obj(r['membership'])['criteria'] as Criteria, sourceName), 260), `${plural(arr(r['accessProfiles']).length, 'access profile')}${arr(r['entitlements']).length ? `, ${plural(arr(r['entitlements']).length, 'entitlement')}` : ''}`, str(obj(r['owner'])['name']) ?? 'none']) },
      },
      {
        title: 'How accounts are created',
        summary: createSources.length ? `${plural(createSources.length, 'source has', 'sources have')} rules for creating an account: ${list(createSources, 5)}.` : 'No source has a create policy that could be read.',
        paragraphs: ['For each source, these are the account fields ISC fills when it creates an account, and where each value comes from.'],
        table: {
          columns: ['Source', 'Account field', 'Value comes from'],
          widths: [2.6, 2.6, 4.8],
          rows: [...createPolicies.entries()].flatMap(([id, pol]) =>
            arr(pol['fields']).map(obj).slice(0, 60).map((f) => {
              const tr = obj(f['transform']);
              const a = obj(tr['attributes']);
              const type = str(tr['type']) ?? '';
              const from = type === 'identityAttribute' ? `identity attribute ${str(a['name']) ?? '?'}` : type === 'static' ? `fixed value` : type === 'rule' ? `rule ${str(a['name']) ?? '?'}` : type === 'reference' ? `transform ${transformName.get(String(a['id'])) ?? str(a['id']) ?? '?'}` : type ? `${type}` : 'not set';
              return [sourceName.get(id) ?? id, str(f['name']) ?? '?', `${from}${f['isRequired'] === true ? ' (required)' : ''}`];
            }),
          ),
        },
        technical: true,
      },
    ],
  });

  chapters.push({
    title: 'Mover: an identity changes',
    lead: `When an attribute changes in the authoritative source, ISC recalculates the identity. Roles given by rule are then added or removed, and workflows that listen for attribute changes start.`,
    flow: [
      { title: '1. Attribute changes', text: 'In the authoritative source, for example department or manager' },
      { title: '2. Identity is recalculated', text: 'The same mappings as for a joiner' },
      { title: '3. Roles are re-checked', text: depends.size ? `Rules look at ${plural(depends.size, 'attribute')}` : 'No role depends on an attribute' },
      { title: '4. Access follows', text: 'Access from a role that no longer applies is removed; new access is provisioned' },
      { title: '5. Automation starts', text: wfChanged.length ? `${plural(wfChanged.length, 'workflow')} on "attribute changed"` : 'No workflow listens for attribute changes' },
    ],
    sections: [
      {
        title: 'Attributes that decide access',
        summary: depends.size ? `A change to ${list([...depends.keys()].sort(), 6)} can add or remove a role.` : 'No role rule looks at an identity attribute, so a move does not change access by itself.',
        paragraphs: ['If one of these attributes changes for an identity, ISC re-checks the roles listed next to it.'],
        table: { columns: ['Identity attribute', 'Roles whose rule looks at it', 'How many'], widths: [2.4, 6, 1.2], rows: [...depends.entries()].sort((a, b) => b[1].length - a[1].length).map(([a, rs]) => [a, list(rs, 8), num(rs.length)]) },
      },
      {
        title: 'Access that does not move by itself',
        summary: `${plural(requestableRoles.length, 'role')} and ${plural(requestableAps.length, 'access profile')} are given on request. Access given that way stays after a move until someone removes it or a certification revokes it.`,
        paragraphs: [],
      },
    ],
  });

  chapters.push({
    title: 'Leaver: an identity leaves',
    lead: `When the authoritative source marks someone as gone, the identity profile moves the identity to a leaver lifecycle state. What happens next is set on that state: which accounts are disabled, which access is given or taken, and who is told.`,
    flow: leaverSteps.length ? [{ title: 'Record ends', text: 'The authoritative source marks the identity as gone' }, ...leaverSteps] : [{ title: 'Record ends', text: 'The authoritative source marks the identity as gone' }, { title: 'No leaver state found', text: 'No switched-on lifecycle state disables or deletes accounts' }],
    sections: [
      {
        title: 'What each lifecycle state does',
        summary: `${plural(stateRows.length, 'lifecycle state')} across ${plural(profiles.length, 'identity profile')}; ${plural(stateRows.filter((r) => /disable|delete/.test(r[3]!)).length, 'state disables or deletes', 'states disable or delete')} accounts.`,
        paragraphs: ['ISC decides which state an identity is in from the lifecycle state attribute of its identity profile.'],
        table: { columns: ['Identity profile', 'Lifecycle state', 'Identities', 'Accounts', 'Access given', 'Who is told'], widths: [2, 2, 1.2, 3.4, 2, 1.6], rows: stateRows },
      },
    ],
  });

  chapters.push({
    title: 'Access model',
    lead: `Access is packaged in three layers: entitlements on a source, access profiles that bundle entitlements of one source, and roles that bundle access profiles across sources.`,
    flow: [
      { title: 'Roles', text: `${plural(roles.length, 'role')}; ${num(ruleRoles.length)} by rule, ${num(requestableRoles.length)} on request` },
      { title: 'Access profiles', text: `${plural(aps.length, 'access profile')}; ${num(requestableAps.length)} on request` },
      { title: 'Entitlements', text: 'The rights on each connected source' },
    ],
    sections: [
      {
        title: 'Ownership',
        summary: `${noOwner(roles) ? `${plural(noOwner(roles), 'role has', 'roles have')} no owner` : 'Every role has an owner'}; ${noOwner(aps) ? `${plural(noOwner(aps), 'access profile has', 'access profiles have')} no owner` : 'every access profile has an owner'}.`,
        paragraphs: ['An owner approves requests where the approval says "owner" and is asked to review the access in certifications.'],
      },
      {
        title: 'All roles',
        summary: `${plural(roles.length, 'role')}, of which ${num(roles.filter((r) => r['enabled'] === false).length)} are switched off.`,
        paragraphs: roles.length > 1500 ? [`The first 1,500 of ${num(roles.length)} roles are listed.`] : [],
        table: { columns: ['Role', 'Membership', 'Requestable', 'Contains', 'Owner'], widths: [3.2, 1.8, 1.2, 2, 1.8], rows: roles.slice(0, 1500).map((r) => [String(r['name']) + (r['enabled'] === false ? ' (off)' : ''), String(obj(r['membership'])['type']) === 'STANDARD' ? 'by rule' : String(obj(r['membership'])['type']) === 'IDENTITY_LIST' ? 'fixed list' : 'request or assignment', r['requestable'] === true ? 'yes' : 'no', plural(arr(r['accessProfiles']).length, 'access profile'), str(obj(r['owner'])['name']) ?? 'none']) },
        technical: true,
      },
    ],
  });

  chapters.push({
    title: 'Approvals and controls',
    lead: `Requested access goes through the approval set on the role or access profile. Separation-of-duties policies define combinations of access nobody should hold together.`,
    sections: [
      {
        title: 'Who approves requests',
        summary: approvals.size ? `Across ${plural(requestableRoles.length + requestableAps.length, 'requestable item')}: ${list([...approvals.entries()].sort((a, b) => b[1] - a[1]).map(([w, n]) => `${num(n)} with ${w}`), 4)}.` : 'Nothing is requestable.',
        paragraphs: [approvals.get('no approval') ? `${plural(approvals.get('no approval')!, 'requestable item is', 'requestable items are')} granted without any approval.` : ''].filter(Boolean),
        table: { columns: ['Approval', 'Requestable items'], widths: [7, 2], rows: [...approvals.entries()].sort((a, b) => b[1] - a[1]).map(([w, n]) => [w, num(n)]) },
      },
      {
        title: 'Separation-of-duties policies',
        summary: sod.length ? `${plural(sod.length, 'policy', 'policies')}, of which ${num(sod.filter((p) => String(p['state']).toUpperCase() === 'ENFORCED').length)} are enforced.` : 'No separation-of-duties policy is defined.',
        paragraphs: [],
        table: { columns: ['Policy', 'State', 'What it is for', 'Owner'], widths: [2.6, 1.2, 4.6, 1.6], rows: sod.map((p) => [String(p['name']), String(p['state'] ?? '—').toLowerCase(), short(str(p['description']) ?? '—', 220), str(obj(p['ownerRef'])['name']) ?? 'none']) },
      },
      {
        title: 'Event subscriptions',
        summary: subscriptions.length ? `${plural(subscriptions.length, 'subscription')} send ISC events to other systems or ask them for a decision.` : 'No event subscription is set up.',
        paragraphs: [],
        table: { columns: ['Subscription', 'Event', 'Sent to', 'On'], widths: [3, 3.4, 1.6, 1], rows: subscriptions.map((s) => [String(s['name']), str(s['triggerName']) ?? str(s['triggerId']) ?? '—', String(s['type'] ?? '—').toLowerCase(), s['enabled'] === false ? 'no' : 'yes']) },
        technical: true,
      },
    ],
  });

  chapters.push({
    title: 'Automation',
    lead: `${plural(workflows.length, 'workflow')} automate steps around the lifecycle; ${num(enabledWf.length)} are switched on. ${wfRequest.length ? `${plural(wfRequest.length, 'workflow')} take part in access requests.` : ''}`,
    sections: [
      {
        title: 'Workflows',
        summary: enabledWf.length ? `Switched on: ${list(enabledWf.map((w) => String(w['name'])), 6)}.` : 'No workflow is switched on.',
        paragraphs: ['"What it does" follows the first path through the workflow; a workflow with decisions has more than one path.'],
        table: { columns: ['Workflow', 'On', 'Starts', 'What it does'], widths: [2.6, 0.8, 2.6, 4], rows: workflows.map((w) => [String(w['name']), w['enabled'] === true ? 'yes' : 'no', triggerInWords(w['trigger']), short(workflowInWords(w['definition']), 240)]) },
      },
    ],
  });

  chapters.push({
    title: 'Appendix: transforms and rules',
    lead: `The building blocks behind the mappings above, for the team that maintains them.`,
    sections: [
      {
        title: 'Transforms',
        summary: `${plural(transforms.length, 'transform')}; ${num(transforms.filter((x) => transformUse.has(String(x['name']))).length)} are used directly by an identity profile.`,
        paragraphs: ['A transform not listed as used here can still be used inside another transform or in an account create policy.'],
        table: { columns: ['Transform', 'Type', 'Used by identity profile'], widths: [3.6, 2, 4], rows: transforms.map((x) => [String(x['name']), str(x['type']) ?? '—', [...(transformUse.get(String(x['name'])) ?? [])].join(', ') || '—']) },
        technical: true,
      },
      {
        title: 'Connector rules',
        summary: `${plural(rules.length, 'connector rule')}.`,
        paragraphs: ['Connector rules run on the Virtual Appliance. Cloud rules run inside ISC and are not listed by this API; they appear above by name wherever a mapping or policy uses one.'],
        table: { columns: ['Rule', 'Type', 'What it is for'], widths: [3.4, 2.4, 4.2], rows: rules.map((r) => [String(r['name']), str(r['type']) ?? '—', short(str(r['description']) ?? '—', 200)]) },
        technical: true,
      },
    ],
  });

  const summary = [
    chapters[0]!.lead,
    `Joiners: ${ruleRoles.length ? `${plural(ruleRoles.length, 'role')} are given automatically by rule` : 'no role is given automatically'}, and ${createSources.length ? `accounts are created by rule on ${plural(createSources.length, 'source')}` : 'no account create rule was found'}.`,
    `Movers: ${depends.size ? `access by rule depends on ${plural(depends.size, 'identity attribute')} (${list([...depends.keys()].sort(), 5)})` : 'no role rule depends on an identity attribute'}. Requested access does not move by itself.`,
    `Leavers: ${plural(stateRows.filter((r) => /disable|delete/.test(r[3]!)).length, 'lifecycle state disables or deletes', 'lifecycle states disable or delete')} accounts.`,
    `Controls: ${plural(sod.length, 'separation-of-duties policy', 'separation-of-duties policies')}; ${approvals.get('no approval') ? `${plural(approvals.get('no approval')!, 'requestable item needs', 'requestable items need')} no approval` : 'every requestable item has an approval step'}.`,
    `Automation: ${num(enabledWf.length)} of ${plural(workflows.length, 'workflow')} switched on.`,
  ];
  notes.push('This document describes how the tenant is configured. It does not explain why the business chose it; add that where it matters.');
  const generated = (o.now ?? new Date()).toISOString();
  return {
    title: `Identity architecture of ${o.tenant}`,
    tenant: o.tenant,
    generated,
    summary,
    facts: [
      { label: 'Identities', value: totalIdentities ? num(totalIdentities) : '—' },
      { label: 'Sources', value: num(sources.length) },
      { label: 'Identity profiles', value: num(profiles.length) },
      { label: 'Roles', value: num(roles.length) },
      { label: 'Access profiles', value: num(aps.length) },
      { label: 'Workflows on', value: num(enabledWf.length) },
    ],
    chapters,
    notes,
  };
}

// ---------- The document as a list of blocks, the same for PDF and Word ----------

export type DocBlock =
  | { type: 'cover'; title: string; sub: string; facts: { label: string; value: string }[] }
  | { type: 'h1'; text: string }
  | { type: 'h2'; text: string }
  | { type: 'p'; text: string; muted?: boolean }
  | { type: 'bullets'; items: string[] }
  | { type: 'flow'; steps: FlowStep[] }
  | { type: 'table'; table: DocTable };

export type Audience = 'leadership' | 'full';

export function docBlocks(a: Architecture, audience: Audience): DocBlock[] {
  const out: DocBlock[] = [];
  out.push({ type: 'cover', title: a.title, sub: `${audience === 'leadership' ? 'Summary for leadership' : 'Full document with technical detail'} · ${a.generated.slice(0, 10)} · read from the tenant by IdentityScope`, facts: a.facts });
  out.push({ type: 'h1', text: 'Summary' });
  out.push({ type: 'bullets', items: a.summary });
  for (const ch of a.chapters) {
    const sections = ch.sections.filter((s) => audience === 'full' || !s.technical);
    if (!sections.length && !ch.flow) continue;
    out.push({ type: 'h1', text: ch.title });
    out.push({ type: 'p', text: ch.lead });
    if (ch.flow?.length) out.push({ type: 'flow', steps: ch.flow });
    for (const s of sections) {
      out.push({ type: 'h2', text: s.title });
      out.push({ type: 'p', text: s.summary });
      if (audience === 'full') for (const p of s.paragraphs) out.push({ type: 'p', text: p, muted: true });
      if (s.table?.rows.length && (audience === 'full' || s.table.rows.length <= 12)) {
        const rows = s.table.rows.slice(0, 3000);
        out.push({ type: 'table', table: { ...s.table, rows } });
        if (s.table.rows.length > rows.length) out.push({ type: 'p', text: `The first ${rows.length.toLocaleString('en-US')} of ${s.table.rows.length.toLocaleString('en-US')} rows are shown.`, muted: true });
      } else if (s.table?.rows.length && audience === 'leadership') {
        out.push({ type: 'p', text: `The full document lists all ${s.table.rows.length.toLocaleString('en-US')}.`, muted: true });
      }
    }
  }
  out.push({ type: 'h1', text: 'About this document' });
  out.push({ type: 'bullets', items: [`Read from ${a.tenant} on ${a.generated.slice(0, 10)}. Create it again after a change to bring it up to date.`, ...a.notes] });
  return out;
}
