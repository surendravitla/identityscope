/**
 * A small made-up ISC tenant: the tests run against it, and the demo mode of the program shows it
 * so the tool can be tried without connecting a real tenant. It implements only the read-only
 * endpoints identityscope uses, with the same paging rules as ISC: list APIs
 * page with limit (max 250) and offset; search pages with limit (max 10,000),
 * sort and searchAfter.
 */
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

// The tests use a fixed day. The demo sets IDENTITYSCOPE_DEMO_NOW before this file is loaded, so
// every date in the made-up data is relative to today.
export const NOW = new Date(process.env['IDENTITYSCOPE_DEMO_NOW'] || '2026-11-20T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
const daysAhead = (n: number) => new Date(NOW.getTime() + n * 86_400_000).toISOString();

export const SOURCES = [
  { id: 'src-wd', name: 'Workday', type: 'Workday', connectorName: 'Workday', authoritative: true, healthy: true, status: 'SOURCE_STATE_HEALTHY', owner: { type: 'IDENTITY', id: 'id-bob', name: 'Bob Stone' }, modified: daysAgo(40) },
  { id: 'src-ad', name: 'Active Directory', type: 'Active Directory - Direct', connectorName: 'Active Directory', authoritative: false, beforeProvisioningRule: { type: 'RULE', id: 'rule-bp', name: 'AD Before Provisioning' }, connectorAttributes: { nativeRules: ['AD After Create'] }, healthy: true, status: 'SOURCE_STATE_HEALTHY', owner: { type: 'IDENTITY', id: 'id-frank', name: 'Frank Ito' }, modified: daysAgo(10) },
  { id: 'src-csv', name: 'HR Extract', type: 'DelimitedFile', connectorName: 'Delimited File', authoritative: false, healthy: false, status: 'SOURCE_STATE_UNCHECKED_SOURCE', owner: { type: 'IDENTITY', id: 'id-bob', name: 'Bob Stone' }, modified: daysAgo(90) },
  { id: 'src-sf', name: 'Salesforce', type: 'Salesforce', connectorName: 'Salesforce', connectorAttributes: { instanceUrl: 'https://acme.my.salesforce.com', clientId: 'sf-client-1', clientSecret: 'SHOULD-NEVER-LEAK', user: 'svc_isc@acme.com' }, authoritative: false, healthy: false, status: 'SOURCE_STATE_ERROR_ACCOUNT_FILE_IMPORT', owner: null, modified: daysAgo(2) },
];

const src = (id: string) => {
  const s = SOURCES.find((x) => x.id === id)!;
  return { id: s.id, name: s.name };
};

const account = (id: string, sourceId: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  accountId: name,
  source: src(sourceId),
  disabled: false,
  locked: false,
  privileged: false,
  manuallyCorrelated: false,
  created: daysAgo(300),
  ...extra,
});

const ent = (id: string, sourceId: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  displayName: name,
  type: 'ENTITLEMENT',
  source: src(sourceId),
  attribute: 'memberOf',
  value: `CN=${name}`,
  privileged: false,
  standalone: false,
  ...extra,
});

export const NAMED_IDENTITIES = [
  {
    id: 'id-alice',
    name: 'alice',
    displayName: 'Alice Ng',
    email: 'alice@example.com',
    inactive: false,
    attributes: { cloudLifecycleState: 'active', department: 'Finance', endDate: daysAgo(5).slice(0, 10) },
    manager: { id: 'id-bob', name: 'bob', displayName: 'Bob Stone' },
    identityProfile: { id: 'ip1', name: 'Employees' },
    source: src('src-wd'),
    created: daysAgo(12),
    modified: daysAgo(5),
    accessCount: 2,
    accountCount: 3,
    accounts: [
      account('a-alice-wd', 'src-wd', 'W100'),
      account('a-alice-ad', 'src-ad', 'alice', { privileged: true, passwordLastSet: daysAgo(200) }),
      account('a-alice-sf', 'src-sf', 'alice@sf', { disabled: true }),
    ],
    access: [
      ent('e-da', 'src-ad', 'Domain Admins', { privileged: true, standalone: true }),
      { id: 'r-fin', name: 'Finance', displayName: 'Finance', type: 'ROLE', privileged: false },
      { id: 'ap-fin', name: 'Finance Apps', displayName: 'Finance Apps', type: 'ACCESS_PROFILE', source: src('src-sf'), privileged: false },
    ],
  },
  {
    id: 'id-carl',
    name: 'carl',
    displayName: 'Carl Diaz',
    email: 'carl@example.com',
    inactive: true,
    attributes: { cloudLifecycleState: 'terminated', department: 'Sales' },
    manager: { id: 'id-bob', name: 'bob', displayName: 'Bob Stone' },
    identityProfile: { id: 'ip1', name: 'Employees' },
    source: src('src-wd'),
    created: daysAgo(700),
    modified: daysAgo(3),
    accessCount: 2,
    accounts: [
      account('a-carl-wd', 'src-wd', 'W200'),
      account('a-carl-ad', 'src-ad', 'carl'),
      account('a-carl-sf', 'src-sf', 'carl@sf', { disabled: true }),
    ],
    access: [ent('e-vpn', 'src-ad', 'VPN Users'), ent('e-sfa', 'src-sf', 'SF Admin', { privileged: true, standalone: true }), { id: 'ap-vpn', name: 'VPN', displayName: 'VPN', type: 'ACCESS_PROFILE', source: src('src-ad'), privileged: false }, { id: 'idn-org', name: 'ORG_ADMIN', displayName: 'ORG_ADMIN', value: 'ORG_ADMIN', type: 'ENTITLEMENT', source: { id: 'src-idn', name: 'IdentityNow' }, privileged: false }],
  },
  {
    id: 'id-dana',
    name: 'dana',
    displayName: 'Dana Fox',
    email: 'dana@example.com',
    inactive: false,
    attributes: { cloudLifecycleState: 'inactive', department: 'IT' },
    manager: { id: 'id-bob', name: 'bob', displayName: 'Bob Stone' },
    identityProfile: { id: 'ip1', name: 'Employees' },
    source: src('src-wd'),
    modified: daysAgo(1),
    processingState: 'ERROR',
    processingDetails: { message: 'Attribute promotion failed for manager', date: daysAgo(1) },
    accounts: [account('a-dana-ad', 'src-ad', 'dana')],
    access: [ent('e-vpn', 'src-ad', 'VPN Users')],
  },
  {
    id: 'id-eve',
    name: 'eve',
    displayName: 'Eve Ward',
    email: '=HYPERLINK("http://evil.example","click")',
    inactive: false,
    attributes: { cloudLifecycleState: 'active', department: 'Sales', endDate: daysAhead(10).slice(0, 10) },
    manager: null,
    identityProfile: { id: 'ip2', name: 'Contractors' },
    source: src('src-wd'),
    modified: daysAgo(8),
    accounts: [account('a-eve-sf', 'src-sf', 'eve@sf')],
    access: [ent('e-sfu', 'src-sf', 'SF User <script>alert(1)</script>')],
  },
];

export const FILLER_COUNT = 2600;
export const IDENTITIES = [
  ...NAMED_IDENTITIES,
  ...Array.from({ length: FILLER_COUNT }, (_, i) => {
    const n = String(i + 1).padStart(4, '0');
    return {
      id: `id-u${n}`,
      name: `user${n}`,
      displayName: `User ${n}`,
      email: i === 1 ? 'user0001@example.com' : `user${n}@example.com`,
      inactive: false,
      // Joiner checks: User 0007 started 5 days ago but is still pre-hire; User 0008 joined 8 days ago, cleanly.
      attributes: { cloudLifecycleState: i === 6 ? 'prehire' : 'active', department: 'Operations' },
      manager: { id: 'id-bob', name: 'bob', displayName: 'Bob Stone' },
      identityProfile: { id: 'ip1', name: 'Employees' },
      source: src('src-wd'),
      created: i === 6 ? daysAgo(10) : i === 7 ? daysAgo(8) : daysAgo(400),
      modified: daysAgo(20),
      accessCount: i === 2 ? 25 : 1,
      // Sample lifecycle gaps: User 0004 has no AD account (missed joiner), User 0005's HR account is
      // disabled while the identity is active, User 0003 has unusual access and a service account.
      accounts:
        i === 3
          ? []
          : i === 6
          ? [account(`a-u${n}-wd`, 'src-wd', `W${n}`)]
          : [
              account(`a-u${n}-ad`, 'src-ad', `user${n}`, { passwordLastSet: daysAgo(30) }),
              ...(i === 4 ? [account(`a-u${n}-wd`, 'src-wd', `W${n}`, { disabled: true })] : []),
              ...(i === 2 ? [account(`a-u${n}-svc`, 'src-ad', `svc_user${n}`, { privileged: true })] : []),
            ],
      access: [ent('e-vpn', 'src-ad', 'VPN Users'), ...(i === 2 ? [ent('e-pay', 'src-wd', 'Payroll Admin')] : [])],
    };
  }),
];

export const UNCORRELATED = [
  { id: 'ua1', name: 'svc-backup', nativeIdentity: 'CN=svc_backup', sourceId: 'src-ad', sourceName: 'Active Directory', uncorrelated: true, disabled: false, hasEntitlements: true, isMachine: true, created: daysAgo(400) },
  { id: 'ua2', name: 'svc-reports', nativeIdentity: 'CN=svc_sql', sourceId: 'src-ad', sourceName: 'Active Directory', uncorrelated: true, disabled: false, hasEntitlements: true, isMachine: true, created: daysAgo(380) },
  { id: 'ua3', name: 'test01', nativeIdentity: 'CN=test01', sourceId: 'src-ad', sourceName: 'Active Directory', uncorrelated: true, disabled: true, hasEntitlements: false, isMachine: false, created: daysAgo(90) },
  { id: 'ua4', name: 'old.admin@sf', nativeIdentity: '005xx', sourceId: 'src-sf', sourceName: 'Salesforce', uncorrelated: true, disabled: false, hasEntitlements: true, isMachine: false, created: daysAgo(30), origin: 'AGGREGATED' },
];
export const CORRELATED_ACCOUNTS = Array.from({ length: 300 }, (_, i) => ({
  id: `ca${i}`,
  name: `user${i}`,
  sourceId: 'src-ad',
  sourceName: 'Active Directory',
  uncorrelated: false,
  disabled: false,
  ...(i === 0 ? { name: 'alice', identityId: 'id-alice', identity: { id: 'id-alice', name: 'Alice Ng' }, cloudLifecycleState: 'active', identityState: 'ACTIVE', attributes: { title: 'Controller', lastLogonTimestamp: String((Date.parse(daysAgo(2)) + 11_644_473_600_000) * 10_000) } } : {}),
  // Last logon reports: a leaver whose account signed in 3 days ago, and one that last did 45 days ago.
  ...(i === 6 ? { name: 'carl', identityId: 'id-carl', identity: { id: 'id-carl', name: 'Carl Diaz' }, cloudLifecycleState: 'terminated', identityState: 'INACTIVE_LONG_TERM', attributes: { lastLogonTimestamp: String((Date.parse(daysAgo(3)) + 11_644_473_600_000) * 10_000) } } : {}),
  ...(i === 7 ? { name: 'dana', identityId: 'id-dana', identity: { id: 'id-dana', name: 'Dana Fox' }, cloudLifecycleState: 'inactive', identityState: 'INACTIVE_SHORT_TERM', attributes: { lastLogonTimestamp: String((Date.parse(daysAgo(45)) + 11_644_473_600_000) * 10_000) } } : {}),
  // Sign-in dates for license reclaim: AD FILETIME 200 days ago, ISO 10 days ago, never.
  ...(i === 1 ? { created: daysAgo(400), identity: { id: 'id-u0001', name: 'User 0001' }, attributes: { lastLogonTimestamp: String((Date.parse(daysAgo(200)) + 11_644_473_600_000) * 10_000) } } : {}),
  ...(i === 2 ? { created: daysAgo(400), attributes: { lastLogonTimestamp: daysAgo(10) } } : {}),
  ...(i === 3 ? { created: daysAgo(400), attributes: { lastLogonTimestamp: '0' } } : {}),
  // Account expiry (AD accountExpires FILETIME): one in 5 days, one expired 3 days ago but still enabled.
  ...(i === 4 ? { identity: { id: 'id-u0004', name: 'User 0004' }, attributes: { accountExpires: String((Date.parse(daysAhead(5)) + 11_644_473_600_000) * 10_000) } } : {}),
  ...(i === 5 ? { attributes: { accountExpires: String((Date.parse(daysAgo(3)) + 11_644_473_600_000) * 10_000) } } : {}),
}));

