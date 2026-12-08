import { errorItems } from './patterns.js';
import { pageList, pageSearch, type Transport } from './transport.js';
import type { DatasetName, SourceSpec } from './types.js';
import { provisioningRetries, workflowRetries } from './retries.js';
import { unusedAccess, type UnusedWhat } from './unused-access.js';
import { workflowsOverview } from './tenant.js';

export interface FieldInfo {
  path: string;
  label: string;
  type: 'string' | 'number' | 'boolean' | 'date' | 'list' | 'object';
  /** Field holds a list that can be expanded into one row per element. */
  expandable?: boolean;
  /** Alias suggested when expanding. */
  itemAlias?: string;
}

export interface DatasetInfo {
  name: DatasetName;
  label: string;
  description: string;
  /** Default alias used in field paths. */
  alias: string;
  kind: 'search' | 'list' | 'composite';
  /** OAuth scopes the credential needs. */
  scopes: string[];
  fields: FieldInfo[];
  /** Fields of the elements of each expandable list. */
  itemFields?: Record<string, FieldInfo[]>;
  /** Placeholder for the query or filter box in the builder. */
  hint?: string;
}

export interface FetchContext {
  transport: Transport;
  /** Stops after this many documents (used for previews). */
  max?: number;
  onProgress?: (dataset: DatasetName, count: number, total?: number) => void;
  /** Told when part of a list could not be read. */
  onWarning?: (message: string) => void;
  /** Search-based datasets: only these top-level fields of each document are asked for. */
  fields?: string[];
}

const f = (path: string, label: string, type: FieldInfo['type'] = 'string', extra: Partial<FieldInfo> = {}): FieldInfo => ({
  path,
  label,
  type,
  ...extra,
});

const ACCOUNT_ITEM: FieldInfo[] = [
  f('name', 'Account name'),
  f('accountId', 'Account ID'),
  f('source.name', 'Source'),
  f('source.id', 'Source ID'),
  f('disabled', 'Disabled', 'boolean'),
  f('locked', 'Locked', 'boolean'),
  f('privileged', 'Privileged', 'boolean'),
  f('manuallyCorrelated', 'Manually correlated', 'boolean'),
  f('passwordLastSet', 'Password last set', 'date'),
  f('created', 'Created', 'date'),
  f('entitlementAttributes', 'Entitlement attributes', 'object'),
  f('accountAttributes', 'Account attributes', 'object'),
];

const ACCESS_ITEM: FieldInfo[] = [
  f('type', 'Access type (ENTITLEMENT, ACCESS_PROFILE, ROLE)'),
  f('name', 'Name'),
  f('displayName', 'Display name'),
  f('description', 'Description'),
  f('source.name', 'Source'),
  f('owner.name', 'Owner'),
  f('privileged', 'Privileged', 'boolean'),
  f('standalone', 'Assigned directly (not through a role or access profile)', 'boolean'),
  f('attribute', 'Entitlement attribute'),
  f('value', 'Entitlement value'),
  f('revocable', 'Revocable', 'boolean'),
  f('disabled', 'Disabled', 'boolean'),
];

const MAPPING_ITEM: FieldInfo[] = [
  f('attribute', 'Identity attribute'),
  f('kind', 'Mapped from (kind)'),
  f('source', 'Source'),
  f('sourceAttribute', 'Source attribute'),
  f('transform', 'Transform'),
  f('transformType', 'Transform type'),
  f('definition', 'Mapping (raw)', 'object'),
];

