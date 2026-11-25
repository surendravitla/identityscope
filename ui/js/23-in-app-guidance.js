  // ---------- in-app guidance ----------
  var HELP = {
    reports: { title: 'Reports', what: 'Ready-made reports and the ones you build. Pick a report, fill in its options and press Preview (first 500 records, quick) or Run report (everything).', read: ['"Show: Count by" turns any report into a summary: one row per value with how many.', 'Click a column heading to sort; type in "Filter these rows" to search what is shown.', 'Downloads (Excel, CSV, HTML) always contain every row, also when the screen shows only the first part.'], act: ['Customize makes your own copy you can change with drop-downs.', 'New report: pick what a row is (people, accounts, access...), add filters, choose columns, save.', 'Schedule this report sends it by email or Teams on a schedule.'], perms: 'Depends on the data: search needs sp:search:read; accounts, entitlements and sources need their read permissions. The Health check shows what your sign-in can read.' },
    checks: { title: 'Instant check', what: 'Every daily check in one click. Each tile is green (fine), amber (look at it) or red (act now), based on the limits you set.', read: ['"N new" means rows that were not there at the previous check, so you see what changed since yesterday.', 'The small line is the trend: the value of each past check, kept on this computer.', 'Grey "(last time)" tiles show the previous result until you run the checks again.', '"Could not check" usually means the sign-in or token lacks a permission for that check.'], act: ['Click a tile for the rows behind it, how to fix it and a link to the full report.', 'Limits sets when a check turns amber or red, the period it looks at, or switches it off.', 'Schedules > New schedule > "Instant check" with "only when something is new or got worse" gives a quiet daily alert.'], perms: 'Each check needs read access to its data (search, sources, VA clusters, workflows, campaigns, access requests).' },
    'lookup-person': { title: 'Person lookup', what: 'One person on one page: lifecycle state, manager, every account, all access, the last 30 days of provisioning, access requests and audit events.', read: ['The coloured lines at the top are hints: red needs action (locked account, failed provisioning), amber is worth checking (disabled account, no manager or email).', '"Assigned directly" means the entitlement was given on its own, not through a role or access profile.'], act: ['Use it for "why can’t this person log in" and "why does this person have this access".', 'Open in ISC jumps to the person in the admin console.'], perms: 'Search (identities, account activities, events); access requests need an admin.' },
    'lookup-source': { title: 'Source lookup', what: 'Every source with its connection status and last aggregation; click one for counts, aggregations, errors, configuration and what depends on it.', read: ['"Last successful aggregation" comes from audit events, so it only reaches back as far as ISC keeps them.', '"Used by" lists the identity profiles that read this source; a failing authoritative source affects every identity in that profile.', 'The configuration hides passwords, secrets, keys and encrypted values.'], act: ['Open in ISC goes to the source’s configuration (Admin > Connections > Sources).', 'Connector diagnostics (test connection, ping VA cluster, peek) are off until you turn them on, and ask before every action.'], perms: 'Sources, accounts and entitlements read; diagnostics need source admin rights.' },
    ownership: { title: 'Ownership', what: 'Who owns every source, role, access profile, entitlement, workflow and identity profile, what has no owner, and what is owned by people who left.', read: ['Owners who left or no longer exist cannot approve requests or review access, so those requests and reviews get stuck.', '"Not found" means the owner identity no longer exists.'], act: ['Hand over the objects listed under "Owned by people who left" (Excel download for the handover).', 'Click an owner to see everything they own before they change jobs.'], perms: 'Read access to sources, roles, access profiles, entitlements, workflows and identity profiles.' },
    tenant: { title: 'Tenant', what: 'The size and health of the setup: counts, Virtual Appliances, workflows, transforms, and a comparison with another tenant.', read: ['A dash in the overview means the sign-in or token cannot read that number.', 'Virtual Appliances: anything not NORMAL is listed first. A VA in error stops aggregation and provisioning for its sources.', 'Transforms "not referenced" are not used by an identity profile or another transform; they may still be used in provisioning policies or rules.', 'API credentials: personal access tokens show their expiry date; API clients have none in ISC. "Owner has left" means the owner is inactive or in a leaver lifecycle state; the token keeps working until someone deletes it.'], act: ['API credentials: renew tokens that expire soon before scripts and schedules stop, and delete tokens of people who left after checking with their team.', 'Compare tenants: connect production with a token (kept in memory only) to see what differs from sandbox before you move changes.'], perms: 'idn:remote-client:read, sp:workflow:read, sp:workflow-execution:read, idn:transform:read. API credentials: sp:all-personal-access-tokens:read (or sp:my-personal-access-tokens:read for your own) and sp:oauth-client:read.' },
    partner: { title: 'All tenants (partner overview)', what: 'The instant check of every customer tenant you look after, side by side.', read: ['Each row is one customer tenant; each column one check. Green is OK, amber needs a look, red is a problem, grey could not be checked.', '"new" marks a check that is new or worse since that tenant\'s previous check.', 'Rows with problems come first. Click a number for the cause and how to fix it; Open switches to that tenant with all pages.'], act: ['Schedule "All tenants" daily (Schedules page) to get one summary by email or Teams, only when something is new or worse.', 'Ask each customer for a read-only token: the overview never changes anything, but a read-only identity keeps it that way by design.'], perms: 'Per tenant: the read scopes the instant check uses (search, sources, account activities, events, clusters, workflows, campaigns, access request status).' },
    sod: { title: 'Separation of duties', what: 'Rules for access one person should not hold together, and everyone who breaks them.', read: ['A person breaks a rule when they hold any item of side A and any item of side B, however they got it (role, access profile, request).', 'Write items as ISC shows them; add the source in brackets to be exact, e.g. "Domain Admins (Active Directory)". Case is ignored.', 'Some ISC editions have their own SOD policies; these rules work without them and stay on this computer.'], act: ['Remove one side, or record an approved exception (mitigating control) for the auditors.', 'The Evidence pack can include the violations list.'], perms: 'Search on identities (sp:search:read).' },
    changes: { title: 'Change history', what: 'What changed in the configuration between two days: sources, transforms, identity profiles, roles, access profiles and workflows.', read: ['Added and Removed are by name; a renamed object shows as one removed and one added.', 'Snapshots hide secrets and ignore IDs and timestamps, so only real setting changes show.', 'Snapshots are kept on this computer (the "changes" folder), one per day, at most 400 days.'], act: ['Schedule the instant check daily: it saves a snapshot every day by itself.', 'Use it after "something broke yesterday": compare yesterday with today.'], perms: 'Read on sources, transforms, identity profiles, workflows; search on roles and access profiles.' },
    evidence: { title: 'Evidence pack', what: 'One zip with the reports auditors ask for, a README and SHA-256 fingerprints of every file.', read: ['README.txt says which tenant, when, by whom and with which version it was produced.', 'SHA256SUMS.txt lets an auditor check that no file was changed afterwards (sha256sum -c SHA256SUMS.txt).', 'A part the sign-in cannot read is listed as NOT INCLUDED, with the reason.'], act: ['Build it at the start of the audit and hand the zip over as is.', 'Keep a copy: rebuilding later gives today’s data, not the data of that day.'], perms: 'Whatever each part reads: search, sources, campaigns and certifications, access requests.' },
    reclaim: { title: 'License reclaim', what: 'Enabled accounts of people who left, and accounts nobody signed in with for a long time, with what they cost.', read: ['Authoritative sources (HR) and disabled accounts are skipped.', 'Dormant accounts need a sign-in date attribute per source; without one only leavers are listed.', 'Savings are an estimate: accounts times the monthly cost you entered.'], act: ['Download the list and agree with the application owners which accounts to disable or delete in ISC.', 'Check service and shared accounts before removing them.'], perms: 'Search on identities, accounts and sources read.' },
    requests: { title: 'Access requests', what: 'How fast access requests are approved and fulfilled, who approves slowly, and what is requested and rejected most.', read: ['"Typical" is the median: half of the requests were faster.', 'Waiting now counts approvals that are still open, per approver.', 'A high reject rate on an item often means it is requestable by the wrong people or badly described.'], act: ['Remind or replace slow approvers; add a backup approver.', 'Make often-approved items part of a role so nobody has to request them.'], perms: 'Access request status read; an admin sees everyone’s requests.' },
    mining: { title: 'Find candidate roles', what: 'Entitlements most people with the same attribute value (for example the same department) already hold: candidates for a birthright role.', read: ['"Held by" shows how many people of the group hold the item.', '"Already in a role" means an existing role gives it, directly or through an access profile.'], act: ['Try the candidate in "Preview a role change" with the attribute as criteria, then create the role in ISC.'], perms: 'Search on identities, roles and access profiles.' },
    certs: { title: 'Certifications', what: 'Campaign progress, every reviewer’s progress and decisions, and reviews that may be rubber-stamped.', read: ['At risk: due within 7 days and under 80% complete. Overdue: past the deadline and not complete.', 'Approve % close to 100 on large reviews, or a sign-off minutes after the review opened, are signals worth a conversation, not proof.', 'A high share of revokes is usually healthy: reviewers are actually removing access.'], act: ['Download the reviewer list and send reminders to the reviewers who are behind.', 'Reassign reviews of reviewers who are absent, or extend the deadline in ISC.'], perms: 'A certification admin’s sign-in or token sees every reviewer; others may see only their own reviews.' },
    roles: { title: 'Role tools', what: 'Compare roles side by side, and preview who would gain or lose a role before you change its membership criteria in ISC.', read: ['The preview evaluates the criteria like ISC does, ignoring upper and lower case in values.', '"Each condition on its own" shows how many people match each condition, how many have the attribute at all, and its most common values: the quickest way to spot a typo.', 'Only attributes that are searchable in ISC can be checked.', '"Keeps it (other way)" are people who hold the role by request or assignment, not by the criteria.'], act: ['Show JSON gives the criteria in the format of the ISC role API.', 'Download the list of people affected for the change approval.'], perms: 'Role read (idn:role-unchecked:read or idn:role-checked:read) and search.' },
    coverage: { title: 'Review coverage', what: 'Which sources and privileged entitlements a certification campaign reviewed in the period, and which none did.', read: ['A source counts as reviewed when at least one review item named it.', 'Privileged entitlements are matched by ID, or by name and source.'], act: ['Add the sources and privileged entitlements that were not reviewed to your next campaign.', 'Download the list as evidence that coverage was checked.'], perms: 'idn:campaign:read, idn:sources:read, sp:search:read.' },
    outliers: { title: 'Access outliers', what: 'Active people with far more access items than the median of their group (department by default).', read: ['Groups need at least 5 people; the difference must be at least 10 items.', 'Admins and long-serving staff often have more access; an outlier is a place to start, not a finding.'], act: ['Review the top outliers with their managers first.', 'Compare by job title or another attribute if department is too broad.'], perms: 'sp:search:read on identities.' },
    speed: { title: 'Provisioning speed', what: 'How long account changes take per source, and access removals (disable, delete) that took longer than your limit or are still not done.', read: ['Time runs from when ISC started the change to its last update.', 'For connectors that work through tickets or queues, waiting time is included.'], act: ['Follow up removals "not done" first: someone who left may still have access.', 'Use the 90% figure per source to agree a realistic target with application owners.'], perms: 'sp:search:read on account activity.' },
    'wn-quality': { title: 'Identity data', what: 'Active people without a manager, an email or an attribute you choose, and emails used by more than one person.', read: ['People who left are not checked.', 'Shared emails often mean duplicate identities, test accounts or a mapping problem.'], act: ['Fix the data in the HR source; ISC takes it from there.', 'Missing managers first: approvals and manager certifications depend on them.'], perms: 'sp:search:read on identities.' },
    'wn-ending': { title: 'Access ending', what: 'Access granted through a request with an end date. ISC removes it on that date without asking anyone.', read: ['Grouped by manager so you can tell each manager what their people will lose.', 'Comes from completed access requests that had an end date.'], act: ['If the access is still needed, the person requests it again with a later end date before it ends.'], perms: 'idn:access-request-status:read (an admin sees everyone’s requests); search on identities for managers.' },
    'wn-stuck': { title: 'Waiting on leavers', what: 'Open certification reviews and pending access approvals assigned to someone who left or is no longer in ISC.', read: ['"Has left" means inactive or in a leaver lifecycle state.', 'Approvals assigned to a governance group are not listed; a group has other members.'], act: ['Reassign the reviews in the campaign and forward the approvals in ISC.', 'Hand over objects owned by people who left on Lookup > Ownership.'], perms: 'idn:campaign:read, idn:access-request-status:read, search on identities.' },
    'wn-reminders': { title: 'Review deadlines', what: 'Open certifications due within the period you choose, grouped by reviewer.', read: ['Decisions left is decisions total minus decisions made.', 'Reviewers who left are not in the copied emails.'], act: ['Copy the emails or open an email draft with the reviewers in BCC.', 'Reassign reviews of reviewers who are away.'], perms: 'idn:campaign:read; search on identities.' },
    'wn-people': { title: 'End dates', what: 'Active people whose end date is coming up, and people still active after their end date.', read: ['Uses the identity attribute you set as the end date; contractors often have one.', 'Saving the attribute turns on the "Active after end date" tile in the instant check.'], act: ['Check with HR whether the person really left, then fix the HR record or the lifecycle state.'], perms: 'sp:search:read on identities.' },
    'wn-admins': { title: 'ISC admins', what: 'Everyone with a user level in ISC itself (Org admin, Source admin, Help desk and others), found as "IdentityNow" source entitlements.', read: ['"New" means not there at the previous look on this computer.', 'Last sign-in is not shown.'], act: ['Remove user levels of people who left first, then review whether each Org admin still needs it.', 'Download the list as evidence for your yearly admin review.'], perms: 'sp:search:read on identities.' },
    'wn-catalog': { title: 'Access catalog', what: 'Requestable entitlements, access profiles and roles without a description or owner, or whose owner left.', read: ['The score is the share of requestable items with a description and an active owner.', 'Sources with the lowest score come first.'], act: ['Ask application owners to write one plain sentence per item, starting with the lowest-scoring sources.', 'Give every requestable item an owner so approvals have someone to go to.'], perms: 'sp:search:read on entitlements, access profiles and roles.' },
    'wn-growth': { title: 'Identity count', what: 'How many identities you have, how many are new each month, and when you reach your licensed number.', read: ['Until four weeks of counts are kept on this computer, the pace counts new identities only, so it is an upper estimate.', 'Scheduled instant checks keep one count per day.'], act: ['Enter your licensed number and check which identities your contract counts.', 'Plan the renewal before you reach it.'], perms: 'sp:search:read on identities.' },
    monthly: { title: 'Monthly report', what: 'How every daily check moved during a month, with highlights and the tenant’s size, for management.', read: ['Each day counts once: the last check of that day.', 'Lower is better for every check; green change is an improvement.'], act: ['Download it and open it in a browser, then print to PDF to send.', 'Schedule the instant check daily so every month has data.'], perms: 'None beyond the checks themselves; built from this computer’s history.' },
    schedules: { title: 'Schedules', what: 'Send reports or the instant check by email or Teams/Slack automatically, using Windows Task Scheduler.', read: ['Email goes only to addresses of active identities in ISC (shared mailboxes can be allowed one by one).', 'Chat messages carry counts and check results only, never names.'], act: ['"Only when something is new or got worse" keeps alerts quiet on good days.', 'Automatic runs need "Remember my tenant" with a token of a read-only reporting identity, because sign-ins expire.'], perms: 'The saved token needs read access to what the scheduled reports read.' }
  };
  var FIX = {
    'provisioning-errors': ['Fix the top cause first: the tile and the "grouped by cause" report collapse hundreds of errors into a few problems.', 'Duplicate or invalid usernames: check the naming attribute in the source’s create account profile.', 'Timeouts or connection errors: check the source and its Virtual Appliance (Tenant > Virtual Appliances).', 'Missing required attribute: check the create account profile and the identity attribute it reads.'],
    'aggregation-failures': ['Open the source (Lookup > Source) to see the error ISC recorded.', 'Common causes: an expired service account password, a changed firewall rule, or the Virtual Appliance being down.', 'After fixing, run the aggregation again from the source in ISC (Admin > Connections > Sources).'],
    'stale-sources': ['Check the source’s aggregation schedule in ISC: it may be off or failing.', 'Sources loaded by file upload are not counted here.'],
    'va-clusters': ['Check that the Virtual Appliance machine is running and can reach SailPoint over the network.', 'The appliance status and its logs are in the ISC admin console under Virtual Appliances; contact SailPoint support if it stays in error.'],
    'workflow-failures': ['Open the workflow’s execution history in ISC to see the step that failed.', 'Common causes: expired credentials in an HTTP step, renamed attributes, or rate limits.'],
    'sources-in-error': ['Connection problems: see failed aggregations above and use Test connection on the source page.', 'No owner: assign one in ISC; owners approve access and review the source.'],
    'identity-errors': ['Read the error message in the detail table: often a transform that fails or a manager that cannot be found.', 'The "Identity attribute mappings" report shows where each attribute comes from; fix the mapping, then refresh the identity in ISC.'],
    'stuck-requests': ['Open the request in ISC: usually waiting for an approver who left (see Lookup > Ownership) or a provisioning error.'],
    'leavers-with-access': ['Check the leaver lifecycle state in the identity profile: its "disable accounts" list must include these sources.', 'Disable the remaining accounts, and check why the lifecycle state change did not reach them.'],
    'campaigns-at-risk': ['Send reminders to the reviewers who are behind (Certifications page), reassign reviews of absent reviewers, or extend the deadline.'],
    'slow-removals': ['Open Audit > Provisioning speed to see which source is slow; removals "not done" usually wait on a ticket, a queue or a failed connector.'],
    'access-ending': ['Tell the managers on Warnings > Access ending; if the access is still needed, it must be requested again with a later end date.'],
    'stuck-on-leavers': ['Reassign the certification reviews in the campaign and forward the approvals in ISC (list on Warnings > Waiting on leavers).'],
    'admins-left': ['Remove the user level in ISC under Admin > Identities > the person > User level, then check why the leaver process did not.'],
    'past-end-date': ['Check with HR whether these people left; then fix the HR record or the lifecycle state rules (list on Warnings > End dates).'],
    'uncorrelated-growth': ['A sudden jump usually means a correlation rule stopped matching after an attribute changed, or new service accounts arrived.', 'Check the source’s correlation settings and the "Accounts not linked to any person" report for that source.']
  };
  function currentHelpKey() {
    var p = state.page || 'reports';
    if (p === 'partner') return 'partner';
    if (p === 'certs') return state.au.tab === 'certs' ? 'certs' : state.au.tab;
    if (p === 'monthly') return state.inz.tab;
    if (p === 'warnings') return 'wn-' + (state.wn ? state.wn.tab : 'ending');
    if (p === 'roles' && state.roleTab === 'mining') return 'mining';
    if (p === 'lookup') return state.lk.tab === 'ownership' ? 'ownership' : state.lk.tab === 'source' ? 'lookup-source' : 'lookup-person';
    return p;
  }
  function openHelp() {
    var h = HELP[currentHelpKey()] || HELP.reports;
    var drawer = el('aside', { className: 'drawer', 'aria-label': 'Help' });
    var onKey = function (e) { if (e.key === 'Escape') close(); };
    var close = function () { back.remove(); document.removeEventListener('keydown', onKey); if (!$('btn-help').classList.contains('hidden')) $('btn-help').focus(); };
    document.addEventListener('keydown', onKey);
    var back = el('div', { className: 'drawer-back', onclick: function (e) { if (e.target === back) close(); } }, drawer);
    var list = function (title, items) { return items && items.length ? el('div', {}, el('h4', { text: title }), el('ul', {}, items.map(function (x) { return el('li', { text: x }); }))) : null; };
    drawer.appendChild(el('div', { className: 'bar', style: 'margin-bottom:6px' }, el('h3', { style: 'margin:0;flex:1', text: h.title }), el('button', { className: 'btn icon ghost', title: 'Close', onclick: close }, icon('x'))));
    drawer.appendChild(el('p', { text: h.what }));
    drawer.appendChild(list('How to read it', h.read));
    drawer.appendChild(list('What you can do', h.act));
    drawer.appendChild(el('div', {}, el('h4', { text: 'Permissions' }), el('p', { className: 'muted', text: h.perms })));
    var checklist = el('div');
    drawer.appendChild(el('div', {}, el('h4', { text: 'Getting started' }), checklist));
    renderChecklist(checklist);
    drawer.appendChild(el('div', {}, el('h4', { text: 'Getting help' }),
      el('p', { className: 'small', text: 'A support file lists versions, settings, schedules, recent errors and log lines, with secrets, names, email addresses, tenant addresses and IDs removed. Read it before you send it to whoever helps you.' }),
      el('a', { className: 'btn sm', href: '/api/support/download?k=' + encodeURIComponent(KEY), download: '' }, icon('download'), 'Download a support file')));
    var upd = el('div');
    drawer.appendChild(upd);
    renderUpdates(upd);
    drawer.appendChild(el('p', { className: 'muted small', style: 'margin-top:18px', text: 'IdentityScope only reads from ISC. Nothing on these pages changes your tenant (connector diagnostics excepted, which are off unless you turn them on).' }));
    document.body.appendChild(back);
    var first = drawer.querySelector('button');
    if (first) first.focus();
  }
  function renderUpdates(box, now) {
    api('/api/updates' + (now ? '?now=1' : '')).then(function (u) {
      box.textContent = '';
      if (!u.available) return;
      var on = el('input', { type: 'checkbox', checked: u.enabled });
      on.addEventListener('change', function () { api('/api/updates', 'PUT', { enabled: on.checked }).then(function () { renderUpdates(box); }); });
      var line = u.error ? el('p', { className: 'small error', text: u.error })
        : u.latest ? el('p', { className: 'small', text: u.newer ? 'Version ' + u.latest + ' is available (you have ' + u.current + ').' : 'You have the latest version (' + u.current + ').' }, u.newer && u.page ? el('a', { href: u.page, target: '_blank', rel: 'noopener', text: ' Open the release page' }) : null)
        : el('p', { className: 'small muted', text: 'You have version ' + u.current + '.' });
      box.appendChild(el('div', {}, el('h4', { text: 'New versions' }), line,
        el('div', { className: 'bar' }, el('button', { className: 'btn sm', onclick: function () { renderUpdates(box, true); } }, 'Check now'),
          el('label', { className: 'inline small' }, on, 'Check when the screen opens')),
        el('p', { className: 'muted small', text: 'Checking asks the release page for the latest version number. Nothing about you or your tenant is sent.' })));
    }).catch(function () { box.textContent = ''; });
  }
  function noticeNewVersion() {
    api('/api/updates').then(function (u) { if (u.enabled && u.newer) toast('IdentityScope ' + u.latest + ' is available. See Help for the release page.'); }).catch(function () {});
  }
  function renderChecklist(box) {
    box.textContent = '';
    box.appendChild(el('div', { className: 'muted small', text: 'Checking...' }));
    Promise.all([api('/api/checks').catch(function () { return null; }), api('/api/schedules').catch(function () { return null; })]).then(function (r) {
      var checks = r[0], sched = r[1];
      var ran = checks && Object.keys(checks.trends || {}).some(function (k) { return (checks.trends[k].points || []).length; });
      var limits = checks && checks.checks.some(function (c) { return c.settings && Object.keys(c.settings).length; });
      var daily = sched && sched.jobs.some(function (j) { return j.report === '@instant-check'; });
      var delivery = sched && (sched.email || sched.jobs.some(function (j) { return j.webhookKind; }));
      var items = [
        [true, 'Connected to your tenant', null],
        [null, 'Run the Health check (top right) once to see what your sign-in can read', function () { $('btn-doctor').click(); }],
        [ran, 'Run the instant check', function () { showPage('checks'); }],
        [limits, 'Adjust the limits to your tenant (optional)', function () { state.chk.showLimits = true; showPage('checks'); }],
        [delivery, 'Set up email or a Teams/Slack webhook', function () { showPage('schedules'); }],
        [daily, 'Schedule the instant check daily (builds trends and the monthly report)', function () { state.editing = { isNew: true, report: '@instant-check', params: {} }; showPage('schedules'); }]
      ];
      box.textContent = '';
      box.appendChild(el('div', { className: 'checklist' }, items.map(function (it) {
        return el('button', { className: 'cl-item' + (it[0] ? ' done' : ''), onclick: function () { if (it[2]) { document.querySelectorAll('.drawer-back').forEach(function (d) { d.remove(); }); it[2](); } } },
          el('span', { className: 'cl-box', text: it[0] ? '✓' : it[0] === null ? '•' : '' }), el('span', { text: it[1] }));
      })));
    });
  }
  function fixCard(id) {
    var steps = FIX[id];
    if (!steps) return null;
    return el('div', { className: 'fix' }, el('b', { text: 'How to fix' }), el('ol', {}, steps.map(function (s) { return el('li', { text: s }); })));
  }
  /** "Today at a glance" for the home page, from the last instant check on this computer. */
  function glance(box) {
    api('/api/checks').then(function (m) {
      var last = null, worst = { bad: 0, warn: 0 };
      Object.keys(m.trends || {}).forEach(function (k) {
        var tr = m.trends[k], p = tr.points && tr.points[tr.points.length - 1];
        if (!p) return;
        if (!last || p.at > last) last = p.at;
        if (tr.status === 'bad') worst.bad++; else if (tr.status === 'warn') worst.warn++;
      });
      box.textContent = '';
      var level = !last ? 'idle' : worst.bad ? 'bad' : worst.warn ? 'warn' : 'ok';
      box.appendChild(el('div', { className: 'banner ' + level, style: 'margin-bottom:18px' },
        el('b', { text: !last ? 'Start your day with the instant check' : worst.bad + worst.warn ? (worst.bad ? worst.bad + ' problem' + (worst.bad > 1 ? 's' : '') : '') + (worst.bad && worst.warn ? ', ' : '') + (worst.warn ? worst.warn + ' to look at' : '') : 'All checks OK' }),
        el('span', { text: last ? 'Last instant check ' + ago(last) : 'Provisioning, aggregations, VAs, workflows, leavers and more in one click.' }),
        el('span', { style: 'flex:1' }),
        el('button', { className: 'btn sm', onclick: function () { showPage('checks'); } }, icon('pulse'), last ? 'Open instant check' : 'Run it now')));
    }).catch(function () { box.textContent = ''; });
  }