export const ENTITLEMENTS = [
  ...Array.from({ length: 600 }, (_, i) => ({
    id: `ent-${i}`,
    name: `Group ${i}`,
    value: `CN=Group ${i}`,
    attribute: 'memberOf',
    source: src('src-ad'),
    owner: { type: 'IDENTITY', id: 'id-frank', name: 'Frank Ito' },
    requestable: true,
    privileged: false,
    created: daysAgo(200),
  })),
  { id: 'ent-x1', name: 'Domain Admins', value: 'CN=Domain Admins', attribute: 'memberOf', source: src('src-ad'), owner: null, requestable: false, privileged: true, created: daysAgo(900) },
  { id: 'ent-x2', name: 'SF Admin', value: 'System Administrator', attribute: 'profile', source: src('src-sf'), owner: null, requestable: true, privileged: true, created: daysAgo(100) },
  { id: 'ent-x3', name: 'SF User', value: 'Standard User', attribute: 'profile', source: src('src-sf'), requestable: true, privileged: false, created: daysAgo(100) },
  { id: 'e-vpn', name: 'VPN Users', value: 'CN=VPN Users', attribute: 'memberOf', source: src('src-ad'), owner: { id: 'id-alice', name: 'Alice Ng' }, requestable: true, privileged: false, created: daysAgo(400) },
];

export const CAMPAIGNS = [
  { id: 'c1', name: 'Q3 Manager Review', type: 'MANAGER', status: 'COMPLETED', deadline: daysAgo(30), created: daysAgo(60), totalCertifications: 2, completedCertifications: 2 },
  { id: 'c2', name: 'Q4 SOX Review', type: 'SEARCH', status: 'ACTIVE', deadline: daysAgo(-10), created: daysAgo(5), totalCertifications: 4, completedCertifications: 1 },
];

export const CERTIFICATIONS = [
  { id: 'cert1', name: 'Bob Stone - Q3', campaign: { id: 'c1', name: 'Q3 Manager Review' }, reviewer: { id: 'id-bob', name: 'Bob Stone', email: 'bob@example.com' }, completed: true, signed: daysAgo(31), due: daysAgo(30) },
  { id: 'cert2', name: 'Frank Ito - Q3', campaign: { id: 'c1', name: 'Q3 Manager Review' }, reviewer: { id: 'id-frank', name: 'Frank Ito', email: 'frank@example.com' }, completed: true, signed: daysAgo(32), due: daysAgo(30) },
  { id: 'cert3', name: 'Bob Stone - Q4', campaign: { id: 'c2', name: 'Q4 SOX Review' }, reviewer: { type: 'IDENTITY', id: 'id-bob', name: 'Bob Stone', email: 'bob@example.com' }, completed: false, due: daysAgo(-10), decisionsMade: 3, decisionsTotal: 12 },
];

const item = (id: string, who: string, type: string, name: string, decision: string | null, comments: string | null, source = 'Active Directory') => ({
  id,
  completed: decision !== null,
  newAccess: false,
  decision,
  comments,
  identitySummary: { id: `is-${id}`, name: who, identityId: `id-${who.toLowerCase()}`, completed: true },
  accessSummary: { access: { type, id: `acc-${id}`, name }, entitlement: type === 'ENTITLEMENT' ? { name, sourceName: source, privileged: false } : null },
});

export const REVIEW_ITEMS: Record<string, unknown[]> = {
  cert1: [item('i1', 'Alice Ng', 'ENTITLEMENT', 'Domain Admins', 'APPROVE', 'Needed for on-call'), item('i2', 'Carl Diaz', 'ENTITLEMENT', 'VPN Users', 'REVOKE', 'Left the company')],
  cert2: [item('i3', 'Eve Ward', 'ENTITLEMENT', 'SF User', 'APPROVE', null, 'Salesforce'), item('i4', 'Dana Fox', 'ROLE', 'Finance', null, null)],
  cert3: [item('i5', 'Alice Ng', 'ROLE', 'Finance', 'APPROVE', null), item('i6', 'Dana Fox', 'ENTITLEMENT', 'VPN Users', null, null)],
};

export const ACCESS_REQUESTS = [
  { id: 'ar1', accessRequestId: 'req-1', name: 'SF Admin', type: 'ENTITLEMENT', requestType: 'GRANT_ACCESS', state: 'EXECUTING', requester: { type: 'IDENTITY', id: 'id-alice', name: 'Alice Ng' }, requestedFor: { type: 'IDENTITY', id: 'id-eve', name: 'Eve Ward' }, created: daysAgo(10), modified: daysAgo(9), approvalDetails: [{ status: 'PENDING', currentOwner: { name: 'Bob Stone' } }], errorMessages: [] },
  { id: 'ar2', accessRequestId: 'req-2', name: 'VPN Users', type: 'ENTITLEMENT', requestType: 'GRANT_ACCESS', state: 'REQUEST_COMPLETED', removeDate: daysAhead(5), requester: { name: 'Dana Fox' }, requestedFor: { type: 'IDENTITY', id: 'id-dana', name: 'Dana Fox' }, created: daysAgo(20), modified: daysAgo(19), approvalDetails: [{ status: 'APPROVED', currentOwner: { name: 'Bob Stone' }, modified: daysAgo(19.75) }] },
  { id: 'ar3', accessRequestId: 'req-3', name: 'Finance', type: 'ROLE', requestType: 'GRANT_ACCESS', state: 'PROVISIONING_VERIFICATION_PENDING', requester: { name: 'Alice Ng' }, requestedFor: { name: 'Alice Ng' }, created: daysAgo(1), modified: daysAgo(1) },
  { id: 'ar4', accessRequestId: 'req-4', name: 'Domain Admins', type: 'ENTITLEMENT', requestType: 'GRANT_ACCESS', state: 'PROVISIONING_VERIFICATION_PENDING', requester: { name: 'Alice Ng' }, requestedFor: { name: 'Carl Diaz' }, created: daysAgo(6), modified: daysAgo(6), errorMessages: [{ locale: 'en-US', text: 'Timed out waiting for AD' }] },
  { id: 'ar5', accessRequestId: 'req-5', name: 'SF Admin', type: 'ENTITLEMENT', requestType: 'GRANT_ACCESS', state: 'REJECTED', requester: { name: 'Dana Fox' }, requestedFor: { name: 'Dana Fox' }, created: daysAgo(30), modified: daysAgo(28), approvalDetails: [{ status: 'REJECTED', currentOwner: { name: 'Frank Ito' }, modified: daysAgo(28) }] },
  { id: 'ar6', accessRequestId: 'req-6', name: 'VPN Users', type: 'ENTITLEMENT', requestType: 'GRANT_ACCESS', state: 'REQUEST_COMPLETED', removeDate: daysAhead(40), requester: { name: 'Eve Ward' }, requestedFor: { type: 'IDENTITY', id: 'id-eve', name: 'Eve Ward' }, created: daysAgo(40), modified: daysAgo(39.5), approvalDetails: [{ status: 'APPROVED', currentOwner: { name: 'Bob Stone' }, modified: daysAgo(39.875) }] },
  { id: 'ar7', accessRequestId: 'req-7', name: 'Old Request', type: 'ROLE', requestType: 'GRANT_ACCESS', state: 'REQUEST_COMPLETED', removeDate: daysAgo(3), requester: { name: 'Eve Ward' }, requestedFor: { name: 'Eve Ward' }, created: daysAgo(200), modified: daysAgo(199) },
];

export const ROLE_DEFINITIONS: Record<string, Record<string, unknown>> = {
  'r-fin': {
    id: 'r-fin',
    name: 'Finance',
    owner: { type: 'IDENTITY', id: 'id-bob', name: 'Bob Stone' },
    enabled: true,
    requestable: true,
    accessProfiles: [{ id: 'ap-fin', type: 'ACCESS_PROFILE', name: 'Finance Apps' }],
    entitlements: [{ id: 'e-vpn', type: 'ENTITLEMENT', name: 'VPN Users' }],
    membership: {
      type: 'STANDARD',
      criteria: { operation: 'OR', children: [{ operation: 'EQUALS', key: { type: 'IDENTITY', property: 'attribute.department' }, stringValue: 'Finance' }] },
    },
  },
  'r-ops': {
    id: 'r-ops',
    name: 'Operations',
    owner: null,
    enabled: true,
    requestable: false,
    accessProfiles: [{ id: 'ap-vpn', type: 'ACCESS_PROFILE', name: 'VPN' }],
    entitlements: [],
    membership: {
      type: 'STANDARD',
      criteria: {
        operation: 'AND',
        children: [
          { operation: 'EQUALS', key: { type: 'IDENTITY', property: 'attribute.department' }, stringValue: 'operations' },
          { operation: 'EQUALS', key: { type: 'ENTITLEMENT', property: 'attribute.memberOf', sourceId: 'src-ad' }, stringValue: 'CN=VPN Users' },
        ],
      },
    },
  },
};

export const IDENTITY_PROFILES = [
  {
    id: 'ip1',
    name: 'Employees',
    priority: 10,
    authoritativeSource: { type: 'SOURCE', id: 'src-wd', name: 'Workday' },
    owner: { name: 'Bob Stone' },
    identityAttributeConfig: {
      enabled: true,
      attributeTransforms: [
        { identityAttributeName: 'email', transformDefinition: { type: 'accountAttribute', attributes: { sourceName: 'Workday', attributeName: 'EMAIL', sourceId: 'src-wd' } } },
        { identityAttributeName: 'department', transformDefinition: { type: 'reference', attributes: { id: 'Department Lookup', input: { type: 'accountAttribute', attributes: { sourceName: 'Workday', attributeName: 'DEPT' } } } } },
        {
          identityAttributeName: 'cloudLifecycleState',
          transformDefinition: {
            type: 'dateCompare',
            attributes: {
              firstDate: { type: 'dateFormat', attributes: { inputFormat: 'yyyy-MM-dd', outputFormat: 'ISO8601', input: { type: 'accountAttribute', attributes: { sourceName: 'Workday', attributeName: 'START_DATE' } } } },
              secondDate: 'now',
              operator: 'LTE',
              positiveCondition: 'active',
              negativeCondition: 'prehire',
            },
          },
        },
      ],
    },
  },
  { id: 'ip2', name: 'Contractors', priority: 20, authoritativeSource: { id: 'src-csv', name: 'HR Extract' }, identityAttributeConfig: { attributeTransforms: [{ identityAttributeName: 'email', transformDefinition: { type: 'accountAttribute', attributes: { attributeName: 'mail' } } }] } },
];