export const DATASETS: Record<DatasetName, DatasetInfo> = {
  identityProfiles: {
    name: 'identityProfiles',
    label: 'Identity profiles',
    description: 'Identity profiles with their authoritative source and identity attribute mappings (Identity Profiles API).',
    alias: 'profile',
    kind: 'list',
    scopes: ['idn:identity-profile:read'],
    fields: [
      f('id', 'ID'),
      f('name', 'Identity profile'),
      f('description', 'Description'),
      f('priority', 'Priority', 'number'),
      f('authoritativeSource.name', 'Authoritative source'),
      f('owner.name', 'Owner'),
      f('identityCount', 'Identities', 'number'),
      f('identityRefreshRequired', 'Refresh required', 'boolean'),
      f('mappings', 'Attribute mappings', 'list', { expandable: true, itemAlias: 'mapping' }),
      f('created', 'Created', 'date'),
      f('modified', 'Modified', 'date'),
    ],
    itemFields: { mappings: MAPPING_ITEM },
  },
  identities: {
    name: 'identities',
    label: 'Identities',
    description: 'Identities and other identities, with their accounts and access (search index "identities").',
    alias: 'identity',
    kind: 'search',
    scopes: ['sp:search:read'],
    hint: 'Search query, e.g. attributes.cloudLifecycleState:inactive',
    fields: [
      f('id', 'ID'),
      f('name', 'Username'),
      f('displayName', 'Display name'),
      f('firstName', 'First name'),
      f('lastName', 'Last name'),
      f('email', 'Email'),
      f('employeeNumber', 'Employee number'),
      f('attributes.cloudLifecycleState', 'Lifecycle state'),
      f('attributes.department', 'Department'),
      f('attributes.location', 'Location'),
      f('inactive', 'Inactive', 'boolean'),
      f('disabled', 'Disabled', 'boolean'),
      f('locked', 'Locked', 'boolean'),
      f('status', 'Status'),
      f('processingState', 'Processing state'),
      f('manager.displayName', 'Manager'),
      f('manager.name', 'Manager username'),
      f('isManager', 'Is a manager', 'boolean'),
      f('identityProfile.name', 'Identity profile'),
      f('source.name', 'Authoritative source'),
      f('created', 'Created', 'date'),
      f('modified', 'Modified', 'date'),
      f('accountCount', 'Number of accounts', 'number'),
      f('appCount', 'Number of apps', 'number'),
      f('accessCount', 'Number of access items', 'number'),
      f('entitlementCount', 'Number of entitlements', 'number'),
      f('roleCount', 'Number of roles', 'number'),
      f('accounts', 'Accounts', 'list', { expandable: true, itemAlias: 'account' }),
      f('access', 'Access', 'list', { expandable: true, itemAlias: 'access' }),
      f('tags', 'Tags', 'list'),
    ],
    itemFields: { accounts: ACCOUNT_ITEM, access: ACCESS_ITEM },
  },
  accounts: {
    name: 'accounts',
    label: 'Accounts',
    description: 'Accounts on all sources, including uncorrelated ones (Accounts API).',
    alias: 'account',
    kind: 'list',
    scopes: ['idn:accounts:read'],
    hint: 'API filter, e.g. uncorrelated eq true',
    fields: [
      f('id', 'ID'),
      f('name', 'Account name'),
      f('nativeIdentity', 'Native identity'),
      f('sourceName', 'Source'),
      f('sourceId', 'Source ID'),
      f('identityId', 'Identity ID'),
      f('identity.name', 'Identity'),
      f('cloudLifecycleState', 'Identity lifecycle state'),
      f('identityState', 'Identity state'),
      f('uncorrelated', 'Uncorrelated', 'boolean'),
      f('manuallyCorrelated', 'Manually correlated', 'boolean'),
      f('disabled', 'Disabled', 'boolean'),
      f('locked', 'Locked', 'boolean'),
      f('authoritative', 'From an authoritative source', 'boolean'),
      f('systemAccount', 'System account', 'boolean'),
      f('isMachine', 'Machine account', 'boolean'),
      f('hasEntitlements', 'Has entitlements', 'boolean'),
      f('origin', 'Origin'),
      f('created', 'Created', 'date'),
      f('modified', 'Modified', 'date'),
      f('attributes', 'Account attributes', 'object'),
    ],
  },
  entitlements: {
    name: 'entitlements',
    label: 'Entitlements',
    description: 'Entitlements with owner, requestable and privileged flags (Entitlements API).',
    alias: 'entitlement',
    kind: 'list',
    scopes: ['idn:entitlement:read'],
    hint: 'API filter, e.g. source.id eq "2c91..."',
    fields: [
      f('id', 'ID'),
      f('name', 'Name'),
      f('attribute', 'Attribute'),
      f('value', 'Value'),
      f('description', 'Description'),
      f('source.name', 'Source'),
      f('source.id', 'Source ID'),
      f('owner.name', 'Owner'),
      f('owner.id', 'Owner ID'),
      f('requestable', 'Requestable', 'boolean'),
      f('privileged', 'Privileged', 'boolean'),
      f('cloudGoverned', 'Cloud governed', 'boolean'),
      f('sourceSchemaObjectType', 'Schema object type'),
      f('created', 'Created', 'date'),
      f('modified', 'Modified', 'date'),
    ],
  },
  sources: {
    name: 'sources',
    label: 'Sources',
    description: 'Connected sources and their owners and health (Sources API).',
    alias: 'source',
    kind: 'list',
    scopes: ['idn:sources:read'],
    hint: 'API filter, e.g. name sw "AD"',
    fields: [
      f('id', 'ID'),
      f('name', 'Name'),
      f('description', 'Description'),
      f('type', 'Type'),
      f('connectorName', 'Connector'),
      f('connectionType', 'Connection type'),
      f('authoritative', 'Authoritative', 'boolean'),
      f('healthy', 'Healthy', 'boolean'),
      f('status', 'Status'),
      f('owner.name', 'Owner'),
      f('managementWorkgroup.name', 'Management governance group'),
      f('cluster.name', 'Virtual appliance cluster'),
      f('created', 'Created', 'date'),
      f('modified', 'Modified', 'date'),
    ],
  },
  roles: {
    name: 'roles',
    label: 'Roles',
    description: 'Roles with their owners, access profiles and entitlements (search index "roles").',
    alias: 'role',
    kind: 'search',
    scopes: ['sp:search:read'],
    hint: 'Search query, e.g. enabled:true',
    fields: [
      f('id', 'ID'),
      f('name', 'Name'),
      f('description', 'Description'),
      f('enabled', 'Enabled', 'boolean'),
      f('requestable', 'Requestable', 'boolean'),
      f('owner.name', 'Owner'),
      f('accessProfileCount', 'Number of access profiles', 'number'),
      f('entitlementCount', 'Number of entitlements', 'number'),
      f('accessProfiles', 'Access profiles', 'list', { expandable: true, itemAlias: 'accessProfile' }),
      f('entitlements', 'Entitlements', 'list', { expandable: true, itemAlias: 'entitlement' }),
      f('dimensional', 'Dimensional', 'boolean'),
      f('tags', 'Tags', 'list'),
      f('created', 'Created', 'date'),
      f('modified', 'Modified', 'date'),
    ],
  },
  accessProfiles: {
    name: 'accessProfiles',
    label: 'Access profiles',
    description: 'Access profiles with their owners and entitlements (search index "accessprofiles").',
    alias: 'accessProfile',
    kind: 'search',
    scopes: ['sp:search:read'],
    hint: 'Search query, e.g. source.name:"Active Directory"',
    fields: [
      f('id', 'ID'),
      f('name', 'Name'),
      f('description', 'Description'),
      f('enabled', 'Enabled', 'boolean'),
      f('requestable', 'Requestable', 'boolean'),
      f('owner.name', 'Owner'),
      f('source.name', 'Source'),
      f('entitlementCount', 'Number of entitlements', 'number'),
      f('entitlements', 'Entitlements', 'list', { expandable: true, itemAlias: 'entitlement' }),
      f('created', 'Created', 'date'),
      f('modified', 'Modified', 'date'),
    ],
  },
  events: {
    name: 'events',
    label: 'Audit events',
    description: 'Audit events such as configuration changes, sign-ins and provisioning (search index "events").',
    alias: 'event',
    kind: 'search',
    scopes: ['sp:search:read'],
    hint: 'Search query, e.g. created:[${daysAgo:7} TO *] AND type:SOURCE_MANAGEMENT',
    fields: [
      f('id', 'ID'),
      f('name', 'Event'),
      f('technicalName', 'Technical name'),
      f('type', 'Type'),
      f('action', 'Action'),
      f('operation', 'Operation'),
      f('status', 'Status'),
      f('actor.name', 'Performed by'),
      f('target.name', 'Target'),
      f('created', 'Time', 'date'),
      f('ipAddress', 'IP address'),
      f('trackingNumber', 'Tracking number'),
      f('attributes', 'Details', 'object'),
    ],
  },
  accountActivities: {
    name: 'accountActivities',
    label: 'Account activities',
    description: 'Provisioning activity: access requests, certifications revocations, lifecycle changes (search index "accountactivities").',
    alias: 'activity',
    kind: 'search',
    scopes: ['sp:search:read'],
    hint: 'Search query, e.g. created:[${daysAgo:30} TO *] AND status:failed',
    fields: [
      f('id', 'ID'),
      f('action', 'Action'),
      f('stage', 'Stage'),
      f('status', 'Status'),
      f('requester.name', 'Requested by'),
      f('recipient.name', 'Requested for'),
      f('trackingNumber', 'Tracking number'),
      f('created', 'Created', 'date'),
      f('modified', 'Modified', 'date'),
      f('errors', 'Errors', 'list'),
      f('errorItems', 'Errors with their cause', 'list', { expandable: true, itemAlias: 'error' }),
      f('warnings', 'Warnings', 'list'),
      f('sources', 'Sources'),
      f('originalRequests', 'Original requests', 'list', { expandable: true, itemAlias: 'request' }),
      f('approvals', 'Approvals', 'list', { expandable: true, itemAlias: 'approval' }),
    ],
    itemFields: {
      errorItems: [f('message', 'Error'), f('pattern', 'Cause (names and IDs removed)')],
    },
  },
  campaigns: {
    name: 'campaigns',
    label: 'Certification campaigns',
    description: 'Certification campaigns and their progress (Campaigns API).',
    alias: 'campaign',
    kind: 'list',
    scopes: ['idn:campaign:read'],
    hint: 'API filter, e.g. status eq "COMPLETED"',
    fields: [
      f('id', 'ID'),
      f('name', 'Name'),
      f('description', 'Description'),
      f('type', 'Type'),
      f('status', 'Status'),
      f('correlatedStatus', 'Correlated status'),
      f('deadline', 'Deadline', 'date'),
      f('created', 'Created', 'date'),
      f('modified', 'Modified', 'date'),
      f('totalCertifications', 'Total certifications', 'number'),
      f('completedCertifications', 'Completed certifications', 'number'),
    ],
  },
  certificationItems: {
    name: 'certificationItems',
    label: 'Certification decisions',
    description:
      'Every review item with its decision, reviewer and comments, for the campaigns you choose. ' +
      'ISC returns only certifications the credential is allowed to review, so run it with a certification admin\'s token.',
    alias: 'item',
    kind: 'composite',
    scopes: ['idn:campaign:read'],
    hint: 'Campaign filter, e.g. status eq "COMPLETED"',
    fields: [
      f('decision', 'Decision (APPROVE, REVOKE)'),
      f('comments', 'Comments'),
      f('completed', 'Decided', 'boolean'),
      f('newAccess', 'New since last review', 'boolean'),
      f('identitySummary.name', 'Identity reviewed'),
      f('identitySummary.identityId', 'Identity ID'),
      f('accessSummary.access.type', 'Access type'),
      f('accessSummary.access.name', 'Access'),
      f('accessSummary.entitlement.sourceName', 'Entitlement source'),
      f('accessSummary.entitlement.privileged', 'Privileged entitlement', 'boolean'),
      f('accessSummary.entitlement.owner.name', 'Entitlement owner'),
      f('certification.name', 'Certification'),
      f('certification.reviewer.name', 'Reviewer'),
      f('certification.reviewer.email', 'Reviewer email'),
      f('certification.signed', 'Signed off', 'date'),
      f('certification.due', 'Due', 'date'),
      f('certification.completed', 'Certification completed', 'boolean'),
      f('campaign.name', 'Campaign'),
      f('campaign.status', 'Campaign status'),
      f('campaign.deadline', 'Campaign deadline', 'date'),
    ],
  },
  sourceAccountCounts: {
    name: 'sourceAccountCounts',
    label: 'Account counts by source',
    description:
      'For every source: how many accounts it has and how many are uncorrelated. Uses ISC\'s totals, ' +
      'so it takes seconds even with millions of accounts.',
    alias: 'source',
    kind: 'composite',
    scopes: ['idn:sources:read', 'idn:accounts:read'],
    hint: 'API filter on sources, e.g. name sw "AD"',
    fields: [
      f('id', 'Source ID'),
      f('name', 'Source'),
      f('connectorName', 'Connector'),
      f('authoritative', 'Authoritative', 'boolean'),
      f('status', 'Status'),
      f('owner.name', 'Owner'),
      f('accountCount', 'Accounts', 'number'),
      f('uncorrelatedCount', 'Uncorrelated accounts', 'number'),
      f('uncorrelatedPercent', 'Uncorrelated %', 'number'),
      f('correlatedCount', 'Correlated accounts', 'number'),
      f('activeCount', 'Active accounts (needs the option split)', 'number'),
      f('disabledCount', 'Disabled accounts (needs the option split)', 'number'),
      f('uncorrelatedActiveCount', 'Uncorrelated and active (needs the option split)', 'number'),
      f('uncorrelatedDisabledCount', 'Uncorrelated and disabled (needs the option split)', 'number'),
      f('countedBy', 'How active and disabled were counted'),
    ],
  },
  provisioningRetries: {
    name: 'provisioningRetries',
    label: 'Provisioning errors with retries',
    description:
      'Account changes that ended with an error, one row per item, and whether the same change for the same identity, ' +
      'source and item went through on a later try. Filter: created ge <date>, and show eq everything to include the ones that succeeded later.',
    alias: 'change',
    kind: 'composite',
    scopes: ['sp:search:read'],
    hint: 'created ge ${daysAgo:1}',
    fields: [
      f('first', 'First failed', 'date'),
      f('action', 'Action'),
      f('person', 'For'),
      f('source', 'Source'),
      f('item', 'Item'),
      f('error', 'Error'),
      f('result', 'Result (Still failing, Part succeeded, Succeeded later)'),
      f('tries', 'Tries', 'number'),
      f('note', 'Tries in words'),
    ],
  },
  workflowFailures: {
    name: 'workflowFailures',
    label: 'Failed workflow runs with retries',
    description:
      'Failed runs of enabled workflows, and whether a later run of the same workflow for the same identity (or the same input) completed. ' +
      'Filter: created ge <date>, and show eq everything to include the ones that succeeded later.',
    alias: 'run',
    kind: 'composite',
    scopes: ['sp:workflow:read', 'sp:workflow-execution:read'],
    hint: 'created ge ${daysAgo:1}',
    fields: [
      f('workflow', 'Workflow'),
      f('started', 'Started', 'date'),
      f('subject', 'For'),
      f('step', 'Failed step'),
      f('result', 'Result (Still failing, Succeeded later, No later run, Not checked)'),
      f('later', 'Later run'),
      f('id', 'Run ID'),
    ],
  },
  unusedAccess: {
    name: 'unusedAccess',
    label: 'Roles, access profiles and entitlements nobody holds',
    description:
      'Roles and access profiles that no identity holds, found with one search per item. Filter: what eq roles (or access profiles) to check one kind only, ' +
      'and source in (<source IDs>) to also check the entitlements of those sources.',
    alias: 'item',
    kind: 'composite',
    scopes: ['sp:search:read', 'idn:role-unchecked:read', 'idn:access-profile:read', 'idn:entitlement:read'],
    hint: 'what eq roles',
    fields: [
      f('kind', 'Kind (Role, Access profile, Entitlement)'),
      f('name', 'Name'),
      f('source', 'Source'),
      f('owner', 'Owner'),
      f('state', 'State'),
      f('assigned', 'How it is assigned'),
      f('contents', 'What is in it'),
      f('created', 'Created', 'date'),
    ],
  },
  accessRequests: {
    name: 'accessRequests',
    label: 'Access requests',
    description: 'Access requests and where they stand (Access Request Status API, needs an org admin token).',
    alias: 'request',
    kind: 'list',
    scopes: ['idn:access-request-status:read'],
    hint: 'API filter, e.g. created ge "${daysAgo:30}T00:00:00Z"',
    fields: [
      f('id', 'ID'),
      f('accessRequestId', 'Request ID'),
      f('name', 'Access requested'),
      f('type', 'Access type'),
      f('requestType', 'Request type (GRANT_ACCESS, REVOKE_ACCESS)'),
      f('state', 'State'),
      f('requester.name', 'Requested by'),
      f('requestedFor.name', 'Requested for'),
      f('requesterComment.comment', 'Requester comment'),
      f('created', 'Submitted', 'date'),
      f('modified', 'Last change', 'date'),
      f('approvalDetails.currentOwner.name', 'Waiting on'),
      f('approvalDetails.status', 'Approval status'),
      f('accessRequestPhases.name', 'Phases', 'list'),
      f('errorMessages', 'Errors', 'list'),
      f('removeDate', 'Remove date', 'date'),
      f('approvalDetails', 'Approval steps', 'list', { expandable: true, itemAlias: 'approval' }),
    ],
    itemFields: {
      approvalDetails: [
        f('currentOwner.name', 'Approver'),
        f('originalOwner.name', 'Original approver'),
        f('scheme', 'Approver kind'),
        f('status', 'Decision'),
        f('modified', 'Decided', 'date'),
        f('comment', 'Approver comment'),
      ],
    },
  },
};


