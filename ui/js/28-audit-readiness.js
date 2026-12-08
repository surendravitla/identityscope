  // ---------- Audit readiness: access outliers, review coverage, provisioning speed (Audit); identity data (Warnings) ----------
  function arState() {
    if (!state.ar) state.ar = { outliers: { groupBy: 'department', factor: 3 }, coverage: { months: 12 }, speed: { days: 30, limit: 24 }, quality: { attribute: 'department' } };
    return state.ar;
  }
  function arRunBar(w, H, path, label, desc, extras, body, rerender) {
    w.appendChild(el('div', { className: 'bar', style: 'margin-bottom:14px' }, el('span', { className: 'muted', style: 'flex:1;min-width:260px', text: desc }), extras || null,
      el('button', { className: 'btn primary', disabled: !!H.busy, onclick: function () { runJobInto(H, '/api/audit/' + path + '/run', body ? body() : {}, rerender); } }, icon('play'), H.data ? 'Read again' : label)));
    if (H.busy) { w.appendChild(busyBox(H.busy)); return false; }
    if (H.error) { w.appendChild(el('div', { className: 'error', text: H.error })); return false; }
    if (!H.data) return false;
    (H.data.notes || []).forEach(function (n) { w.appendChild(note(n)); });
    return true;
  }
  function attrInput(H, key, label, placeholder) {
    var i = el('input', { className: 'input', value: H[key] || '', placeholder: placeholder, style: 'max-width:180px', 'aria-label': label });
    i.addEventListener('input', function () { H[key] = i.value.trim(); });
    return el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: label }), i);
  }
  function numSelect(H, key, options, label) {
    var s = el('select', { className: 'input', style: 'width:auto', 'aria-label': label }, options.map(function (o) { return el('option', { value: String(o[0]), text: o[1] }); }));
    s.value = String(H[key]);
    s.addEventListener('change', function () { H[key] = Number(s.value); });
    return s;
  }
  function hoursText(h) { return h < 1 ? Math.round(h * 60) + ' min' : h < 48 ? (Math.round(h * 10) / 10) + ' h' : (Math.round(h / 2.4) / 10) + ' days'; }

  // access outliers
  function renderOutliers(w) {
    var H = arState().outliers;
    var extras = el('div', { className: 'bar' }, attrInput(H, 'groupBy', 'Compare identities by attribute', 'department'),
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Outlier when at least' }), numSelect(H, 'factor', [[2, '2× the group median'], [3, '3× the group median'], [5, '5× the group median']], 'Outlier factor')));
    if (!arRunBar(w, H, 'outliers', 'Find outliers', 'Identities with far more access than others in the same group. Groups need at least 5 identities; a difference of 10 items or more counts.', extras, function () { return { groupBy: H.groupBy || 'department', factor: H.factor }; }, renderAudit)) return;
    var d = H.data;
    w.appendChild(el('div', { className: 'bigstats' }, stat(d.rows.length, 'outliers', 'lose'), stat(d.groups.length, 'groups compared'), stat(d.checked, 'active identities checked'), stat(d.skippedSmallGroups, 'in groups too small to compare')));
    if (d.rows.length) w.appendChild(section('Outliers', d.rows.length, el('div', {}, el('div', { className: 'bar', style: 'justify-content:flex-end;margin-bottom:8px' }, downloads(H.job)),
      simpleTable(['Identity', 'Group (' + d.groupBy + ')', 'Access items', 'Group median', 'Times', 'Entitlements', 'Roles'], d.rows.slice(0, 2000).map(function (r) {
        return [el('span', {}, r.person, r.email ? el('div', { className: 'muted small', text: r.email }) : null), r.group, r.access, r.groupMedian, pill(r.times + '×', r.times >= 5 ? 'lose' : 'off'), r.entitlements, r.roles];
      }), 'Access outliers'))));
    else if (d.groups.length) w.appendChild(el('div', { className: 'banner ok' }, el('b', { text: 'No outliers at this level' })));
    if (d.groups.length) w.appendChild(section('Groups', d.groups.length, simpleTable(['Group', 'Identities', 'Median access items', 'Outliers'], d.groups.slice(0, 500).map(function (g) { return [g.group, g.people, g.median, g.outliers]; }), 'Groups compared')));
    w.appendChild(el('p', { className: 'muted small', text: 'Access items are what ISC counts for each identity (entitlements, roles and access profiles). An outlier is not wrong by itself: admins and long-serving staff often have more. Use it to pick whom to review first.' }));
  }

  // certification coverage
  function renderCoverage(w) {
    var H = arState().coverage;
    var extras = numSelect(H, 'months', [[6, 'Last 6 months'], [12, 'Last 12 months'], [24, 'Last 24 months']], 'Period');
    if (!arRunBar(w, H, 'coverage', 'Check coverage', 'Which sources and privileged entitlements a certification reviewed in the period, and which none did.', extras, function () { return { months: H.months }; }, renderAudit)) return;
    var d = H.data, P = d.privileged;
    var srcTotal = d.sources.length + d.notReviewedSources.length;
    w.appendChild(el('div', { className: 'bigstats' }, stat(d.campaigns, 'campaigns in ' + d.months + ' months'), stat(d.reviewItems, 'review items'),
      stat(d.notReviewedSources.length, 'of ' + fmtNum(srcTotal) + ' sources not reviewed', 'lose'), stat(P.notReviewed.length, 'of ' + fmtNum(P.total) + ' privileged entitlements not reviewed', 'lose')));
    w.appendChild(el('div', { className: 'bar', style: 'justify-content:flex-end;margin-bottom:8px' }, downloads(H.job)));
    if (d.notReviewedSources.length) w.appendChild(section('Sources no certification reviewed', d.notReviewedSources.length, el('div', { style: 'display:flex;flex-wrap:wrap;gap:6px' }, d.notReviewedSources.map(function (s) { return pill(s, 'lose'); }))));
    if (P.notReviewed.length) w.appendChild(section('Privileged entitlements not reviewed', P.notReviewed.length, simpleTable(['Entitlement', 'Source'], P.notReviewed.slice(0, 2000).map(function (x) { return [x.name, x.source]; }), 'Privileged entitlements not reviewed')));
    if (d.sources.length) w.appendChild(section('Reviewed sources', d.sources.length, simpleTable(['Source', 'Items reviewed', 'Latest review', 'Campaigns'], d.sources.map(function (s) { return [s.source, s.reviewedItems, s.lastReviewed ? s.lastReviewed.slice(0, 10) : null, s.campaigns.slice(0, 3).join(', ') + (s.campaigns.length > 3 ? ' +' + (s.campaigns.length - 3) : '')]; }), 'Reviewed sources')));
    if (d.byAccessType.length) w.appendChild(el('p', { className: 'muted small', text: 'Review items by type: ' + d.byAccessType.map(function (x) { return x.type.toLowerCase().replace(/_/g, ' ') + ' ' + fmtNum(x.items); }).join(', ') + '. Roles and access profiles count for the source of their entitlements only when ISC names it in the review item. A campaign still running counts as reviewing what it contains.' }));
  }

  // provisioning speed
  function renderSpeed(w) {
    var H = arState().speed;
    var extras = el('div', { className: 'bar' }, numSelect(H, 'days', [[7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days']], 'Period'),
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Removals should take at most' }), numSelect(H, 'limit', [[4, '4 hours'], [24, '24 hours'], [48, '48 hours'], [72, '3 days']], 'Removal limit')));
    extras.appendChild(srcFilter(H, renderAudit));
    if (!arRunBar(w, H, 'speed', 'Measure', 'How long account changes take per source, and access removals (disable, delete) that were slow or are still not done.', extras, function () { return { days: H.days, removalLimitHours: H.limit, sourceIds: H.sourceIds }; }, renderAudit)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.changes, 'account changes'), stat(T.removals, 'removals'), stat(T.openRemovals, 'removals still not done after ' + d.removalLimitHours + ' h', 'lose'), stat(T.slowRemovals, 'removals that took longer', 'lose')));
    if (d.slow.length) w.appendChild(section('Slow or open removals', d.slow.length, el('div', {}, el('div', { className: 'bar', style: 'justify-content:flex-end;margin-bottom:8px' }, downloads(H.job)),
      simpleTable(['Identity', 'Source', 'Change', 'Started (UTC)', 'Took', 'State'], d.slow.slice(0, 2000).map(function (x) { return [x.person, x.source, x.op, x.started.slice(0, 16).replace('T', ' '), hoursText(x.hours), pill(x.state, x.state === 'not done' ? 'lose' : 'off')]; }), 'Slow or open removals'))));
    else if (T.removals) w.appendChild(el('div', { className: 'banner ok' }, el('b', { text: 'Every removal finished within ' + d.removalLimitHours + ' hours' })));
    if (d.rows.length) w.appendChild(section('By source', d.rows.length, simpleTable(['Source', 'Change', 'Count', 'Median', '90% within', 'Longest', 'Over the limit'], d.rows.map(function (r) {
      return [r.source, r.op, r.count, hoursText(r.medianHours), hoursText(r.p90Hours), hoursText(r.maxHours), r.slower ? pill(String(r.slower), 'lose') : 0];
    }), 'Provisioning speed by source')));
  }

  // identity data quality (Warnings tab)
  function wnQuality(w, H, desc) {
    var A = arState().quality;
    var extras = attrInput(A, 'attribute', 'Attribute everyone should have', 'department');
    if (!arRunBar(w, A, 'quality', 'Check identity data', desc, extras, function () { return { attribute: A.attribute || 'department' }; }, renderWarnings)) return;
    var d = A.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.noManager, 'without a manager', 'lose'), stat(T.noEmail, 'without an email', 'lose'), stat(T.noAttribute, 'without ' + d.attribute, 'lose'), stat(T.sharedEmail, 'sharing an email', 'lose'), stat(d.checked, 'active identities checked')));
    if (d.sharedEmails.length) w.appendChild(section('Emails used by more than one identity', d.sharedEmails.length, simpleTable(['Email', 'Identities'], d.sharedEmails.map(function (s) { return [s.email, s.people.join(', ')]; }), 'Shared emails')));
    if (!d.rows.length) { w.appendChild(el('div', { className: 'banner ok' }, el('b', { text: 'No gaps found' }))); return; }
    var f = el('input', { className: 'input', placeholder: 'Filter by identity or issue...', value: A.q || '', style: 'max-width:280px', 'aria-label': 'Filter' });
    var box = el('div');
    var draw = function () {
      var q = (A.q || '').toLowerCase();
      var list = d.rows.filter(function (r) { return !q || (r.person + ' ' + r.issue).toLowerCase().indexOf(q) >= 0; });
      box.textContent = '';
      box.appendChild(simpleTable(['Identity', 'Email', 'Lifecycle state', 'Issue'], list.slice(0, 2000).map(function (r) { return [r.person, r.email, r.lifecycle, r.issue]; }), 'Identity data issues'));
      if (list.length > 2000 || d.more) box.appendChild(el('p', { className: 'muted small', text: 'Showing the first 2,000. The download has all of them.' }));
    };
    f.addEventListener('input', function () { A.q = f.value; draw(); });
    w.appendChild(section('Issues', d.rows.length + (d.more || 0), el('div', {}, el('div', { className: 'bar', style: 'margin-bottom:10px' }, f, el('span', { style: 'flex:1' }), downloads(A.job)), box)));
    draw();
    w.appendChild(el('p', { className: 'muted small', text: 'Missing managers break approvals and manager certifications; missing emails break notifications; shared emails often mean duplicate identities or test accounts. Fix them in the HR source, not in ISC.' }));
  }