export const CLUSTERS = [
  { id: 'cl-1', name: 'Main Cluster', type: 'idn', status: 'NORMAL', operational: true, clientIds: ['va-1', 'va-2'] },
  { id: 'cl-2', name: 'DMZ Cluster', type: 'idn', status: 'WARNING', operational: true, alertKey: 'CLIENT_STATUS_NOT_CONFIGURED', clientIds: ['va-3'] },
];
export const CLIENTS = [
  { id: 'va-1', clientId: 'va-1', clusterId: 'cl-1', name: 'va-east-1', description: 'VA east 1', status: 'NORMAL', lastSeen: daysAgo(0.001), vaVersion: '2026.11.1', ipAddress: '10.0.0.1', type: 'VA' },
  { id: 'va-2', clientId: 'va-2', clusterId: 'cl-1', name: 'va-east-2', description: 'VA east 2', status: 'NORMAL', lastSeen: daysAgo(0.001), vaVersion: '2026.11.1', type: 'VA' },
  { id: 'va-3', clientId: 'va-3', clusterId: 'cl-2', name: 'va-dmz-1', description: 'VA DMZ', status: 'ERROR', lastSeen: daysAgo(2), sinceLastSeen: '2 days', vaVersion: '2026.09.3', type: 'VA' },
];
// Workflow definitions for the workflow lab and the credential map.
export const LEAVER_DEFINITION = {
  start: 'Get Identity',
  steps: {
    'Get Identity': { actionId: 'sp:get-identity', attributes: { 'id.$': '$.trigger.identity.id' }, nextStep: 'Define Variable', type: 'action', versionNumber: 2 },
    'Define Variable': {
      actionId: 'sp:define-variable',
      attributes: { id: 'sp:define-variable', variables: [{ name: 'Short Name', 'variableA.$': '$.trigger.identity.name', transforms: [{ id: 'sp:transform:substring:string', input: { start: 0, length: 3 } }] }] },
      nextStep: 'Is Leaver',
      type: 'Mutation',
    },
    'Is Leaver': { type: 'choice', choiceList: [{ comparator: 'StringEquals', 'variableA.$': '$.trigger.changes[?(@.attribute == "cloudLifecycleState")].newValue', variableB: 'inactive', nextStep: 'HTTP Request' }], defaultStep: 'End Step - Success' },
    'HTTP Request': {
      actionId: 'sp:http',
      attributes: { method: 'POST', url: 'https://acme.service-now.com/api/now/table/incident', authenticationType: 'OAuth', oAuthClientId: 'sn-client-1', oAuthClientSecret: 'SHOULD-NEVER-LEAK', oAuthTokenUrl: 'https://acme.service-now.com/oauth_token.do', jsonRequestBody: { short_description: 'Leaver {{$.trigger.identity.name}} ({{$.defineVariable.shortName}})' } },
      nextStep: 'End Step - Success',
      type: 'action',
      versionNumber: 2,
    },
    'End Step - Success': { type: 'success' },
  },
};
/** Configuration objects compared between tenants. */
export const EXECUTIONS = { maxPage: 250, onlyFiltered: false };
/** Cloud rules as an SP-Config export returns them, and the exports started (to check the body). */
export const SP_CONFIG = {
  started: [] as unknown[],
  polls: 0,
  rules: [
    { id: 'rule-bp', name: 'AD Before Provisioning', type: 'BeforeProvisioning', description: 'Sets the OU', signature: { input: [], output: null }, sourceCode: { version: '1.0', script: 'import sailpoint.object.*;\nplan.add("ou", "Users");\nreturn plan;' } },
    { id: 'rule-cpd', name: 'Cloud Promote Department', type: 'IdentityAttribute', description: 'Department from HR', signature: { input: [], output: null }, sourceCode: { version: '1.0', script: 'return link.getAttribute("DEPT");' } },
  ],
};
export const CONNECTOR_RULES = [
  { id: 'cr-1', name: 'AD After Create', type: 'ConnectorAfterCreate', signature: { input: [], output: null }, sourceCode: { version: '1.0', script: 'import java.util.*;\nlog.info("created " + plan);\nreturn null;' }, created: daysAgo(90) },
];
export const NERM_DATA = {
  profile_types: [{ id: 'pt1', name: 'Contractor', category: 'non-employee', isc_synced: true }],
  ne_attributes: [
    { uid: 'end_date', label: 'End Date', type: 'DateAttribute', date_format: 'mm/dd/yyyy' },
    { uid: 'sponsor', label: 'Sponsor', type: 'OwnerSelectAttribute' },
  ],
  profiles: [
    { id: 'np1', name: 'Vera Vendor', profile_type_id: 'pt1', status: 'Active', attributes: { end_date: '01/01/2020', sponsor: 'Carl Diaz (carl@example.com)' } },
    { id: 'np2', name: 'Tom Temp', profile_type_id: 'pt1', status: 'Active', attributes: { end_date: '12/31/2099', sponsor: 'Alice Ng (alice@example.com)' } },
  ],
  users: [{ id: 'nu1', name: 'Carl Diaz', email: 'carl@example.com', status: 'Active', type: 'NeprofileUser', sailpoint_identity_id: 'id-carl' }],
  workflow_sessions: [{ id: 'ns1', workflow_id: 'w1', status: 'pending_approval' }],
  risk_levels: [{ id: 'rl1', label: 'High', points: 3 }],
  risk_scores: [{ object_type: 'Profile', object_id: 'np1', overall_score: 80, overall_risk_level_id: 'rl1' }],
};

export const CONFIG_LISTS: Record<string, Record<string, unknown>[]> = {
  '/identity-attributes/v1': [
    { name: 'department', displayName: 'Department', standard: false, type: 'string', multi: false, searchable: true, system: false, sources: [{ type: 'rule', properties: { ruleType: 'IdentityAttribute', ruleName: 'Cloud Promote Department' } }] },
    { name: 'email', displayName: 'Email', standard: true, type: 'string', multi: false, searchable: true, system: false },
  ],
  '/machine-accounts/v1': [
    { id: 'ma-1', name: 'svc-backup', source: { id: 'src-ad', name: 'Active Directory' }, subtype: { displayName: 'Service account' }, ownerIdentity: { id: 'id-carl', name: 'Carl Diaz' }, enabled: true, hasEntitlements: true, lastUsedAt: daysAgo(200) },
    { id: 'ma-2', name: 'svc-reports', source: { id: 'src-ad', name: 'Active Directory' }, enabled: true, hasEntitlements: true, lastUsedAt: daysAgo(3) },
  ],
  '/access-profiles/v1': [
    { id: 'ap-vpn', name: 'VPN', requestable: true, owner: { type: 'IDENTITY', id: 'id-bob', name: 'Bob Stone' }, source: { id: 'src-ad', name: 'Active Directory' }, accessRequestConfig: { commentsRequired: true, approvalSchemes: [{ approverType: 'MANAGER', approverId: null }, { approverType: 'GOVERNANCE_GROUP', approverId: 'wg-1' }] }, revocationRequestConfig: { approvalSchemes: [{ approverType: 'OWNER', approverId: null }] } },
    { id: 'ap-fin', name: 'Finance Apps', requestable: true, source: { id: 'src-sf', name: 'Salesforce' }, accessRequestConfig: { approvalSchemes: [] } },
  ],
  '/roles/v1': [{ id: 'role-fin', name: 'Finance', requestable: true, owner: { type: 'IDENTITY', id: 'id-frank', name: 'Frank Ito' }, accessRequestConfig: { approvalSchemes: [{ approverType: 'GOVERNANCE_GROUP', approverId: 'wg-gone' }] } }],
  '/workgroups/v1': [{ id: 'wg-1', name: 'IAM Team', description: 'Approves IAM changes', owner: { type: 'IDENTITY', id: 'id-bob', name: 'Bob Stone' }, memberCount: 3 }],
  '/sod-policies/v1': [{ id: 'sod-1', name: 'Payroll vs Finance', description: 'Pay and approve', state: 'ENFORCED', type: 'CONFLICTING_ACCESS_BASED', violationOwnerAssignmentConfig: { assignmentRule: 'MANAGER' } }],
  '/password-policies/v1': [{ id: 'pp-1', name: 'Default', minLength: 12, requireStrongAuthn: true }],
  '/trigger-subscriptions/v1': [{ id: 'ts-1', name: 'Leaver webhook', triggerId: 'idn:identity-attributes-changed', type: 'HTTP', enabled: true, httpConfig: { url: 'https://hooks.acme.com/leaver', httpAuthenticationType: 'BASIC_AUTH', basicAuthConfig: { userName: 'svc', password: 'SHOULD-NEVER-LEAK' } } }],
  '/notification-templates/v1': [{ id: 'nt-1', key: 'cloud_manual_tasks', medium: 'EMAIL', locale: 'en', name: 'Manual task', subject: 'Task for ${name}', body: '<p>Hello</p>\n<p>Please act.</p>' }],
  '/segments/v1': [{ id: 'sg-1', name: 'Finance only', description: 'Finance access', active: true, owner: { type: 'IDENTITY', id: 'id-bob', name: 'Bob Stone' } }],
};
/** Governance groups for the Tenant pages of the built-in demo: one that is used but has nobody left in it, one without an owner, one unused. */
export const DEMO_GROUPS = [
  { id: 'wg-1', name: 'IAM Team', description: 'Approves IAM changes', owner: { type: 'IDENTITY', id: 'id-eve', name: 'Eve Ward' }, memberCount: 2, connectionCount: 2 },
  { id: 'wg-fin', name: 'Finance Approvers', description: 'Approves finance access', owner: { type: 'IDENTITY', id: 'id-alice', name: 'Alice Ng' }, memberCount: 2, connectionCount: 3 },
  { id: 'wg-hr', name: 'HR Data Owners', description: 'Looks after the HR source', owner: null, memberCount: 2, connectionCount: 1 },
  { id: 'wg-src', name: 'Source Admins', description: 'Manages application sources', owner: { type: 'IDENTITY', id: 'id-alice', name: 'Alice Ng' }, memberCount: 2, connectionCount: 1 },
  { id: 'wg-old', name: 'Old Project Team', description: 'From a finished project', owner: { type: 'IDENTITY', id: 'id-alice', name: 'Alice Ng' }, memberCount: 1, connectionCount: 0 },
];
const member = (id: string, name: string) => ({ type: 'IDENTITY', id, name });
export const DEMO_GROUP_MEMBERS: Record<string, { type: string; id: string; name: string }[]> = {
  'wg-1': [member('id-alice', 'Alice Ng'), member('id-eve', 'Eve Ward')],
  'wg-fin': [member('id-carl', 'Carl Diaz'), member('id-dana', 'Dana Fox')],
  'wg-hr': [member('id-alice', 'Alice Ng'), member('id-eve', 'Eve Ward')],
  'wg-src': [member('id-alice', 'Alice Ng'), member('id-carl', 'Carl Diaz')],
  'wg-old': [member('id-eve', 'Eve Ward')],
};
const connection = (type: string, id: string, name: string, connectionType: string) => ({ object: { type, id, name, description: null }, connectionType });
export const DEMO_GROUP_CONNECTIONS: Record<string, unknown[]> = {
  'wg-1': [connection('ACCESS_PROFILE', 'ap-vpn', 'VPN', 'AccessRequestReviewer'), connection('SOURCE', 'src-ad', 'Active Directory', 'ManagementWorkgroup')],
  'wg-fin': [connection('ACCESS_PROFILE', 'ap-fin', 'Finance Apps', 'AccessRequestReviewer'), connection('ROLE', 'role-fin', 'Finance', 'AccessRequestReviewer'), connection('SOD_POLICY', 'sod-1', 'Payroll vs Finance', 'Owner')],
  'wg-hr': [connection('SOURCE', 'src-wd', 'Workday', 'ManagementWorkgroup')],
  'wg-src': [connection('SOURCE', 'src-sf', 'Salesforce', 'ManagementWorkgroup')],
};
/** A workflow that sends its approval to a governance group, so the group shows up as used by a workflow. */
export const DEMO_GROUP_WORKFLOW = {
  id: 'wf-fin',
  name: 'Finance access: second approval',
  enabled: true,
  owner: { name: 'Alice Ng' },
  trigger: { type: 'EVENT', attributes: { id: 'idn:access-request-dynamic-approver' } },
  executionCount: 12,
  failureCount: 0,
  definition: { start: 'Ask the finance group', steps: { 'Ask the finance group': { actionId: 'sp:send-email', attributes: { recipientId: 'wg-fin', subject: 'Approval needed' }, nextStep: 'Done', type: 'action' }, Done: { type: 'success' } } },
};
/** Access profiles with entitlements for the demo: two share an entitlement, one is empty, one has no owner. */
const eref = (id: string, name: string) => ({ id, type: 'ENTITLEMENT', name });
const owner = (id: string, name: string) => ({ type: 'IDENTITY', id, name });
export const DEMO_ACCESS_PROFILES = [
  { id: 'ap-vpn', created: '2023-02-14T09:00:00Z', name: 'VPN', enabled: true, requestable: true, owner: owner('id-alice', 'Alice Ng'), source: { id: 'src-ad', name: 'Active Directory' }, entitlements: [eref('e-vpn', 'VPN Users'), eref('e-du', 'Domain Users')] },
  { id: 'ap-std', created: '2022-09-01T09:00:00Z', name: 'Standard employee', enabled: true, requestable: false, owner: owner('id-alice', 'Alice Ng'), source: { id: 'src-ad', name: 'Active Directory' }, entitlements: [eref('e-du', 'Domain Users'), eref('e-mail', 'Mailbox Users')] },
  { id: 'ap-fin', created: '2024-05-20T09:00:00Z', name: 'Finance Apps', enabled: true, requestable: true, owner: owner('id-eve', 'Eve Ward'), source: { id: 'src-sf', name: 'Salesforce' }, entitlements: [eref('e-sfr', 'SF Reports'), eref('e-sfa', 'SF Admin')] },
  { id: 'ap-fin-ro', created: '2025-01-08T09:00:00Z', name: 'Finance Apps (read only)', enabled: true, requestable: true, owner: null, source: { id: 'src-sf', name: 'Salesforce' }, entitlements: [eref('e-sfr', 'SF Reports')] },
  { id: 'ap-old', created: '2021-11-30T09:00:00Z', name: 'Old sales portal', enabled: false, requestable: false, owner: owner('id-eve', 'Eve Ward'), source: { id: 'src-sf', name: 'Salesforce' }, entitlements: [] },
];
/** Open manual tasks per holder. One is for a leaver and one is held by someone who left. */
export function demoWorkItems(ownerId: string, now = Date.now()): Record<string, unknown>[] {
  const item = (id: string, days: number, description: string, target: [string, string], requester: string, holder: [string, string]) => ({
    id,
    requesterId: 'id-alice',
    requesterDisplayName: requester,
    ownerId: holder[0],
    ownerName: holder[1],
    created: new Date(now - days * 86_400_000 - 3_600_000).toISOString(),
    modified: null,
    description,
    state: 'Pending',
    type: 'Generic',
    remediationItems: [{ id: `${id}-r`, targetId: target[0], targetName: target[1].toLowerCase().split(' ')[0], targetDisplayName: target[1], applicationName: 'HR Extract', attributeName: null, attributeOperation: null, attributeValue: null, nativeIdentity: target[1].toLowerCase().replace(' ', '.') }],
    approvalItems: [],
    name: null,
    completed: null,
    numItems: 1,
  });
  const all = [
    item('wi-1', 41, "Create account on source 'HR Extract'", ['id-eve', 'Eve Ward'], 'Alice Ng', ['id-alice', 'Alice Ng']),
    item('wi-2', 2, "Add entitlement on source 'HR Extract'", ['id-alice', 'Alice Ng'], 'Eve Ward', ['id-alice', 'Alice Ng']),
    item('wi-3', 23, "Disable account on source 'HR Extract'", ['id-dana', 'Dana Fox'], 'Alice Ng', ['id-eve', 'Eve Ward']),
    item('wi-4', 6, "Create account on source 'HR Extract'", ['id-eve', 'Eve Ward'], 'Eve Ward', ['id-carl', 'Carl Diaz']),
  ];
  return all.filter((w) => w.ownerId === ownerId);
}
/** Uncorrelated accounts on Salesforce for the diagnosis page: one for each reason it can give. */
const sf = (id: string, name: string, email: string | null, days: number, disabled = false) => ({ id, name, nativeIdentity: `005${id}`, sourceId: 'src-sf', sourceName: 'Salesforce', uncorrelated: true, disabled, hasEntitlements: true, isMachine: false, created: new Date(Date.now() - days * 86_400_000).toISOString(), attributes: email === null ? { Username: name } : { Username: name, Email: email } });
export const DEMO_DIAGNOSIS_ACCOUNTS = [
  sf('dg1', 'j.temp', null, 200),
  sf('dg2', 'old.contractor', 'gone.person@example.com', 420, true),
  sf('dg3', 'ALICE.NG', 'Alice@Example.com', 60),
  sf('dg4', 'carl.d', ' carl@example.com', 35),
  sf('dg5', 'dana.fox', 'dana@example.com', 2),
  sf('dg6', 'svc-integration', null, 300),
];
/** Correlation settings per source, the way ISC returns them: the identity attribute in "property", the account attribute in "value". */
export const DEMO_CORRELATION: Record<string, unknown> = {
  'src-sf': { id: 'cc-sf', name: 'Salesforce [source] Account Correlation', attributeAssignments: [{ property: 'email', value: 'Email', operation: 'EQ', complex: false, ignoreCase: false, matchMode: null, filterString: null }] },
  'src-ad': { id: 'cc-ad', name: 'Active Directory [source] Account Correlation', attributeAssignments: [{ property: 'email', value: 'mail', operation: 'EQ', complex: false, ignoreCase: true, matchMode: null, filterString: null }] },
};
export const DEMO_SUBSCRIPTIONS = [
  { id: 'ts-1', name: 'Leaver webhook', triggerId: 'idn:identity-attributes-changed', triggerName: 'Identity Attributes Changed', type: 'HTTP', enabled: true },
  { id: 'ts-2', name: 'Access request audit feed', triggerId: 'idn:access-request-post-approval', triggerName: 'Access Request Decision', type: 'EVENTBRIDGE', enabled: true },
  { id: 'ts-3', name: 'New starter to service desk', triggerId: 'idn:identity-created', triggerName: 'Identity Created', type: 'HTTP', enabled: true },
  { id: 'ts-4', name: 'VA down alert', triggerId: 'idn:va-cluster-status-change', triggerName: 'VA Cluster Status Change', type: 'WORKFLOW', enabled: true },
  { id: 'ts-5', name: 'Old pilot hook', triggerId: 'idn:identity-created', triggerName: 'Identity Created', type: 'HTTP', enabled: false },
];
/** Delivery results as ISC lists them: the leaver webhook fails every time, the audit feed now and then. */
export function demoInvocations(now = Date.now()): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const add = (sub: (typeof DEMO_SUBSCRIPTIONS)[number], minutesAgo: number, error?: string, type = 'REAL_TIME') => {
    const created = new Date(now - minutesAgo * 60_000).toISOString();
    out.push({
      id: `inv-${out.length + 1}`,
      triggerId: sub.triggerId,
      subscriptionId: sub.id,
      subscriptionName: sub.name,
      type,
      created,
      completed: new Date(now - minutesAgo * 60_000 + 4000).toISOString(),
      startInvocationInput: { triggerId: sub.triggerId, input: { identity: { id: 'id-carl', name: 'Carl Diaz' } }, contentJson: {} },
      completeInvocationInput: error ? { localizedError: { locale: 'en-US', message: error }, output: null } : { localizedError: null, output: {} },
    });
  };
  const [leaver, audit, , va] = DEMO_SUBSCRIPTIONS;
  for (let i = 0; i < 14; i++) add(leaver!, 40 + i * 190, i % 5 === 2 ? 'No answer from the subscriber within the time limit' : 'The subscriber answered 503 Service Unavailable');
  for (let i = 0; i < 30; i++) add(audit!, 6 + i * 45);
  for (let i = 0; i < 3; i++) add(audit!, 300 + i * 700, 'The event bus refused the event: the partner event source is not active');
  add(va!, 90);
  add(va!, 660);
  add(leaver!, 20, undefined, 'TEST');
  return out.sort((a, b) => String(b['created']).localeCompare(String(a['created'])));
}