/** One readable row per identity attribute mapping of an identity profile. */
export function profileMappings(profile: Record<string, unknown>): Record<string, unknown>[] {
  const config = profile['identityAttributeConfig'] as { attributeTransforms?: { identityAttributeName?: string; transformDefinition?: { type?: string; attributes?: Record<string, unknown> } }[] } | undefined;
  const sourceName = (profile['authoritativeSource'] as { name?: string } | undefined)?.name;
  return (config?.attributeTransforms ?? []).map((t) => {
    const def = t.transformDefinition ?? {};
    const a = def.attributes ?? {};
    const input = (a['input'] as { attributes?: Record<string, unknown>; type?: string } | undefined)?.attributes;
    const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
    let kind = 'Transform';
    if (def.type === 'accountAttribute') kind = 'Source attribute';
    else if (def.type === 'reference') kind = 'Saved transform';
    else if (def.type === 'rule') kind = 'Rule';
    else if (def.type === 'static') kind = 'Static value';
    return {
      attribute: t.identityAttributeName,
      kind,
      source: str(a['sourceName']) ?? str(input?.['sourceName']) ?? (def.type === 'accountAttribute' ? sourceName : undefined),
      sourceAttribute: str(a['attributeName']) ?? str(input?.['attributeName']),
      transform: def.type === 'reference' ? str(a['id']) : def.type === 'rule' ? str(a['name']) : def.type === 'accountAttribute' ? undefined : def.type,
      transformType: def.type,
      definition: def,
    };
  });
}

