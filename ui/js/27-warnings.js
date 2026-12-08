  // ---------- Warnings: what breaks on a date or stalls without anyone noticing ----------
  function wnState() {
    if (!state.wn) state.wn = { tab: 'ending', ending: { days: 30 }, stuck: {}, reminders: { days: 7 }, people: { days: 30 }, admins: {}, catalog: { q: '' }, growth: {}, settings: null };
    return state.wn;
  }
  var WN_TABS = [
    ['joiners', 'Missed joiners', 'up', 'Active identities missing an account that nearly everyone in their identity profile has, and identities past their start date still in a pre-hire state.'],
    ['movers', 'Mover leftovers', 'people', 'Access that almost no one else in the identity\u2019s group has: often left over from a previous job (movers) or given as a one-off.'],
    ['leavers', 'Missed leavers', 'people', 'Identities whose HR account is disabled but who are active in ISC, and leavers who still have enabled accounts, roles or access profiles.'],
    ['expiry', 'Accounts expiring', 'clock', 'Accounts whose expiry date (Active Directory accountExpires, or any date attribute you name) is close, and expired accounts that are still enabled.'],
    ['revokes', 'Revokes not done', 'cert', 'Access a reviewer revoked in a certification that the identity still has after sign-off.'],
    ['massch', 'Mass changes', 'pulse', 'Days with far more disables, deletes, new accounts or removed access than usual: a bad HR file or transform can change thousands of accounts overnight.'],
    ['loops', 'Provisioning loops', 'lifecycle', 'The same change sent to the same account again and again: an attribute sync that never sticks or a request ISC keeps re-sending.'],
    ['outside', 'Changed outside ISC', 'eye', 'Accounts disabled on the application although ISC never disabled them, and accounts enabled again after ISC disabled them.'],
    ['syncdrift', 'Attribute sync drift', 'cols', 'Synced attributes whose value on the account differs from ISC, and attribute syncs that failed.'],
    ['corr', 'Uncorrelated account diagnosis', 'search', 'For each account ISC could not link to an identity: the value it tried to match on, and the reason it found nobody.'],
    ['groupappr', 'Group approvals', 'people', 'Access approvals waiting on a governance group, with how many members can still approve.'],
    ['tasks', 'Manual tasks', 'clock', 'Manual tasks that are still open. Where a source has no connector, ISC hands the change to a person as a task; until someone does it, the access is not given or not removed.'],
    ['mgrleft', 'Manager left', 'people', 'Active identities (contractors included) whose manager or sponsor has left: their approvals and reviews reach nobody.'],
    ['aggsafe', 'Aggregation safety', 'pulse', 'Per source: the delete threshold, failed aggregations, and sources that did not aggregate at all.'],
    ['svc', 'Service accounts', 'code', 'Service and machine accounts without an owner, with an owner who left, or not used for a long time, and who owns which.'],
    ['multi', 'Several accounts', 'people', 'Identities with more than one account on the same source; on the authoritative source this usually means a duplicate HR record or a rehire.'],
    ['pwfail', 'Password failures', 'shield', 'Password changes, resets and syncs that failed, per identity and source.'],
    ['lcset', 'Lifecycle settings', 'lifecycle', 'What each lifecycle state does to accounts and access, and leaver states that leave accounts switched on.'],
    ['govgroups', 'Governance groups', 'people', 'Governance groups with no members, only members who left, an owner who left, or no use anywhere.'],
    ['signins', 'Sign-in signals', 'shield', 'Many failed sign-ins for one identity, a sign-in right after a run of failures, sign-ins by identities who have left, and one network address trying many identities.'],
    ['selfappr', 'Self-approvals', 'eye', 'Access requests approved by the identity who gets the access, or by the identity who asked for it on someone’s behalf.'],
    ['adminact', 'Admin activity', 'code', 'Who changed tenant settings, sources, admins and access items, with changes made by identities who have left or by something that is not an identity.'],
    ['spikes', 'Access spikes', 'pulse', 'Identities who were given an unusual number of access items in one day.'],
    ['privgain', 'Privileged access gained', 'shield', 'Privileged entitlements identities hold now and did not hold at the previous look, and whether ISC provisioned them or they appeared on the application.'],
    ['outacct', 'Accounts created outside ISC', 'eye', 'New accounts ISC found on a source and did not create itself, with the ones nobody owns or that already have access first.'],
    ['sensitive', 'Sensitive changes', 'code', 'Configuration changes that touch a control (rules, lifecycle states, sources, password and SOD policies, event subscriptions) and new API credentials, with who made them where ISC says.'],
    ['risk', 'Risk by identity', 'people', 'The signals of all threat screens added up per person: someone who shows on several screens comes first.'],
    ['upcoming', 'Coming up', 'clock', 'Who starts or ends in the next days, the lifecycle state they are in now and what the states of their identity profile are set to do. Before the day, not after.'],
    ['stuckreq', 'Stuck requests', 'pulse', 'Access requests still running after a day or more: the phase each waits in and on whom, next to the sources ISC keeps re-sending the same change to.'],
    ['ending', 'Access ending', 'clock', 'Access granted with an end date. ISC removes it on that date; renew it before then if it is still needed.'],
    ['stuck', 'Waiting on leavers', 'people', 'Certification reviews and access approvals assigned to someone who left. They do not move until someone reassigns them.'],
    ['reminders', 'Review deadlines', 'cert', 'Certifications still open close to their deadline, per reviewer, so you can send reminders in time.'],
    ['people', 'End dates', 'lifecycle', 'Active identities whose end date is coming up, and identities still active after their end date.'],
    ['admins', 'ISC admins', 'shield', 'Who holds a user level in ISC itself, such as Org admin, and who of them has left.'],
    ['catalog', 'Access catalog', 'apps', 'Requestable access without a description or owner: identities request the wrong thing and approvals stall.'],
    ['growth', 'Identity count', 'up', 'How many identities you have, how fast the number grows, and when you reach your licensed number.'],
    ['quality', 'Identity data', 'people', 'Active identities without a manager, email or a key attribute, and emails used by more than one identity.']
  ];
  function renderWarnings() {
    if (onXPage()) return renderXPage();
    var W = wnState();
    var outer = $('warnings');
    outer.textContent = '';
    var w = el('div', { className: 'wrap', style: 'max-width:1240px' });
    outer.appendChild(w);
    w.appendChild(el('div', { className: 'rhead', style: 'margin-bottom:4px' }, el('span', { className: 'cat-ico', style: 'color:#b45309;background:#fef3c7' }, icon('clock')),
      el('div', {}, el('h2', { text: 'Warnings' }), el('p', { className: 'desc', text: 'Things that break on a date or stall quietly, found before someone notices the hard way. Read-only.' }))));
    groupedTabs(w, 'wn', WN_GROUPS, WN_TABS, W.tab, function (id) { W.tab = id; renderWarnings(); });
    var spec = WN_TABS.filter(function (t) { return t[0] === W.tab; })[0];
    if (!W.settings && (W.tab === 'people' || W.tab === 'growth')) {
      W.settings = 'loading';
      api('/api/warnings/settings').then(function (s) { W.settings = s; }, function () { W.settings = {}; }).then(function () { if (state.page === 'warnings') renderWarnings(); });
    }
    ({ ending: wnEnding, stuck: wnStuck, reminders: wnReminders, people: wnPeople, admins: wnAdmins, catalog: wnCatalog, growth: wnGrowth, quality: wnQuality, joiners: wnJoiners, leavers: wnLeavers, expiry: wnExpiry, revokes: wnRevokes, massch: wnMassChange, signins: wnSignIns, selfappr: wnSelfApprovals, adminact: wnAdminActivity, spikes: wnAccessSpikes, lcset: wnLifecycleSettings, govgroups: wnGovGroups, aggsafe: wnAggSafety, svc: wnServiceAccounts, multi: wnMultiAccounts, pwfail: wnPasswordFailures, loops: wnLoops, outside: wnOutside, syncdrift: wnSyncDrift, groupappr: wnGroupApprovals, tasks: wnManualTasks, corr: wnCorrelation, mgrleft: wnManagerLeft, privgain: wnPrivGained, outacct: wnOutsideAccounts, sensitive: wnSensitive, risk: wnRisk, upcoming: wnUpcoming, stuckreq: wnStuckReq, movers: function (w) { renderMovers(w); } })[W.tab](w, W[W.tab] || {}, spec[3]);
  }
  function wnRunBar(w, H, path, label, desc, extras, body) {
    w.appendChild(el('div', { className: 'bar', style: 'margin-bottom:14px' }, el('span', { className: 'muted', style: 'flex:1;min-width:260px', text: desc }), extras || null,
      el('button', { className: 'btn primary', disabled: !!H.busy, onclick: function () { runJobInto(H, '/api/warnings/' + path + '/run', body ? body() : {}, renderWarnings); } }, icon('play'), H.data ? 'Read again' : label)));
    if (H.busy) { w.appendChild(busyBox(H.busy)); return false; }
    if (H.error) { w.appendChild(el('div', { className: 'error', text: H.error })); return false; }
    if (!H.data) return false;
    (H.data.notes || []).forEach(function (n) { w.appendChild(note(n)); });
    return true;
  }
  function daysSelect(H, options, label) {
    var s = el('select', { className: 'input', style: 'width:auto', 'aria-label': label }, options.map(function (o) { return el('option', { value: String(o[0]), text: o[1] }); }));
    s.value = String(H.days);
    s.addEventListener('change', function () { H.days = Number(s.value); });
    return s;
  }
  function stat(n, label, tone) { return el('div', { className: 'bigstat' + (tone && n ? ' ' + tone : '') }, el('b', { text: n === null || n === undefined ? '—' : fmtNum(n) }), el('span', { text: label })); }
  function pill(text, tone) { return el('span', { className: 'chg ' + tone, text: text }); }
  function statusPill(s) { return !s || s === 'active' ? null : pill(s === 'left' ? 'has left' : s, 'lose'); }
  function daysText(n) { return n === 0 ? 'today' : n === 1 ? 'tomorrow' : n < 0 ? (-n) + ' days ago' : 'in ' + n + ' days'; }

  function wnEnding(w, H, desc) {
    var sel = daysSelect(H, [[7, 'Next 7 days'], [14, 'Next 14 days'], [30, 'Next 30 days'], [90, 'Next 90 days']], 'Period');
    if (!wnRunBar(w, H, 'access-ending', 'Find access ending', desc, sel, function () { return { days: H.days }; })) return;
    var d = H.data;
    w.appendChild(el('div', { className: 'bigstats' }, stat(d.rows.length, 'items end in the next ' + d.days + ' days'), stat(d.rows.filter(function (r) { return r.daysLeft <= 7; }).length, 'within 7 days', 'lose'), stat(d.byManager.length, 'managers to tell')));
    if (!d.rows.length) { w.appendChild(el('p', { className: 'muted', text: 'No access with an end date in this period.' })); return; }
    w.appendChild(section('By manager', d.byManager.length, simpleTable(['Manager', 'Items ending', 'Soonest'], d.byManager.map(function (m) { return [m.manager, m.count, daysText(m.soonest)]; }))));
    w.appendChild(section('Access ending', d.rows.length, el('div', {}, el('div', { className: 'bar', style: 'justify-content:flex-end;margin-bottom:8px' }, downloads(H.job)),
      simpleTable(['Identity', 'Access', 'Type', 'Ends', 'Manager', 'Requested by'], d.rows.slice(0, 2000).map(function (r) {
        return [el('span', {}, r.person, ' ', statusPill(r.personStatus)), r.access, r.type, el('span', { style: 'white-space:nowrap' }, r.removeDate.slice(0, 10) + ' ', pill(daysText(r.daysLeft), r.daysLeft <= 7 ? 'lose' : 'off')), r.manager, r.requester];
      })))));
    w.appendChild(el('p', { className: 'muted small', text: 'From completed access requests that had an end date. Access removed earlier by another route may still show here.' }));
  }

  function wnStuck(w, H, desc) {
    if (!wnRunBar(w, H, 'stuck', 'Find stuck items', desc)) return;
    var d = H.data;
    w.appendChild(el('div', { className: 'bigstats' }, stat(d.totals.reviews, 'certification reviews', 'lose'), stat(d.totals.approvals, 'access approvals', 'lose')));
    if (!d.rows.length) w.appendChild(el('div', { className: 'banner ok' }, el('b', { text: 'Nothing is waiting on identities who left' })));
    else w.appendChild(section('Waiting on identities who left', d.rows.length, el('div', {}, el('div', { className: 'bar', style: 'justify-content:flex-end;margin-bottom:8px' }, downloads(H.job)),
      simpleTable(['What', 'Item', 'Waiting on', 'When'], d.rows.map(function (r) { return [r.kind, r.item, el('span', {}, r.waitingOn, ' ', statusPill(r.status)), r.detail]; })))));
    w.appendChild(el('p', { className: 'muted small' }, 'Reassign them in ISC: certification reviews from the campaign, approvals from the request. Objects owned by identities who left (sources, roles, access profiles) are on ',
      el('button', { className: 'btn link', style: 'padding:0', text: 'Lookup → Ownership', onclick: function () { state.lk.tab = 'ownership'; showPage('lookup'); } }), '.'));
  }

  function wnReminders(w, H, desc) {
    var sel = daysSelect(H, [[3, 'Due within 3 days'], [7, 'Due within 7 days'], [14, 'Due within 14 days'], [30, 'Due within 30 days']], 'Due within');
    if (!wnRunBar(w, H, 'reminders', 'Find reviews due', desc, sel, function () { return { days: H.days }; })) return;
    var d = H.data;
    var left = d.reviewers.reduce(function (a, r) { return a + r.decisionsLeft; }, 0);
    w.appendChild(el('div', { className: 'bigstats' }, stat(d.reviewers.length, 'reviewers to remind'), stat(d.rows.length, 'open certifications'), stat(left, 'decisions still to make'), stat(d.rows.filter(function (r) { return r.daysLeft < 0; }).length, 'already overdue', 'lose')));
    if (!d.rows.length) { w.appendChild(el('p', { className: 'muted', text: 'No open certification is due in this period.' })); return; }
    var copy = el('button', { className: 'btn sm', disabled: !d.emails.length, onclick: function () {
      try { navigator.clipboard.writeText(d.emails.join('; ')).then(function () { toast(d.emails.length + ' email addresses copied'); }, function () { toast('Could not copy; select them from the download instead'); }); } catch (e) { toast('Could not copy; select them from the download instead'); }
    } }, icon('copy'), 'Copy reviewer emails');
    var mail = d.emails.length ? el('a', { className: 'btn sm', href: 'mailto:?bcc=' + encodeURIComponent(d.emails.join(',')) + '&subject=' + encodeURIComponent('Reminder: your access review is due soon') + '&body=' + encodeURIComponent('Hello,\n\nYou have an access review in SailPoint that is due soon. Please open SailPoint, go to Certifications, and complete your decisions before the deadline.\n\nThank you.') }, icon('inbox'), 'Email draft (BCC)') : null;
    w.appendChild(section('Reviewers', d.reviewers.length, el('div', {}, el('div', { className: 'bar', style: 'justify-content:flex-end;margin-bottom:8px' }, copy, mail, downloads(H.job)),
      simpleTable(['Reviewer', 'Email', 'Certifications', 'Decisions left', 'Soonest deadline', 'Campaigns'], d.reviewers.map(function (r) {
        return [el('span', {}, r.reviewer, ' ', statusPill(r.status)), r.email, r.certifications, r.decisionsLeft, r.soonest === null ? null : pill(daysText(r.soonest), r.soonest <= 2 ? 'lose' : 'off'), r.campaigns.join(', ')];
      })))));
    w.appendChild(el('p', { className: 'muted small' }, 'Reviewers who left are not in the copied emails; reassign their reviews instead (see "Waiting on leavers"). For progress, approve rates and rubber-stamped reviews, see ',
      el('button', { className: 'btn link', style: 'padding:0', text: 'Audit > Certifications', onclick: function () { state.au.tab = 'certs'; showPage('certs'); } }), '.'));
  }

  function wnPeople(w, H, desc) {
    var W = wnState();
    var st = W.settings && W.settings !== 'loading' ? W.settings : null;
    var p = (st && st.people) || {};
    var attr = el('input', { className: 'input', value: p.endDateAttribute || '', placeholder: 'endDate', style: 'max-width:220px', 'aria-label': 'End-date attribute' });
    var q = el('input', { className: 'input', value: p.query || '', placeholder: 'All active identities, or e.g. attributes.employeeType:contractor', style: 'max-width:420px', 'aria-label': 'Which identities' });
    var msg = el('span');
    w.appendChild(el('section', { className: 'card' }, el('div', { className: 'card-h' }, el('h3', { text: 'Settings' })),
      el('div', { className: 'bar' },
        el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Identity attribute with the end date' }), attr),
        el('label', { className: 'field', style: 'margin:0;flex:1' }, el('span', { className: 'lbl', text: 'Which identities (search query, optional)' }), q),
        el('button', { className: 'btn', style: 'align-self:flex-end', onclick: function () {
          msg.textContent = '';
          api('/api/warnings/settings', 'PUT', { people: { endDateAttribute: attr.value.trim(), query: q.value.trim() } }).then(function () { W.settings = null; toast('Saved. The instant check now includes "Active after end date".'); renderWarnings(); }).catch(function (e) { msg.appendChild(el('div', { className: 'error', text: errorText(e) })); });
        } }, icon('save'), 'Save')), msg,
      el('p', { className: 'muted small', style: 'margin:8px 0 0', text: 'Use the name of the identity attribute as in the identity profile (not the display name). Dates like 2026-12-31, 12/31/2026 or epoch numbers are understood.' })));
    var sel = daysSelect(H, [[7, 'Ending within 7 days'], [30, 'Ending within 30 days'], [90, 'Ending within 90 days']], 'Ending within');
    if (!wnRunBar(w, H, 'people', 'Check end dates', desc, sel, function () { return { days: H.days }; })) return;
    var d = H.data;
    w.appendChild(el('div', { className: 'bigstats' }, stat(d.pastEnd.length, 'still active after end date', 'lose'), stat(d.endingSoon.length, 'ending within ' + d.days + ' days'), stat(d.withDate, 'of ' + fmtNum(d.checked) + ' have an end date')));
    var tbl = function (list, label) { return simpleTable(['Identity', 'End date', 'Manager', 'Lifecycle state'], list.slice(0, 2000).map(function (r) { return [r.person, el('span', { style: 'white-space:nowrap' }, r.endDate.slice(0, 10) + ' ', pill(daysText(r.daysLeft), r.daysLeft < 0 ? 'lose' : 'off')), r.manager, r.lifecycle]; }), label); };
    if (d.pastEnd.length) w.appendChild(section('Still active after their end date', d.pastEnd.length, el('div', {}, el('div', { className: 'bar', style: 'justify-content:flex-end;margin-bottom:8px' }, downloads(H.job)), tbl(d.pastEnd, 'Identities still active after their end date'))));
    if (d.endingSoon.length) w.appendChild(section('Ending soon', d.endingSoon.length, tbl(d.endingSoon, 'Identities ending soon')));
    if (!d.pastEnd.length && !d.endingSoon.length && d.withDate) w.appendChild(el('div', { className: 'banner ok' }, el('b', { text: 'No one is past or near their end date' })));
    w.appendChild(el('p', { className: 'muted small', text: 'Identities past their end date usually mean the HR source still sends them as active, or the lifecycle state does not react to the end date. Check with HR before disabling anyone.' }));
  }

  function wnAdmins(w, H, desc) {
    if (!wnRunBar(w, H, 'admins', 'List ISC admins', desc)) return;
    var d = H.data;
    var fresh = d.rows.filter(function (r) { return r.isNew; }).length;
    w.appendChild(el('div', { className: 'bigstats' }, stat(d.totals.people, 'identities with a user level'), stat(d.totals.orgAdmins, 'Org admins'), stat(d.totals.left, 'who have left', 'lose'), stat(d.since ? fresh : null, d.since ? 'new since ' + d.since.slice(0, 10) : 'new: from the next look on', 'lose')));
    w.appendChild(el('div', { style: 'display:grid;grid-template-columns:minmax(220px,1fr) 3fr;gap:16px;align-items:start' },
      section('By user level', d.byLevel.length, simpleTable(['User level', 'Identities'], d.byLevel.map(function (l) { return [levelName(l.level), l.people]; }))),
      section('Identities', d.rows.length, el('div', {}, el('div', { className: 'bar', style: 'justify-content:flex-end;margin-bottom:8px' }, downloads(H.job)),
        simpleTable(['Identity', 'User levels', 'Lifecycle state', 'Status'], d.rows.map(function (r) {
          return [el('span', {}, r.person, r.email ? el('div', { className: 'muted small', text: r.email }) : null), r.levels.map(levelName).join(', '), r.lifecycle, el('span', {}, statusPill(r.status), r.isNew ? pill('new', 'off') : null)];
        }))))));
    w.appendChild(el('p', { className: 'muted small', text: 'User levels are the "IdentityNow" source entitlements found by search. Last sign-in is not shown: ISC gives it per identity through another API. Remove user levels in ISC under Admin > Identities > the identity > User level.' }));
  }
  function levelName(l) {
    var M = { ORG_ADMIN: 'Org admin', CERT_ADMIN: 'Certification admin', HELPDESK: 'Help desk', DASHBOARD: 'Dashboard', REPORT_ADMIN: 'Report admin', ROLE_ADMIN: 'Role admin', ROLE_SUBADMIN: 'Role sub-admin', SOURCE_ADMIN: 'Source admin', SOURCE_SUBADMIN: 'Source sub-admin', SAAS_MANAGEMENT_ADMIN: 'SaaS management admin', SAAS_MANAGEMENT_READER: 'SaaS management reader' };
    return M[l] || l;
  }

  function wnCatalog(w, H, desc) {
    if (!wnRunBar(w, H, 'catalog', 'Check the catalog', desc, srcFilter(H, renderWarnings), function () { return { sourceIds: H.sourceIds }; })) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.score === null ? null : T.score, 'quality score (% complete)'), stat(T.items, 'requestable items'), stat(T.noDescription, 'without a description', 'lose'), stat(T.noOwner, 'without an owner', 'lose'), stat(T.ownerLeft, 'owner has left', 'lose')));
    w.appendChild(section('By source', d.bySource.length, simpleTable(['Source', 'Requestable items', 'Complete', 'Score'], d.bySource.map(function (s) { return [s.source, s.items, s.complete, progressBar(s.score, s.score < 60)]; }))));
    if (d.unused) {
      w.appendChild(section('Nobody has it', d.unused.length, d.unused.length ? el('div', {},
        el('p', { className: 'muted', text: 'Roles and access profiles that no identity holds, out of ' + fmtNum(T.unusedChecked || 0) + ' checked. Candidates to retire, or roles whose membership criteria match nobody (check those with Role tools > Preview a role change).' }),
        simpleTable(['Type', 'Name', 'Source', 'Owner', 'Requestable', 'Enabled'], d.unused.slice(0, 2000).map(function (r) { return [r.type, r.name, r.source || null, r.owner || null, r.requestable ? 'yes' : 'no', r.enabled ? 'yes' : pill('disabled', 'off')]; }), 'Roles and access profiles nobody has'))
        : el('p', { className: 'muted', text: 'Every role and access profile checked (' + fmtNum(T.unusedChecked || 0) + ') is held by at least one identity.' })));
    }
    if (!d.rows.length) return;
    var f = el('input', { className: 'input', placeholder: 'Filter by name, source or owner...', value: H.q || '', style: 'max-width:300px', 'aria-label': 'Filter' });
    var box = el('div');
    var draw = function () {
      var q = (H.q || '').toLowerCase();
      var list = d.rows.filter(function (r) { return !q || (r.name + ' ' + (r.source || '') + ' ' + (r.owner || '')).toLowerCase().indexOf(q) >= 0; });
      box.textContent = '';
      box.appendChild(simpleTable(['Type', 'Name', 'Source', 'Owner', 'Missing'], list.slice(0, 2000).map(function (r) { return [r.type, r.name, r.source, r.owner, el('span', {}, r.issues.map(function (x) { return el('span', { className: 'chg ' + (/left|longer/.test(x) ? 'lose' : 'off'), style: 'margin:0 4px 2px 0;display:inline-block', text: x }); }))]; })));
      if (list.length > 2000 || d.more) box.appendChild(el('p', { className: 'muted small', text: 'Showing the first 2,000. The download has all of them.' }));
    };
    f.addEventListener('input', function () { H.q = f.value; draw(); });
    w.appendChild(section('Items to fix', d.rows.length + (d.more || 0), el('div', {}, el('div', { className: 'bar', style: 'margin-bottom:10px' }, f, el('span', { style: 'flex:1' }), downloads(H.job)), box)));
    draw();
  }

  function wnGrowth(w, H, desc) {
    var W = wnState();
    var st = W.settings && W.settings !== 'loading' ? W.settings : {};
    var lic = el('input', { className: 'input', type: 'number', min: '1', value: st.licensed || '', placeholder: 'e.g. 10000', style: 'max-width:160px', 'aria-label': 'Licensed identities' });
    var basis = el('select', { className: 'input', style: 'width:auto', 'aria-label': 'Count' }, [['all', 'All identities'], ['active', 'Active identities only']].map(function (o) { return el('option', { value: o[0], text: o[1] }); }));
    basis.value = st.basis || 'all';
    var msg = el('span');
    w.appendChild(el('section', { className: 'card' }, el('div', { className: 'card-h' }, el('h3', { text: 'Your license' })),
      el('div', { className: 'bar' },
        el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Licensed identities' }), lic),
        el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Count' }), basis),
        el('button', { className: 'btn', style: 'align-self:flex-end', onclick: function () {
          msg.textContent = '';
          api('/api/warnings/settings', 'PUT', { licensed: lic.value === '' ? '' : Number(lic.value), basis: basis.value }).then(function () { W.settings = null; toast('Saved'); renderWarnings(); }).catch(function (e) { msg.appendChild(el('div', { className: 'error', text: errorText(e) })); });
        } }, icon('save'), 'Save')), msg));
    if (!wnRunBar(w, H, 'growth', 'Count identities', desc)) return;
    var d = H.data;
    var cur = d.basis === 'active' ? d.active : d.total;
    var pace = d.netPerMonth !== null ? d.netPerMonth : d.addedPerMonth;
    w.appendChild(el('div', { className: 'bigstats' }, stat(d.total, 'identities'), stat(d.active, 'active'), stat(pace, d.forecastFrom === 'kept counts' ? 'net change per month' : 'new per month (3-month average)'),
      d.licensed ? stat(d.licensed - cur, 'left of your ' + fmtNum(d.licensed), d.licensed - cur < 0 ? 'lose' : '') : null));
    if (d.licensed) {
      var used = cur === null ? 0 : Math.round((cur * 100) / d.licensed);
      var when = d.monthsToLicensed === null ? (pace && pace > 0 ? null : 'not growing at the current pace') : d.monthsToLicensed === 0 ? 'already reached' : 'in about ' + d.monthsToLicensed + ' months (' + new Date(Date.now() + d.monthsToLicensed * 30.4 * 86400000).toISOString().slice(0, 7) + ')';
      w.appendChild(el('div', { className: 'banner ' + (used >= 100 ? 'bad' : d.monthsToLicensed !== null && d.monthsToLicensed <= 6 ? 'warn' : 'ok') }, el('b', { text: used + '% of your license used' }), when ? el('span', { text: 'Licensed number reached ' + when }) : null));
    } else w.appendChild(note('Enter your licensed number above to see when you reach it.'));
    var max = Math.max.apply(null, d.monthly.map(function (m) { return m.added || 0; }).concat([1]));
    w.appendChild(section('New identities per month', d.monthly.length, el('div', {}, el('div', { className: 'bar', style: 'justify-content:flex-end;margin-bottom:8px' }, downloads(H.job)),
      simpleTable(['Month', 'New identities', 'Compared'], d.monthly.map(function (m) { return [m.month, m.added, m.added === null ? null : el('div', { className: 'meter', style: 'width:240px;margin:4px 0' }, el('span', { style: 'width:' + Math.round(((m.added || 0) * 100) / max) + '%' }))]; })))));
    if (d.history && d.history.length > 1) w.appendChild(section('Counts kept on this computer', d.history.length, simpleTable(['Date', 'Identities', 'Active'], d.history.slice(-12).reverse().map(function (p) { return [p.date, p.total, p.active]; }))));
  }