export const FORM_DEFINITIONS = { count: 1, results: [{ id: 'fd-1', name: 'Manager approval', description: 'Approve leaver', formElements: [{ id: 'e1', elementType: 'TEXT', key: 'reason' }] }] };
export const WORKFLOWS = [
  { id: 'wf-1', name: 'Leaver notification', enabled: true, owner: { name: 'Bob Stone' }, trigger: { type: 'EVENT', attributes: { id: 'idn:identity-attributes-changed' } }, executionCount: 40, failureCount: 3, definition: LEAVER_DEFINITION },
  {
    id: 'wf-2',
    name: 'Old test flow',
    enabled: false,
    owner: { name: 'Frank Ito' },
    trigger: { type: 'EXTERNAL' },
    executionCount: 2,
    failureCount: 0,
    definition: {
      start: 'Call ISC',
      steps: {
        'Call ISC': { actionId: 'sp:http', attributes: { method: 'GET', url: 'https://acme-sb.api.identitynow.com/v3/sources', authenticationType: 'OAuth', oAuthClientId: 'isc-client-x', oAuthClientSecret: 'SHOULD-NEVER-LEAK', oAuthTokenUrl: 'https://acme-sb.api.identitynow.com/oauth/token' }, nextStep: 'Ticket', type: 'action', versionNumber: 2 },
        Ticket: { actionId: 'sp:http', attributes: { method: 'POST', url: 'https://acme.service-now.com/api/now/table/task', parameterStorageCredentialId: 'param-sn' }, nextStep: 'Done', type: 'action', versionNumber: 3 },
        Done: { type: 'success' },
      },
    },
  },
];
/** history-v2 documents of two real runs of the leaver workflow. */
const STEP_INPUT: Record<string, unknown> = {
  'Get Identity': { id: 'id-dana' },
  'Define Variable': { shortName: 'dan' },
  'Is Leaver': { variableA: 'inactive', variableB: 'inactive' },
  'HTTP Request': { method: 'POST', url: 'https://acme.service-now.com/api/now/table/incident', jsonRequestBody: { short_description: 'Leaver dana (dan)' } },
};
/** A run history. failAt: the step that ends in an error instead of a result. */
const historyOf = (input: Record<string, unknown>, executed: string[], status: string, failAt?: string) => {
  const at = (seconds: number) => new Date(Date.parse(daysAgo(1)) + seconds * 1000).toISOString();
  return {
    definition: LEAVER_DEFINITION,
    status,
    history: [
      { type: 'WorkflowExecutionStarted', timestamp: at(0), attributes: { input } },
      ...executed.flatMap((n, i) => [
        { type: 'ActivityTaskScheduled', timestamp: at(i), attributes: { displayName: n, input: STEP_INPUT[n] } },
        n === failAt
          ? { type: 'ActivityTaskFailed', timestamp: at(i + 30), attributes: { displayName: n, error: '503 Service Unavailable from acme.service-now.com' } }
          : { type: 'ActivityTaskCompleted', timestamp: at(i + 0.4), attributes: { displayName: n, result: n === 'Get Identity' ? { id: 'id-dana', name: 'dana' } : {} } },
      ]),
      { type: failAt ? 'WorkflowExecutionFailed' : 'WorkflowExecutionCompleted', timestamp: at(executed.length + 30), attributes: {} },
    ],
  };
};
const failedHistory = (request: string, user: string) => ({
  status: 'Failed',
  history: [
    { type: 'WorkflowExecutionStarted', timestamp: daysAgo(1), attributes: { input: {} } },
    { type: 'ActivityTaskScheduled', timestamp: daysAgo(1), attributes: { displayName: 'Call ISC' } },
    { type: 'ActivityTaskFailed', timestamp: daysAgo(1), attributes: { displayName: 'Call ISC', error: `HTTP 401 Unauthorized: token for "${user}" rejected (request ${request})` } },
    { type: 'WorkflowExecutionFailed', timestamp: daysAgo(1), attributes: {} },
  ],
});
export const WORKFLOW_HISTORY: Record<string, unknown> = {
  'run-9': failedHistory('88421', 'isc-client-x'),
  'run-10': failedHistory('99107', 'isc-client-y'),
  'run-11': failedHistory('10233', 'isc-client-x'),
  'run-1': historyOf({ identity: { id: 'id-dana', name: 'dana' }, changes: [{ attribute: 'cloudLifecycleState', oldValue: 'active', newValue: 'inactive' }] }, ['Get Identity', 'Define Variable', 'Is Leaver', 'HTTP Request'], 'Failed', 'HTTP Request'),
  'run-2': historyOf({ identity: { id: 'id-eve', name: 'eve' }, changes: [{ attribute: 'department', oldValue: 'Sales', newValue: 'IT' }] }, ['Get Identity', 'Define Variable', 'Is Leaver'], 'Completed'),
};
export const WORKFLOW_RUNS: Record<string, Record<string, unknown>[]> = {
  'wf-1': [
    { id: 'run-1', workflowId: 'wf-1', status: 'Failed', startTime: daysAgo(0.2), closeTime: daysAgo(0.19) },
    { id: 'run-2', workflowId: 'wf-1', status: 'Completed', startTime: daysAgo(0.5), closeTime: daysAgo(0.49) },
    { id: 'run-3', workflowId: 'wf-1', status: 'Failed', startTime: daysAgo(3), closeTime: daysAgo(3) },
  ],
  'wf-2': [
    { id: 'run-9', workflowId: 'wf-2', status: 'Failed', startTime: daysAgo(1), closeTime: daysAgo(1) },
    { id: 'run-10', workflowId: 'wf-2', status: 'Failed', startTime: daysAgo(2), closeTime: daysAgo(2) },
    { id: 'run-11', workflowId: 'wf-2', status: 'Failed', startTime: daysAgo(9), closeTime: daysAgo(9) },
  ],
};
// API credentials. 'test-client' is the token the tests connect with (owned by Alice).
export const PERSONAL_ACCESS_TOKENS = [
  { id: 'test-client', name: 'IdentityScope reporting', owner: { type: 'IDENTITY', id: 'id-alice', name: 'alice' }, scope: ['sp:search:read', 'idn:sources:read'], created: daysAgo(80), lastUsed: daysAgo(0), expirationDate: daysAhead(10), managed: false },
  { id: 'pat-carl', name: 'Carl scripts', owner: { type: 'IDENTITY', id: 'id-carl', name: 'carl' }, scope: ['sp:scopes:all'], created: daysAgo(400), lastUsed: daysAgo(2), expirationDate: null, userAwareTokenNeverExpires: true, managed: false },
  { id: 'pat-old', name: 'Migration 2025', owner: { type: 'IDENTITY', id: 'id-eve', name: 'eve' }, scope: ['sp:search:read'], created: daysAgo(300), lastUsed: daysAgo(40), expirationDate: daysAgo(5), managed: false },
  { id: 'pat-unused', name: 'Test token', owner: { type: 'IDENTITY', id: 'id-eve', name: 'eve' }, scope: ['sp:search:read'], created: daysAgo(200), lastUsed: null, expirationDate: daysAhead(300), managed: false },
  { id: 'pat-wf', name: 'Workflow token', owner: { type: 'IDENTITY', id: 'id-alice', name: 'alice' }, scope: null, created: daysAgo(30), lastUsed: daysAgo(1), expirationDate: null, managed: true },
  { id: 'pat-ghost', name: 'Old integration', owner: { type: 'IDENTITY', id: 'id-gone', name: 'Ghost User' }, scope: ['idn:accounts:read'], created: daysAgo(100), lastUsed: daysAgo(3), expirationDate: daysAhead(20), managed: false },
];
export const OAUTH_CLIENTS = [
  { id: 'oc-report', name: 'Reporting integration', enabled: true, created: daysAgo(100), lastUsed: daysAgo(1), scope: ['sp:search:read'], grantTypes: ['CLIENT_CREDENTIALS'], type: 'CONFIDENTIAL', secret: 'SHOULD-NEVER-LEAK' },
  { id: 'oc-siem', name: 'Old SIEM', enabled: true, created: daysAgo(500), lastUsed: daysAgo(300), scope: ['sp:scopes:all'], grantTypes: ['CLIENT_CREDENTIALS'], type: 'CONFIDENTIAL' },
  { id: 'oc-off', name: 'Retired portal', enabled: false, created: daysAgo(600), lastUsed: daysAgo(400), scope: ['sp:scopes:default'], grantTypes: ['AUTHORIZATION_CODE'], type: 'CONFIDENTIAL' },
];