const SEARCH_INDEX: Partial<Record<DatasetName, string>> = {
  identities: 'identities',
  roles: 'roles',
  accessProfiles: 'accessprofiles',
  events: 'events',
  accountActivities: 'accountactivities',
};

const LIST_PATH: Partial<Record<DatasetName, string>> = {
  accounts: '/accounts/v1',
  entitlements: '/entitlements/v1',
  sources: '/sources/v1',
  campaigns: '/campaigns/v1',
  accessRequests: '/access-request-status/v1',
  identityProfiles: '/identity-profiles/v1',
};

/** List endpoints that document count=true / X-Total-Count. */
const COUNTED = new Set<DatasetName>(['accounts', 'accessRequests']);

const asText = (v: string | string[] | undefined): string | undefined =>
  v === undefined ? undefined : Array.isArray(v) ? v.map((x) => `(${x})`).join(' and ') : v;

/** Streams the documents of one dataset. */
export async function* fetchDataset(spec: SourceSpec, ctx: FetchContext): AsyncGenerator<Record<string, unknown>> {
  const name = spec.dataset;
  let count = 0;
  let total: number | undefined;
  let printed: number | undefined;
  const report = () => {
    printed = count;
    ctx.onProgress?.(name, count, total);
  };
  // Progress every 10,000 records and once at the end, never the same line twice.
  const tick = () => {
    if (count % 10_000 === 0) report();
  };
  const done = () => {
    if (printed !== count) report();
  };
  const index = SEARCH_INDEX[name];
  if (index) {
    const q = Array.isArray(spec.query) ? spec.query.map((x) => `(${x})`).join(' AND ') : spec.query;
    // "errorItems" is worked out here from "errors".
    const fields = ctx.fields?.length ? [...new Set(['id', ...ctx.fields.flatMap((x) => (x === 'errorItems' ? ['errors'] : [x]))])] : undefined;
    for await (const doc of pageSearch(ctx.transport, [index], q ?? '*', { max: ctx.max, fields })) {
      count++;
      tick();
      yield name === 'accountActivities' ? { ...doc, errorItems: errorItems(doc['errors']) } : doc;
    }
    done();
    return;
  }
  const path = LIST_PATH[name];
  if (path) {
    const query: Record<string, string | undefined> = { filters: asText(spec.filter) || undefined };
    if (name === 'campaigns') query['detail'] = 'FULL';
    const options = {
      max: ctx.max,
      withCount: COUNTED.has(name),
      onWarning: ctx.onWarning,
      onTotal: (t: number) => {
        total = t;
        report();
      },
    };
    for await (const doc of pageList(ctx.transport, path, query, options)) {
      count++;
      tick();
      yield name === 'identityProfiles' ? { ...doc, mappings: profileMappings(doc) } : doc;
    }
    done();
    return;
  }
  if (name === 'unusedAccess') {
    const q = asText(spec.filter) ?? '';
    const what = (/what\)?\s*eq\s*\(?"?(roles and access profiles|roles|access profiles)/i.exec(q)?.[1]?.toLowerCase() ?? 'roles and access profiles') as UnusedWhat;
    const inSources = /(?<![a-z])source\s+in\s*\(([^)]*)\)/i.exec(q)?.[1] ?? '';
    const profileSources = [...(/profilesource\s+in\s*\(([^)]*)\)/i.exec(q)?.[1] ?? '').matchAll(/[A-Za-z0-9-]{2,64}/g)].map((m) => m[0]);
    const ids = [...inSources.matchAll(/[A-Za-z0-9-]{2,64}/g)].map((m) => m[0]);
    const r = await unusedAccess(ctx.transport, { what, entitlementSourceIds: ids, accessProfileSourceIds: profileSources, onWarning: ctx.onWarning });
    for (const row of r.rows) {
      count++;
      tick();
      yield { ...row };
    }
    const some = (n: number, one: string, many: string) => (n ? `${n.toLocaleString('en-US')} ${n === 1 ? one : many}` : '');
    const parts = [some(r.checked.roles, 'role', 'roles'), some(r.checked.accessProfiles, 'access profile', 'access profiles'), some(r.checked.entitlements, 'entitlement', 'entitlements')].filter(Boolean);
    if (parts.length) ctx.onWarning?.(`Checked ${parts.join(', ')}, one search each. An item is listed when no identity holds it now.`);
    done();
    return;
  }
  if (name === 'provisioningRetries' || name === 'workflowFailures') {
    // The query carries the start date and whether to include what succeeded later.
    const q = asText(spec.filter) ?? '';
    const since = new Date(/created\)?\s*ge\s*\(?"?(\d{4}-\d{2}-\d{2})/.exec(q)?.[1] ?? Date.now() - 86_400_000);
    const everything = /show\s+eq\s+"?everything/i.test(q);
    const now = new Date();
    if (name === 'provisioningRetries') {
      const r = await provisioningRetries(ctx.transport, { now, since });
      for (const row of r.rows) {
        if (!everything && row.result === 'Succeeded later') continue;
        count++;
        tick();
        yield { ...row };
      }
      if (!everything && r.totals.later) ctx.onWarning?.(`${r.totals.later} more failed and succeeded on a later try; they are left out. Choose "everything" to list them.`);
    } else {
      const days = Math.max(1, Math.ceil((now.getTime() - since.getTime()) / 86_400_000));
      const w = await workflowsOverview(ctx.transport, now, days);
      const r = await workflowRetries(ctx.transport, w.failed, w.runs);
      for (const row of r.rows) {
        if (!everything && row.result === 'Succeeded later') continue;
        count++;
        tick();
        yield { ...row };
      }
      if (!everything && r.totals.later) ctx.onWarning?.(`${r.totals.later} more failed and succeeded on a later run; they are left out. Choose "everything" to list them.`);
      for (const n of [...w.notes, ...r.notes.filter((x) => /not checked/.test(x))]) ctx.onWarning?.(n);
    }
    done();
    return;
  }
  if (name === 'sourceAccountCounts') {
    for await (const doc of fetchSourceAccountCounts(spec, ctx)) {
      count++;
      tick();
      yield doc;
    }
    done();
    return;
  }
  if (name === 'certificationItems') {
    for await (const doc of fetchCertificationItems(spec, ctx)) {
      count++;
      tick();
      yield doc;
    }
    done();
    return;
  }
  throw new Error(`Unknown dataset ${name}`);
}

