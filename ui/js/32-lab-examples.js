  // ---------- Worked examples for the Transform lab and the Workflow lab ----------
  // Each transform example fills every box: the transform, the input value, identity attributes,
  // accounts and, for references, the other transforms it uses. Values are made up.
  var LAB_HR_ACCOUNT = { source: 'Workday', nativeIdentity: '100234', created: '2024-03-01T09:00:00Z', attributes: { firstName: 'José', lastName: 'García Núñez', department: 'FIN', workerType: 'Employee', startDate: '2025-01-06', email: 'jose.garcia@acme.com' } };
  var LAB_AD_ACCOUNTS = [
    { source: 'Active Directory', nativeIdentity: 'CN=adm_jgarcia,OU=Admins,DC=acme,DC=com', name: 'adm_jgarcia', created: '2024-02-01T09:00:00Z', attributes: { sAMAccountName: 'adm_jgarcia', mail: 'adm_jgarcia@acme.com' } },
    { source: 'Active Directory', nativeIdentity: 'CN=jgarcia,OU=Users,DC=acme,DC=com', name: 'jgarcia', created: '2024-03-02T09:00:00Z', attributes: { sAMAccountName: 'jgarcia', mail: 'jose.garcia@acme.com' } },
  ];
  var LAB_IDENTITY = { firstname: 'José', lastname: 'García Núñez', department: 'Finance', email: 'jose.garcia@acme.com' };
  var CLEAN_NAME = { name: 'Clean Name', type: 'lower', attributes: { input: { type: 'replace', attributes: { regex: '[^A-Za-z]', replacement: '', input: { type: 'decomposeDiacriticalMarks', attributes: {} } } } } };
  var TRANSFORM_EXAMPLES = [
    {
      title: 'Account attribute from one source',
      help: 'accountAttribute reads a value from the identity\'s account on a source. Put the account in the Accounts box: "source" is the source name the transform asks for, "attributes" are the account\'s attributes.',
      transform: { type: 'accountAttribute', attributes: { sourceName: 'Workday', attributeName: 'department' } },
      accounts: [LAB_HR_ACCOUNT],
    },
    {
      title: 'Pick one of several accounts',
      help: 'With more than one account on a source, ISC takes the oldest unless you filter or sort. Here accountFilter skips the admin account. Remove the filter and run again to see the admin account picked instead.',
      transform: { type: 'accountAttribute', attributes: { sourceName: 'Active Directory', attributeName: 'mail', accountFilter: '!(nativeIdentity.startsWith("CN=adm_"))' } },
      accounts: LAB_AD_ACCOUNTS,
    },
    {
      title: 'Use another transform (reference)',
      help: 'A reference runs another transform by name. IdentityScope looks for it first in Other transforms (your drafts), then in the tenant\'s saved transforms, so you can test a change to "Clean Name" before saving it. The trace shows the referenced steps indented.',
      transform: { type: 'reference', attributes: { id: 'Clean Name', input: { type: 'accountAttribute', attributes: { sourceName: 'Workday', attributeName: 'lastName' } } } },
      accounts: [LAB_HR_ACCOUNT],
      drafts: [CLEAN_NAME],
    },
    {
      title: 'Chain of transforms: email from names',
      help: 'Builds an email from first and last name, each cleaned by the "Clean Name" transform, with the domain picked from the department by a second transform, "Email Domain". Change "Clean Name" under Other transforms and run again: every transform that uses it changes too.',
      transform: {
        type: 'static',
        attributes: {
          fn: { type: 'reference', attributes: { id: 'Clean Name', input: { type: 'identityAttribute', attributes: { name: 'firstname' } } } },
          ln: { type: 'reference', attributes: { id: 'Clean Name', input: { type: 'identityAttribute', attributes: { name: 'lastname' } } } },
          domain: { type: 'reference', attributes: { id: 'Email Domain', input: { type: 'identityAttribute', attributes: { name: 'department' } } } },
          value: '$fn.$ln@$domain',
        },
      },
      identity: LAB_IDENTITY,
      drafts: [CLEAN_NAME, { name: 'Email Domain', type: 'lookup', attributes: { table: { Finance: 'acme.com', Research: 'labs.acme.com', default: 'acme.com' } } }],
    },
    {
      title: 'Lifecycle state from HR dates',
      help: 'The classic joiner criteria: "active" from the start date on, "prehire" before. Change startDate in the account to a future date and run again. Dates are compared in GMT, as ISC does.',
      transform: {
        type: 'dateCompare',
        attributes: {
          firstDate: { type: 'dateFormat', attributes: { inputFormat: 'yyyy-MM-dd', outputFormat: 'ISO8601', input: { type: 'accountAttribute', attributes: { sourceName: 'Workday', attributeName: 'startDate' } } } },
          secondDate: 'now',
          operator: 'LTE',
          positiveCondition: 'active',
          negativeCondition: 'prehire',
        },
      },
      accounts: [LAB_HR_ACCOUNT],
    },
    {
      title: 'Lookup table with a default',
      help: 'lookup turns a code into a name. The input value box is what the identity profile mapping passes in; try "RND" and then a code that is not in the table to see the default.',
      transform: { type: 'lookup', attributes: { table: { FIN: 'Finance', RND: 'Research', OPS: 'Operations', default: 'Unknown department' } } },
      implicit: 'FIN',
    },
    {
      title: 'Conditional on an account value',
      help: 'conditional compares two values with "eq" and returns one of two results. The variable $type is defined in the attributes from the HR account.',
      transform: { type: 'conditional', attributes: { type: { type: 'accountAttribute', attributes: { sourceName: 'Workday', attributeName: 'workerType' } }, expression: '$type eq Employee', positiveCondition: 'E', negativeCondition: 'C' } },
      accounts: [LAB_HR_ACCOUNT],
    },
    {
      title: 'First value that exists',
      help: 'firstValid returns the first value that is not empty: here the AD mail, then the HR email, then a fixed text. Empty the Accounts box to see the fallback.',
      transform: { type: 'firstValid', attributes: { values: [
        { type: 'accountAttribute', attributes: { sourceName: 'Active Directory', attributeName: 'mail', accountFilter: '!(nativeIdentity.startsWith("CN=adm_"))' } },
        { type: 'accountAttribute', attributes: { sourceName: 'Workday', attributeName: 'email' } },
        'no-email@acme.com',
      ], ignoreErrors: true } },
      accounts: [LAB_HR_ACCOUNT].concat(LAB_AD_ACCOUNTS),
    },
  ];

  // Workflow examples: a definition, a trigger input in the shape SailPoint documents for that trigger,
  // and outputs to pretend for steps that would call ISC or another system.
  var TRIGGER_SAMPLES = [
    { title: 'Identity Attributes Changed', input: { identity: { type: 'IDENTITY', id: '2c91808568c529c60168cca6f90c1313', name: 'william.wilson' }, changes: [{ attribute: 'cloudLifecycleState', oldValue: 'active', newValue: 'inactive' }, { attribute: 'department', oldValue: 'Sales', newValue: 'Marketing' }] } },
    { title: 'Identity Created', input: { identity: { type: 'IDENTITY', id: '2c91808568c529c60168cca6f90c1313', name: 'william.wilson' }, attributes: { firstname: 'William', lastname: 'Wilson', email: 'william.wilson@acme.com', department: 'Sales', cloudLifecycleState: 'prehire' } } },
    { title: 'Access Request Submitted', input: { accessRequestId: '2c91808b6ef1d43e016efba0ce470904', requestedFor: { type: 'IDENTITY', id: '2c91808568c529c60168cca6f90c1313', name: 'William Wilson' }, requestedItems: [{ id: '2c91808b6ef1d43e016efba0ce470905', name: 'Engineering Access', description: 'Access to engineering database', type: 'ACCESS_PROFILE', operation: 'Add', comment: 'Needed for the project.' }], requestedBy: { type: 'IDENTITY', id: '2c91808568c529c60168cca6f90c1314', name: 'Rob Robertson' } } },
    { title: 'Account Aggregation Completed', input: { source: { type: 'SOURCE', id: '2c9180835d191a86015d28455b4b232a', name: 'HR Source' }, status: 'Error', started: '2026-11-20T22:01:50.474Z', completed: '2026-11-20T22:02:04.090Z', errors: ['Accounts unable to be aggregated.'], warnings: ['Account Skipped'], stats: { scanned: 200, unchanged: 190, changed: 6, added: 4, removed: 3 } } },
    { title: 'Scheduled or external (empty)', input: {} },
  ];
  var WORKFLOW_EXAMPLES = [
    {
      title: 'Leaver: open a ticket when someone becomes inactive',
      help: 'The comparison reads the changed lifecycle state with a JSONPath filter. Change "newValue" in the trigger to "active" and simulate again: the workflow takes the other branch and ends without the ticket.',
      trigger: 0,
      definition: { start: 'Is Leaver', steps: {
        'Is Leaver': { type: 'choice', choiceList: [{ comparator: 'StringEquals', 'variableA.$': '$.trigger.changes[?(@.attribute == "cloudLifecycleState")].newValue', variableB: 'inactive', nextStep: 'Get Identity' }], defaultStep: 'End - Not a leaver' },
        'Get Identity': { actionId: 'sp:get-identity', attributes: { 'id.$': '$.trigger.identity.id' }, nextStep: 'Open Ticket', type: 'action', versionNumber: 2 },
        'Open Ticket': { actionId: 'sp:http', attributes: { method: 'post', url: 'https://acme.service-now.com/api/now/table/incident', authenticationType: 'OAuth', jsonRequestBody: { short_description: 'Leaver: {{$.getIdentity.attributes.displayName}}', manager: '{{$.getIdentity.attributes.manager.name}}' } }, nextStep: 'End - Ticket opened', type: 'action', versionNumber: 3 },
        'End - Ticket opened': { type: 'success' },
        'End - Not a leaver': { type: 'success' },
      } },
      mocks: { 'Get Identity': { id: '2c91808568c529c60168cca6f90c1313', attributes: { displayName: 'William Wilson', manager: { name: 'Rob Robertson' } } } },
    },
    {
      title: 'Joiner: welcome email with a built variable',
      help: 'Define Variable builds a value from the trigger (here the first letter of the first name and the last name). Steps that read ISC, like Get Identity, are pretended with the output in the third box: edit it to try another identity.',
      trigger: 1,
      definition: { start: 'Get Identity', steps: {
        'Get Identity': { actionId: 'sp:get-identity', attributes: { 'id.$': '$.trigger.identity.id' }, nextStep: 'Define Variable', type: 'action', versionNumber: 2 },
        'Define Variable': { actionId: 'sp:define-variable', attributes: { id: 'sp:define-variable', variables: [{ name: 'Login', 'variableA.$': '$.trigger.attributes.firstname', transforms: [{ id: 'sp:transform:substring:string', input: { start: 0, length: 1 } }, { id: 'sp:transform:concatenate:string', input: { 'variableB.$': '$.trigger.attributes.lastname' } }, { id: 'sp:transform:lower:string', input: {} }] }] }, nextStep: 'Has Manager', type: 'Mutation' },
        'Has Manager': { type: 'choice', choiceList: [{ comparator: 'StringEquals', 'variableA.$': '$.getIdentity.attributes.manager.email', variableB: '', nextStep: 'End - No manager' }], defaultStep: 'Send Email' },
        'Send Email': { actionId: 'sp:send-email', attributes: { 'recipientEmailList.$': '$.getIdentity.attributes.manager.email', subject: 'Welcome {{$.trigger.attributes.firstname}}', body: 'Login: {{$.defineVariable.login}}' }, nextStep: 'End', type: 'action', versionNumber: 2 },
        'End': { type: 'success' },
        'End - No manager': { type: 'failure' },
      } },
      mocks: { 'Get Identity': { id: '2c91808568c529c60168cca6f90c1313', attributes: { displayName: 'William Wilson', manager: { name: 'Rob Robertson', email: 'rob.robertson@acme.com' } } } },
    },
    {
      title: 'Loop over every changed attribute',
      help: 'A loop runs its own steps once per item; inside it, the item is $.loop.loopInput. The simulator runs the first five items and shows each one.',
      trigger: 0,
      definition: { start: 'For Each Change', steps: {
        'For Each Change': { actionId: 'sp:loop:iterator', attributes: { 'input.$': '$.trigger.changes', start: 'Is Department', steps: {
          'Is Department': { type: 'choice', choiceList: [{ comparator: 'StringEquals', 'variableA.$': '$.loop.loopInput.attribute', variableB: 'department', nextStep: 'Notify' }], defaultStep: 'Skip' },
          'Notify': { actionId: 'sp:send-email', attributes: { recipientEmailList: ['iam-team@acme.com'], subject: 'Department changed to {{$.loop.loopInput.newValue}}' }, nextStep: 'Done', type: 'action', versionNumber: 2 },
          'Done': { type: 'success' },
          'Skip': { type: 'success' },
        } }, nextStep: 'End', type: 'action', versionNumber: 1 },
        'End': { type: 'success' },
      } },
      mocks: {},
    },
    {
      title: 'Alert when an aggregation fails',
      help: 'Uses the Account Aggregation Completed trigger. Set "status" in the trigger to "Success" and simulate again: no email.',
      trigger: 3,
      definition: { start: 'Failed?', steps: {
        'Failed?': { type: 'choice', choiceList: [{ comparator: 'StringEquals', 'variableA.$': '$.trigger.status', variableB: 'Error', nextStep: 'Alert' }], defaultStep: 'End' },
        'Alert': { actionId: 'sp:send-email', attributes: { recipientEmailList: ['iam-team@acme.com'], subject: 'Aggregation of {{$.trigger.source.name}} failed', body: '{{$.trigger.errors}}' }, nextStep: 'End', type: 'action', versionNumber: 2 },
        'End': { type: 'success' },
      } },
      mocks: {},
    },
  ];
