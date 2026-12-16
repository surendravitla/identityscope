  // ---------- Quick finder: every page, tab and report in one search (Ctrl+K) ----------
  // Each entry: [label, where it is, extra words people search for, how to go there].
  function finderEntries() {
    var go = function (page, set) { return function () { leaving(); if (set) set(); showPage(page); }; };
    var tab = function (obj, key, id) { return function () { obj()[key] = id; }; };
    var list = [
      ['Reports', 'All reports, by category', 'library run schedule export', go('reports')],
      ['Instant check', 'Health tiles for the whole tenant', 'dashboard tiles health status overview', go('checks')],
      ['Schedules', 'Reports sent by email or chat on a schedule', 'email teams slack webhook daily weekly', go('schedules')],
    ];
    SECTIONS.forEach(function (sec) { sec[3].forEach(function (p) { if (XPAGES[p[0]]) list.push([p[1], sec[1] + ' > ' + p[1], sec[2], go(p[0])]); }); });
    var add = function (page, pageLabel, holder, key, tabs) {
      tabs.forEach(function (t) { if (page === 'certs' && (t[0] === 'outmodel' || t[0] === 'composition' || t[0] === 'apcontents' || t[0] === 'entreach')) { list.push([t[1], 'Access Model > ' + t[1], (t[2] || '') + ' roles access model', go(page, tab(holder, key, t[0]))]); return; } list.push([t[1], pageLabel + ' > ' + t[1], (t[2] || '') + ' ' + pageLabel, go(page, tab(holder, key, t[0]))]); });
    };
    add('warnings', 'Warnings', wnState, 'tab', WN_TABS.map(function (t) { return [t[0], t[1], t[3]]; }));
    add('lookup', 'Lookup', function () { return state.lk; }, 'tab', [['person', 'Identity', 'user identity everything one identity has accounts access requests events'], ['source', 'Source', 'application connector errors aggregation'], ['ownership', 'Ownership', 'owners owner left without owner']]);
    add('tenant', 'Tenant', function () { return state.tn; }, 'tab', [
      ['overview', 'Overview', 'counts sources identities size'], ['clusters', 'Virtual Appliances', 'va cluster health'],
      ['workflows', 'Workflows', 'workflow health runs failures failed causes errors trends'], ['transforms', 'Transforms', 'transform impact where used unused references provisioning policies'],
      ['cmap', 'Credential map', 'client id secret rotate promote parameter storage servicenow http'],
      ['compare', 'Compare tenants', 'sandbox production diff rules cloud rules connector rules promote'], ['rules', 'Rule usage', 'unused rules cleanup connector rule cloud rule where used missing'],
      ['groups', 'Governance groups', 'governance group where used delete approver members left owner workgroup depends'], ['triggers', 'Event triggers', 'event trigger subscription delivery failed webhook eventbridge invocation silent quiet']]);
    add('logs', 'Logs', lgState, 'tab', LG_TABS.map(function (t) { return [t[0], t[1], t[3] + ' log ccg virtual appliance va connector error aggregation']; }));
    add('nerm', 'Non-employees', nmState, 'tab', NM_TABS.map(function (t) { return [t[0], t[1], t[3] + ' nerm contractor vendor sponsor non-employee risk management']; }));
    add('build', 'Test lab', function () { return state.bt; }, 'tab', BUILD_TABS.map(function (t) {
      return [t[0], t[1], { tlab: 'transform test velocity offline try draft reference account attribute', policy: 'provisioning policy create account preview joiner fields', wlab: 'workflow simulate trigger replay test without disabling' }[t[0]]];
    }));
    add('certs', 'Audit', function () { return state.au; }, 'tab', [
      ['certs', 'Certifications', 'campaigns reviewers progress rubber stamp'], ['outmodel', 'Outside roles', 'entitlements not assigned via roles direct access standalone birthright outside the model'], ['apcontents', 'What is in every access profile', 'access profile entitlements export overlap overlapping duplicate empty contents'], ['entreach', 'Who has an entitlement', 'entitlement holders who has through which role roles containing assigned directly reach'], ['composition', 'What is in every role', 'role composition entitlements by role access profiles breakdown export'], ['reassigned', 'Reassigned reviews', 'certification reassignment forwarded delegated reviewer'], ['sod', 'Separation of duties', 'sod toxic conflicts rules'],
      ['coverage', 'Review coverage', 'certified access never reviewed'], ['outliers', 'Access outliers', 'peer unusual compared with peers'],
      ['speed', 'Provisioning speed', 'slow removals how long'], ['adminaccts', 'Admin accounts', 'privileged admin service test accounts linked'],
      ['exceptions', 'Exceptions', 'accepted risk exception register'], ['trail', 'Request trail', 'access request approvals approver comment decision audit history who approved'], ['chain', 'Approver chain', 'approval schemes who approves governance group revoke approval'], ['leavertimes', 'Leaver removal times', 'termination leaver sla disabled how long per identity'], ['attrhist', 'Attribute changes', 'manager change department title history who changed'], ['owners', 'Entitlement owners', 'owner review holders who has my entitlement'], ['changes', 'Change history', 'snapshot drift baseline approved release what changed'],
      ['evidence', 'Evidence pack', 'auditor zip excel evidence']]);
    add('roles', 'Access Model', function () { return state; }, 'roleTab', [['compare', 'Compare roles', 'role differences'], ['impact', 'Preview a role change', 'criteria membership who gains loses simulate'], ['mining', 'Find candidate roles', 'role mining common access']]);
    add('monthly', 'Insights', function () { return state.inz; }, 'tab', [['monthly', 'Monthly report', 'management summary trend'], ['reclaim', 'License reclaim', 'cost dormant licenses save money'], ['requests', 'Access requests', 'approvers requested reject rate']]);
    (state.reports || []).forEach(function (r) {
      var d = r.definition || r;
      if (!d || !d.name) return;
      list.push([d.name, 'Report · ' + (d.category || ''), (d.description || '') + ' ' + (d.tags || []).join(' '), function () { leaving(); showPage('reports'); loadLibrary(d.id); }]);
    });
    return list;
  }
  function finderScore(e, words) {
    var name = String(e[0]).toLowerCase(), hay = (e[0] + ' ' + e[1] + ' ' + (e[2] || '')).toLowerCase(), score = 0;
    for (var i = 0; i < words.length; i++) {
      var w = words[i];
      if (hay.indexOf(w) < 0) return -1;
      score += name.indexOf(w) === 0 ? 6 : name.indexOf(w) >= 0 ? 4 : String(e[1]).toLowerCase().indexOf(w) >= 0 ? 2 : 1;
    }
    return score;
  }
  function openFinder() {
    if ($('btn-help').classList.contains('hidden') || document.querySelector('.finder')) return;
    var entries = finderEntries(), sel = 0, shown = [];
    var before = document.activeElement;
    var input = el('input', { className: 'input', placeholder: 'Find a page, tab or report...', 'aria-label': 'Find a page, tab or report', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'finder-list', autocomplete: 'off' });
    var listBox = el('ul', { id: 'finder-list', role: 'listbox', className: 'finder-list', 'aria-label': 'Matches' });
    var back = el('div', { className: 'finder-back' });
    var box = el('div', { className: 'finder', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Find' }, input, listBox,
      el('div', { className: 'muted small', style: 'padding:8px 12px', text: '↑ ↓ to move, Enter to open, Esc to close' }));
    back.appendChild(box);
    var close = function () { back.remove(); if (before && before.focus) before.focus(); };
    var pick = function (e) { close(); e[3](); };
    var draw = function () {
      var words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
      shown = words.length ? entries.map(function (e) { return [finderScore(e, words), e]; }).filter(function (x) { return x[0] >= 0; }).sort(function (a, b) { return b[0] - a[0] || String(a[1][0]).length - String(b[1][0]).length; }).slice(0, 12).map(function (x) { return x[1]; }) : entries.slice(0, 12);
      sel = Math.min(sel, Math.max(0, shown.length - 1));
      listBox.textContent = '';
      shown.forEach(function (e, i) {
        var li = el('li', { id: 'finder-opt-' + i, role: 'option', className: 'finder-opt' + (i === sel ? ' active' : ''), 'aria-selected': i === sel ? 'true' : 'false' }, el('b', { text: e[0] }), el('span', { className: 'muted small', text: e[1] }));
        li.addEventListener('mousedown', function (ev) { ev.preventDefault(); pick(e); });
        listBox.appendChild(li);
      });
      if (!shown.length) listBox.appendChild(el('li', { className: 'muted', style: 'padding:10px 12px', text: 'Nothing matches.' }));
      input.setAttribute('aria-activedescendant', shown.length ? 'finder-opt-' + sel : '');
    };
    input.addEventListener('input', function () { sel = 0; draw(); });
    input.addEventListener('keydown', function (ev) {
      if (ev.key === 'ArrowDown') { sel = Math.min(sel + 1, shown.length - 1); draw(); ev.preventDefault(); }
      else if (ev.key === 'ArrowUp') { sel = Math.max(sel - 1, 0); draw(); ev.preventDefault(); }
      else if (ev.key === 'Enter' && shown[sel]) { pick(shown[sel]); ev.preventDefault(); }
      else if (ev.key === 'Escape') { close(); ev.preventDefault(); }
    });
    back.addEventListener('mousedown', function (ev) { if (ev.target === back) close(); });
    document.body.appendChild(back);
    draw();
    input.focus();
  }
  document.addEventListener('keydown', function (ev) {
    if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && (ev.key === 'k' || ev.key === 'K')) { ev.preventDefault(); openFinder(); }
  });