/** Asks ISC for a total only (limit 1, count=true): one fast call per number. */
async function countAccounts(t: Transport, filters: string): Promise<number | null> {
  const res = await t.request({ method: 'GET', path: '/accounts/v1', query: { limit: 1, offset: 0, count: true, filters } });
  const n = Number(res.headers['x-total-count']);
  return Number.isFinite(n) ? n : null;
}

/**
 * Active and disabled accounts of one source, in all and among the uncorrelated ones.
 *
 * ISC's documentation does not say that the account list can be counted by "disabled", so the
 * counts are only trusted when disabled and not disabled add up to the total. Otherwise the
 * accounts of the source are read and counted here, unless there are more than readLimit.
 */
async function splitByDisabled(t: Transport, id: string, all: number | null, readLimit: number): Promise<{ disabled: number | null; uncorrelatedDisabled: number | null; by: string }> {
  const quoted = JSON.stringify(id);
  try {
    const [off, on, uncorrelatedOff] = await Promise.all([
      countAccounts(t, `sourceId eq ${quoted} and disabled eq true`),
      countAccounts(t, `sourceId eq ${quoted} and disabled eq false`),
      countAccounts(t, `sourceId eq ${quoted} and uncorrelated eq true and disabled eq true`),
    ]);
    if (all !== null && off !== null && on !== null && uncorrelatedOff !== null && off + on === all && uncorrelatedOff <= off) return { disabled: off, uncorrelatedDisabled: uncorrelatedOff, by: 'ISC totals' };
  } catch (e) {
    const st = (e as { status?: number }).status;
    if (st !== 400 && st !== 404 && st !== 501) throw e;
  }
  if (all !== null && all > readLimit) return { disabled: null, uncorrelatedDisabled: null, by: `not counted (more than ${readLimit.toLocaleString('en-US')} accounts to read)` };
  let disabled = 0;
  let uncorrelatedDisabled = 0;
  for await (const a of pageList(t, '/accounts/v1', { filters: `sourceId eq ${quoted}` }, { max: readLimit + 1 })) {
    if (a['disabled'] !== true) continue;
    disabled++;
    if (a['uncorrelated'] === true) uncorrelatedDisabled++;
  }
  return { disabled, uncorrelatedDisabled, by: 'reading the accounts' };
}

