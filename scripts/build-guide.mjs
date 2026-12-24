// Builds docs/USER-GUIDE.md from the in-app help (ui/js/23-in-app-guidance.js), the report
// definitions (reports/*.yaml) and the locations and examples below, so the guide always
// matches what the tool shows. Run: npm run guide
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { parse as load } from 'yaml';

const src = readFileSync('ui/js/23-in-app-guidance.js', 'utf8');
const start = src.indexOf('var HELP = {') + 'var HELP = '.length;
const end = src.indexOf('\n  };', start) + 4;
const HELP = new Function(`return ${src.slice(start, end)}`)();
const version = JSON.parse(readFileSync('package.json', 'utf8')).version;

// key -> [where to find it, button to press, an example of what you get]
const AT = {
  home: ['Home (the IS logo at the top left)', 'Any card', 'Click “Preview a role change” to open that page; every card leads to one page of the top menu.'],
  reports: ['Reports', 'Preview or Run report', 'Pick “Terminated identities with active accounts”, press Run report: one row per identity and account, e.g. “Carl Diaz · Active Directory · carl.diaz · enabled”. Download as Excel.'],
  schedules: ['Schedules', 'New schedule', 'Run “Provisioning failures” every weekday at 07:00 and send it to the IAM team’s active ISC identities.'],
  checks: ['Instant check', 'Run all checks', 'A red tile “Provisioning failures: 37 (12 new)” with a link to the rows behind it.'],
  partner: ['All tenants', 'Refresh', 'One row per saved tenant: sources down, failures, stuck requests. Click a number to open that report in that tenant.'],
  'lookup-person': ['Lookup > Identity', 'type a name', 'Search “carl”: his lifecycle state, manager, 4 accounts, 23 access items, last 30 days of provisioning, and one timeline of everything that happened to him.'],
  'lookup-source': ['Lookup > Source', 'click a source', 'Active Directory: healthy, last good aggregation 02:10, 4,812 accounts, 31 uncorrelated, used by 2 identity profiles.'],
  ownership: ['Lookup > Ownership', 'type an owner', 'Everything “Frank Ito” owns: 3 roles, 12 access profiles, 2 sources, 40 entitlements, to hand over before he leaves.'],
  'wn-joiners': ['Warnings > Joiners, movers, leavers > Missed joiners', 'Find missed joiners', '“User 0004: Create Account on Active Directory failed 3 days ago (Constraint violation)”.'],
  movers: ['Warnings > Joiners, movers, leavers > Mover leftovers', 'Find leftovers', '“Dana moved from Sales to Finance 20 days ago and still holds 4 Sales entitlements”.'],
  'wn-leavers': ['Warnings > Joiners, movers, leavers > Missed leavers', 'Find missed leavers', '“Terminated 12 days ago, Salesforce account still enabled”.'],
  'wn-mgrleft': ['Warnings > Joiners, movers, leavers > Manager left', 'Find identities', '“14 active identities report to Moe Park (terminated)”.'],
  'wn-people': ['Warnings > Joiners, movers, leavers > End dates', 'Find end dates', 'Contractors whose end date falls in the next 30 days, and identities past their end date who are still active.'],
  'wn-expiry': ['Warnings > Joiners, movers, leavers > Accounts expiring', 'Find expiring accounts', '“svc-batch · Active Directory · expires 2026-12-05 · in 8 days”. 358 read, 301 set to never expire.'],
  'wn-outside': ['Warnings > Accounts > Changed outside ISC', 'Find changes made outside ISC', '“Sarah.Campbell · disabled, but ISC has sent no disable on record”.'],
  'wn-syncdrift': ['Warnings > Accounts > Attribute sync drift', 'Compare values', '“Ben · email → mail · ISC: ben@x.com · account: old@x.com”.'],
  'wn-multi': ['Warnings > Accounts > Several accounts', 'Find identities with several accounts', '“Ann · Workday (authoritative) · 2 accounts: E1001, E2044”.'],
  'wn-svc': ['Investigate > Non-human identities > Service accounts in detail', 'Check service accounts', '“svc-backup · owner Carl Diaz (terminated) · not used for 200 days”.'],
  'wn-admins': ['Warnings > Accounts > ISC admins', 'Check admins', 'Who holds ORG_ADMIN and other ISC admin levels, which of them left, and admins added since the last look.'],
  'wn-massch': ['Warnings > Provisioning > Mass changes', 'Check for spikes', '“Accounts disabled: 900 on 2026-11-20 (usual 20): spike. Source: Active Directory 880”.'],
  'wn-loops': ['Warnings > Provisioning > Provisioning loops', 'Find loops', '“Pat · AD · Modify · Set title=CFO · sent 14 times in 7 days”.'],
  'wn-aggsafe': ['Warnings > Provisioning > Aggregation safety', 'Check aggregations', '“Workday · delete threshold 100% · a broken read could remove every account in one run”.'],
  'wn-pwfail': ['Warnings > Provisioning > Password failures', 'Find failed password changes', '“ann · Password Change Failed · Salesforce · password does not meet policy”.'],
  'wn-ending': ['Warnings > Requests and reviews > Access ending', 'Find access ending', 'Access with a remove date in the next 30 days, per identity and item.'],
  'wn-stuck': ['Warnings > Requests and reviews > Waiting on leavers', 'Find stuck work', 'Approvals and reviews assigned to identities who have left.'],
  'wn-corr': ['Warnings > Accounts > Uncorrelated account diagnosis', 'Diagnose accounts', '“ALICE.NG · Email = Alice@Example.com · close, but not equal · Alice Ng · the difference is upper and lower case”.'],
  'wn-tasks': ['Warnings > Requests and reviews > Manual tasks', 'Read tasks', '“Create account on HR Extract · for Eve Ward · waiting on Alice Ng · open 41 days”.'],
  'wn-groupappr': ['Warnings > Requests and reviews > Group approvals', 'Check group approvers', '“VPN for Eve · waiting 9 days on Ops · 0 of 2 members active: nobody can approve”.'],
  'wn-reminders': ['Warnings > Requests and reviews > Review deadlines', 'Find deadlines', 'Certifications due in the next days with decisions still open, per reviewer.'],
  'wn-revokes': ['Warnings > Requests and reviews > Revokes not done', 'Check revokes', '“Carl Diaz · VPN Users · revoked in Q3 review, signed off 20 days ago · still held”.'],
  'logs-ccg': ['Logs > Connector log (ccg.log)', 'Read the log', '“ERROR · Active Directory · Aggregate · 412 times · javax.naming.CommunicationException: dc01.acme.com:636 · first 02:10, last 03:55”.'],
  'logs-isc': ['Logs > What ISC recorded', 'Read what ISC recorded', '“2026-11-26 02:14 · Workday · Aggregation · FAILED · Aggregate Source Account Failed”.'],
  'wn-privgain': ['Warnings > Threat signals > Privileged access gained', 'Find new privileged access', '“Pat Lee · Domain Admins · Active Directory · direct · No ISC record”.'],
  'wn-outacct': ['Warnings > Threat signals > Accounts created outside ISC', 'Find accounts created outside ISC', '“svc-backup2 · Active Directory · appeared 2026-11-24 · nobody (uncorrelated) · already has access”.'],
  'wn-sensitive': ['Health > What changed > Sensitive changes', 'Find sensitive changes', '“high · Source · Active Directory · deleteThreshold: 10 → 100 · who: ann.admin”.'],
  'wn-risk': ['Warnings > Threat signals > Risk by identity', 'Add up the signals', '“Pat Lee · score 13 · 3 screens · Sign-in: signed in after 6 failures | Self-approval: VPN Admins | Access spike: 48 items”.'],
  'wn-upcoming': ['Warnings > Joiners, movers, leavers > Coming up', 'Show who is coming up', '“2026-12-01 · Ends · Sam Roe · Employees · active · To check: leaver state leaves accounts on”.'],
  'wn-stuckreq': ['Investigate > Request > Stuck requests', 'Find stuck requests', '“VPN Users for Kim · running 3.2 days · Provisioning for 3 days · waiting for the change to be made on the application”.'],
  'wn-signins': ['Warnings > Threat signals > Sign-in signals', 'Read sign-ins', '“ann · 42 failed sign-ins on 2026-11-19 · signed in after 5 or more failures the same day”.'],
  'wn-selfappr': ['Warnings > Threat signals > Self-approvals', 'Find self-approvals', '“Domain Admins for Dan, requested by Dan, approved by Dan · approved their own access”.'],
  'wn-adminact': ['Health > What changed > Who changed what', 'Read admin activity', '“Carl Diaz (terminated) · 6 changes to sources · last 2026-11-18”.'],
  'wn-spikes': ['Warnings > Threat signals > Access spikes', 'Find access spikes', '“Pat · 2026-11-19 · 48 access items added on Active Directory · requested by Pat”.'],
  'wn-lcset': ['Warnings > Tenant health > Lifecycle settings', 'Read lifecycle states', '“Employees · Terminated · turns off Active Directory · Accounts stay on for: Salesforce, ServiceNow”.'],
  'wn-govgroups': ['Warnings > Tenant health > Governance groups', 'Check governance groups', '“App Approvers · 0 of 3 members active · used in 12 places”.'],
  'wn-catalog': ['Warnings > Tenant health > Access catalog', 'Check the catalog', 'Access items with no owner, no description, or that nobody holds.'],
  'wn-growth': ['Warnings > Tenant health > Identity count', 'Read the count', 'Identities per lifecycle state over time, against your licence limit.'],
  'wn-quality': ['Warnings > Tenant health > Identity data', 'Check identity data', 'Identities missing a manager, email or department; duplicates by email.'],
  certs: ['Audit > Certifications > Certifications', 'Read campaigns', 'Per campaign: progress, reviewers behind, and reviewers who approved everything within minutes.'],
  coverage: ['Audit > Certifications > Review coverage', 'Check coverage', 'Access that no campaign of the last year has reviewed.'],
  reassigned: ['Audit > Certifications > Reassigned reviews', 'Find reassigned reviews', '“Mgr review · from Bob to Megan · reason: on leave · 3 of 9 decided”.'],
  sod: ['Audit > Certifications > Separation of duties', 'Check rules', '“Create vendor + Approve payment: 3 identities hold both”.'],
  exceptions: ['Audit > Certifications > Exceptions', 'Add an exception', 'A register of accepted findings with owner, reason and expiry, kept on this computer.'],
  outliers: ['Audit > Who has what > Access outliers', 'Find outliers', 'Identities holding far more access than others with the same department and title.'],
  outmodel: ['Access Model > Access outside roles', 'Find direct access', '“Domain Admins · 6 holders · 5 directly (83%)”, then the identities behind it.'],
  entreach: ['Access Model > What is in every role > Who has an entitlement', 'Pick a source and an entitlement, then Show who has it', '"VPN Users: 2 roles contain it, 1 access profile contains it"; "Dana Fox · Operations"; "Eve Park · Assigned directly".'],
  apcontents: ['Access Model > What is in every access profile', 'Read access profiles', '“VPN · Active Directory · Domain Users · also in Standard employee”; “Old sales portal · empty: grants nothing”.'],
  composition: ['Access Model > What is in every role', 'Read every role', '“Sales · Olga · by criteria · VPN · vpn-users · Active Directory”.'],
  adminaccts: ['Audit > Who has what > Admin accounts', 'Find admin accounts', 'Privileged accounts per source, with owner and last sign-in.'],
  owners: ['Audit > Who has what > Entitlement owners', 'Read owners', '“Sam Lee · 14 entitlements · 320 holders”; filter by owner and download their list.'],
  trail: ['Investigate > Request > Request trail', 'Build the trail', '“VPN Users for Eve, requested by Dana · 1. Frank approved ‘ok for 90 days’ · 2. Ida approved · completed”. Also how fast each approver decides.'],
  chain: ['Investigate > Request > Who approves what', 'Read approval settings', '“VPN · 1. Manager of the identity · 2. Governance group: IAM Team · revoke: Owner”.'],
  speed: ['Audit > Speed and history > Provisioning speed', 'Measure', 'Median and slowest time to provision per source.'],
  leavertimes: ['Audit > Speed and history > Leaver removal times', 'Time the leavers', '“Moe Park · lifecycle change 09:02 · slowest removal 5 h · Salesforce still enabled · late”.'],
  attrhist: ['Audit > Speed and history > Attribute changes', 'Look now', '“Ann · title · Clerk → Boss · seen 2026-11-21”.'],
  changes: ['Health > What changed > Setup history and drift', 'Take a snapshot / Compare', 'What changed in the tenant configuration since the last snapshot: roles, access profiles, sources, transforms, rules, workflows.'],
  evidence: ['Audit > Evidence pack', 'Build the pack', 'One zip of the reports auditors ask for, with a cover sheet.'],
  tenant: ['Tenant (Overview, Virtual Appliances, Workflows, Transforms, API credentials, Compare tenants)', 'open a tab', 'Virtual appliance cluster “prod-va”: 2 of 2 healthy; 3 workflows failed this week; 12 transforms not used anywhere.'],
  'build-cmap': ['Tenant > Credential map', 'Build the map', 'Which API client or token is used where, and which belong to identities who left. Never shows a secret.'],
  groupuse: ['Tenant > Governance groups', 'Read governance groups', '“Finance Approvers · 0 of 2 active · used in 4 places · Access profile Finance Apps: reviews access requests”.'],
  triggers: ['Tenant > Event triggers', 'Read deliveries', '“Leaver webhook · Identity attributes changed · web address · 0 delivered, 14 failed · every delivery failed”.'],
  rules: ['Tenant > Rule usage', 'Find where rules are used', '“BP Rule · connector rule · used by Active Directory”; “Old Rule · not used anywhere”.'],
  'build-health': ['Tenant > Workflows', 'Read workflow health', 'Per workflow: runs, failures, trend, trigger and owner.'],
  'build-impact': ['Tenant > Transforms', 'pick a transform', 'Where the transform is used and how many identities a change would touch.'],
  'build-tlab': ['Build & test > Transform lab', 'Run', 'Paste a transform and sample values, see the result for each step without touching the tenant.'],
  'build-policy': ['Build & test > Account create preview', 'Preview', 'What a create-account policy would produce for a chosen identity.'],
  'build-wlab': ['Build & test > Workflow lab', 'Run', 'Walk a workflow definition with sample input and see which branch it takes.'],
  roles: ['Access Model > Compare roles', 'Compare', 'What two or more roles share and where they differ.'],
  'build-roles': ['Access Model > Role change preview', 'Preview', '“Changing the criteria adds 12 identities and removes 3”.'],
  mining: ['Access Model > Role mining', 'Find', 'Groups of identities who share the same access and could become a role.'],
  'build-drift': ['Health > What changed > Setup history and drift (drift)', 'Check drift', 'What differs from the saved baseline of the tenant.'],
  monthly: ['Insights > Monthly report', 'Build', 'One page of the month: joiners, leavers, requests, failures, review progress.'],
  reclaim: ['Insights > License reclaim', 'Find', 'Accounts not used for 90 days on licensed applications, with the saving.'],
  requests: ['Insights > Access requests', 'Read', 'Most requested items, slowest approvals, and what gets rejected.'],
  'nerm-overview': ['Non-employees > End dates and sponsors', 'Check non-employees', '“Vera Vendor · end date 2026-11-01 · 26 days ago · still active”; “Tom Temp · sponsor Carl Diaz has left”.'],
  'nerm-sync': ['Non-employees > NERM vs ISC', 'Compare with ISC', '“Gone Identity · Terminated in NERM but active in ISC”.'],
  'nerm-sessions': ['Non-employees > Waiting workflows', 'Find waiting sessions', '“Onboard contractor · pending approval · 12 days”.'],
  'nerm-risk': ['Non-employees > High risk', 'Read risk', 'Profiles at the highest NERM risk level, active ones first.'],
  'nerm-users': ['Non-employees > Portal users who left', 'Check portal users', '“Carl Diaz · active in NERM · terminated in ISC”.'],
  'x-identity': ['Investigate > Identity or source', 'find an identity, then Incident pack or Leaver proof', '“1 account is still enabled: carl on Active Directory”.'],
  'x-amap': ['Investigate > Access map', 'search for an identity, an entitlement or pick a source', '“Carl Diaz: 3 entitlements, 1 privileged, 2 direct”.'],
  'x-nonhuman': ['Investigate > Non-human identities', 'Read them (choose sources first to also find unclassified accounts)', '“2 classified in ISC, 3 found and not classified: 2 suggested by ISC, 2 named like one, 1 both”.'],
  'x-rolelook': ['Access Model > Role or access lookup', 'pick a role, then a question', '“Dana does not meet the rules: lifecycle state is inactive”.'],
  'x-sample': ['Audit > Sample workbench', 'Draw sample', '“Sample 877118: 25 of 412 leavers, 23 passed, 2 need explaining”.'],
  'x-campaign': ['Go-Live Readiness > Campaign preview', 'Preview', '“2,604 identities, 41,200 access items, 180 reviewers, 12 identities without a manager”.'],
  'x-signoff': ['Go-Live Readiness > Compare and sign off', 'connect the other tenant, compare, then Make sign-off sheet', '“9 of 11 differences reviewed”.'],
  'x-golive': ['Go-Live Readiness > Go-live checklist', 'Run the checklist', '“7 of 10 checks pass; 3 roles have no owner”.'],
  'x-apis': ['Go-Live Readiness > Deprecated APIs', 'Check', '“Workflow Leaver notification calls a deprecated API”.'],
  'x-statements': ['Reports > Owner statements', 'Read owners, then Make statement', '“Frank Ito owns 3 roles and 2 sources; 31 accounts are not linked to an identity”.'],
  'x-devmake': ['Developer > Builders', 'pick a tab, fill the form and press **Copy JSON** or **Copy code**', 'A transform that builds an email address from first and last name.'],
  'x-devws': ['Developer > Web Services helper', 'paste a sample response', 'Root path $.data and the mapping line “profileEmail = profile.email”.'],
  'x-devsource': ['Developer > Connector review', 'Review', '“No matching rule is set, so every account stays unlinked.”'],
  'x-devexplain': ['Developer > Explain this', 'Explain', '“Writes mail from HR in lower case.”'],
  'x-devtry': ['Developer > Testers', 'type a pattern, or press **Count** for a search query', '“2,601 found”.'],
  'x-docs': ['Tenant > Architecture document', 'Create document', 'A PDF or Word file with a flow chart for joiners, movers and leavers.'],
};
const ORDER = [
  ['Reports and schedules', ['reports', 'schedules']],
  ['Instant check and All tenants', ['checks', 'partner']],
  ['Investigate', ['lookup-person', 'x-identity', 'lookup-source', 'ownership', 'wn-stuckreq', 'trail', 'chain', 'x-amap', 'x-nonhuman', 'wn-svc']],
  ['Warnings: joiners, movers, leavers', ['wn-upcoming', 'wn-joiners', 'movers', 'wn-leavers', 'wn-mgrleft', 'wn-people', 'wn-expiry']],
  ['Warnings: accounts', ['wn-outside', 'wn-corr', 'wn-syncdrift', 'wn-multi', 'wn-admins']],
  ['Warnings: provisioning', ['wn-massch', 'wn-loops', 'wn-aggsafe', 'wn-pwfail']],
  ['Warnings: requests and reviews', ['wn-ending', 'wn-stuck', 'wn-groupappr', 'wn-tasks', 'wn-reminders', 'wn-revokes']],
  ['Warnings: threat signals', ['wn-risk', 'wn-privgain', 'wn-outacct', 'wn-signins', 'wn-selfappr', 'wn-spikes']],
  ['Logs', ['logs-ccg', 'logs-isc']],
  ['Warnings: tenant health', ['wn-lcset', 'wn-govgroups', 'wn-catalog', 'wn-growth', 'wn-quality']],
  ['Audit: reviews', ['certs', 'coverage', 'reassigned', 'sod', 'exceptions']],
  ['Audit: who has what', ['outliers', 'adminaccts', 'owners']],
  ['Audit: samples', ['x-sample']],
  ['Audit: speed and history', ['speed', 'leavertimes', 'attrhist']],
  ['Health: what changed', ['wn-adminact', 'wn-sensitive', 'changes', 'build-drift']],
  ['Audit: evidence', ['evidence']],
  ['Go-Live Readiness', ['x-golive', 'x-signoff', 'x-campaign', 'x-apis']],
  ['Tenant', ['x-docs', 'tenant', 'build-health', 'build-impact', 'build-cmap', 'rules', 'groupuse', 'triggers']],
  ['Developer toolkit', ['build-tlab', 'build-policy', 'build-wlab', 'x-devmake', 'x-devws', 'x-devsource', 'x-devexplain', 'x-devtry']],
  ['Access Model', ['roles', 'x-rolelook', 'composition', 'apcontents', 'entreach', 'outmodel', 'build-roles', 'mining']],
  ['Insights and owner statements', ['monthly', 'reclaim', 'requests', 'x-statements']],
  ['Non-employees (NERM)', ['nerm-overview', 'nerm-sync', 'nerm-sessions', 'nerm-risk', 'nerm-users']],
];

