  // ---------- 0.27.0: Logs page; privileged access gained, accounts created outside ISC, sensitive changes, risk by person; joiner and leaver preview; stuck requests ----------
  function lgState() {
    if (!state.lg) {
      var saved = '';
      try { saved = localStorage.getItem('identityscope.logpath') || ''; } catch (e) { saved = ''; }
      state.lg = { tab: 'ccg', ccg: { path: saved, level: 'WARN', source: '', text: '', from: '', to: '', open: {} }, isc: { days: 2, source: '', failedOnly: true } };
    }
    return state.lg;
  }
  var LG_TABS = [
    ['ccg', 'Connector log (ccg.log)', 'file', 'Read the connector log of a Virtual Appliance from a copy on this computer: errors grouped and counted, per source, with the full error detail.'],
    ['isc', 'What ISC recorded', 'pulse', 'One timeline per source of what ISC itself recorded: aggregations, source changes, provisioning that ended with an error, and the state of the Virtual Appliances.']
  ];
  function tw() {
    if (!state.tw) state.tw = { priv: { remember: true }, outacct: { days: 7 }, sensitive: { days: 7 }, risk: { days: 7 }, upcoming: { days: 14, startDateAttribute: '', endDateAttribute: '', query: '' }, stuckreq: { hours: 24 } };
    return state.tw;
  }
  function renderLogs() {
    var L = lgState();
    var outer = $('logs');
    outer.textContent = '';
    var w = el('div', { className: 'wrap', style: 'max-width:1240px' });
    outer.appendChild(w);
    w.appendChild(el('div', { className: 'rhead', style: 'margin-bottom:4px' }, el('span', { className: 'cat-ico', style: 'color:#1d4ed8;background:#dbeafe' }, icon('file')),
      el('div', {}, el('h2', { text: 'Logs' }), el('p', { className: 'desc', text: 'Find out why a source failed without signing in to a server. Read-only; nothing from a log is stored or sent anywhere.' }))));
    var tabs = el('div', { className: 'tabs', style: 'flex-wrap:wrap' });
    LG_TABS.forEach(function (t) { tabs.appendChild(el('button', { className: 'tab' + (L.tab === t[0] ? ' active' : ''), onclick: function () { L.tab = t[0]; renderLogs(); } }, icon(t[2]), t[1])); });
    w.appendChild(tabs);
    var spec = LG_TABS.filter(function (t) { return t[0] === L.tab; })[0];
    if (L.tab === 'ccg') lgCcg(w, L.ccg, spec[3]); else lgIsc(w, L.isc, spec[3]);
  }
  function lgField(H, key, label, placeholder, width, type) {
    var i = el('input', { className: 'input', value: H[key] || '', placeholder: placeholder || '', style: 'max-width:' + (width || 200) + 'px', 'aria-label': label, type: type || 'text' });
    i.addEventListener('input', function () { H[key] = i.value; });
    return el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: label }), i);
  }
  function lgFilter(H) { return { level: H.level, source: H.source || undefined, text: H.text || undefined, from: H.from || undefined, to: H.to || undefined }; }
  function lgCcg(w, H, desc) {
    w.appendChild(el('p', { className: 'muted', style: 'margin:0 0 10px', text: desc }));
    w.appendChild(el('div', { className: 'note', text: 'ISC has no way to hand out ccg.log, so IdentityScope reads a copy: copy the file from the Virtual Appliance (/home/sailpoint/log/ccg.log) to this computer or a shared folder once, then give its path here or choose the file. A folder reads every log file in it, rotated and .gz files included.' }));
    var path = el('input', { className: 'input', value: H.path || '', placeholder: 'C:\\logs\\ccg.log   or   /home/me/va-logs', style: 'min-width:320px;flex:1', 'aria-label': 'Path of ccg.log or its folder on this computer' });
    path.addEventListener('input', function () { H.path = path.value; });
    var picker = el('input', { type: 'file', className: 'hidden', 'aria-label': 'Choose a log file', accept: '.log,.txt,.json,.jsonl,.gz,*/*' });
    var run = function () {
      try { localStorage.setItem('identityscope.logpath', H.path || ''); } catch (e) { /* not kept */ }
      H.open = {};
      runJobInto(H, '/api/logs/ccg/run', Object.assign({ path: H.path }, lgFilter(H)), renderLogs);
    };
    picker.addEventListener('change', function () {
      var f = picker.files && picker.files[0];
      if (!f) return;
      var q = lgFilter(H); q.name = f.name;
      var qs = Object.keys(q).filter(function (k) { return q[k]; }).map(function (k) { return k + '=' + encodeURIComponent(q[k]); }).join('&');
      H.busy = 'Reading ' + f.name + ' (' + fmtNum(Math.round(f.size / 1048576)) + ' MB)...'; H.error = null; H.data = null; H.open = {}; renderLogs();
      fetch('/api/logs/ccg/upload?' + qs, { method: 'POST', headers: { 'x-isc-reports-key': KEY, 'content-type': 'application/octet-stream' }, body: f }).then(function (res) {
        return res.json().then(function (d) { if (!res.ok) throw new Error(d.error || 'The file could not be read.'); return d; });
      }).then(function (r) {
        H.job = r.job;
        pollJob(r.job, function (m) { H.busy = m; renderLogs(); }, function (s) { H.busy = null; H.data = s.extra; renderLogs(); }, function (e) { H.busy = null; H.error = e; renderLogs(); });
      }, function (e) { H.busy = null; H.error = errorText(e); renderLogs(); });
    });
    var level = el('select', { className: 'input', style: 'width:auto', 'aria-label': 'Which lines' }, [['ERROR', 'Errors only'], ['WARN', 'Errors and warnings'], ['INFO', 'Everything but debug'], ['DEBUG', 'Everything']].map(function (o) { return el('option', { value: o[0], text: o[1] }); }));
    level.value = H.level;
    level.addEventListener('change', function () { H.level = level.value; });
    w.appendChild(el('div', { className: 'card', style: 'padding:12px 16px' },
      el('div', { className: 'bar' }, el('label', { className: 'field', style: 'margin:0;flex:1;min-width:320px' }, el('span', { className: 'lbl', text: 'File or folder on this computer' }), path),
        el('button', { className: 'btn primary', disabled: !!H.busy || !(H.path || '').trim(), onclick: run }, icon('play'), H.data ? 'Read again' : 'Read the log'),
        el('span', { className: 'muted small', text: 'or' }),
        el('button', { className: 'btn', disabled: !!H.busy, onclick: function () { picker.click(); } }, icon('file'), 'Choose a file'), picker),
      el('div', { className: 'bar', style: 'margin-top:10px' },
        el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Lines' }), level),
        lgField(H, 'source', 'Source name contains', 'e.g. Active Directory', 200),
        lgField(H, 'text', 'Message contains', 'e.g. timeout', 180),
        lgField(H, 'from', 'From', '', 200, 'datetime-local'),
        lgField(H, 'to', 'To', '', 200, 'datetime-local'))));
    // The path field must be enabled as soon as something is typed.
    path.addEventListener('input', function () { var b = w.querySelector('button.primary'); if (b) b.disabled = !!H.busy || !path.value.trim(); });
    if (H.busy) { w.appendChild(busyBox(H.busy)); return; }
    if (H.error) { w.appendChild(el('div', { className: 'error', text: H.error })); return; }
    if (!H.data) return;
    var d = H.data, T = d.totals;
    (d.notes || []).forEach(function (n) { w.appendChild(el('div', { className: 'note', text: n })); });
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.lines, 'lines in the file'), stat(T.matched, 'lines kept by the filter'), stat(T.errors, 'errors', 'lose'), stat(T.warnings, 'warnings', 'lose'), stat(T.groups, 'different errors and warnings'), stat(d.bySource.length, 'sources')));
    if (T.first) w.appendChild(el('p', { className: 'muted small', style: 'margin:-4px 0 12px', text: 'From ' + when16(T.first) + ' to ' + when16(T.last) + ' (times as written in the log, UTC). ' + (d.files || []).length + ' file' + ((d.files || []).length === 1 ? '' : 's') + ' read.' }));
    if (d.byHour.length > 1) {
      var max = Math.max.apply(null, d.byHour.map(function (h) { return h.errors + h.warnings; })) || 1;
      var strip = el('div', { style: 'display:flex;align-items:flex-end;gap:2px;height:64px;margin:4px 0 6px', role: 'img', 'aria-label': 'Errors and warnings per hour' });
      d.byHour.forEach(function (h) {
        var n = h.errors + h.warnings;
        strip.appendChild(el('div', { title: h.hour.replace('T', ' ') + ':00  ' + h.errors + ' errors, ' + h.warnings + ' warnings', style: 'flex:1;min-width:2px;max-width:18px;height:' + Math.max(2, Math.round(n * 60 / max)) + 'px;background:' + (h.errors ? '#dc2626' : n ? '#d97706' : '#e5e7eb') }));
      });
      w.appendChild(section('Errors and warnings per hour', d.byHour.length, el('div', {}, strip, el('div', { className: 'muted small', style: 'display:flex;justify-content:space-between' }, el('span', { text: d.byHour[0].hour.replace('T', ' ') + ':00' }), el('span', { text: d.byHour[d.byHour.length - 1].hour.replace('T', ' ') + ':00' })))));
    }
    if (d.bySource.length) w.appendChild(section('Per source', d.bySource.length, simpleTable(['Source', 'Type', 'Lines', 'Errors', 'Warnings', 'Last error', 'At'], d.bySource.map(function (r) {
      return [r.source, r.type, fmtNum(r.lines), r.errors ? pill(fmtNum(r.errors), 'lose') : '0', fmtNum(r.warnings), el('span', { className: 'small', text: r.lastError || '' }), when16(r.lastErrorAt)];
    }), 'Per source')));
    if (d.groups.length) {
      w.appendChild(section('Errors and warnings, repeats counted once', d.groups.length + (d.moreGroups || 0), filteredTable(H, d.groups, ['Level', 'Source', 'Operation', 'Times', 'First', 'Last', 'Message'], function (g) {
        var key = g.level + '|' + g.source + '|' + g.operation + '|' + g.pattern;
        var detail = el('div', { className: H.open[key] ? '' : 'hidden' }, el('pre', { className: 'small', style: 'white-space:pre-wrap;word-break:break-word;margin:6px 0 0;max-height:320px;overflow:auto', text: g.example + (g.exception ? '\n\n' + g.exception : '') }), g.logger ? el('div', { className: 'muted small', text: 'Logger: ' + g.logger }) : null);
        var btn = el('button', { className: 'linkbtn small', 'aria-expanded': String(!!H.open[key]), onclick: function () { H.open[key] = !H.open[key]; detail.classList.toggle('hidden', !H.open[key]); btn.setAttribute('aria-expanded', String(!!H.open[key])); btn.textContent = H.open[key] ? 'Hide detail' : 'Show detail'; } }, H.open[key] ? 'Hide detail' : 'Show detail');
        return [(/ERR|FATAL/.test(g.level) ? pill(g.level, 'lose') : el('span', { style: 'color:#92400e;font-weight:600', text: g.level })), g.source, g.operation, fmtNum(g.count), when16(g.first), when16(g.last), el('div', {}, el('div', { className: 'small', text: g.example.slice(0, 260) + (g.example.length > 260 ? '…' : '') }), btn, detail)];
      }, 'Errors and warnings')));
    } else w.appendChild(el('p', { className: 'muted', text: T.read ? 'No errors or warnings in what the filter kept.' : '' }));
    if (d.latest.length) w.appendChild(section('Latest lines kept by the filter', d.latest.length, simpleTable(['Time', 'Level', 'Source', 'Operation', 'Message'], d.latest.slice(0, 200).map(function (r) {
      return [when16(r.time), r.level, r.source, r.operation, el('span', { className: 'small', text: r.message.slice(0, 400) })];
    }), 'Latest lines')));
  }
  function lgIsc(w, H, desc) {
    var only = el('input', { type: 'checkbox', checked: !!H.failedOnly, 'aria-label': 'Only what failed' });
    only.addEventListener('change', function () { H.failedOnly = only.checked; });
    var extras = el('div', { className: 'bar' },
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'In the last' }), numSelect(H, 'days', [[1, '24 hours'], [2, '2 days'], [7, '7 days'], [14, '14 days'], [30, '30 days']], 'Period')),
      lgField(H, 'source', 'Source (exact name, optional)', 'all sources', 220),
      el('label', { style: 'display:flex;gap:6px;align-items:center' }, only, 'Only what failed'));
    if (!owRunBar(w, H, '/api/watch/source-log/run', 'Read what ISC recorded', desc, extras, function () { return { days: H.days, source: H.source || undefined, failedOnly: !!H.failedOnly }; }, renderLogs)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.events, 'aggregation and source events'), stat(T.failed, 'failed', 'lose'), stat(T.provisioningErrors, 'provisioning errors', 'lose'), stat(T.appliancesNotNormal, 'Virtual Appliances not normal', 'lose')));
    if (d.appliances.length) w.appendChild(section('Virtual Appliances now', d.appliances.length, simpleTable(['Cluster', 'Appliance', 'Status', 'Alert', 'Last seen', 'Sources on the cluster'], d.appliances.map(function (a) {
      return [a.cluster, a.client, a.status === 'NORMAL' ? a.status : pill(a.status || 'unknown', 'lose'), a.alert, when16(a.lastSeen), fmtNum(a.sources)];
    }), 'Virtual Appliances')));
    if (d.bySource.length) w.appendChild(section('Per source', d.bySource.length, simpleTable(['Source', 'Type', 'Aggregations', 'Failed', 'Last aggregation', 'Provisioning errors', 'Last error', 'Cluster'], d.bySource.map(function (r) {
      return [r.source, r.type, fmtNum(r.aggregations), r.failedAggregations ? pill(String(r.failedAggregations), 'lose') : '0', r.lastAggregation ? el('span', {}, when16(r.lastAggregation), ' ', /fail|error/i.test(r.lastAggregationStatus || '') ? pill(r.lastAggregationStatus, 'lose') : el('span', { className: 'muted small', text: r.lastAggregationStatus || '' })) : '', r.provisioningErrors ? pill(String(r.provisioningErrors), 'lose') : '0', el('span', { className: 'small', text: r.lastError || '' }), r.cluster ? el('span', {}, r.cluster, r.clusterStatus && r.clusterStatus !== 'NORMAL' ? el('div', {}, pill(r.clusterStatus, 'lose')) : null) : ''];
    }), 'Per source')));
    if (d.rows.length) w.appendChild(section('Timeline', d.rows.length + (d.more || 0), filteredTable(H, d.rows, ['When', 'Source', 'Kind', 'Status', 'What', 'Detail', 'Who'], function (r) {
      return [when16(r.when), r.source, r.kind, /fail|error/i.test(r.status) ? pill(r.status, 'lose') : r.status, r.what, el('span', { className: 'small', style: 'word-break:break-word', text: r.detail }), r.who];
    }, 'Timeline')));
    else w.appendChild(el('p', { className: 'muted', text: 'ISC recorded nothing ' + (H.failedOnly ? 'that failed ' : '') + 'in the period.' }));
  }

  // Warnings > Threat signals > Privileged access gained
  function wnPrivGained(w, _H, desc) {
    var H = tw().priv;
    var keep = el('input', { type: 'checkbox', checked: H.remember !== false, 'aria-label': 'Remember this look' });
    keep.addEventListener('change', function () { H.remember = keep.checked; });
    var extras = el('label', { style: 'display:flex;gap:6px;align-items:center', title: 'Untick to compare again with the same earlier look' }, keep, 'Remember this look for next time');
    threatNote(w);
    if (!mdRun(w, H, 'priv-gained', 'Find new privileged access', desc, extras, function () { return { remember: H.remember !== false }; }, renderWarnings)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.holdings, 'privileged entitlements held'), stat(T.people, 'identities holding them'), stat(d.baseline ? null : T.fresh, 'gained since the previous look'), stat(d.baseline ? null : T.outside, 'of those with no ISC record', 'lose'), stat(d.baseline ? null : T.lost, 'no longer held')));
    if (d.since) w.appendChild(el('p', { className: 'muted small', style: 'margin:-4px 0 12px', text: 'Compared with the look of ' + when16(d.since) + '. Findings of the last 90 days stay listed while the identity still holds the access.' }));
    var fresh = {}; (d.freshKeys || []).forEach(function (k) { fresh[k] = true; });
    if (d.findings && d.findings.length) w.appendChild(section('Privileged access gained', d.findings.length + (d.more || 0), filteredTable(H, d.findings, ['Found', 'Identity', 'Privileged entitlement', 'Source', 'Held', 'How it got there', 'Requested by'], function (r) {
      return [el('span', {}, r.found.slice(0, 10), fresh[r.key] ? el('div', {}, pill('new', 'gain')) : null), el('span', {}, r.person, el('div', { className: 'muted small', text: r.personState + (r.newPerson ? ' · new identity' : '') })), r.entitlement, r.source, r.via, r.how === 'No ISC record' ? pill(r.how, 'lose') : el('span', {}, r.how, r.when ? el('div', { className: 'muted small', text: when16(r.when) }) : null), r.requestedBy || ''];
    }, 'Privileged access gained')));
    else if (!d.baseline) w.appendChild(el('p', { className: 'muted', text: 'Nobody gained a privileged entitlement since the previous look.' }));
  }
  // Warnings > Threat signals > Accounts created outside ISC
  function wnOutsideAccounts(w, _H, desc) {
    var H = tw().outacct;
    var extras = el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Appeared in the last' }), numSelect(H, 'days', [[1, '24 hours'], [7, '7 days'], [14, '14 days'], [30, '30 days'], [90, '90 days']], 'Period'));
    threatNote(w);
    if (!mdRun(w, H, 'outside-accounts', 'Find accounts created outside ISC', desc, extras, function () { return { days: H.days }; }, renderWarnings)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.accounts, 'accounts ISC did not create'), stat(T.uncorrelated, 'owned by nobody', 'lose'), stat(T.ownerLeft, 'owner has left', 'lose'), stat(T.withAccess, 'already have access'), stat(T.provisioned, 'new accounts ISC created itself')));
    if (d.bySource.length) w.appendChild(section('Per source', d.bySource.length, simpleTable(['Source', 'New accounts not created by ISC', 'Accounts on the source', 'Note'], d.bySource.map(function (r) { return [r.source, fmtNum(r.fresh), r.total === null ? '—' : fmtNum(r.total), el('span', { className: 'muted small', text: r.note })]; }), 'Per source')));
    if (d.rows.length) w.appendChild(section('Accounts', d.rows.length + (d.more || 0), filteredTable(H, d.rows, ['Appeared', 'Account', 'Source', 'Owner', 'Has access', 'State', 'Signals'], function (r) {
      return [when16(r.created), el('span', {}, r.account, r.nativeIdentity && r.nativeIdentity !== r.account ? el('div', { className: 'muted small', style: 'word-break:break-all', text: r.nativeIdentity }) : null), r.source, el('span', {}, r.owner || '—', el('div', { className: 'muted small', text: r.ownerState })), r.hasEntitlements ? 'yes' : 'no', r.disabled ? 'disabled' : 'enabled', r.signals.length ? (r.signals[0] === 'Source newly connected' ? el('span', { className: 'muted small', text: r.signals[0] }) : sigList(r.signals)) : ''];
    }, 'Accounts created outside ISC')));
    else w.appendChild(el('p', { className: 'muted', text: 'No account appeared in the period that ISC did not create itself.' }));
  }
  // Warnings > Threat signals > Sensitive changes
  function wnSensitive(w, _H, desc) {
    var H = tw().sensitive;
    var extras = el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Compared with' }), numSelect(H, 'days', [[1, 'yesterday or before'], [7, 'a week ago or before'], [30, 'a month ago or before'], [90, '3 months ago or before']], 'Compared with'));
    threatNote(w);
    if (!mdRun(w, H, 'sensitive', 'Find sensitive changes', desc, extras, function () { return { days: H.days }; }, renderWarnings)) return;
    var d = H.data, T = d.totals;
    if (d.baseline) return;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.high, 'high', 'lose'), stat(T.medium, 'medium'), stat(T.credentials, 'new API credentials'), stat(T.areas, 'areas touched')));
    if (d.rows.length) w.appendChild(section('Changes since ' + d.from, d.rows.length + (d.more || 0), filteredTable(H, d.rows, ['Severity', 'Area', 'Object', 'Change', 'Why it matters', 'Who', 'When'], function (r) {
      return [r.severity === 'high' ? pill('high', 'lose') : 'medium', r.area, r.object, el('span', { className: 'small', style: 'word-break:break-word', text: r.change }), el('span', { className: 'muted small', text: r.why }), r.who, when16(r.when)];
    }, 'Sensitive changes')));
    else w.appendChild(el('p', { className: 'muted', text: 'Nothing that touches a control changed since ' + d.from + '.' }));
  }
  // Warnings > Threat signals > Risk by person
  function wnRisk(w, _H, desc) {
    var H = tw().risk;
    var extras = el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Signals of the last' }), numSelect(H, 'days', [[1, '24 hours'], [7, '7 days'], [14, '14 days'], [30, '30 days']], 'Period'));
    threatNote(w);
    if (!mdRun(w, H, 'risk', 'Add up the signals', desc, extras, function () { return { days: H.days }; }, renderWarnings)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.people, 'identities with a signal'), stat(T.several, 'on more than one screen', 'lose'), stat(T.signals, 'signals in all')));
    if (d.rows.length) w.appendChild(section('Identities, highest first', d.rows.length + (d.more || 0), filteredTable(H, d.rows, ['Identity', 'Score', 'Screens', 'Signals'], function (r) {
      return [r.person, r.screens > 1 ? pill(String(r.score), 'lose') : String(r.score), String(r.screens), el('div', {}, r.signals.map(function (s) { return el('div', { className: 'small', text: s }); }))];
    }, 'Risk by identity')));
    else w.appendChild(el('p', { className: 'muted', text: 'No identity has a signal in the period.' }));
  }
  // Warnings > Joiners, movers, leavers > Coming up
  function wnUpcoming(w, _H, desc) {
    var H = tw().upcoming;
    var q = el('input', { className: 'input', value: H.query || '', placeholder: 'e.g. attributes.country:US', style: 'max-width:220px', 'aria-label': 'Only identities matching (search query, optional)' });
    q.addEventListener('input', function () { H.query = q.value; });
    var extras = el('div', { className: 'bar' },
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Next' }), numSelect(H, 'days', [[3, '3 days'], [7, '7 days'], [14, '14 days'], [30, '30 days'], [90, '90 days']], 'Period')),
      attrInput(H, 'startDateAttribute', 'Start-date attribute', 'startDate'), attrInput(H, 'endDateAttribute', 'End-date attribute', 'endDate'),
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Only identities matching (optional)' }), q));
    if (!mdRun(w, H, 'jml-preview', 'Show who is coming up', desc, extras, function () { return { days: H.days, startDateAttribute: H.startDateAttribute || undefined, endDateAttribute: H.endDateAttribute || undefined, query: H.query || undefined }; }, renderWarnings)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.starts, 'start in the period'), stat(T.ends, 'end in the period'), stat(T.findings, 'with something to check', 'lose'), stat(T.checked, 'identities read')));
    var busy = d.perDay.filter(function (p) { return p.starts || p.ends; });
    if (busy.length) w.appendChild(section('Per day', busy.length, simpleTable(['Day', 'Start', 'End'], busy.map(function (p) { return [p.day, p.starts ? fmtNum(p.starts) : '', p.ends ? fmtNum(p.ends) : '']; }), 'Per day')));
    if (d.rows.length) w.appendChild(section('Identities', d.rows.length + (d.more || 0), filteredTable(H, d.rows, ['Date', 'Kind', 'Identity', 'Manager', 'Identity profile', 'Lifecycle state now', 'Accounts', 'Access', 'To check'], function (r) {
      return [el('span', {}, r.date, el('div', { className: 'muted small', text: daysText(r.inDays) })), pill(r.kind, r.kind === 'Ends' ? 'lose' : 'gain'), el('span', {}, r.person, r.email ? el('div', { className: 'muted small', text: r.email }) : null), r.manager || '', r.profile, el('span', {}, r.lifecycle, r.stateNow ? el('div', { className: 'muted small', text: r.stateNow }) : null), r.accounts === null ? '' : fmtNum(r.accounts), r.access === null ? '' : fmtNum(r.access), r.findings.length ? sigList(r.findings) : ''];
    }, 'Joiners and leavers coming up')));
    else w.appendChild(el('p', { className: 'muted', text: 'Nobody has a start or end date in the period.' }));
    if (d.states.length) w.appendChild(section('What the lifecycle states of these identity profiles do', d.states.length, simpleTable(['Identity profile', 'Lifecycle state', 'Kind', 'Accounts', 'Removes all access', 'Findings'], d.states.map(function (s) {
      return [s.profile, el('span', {}, s.state, s.enabled ? null : el('span', { className: 'muted small', text: ' (off)' })), s.kind === 'leaver' ? 'leaver state' : 'active state', el('span', { className: 'small', text: s.accounts }), s.removesAccess ? 'yes' : 'no', s.findings.length ? sigList(s.findings) : ''];
    }), 'Lifecycle states')));
  }
  // Warnings > Requests and reviews > Stuck requests
  function wnStuckReq(w, _H, desc) {
    var H = tw().stuckreq;
    var extras = el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Running for more than' }), numSelect(H, 'hours', [[4, '4 hours'], [24, '1 day'], [72, '3 days'], [168, '7 days'], [720, '30 days']], 'Running for more than'));
    if (!mdRun(w, H, 'stuck-requests', 'Find stuck requests', desc, extras, function () { return { hours: H.hours }; }, renderWarnings)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.running, 'requests still running'), stat(T.stuck, 'longer than the limit', 'lose'), stat(T.approval, 'waiting in approval'), stat(T.provisioning, 'waiting in provisioning'), stat(T.churningSources, 'sources ISC keeps re-sending to', 'lose')));
    if (d.byPhase.length) w.appendChild(section('Where they wait', d.byPhase.length, simpleTable(['Phase', 'Requests', 'Oldest'], d.byPhase.map(function (p) { return [p.phase, fmtNum(p.requests), hrs(p.oldestHours)]; }), 'Where they wait')));
    if (d.churn.length) w.appendChild(section('Sources ISC keeps sending the same change to (last 2 days)', d.churn.length, simpleTable(['Source', 'Repeated changes', 'Identities', 'Example'], d.churn.map(function (c) { return [c.source, pill(fmtNum(c.changes), 'lose'), fmtNum(c.people), el('span', { className: 'small', text: c.example })]; }), 'Churning sources')));
    if (d.rows.length) w.appendChild(section('Stuck requests', d.rows.length + (d.more || 0), filteredTable(H, d.rows, ['Submitted', 'Running', 'Access', 'Requested for', 'Phase', 'Waiting on', 'Why'], function (r) {
      return [when16(r.submitted), hrs(r.hours), el('span', {}, r.access, el('div', { className: 'muted small', text: r.type })), el('span', {}, r.requestedFor, r.requestedBy && r.requestedBy !== r.requestedFor ? el('div', { className: 'muted small', text: 'by ' + r.requestedBy }) : null), el('span', {}, r.phase, r.phaseHours === null ? null : el('div', { className: 'muted small', text: 'for ' + hrs(r.phaseHours) })), r.waitingOn, el('span', {}, r.reason, r.errors ? el('div', { className: 'small', style: 'color:var(--danger)', text: r.errors }) : null)];
    }, 'Stuck requests')));
    else w.appendChild(el('p', { className: 'muted', text: 'No request has been running that long.' }));
  }