/**
 * Every source with its account and uncorrelated-account totals, four sources at a time.
 * With the option split, also active and disabled accounts.
 */
async function* fetchSourceAccountCounts(spec: SourceSpec, ctx: FetchContext): AsyncGenerator<Record<string, unknown>> {
  const sources: Record<string, unknown>[] = [];
  for await (const s of pageList(ctx.transport, '/sources/v1', { filters: asText(spec.filter) || undefined }, { max: ctx.max })) sources.push(s);
  const split = spec.options?.['split'] === true;
  const readLimit = Number(spec.options?.['readLimit']) > 0 ? Number(spec.options?.['readLimit']) : 500_000;
  const batch = 4;
  let slow = 0;
  for (let i = 0; i < sources.length; i += batch) {
    const rows = await Promise.all(
      sources.slice(i, i + batch).map(async (s) => {
        const id = JSON.stringify(String(s['id']));
        const [all, uncorrelated] = await Promise.all([
          countAccounts(ctx.transport, `sourceId eq ${id}`),
          countAccounts(ctx.transport, `uncorrelated eq true and sourceId eq ${id}`),
        ]);
        const percent = all && uncorrelated !== null ? Math.round((uncorrelated / all) * 1000) / 10 : all === 0 ? 0 : null;
        const row: Record<string, unknown> = { ...s, accountCount: all, uncorrelatedCount: uncorrelated, uncorrelatedPercent: percent, correlatedCount: all !== null && uncorrelated !== null ? all - uncorrelated : null };
        if (!split) return row;
        const d = all === 0 ? { disabled: 0, uncorrelatedDisabled: 0, by: 'ISC totals' } : await splitByDisabled(ctx.transport, String(s['id']), all, readLimit);
        if (d.by !== 'ISC totals') slow++;
        return {
          ...row,
          disabledCount: d.disabled,
          activeCount: all !== null && d.disabled !== null ? all - d.disabled : null,
          uncorrelatedDisabledCount: d.uncorrelatedDisabled,
          uncorrelatedActiveCount: uncorrelated !== null && d.uncorrelatedDisabled !== null ? uncorrelated - d.uncorrelatedDisabled : null,
          countedBy: d.by,
        };
      }),
    );
    for (const r of rows) yield r;
  }
  if (slow) ctx.onWarning?.(`ISC did not give totals of disabled accounts for ${slow} source${slow === 1 ? '' : 's'}, so their accounts were read and counted here. The column "Counted by" shows which.`);
}