const missing = Object.keys(HELP).filter((k) => !AT[k]);
const unknown = Object.keys(AT).filter((k) => !HELP[k]);
if (missing.length || unknown.length) throw new Error(`guide out of step with the in-app help. No location for: ${missing.join(', ') || '-'}. No help for: ${unknown.join(', ') || '-'}`);

const anchor = (s) => s.toLowerCase().replace(/[^a-z0-9 -]/g, '').replace(/ /g, '-');
// Screenshots shown under a section heading. All taken on the demo tenant.
const PICTURES = {
  'Instant check and All tenants': [['instant-check', 'Instant check'], ['retries', 'Provisioning errors: what has not succeeded yet, and what went through on a later try']],
  Investigate: [['access-map', 'Access map of one identity'], ['non-human', 'Non-human identities']],
  'Developer toolkit': [['workflow-run', 'A real workflow run, step by step']],
  Tenant: [['governance-groups', 'Governance groups: where each one is used'], ['event-triggers', 'Event triggers: deliveries per day and the errors ISC recorded']],
  'Warnings: requests and reviews': [['manual-tasks', 'Open manual tasks']],
  'Warnings: accounts': [['account-diagnosis', 'Uncorrelated account diagnosis']],
  'Access Model': [['access-profiles', 'What is in every access profile'], ['who-has-entitlement', 'Who has an entitlement, and through which role']],
};