// Account attributes for the transform lab's "matches ISC" check.
/** Lifecycle states per identity profile: what a joiner (and leaver) is configured to do. */
export const LIFECYCLE_STATES: Record<string, unknown[]> = {
  ip1: [
    { id: 'ls-active', name: 'Active', technicalName: 'active', enabled: true, accessProfileIds: [], accountActions: [{ action: 'ENABLE', sourceIds: ['src-ad'] }] },
    { id: 'ls-prehire', name: 'Pre-hire', technicalName: 'prehire', enabled: true, accessProfileIds: [], accountActions: [] },
    { id: 'ls-inactive', name: 'Inactive', technicalName: 'inactive', enabled: true, accessProfileIds: [], accountActions: [{ action: 'DISABLE', sourceIds: ['src-ad', 'src-sf'] }] },
  ],
};
export const LAB_ACCOUNT_ATTRIBUTES: Record<string, Record<string, unknown>> = {
  'a-u0007-wd': { START_DATE: daysAgo(5).slice(0, 10) },
  'a-alice-wd': { EMAIL: 'alice@example.com', DEPT: 'IT', firstName: 'alice', lastName: 'NG' },
  'a-carl-wd': { EMAIL: 'carl@example.com', DEPT: 'Sales', firstName: 'Carl', lastName: 'diaz' },
};

export const TRANSFORMS = [
  { id: 'tr-1', name: 'Department Lookup', type: 'lookup', internal: false, attributes: { table: { IT: 'Information Technology' } } },
  { id: 'tr-2', name: 'Email Lower', type: 'lower', internal: false, attributes: { input: { type: 'reference', attributes: { id: 'Department Lookup' } } } },
  { id: 'tr-3', name: 'Unused Trim', type: 'trim', internal: false, attributes: {} },
];
/** Provisioning policies per source (account create preview, transform impact). */
export const PROVISIONING_POLICIES: Record<string, unknown[]> = {
  'src-ad': [
    {
      name: 'Account',
      usageType: 'CREATE',
      fields: [
        { name: 'sAMAccountName', transform: { type: 'identityAttribute', attributes: { name: 'uid' } }, isRequired: true, type: 'string' },
        { name: 'mail', transform: { type: 'identityAttribute', attributes: { name: 'email' } }, isRequired: true, type: 'string' },
        { name: 'department', transform: { type: 'reference', attributes: { id: 'Email Lower', input: { type: 'identityAttribute', attributes: { name: 'department' } } } }, isRequired: false, type: 'string' },
        { name: 'password', transform: { type: 'generator', attributes: { name: 'Create Password' } }, isRequired: true, type: 'secret' },
        { name: 'description', isRequired: false, type: 'string' },
        { name: 'distinguishedName', transform: { type: 'static', attributes: { cn: { type: 'identityAttribute', attributes: { name: 'displayName' } }, value: 'CN=$cn,OU=Users,DC=acme,DC=com' } }, isRequired: true, type: 'string' },
      ],
    },
    { name: 'Disable', usageType: 'DISABLE', fields: [] },
  ],
};
export const SOURCE_DETAILS: Record<string, Record<string, unknown>> = {
  'src-ad': {
    id: 'src-ad',
    name: 'Active Directory',
    connectorAttributes: { host: 'dc1.corp.example.com', user: 'CORP\\svc_isc', password: '2:ABCDEFG%%encryptedvalue', domainSettings: [{ domain: 'corp.example.com', password: 'secret-pw' }] },
    cluster: { id: 'cl-1', name: 'Main Cluster' },
  },
};

export const SEARCH_INDEXES: Record<string, Record<string, unknown>[]> = {
  identities: IDENTITIES,
  entitlements: [],
  roles: [
    { id: 'r-fin', name: 'Finance', enabled: true, requestable: true, owner: { name: 'Bob Stone' }, accessProfileCount: 1, entitlementCount: 2, accessProfiles: [{ id: 'ap-fin', name: 'Finance Apps' }], entitlements: [{ id: 'e-vpn', name: 'VPN Users' }] },
    { id: 'r-ops', name: 'Operations', enabled: true, requestable: false, owner: null, accessProfileCount: 0, entitlementCount: 1, modified: daysAgo(50), accessProfiles: [{ id: 'ap-vpn', name: 'VPN' }] },
  ],
  accessprofiles: [
    { id: 'ap-fin', name: 'Finance Apps', enabled: true, requestable: true, owner: { name: 'Bob Stone' }, source: src('src-sf'), entitlementCount: 1, entitlements: [{ id: 'ent-x3', name: 'SF User', source: src('src-sf') }] },
    { id: 'ap-vpn', name: 'VPN', enabled: true, requestable: true, source: src('src-ad'), entitlementCount: 1, modified: daysAgo(70), entitlements: [{ id: 'e-vpn', name: 'VPN Users', source: src('src-ad') }] },
  ],
  accountactivities: [
    { id: 'aa1', action: 'Create Account', status: 'FAILED', stage: 'Completed', recipient: { id: 'id-alice', name: 'Alice Ng' }, requester: { name: 'System' }, sources: 'Salesforce', errors: ['Duplicate username alice@sf.example.com'], created: daysAgo(0.3), trackingNumber: 'tr1' },
    { id: 'aa4', action: 'Create Account', status: 'FAILED', stage: 'Completed', recipient: { id: 'id-eve', name: 'Eve Ward' }, requester: { name: 'System' }, sources: 'Salesforce', errors: ['Duplicate username eve@sf.example.com'], created: daysAgo(0.25), trackingNumber: 'tr4' },
    { id: 'aa2', action: 'Disable Account', status: 'COMPLETE', stage: 'Completed', recipient: { id: 'id-carl', name: 'Carl Diaz' }, sources: 'Active Directory', errors: [], created: daysAgo(0.2), modified: daysAgo(0.1), accountRequests: [{ op: 'Disable', provisioningTarget: { name: 'Active Directory' }, result: { status: 'COMMITTED' } }] },
    { id: 'aa5', action: 'Disable Account', status: 'PENDING', stage: 'Committed', recipient: { id: 'id-dana', name: 'Dana Fox' }, sources: 'Salesforce', errors: [], created: daysAgo(2), modified: daysAgo(2), accountRequests: [{ op: 'Disable', provisioningTarget: { name: 'Salesforce' }, result: { status: 'PENDING' } }] },
    { id: 'aa6', action: 'Delete Account', status: 'COMPLETE', stage: 'Completed', recipient: { id: 'id-carl', name: 'Carl Diaz' }, sources: 'Salesforce', errors: [], created: daysAgo(6), modified: daysAgo(3), accountRequests: [{ op: 'Delete', provisioningTarget: { name: 'Salesforce' }, result: { status: 'COMMITTED' } }] },
    { id: 'aa7', action: 'Lifecycle State Refresh', status: 'FAILED', stage: 'Completed', recipient: { id: 'id-u0004', name: 'User 0004' }, requester: { name: 'System' }, sources: 'Active Directory', errors: ['Password does not meet the domain policy'], created: daysAgo(30), accountRequests: [{ op: 'Create', provisioningTarget: { name: 'Active Directory' }, source: { id: 'src-ad', name: 'Active Directory' }, result: { status: 'FAILED', errors: ['Password does not meet the domain policy'] } }] },
    { id: 'aa8', action: 'Lifecycle State Refresh', status: 'COMPLETE', stage: 'Completed', recipient: { id: 'id-u0008', name: 'User 0008' }, requester: { name: 'System' }, sources: 'Active Directory', errors: [], created: daysAgo(7.5), accountRequests: [{ op: 'Create', provisioningTarget: { name: 'Active Directory' }, source: { id: 'src-ad', name: 'Active Directory' }, result: { status: 'COMMITTED' } }] },
    { id: 'aa9', action: 'Modify Account', status: 'FAILED', stage: 'Completed', recipient: { id: 'id-bob', name: 'Bob Stone' }, requester: { name: 'System' }, sources: 'Active Directory', errors: ['Connection timed out'], created: daysAgo(0.35), trackingNumber: 'tr9', accountRequests: [{ op: 'Modify', provisioningTarget: { name: 'Active Directory' }, source: { id: 'src-ad', name: 'Active Directory' }, attributeRequests: [{ op: 'Add', name: 'memberOf', value: 'VPN Users' }, { op: 'Add', name: 'memberOf', value: 'Sales Share' }], result: { status: 'FAILED', errors: ['Connection timed out'] } }] },
    { id: 'aa10', action: 'Modify Account', status: 'COMPLETE', stage: 'Completed', recipient: { id: 'id-bob', name: 'Bob Stone' }, requester: { name: 'System' }, sources: 'Active Directory', errors: [], created: daysAgo(0.3), trackingNumber: 'tr10', accountRequests: [{ op: 'Modify', provisioningTarget: { name: 'Active Directory' }, source: { id: 'src-ad', name: 'Active Directory' }, attributeRequests: [{ op: 'Add', name: 'memberOf', value: 'VPN Users' }], result: { status: 'COMMITTED' } }] },
    { id: 'aa3', action: 'Modify Account', status: 'FAILED', stage: 'Completed', recipient: { id: 'id-dana', name: 'Dana Fox' }, sources: 'Active Directory', errors: ['Timed out'], created: daysAgo(4) },
  ],
  events: [
    { id: 'ev4', name: 'Aggregate Source Account Failed', type: 'SOURCE_MANAGEMENT', status: 'FAILED', technicalName: 'SOURCE_ACCOUNT_AGGREGATE_FAILED', actor: { name: 'Scheduler' }, operation: 'AGGREGATE', target: { name: 'Salesforce [source]' }, created: daysAgo(0.4), attributes: { sourceName: 'Salesforce', errors: 'Login failed' } },
    { id: 'ev5', name: 'Aggregate Source Account Passed', type: 'SOURCE_MANAGEMENT', status: 'PASSED', technicalName: 'SOURCE_ACCOUNT_AGGREGATE_PASSED', actor: { name: 'Scheduler' }, operation: 'AGGREGATE', target: { name: 'Active Directory [source]' }, created: daysAgo(0.6), attributes: { sourceName: 'Active Directory' } },
    { id: 'ev6', name: 'Aggregate Source Account Passed', type: 'SOURCE_MANAGEMENT', status: 'PASSED', technicalName: 'SOURCE_ACCOUNT_AGGREGATE_PASSED', actor: { name: 'Scheduler' }, operation: 'AGGREGATE', target: { name: 'Active Directory [source]' }, created: daysAgo(1.6), attributes: { sourceName: 'Active Directory' } },
    { id: 'ev1', name: 'Create Account Failed', type: 'PROVISIONING', status: 'FAILED', technicalName: 'ACCOUNT_CREATE_FAILED', actor: { name: 'System' }, target: { name: 'alice' }, created: daysAgo(2), trackingNumber: 't1' },
    { id: 'ev2', name: 'Add Entitlement Passed', type: 'ACCESS_ITEM', status: 'PASSED', technicalName: 'ENTITLEMENT_ADD_PASSED', actor: { name: 'Alice Ng' }, target: { name: 'dana' }, created: daysAgo(0.5) },
    { id: 'ev7', name: 'Create Account Failed', type: 'PROVISIONING', status: 'FAILED', technicalName: 'ACCOUNT_CREATE_FAILED', actor: { name: 'System' }, target: { name: 'user0004' }, created: daysAgo(30), attributes: { sourceName: 'Active Directory', errors: 'Password does not meet the domain policy' } },
    { id: 'ev8', name: 'Change Identity Lifecycle State Passed', type: 'IDENTITY_MANAGEMENT', status: 'PASSED', technicalName: 'IDENTITY_LIFECYCLE_CHANGE_PASSED', actor: { name: 'System' }, target: { name: 'user0008' }, created: daysAgo(7.6), attributes: { cloudLifecycleStateBefore: 'prehire', cloudLifecycleStateAfter: 'active' } },
    { id: 'ev3', name: 'Disable Account Failed', type: 'PROVISIONING', status: 'FAILED', technicalName: 'ACCOUNT_DISABLE_FAILED', actor: { name: 'System' }, target: { name: 'carl' }, created: daysAgo(20) },
  ],
};

