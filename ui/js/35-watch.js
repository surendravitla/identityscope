  // ---------- 0.23.0: drift, incidents, cleanup, and Non-employees (NERM) ----------
  function owState() {
    if (!state.wt) state.wt = {
      massch: { days: 30, factor: 3, min: 50 }, loops: { days: 7, min: 5 }, outside: { days: 0, sourceIds: [] }, syncdrift: { sourceIds: [] },
      groupappr: {}, mgrleft: { query: '' }, leavertimes: { days: 30, limitHours: 24 }, deleted: { days: 90 }, attrhist: { attributes: 'manager, department, title, cloudLifecycleState' },
      owners: {}, rules: { cloudRules: false }
    };
    return state.wt;
  }
  function owRunBar(w, H, path, label, desc, extras, body, rerender) {
    w.appendChild(el('div', { className: 'bar', style: 'margin-bottom:14px' }, el('span', { className: 'muted', style: 'flex:1;min-width:260px', text: desc }), extras || null,
      el('button', { className: 'btn primary', disabled: !!H.busy, onclick: function () { runJobInto(H, path, body ? body() : {}, rerender); } }, icon('play'), H.data ? 'Read again' : label)));
    if (H.busy) { w.appendChild(busyBox(H.busy)); return false; }
    if (H.error) { w.appendChild(el('div', { className: 'error', text: H.error })); return false; }
    if (!H.data) return false;
    (H.data.notes || []).forEach(function (n) { w.appendChild(el('div', { className: 'note', text: n })); });
    return true;
  }
  /** Source picker (one or several), loaded once per page visit. */
  function sourcePick(H, multiple, rerender, label) {
    if (!H.sources) {
      H.sources = 'loading';
      api('/api/sources').then(function (r) { H.sources = (r.sources || []).slice().sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); }); }, function () { H.sources = []; }).then(rerender);
    }
    var list = Array.isArray(H.sources) ? H.sources : [];
    var pick = el('select', { className: 'input', multiple: multiple, size: multiple ? 4 : null, style: 'min-width:220px;width:auto', 'aria-label': label }, (multiple ? [] : [el('option', { value: '', text: list.length ? 'Pick a source' : 'Loading sources...' })]).concat(list.map(function (s) {
      return el('option', { value: s.id, text: s.name, selected: H.sourceIds.indexOf(s.id) >= 0 });
    })));
    pick.addEventListener('change', function () { H.sourceIds = Array.prototype.filter.call(pick.options, function (o) { return o.selected && o.value; }).map(function (o) { return o.value; }); });
    return el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: label + (multiple ? ' (Ctrl+click for more)' : '') }), pick);
  }
  function hrs(h) { return h === null || h === undefined ? '—' : h < 48 ? h + ' h' : Math.round(h / 24 * 10) / 10 + ' days'; }
  function when16(s) { return s ? String(s).slice(0, 16).replace('T', ' ') : ''; }
  function warnRerender() { if (state.page === 'warnings') renderWarnings(); }

  // Warnings > Mass changes
  function wnMassChange(w, _H, desc) {
    var H = owState().massch;
    var extras = el('div', { className: 'bar' },
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Usual level from the last' }), numSelect(H, 'days', [[14, '14 days'], [30, '30 days'], [60, '60 days']], 'Baseline period')),
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Spike at' }), numSelect(H, 'factor', [[2, '2× usual'], [3, '3× usual'], [5, '5× usual'], [10, '10× usual']], 'Spike factor')),
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'and at least' }), numSelect(H, 'min', [[20, '20 changes'], [50, '50 changes'], [200, '200 changes'], [1000, '1,000 changes']], 'Minimum changes')));
    if (!owRunBar(w, H, '/api/watch/mass-change/run', 'Check for spikes', desc, extras, function () { return { days: H.days, factor: H.factor, min: H.min }; }, renderWarnings)) return;
    var d = H.data;
    w.appendChild(el('div', { className: 'bigstats' }, d.series.map(function (x) {
      return el('div', { className: 'bigstat' + (x.spike ? ' lose' : '') }, el('b', { text: fmtNum(x.latest) }), el('span', { text: x.label + ' on ' + x.latestDay + ' (usual ' + fmtNum(Math.round(x.usual)) + ')' + (x.spike ? ': spike' : '') }));
    })));
    d.series.filter(function (x) { return x.spike; }).forEach(function (x) {
      w.appendChild(section('Spike: ' + x.label.toLowerCase() + ' on ' + x.latestDay, x.latest, simpleTable(['Source', 'Changes'], x.bySource.map(function (s) { return [s.source, fmtNum(s.count)]; }), 'Spike by source: ' + x.label)));
    });
    var all = d.series[0];
    var maxv = Math.max.apply(null, all.daily.map(function (p) { return p.count; }).concat([1]));
    var bars = el('div', { style: 'display:flex;align-items:flex-end;gap:2px;height:90px;margin:8px 0', role: 'img', 'aria-label': 'Provisioning per day: ' + all.daily.map(function (p) { return p.day + ' ' + p.count; }).join(', ') }, all.daily.map(function (p) {
      return el('div', { title: p.day + ': ' + p.count, style: 'flex:1;min-width:3px;background:' + (p.day === all.latestDay && all.spike ? 'var(--danger)' : 'var(--accent)') + ';height:' + Math.max(2, Math.round(p.count / maxv * 88)) + 'px;border-radius:2px 2px 0 0' });
    }));
    w.appendChild(section('All provisioning per day', null, el('div', {}, bars, el('div', { className: 'bar', style: 'justify-content:flex-end' }, downloads(H.job)))));
  }

  // Warnings > Provisioning loops
  function wnLoops(w, _H, desc) {
    var H = owState().loops;
    var extras = el('div', { className: 'bar' },
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'In the last' }), numSelect(H, 'days', [[3, '3 days'], [7, '7 days'], [14, '14 days'], [30, '30 days']], 'Period')),
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Sent at least' }), numSelect(H, 'min', [[3, '3 times'], [5, '5 times'], [10, '10 times'], [20, '20 times']], 'Minimum repeats')));
    if (!owRunBar(w, H, '/api/watch/loops/run', 'Find loops', desc, extras, function () { return { days: H.days, min: H.min }; }, renderWarnings)) return;
    var d = H.data;
    w.appendChild(el('div', { className: 'bigstats' }, stat(d.read, 'activities read'), stat(d.rows.length + (d.more || 0), 'changes sent again and again', 'lose')));
    if (!d.rows.length) { w.appendChild(el('p', { className: 'muted', text: 'No change was sent that often.' })); return; }
    w.appendChild(section('Loops', d.rows.length + (d.more || 0), filteredTable(H, d.rows, ['Person', 'Source', 'Operation', 'Change', 'Times', 'First', 'Last', 'Last result'], function (r) {
      return [r.person, r.source, r.op, el('span', { className: 'small', text: r.change }), pill(String(r.times), 'lose'), when16(r.first), when16(r.last), r.lastStatus];
    }, 'Provisioning loops')));
  }

  // Warnings > Changed outside ISC
  function wnOutside(w, _H, desc) {
    var H = owState().outside;
    var extras = el('div', { className: 'bar' }, sourcePick(H, true, warnRerender, 'Sources'),
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Compare with what ISC sent in' }), numSelect(H, 'days', [[0, 'All history'], [30, 'the last 30 days'], [90, 'the last 90 days'], [180, 'the last 180 days'], [365, 'the last 365 days']], 'Period')));
    if (!owRunBar(w, H, '/api/watch/outside/run', 'Find changes made outside ISC', desc, extras, function () { return { days: H.days, sourceIds: H.sourceIds }; }, renderWarnings)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.accounts, 'accounts read'), stat(T.disabledOutside, 'disabled outside ISC', 'lose'), stat(T.enabledOutside, 'enabled again outside ISC', 'lose')));
    if (!d.rows.length) { w.appendChild(el('p', { className: 'muted', text: 'Every account state matches what ISC sent.' })); return; }
    w.appendChild(section('Accounts', d.rows.length + (d.more || 0), filteredTable(H, d.rows, ['Person', 'Person state', 'Account', 'Source', 'Finding', 'Last disable or enable ISC sent'], function (r) { return [r.person, r.personState, r.account, r.source, r.finding, r.lastIsc]; }, 'Changes made outside ISC')));
  }

  // Warnings > Attribute sync drift
  function wnSyncDrift(w, _H, desc) {
    var H = owState().syncdrift;
    var extras = el('div', { className: 'bar' }, sourcePick(H, false, warnRerender, 'Source'));
    if (!owRunBar(w, H, '/api/watch/sync-drift/run', 'Compare values', desc, extras, function () { return { sourceIds: H.sourceIds.slice(0, 1) }; }, renderWarnings)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(d.mappings.length, 'attributes synced'), stat(T.accounts, 'accounts'), stat(T.compared, 'values compared'), stat(T.drifted, 'values that differ', 'lose'), stat(T.failedSyncs, 'failed syncs (14 days)', 'lose')));
    if (d.mappings.length) w.appendChild(el('p', { className: 'muted small', text: 'Synced: ' + d.mappings.map(function (m) { return m.identityAttribute + ' → ' + m.accountAttribute; }).join(', ') }));
    if (d.rows.length) w.appendChild(section('Values that differ', d.rows.length + (d.more || 0), filteredTable(H, d.rows, ['Person', 'Account', 'Attribute', 'Value in ISC', 'Value on the account'], function (r) { return [r.person, r.account, r.identityAttribute + ' → ' + r.accountAttribute, r.inIsc, r.onAccount]; }, 'Attribute sync drift')));
    else if (d.mappings.length) w.appendChild(el('p', { className: 'muted', text: 'Every synced value matches.' }));
    if (d.failedSyncs.length) w.appendChild(section('Failed attribute syncs', d.failedSyncs.length, simpleTable(['When', 'Person', 'Detail'], d.failedSyncs.slice(0, 500).map(function (f) { return [when16(f.when), f.person, f.detail]; }), 'Failed attribute syncs')));
  }

  // Warnings > Group approvals
  function wnGroupApprovals(w, _H, desc) {
    var H = owState().groupappr;
    if (!owRunBar(w, H, '/api/watch/group-approvals/run', 'Check group approvers', desc, null, null, renderWarnings)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.pending, 'approvals waiting on a group'), stat(T.groups, 'groups'), stat(T.noActiveMember, 'with no active member left', 'lose')));
    if (!d.rows.length) return;
    w.appendChild(section('Approvals', d.rows.length, filteredTable(H, d.rows, ['Group', 'Access', 'Requested for', 'Waiting', 'Members', 'Members who left'], function (r) {
      return [r.group, r.request, r.requestedFor, r.waitingDays === null ? '—' : r.waitingDays + ' days', el('span', {}, r.activeMembers + ' of ' + r.members + ' active ', r.activeMembers === 0 ? pill('nobody can approve', 'lose') : null), r.leftMembers.join(', ')];
    }, 'Approvals waiting on governance groups')));
  }

  // Warnings > Manager left
  function wnManagerLeft(w, _H, desc) {
    var H = owState().mgrleft;
    var q = el('input', { className: 'input', value: H.query || '', placeholder: 'e.g. attributes.employeeType:contractor', style: 'max-width:300px', 'aria-label': 'Only people matching (search query, optional)' });
    q.addEventListener('input', function () { H.query = q.value; });
    var extras = el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Only people matching (optional)' }), q);
    if (!owRunBar(w, H, '/api/watch/manager-left/run', 'Find people', desc, extras, function () { return { query: H.query || undefined }; }, renderWarnings)) return;
    var d = H.data;
    w.appendChild(el('div', { className: 'bigstats' }, stat(d.totals.people, 'active people'), stat(d.totals.managerLeft, 'whose manager left', 'lose')));
    if (!d.rows.length) return;
    w.appendChild(section('People', d.rows.length + (d.more || 0), filteredTable(H, d.rows, ['Person', 'Lifecycle state', 'Identity profile', 'Manager', 'Manager state'], function (r) { return [r.person, r.lifecycle, r.profile, r.manager, pill(r.managerState, 'lose')]; }, 'People whose manager left')));
  }

  // Audit > Leaver removal times
  function renderLeaverTimes(w) {
    var H = owState().leavertimes;
    var extras = el('div', { className: 'bar' },
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Leavers of the last' }), numSelect(H, 'days', [[7, '7 days'], [30, '30 days'], [90, '90 days']], 'Period')),
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Limit' }), numSelect(H, 'limitHours', [[4, '4 hours'], [24, '24 hours'], [48, '48 hours'], [72, '72 hours'], [168, '7 days']], 'Removal limit')));
    if (!owRunBar(w, H, '/api/watch/leaver-times/run', 'Time the leavers', 'For each leaver: when leaving started (lifecycle change), when each account was disabled, and which accounts are still enabled. The per-person figure auditors ask for.', extras, function () { return { days: H.days, limitHours: H.limitHours }; }, renderAudit)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.leavers, 'leavers'), stat(T.late, 'over ' + d.limitHours + ' h or not done', 'lose'), stat(T.stillEnabled, 'with an account still enabled', 'lose'), el('div', { className: 'bigstat' }, el('b', { text: hrs(T.medianHours) }), el('span', { text: 'median removal time' }))));
    if (!d.rows.length) return;
    w.appendChild(section('Leavers', d.rows.length, filteredTable(H, d.rows, ['Person', 'Lifecycle state', 'Started', 'Accounts', 'Slowest removal', 'Still enabled on', 'Result'], function (r) {
      return [r.person, r.lifecycle, el('span', {}, when16(r.started) || '—', el('div', { className: 'small muted', text: r.startedBy })), r.accounts, hrs(r.slowestHours), r.stillEnabled.join(', '), pill(r.late ? 'late' : 'on time', r.late ? 'lose' : 'win')];
    }, 'Leaver removal times')));
  }

  // Audit > Deleted items
  function renderDeleted(w) {
    var H = owState().deleted;
    var extras = el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'In the last' }), numSelect(H, 'days', [[30, '30 days'], [90, '90 days'], [365, '365 days']], 'Period'));
    if (!owRunBar(w, H, '/api/watch/deleted/run', 'Find deletions', 'Roles, access profiles and entitlements deleted in ISC, with who deleted them and when (from audit events).', extras, function () { return { days: H.days }; }, renderAudit)) return;
    var d = H.data;
    w.appendChild(el('div', { className: 'bigstats' }, stat(d.rows.length, 'deletions')));
    if (!d.rows.length) return;
    w.appendChild(section('Deleted', d.rows.length, filteredTable(H, d.rows, ['When', 'Type', 'Item', 'Deleted by', 'Event'], function (r) { return [when16(r.when), r.type, r.item, r.by, r.event]; }, 'Deleted access items')));
  }

  // Audit > Attribute changes
  function renderAttrHistory(w) {
    var H = owState().attrhist;
    var i = el('input', { className: 'input', value: H.attributes, style: 'max-width:380px', 'aria-label': 'Attributes to follow (comma-separated)' });
    i.addEventListener('input', function () { H.attributes = i.value; });
    var extras = el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Attributes to follow (comma-separated)' }), i);
    if (!owRunBar(w, H, '/api/watch/attr-history/run', 'Look now', 'Who changed manager, department, title or lifecycle state, from what to what. IdentityScope remembers the values at each look and lists the changes between looks.', extras,
      function () { return { attributes: H.attributes.split(',').map(function (x) { return x.trim(); }).filter(Boolean) }; }, renderAudit)) return;
    var d = H.data;
    w.appendChild(el('div', { className: 'bigstats' }, stat(d.people, 'people looked at'), stat(d.newChanges, 'changes since the last look'), stat(d.changes.length + (d.more || 0), 'changes on record')));
    if (d.previousLook) w.appendChild(el('p', { className: 'muted small', text: 'Previous look: ' + when16(d.previousLook) }));
    if (!d.changes.length) return;
    w.appendChild(section('Changes', d.changes.length + (d.more || 0), filteredTable(H, d.changes, ['Seen at', 'Person', 'Attribute', 'From', 'To'], function (r) { return [when16(r.at), r.person, r.attribute, r.from || '(empty)', r.to || '(empty)']; }, 'Attribute changes')));
  }

  // Audit > Entitlement owners
  function renderOwners(w) {
    var H = owState().owners;
    if (!owRunBar(w, H, '/api/watch/owners/run', 'Read owners', 'Every entitlement owner with what they own and how many people hold each item, so each owner can review their own access. Owners who left are listed first.', null, null, renderAudit)) return;
    var d = H.data;
    w.appendChild(el('div', { className: 'bigstats' }, stat(d.owners.length, 'owners'), stat(d.owners.filter(function (o) { return o.ownerState !== 'active'; }).length, 'owners who left or are not found', 'lose'), stat(d.rows.length + (d.more || 0), 'owned entitlements')));
    w.appendChild(section('Owners', d.owners.length, simpleTable(['Owner', 'State', 'Entitlements', 'Holders'], d.owners.map(function (o) {
      return [o.owner, o.ownerState === 'active' ? 'active' : pill(o.ownerState, 'lose'), fmtNum(o.entitlements), fmtNum(o.holders)];
    }), 'Entitlement owners')));
    w.appendChild(section('Entitlements', d.rows.length + (d.more || 0), filteredTable(H, d.rows, ['Owner', 'Entitlement', 'Source', 'Privileged', 'Holders'], function (r) { return [r.owner, r.entitlement, r.source, r.privileged ? 'Yes' : '', r.holders === null ? '—' : fmtNum(r.holders)]; }, 'Entitlements by owner')));
  }

  // Tenant > Rule usage
  function renderRuleUsage(w) {
    var H = owState().rules;
    var cb = el('input', { type: 'checkbox', checked: H.cloudRules });
    cb.addEventListener('change', function () { H.cloudRules = cb.checked; });
    var extras = el('label', { className: 'check', title: 'Starts an SP-Config export job in the tenant (it reads only, but the job shows in ISC).' }, cb, 'Also list cloud rules (SP-Config export)');
    if (!owRunBar(w, H, '/api/watch/rules/run', 'Find where rules are used', 'Every connector rule and cloud rule with the sources, policies, transforms and identity attributes that use it. Unused rules are cleanup candidates; rules used but missing break at run time.', extras,
      function () { return { cloudRules: H.cloudRules }; }, renderTenant)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.rules, 'rules'), stat(T.unused, 'not used anywhere', 'lose'), stat(T.missing, 'used but missing', 'lose')));
    w.appendChild(section('Rules', d.rows.length, filteredTable(H, d.rows, ['Rule', 'Kind', 'Used by', 'Finding'], function (r) {
      return [r.rule, r.kind, r.usedBy.length ? el('div', {}, r.usedBy.map(function (u) { return el('div', { className: 'small', text: u }); })) : '', r.finding ? pill(r.finding, 'lose') : ''];
    }, 'Rule usage')));
  }

  // ---------- Non-employees (NERM) page ----------
  function nmState() {
    if (!state.nm) state.nm = { tab: 'overview', settings: null, overview: { days: 30, endAttribute: '' }, sync: {}, sessions: { minDays: 0 }, risk: {}, users: {} };
    return state.nm;
  }
  var NM_TABS = [
    ['overview', 'End dates and sponsors', 'clock', 'Active non-employees past their end date or ending soon, and non-employees without a sponsor or whose sponsor has left.'],
    ['sync', 'NERM vs ISC', 'cols', 'Profiles whose status in NERM does not match their identity in ISC: terminated in NERM but still active in ISC, and the reverse.'],
    ['sessions', 'Waiting workflows', 'lifecycle', 'NERM workflow sessions still waiting for an approval, review, fulfilment or another step.'],
    ['risk', 'High risk', 'shield', 'Non-employees with the highest NERM risk level, active ones first.'],
    ['users', 'Portal users who left', 'people', 'Sponsors, managers and admins who can still sign in to NERM although their identity in ISC has left.']
  ];
  function renderNerm() {
    var N = nmState();
    var outer = $('nerm');
    outer.textContent = '';
    var w = el('div', { className: 'wrap', style: 'max-width:1240px' });
    outer.appendChild(w);
    w.appendChild(el('div', { className: 'rhead', style: 'margin-bottom:4px' }, el('span', { className: 'cat-ico', style: 'color:#0f766e;background:#ccfbf1' }, icon('people')),
      el('div', {}, el('h2', { text: 'Non-employees' }), el('p', { className: 'desc', text: 'Contractors, vendors and other non-employees in Non-Employee Risk Management (NERM), checked against ISC. Read-only: GET requests on seven NERM read endpoints only.' }))));
    if (!N.settings) {
      N.settings = 'loading';
      api('/api/nerm/settings').then(function (s) { N.settings = s; }, function () { N.settings = {}; }).then(function () { if (state.page === 'nerm') renderNerm(); });
    }
    var S = N.settings && N.settings !== 'loading' ? N.settings : {};
    var addr = el('input', { className: 'input', value: N.addrDraft !== undefined ? N.addrDraft : (S.address || ''), placeholder: 'acme or https://acme.nonemployee.com', style: 'max-width:320px', 'aria-label': 'NERM address' });
    addr.addEventListener('input', function () { N.addrDraft = addr.value; });
    w.appendChild(el('div', { className: 'card', style: 'padding:12px 16px' }, el('div', { className: 'bar' },
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'NERM address' }), addr),
      el('button', { className: 'btn', onclick: function () {
        api('/api/nerm/settings', 'PUT', { address: addr.value }).then(function (s) { N.settings = s; N.addrDraft = undefined; toast(s.address ? 'Saved' : 'Cleared'); renderNerm(); }, function (e) { toast(errorText(e)); });
      } }, 'Save'),
      el('span', { className: 'muted small', style: 'flex:1;min-width:260px', text: S.base ? 'Reads ' + S.base + ' with the same sign-in as ISC. The API client or token needs a NERM scope (nerm:api:read-only is enough).' : 'Uses the same sign-in as ISC: no second secret. The API client or token needs a NERM scope (nerm:api:read-only is enough).' }))));
    var tabs = el('div', { className: 'tabs', style: 'flex-wrap:wrap' });
    NM_TABS.forEach(function (t) { tabs.appendChild(el('button', { className: 'tab' + (N.tab === t[0] ? ' active' : ''), onclick: function () { N.tab = t[0]; renderNerm(); } }, icon(t[2]), t[1])); });
    w.appendChild(tabs);
    var spec = NM_TABS.filter(function (t) { return t[0] === N.tab; })[0];
    ({ overview: nmOverview, sync: nmSync, sessions: nmSessions, risk: nmRisk, users: nmUsers })[N.tab](w, N[N.tab], spec[3]);
  }
  function nmBar(w, H, kind, label, desc, extras, body) { return owRunBar(w, H, '/api/nerm/' + kind + '/run', label, desc, extras, body, renderNerm); }
  function nmProfileTable(H, rows, label, withEnd) {
    return filteredTable(H, rows, withEnd ? ['Profile', 'Type', 'End date', 'When', 'Sponsor'] : ['Profile', 'Type', 'Sponsor', 'Problem'], function (r) {
      return withEnd ? [r.name, r.type, r.endDate, pill(daysText(r.daysLeft), r.daysLeft < 0 || r.daysLeft <= 7 ? 'lose' : 'off'), r.sponsors] : [r.name, r.type, r.sponsors || '—', pill(r.sponsorProblem, 'lose')];
    }, label);
  }
  function nmOverview(w, H, desc) {
    var extras = el('div', { className: 'bar' },
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Ending within' }), numSelect(H, 'days', [[7, '7 days'], [14, '14 days'], [30, '30 days'], [60, '60 days'], [90, '90 days']], 'Ending within')),
      attrInput(H, 'endAttribute', 'End-date attribute (optional)', 'found automatically'));
    if (!nmBar(w, H, 'overview', 'Check non-employees', desc, extras, function () { return { days: H.days, endAttribute: H.endAttribute || undefined }; })) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.profiles, 'profiles'), stat(T.active, 'active'), stat(T.pastEnd, 'active past their end date', 'lose'), stat(T.ending, 'ending in ' + H.days + ' days'), stat(T.noSponsor, 'without a sponsor', 'lose'), stat(T.sponsorLeft, 'whose sponsor left', 'lose')));
    if (d.endAttribute || d.sponsorAttributes.length) w.appendChild(el('p', { className: 'muted small', text: [d.endAttribute ? 'End date from: ' + d.endAttribute : '', d.sponsorAttributes.length ? 'Sponsor from: ' + d.sponsorAttributes.join(', ') : ''].filter(Boolean).join(' · ') }));
    w.appendChild(section('By profile type', d.byType.length, simpleTable(['Profile type', 'Category', 'Active', 'On leave', 'Inactive', 'Terminated'], d.byType.map(function (b) { return [b.type, b.category, fmtNum(b.active), fmtNum(b.onLeave), fmtNum(b.inactive), fmtNum(b.terminated)]; }), 'Profiles by type')));
    if (d.pastEnd.length) w.appendChild(section('Active past their end date', d.pastEnd.length, nmProfileTable(H.past || (H.past = { data: d, job: H.job }), d.pastEnd, 'Active past end date', true)));
    if (d.ending.length) w.appendChild(section('Ending soon', d.ending.length, nmProfileTable(H.soon || (H.soon = { data: d, job: H.job }), d.ending, 'Ending soon', true)));
    if (d.sponsorIssues.length) w.appendChild(section('Sponsor problems', d.sponsorIssues.length, nmProfileTable(H.sp || (H.sp = { data: d, job: H.job }), d.sponsorIssues, 'Sponsor problems', false)));
  }
  function nmSync(w, H, desc) {
    if (!nmBar(w, H, 'sync', 'Compare with ISC', desc)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.synced, 'profiles of synced types'), stat(T.checked, 'matched to an identity'), stat(T.leftInNermActiveInIsc, 'left in NERM, active in ISC', 'lose'), stat(T.activeInNermLeftInIsc, 'active in NERM, inactive in ISC', 'lose'), stat(T.notInIsc, 'active but not in ISC', 'lose')));
    if (d.sources.length) w.appendChild(el('p', { className: 'muted small', text: 'Matched through the ISC source' + (d.sources.length > 1 ? 's ' : ' ') + d.sources.join(', ') + '.' }));
    if (!d.rows.length) return;
    w.appendChild(section('Out of step', d.rows.length, filteredTable(H, d.rows, ['Profile', 'Type', 'Status in NERM', 'Identity in ISC', 'State in ISC', 'Problem'], function (r) { return [r.profile, r.type, r.nermStatus, r.iscPerson, r.iscState, pill(r.problem, 'lose')]; }, 'NERM and ISC out of step')));
  }
  function nmSessions(w, H, desc) {
    var extras = el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Waiting at least' }), numSelect(H, 'minDays', [[0, 'any time'], [3, '3 days'], [7, '7 days'], [30, '30 days']], 'Minimum age'));
    if (!nmBar(w, H, 'sessions', 'Find waiting sessions', desc, extras, function () { return { minDays: H.minDays }; })) return;
    var d = H.data;
    w.appendChild(el('div', { className: 'bigstats' }, stat(d.totals.sessions, 'sessions'), stat(d.totals.waiting, 'waiting', 'lose')));
    w.appendChild(section('By status', d.byStatus.length, simpleTable(['Status', 'Sessions'], d.byStatus.map(function (b) { return [b.status.replace(/_/g, ' '), fmtNum(b.sessions)]; }), 'Sessions by status')));
    if (d.waiting.length) w.appendChild(section('Waiting', d.waiting.length, filteredTable(H, d.waiting, ['Workflow', 'Status', 'Profile', 'Age'], function (r) { return [r.workflow, r.status.replace(/_/g, ' '), r.profile, r.age === undefined || r.age === null ? '—' : r.age + ' days']; }, 'Waiting workflow sessions')));
  }
  function nmRisk(w, H, desc) {
    if (!nmBar(w, H, 'risk', 'Read risk', desc)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.scored, 'profiles with a risk score'), stat(T.high, 'at the highest level'), stat(T.highActive, 'of them active', 'lose')));
    if (d.rows.length) w.appendChild(section('Highest risk', d.rows.length, filteredTable(H, d.rows, ['Profile', 'Type', 'Status', 'Risk level', 'Score'], function (r) { return [r.profile, r.type, r.status, pill(r.level, 'lose'), r.score]; }, 'High-risk non-employees')));
  }
  function nmUsers(w, H, desc) {
    if (!nmBar(w, H, 'users', 'Check portal users', desc)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.users, 'NERM users'), stat(T.active, 'active'), stat(T.leftInIsc, 'active in NERM but left in ISC', 'lose'), stat(T.neverLoggedIn, 'active, never signed in')));
    if (d.rows.length) w.appendChild(section('Users who left', d.rows.length, filteredTable(H, d.rows, ['User', 'Email', 'Type', 'Last sign-in', 'State in ISC'], function (r) { return [r.user, r.email, r.type, r.lastLogin ? String(r.lastLogin).slice(0, 10) : 'never', pill(r.iscState, 'lose')]; }, 'NERM users who left')));
  }