let out = `# IdentityScope user guide

Version ${version}. This guide lists every screen and report, where to find it, how to run it, an
example of what you get, how to read it and what to do next. It is built from the same help text
the tool shows under **? Help**, so it matches what you see.

IdentityScope only reads from Identity Security Cloud. It never changes anything in your tenant.

## Contents

- [Getting started](#getting-started)
- [How every screen works](#how-every-screen-works)
${ORDER.map(([g]) => `- [${g}](#${anchor(g)})`).join('\n')}
- [Ready-made reports](#ready-made-reports)
- [If something shows nothing](#if-something-shows-nothing)

## Getting started

1. **Start it.** Windows: unzip and double-click \`IdentityScope.exe\`. Node.js edition: \`node bin/identityscope.js ui\`. Your browser opens the local page; nothing is installed and nothing leaves your computer except calls to your own tenant.
   - **Windows says "Windows protected your PC".** This is expected: the exe is not code-signed, so SmartScreen shows "Unknown publisher". It is not a virus warning. First check the download is the original: in PowerShell run \`Get-FileHash IdentityScope-<version>-windows.zip -Algorithm SHA256\` and compare the result with that file's line in \`SHA256SUMS.txt\`. If they match, click **More info**, then **Run anyway**.
   - **Your company blocks unknown exe files.** Use the Node.js edition (\`IdentityScope-<version>-node.zip\`): the same program for an installed Node.js 22 or later, with no exe.
2. **Create a sign-in in ISC.** In ISC, create a personal access token (Preferences > Personal Access Tokens) or an API client with the read scopes listed under *Permissions* in the README. An org admin's token sees everything; a narrower one sees less and the tool tells you what it could not read.
3. **Connect.** Enter the tenant address (for example \`acme.api.identitynow.com\`), the client ID and the client secret. The secret is kept only in memory, or in an encrypted file only you can read if you tick *Remember*.
4. **Run the health check.** Press **Health check** at the top right. It tells you which features your sign-in can use.
5. **Find anything.** Press **Ctrl+K** and type what you are looking for, for example "who approved" or "unused rules".

## How every screen works

1. Open the section from the bar at the top, then the page in the row under it, then the tab (the path is given with each feature below).
2. Set the options next to the button (period, source, attribute).
3. Press the blue button. A progress line shows what is being read. Large tenants take longer; you can open other tabs meanwhile.
4. Read the numbers at the top, then the table. Yellow notes say what the result is based on and what was left out.
5. Type in **Filter** to narrow the table. **Excel**, **CSV** and **HTML** download everything, not only what is shown.
6. Press **? Help** on any screen for the same explanation you find here.

`;
for (const [group, keys] of ORDER) {
  out += `## ${group}\n\n`;
  for (const [file, caption] of PICTURES[group] ?? []) out += `![${caption}](images/${file}.jpg)\n\n*${caption} (demo tenant, made-up data)*\n\n`;
  for (const k of keys) {
    const h = HELP[k];
    const [where0, button, example] = AT[k];
    const where = where0.replace(/^Warnings/, 'Health > Warnings').replace(/^Lookup/, 'Investigate > Identity or source').replace(/^Tenant >(?! Architecture)/, 'Tenant > Overview >').replace(/^Build & test/, 'Developer > Test lab').replace(/^Role tools/, 'Changes > Roles').replace(/^Insights/, 'Reports > Insights').replace(/^Non-employees/, 'Tenant > Non-employees').replace(/^Schedules/, 'Reports > Schedules').replace(/^Instant check/, 'Health > Instant check').replace(/^Logs/, 'Health > Logs');
    out += `### ${h.title}\n\n${h.what}\n\n`;
    out += `- **Where:** ${where}\n- **Run it:** ${/^[a-z]/.test(button) ? button[0].toUpperCase() + button.slice(1) : `press **${button}**`}\n- **Example:** ${example}\n`;
    if (h.read?.length) out += `- **How to read it:**\n${h.read.map((x) => `  - ${x}`).join('\n')}\n`;
    if (h.act?.length) out += `- **What to do next:**\n${h.act.map((x) => `  - ${x}`).join('\n')}\n`;
    if (h.perms) out += `- **Needs:** ${h.perms}\n`;
    out += '\n';
  }
}
const reports = readdirSync('reports').filter((f) => f.endsWith('.yaml')).map((f) => load(readFileSync(`reports/${f}`, 'utf8')));
const cats = [...new Set(reports.map((r) => r.category))].sort();
out += `## Ready-made reports

${reports.length} reports under **Reports**. To run one: pick it in the list, fill in its options, press **Preview** (first 500 records) or **Run report** (everything), then download. Any of them can be scheduled under **Schedules** and sent to active ISC identities. You can also build your own with **New report**.

`;
for (const c of cats) {
  out += `### ${c}\n\n| Report | What it lists | Options |\n|---|---|---|\n`;
  for (const r of reports.filter((x) => x.category === c).sort((a, b) => a.name.localeCompare(b.name))) {
    const opts = Object.entries(r.params ?? {}).map(([, p]) => `${String(p.description ?? '').replace(/\|/g, '/')}${p.default !== undefined ? ` (default ${p.default})` : ''}`).join('; ') || 'none';
    out += `| ${r.name} | ${String(r.description).replace(/\s+/g, ' ').replace(/\|/g, '/').trim()} | ${opts} |\n`;
  }
  out += '\n';
}
out += `## If something shows nothing

- **Zero rows and a yellow note about permission:** the sign-in lacks a scope. Run **Health check** to see which.
- **Zero rows, no note:** the tenant has nothing of that kind in the period. Widen the period first.
- **"No account has a value in ...":** the attribute name differs on your source; the note suggests names that look right.
- **Non-employees says "no permission":** add the \`nerm:api:read-only\` scope to the token and check the NERM address.
- **A value looks wrong:** open the identity or source in **Lookup** to see the raw data ISC returned, then report it with a screenshot.
`;
// Plain quotes, as typed on a keyboard.
writeFileSync('docs/USER-GUIDE.md', out.replace(/[\u201C\u201D]/g, '"').replace(/\u2019/g, "'"));
console.log(`wrote docs/USER-GUIDE.md: ${Object.keys(AT).length} features, ${reports.length} reports, ${out.split('\n').length} lines`);