SEARCH_INDEXES['entitlements'] = ENTITLEMENTS as Record<string, unknown>[];

/**
 * The identities as the screen's demo shows them for Who has an entitlement: of ten holders of
 * VPN Users, seven have it through the Operations role, one through two roles, one was given it
 * directly and one has no role for it. The simulated tenant used by the tests is left as it is.
 */
function reachShowcase(docs: Record<string, unknown>[]): Record<string, unknown>[] {
  const role = (id: string, name: string) => ({ id, name, displayName: name, type: 'ROLE', privileged: false });
  let n = 0;
  return docs.map((d) => {
    const access = Array.isArray(d['access']) ? (d['access'] as Record<string, unknown>[]) : [];
    if (!access.some((a) => a['id'] === 'e-vpn' && a['type'] === 'ENTITLEMENT')) return d;
    const k = n++ % 10;
    if (k === 9) return d;
    if (k === 8) return { ...d, access: access.map((a) => (a['id'] === 'e-vpn' ? { ...a, standalone: true } : a)) };
    return { ...d, access: [...access, role('r-ops', 'Operations'), ...(k === 7 ? [role('r-fin', 'Finance')] : [])] };
  });
}

export interface MockOptions {
  clientId?: string;
  clientSecret?: string;
  /** Respond 429 to the first N calls of each path. */
  rateLimitFirst?: number;
  /** Respond 401 once to the first authenticated call (token expired). */
  expireTokenOnce?: boolean;
  /** Ignore offset on /accounts/v1 (a broken server that repeats pages). */
  repeatPages?: boolean;
  /** Ignore the filters on /accounts/v1 (a server that does not apply them). */
  ignoreAccountFilters?: boolean;
  /** The tenant has machine account discovery: single-account suggestions and the list of reasons are served. */
  discovery?: boolean;
  /** More governance groups with members and connections, and event trigger subscriptions with delivery results. */
  tenantExtras?: boolean;
  /** Give the demo identities roles that grant VPN Users, so Who has an entitlement has every case to show. */
  reachShowcase?: boolean;
  /** More accounts than the usual ones (the demo adds a few named like service accounts). */
  extraAccounts?: Record<string, unknown>[];
  /** The tenant has no Machine Identity Security: the machine account list answers 404. */
  noMachineList?: boolean;
  /** Refuse "disabled" in an account filter, as a server that cannot count by it would. */
  noDisabledFilter?: boolean;
  /** false: do not keep a record of every request (the demo runs for hours). */
  keepLog?: boolean;
  /** Search answers larger than this many characters are refused with HTTP 413, as ISC does. */
  searchLimitBytes?: number;
  /** Sign-in: the OAuth client that may use the authorization code flow. */
  oauthClientId?: string;
  /** Sign-in: the user refuses or the tenant denies the sign-in. */
  denyLogin?: boolean;
  /** Sign-in: access token lifetime in seconds (default 749). */
  signInTokenSeconds?: number;
}

export interface LoggedRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  body?: unknown;
  status: number;
}

export interface MockIsc {
  url: string;
  log: LoggedRequest[];
  tokensIssued: number;
  refreshes: number;
  close(): Promise<void>;
}

function matchFilter(doc: Record<string, unknown>, filters: string | undefined): boolean {
  if (!filters) return true;
  // Supports the "field eq value" filters identityscope and the tests send.
  for (const raw0 of filters.split(/\s+and\s+/i)) {
    const part = raw0.trim().replace(/^\((.*)\)$/, '$1');
    const inList = /^([\w.]+)\s+in\s+\((.*)\)$/.exec(part.trim());
    if (inList) {
      const wanted = JSON.parse(`[${inList[2]}]`) as unknown[];
      const actual = inList[1]!.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], doc);
      if (!wanted.includes(actual)) return false;
      continue;
    }
    // "created ge 2026-01-01T00:00:00Z": date comparisons, as ISC documents for created and modified.
    const cmp = /^([\w.]+)\s+(ge|gt|le|lt)\s+"?([^"\s]+)"?$/.exec(part.trim());
    if (cmp) {
      const actual = Date.parse(String(cmp[1]!.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], doc) ?? ''));
      const wanted = Date.parse(cmp[3]!);
      if (!Number.isFinite(actual) || !Number.isFinite(wanted)) return false;
      if (cmp[2] === 'ge' ? actual < wanted : cmp[2] === 'gt' ? actual <= wanted : cmp[2] === 'le' ? actual > wanted : actual >= wanted) return false;
      continue;
    }
    const m = /^([\w.]+)\s+eq\s+(.+)$/.exec(part.trim());
    if (!m) throw Object.assign(new Error(`unsupported filter ${part}`), { status: 400 });
    const [, field, raw] = m;
    const expected = raw!.startsWith('"') ? JSON.parse(raw!) : raw === 'true' ? true : raw === 'false' ? false : raw;
    const actual = field!.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], doc);
    if (actual !== expected) return false;
  }
  return true;
}

/**
 * A small reading of ISC's search syntax, enough for what IdentityScope sends: AND, OR, NOT,
 * brackets, field:value, field:"text", field:(a OR b), field:>=value, _exists_:field and
 * @nested(...) on a list of the document. Anything it cannot read matches everything (the report
 * checks every row itself anyway).
 */
