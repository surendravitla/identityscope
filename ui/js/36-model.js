  // ---------- 0.24.0: grouped tabs, and the access model, aggregation safety, service accounts, duplicates, passwords, reassigned reviews ----------
  /**
   * Two-level navigation for pages with many tabs: a short row of sections,
   * then only the tabs of the section that is open.
   * groups: [[section label, [tab ids]]]; tabs: [[id, label, icon, ...]].
   */
  function groupedTabs(w, key, groups, tabs, current, pick) {
    var memo = state.tabMemo || (state.tabMemo = {});
    var gi = 0;
    groups.forEach(function (g, i) { if (g[1].indexOf(current) >= 0) gi = i; });
    memo[key + gi] = current;
    var seg = el('div', { className: 'seg' });
    groups.forEach(function (g, i) {
      seg.appendChild(el('button', { className: 'segbtn' + (i === gi ? ' active' : ''), 'aria-pressed': String(i === gi), onclick: function () {
        var last = memo[key + i];
        pick(last && g[1].indexOf(last) >= 0 ? last : g[1][0]);
      } }, g[0], el('span', { className: 'segn', text: String(g[1].length) })));
    });
    w.appendChild(seg);
    var row = el('div', { className: 'tabs sub' });
    groups[gi][1].forEach(function (id) {
      var t = tabs.filter(function (x) { return x[0] === id; })[0];
      if (t) row.appendChild(el('button', { className: 'tab' + (current === id ? ' active' : ''), onclick: function () { pick(id); } }, icon(t[2]), t[1]));
    });
    w.appendChild(row);
  }
  var WN_GROUPS = [
    ['Joiners, movers, leavers', ['upcoming', 'joiners', 'movers', 'leavers', 'mgrleft', 'people', 'expiry']],
    ['Accounts', ['outside', 'corr', 'syncdrift', 'multi', 'svc', 'admins']],
    ['Provisioning', ['massch', 'loops', 'aggsafe', 'pwfail']],
    ['Requests and reviews', ['ending', 'stuckreq', 'stuck', 'groupappr', 'tasks', 'reminders', 'revokes']],
    ['Threat signals', ['risk', 'privgain', 'outacct', 'sensitive', 'signins', 'selfappr', 'adminact', 'spikes']],
    ['Tenant health', ['lcset', 'govgroups', 'catalog', 'growth', 'quality']]
  ];
  var AU_TABS = [['certs', 'Certifications', 'cert'], ['sod', 'Separation of duties', 'shield'], ['coverage', 'Review coverage', 'eye'], ['reassigned', 'Reassigned reviews', 'people'], ['exceptions', 'Exceptions', 'file'],
    ['outliers', 'Access outliers', 'people'], ['outmodel', 'Outside roles', 'eye'], ['composition', 'What is in every role', 'cols'], ['apcontents', 'What is in every access profile', 'cols'], ['entreach', 'Who has an entitlement', 'people'], ['adminaccts', 'Admin accounts', 'shield'], ['owners', 'Entitlement owners', 'people'],
    ['trail', 'Request trail', 'file'], ['chain', 'Approver chain', 'people'],
    ['speed', 'Provisioning speed', 'pulse'], ['leavertimes', 'Leaver removal times', 'clock'], ['attrhist', 'Attribute changes', 'lifecycle'],
    ['changes', 'Change history', 'clock'], ['evidence', 'Evidence pack', 'download']];
  var AU_GROUPS = [
    ['Reviews', ['certs', 'coverage', 'reassigned', 'sod', 'exceptions']],
    ['Who has what', ['outliers', 'outmodel', 'composition', 'apcontents', 'entreach', 'adminaccts', 'owners']],
    ['Requests', ['trail', 'chain']],
    ['Speed and history', ['speed', 'leavertimes', 'attrhist']],
    ['Changes and evidence', ['changes', 'evidence']]
  ];
  function mdState() {
    if (!state.md) state.md = { outmodel: { query: '', view: 'ent' }, composition: {}, aggsafe: { days: 14 }, signins: { days: 7, minFailed: 10 }, selfappr: { days: 90 }, adminact: { days: 7 }, spikes: { days: 7, min: 15 }, lcset: {}, govgroups: {}, svc: { unusedDays: 90 }, multi: {}, pwfail: { days: 14 }, reassigned: { days: 180 } };
    return state.md;
  }
  function mdRun(w, H, kind, label, desc, extras, body, rerender) { return owRunBar(w, H, '/api/watch/' + kind + '/run', label, desc, extras, body, rerender); }
  function pct(a, b) { return b ? Math.round(a * 100 / b) : 0; }
  // Only governance groups whose name contains this text; empty reads all of them.
  function groupFilter(H) {
    var g = el('input', { className: 'input', value: H.group || '', placeholder: 'part of a group name', style: 'max-width:240px', 'aria-label': 'Only groups whose name contains' });
    g.addEventListener('input', function () { H.group = g.value; });
    return el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Only groups named (leave empty for all)' }), g);
  }

  // Audit > Outside roles
  function renderOutsideModel(w) {
    var H = mdState().outmodel;
    var q = el('input', { className: 'input', value: H.query || '', placeholder: 'e.g. attributes.department:Finance', style: 'max-width:300px', 'aria-label': 'Only identities matching (search query, optional)' });
    q.addEventListener('input', function () { H.query = q.value; });
    var extras = el('div', { className: 'bar', style: 'gap:10px;align-items:flex-end' }, el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Only identities matching (optional)' }), q), srcFilter(H, renderAudit));
    if (!mdRun(w, H, 'outside-model', 'Find direct access', 'Entitlements identities hold on their own, not through any role or access profile: the access nobody designed. Shows which entitlements are mostly given directly and who holds them.', extras, function () { return { query: H.query || undefined, sourceIds: H.sourceIds }; }, renderAudit)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.people, 'active identities'), stat(T.assignments, 'entitlements held'), stat(T.direct, 'held directly', 'lose'), stat(pct(T.direct, T.assignments), '% held directly'), stat(T.peopleWithDirect, 'identities with direct access'), stat(T.entitlementsOnlyDirect, 'entitlements never given by a role')));
    var sw = el('div', { className: 'seg', style: 'margin:0 0 10px' }, [['ent', 'By entitlement'], ['people', 'By identity']].map(function (v) {
      return el('button', { className: 'segbtn' + (H.view === v[0] ? ' active' : ''), 'aria-pressed': String(H.view === v[0]), onclick: function () { H.view = v[0]; renderAudit(); } }, v[1]);
    }));
    w.appendChild(sw);
    if (H.view === 'ent') w.appendChild(section('Entitlements given directly', d.entitlements.length, filteredTable(H.e || (H.e = { data: d, job: H.job }), d.entitlements, ['Entitlement', 'Source', 'Privileged', 'Holders', 'Directly', 'Through a role or access profile'], function (r) {
      return [r.entitlement, r.source, r.privileged ? pill('privileged', 'lose') : '', fmtNum(r.holders), el('span', {}, fmtNum(r.direct), el('span', { className: 'muted small', text: ' (' + pct(r.direct, r.holders) + '%)' })), fmtNum(r.viaModel)];
    }, 'Entitlements given directly')));
    else w.appendChild(section('Identities with direct access', d.people.length + (d.morePeople || 0), filteredTable(H, d.people, ['Identity', 'Entitlement', 'Source', 'Privileged'], function (r) { return [r.person, r.entitlement, r.source, r.privileged ? pill('privileged', 'lose') : '']; }, 'Access held directly')));
  }

  // Audit > What is in every role
  function renderComposition(w) {
    var H = mdState().composition;
    var rolePick = el('label', { className: 'field', style: 'margin:0;min-width:300px' }, el('span', { className: 'lbl', text: 'Roles (leave empty for all)' }),
      picker({ options: loadPick('roles'), multiple: true, value: H.roleIds || [], placeholder: 'All roles (pick to narrow)', onChange: function (v) { H.roleIds = v; } }));
    if (!mdRun(w, H, 'composition', 'Read every role', 'Every role with its access profiles and the entitlements inside them, as one table to filter and download. Flags empty roles and access profiles.', rolePick, function () { return { roleIds: H.roleIds || [] }; }, renderAudit)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.roles, 'roles'), stat(T.accessProfiles, 'access profiles'), stat(T.emptyRoles, 'empty roles', 'lose'), stat(T.emptyProfiles, 'access profiles without entitlements', 'lose'), stat(T.profilesNotInARole, 'access profiles in no role'), stat(T.disabledRoles, 'disabled roles')));
    if (!d.rows.length) return;
    w.appendChild(section('Composition', d.rows.length + (d.more || 0), filteredTable(H, d.rows, ['Role', 'Owner', 'Assigned', 'Access profile', 'Entitlement', 'Source', 'Note'], function (r) {
      return [el('span', {}, r.role, r.roleState === 'disabled' ? el('span', {}, ' ', pill('disabled', 'off')) : null), r.roleOwner, r.assignment, r.accessProfile, r.entitlement, r.source, r.note ? pill(r.note, 'lose') : ''];
    }, 'What is in every role')));
  }

  // Audit > Reassigned reviews
  function renderReassigned(w) {
    var H = mdState().reassigned;
    var extras = el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Campaigns of the last' }), numSelect(H, 'days', [[90, '90 days'], [180, '180 days'], [365, '365 days']], 'Campaign period'));
    if (!mdRun(w, H, 'reassigned', 'Find reassigned reviews', 'Certifications that were passed on: from whom, to whom, the reason given, and whether the new reviewer is still here.', extras, function () { return { days: H.days }; }, renderAudit)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(d.campaigns, 'campaigns checked'), stat(T.certifications, 'certifications'), stat(T.reassigned, 'reassigned'), stat(T.withoutComment, 'without a reason', 'lose'), stat(T.toSomeoneWhoLeft, 'now with someone who left', 'lose')));
    if (!d.rows.length) { w.appendChild(el('p', { className: 'muted', text: 'No review was reassigned.' })); return; }
    if (d.byReceiver.length > 1) w.appendChild(section('Who received them', d.byReceiver.length, simpleTable(['Reviewer', 'Reviews received'], d.byReceiver.slice(0, 50).map(function (r) { return [r.reviewer, fmtNum(r.received)]; }), 'Reviews received by reviewer')));
    w.appendChild(section('Reassigned reviews', d.rows.length, filteredTable(H, d.rows, ['Campaign', 'Certification', 'From', 'Now with', 'Reason given', 'Decisions', 'Signed off'], function (r) {
      return [r.campaign, r.certification, r.from, el('span', {}, r.to, r.toState && r.toState !== 'active' ? el('span', {}, ' ', pill(r.toState, 'lose')) : null), r.comment || el('span', { className: 'muted', text: 'none' }), r.decisions, r.signed || '—'];
    }, 'Reassigned reviews')));
  }

  // Warnings > Aggregation safety
  function wnAggSafety(w, _H, desc) {
    var H = mdState().aggsafe;
    var extras = el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Aggregations of the last' }), numSelect(H, 'days', [[7, '7 days'], [14, '14 days'], [30, '30 days']], 'Period'));
    if (!mdRun(w, H, 'agg-safety', 'Check aggregations', desc, extras, function () { return { days: H.days }; }, renderWarnings)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.sources, 'sources'), stat(T.flagged, 'with a finding', 'lose'), stat(T.failed, 'with failed aggregations', 'lose'), stat(T.highThreshold, 'with a delete threshold of 50% or more', 'lose'), stat(T.stale, 'did not aggregate')));
    var V = H.view || (H.view = { only: 'flagged' });
    var only = el('select', { className: 'input', style: 'width:auto', 'aria-label': 'Show' }, [['flagged', 'Only with findings'], ['all', 'All sources']].map(function (o) { return el('option', { value: o[0], text: o[1] }); }));
    only.value = V.only;
    only.addEventListener('change', function () { V.only = only.value; renderWarnings(); });
    var rows = d.rows.filter(function (r) { return V.only === 'all' || r.findings.length; });
    w.appendChild(section('Sources', rows.length, filteredTable(H, rows, ['Source', 'Delete threshold', 'Aggregations', 'Failed', 'Last good one', 'Findings'], function (r) {
      return [el('span', {}, r.source, r.authoritative ? el('span', {}, ' ', pill('authoritative', 'blue')) : null, el('div', { className: 'small muted', text: r.type })), r.deleteThreshold === null ? '—' : r.deleteThreshold + '%', r.runs, r.failed ? pill(String(r.failed), 'lose') : '0', when16(r.lastOk) || '—',
        r.findings.length ? el('div', {}, r.findings.map(function (f) { return el('div', { className: 'small', style: 'color:var(--danger)', text: f }); })) : ''];
    }, 'Aggregation safety', only)));
  }

  // Warnings > Service accounts
  function wnServiceAccounts(w, _H, desc) {
    var H = mdState().svc;
    var extras = el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Unused after' }), numSelect(H, 'unusedDays', [[30, '30 days'], [90, '90 days'], [180, '180 days'], [365, '365 days']], 'Unused after'));
    if (!mdRun(w, H, 'service-accounts', 'Check service accounts', desc, extras, function () { return { unusedDays: H.unusedDays }; }, renderWarnings)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.accounts, 'service and machine accounts'), stat(T.noOwner, 'without an owner', 'lose'), stat(T.enabledNoOwner, 'of them enabled', 'lose'), stat(T.ownerLeft, 'whose owner left', 'lose'), stat(T.unused, 'not used for ' + H.unusedDays + ' days')));
    // The same three groups as on "All in one list": what ISC classified is below, the rest comes from that list's last read.
    var un = state.x && state.x.nh && state.x.nh.data && state.x.nh.data.unclassified;
    var found = un ? un.found : [];
    w.appendChild(el('p', { className: 'muted small', style: 'margin:0 0 12px' }, 'Every account in the first table is one ISC has classified as a machine account. ',
      un ? fmtNum(found.length) + ' more that ISC has not classified are listed under it, from the sources chosen on "All in one list".' : 'To also list accounts named like a service account and accounts ISC suggests, choose sources on "All in one list" and read them; they then appear here too.'));
    if (!d.rows.length && !found.length) return;
    if (d.byOwner.length) w.appendChild(section('Who owns them', d.byOwner.length, simpleTable(['Owner', 'State', 'Accounts owned'], d.byOwner.slice(0, 200).map(function (o) { return [o.owner, o.ownerState === 'active' ? 'active' : pill(o.ownerState, 'lose'), fmtNum(o.accounts)]; }), 'Service account owners')));
    w.appendChild(section('Accounts', d.rows.length + (d.more || 0), filteredTable(H, d.rows, ['How it was found', 'Account', 'Source', 'Owner', 'State', 'Last used', 'Findings'], function (r) {
      return [el('span', { className: 'tagc mis', text: 'Classified in ISC' }), el('span', {}, r.account, r.subtype ? el('div', { className: 'small muted', text: r.subtype }) : null), r.source, r.owner || el('span', { className: 'muted', text: 'none' }), r.enabled ? 'enabled' : 'disabled', r.lastUsed ? String(r.lastUsed).slice(0, 10) : '—', r.findings.length ? el('div', {}, r.findings.map(function (f) { return el('div', {}, pill(f, 'lose')); })) : ''];
    }, 'Service and machine accounts')));
    if (found.length) {
      w.appendChild(section('Not classified in ISC', found.length, el('div', {}, simpleTable(['How it was found', 'Account', 'Source', 'Identity', 'State', 'Holds entitlements', 'Why'], found.slice(0, 2000).map(function (r) {
        return [el('span', {}, r.suggested ? el('span', { className: 'tagc sug', text: 'Suggested by ISC' }) : null, r.suggested && r.named ? ' ' : null, r.named ? el('span', { className: 'tagc add', text: 'Named like one' }) : null), r.account, r.source, r.identity, r.disabled ? 'disabled' : 'enabled', r.hasAccess === true ? 'yes' : r.hasAccess === false ? 'no' : el('span'), r.why];
      }), 'Accounts not classified in ISC'), el('p', { className: 'muted small', text: 'The download on "All in one list" has these rows.' }))));
    }
  }

  // Warnings > Several accounts
  function wnMultiAccounts(w, _H, desc) {
    var H = mdState().multi;
    if (!mdRun(w, H, 'multi-accounts', 'Find identities with several accounts', desc, srcFilter(H, renderWarnings), function () { return { sourceIds: H.sourceIds }; }, renderWarnings)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.people, 'active identities'), stat(T.withDuplicates, 'with several accounts on one source'), stat(T.onAuthoritative, 'on the authoritative source', 'lose')));
    if (!d.rows.length) { w.appendChild(el('p', { className: 'muted', text: 'Nobody has more than one account on the same source.' })); return; }
    w.appendChild(section('By source', d.bySource.length, simpleTable(['Source', 'Identities with several accounts'], d.bySource.map(function (s) { return [s.source, fmtNum(s.people)]; }), 'Several accounts by source')));
    w.appendChild(section('Identities', d.rows.length + (d.more || 0), filteredTable(H, d.rows, ['Identity', 'Lifecycle state', 'Source', 'Accounts', 'Account names'], function (r) {
      return [r.person, r.personState, el('span', {}, r.source, r.authoritative ? el('span', {}, ' ', pill('authoritative', 'lose')) : null), r.accounts + ' (' + r.enabled + ' enabled)', el('span', { className: 'small', text: r.names })];
    }, 'Identities with several accounts on one source')));
  }

  // Warnings > Password failures
  function wnPasswordFailures(w, _H, desc) {
    var H = mdState().pwfail;
    var extras = el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'In the last' }), numSelect(H, 'days', [[7, '7 days'], [14, '14 days'], [30, '30 days'], [90, '90 days']], 'Period'));
    extras = el('div', { className: 'bar', style: 'gap:10px;align-items:flex-end' }, extras, srcFilter(H, renderWarnings));
    if (!mdRun(w, H, 'password-failures', 'Find failed password changes', desc, extras, function () { return { days: H.days, sourceIds: H.sourceIds }; }, renderWarnings)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.events, 'password events'), stat(T.passed, 'passed'), stat(T.failed, 'failed', 'lose'), stat(T.people, 'identities affected', 'lose')));
    if (d.bySource.length > 1) w.appendChild(section('By source', d.bySource.length, simpleTable(['Source', 'Passed', 'Failed'], d.bySource.map(function (s) { return [s.source, fmtNum(s.passed), s.failed ? pill(fmtNum(s.failed), 'lose') : '0']; }), 'Password events by source')));
    if (d.rows.length) w.appendChild(section('Failures', d.rows.length + (d.more || 0), filteredTable(H, d.rows, ['When', 'Identity', 'Source', 'Event', 'Error'], function (r) { return [when16(r.when), r.person, r.source, r.event, el('span', { className: 'small', text: r.error })]; }, 'Password failures')));
  }

  // Warnings > Lifecycle settings
  function wnLifecycleSettings(w, _H, desc) {
    var H = mdState().lcset;
    if (!mdRun(w, H, 'lifecycle-settings', 'Read lifecycle states', desc, null, null, renderWarnings)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.profiles, 'identity profiles'), stat(T.states, 'lifecycle states'), stat(T.leaverStates, 'leaver states'), stat(T.flagged, 'with a finding', 'lose')));
    w.appendChild(section('Lifecycle states', d.rows.length, filteredTable(H, d.rows, ['Identity profile', 'State', 'Identities', 'What it does to accounts', 'Removes all access', 'Findings'], function (r) {
      return [r.profile, el('span', {}, r.state, ' ', pill(r.kind === 'leaver' ? 'leaver' : 'active', r.kind === 'leaver' ? 'off' : 'blue'), r.enabled ? null : el('span', {}, ' ', pill('switched off', 'lose'))), r.people === null ? '—' : fmtNum(r.people), el('span', { className: 'small', text: r.accounts }), r.removesAccess ? 'Yes' : 'No',
        r.findings.length ? el('div', {}, r.findings.map(function (f) { return el('div', { className: 'small', style: 'color:var(--danger)', text: f }); })) : ''];
    }, 'What each lifecycle state does')));
  }

  // Warnings > Governance groups
  function wnGovGroups(w, _H, desc) {
    var H = mdState().govgroups;
    if (!mdRun(w, H, 'gov-groups', 'Check governance groups', desc, groupFilter(H), function () { return { group: H.group || undefined }; }, renderWarnings)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.groups, 'governance groups'), stat(T.empty, 'without members', 'lose'), stat(T.nobodyActive, 'where every member left', 'lose'), stat(T.ownerLeft, 'whose owner left', 'lose'), stat(T.unused, 'not used anywhere')));
    if (!d.rows.length) return;
    w.appendChild(section('Groups', d.rows.length, filteredTable(H, d.rows, ['Group', 'Owner', 'Members', 'Members who left', 'Used in', 'Findings'], function (r) {
      return [r.group, el('span', {}, r.owner || '—', r.ownerState !== 'active' && r.owner ? el('span', {}, ' ', pill(r.ownerState, 'lose')) : null), r.activeMembers + ' of ' + r.members + ' active', el('span', { className: 'small', text: r.left.join(', ') }), r.usedIn === null ? '—' : r.usedIn + ' place' + (r.usedIn === 1 ? '' : 's'),
        r.findings.length ? el('div', {}, r.findings.map(function (f) { return el('div', { className: 'small', style: 'color:var(--danger)', text: f }); })) : ''];
    }, 'Governance groups')));
  }

  // If the program closed by itself last time, say where it was (from the small activity file).
  function showLastCrash() {
    api('/api/last-crash').then(function (r) {
      var c = r && r.crash;
      if (!c || $('crash-note')) return;
      var box = el('div', { id: 'crash-note', className: 'error', style: 'margin:12px auto;max-width:1240px;display:flex;gap:12px;align-items:flex-start' },
        el('div', { style: 'flex:1' }, el('b', { text: 'IdentityScope closed unexpectedly last time. ' }),
          'It was ' + (c.doing || 'working') + ' (' + String(c.at || '').slice(0, 16).replace('T', ' ') + ' UTC). Progress: ' + (c.progress || 'unknown') + '. Memory in use: ' + c.memoryMB + ' of ' + c.limitMB + ' MB. Please send this line when you report it.'),
        el('button', { className: 'btn sm', text: 'Dismiss', onclick: function () { api('/api/last-crash/dismiss', 'POST', {}); box.remove(); } }));
      var host = document.querySelector('header');
      if (host && host.parentNode) host.parentNode.insertBefore(box, host.nextSibling);
    }).catch(function () {});
  }
  setTimeout(showLastCrash, 1200);

  // ---------- Warnings > Threat signals ----------
  var THREAT_NOTE = 'Signals to look into, not proof of an attack. IdentityScope reads them when you press the button; it does not watch in real time.';
  function threatNote(w) { w.appendChild(el('p', { className: 'muted small', style: 'margin:-6px 0 12px', text: THREAT_NOTE })); }
  function sigList(xs) { return el('div', {}, xs.map(function (f) { return el('div', { className: 'small', style: 'color:var(--danger)', text: f }); })); }
  function wnSignIns(w, _H, desc) {
    var H = mdState().signins;
    var extras = el('div', { className: 'bar' },
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'In the last' }), numSelect(H, 'days', [[1, '24 hours'], [7, '7 days'], [14, '14 days'], [30, '30 days']], 'Period')),
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Flag from' }), numSelect(H, 'minFailed', [[5, '5 failures a day'], [10, '10 failures a day'], [25, '25 failures a day'], [50, '50 failures a day']], 'Failures per day')));
    threatNote(w);
    if (!mdRun(w, H, 'signins', 'Read sign-ins', desc, extras, function () { return { days: H.days, minFailed: H.minFailed }; }, renderWarnings)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.events, 'sign-in events'), stat(T.failed, 'failed'), stat(T.people, 'identities'), stat(T.flagged, 'identities with a signal', 'lose'), stat(T.leaversSignedIn, 'leavers who signed in', 'lose')));
    if (d.byAddress.length) w.appendChild(section('One address, many identities', d.byAddress.length, simpleTable(['Network address', 'Identities tried', 'Failed sign-ins'], d.byAddress.map(function (a) { return [a.address, fmtNum(a.people), fmtNum(a.failed)]; }), 'Addresses with failures for many identities')));
    if (d.rows.length) w.appendChild(section('Identities', d.rows.length + (d.more || 0), filteredTable(H, d.rows, ['Identity', 'State', 'Failed', 'Successful', 'Worst day', 'Signals'], function (r) {
      return [el('span', {}, r.person, el('div', { className: 'small muted', text: r.username })), r.state === 'active' ? 'active' : pill(r.state, 'lose'), fmtNum(r.failed), fmtNum(r.passed), r.worstDay + ' (' + r.worstDayFailed + ')', sigList(r.signals)];
    }, 'Sign-in signals')));
    else if (T.events) w.appendChild(el('p', { className: 'muted', text: 'No sign-in signal in this period.' }));
  }
  function wnSelfApprovals(w, _H, desc) {
    var H = mdState().selfappr;
    var extras = el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Requests of the last' }), numSelect(H, 'days', [[30, '30 days'], [90, '90 days'], [180, '180 days'], [365, '365 days']], 'Period'));
    threatNote(w);
    if (!mdRun(w, H, 'self-approvals', 'Find self-approvals', desc, extras, function () { return { days: H.days }; }, renderWarnings)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.requests, 'requests'), stat(T.approvedSteps, 'approvals'), stat(T.selfApproved, 'approved their own access', 'lose'), stat(T.requesterApproved, 'approved what they requested for someone', 'lose')));
    if (d.rows.length) w.appendChild(section('Self-approvals', d.rows.length + (d.more || 0), filteredTable(H, d.rows, ['Approved at', 'Access', 'Requested for', 'Requested by', 'Approved by', 'Finding'], function (r) { return [when16(r.when), r.access, r.requestedFor, r.requestedBy, r.approver, pill(r.kind, 'lose')]; }, 'Self-approvals')));
    else if (T.requests) w.appendChild(el('p', { className: 'muted', text: 'Nobody approved their own request.' }));
  }
  function wnAdminActivity(w, _H, desc) {
    var H = mdState().adminact;
    var extras = el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'In the last' }), numSelect(H, 'days', [[1, '24 hours'], [7, '7 days'], [30, '30 days'], [90, '90 days']], 'Period'));
    threatNote(w);
    if (!mdRun(w, H, 'admin-activity', 'Read admin activity', desc, extras, function () { return { days: H.days }; }, renderWarnings)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.events, 'changes by identities'), stat(T.actors, 'who made them'), stat(T.byLeavers, 'are identities who left', 'lose'), stat(T.unknownActors, 'are not an identity in ISC')));
    if (d.actors.length) w.appendChild(section('Who made changes', d.actors.length, simpleTable(['Who', 'State', 'Changes', 'To what', 'Last change', 'Signals'], d.actors.slice(0, 300).map(function (a) {
      return [a.actor, a.state === 'active' ? 'active' : pill(a.state, a.state === 'not an identity in ISC' ? 'off' : 'lose'), fmtNum(a.changes), a.kinds, when16(a.last), a.signals.length ? sigList(a.signals) : ''];
    }), 'Who made changes')));
    if (d.events.length) w.appendChild(section('Changes', d.events.length + (d.more || 0), filteredTable(H, d.events, ['When', 'Who', 'Event', 'On'], function (r) { return [when16(r.when), r.actor, r.event, r.target]; }, 'Administration changes')));
  }
  function wnAccessSpikes(w, _H, desc) {
    var H = mdState().spikes;
    var extras = el('div', { className: 'bar' },
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'In the last' }), numSelect(H, 'days', [[1, '24 hours'], [7, '7 days'], [14, '14 days'], [30, '30 days']], 'Period')),
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Flag from' }), numSelect(H, 'min', [[5, '5 items a day'], [15, '15 items a day'], [30, '30 items a day'], [100, '100 items a day']], 'Items per day')));
    threatNote(w);
    if (!mdRun(w, H, 'access-spikes', 'Find access spikes', desc, extras, function () { return { days: H.days, min: H.min }; }, renderWarnings)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.activities, 'provisioning activities read'), stat(T.people, 'identities who gained access'), stat(T.flagged, 'with ' + d.min + ' or more in one day', 'lose')));
    if (d.rows.length) w.appendChild(section('Access spikes', d.rows.length, filteredTable(H, d.rows, ['Identity', 'State', 'Day', 'Added', 'Sources', 'Requested by', 'Examples'], function (r) { return [r.person, r.personState, r.day, pill(String(r.added), 'lose'), r.sources, r.requestedBy, el('span', { className: 'small', text: r.examples })]; }, 'Access spikes per identity')));
    else w.appendChild(el('p', { className: 'muted', text: 'Nobody was given that much access in one day.' }));
  }
