  // ---------- Audit (Certifications, Separation of duties, Review coverage, Access outliers, Provisioning speed, Change history, Evidence pack) ----------
  state.au = { tab: 'certs' };
  function renderAudit() {
    var outer = $('certs');
    outer.textContent = '';
    var w = el('div', { className: 'wrap', style: 'max-width:1240px' });
    outer.appendChild(w);
    w.appendChild(el('div', { className: 'rhead', style: 'margin-bottom:4px' }, el('span', { className: 'cat-ico', style: 'color:#be185d;background:#fce8f1' }, icon('cert')),
      el('div', {}, el('h2', { text: 'Audit' }), el('p', { className: 'desc', text: 'Certifications, separation of duties, review coverage, access outliers, provisioning speed, configuration changes and a ready-made evidence pack for auditors. Read-only.' }))));
    var tabs = el('div', { className: 'tabs', style: 'flex-wrap:wrap' });
    [['certs', 'Certifications', 'cert'], ['sod', 'Separation of duties', 'shield'], ['coverage', 'Review coverage', 'eye'], ['outliers', 'Access outliers', 'people'], ['speed', 'Provisioning speed', 'pulse'], ['adminaccts', 'Admin accounts', 'shield'], ['exceptions', 'Exceptions', 'file'], ['trail', 'Request trail', 'file'], ['chain', 'Approver chain', 'people'], ['leavertimes', 'Leaver removal times', 'clock'], ['attrhist', 'Attribute changes', 'lifecycle'], ['deleted', 'Deleted items', 'file'], ['owners', 'Entitlement owners', 'people'], ['changes', 'Change history', 'clock'], ['evidence', 'Evidence pack', 'download']].forEach(function (t) {
      tabs.appendChild(el('button', { className: 'tab' + (state.au.tab === t[0] ? ' active' : ''), onclick: function () { state.au.tab = t[0]; renderAudit(); } }, icon(t[2]), t[1]));
    });
    w.appendChild(tabs);
    if (state.au.tab === 'sod') renderSod(w);
    else if (state.au.tab === 'changes') renderChanges(w);
    else if (state.au.tab === 'evidence') renderEvidence(w);
    else if (state.au.tab === 'coverage') renderCoverage(w);
    else if (state.au.tab === 'outliers') renderOutliers(w);
    else if (state.au.tab === 'speed') renderSpeed(w);
    else if (state.au.tab === 'adminaccts') renderAdminAccounts(w);
    else if (state.au.tab === 'exceptions') renderExceptions(w);
    else if (state.au.tab === 'trail') renderRequestTrail(w);
    else if (state.au.tab === 'chain') renderApproverChain(w);
    else if (state.au.tab === 'leavertimes') renderLeaverTimes(w);
    else if (state.au.tab === 'attrhist') renderAttrHistory(w);
    else if (state.au.tab === 'deleted') renderDeleted(w);
    else if (state.au.tab === 'owners') renderOwners(w);
    else certsTab(w);
  }
  function moneyText(n, cur) { return n === null || n === undefined ? '—' : (cur ? cur + ' ' : '') + Number(n).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 }); }
  function loadInsightSettings(then) {
    api('/api/insights/settings').then(function (s) { state.ins = s; then(); }).catch(function (e) { toast(errorText(e)); });
  }

  // separation of duties
  state.sd = {};
  function renderSod(w) {
    var S = state.sd;
    if (!state.ins) { w.appendChild(el('div', { className: 'progress' }, el('span', { className: 'spinner' }), 'Loading...')); loadInsightSettings(renderAudit); return; }
    if (!S.rules) S.rules = clone(state.ins.sod || []);
    var msg = el('div');
    var list = el('div');
    var draw = function () {
      list.textContent = '';
      if (!S.rules.length) list.appendChild(el('div', { className: 'muted', style: 'margin-bottom:10px', text: 'No rules yet. Example: "Create vendor" and "Approve payment" should not be held by the same person.' }));
      S.rules.forEach(function (r, i) {
        var name = el('input', { className: 'input', value: r.name || '', placeholder: 'Rule name, e.g. Create and approve payments' });
        name.addEventListener('input', function () { r.name = name.value; });
        var desc = el('input', { className: 'input', value: r.description || '', placeholder: 'Why (optional), e.g. SOX control FIN-07' });
        desc.addEventListener('input', function () { r.description = desc.value; });
        list.appendChild(el('div', { className: 'card', style: 'margin-bottom:10px;padding:14px' },
          el('div', { className: 'grid', style: 'grid-template-columns:1fr 1fr auto;align-items:end' },
            el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Rule' }), name),
            el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Reason' }), desc),
            el('button', { className: 'btn ghost sm', title: 'Remove rule', onclick: function () { S.rules.splice(i, 1); draw(); } }, icon('trash'))),
          el('div', { className: 'grid', style: 'grid-template-columns:1fr 1fr;margin-top:10px' },
            el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Side A: any of' }), tokenInput({ value: r.sideA || [], placeholder: 'Access name, e.g. SF Admin (Salesforce)', onChange: function (v) { r.sideA = v; } })),
            el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Side B: any of' }), tokenInput({ value: r.sideB || [], placeholder: 'Access name, e.g. Approve Payments', onChange: function (v) { r.sideB = v; } })))));
      });
    };
    draw();
    w.appendChild(section('Rules', S.rules.length, el('div', {},
      el('p', { className: 'muted small', style: 'margin-top:0', text: 'A person breaks a rule when they hold at least one item of side A and one of side B. Use the name of an entitlement, access profile or role as ISC shows it; add the source in brackets to be exact: "Domain Admins (Active Directory)". Matching ignores case.' }),
      list,
      el('div', { className: 'bar' },
        el('button', { className: 'btn', onclick: function () { S.rules.push({ name: '', sideA: [], sideB: [] }); draw(); } }, icon('plus'), 'Add rule'),
        el('button', { className: 'btn', onclick: function () {
          msg.textContent = '';
          api('/api/sod/rules', 'PUT', { rules: S.rules }).then(function () { state.ins.sod = clone(S.rules); toast('Rules saved'); }).catch(function (e) { msg.appendChild(el('div', { className: 'error', text: errorText(e) })); });
        } }, icon('save'), 'Save rules'),
        el('span', { style: 'flex:1' }),
        el('button', { className: 'btn primary', disabled: !!S.busy, onclick: function () {
          msg.textContent = '';
          api('/api/sod/rules', 'PUT', { rules: S.rules }).then(function () { state.ins.sod = clone(S.rules); runJobInto(S, '/api/sod/run', {}, renderAudit); }).catch(function (e) { msg.appendChild(el('div', { className: 'error', text: errorText(e) })); });
        } }, icon('play'), S.data ? 'Check again' : 'Save and check')),
      msg)));
    if (S.busy) { w.appendChild(busyBox(S.busy)); return; }
    if (S.error) { w.appendChild(el('div', { className: 'error', text: S.error })); return; }
    var d = S.data;
    if (!d) return;
    d.notes.forEach(function (n) { w.appendChild(el('div', { className: 'note', text: n })); });
    w.appendChild(el('div', { className: 'banner ' + (d.violations.length ? 'bad' : 'ok') }, el('b', { text: d.violations.length ? fmtNum(d.violations.length) + ' violation' + (d.violations.length > 1 ? 's' : '') : 'No violations' }), el('span', { className: 'muted', text: fmtNum(d.peopleChecked) + ' people checked' }), el('span', { style: 'flex:1' }), downloads(S.job)));
    w.appendChild(section('Per rule', null, simpleTable(['Rule', 'Reason', 'People'], d.rules.map(function (r) { return [r.name, r.description, r.violations ? el('span', { className: 'chg lose', text: String(r.violations) }) : 0]; }))));
    if (d.violations.length) w.appendChild(section('People who break a rule', d.violations.length, simpleTable(['Rule', 'Person', 'Username', 'Lifecycle state', 'Holds (side A)', 'Holds (side B)'], d.violations.slice(0, 2000).map(function (v) {
      return [v.rule, el('button', { className: 'btn link', style: 'padding:0', text: v.person, onclick: function () { openPerson(v.personId); } }), v.username, v.lifecycleState, v.heldA.join(', '), v.heldB.join(', ')];
    }))));
  }

  // configuration change history
  state.ch = {};
  function changeTable(d, labels) {
    var box = el('div');
    box.appendChild(simpleTable(['Type', labels[1], labels[0], 'Changed', 'Unchanged'], d.kinds.map(function (k) {
      return [k.label, k.error ? el('span', { className: 'chg lose', text: k.error }) : (k.onlyB.length ? el('span', { className: 'chg gain', text: String(k.onlyB.length) }) : 0), k.error ? null : (k.onlyA.length ? el('span', { className: 'chg lose', text: String(k.onlyA.length) }) : 0), k.error ? null : (k.different.length ? el('span', { className: 'chg lose', text: String(k.different.length) }) : 0), k.error ? null : k.same];
    })));
    d.kinds.forEach(function (k) {
      if (k.error || (!k.onlyA.length && !k.onlyB.length && !k.different.length)) return;
      var body = el('div');
      if (k.onlyB.length) body.appendChild(el('p', {}, el('b', { text: labels[1] + ': ' }), k.onlyB.join(', ')));
      if (k.onlyA.length) body.appendChild(el('p', {}, el('b', { text: labels[0] + ': ' }), k.onlyA.join(', ')));
      k.different.forEach(function (x) {
        body.appendChild(el('details', { className: 'adv', style: 'margin:8px 0' }, el('summary', { text: x.name + ' (' + x.differences.length + ' change' + (x.differences.length > 1 ? 's' : '') + ')' }),
          simpleTable(['Setting', labels[2], labels[3]], x.differences.map(function (y) { return [y.path, y.a, y.b]; }))));
      });
      box.appendChild(section(k.label, null, body));
    });
    return box;
  }
  function renderChanges(w) {
    // What changed between two snapshots, then drift from the approved baseline (the release that went live).
    var top = el('div');
    w.appendChild(top);
    renderChangesBetween(top);
    var drift = el('div', { style: 'margin-top:26px' }, el('h3', { style: 'margin:0 0 8px', text: 'Drift from an approved baseline' }));
    w.appendChild(drift);
    renderDrift(drift);
  }
  function renderChangesBetween(w) {
    var H = state.ch;
    if (!H.days) {
      w.appendChild(el('div', { className: 'progress' }, el('span', { className: 'spinner' }), 'Loading...'));
      api('/api/changes').then(function (r) { H.days = r.days; H.from = r.days[1] || r.days[0] || ''; H.to = r.days[0] || ''; renderAudit(); }).catch(function (e) { w.appendChild(el('div', { className: 'error', text: errorText(e) })); });
      return;
    }
    var snapBtn = el('button', { className: 'btn' + (H.days.length ? '' : ' primary'), disabled: !!H.busy, onclick: function () {
      runJobInto(H, '/api/changes/snapshot', {}, function () { if (!H.busy && !H.error) { H.days = null; H.diff = null; } renderAudit(); });
    } }, icon('save'), 'Take a snapshot now');
    w.appendChild(el('div', { className: 'bar', style: 'margin-bottom:14px' }, el('span', { className: 'muted', style: 'flex:1', text: 'A snapshot keeps the settings of sources, transforms, identity profiles, roles, access profiles and workflows on this computer (secrets hidden). Scheduled instant checks save one every day by themselves. Compare two days to see what changed.' }), snapBtn));
    if (H.busy) { w.appendChild(busyBox(H.busy)); return; }
    if (H.error) w.appendChild(el('div', { className: 'error', text: H.error }));
    if (H.days.length < 2) {
      w.appendChild(el('div', { className: 'empty' }, el('b', { text: H.days.length ? 'One snapshot so far (' + H.days[0] + ')' : 'No snapshots yet' }), 'Take a snapshot now and another one later (or schedule the instant check daily); then pick two days to compare.'));
      return;
    }
    var mk = function (v, set, label) { var s = el('select', { className: 'input', style: 'width:auto', 'aria-label': label }, H.days.map(function (d) { return el('option', { value: d, text: d }); })); s.value = v; s.addEventListener('change', function () { set(s.value); }); return s; };
    w.appendChild(el('section', { className: 'card' }, el('div', { className: 'bar' }, el('span', { text: 'What changed from' }), mk(H.from, function (v) { H.from = v; }, 'From snapshot'), el('span', { text: 'to' }), mk(H.to, function (v) { H.to = v; }, 'To snapshot'),
      el('button', { className: 'btn primary', onclick: function () {
        H.diff = 'loading'; renderAudit();
        api('/api/changes/diff?from=' + H.from + '&to=' + H.to).then(function (r) { H.diff = r; renderAudit(); }).catch(function (e) { H.diff = null; H.error = errorText(e); renderAudit(); });
      } }, icon('cols'), 'Show changes'),
      el('span', { className: 'muted small', text: H.days.length + ' snapshots kept' }))));
    if (H.diff === 'loading') { w.appendChild(busyBox('Comparing...')); return; }
    if (H.diff) {
      var n = H.diff.kinds.reduce(function (s, k) { return s + k.onlyA.length + k.onlyB.length + k.different.length; }, 0);
      w.appendChild(el('div', { className: 'banner ' + (n ? 'warn' : 'ok') }, el('b', { text: n ? fmtNum(n) + ' change' + (n > 1 ? 's' : '') + ' from ' + H.diff.from + ' to ' + H.diff.to : 'Nothing changed from ' + H.diff.from + ' to ' + H.diff.to })));
      w.appendChild(changeTable(H.diff, ['Removed', 'Added', H.diff.from, H.diff.to]));
    }
  }

  // evidence pack
  state.ev = { days: 365 };
  function renderEvidence(w) {
    var E = state.ev;
    if (!E.sections) {
      w.appendChild(el('div', { className: 'progress' }, el('span', { className: 'spinner' }), 'Loading...'));
      api('/api/evidence').then(function (r) { E.sections = r.sections; E.chosen = r.sections.map(function (s) { return s.id; }); renderAudit(); });
      return;
    }
    var period = el('select', { className: 'input', style: 'width:auto', 'aria-label': 'Period' }, [[90, 'Last 90 days'], [180, 'Last 180 days'], [365, 'Last year'], [730, 'Last 2 years']].map(function (o) { return el('option', { value: String(o[0]), text: o[1] }); }));
    period.value = String(E.days);
    period.addEventListener('change', function () { E.days = Number(period.value); });
    w.appendChild(section('What goes into the pack', null, el('div', {},
      el('p', { className: 'muted small', style: 'margin-top:0', text: 'One zip for your auditors: an Excel file per part, a README saying when, by whom and from which tenant it was produced, and SHA-256 fingerprints (SHA256SUMS.txt) so they can check nothing was changed afterwards. Nothing is sent anywhere; you download it.' }),
      el('div', { className: 'checklist' }, E.sections.map(function (s) {
        var c = el('input', { type: 'checkbox', checked: E.chosen.indexOf(s.id) >= 0 });
        c.addEventListener('change', function () { E.chosen = E.chosen.filter(function (x) { return x !== s.id; }); if (c.checked) E.chosen.push(s.id); });
        return el('label', { className: 'cl-item' }, c, el('span', {}, el('b', { text: s.label }), el('span', { className: 'muted small', text: ' — ' + s.description })));
      })),
      el('div', { className: 'bar', style: 'margin-top:12px' }, el('span', { text: 'Period for leavers and requests' }), period, el('span', { style: 'flex:1' }),
        el('button', { className: 'btn primary', disabled: !!E.busy, onclick: function () { runJobInto(E, '/api/evidence/run', { sections: E.chosen, days: E.days }, renderAudit); } }, icon('play'), 'Build the pack')))));
    if (E.busy) { w.appendChild(busyBox(E.busy)); return; }
    if (E.error) { w.appendChild(el('div', { className: 'error', text: E.error })); return; }
    var d = E.data;
    if (!d) return;
    var bad = d.files.filter(function (f) { return f.error; }).length;
    w.appendChild(el('div', { className: 'banner ' + (bad ? 'warn' : 'ok') }, el('b', { text: (d.files.length - bad) + ' of ' + d.files.length + ' parts ready' }), el('span', { className: 'muted', text: d.fileName }), el('span', { style: 'flex:1' }),
      el('a', { className: 'btn primary sm', href: '/api/evidence/' + E.job + '/download?k=' + encodeURIComponent(KEY), download: '' }, icon('download'), 'Download zip')));
    w.appendChild(section('Contents', d.files.length, simpleTable(['Part', 'File', 'Rows', 'SHA-256 fingerprint'], d.files.map(function (f) {
      return [f.section, f.error ? el('span', { className: 'chg lose', text: 'not included' }) : f.name, f.rows === null ? null : fmtNum(f.rows), f.error ? f.error : el('code', { className: 'small', text: f.sha256.slice(0, 16) + '…' })];
    }))));
  }