type Tok = { t: 'lp' | 'rp' | 'and' | 'or' | 'not' | 'at' | 'word'; v: string };
function lexQuery(q: string): Tok[] {
  const out: Tok[] = [];
  const re = /\s*(?:(\()|(\))|@(\w+)\(|((?:[^\s()":]|\\.)+:(?:"(?:[^"\\]|\\.)*"|(?=\()|[^\s()]+)|"(?:[^"\\]|\\.)*"|[^\s()]+))/gy;
  let m: RegExpExecArray | null;
  let last = 0;
  while ((m = re.exec(q))) {
    last = re.lastIndex;
    if (m[1]) out.push({ t: 'lp', v: '(' });
    else if (m[2]) out.push({ t: 'rp', v: ')' });
    else if (m[3]) out.push({ t: 'at', v: m[3] });
    else if (m[4] === 'AND') out.push({ t: 'and', v: m[4] });
    else if (m[4] === 'OR') out.push({ t: 'or', v: m[4] });
    else if (m[4] === 'NOT') out.push({ t: 'not', v: m[4] });
    else out.push({ t: 'word', v: m[4]! });
  }
  if (q.slice(last).trim()) throw new Error('unreadable');
  return out;
}
const pathValues = (doc: unknown, path: string): unknown[] => {
  let cur: unknown[] = [doc];
  for (const k of path.split('.')) cur = cur.flatMap((o) => (Array.isArray(o) ? o : [o])).map((o) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined));
  return cur.flatMap((o) => (Array.isArray(o) ? o : [o]));
};
const present = (v: unknown) => v !== undefined && v !== null && !(Array.isArray(v) && v.length === 0) && !(typeof v === 'object' && Object.keys(v as object).length === 0);
function matchValue(actual: unknown[], raw: string): boolean {
  const range = /^(>=|<=|>|<)(.+)$/.exec(raw);
  if (range) {
    const want = range[2]!.replace(/^"|"$/g, '');
    return actual.some((a) => {
      if (a === undefined || a === null) return false;
      const [x, y] = Number.isFinite(Date.parse(String(a))) && Number.isFinite(Date.parse(want)) && Number.isNaN(Number(want)) ? [Date.parse(String(a)), Date.parse(want)] : [Number(a), Number(want)];
      return range[1] === '>=' ? x >= y : range[1] === '<=' ? x <= y : range[1] === '>' ? x > y : x < y;
    });
  }
  if (/^[\[{]/.test(raw)) return true;
  const want = (raw.startsWith('"') ? raw.slice(1, -1).replace(/\\(.)/g, '$1') : raw.replace(/\\(.)/g, '$1')).toLowerCase();
  if (!raw.startsWith('"') && want.includes('*')) {
    const re = new RegExp(`^${want.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
    return actual.some((a) => a !== undefined && a !== null && re.test(String(a).toLowerCase()));
  }
  return actual.some((a) => a !== undefined && a !== null && String(a).toLowerCase() === want);
}
function matchQuery(doc: Record<string, unknown>, q: string): boolean {
  if (q === '*' || q.trim() === '') return true;
  let toks: Tok[];
  try {
    toks = lexQuery(q);
  } catch {
    return true;
  }
  let i = 0;
  const peek = () => toks[i];
  const parseOr = (d: unknown): boolean => {
    let v = parseAnd(d);
    while (peek()?.t === 'or') {
      i++;
      const r = parseAnd(d);
      v = v || r;
    }
    return v;
  };
  const parseAnd = (d: unknown): boolean => {
    let v = parseNot(d);
    while (peek() && peek()!.t !== 'rp' && peek()!.t !== 'or') {
      if (peek()!.t === 'and') i++;
      const r = parseNot(d);
      v = v && r;
    }
    return v;
  };
  const parseNot = (d: unknown): boolean => {
    if (peek()?.t === 'not') {
      i++;
      return !parseNot(d);
    }
    return parsePrimary(d);
  };
  const parsePrimary = (d: unknown): boolean => {
    const t = toks[i++];
    if (!t) throw new Error('unreadable');
    if (t.t === 'lp') {
      const v = parseOr(d);
      if (toks[i++]?.t !== 'rp') throw new Error('unreadable');
      return v;
    }
    if (t.t === 'at') {
      // Each item of the list is tried on its own, as a nested query does.
      const items = (d as Record<string, unknown>)[t.v];
      const start = i;
      let any = false;
      for (const item of Array.isArray(items) && items.length ? items : [undefined]) {
        i = start;
        const v = parseOr(item ?? {});
        if (item !== undefined && v) any = true;
      }
      if (toks[i++]?.t !== 'rp') throw new Error('unreadable');
      return any;
    }
    if (t.t !== 'word') throw new Error('unreadable');
    const colon = t.v.search(/(?<!\\):/);
    if (colon < 0) return true; // free text
    const field = t.v.slice(0, colon);
    const raw = t.v.slice(colon + 1);
    if (raw === '' && peek()?.t === 'lp') {
      // field:(a OR b)
      i++;
      const options: string[] = [];
      while (peek() && peek()!.t !== 'rp') {
        const o = toks[i++]!;
        if (o.t === 'word') options.push(o.v);
      }
      i++;
      const actual = pathValues(d, field);
      return options.some((o) => matchValue(actual, o));
    }
    if (field === '_exists_') return pathValues(d, raw).some(present);
    return matchValue(pathValues(d, field), raw);
  };
  try {
    const v = parseOr(doc);
    return i >= toks.length ? v : true;
  } catch {
    return true;
  }
}

export async function startMockIsc(opts: MockOptions = {}): Promise<MockIsc> {
  const clientId = opts.clientId ?? 'test-client';
  const clientSecret = opts.clientSecret ?? 'test-secret';
  const tokens = new Set<string>();
  const log: LoggedRequest[] = [];
  const hits = new Map<string, number>();
  let expired = !opts.expireTokenOnce;
  const state = { tokensIssued: 0 };
  const showcase = opts.reachShowcase ? reachShowcase(SEARCH_INDEXES['identities'] as Record<string, unknown>[]) : undefined;

  const send = (res: ServerResponse, status: number, data: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(JSON.stringify(data));
  };

  const codes = new Map<string, { challenge: string; redirect: string; client: string }>();
  const refreshTokens = new Set<string>();
  const oauthClient = opts.oauthClientId ?? 'reports-app';
  const signIn = { refreshed: 0 };
  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString('utf8');
    const entry: LoggedRequest = { method: req.method ?? '', path: url.pathname, query: Object.fromEntries(url.searchParams), status: 200 };
    if (opts.keepLog !== false) log.push(entry);
    const reply = (status: number, data: unknown, headers?: Record<string, string>) => {
      entry.status = status;
      send(res, status, data, headers);
    };
    try {
      if (url.pathname === '/oauth/info' && req.method === 'GET') {
        return reply(200, { authorizeEndpoint: `http://${req.headers.host}/oauth/authorize` });
      }
      if (url.pathname === '/oauth/authorize' && req.method === 'GET') {
        const q = url.searchParams;
        const redirect = q.get('redirect_uri') ?? '';
        if (q.get('client_id') !== oauthClient || !/^http:\/\/localhost:\d+\/callback$/.test(redirect)) return reply(400, { error: 'invalid_client' });
        if (q.get('code_challenge_method') !== 'S256' || !q.get('code_challenge')) return reply(400, { error: 'pkce_required' });
        const target = new URL(redirect);
        target.searchParams.set('state', q.get('state') ?? '');
        if (opts.denyLogin) target.searchParams.set('error', 'access_denied');
        else {
          const code = `code-${codes.size + 1}`;
          codes.set(code, { challenge: q.get('code_challenge')!, redirect, client: q.get('client_id')! });
          target.searchParams.set('code', code);
        }
        entry.status = 302;
        res.writeHead(302, { location: target.toString() });
        res.end();
        return;
      }
      if (url.pathname === '/oauth/token' && req.method === 'POST' && new URLSearchParams(raw).get('grant_type') !== 'client_credentials') {
        const form = new URLSearchParams(raw);
        const issue = () => {
          const payload = Buffer.from(JSON.stringify({ user_name: 'alice', tenant_id: 't1' })).toString('base64url');
          const token = `h.${payload}.s${++state.tokensIssued}`;
          tokens.add(token);
          const refresh = `refresh-${state.tokensIssued}`;
          refreshTokens.add(refresh);
          return reply(200, { access_token: token, refresh_token: refresh, token_type: 'bearer', expires_in: opts.signInTokenSeconds ?? 749 });
        };
        if (form.get('grant_type') === 'authorization_code') {
          const c = codes.get(form.get('code') ?? '');
          codes.delete(form.get('code') ?? '');
          const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
          if (!c || c.redirect !== form.get('redirect_uri') || c.client !== form.get('client_id') || c.challenge !== challenge) {
            return reply(400, { error: 'invalid_grant', error_description: 'Invalid authorization code' });
          }
          return issue();
        }
        if (form.get('grant_type') === 'refresh_token') {
          if (!refreshTokens.delete(form.get('refresh_token') ?? '') || form.get('client_id') !== oauthClient) return reply(400, { error: 'invalid_grant' });
          signIn.refreshed++;
          return issue();
        }
        return reply(400, { error: 'unsupported_grant_type' });
      }
      if (url.pathname === '/oauth/token' && req.method === 'POST') {
        const form = new URLSearchParams(raw);
        if (form.get('grant_type') !== 'client_credentials' || form.get('client_id') !== clientId || form.get('client_secret') !== clientSecret) {
          return reply(401, { error: 'invalid_client' });
        }
        const token = `tok-${++state.tokensIssued}`;
        tokens.add(token);
        return reply(200, { access_token: token, token_type: 'bearer', expires_in: 749 });
      }
      const auth = req.headers['authorization'] ?? '';
      const token = auth.replace(/^Bearer\s+/i, '');
      if (!tokens.has(token)) return reply(401, { error: 'unauthorized' });
      if (!expired) {
        expired = true;
        tokens.delete(token);
        return reply(401, { error: 'expired' });
      }
      // NERM (same token as ISC), under /nerm: GET only, like a read-only token would see it.
      if (url.pathname.startsWith('/nerm/')) {
        if (req.method !== 'GET') return reply(403, { error: 'read-only token' });
        const key = url.pathname.slice(6).replace(/^profile_types\/[^/]+\//, '');
        const items = (NERM_DATA as Record<string, unknown[]>)[key];
        if (!items) return reply(404, { error: 'not found' });
        const off = Number(url.searchParams.get('offset') ?? 0);
        const lim = Number(url.searchParams.get('limit') ?? 100);
        return reply(200, { [key]: items.slice(off, off + lim), _metadata: { total: items.length, limit: lim, offset: off } });
      }
      const n = (hits.get(url.pathname) ?? 0) + 1;
      hits.set(url.pathname, n);
      if (opts.rateLimitFirst && n <= opts.rateLimitFirst) return reply(429, { message: ' Rate Limit Exceeded ' }, { 'retry-after': '2' });

      const limit = Number(url.searchParams.get('limit') ?? 250);
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const filters = url.searchParams.get('filters') ?? undefined;
      const list = (all: Record<string, unknown>[], o: { ignoreOffset?: boolean; ignoreFilters?: boolean } = {}) => {
        if (limit > 250) return reply(400, { messages: [{ text: 'limit must be at most 250' }] });
        const matched = o.ignoreFilters ? all : all.filter((d) => matchFilter(d, filters));
        const start = o.ignoreOffset ? 0 : offset;
        const headers: Record<string, string> = url.searchParams.get('count') === 'true' ? { 'x-total-count': String(matched.length) } : {};
        return reply(200, matched.slice(start, start + limit), headers);
      };

      // SP-Config export of cloud rules: the job is in progress on the first status read, then complete.
      if (url.pathname === '/sp-config/v1/export' && req.method === 'POST') {
        SP_CONFIG.started.push(JSON.parse(raw || '{}'));
        SP_CONFIG.polls = 0;
        return reply(202, { jobId: 'exp-1', status: 'NOT_STARTED', type: 'EXPORT' });
      }
      if (url.pathname === '/sp-config/v1/export/exp-1') return reply(200, { jobId: 'exp-1', type: 'EXPORT', status: SP_CONFIG.polls++ ? 'COMPLETE' : 'IN_PROGRESS' });
      if (url.pathname === '/sp-config/v1/export/exp-1/download') return reply(200, { version: 1, tenant: 'acme', objects: SP_CONFIG.rules.map((r) => ({ version: 1, self: { type: 'RULE', id: r.id, name: r.name }, object: r, jwsHeader: 'h', jwsSignature: 'sig-' + r.id })) });
      const diag = /^\/sources\/v1\/([^/]+)\/connector\/(check-connection|ping-cluster|peek-resource-objects)$/.exec(url.pathname);
      if (diag && req.method === 'POST') {
        if (diag[2] === 'peek-resource-objects') {
          const b = JSON.parse(raw || '{}') as { maxCount?: number };
          entry.body = b;
          return reply(200, { id: diag[1], name: 'Active Directory', objectCount: 1, elapsedMillis: 120, resourceObjects: [{ identity: 'CN=Alice Ng', name: 'alice', objectType: 'account', attributes: { sAMAccountName: 'alice', userPassword: 'x' } }].slice(0, b.maxCount ?? 10) });
        }
        return reply(200, { id: diag[1], name: 'Active Directory', status: 'SUCCESS', elapsedMillis: 840, details: {} });
      }
      if (url.pathname === '/search/v1' && req.method === 'POST') {
        const body = JSON.parse(raw) as { indices: string[]; query?: { query?: string }; sort?: string[]; searchAfter?: string[] };
        entry.body = body;
        if (limit > 10_000) return reply(400, { messages: [{ text: 'limit must be at most 10000' }] });
        const index = body.indices?.[0] ?? '';
        const all = index === 'identities' && showcase ? showcase : (SEARCH_INDEXES[index] ?? []);
        const docs = all.filter((d) => matchQuery(d, body.query?.query ?? '*'));
        const sorted = [...docs].sort((a, b) => String(a['id']).localeCompare(String(b['id'])));
        let start = 0;
        if (body.searchAfter?.[0] !== undefined) start = sorted.findIndex((d) => String(d['id']) > body.searchAfter![0]!);
        if (start < 0) start = sorted.length;
        if (!body.searchAfter && offset + limit > 10_000) return reply(400, { messages: [{ text: 'result window is too large' }] });
        // queryResultFilter.includes: only the named fields come back, as in ISC.
        const inc = (body as { queryResultFilter?: { includes?: string[] } }).queryResultFilter?.includes;
        const only = (d: Record<string, unknown>): Record<string, unknown> => {
          if (!inc?.length) return d;
          const out: Record<string, unknown> = {};
          for (const path of inc) {
            const [top, ...rest] = path.split('.');
            if (!(top! in d)) continue;
            if (!rest.length || typeof d[top!] !== 'object' || d[top!] === null || Array.isArray(d[top!])) out[top!] = d[top!];
            else {
              const sub = (out[top!] ?? {}) as Record<string, unknown>;
              const v = rest.reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], d[top!]);
              if (v !== undefined) rest.reduce<Record<string, unknown>>((o, k, i) => (i === rest.length - 1 ? ((o[k] = v), o) : ((o[k] ??= {}) as Record<string, unknown>)), sub);
              if (out[top!] === undefined || typeof out[top!] === 'object') out[top!] = sub;
            }
          }
          return out;
        };
        if (opts.searchLimitBytes) {
          const size = JSON.stringify(sorted.slice(start + (body.searchAfter ? 0 : offset), start + (body.searchAfter ? 0 : offset) + limit).map(only)).length;
          if (size > opts.searchLimitBytes) return reply(413, { messages: [{ text: 'The result of this search request exceeds the size limit. Adjust the parameters of your request to reduce the size of your result.' }] });
        }
        const countHeader: Record<string, string> = url.searchParams.get('count') === 'true' ? { 'x-total-count': String(docs.length) } : {};
        entry.status = 200;
        res.writeHead(200, { 'content-type': 'application/json', ...countHeader });
        res.end(JSON.stringify(sorted.slice(start + (body.searchAfter ? 0 : offset), start + (body.searchAfter ? 0 : offset) + limit).map(only)));
        return;
      }
      if (req.method !== 'GET') return reply(405, { error: 'method not allowed' });
      switch (url.pathname) {
        case '/sources/v1':
          return list(SOURCES as Record<string, unknown>[]);
        case '/accounts/v1': {
          // "identityId in (...)": the people's own accounts, with attributes (transform lab).
          const ids = /^identityId in \((.*)\)$/.exec(url.searchParams.get('filters') ?? '');
          if (ids) {
            const want = new Set([...ids[1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!));
            const docs = (SEARCH_INDEXES['identities'] as Record<string, unknown>[])
              .filter((i) => want.has(String(i['id'])))
              .flatMap((i) => ((i['accounts'] ?? []) as Record<string, unknown>[]).map((a) => ({ ...a, identityId: i['id'], sourceId: (a['source'] as { id: string }).id, sourceName: (a['source'] as { name: string }).name, nativeIdentity: a['accountId'], attributes: LAB_ACCOUNT_ATTRIBUTES[String(a['id'])] ?? ((a['source'] as { name: string }).name === 'Workday' && i['email'] ? { EMAIL: i['email'] } : {}) })));
            return list(docs);
          }
        }
        // falls through
        case '/accounts/v1#all':
          if (opts.noDisabledFilter && /\bdisabled\b/.test(filters ?? '')) return reply(400, { messages: [{ text: 'Invalid filter property: "disabled"' }] });
          return list([...UNCORRELATED, ...(opts.extraAccounts ?? []), ...CORRELATED_ACCOUNTS] as Record<string, unknown>[], {
            ignoreOffset: opts.repeatPages,
            ignoreFilters: opts.ignoreAccountFilters,
          });
        case '/entitlements/v1':
          return list(ENTITLEMENTS as Record<string, unknown>[]);
        case '/campaigns/v1':
          return list(CAMPAIGNS as Record<string, unknown>[]);
        case '/certifications/v1': {
          const m = /campaign\.id eq "([^"]+)"/.exec(url.searchParams.get('filters') ?? '');
          return list((m ? CERTIFICATIONS.filter((c) => c.campaign.id === m[1]) : CERTIFICATIONS) as Record<string, unknown>[]);
        }
        case '/access-request-status/v1':
          return list(ACCESS_REQUESTS as Record<string, unknown>[]);
        case '/identity-profiles/v1':
          return list(IDENTITY_PROFILES as Record<string, unknown>[]);
        case '/managed-clusters/v1':
          return list(CLUSTERS as Record<string, unknown>[]);
        case '/managed-clients/v1':
          return list(CLIENTS as Record<string, unknown>[]);
        case '/workflows/v1':
          return list((opts.tenantExtras ? [...WORKFLOWS, DEMO_GROUP_WORKFLOW] : WORKFLOWS) as Record<string, unknown>[]);
        case '/transforms/v1':
          return list(TRANSFORMS as Record<string, unknown>[]);
        case '/personal-access-tokens/v1':
          return list((url.searchParams.get('owner-id') === 'me' ? PERSONAL_ACCESS_TOKENS.filter((p) => p.owner.id === 'id-alice') : PERSONAL_ACCESS_TOKENS) as Record<string, unknown>[]);
        case '/oauth-clients/v1':
          return list(OAUTH_CLIENTS as Record<string, unknown>[]);
        case '/connector-rules/v1':
          return list(CONNECTOR_RULES as Record<string, unknown>[]);
        case '/form-definitions/v1':
          return reply(200, FORM_DEFINITIONS);
      }
      if (url.pathname === '/password-policies/v1' && req.headers['x-sailpoint-experimental'] !== 'true') return reply(400, { messages: [{ text: "Experimental Header 'X-SailPoint-Experimental' is missing or invalid." }] });
      const demoCorr = opts.tenantExtras ? /^\/sources\/v1\/([A-Za-z0-9-]+)\/correlation-config$/.exec(url.pathname) : null;
      if (demoCorr && DEMO_CORRELATION[demoCorr[1]!]) return reply(200, DEMO_CORRELATION[demoCorr[1]!]);
      if (/^\/sources\/v1\/[A-Za-z0-9-]+\/correlation-config$/.test(url.pathname)) return reply(200, { id: 'corr-1', name: 'Correlation', attributeAssignments: url.pathname.includes('wd') ? [] : [{ property: 'attribute.uid', value: 'sAMAccountName', operation: 'EQ', ignoreCase: true }] });
      if (/^\/sources\/v1\/[A-Za-z0-9-]+\/schemas$/.test(url.pathname))
        return list([
          { id: 'sch-1', name: 'account', identityAttribute: 'sAMAccountName', displayAttribute: 'displayName', attributes: [{ name: 'sAMAccountName', type: 'STRING' }, { name: 'displayName', type: 'STRING' }, { name: 'mail', type: 'STRING' }, { name: 'memberOf', type: 'STRING', isEntitlement: true, isMultiValued: true }] },
          { id: 'sch-2', name: 'group', identityAttribute: 'distinguishedName', displayAttribute: 'cn', attributes: [{ name: 'distinguishedName', type: 'STRING' }, { name: 'cn', type: 'STRING' }] },
        ]);
      if (url.pathname === '/workflow-library/v1/triggers')
        return list([
          { id: 'idn:identity-created', name: 'Identity Created', type: 'EVENT', description: 'Starts when an identity is created.', inputExample: { identity: { id: '2c9180', name: 'alice.ng', type: 'IDENTITY' }, attributes: { firstname: 'Alice' } }, formFields: [{ name: 'filter.$', helpText: 'Only start when this is true', required: false, type: 'text' }] },
          { id: 'idn:identity-attributes-changed', name: 'Identity Attributes Changed', type: 'EVENT', description: 'Starts when one or more attributes of an identity change.', inputExample: { identity: { id: '2c9180', name: 'alice.ng' }, changes: [{ attribute: 'department', oldValue: 'Sales', newValue: 'Finance' }] }, formFields: [{ name: 'filter.$', helpText: 'Only start when this is true', required: false, type: 'text' }] },
          { id: 'idn:va-cluster-status-change', name: 'VA Cluster Status Change', type: 'EVENT', description: 'Starts when the health of a Virtual Appliance cluster changes.', formFields: [] },
          { id: 'idn:scheduled-trigger', name: 'Scheduled Trigger', type: 'SCHEDULED', description: 'Starts on a schedule.', formFields: [{ name: 'cronString', helpText: 'When to run', required: true, type: 'text' }] },
        ]);
      if (url.pathname === '/workflow-library/v1/actions')
        return list([
          { id: 'sp:get-identity', name: 'Get Identity', type: 'ACTION', description: 'Reads one identity.', formFields: [{ name: 'id.$', helpText: 'The identity to read', required: true, type: 'text' }] },
          { id: 'sp:send-email', name: 'Send Email', type: 'ACTION', description: 'Sends an email.', formFields: [{ name: 'recipientEmailList.$', helpText: 'Who gets it', required: true, type: 'text' }, { name: 'subject', helpText: 'Subject', required: true, type: 'text' }, { name: 'body', helpText: 'Text of the email', required: true, type: 'text' }] },
          { id: 'sp:http', name: 'HTTP Request', type: 'ACTION', description: 'Calls a web address.', formFields: [{ name: 'url', helpText: 'Address', required: true, type: 'text' }, { name: 'method', helpText: 'GET, POST...', required: true, type: 'text' }] },
          { id: 'sp:access:manage', name: 'Manage Access', type: 'ACTION', description: 'Adds or removes access for an identity.', formFields: [{ name: 'requestedFor.$', helpText: 'Who', required: true, type: 'text' }] },
        ]);
      if (url.pathname === '/workflow-library/v1/operators')
        return list([
          { id: 'sp:compare-strings', name: 'Compare Strings', type: 'OPERATOR', description: 'Takes one path or another by comparing two texts.', formFields: [{ name: 'variableA.$', helpText: 'First value', required: true, type: 'text' }, { name: 'variableB', helpText: 'Second value', required: true, type: 'text' }] },
          { id: 'sp:operator-success', name: 'End Step - Success', type: 'OPERATOR', description: 'Ends the workflow successfully.', formFields: [] },
        ]);
      // Like ISC: roles and access profiles cannot be sorted by ID.
      if ((url.pathname === '/roles/v1' || url.pathname === '/access-profiles/v1') && !/^-?(name|created|modified)$/.test(url.searchParams.get('sorters') ?? 'name'))
        return reply(400, { messages: [{ text: `Invalid sort properties: "${url.searchParams.get('sorters')}". Supported properties are "[name, created, modified]"..` }] });
      if (opts.noMachineList && url.pathname === '/machine-accounts/v1') return reply(404, { messages: [{ text: 'The server did not find a current representation for the target resource.' }] });
      if (opts.tenantExtras) {
        if (url.pathname === '/workgroups/v1') return list(DEMO_GROUPS as Record<string, unknown>[]);
        if (url.pathname === '/trigger-subscriptions/v1') return list(DEMO_SUBSCRIPTIONS as Record<string, unknown>[]);
        if (url.pathname === '/access-profiles/v1') return list(DEMO_ACCESS_PROFILES as Record<string, unknown>[]);
      }
      // The demo screen lists the same two roles the search and the role pages know, so every role
      // page agrees. The approval setting of the short list is kept on Finance.
      if (opts.reachShowcase && url.pathname === '/roles/v1') {
        const short = (CONFIG_LISTS['/roles/v1'] ?? [])[0] ?? {};
        return list(Object.values(ROLE_DEFINITIONS).map((r) => (r['id'] === 'r-fin' ? { ...r, accessRequestConfig: short['accessRequestConfig'] } : r)));
      }
      if (opts.tenantExtras) {

        if (url.pathname === '/work-items/v1') return url.searchParams.get('ownerId') ? list(demoWorkItems(url.searchParams.get('ownerId')!), { ignoreFilters: true }) : reply(400, { messages: [{ text: 'ownerId is required for another identity' }] });
        if (url.pathname === '/trigger-invocations/v1/status') return list(demoInvocations());
        const group = /^\/workgroups\/v1\/([A-Za-z0-9-]+)\/(members|connections)$/.exec(url.pathname);
        if (group) return list(((group[2] === 'members' ? DEMO_GROUP_MEMBERS : DEMO_GROUP_CONNECTIONS)[group[1]!] ?? []) as Record<string, unknown>[]);
      }
      if (CONFIG_LISTS[url.pathname]) return list(CONFIG_LISTS[url.pathname]!);
      // Machine account discovery: 404 on a tenant without it, as ISC documents.
      if (url.pathname === '/ai-recommendations/v1/reasons/machine-account-discovery')
        return opts.discovery ? reply(200, [{ id: 'NO_INTERACTIVE_LOGON', message: 'Never used to sign in interactively' }, { id: 'NAME_PATTERN', message: 'Named like other machine accounts.' }]) : reply(404, { messages: [{ text: 'not found' }] });
      const rec = /^\/accounts\/v1\/([^/]+)\/recommendation$/.exec(url.pathname);
      if (rec) {
        if (!opts.discovery) return reply(404, { messages: [{ text: 'not found' }] });
        const acc = [...UNCORRELATED, ...(opts.extraAccounts ?? [])].find((a) => a['id'] === rec[1]) as Record<string, unknown> | undefined;
        return acc?.['suggestMachine'] ? reply(200, { id: `rec-${rec[1]}`, accountId: rec[1], sourceId: acc['sourceId'], isMachine: true, explanation: [{ feature: 'NO_INTERACTIVE_LOGON' }, { feature: 'NAME_PATTERN' }, ...(acc['id'] === 'g2' ? [{ feature: 'high-privilege-grant' }] : [])] }) : reply(200, '');
      }
      const runs = /^\/workflows\/v1\/([^/]+)\/executions$/.exec(url.pathname);
      // Like ISC: pages above a size are refused as "too much data" (EXECUTIONS.maxPage), and with
      // EXECUTIONS.onlyFiltered only the failed-runs filter is accepted.
      if (runs) {
        const limit = Number(url.searchParams.get('limit') ?? 250);
        const filtered = url.searchParams.get('filters') === 'status eq "Failed"';
        if (limit > EXECUTIONS.maxPage || (EXECUTIONS.onlyFiltered && !filtered)) return reply(400, { messages: [{ text: 'execution history query requests too much data; narrow the request and try again' }] });
        if (filtered) {
          const all = (WORKFLOW_RUNS[runs[1]!] ?? []).filter((r) => r.status === 'Failed');
          const off = Number(url.searchParams.get('offset') ?? 0);
          return reply(200, all.slice(off, off + limit));
        }
      }
      if (runs) return list(WORKFLOW_RUNS[runs[1]!] ?? []);
      const hist = /^\/workflow-executions\/v1\/([^/]+)\/history-v2$/.exec(url.pathname);
      if (hist) return WORKFLOW_HISTORY[hist[1]!] ? reply(200, WORKFLOW_HISTORY[hist[1]!]) : reply(404, { messages: [{ text: 'execution archived or not found' }] });
      const lcs = /^\/identity-profiles\/v1\/([^/]+)\/lifecycle-states$/.exec(url.pathname);
      if (lcs) return reply(200, LIFECYCLE_STATES[lcs[1]!] ?? []);
      const pol = /^\/sources\/v1\/([^/]+)\/provisioning-policies$/.exec(url.pathname);
      if (pol) return reply(200, PROVISIONING_POLICIES[pol[1]!] ?? []);
      const srcOne = /^\/sources\/v1\/([^/]+)$/.exec(url.pathname);
      if (srcOne && req.method === 'GET') {
        const one = SOURCE_DETAILS[srcOne[1]!] ?? (opts.tenantExtras ? SOURCES.find((s) => s.id === srcOne[1]) : undefined);
        return one ? reply(200, one) : reply(404, { messages: [{ text: 'not found' }] });
      }
      const role = /^\/roles\/v1\/([^/]+)$/.exec(url.pathname);
      if (role) {
        const one = ROLE_DEFINITIONS[role[1]!] ?? (CONFIG_LISTS['/roles/v1'] ?? []).find((r) => r['id'] === role[1]);
        return one ? reply(200, one) : reply(404, { messages: [{ text: 'role not found' }] });
      }
      if (/^\/entitlements\/v1\/[^/]+\/entitlement-request-config$/.test(url.pathname)) return reply(200, { accessRequestConfig: { approvalSchemes: [{ approverType: 'ENTITLEMENT_OWNER', approverId: null }] }, revocationRequestConfig: { approvalSchemes: [] } });
      if (url.pathname === '/sources/v1/src-ad/attribute-sync-config') return reply(200, { source: { id: 'src-ad', name: 'Active Directory' }, attributes: [{ name: 'email', displayName: 'Email', enabled: true, target: 'mail' }, { name: 'department', displayName: 'Department', enabled: true, target: 'department' }] });
      const m = /^\/certifications\/v1\/([^/]+)\/access-review-items$/.exec(url.pathname);
      if (m) return list((REVIEW_ITEMS[m[1]!] ?? []) as Record<string, unknown>[]);
      return reply(404, { error: 'not found' });
    } catch (e) {
      return reply((e as { status?: number }).status ?? 500, { error: (e as Error).message });
    }
  };

  const server: Server = createServer((req, res) => {
    handler(req, res).catch((e) => send(res, 500, { error: String(e) }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    log,
    get tokensIssued() {
      return state.tokensIssued;
    },
    get refreshes() {
      return signIn.refreshed;
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

/** Accounts only the demo has: named like service accounts, not classified in ISC. */
export const DEMO_EXTRA_ACCOUNTS: Record<string, unknown>[] = [
  { id: 'xa1', name: 'svc_sql', nativeIdentity: 'CN=svc_sql2', sourceId: 'src-ad', sourceName: 'Active Directory', uncorrelated: true, disabled: false, hasEntitlements: true, isMachine: false, suggestMachine: true, created: daysAgo(300) },
  { id: 'xa2', name: 'sql_agent', nativeIdentity: 'CN=sql_agent', sourceId: 'src-ad', sourceName: 'Active Directory', uncorrelated: true, disabled: false, hasEntitlements: true, isMachine: false, suggestMachine: true, created: daysAgo(250) },
  { id: 'xa3', name: 'batch-payroll', nativeIdentity: 'CN=batch-payroll', sourceId: 'src-ad', sourceName: 'Active Directory', uncorrelated: true, disabled: true, hasEntitlements: false, isMachine: false, created: daysAgo(500) },
  { id: 'xa4', name: 'bot-ticketing', nativeIdentity: '005bot', sourceId: 'src-sf', sourceName: 'Salesforce', uncorrelated: true, disabled: false, hasEntitlements: true, isMachine: false, created: daysAgo(120) },
  { id: 'xa5', name: 'api.reports', nativeIdentity: '005api', sourceId: 'src-sf', sourceName: 'Salesforce', uncorrelated: false, identityId: 'id-bob', identity: { id: 'id-bob', name: 'Bob Stone' }, disabled: false, hasEntitlements: true, isMachine: false, created: daysAgo(60) },
];