/** Campaigns -> certifications -> review items, flattened with their campaign and certification. */
async function* fetchCertificationItems(spec: SourceSpec, ctx: FetchContext): AsyncGenerator<Record<string, unknown>> {
  const t = ctx.transport;
  const max = ctx.max ?? Infinity;
  let seen = 0;
  const campaignFilter = asText(spec.filter) ?? (spec.options?.['campaignFilter'] as string | undefined);
  for await (const campaign of pageList(t, '/campaigns/v1', { filters: campaignFilter || undefined })) {
    const campaignRef = pick(campaign, ['id', 'name', 'status', 'deadline', 'type']);
    for await (const cert of pageList(t, '/certifications/v1', { filters: `campaign.id eq ${JSON.stringify(String(campaign['id']))}` })) {
      const certRef = pick(cert, ['id', 'name', 'reviewer', 'completed', 'signed', 'due', 'phase', 'decisionsMade', 'decisionsTotal']);
      const itemsPath = `/certifications/v1/${encodeURIComponent(String(cert['id']))}/access-review-items`;
      for await (const item of pageList(t, itemsPath)) {
        yield { ...item, certification: certRef, campaign: campaignRef };
        if (++seen >= max) return;
      }
    }
  }
}

function pick(o: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (o[k] !== undefined) out[k] = o[k];
  return out;
}

/** Lists the fields available under each alias of a report, for the builder's field picker. */
export function fieldsForAliases(
  from: SourceSpec,
  expand?: { path: string; as: string },
  joins: { dataset: DatasetName; as: string }[] = [],
): { alias: string; dataset: DatasetName; fields: FieldInfo[] }[] {
  const base = DATASETS[from.dataset];
  const rootAlias = from.as ?? base.alias;
  const out = [{ alias: rootAlias, dataset: from.dataset, fields: base.fields }];
  if (expand) {
    const listKey = expand.path.split('.').slice(1).join('.');
    const items = base.itemFields?.[listKey];
    if (items) out.push({ alias: expand.as, dataset: from.dataset, fields: items });
  }
  for (const j of joins) out.push({ alias: j.as, dataset: j.dataset, fields: DATASETS[j.dataset].fields });
  return out;
}
