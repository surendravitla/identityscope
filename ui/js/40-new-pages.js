  // ---------- Pages of the six-section layout: moved pages and new ones ----------
  state.x = { tabs: {}, why: {}, breaks: {}, look: { kind: 'role', id: '', name: '' }, pack: {}, proof: {}, sample: { population: 'leavers', days: 90, size: 25, seed: '' }, campaign: { sourceId: '', query: '' }, golive: {}, apis: { folder: '' }, owners: {}, statement: {}, signoff: { done: {} }, docs: {} };
  var X = state.x;
  function xRun(H, path, body) { runJobInto(H, path, body, renderXPage); }
  function xHead(w, ico, title, desc, right) { pageHead(w, ico, '#0b6770', '#ddf5f3', title, desc, right); }
  // Shows progress, an error, or nothing. True when the caller should stop drawing.
  function xWait(w, H) {
    if (H.busy) { w.appendChild(busyBox(H.busy)); return true; }
    if (H.error) { w.appendChild(el('div', { className: 'error', text: H.error })); return true; }
    return !H.data;
  }
  function xNotes(w, d) { (d.notes || []).forEach(function (n) { w.appendChild(el('div', { className: 'note', text: n })); }); }
  function xStats(list) {
    return el('div', { className: 'bigstats' }, list.map(function (s) { return el('div', { className: 'bigstat' + (s[2] ? ' ' + s[2] : '') }, el('b', { text: typeof s[0] === 'number' ? fmtNum(s[0]) : String(s[0]) }), el('span', { text: s[1] })); }));
  }
  function xTabs(w, key, tabs) {
    var cur = X.tabs[key] || tabs[0][0];
    var bar = el('div', { className: 'tabs' });
    tabs.forEach(function (t) { bar.appendChild(el('button', { className: 'tab' + (cur === t[0] ? ' active' : ''), onclick: function () { X.tabs[key] = t[0]; renderXPage(); } }, t[1])); });
    w.appendChild(bar);
    return cur;
  }
  // A search box that finds one identity. onPick gets { id, name }.
  function identityFinder(holder, onPick, placeholder) {
    var input = el('input', { className: 'input', value: holder.q || '', placeholder: placeholder || 'Name, username or email of an identity' });
    var list = el('div');
    var timer;
    input.addEventListener('input', function () {
      holder.q = input.value;
      clearTimeout(timer);
      timer = setTimeout(function () {
        if (holder.q.trim().length < 2) { list.textContent = ''; return; }
        var asked = holder.q;
        api('/api/people?q=' + encodeURIComponent(asked)).then(function (r) {
          if (asked !== holder.q) return;
          list.textContent = '';
          if (!r.people.length) { list.appendChild(el('div', { className: 'muted', style: 'padding:8px', text: 'Nobody found.' })); return; }
          list.appendChild(el('div', { className: 'matches' }, r.people.slice(0, 8).map(function (m) {
            return el('button', { className: 'match', onclick: function () { holder.q = m.name; onPick({ id: m.id, name: m.name }); } }, el('b', { text: m.name }), el('span', { className: 'muted', text: [m.username, m.email, m.lifecycleState].filter(Boolean).join(' · ') }));
          })));
        }).catch(function (e) { list.textContent = ''; list.appendChild(el('div', { className: 'error', text: errorText(e) })); });
      }, 300);
    });
    return el('div', {}, input, list);
  }
  function openIdentity(id, from) { leaving(from); state.lk.tab = 'person'; showPage('lookup'); openPerson(id); }

  // Moved here from Warnings and Audit, so each lives in one place.
  var MOVED = {};
  WN_TABS.forEach(function (t) { MOVED[t[0]] = t; });
  var movedWn = ['adminact', 'sensitive', 'stuckreq', 'svc'];
  var movedAu = ['changes', 'trail', 'chain'];
  WN_TABS = WN_TABS.filter(function (t) { return movedWn.indexOf(t[0]) < 0; });
  WN_GROUPS.forEach(function (g) { g[1] = g[1].filter(function (id) { return movedWn.indexOf(id) < 0; }); });
  AU_TABS = AU_TABS.filter(function (t) { return movedAu.indexOf(t[0]) < 0; });
  AU_GROUPS = AU_GROUPS.map(function (g) { return [g[0], g[1].filter(function (id) { return movedAu.indexOf(id) < 0; })]; }).filter(function (g) { return g[1].length; });
  function hostWarning(w, id) {
    var W = wnState();
    ({ adminact: wnAdminActivity, sensitive: wnSensitive, stuckreq: wnStuckReq, svc: wnServiceAccounts })[id](w, W[id] || {}, MOVED[id][3]);
  }

  XPAGES.changed = function (w) {
    xHead(w, 'clock', 'What changed', 'Something broke and nobody knows why? See who changed what in ISC, which sensitive settings changed, and how the setup differs between two days.');
    var cur = xTabs(w, 'changed', [['adminact', 'Who changed what'], ['sensitive', 'Sensitive changes'], ['history', 'Setup history and drift']]);
    if (cur === 'history') renderChanges(w); else hostWarning(w, cur);
  };
  XPAGES.request = function (w) {
    xHead(w, 'file', 'Access requests', '"I asked for access days ago and nothing happened." Find where a request is stuck and what it waits on, follow every approval step, or see who approves what.');
    var cur = xTabs(w, 'request', [['stuckreq', 'Stuck requests'], ['trail', 'Request trail'], ['chain', 'Who approves what']]);
    if (cur === 'trail') renderRequestTrail(w); else if (cur === 'chain') renderApproverChain(w); else hostWarning(w, 'stuckreq');
  };

  // ---------- Investigate: one role or access profile ----------
  XPAGES.rolelook = function (w) {
    var L = X.look;
    xHead(w, 'layers', 'Role or access profile', 'Why is someone in a role, or not? And what depends on a role or access profile before you change or remove it? Nothing is changed in ISC.');
    var kindSel = el('select', { className: 'input', style: 'width:auto', 'aria-label': 'Kind' }, [['role', 'Role'], ['accessProfile', 'Access profile']].map(function (k) { return el('option', { value: k[0], text: k[1] }); }));
    kindSel.value = L.kind;
    kindSel.addEventListener('change', function () { L.kind = kindSel.value; L.id = ''; L.name = ''; X.why = {}; X.breaks = {}; renderXPage(); });
    var pick = picker({ options: loadPick(L.kind === 'role' ? 'roles' : 'accessProfiles'), value: L.id, placeholder: L.kind === 'role' ? 'Choose a role...' : 'Choose an access profile...', onChange: function (v) { L.id = v; X.why = {}; X.breaks = {}; renderXPage(); } });
    w.appendChild(el('section', { className: 'card' }, el('div', { className: 'bar', style: 'gap:10px' }, kindSel, el('div', { style: 'flex:1;min-width:260px' }, pick))));
    if (!L.id) { w.appendChild(el('p', { className: 'muted', text: 'Pick one to see what you can ask about it.' })); return; }
    var acts = el('div', { className: 'act-grid' });
    if (L.kind === 'role') acts.appendChild(el('button', { className: 'act' + (L.act === 'why' ? ' on' : ''), onclick: function () { L.act = 'why'; renderXPage(); } }, el('b', { text: 'Why is someone in it, or not?' }), el('span', { text: 'Checks one identity against each rule of the role' })));
    acts.appendChild(el('button', { className: 'act' + (L.act === 'breaks' ? ' on' : ''), onclick: function () { L.act = 'breaks'; if (!X.breaks.data && !X.breaks.busy) xRun(X.breaks, '/api/x/what-breaks/run', { kind: L.kind, id: L.id }); else renderXPage(); } }, el('b', { text: 'What depends on it?' }), el('span', { text: 'Everything that would be affected if it were removed' })));
    if (L.kind === 'role') {
      acts.appendChild(el('button', { className: 'act', onclick: function () { leaving(L.name); state.roleTab = 'impact'; state.imp.roleId = L.id; showPage('roles'); } }, el('b', { text: 'Preview a change' }), el('span', { text: 'Opens in Changes > Roles' })));
      acts.appendChild(el('button', { className: 'act', onclick: function () { leaving(L.name); state.roleTab = 'compare'; showPage('roles'); } }, el('b', { text: 'Compare with another role' }), el('span', { text: 'Opens in Changes > Roles' })));
    }
    w.appendChild(acts);
    if (L.act === 'why' && L.kind === 'role') {
      var box = el('section', { className: 'card' }, el('h3', { style: 'margin:0 0 8px', text: 'Which identity?' }),
        identityFinder(X.why, function (p) { X.why.person = p; xRun(X.why, '/api/x/why-role/run', { roleId: L.id, identityId: p.id }); }));
      w.appendChild(box);
      if (!xWait(w, X.why)) {
        var d = X.why.data;
        var good = d.meets === true || (d.meets === null && d.hasRole);
        w.appendChild(el('div', { className: 'callout ' + (good ? 'ok' : 'bad') }, el('b', { text: d.verdict })));
        if (d.lines.length) {
          w.appendChild(section('The rules of ' + d.role.name, d.lines.filter(function (l) { return !l.group; }).length, el('div', {}, d.lines.map(function (l) {
            return el('div', { className: 'lrow', style: 'padding-left:' + (l.depth * 22) + 'px' },
              el('span', {}, l.group ? el('b', { text: l.text }) : l.text, !l.group && l.actual ? el('span', { className: 'muted', text: '   (the identity has: ' + l.actual + ')' }) : null),
              el('b', { className: l.met ? 'pos' : 'neg', text: l.met ? 'Yes' : 'No' }));
          }))));
        }
        xNotes(w, d);
        w.appendChild(el('div', { className: 'bar', style: 'margin-top:10px' }, el('button', { className: 'btn sm', onclick: function () { openIdentity(d.identity.id); } }, 'Open ' + d.identity.name), el('span', { style: 'flex:1' }), downloads(X.why.job)));
      }
    }
    if (L.act === 'breaks' && !xWait(w, X.breaks)) {
      var b = X.breaks.data;
      w.appendChild(el('div', { className: 'banner', style: 'margin-bottom:12px' }, el('b', { text: 'If "' + b.name + '" were removed' }), el('span', { className: 'muted', text: 'Nothing is removed. This shows what depends on it.' + (b.owner ? ' Owner: ' + b.owner + '.' : '') }), el('span', { style: 'flex:1' }), downloads(X.breaks.job)));
      var card = el('section', { className: 'card' });
      b.dependencies.forEach(function (dp) {
        card.appendChild(el('div', { className: 'lrow' },
          el('span', {}, el('b', { className: dp.serious ? 'neg' : '', text: dp.what + ': ' }), dp.detail, dp.items.length ? el('div', { className: 'muted small', text: dp.items.slice(0, 12).join(', ') + (dp.items.length > 12 ? ' and ' + (dp.items.length - 12) + ' more' : '') }) : null),
          el('b', { text: dp.count === null ? '?' : fmtNum(dp.count) })));
      });
      w.appendChild(card);
      xNotes(w, b);
    }
  };

  // ---------- Investigate: incident pack and leaver proof, on the identity page ----------
  function identityActions(p) {
    var box = el('div');
    var go = function (H, path) { return function () { X.packFor = p.id; H.data = null; runJobInto(H, path, { id: p.id }, renderLookup); }; };
    if (X.packFor !== p.id) { X.pack = {}; X.proof = {}; X.packFor = p.id; }
    box.appendChild(el('div', { className: 'act-grid' },
      el('button', { className: 'act', onclick: go(X.pack, '/api/x/incident/run') }, el('b', { text: 'Incident pack' }), el('span', { text: 'Everything about this identity in one file for the security team' })),
      el('button', { className: 'act', onclick: go(X.proof, '/api/x/leaver-proof/run') }, el('b', { text: 'Leaver proof' }), el('span', { text: 'What is closed, what is still open, and when it happened' }))));
    [[X.pack, 'Incident pack'], [X.proof, 'Leaver proof']].forEach(function (pair) {
      var H = pair[0];
      if (H.busy) box.appendChild(busyBox(H.busy));
      else if (H.error) box.appendChild(el('div', { className: 'error', text: H.error }));
      else if (H.data) {
        var d = H.data;
        if (d.verdict) box.appendChild(el('div', { className: 'callout ' + (d.verdict.ok ? 'ok' : 'bad') }, el('b', { text: d.verdict.text })));
        box.appendChild(section(d.title, d.rows.length, el('div', {}, el('div', { className: 'bar', style: 'justify-content:flex-end;margin-bottom:8px' }, downloads(H.job)),
          simpleTable(d.columns, d.rows.slice(0, 400).map(function (r) { return r.map(function (c, i) { return i === 3 && c ? String(c).slice(0, 16).replace('T', ' ') : (c === null ? '' : c); }); })),
          d.rows.length > 400 ? el('p', { className: 'muted small', text: 'The first 400 rows are shown; the download has all ' + fmtNum(d.rows.length) + '.' }) : null)));
        xNotes(box, d);
      }
    });
    return box;
  }

  // ---------- Audit: sample workbench ----------
  XPAGES.sample = function (w) {
    var S = X.sample;
    xHead(w, 'cert', 'Sample workbench', 'Draw a random sample for an auditor and see which items pass. The sample number makes the draw repeatable: the same number, period and data give the same items.');
    if (!X.meta) { w.appendChild(el('div', { className: 'progress' }, el('span', { className: 'spinner' }), 'Loading...')); api('/api/x/meta').then(function (m) { X.meta = m; renderXPage(); }).catch(function (e) { w.appendChild(el('div', { className: 'error', text: errorText(e) })); }); return; }
    var pop = el('select', { className: 'input' }, X.meta.populations.map(function (p) { return el('option', { value: p.id, text: p.label }); }));
    pop.value = S.population; pop.addEventListener('change', function () { S.population = pop.value; renderXPage(); });
    var days = el('select', { className: 'input' }, [[30, 'Last 30 days'], [90, 'Last 90 days'], [180, 'Last 180 days'], [365, 'Last 365 days']].map(function (d) { return el('option', { value: String(d[0]), text: d[1] }); }));
    days.value = String(S.days); days.addEventListener('change', function () { S.days = Number(days.value); });
    var size = el('input', { className: 'input', type: 'number', min: '1', max: '500', value: String(S.size) });
    size.addEventListener('input', function () { S.size = Number(size.value) || 25; });
    var seed = el('input', { className: 'input', type: 'number', min: '1', max: '999999', value: String(S.seed || ''), placeholder: 'new' });
    seed.addEventListener('input', function () { S.seed = seed.value; });
    var spec = X.meta.populations.filter(function (p) { return p.id === S.population; })[0];
    w.appendChild(el('section', { className: 'card' }, el('div', { className: 'grid', style: 'align-items:end' },
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'What is being tested' }), pop),
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Period' }), days),
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Sample size' }), size),
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Sample number (to repeat a draw)' }), seed),
      el('button', { className: 'btn primary', disabled: !!S.busy, onclick: function () { xRun(S, '/api/x/sample/run', { population: S.population, days: S.days, size: S.size, seed: S.seed || undefined }); } }, icon('play'), 'Draw sample')),
      el('p', { className: 'muted small', style: 'margin:10px 0 0', text: spec ? spec.test : '' })));
    if (xWait(w, S)) return;
    var d = S.data;
    w.appendChild(xStats([[d.populationSize, 'in the period'], [d.rows.length, 'sampled'], [d.passed, 'passed', 'gain'], [d.rows.length - d.passed, 'need explaining', d.rows.length - d.passed ? 'lose' : ''], [d.seed, 'sample number']]));
    var isPeople = d.population !== 'requests';
    w.appendChild(section(d.label + ', last ' + d.days + ' days', d.rows.length, el('div', {}, el('div', { className: 'bar', style: 'justify-content:flex-end;margin-bottom:8px' }, downloads(S.job)),
      simpleTable(['Item', 'Date', 'Measured', 'Result', 'Why', ''], d.rows.map(function (r) {
        return [r.subject, r.date, r.measured, el('span', { className: 'chg ' + (r.pass ? 'gain' : 'lose'), text: r.pass ? 'Passed' : 'Explain' }), r.why,
          isPeople ? el('button', { className: 'btn link', style: 'padding:0', text: d.population === 'leavers' ? 'Leaver proof' : 'Open', onclick: function () { openIdentity(r.id, r.subject); } }) : ''];
      })))));
    xNotes(w, d);
  };

  // ---------- Audit: campaign preview ----------
  XPAGES.campaign = function (w) {
    var C = X.campaign;
    xHead(w, 'eye', 'Campaign preview', 'Before you start a certification campaign in ISC: how many identities and access items it would cover, who would review them, and which reviewers have left. An estimate; nothing is created.');
    var q = el('input', { className: 'input', value: C.query, placeholder: 'Optional search filter, e.g. attributes.department:Finance' });
    q.addEventListener('input', function () { C.query = q.value; });
    w.appendChild(el('section', { className: 'card' }, el('div', { className: 'grid', style: 'align-items:end' },
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Identities with an account on (optional)' }), picker({ options: loadPick('sources'), value: C.sourceId, placeholder: 'Any source', onChange: function (v) { C.sourceId = v; loadPick('sources').then(function (o) { var m = o.filter(function (s) { return s.value === v; })[0]; C.sourceName = m ? m.label : ''; }); } })),
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Only identities matching' }), q),
      el('button', { className: 'btn primary', disabled: !!C.busy, onclick: function () { xRun(C, '/api/x/campaign/run', { sourceId: C.sourceId, sourceName: C.sourceName, query: C.query }); } }, icon('play'), 'Preview'))));
    if (xWait(w, C)) return;
    var d = C.data;
    w.appendChild(xStats([[d.identities, 'identities to review'], [d.items, 'access items to decide'], [d.reviewers.length, 'reviewers'], [d.heaviest, 'items for the busiest reviewer'], [d.noManager, 'identities without a manager', d.noManager ? 'lose' : ''], [d.reviewersWhoLeft, 'reviewers who left', d.reviewersWhoLeft ? 'lose' : ''], [d.inactiveIdentities, 'inactive identities in scope']]));
    if (d.noManager) w.appendChild(el('div', { className: 'callout bad', text: fmtNum(d.noManager) + ' identities have no manager, so a manager campaign has nobody to review them.' }));
    if (d.reviewersWhoLeft) w.appendChild(el('div', { className: 'callout bad', text: fmtNum(d.reviewersWhoLeft) + ' managers have left or are no longer in ISC. Their reviews would need reassigning.' }));
    w.appendChild(section('Reviewers by workload: ' + d.scope, d.reviewers.length, el('div', {}, el('div', { className: 'bar', style: 'justify-content:flex-end;margin-bottom:8px' }, downloads(C.job)),
      simpleTable(['Reviewer', 'Status', 'Identities to review', 'Access items'], d.reviewers.slice(0, 500).map(function (r) { return [r.name, el('span', { className: 'chg ' + (r.status === 'active' ? 'gain' : 'lose'), text: r.status }), fmtNum(r.identities), fmtNum(r.items)]; })))));
    xNotes(w, d);
  };

  // ---------- Changes: compare tenants and sign off ----------
  XPAGES.signoff = function (w) {
    xHead(w, 'cols', 'Compare and sign off', 'Before a change goes from sandbox to production: what differs between two tenants, with a tick for each difference you reviewed and a sheet to sign.');
    renderCompare2(w);
    var d = state.cp.data;
    if (!d || !d.kinds) return;
    var rows = [];
    d.kinds.forEach(function (k) {
      (k.different || []).forEach(function (x) { rows.push({ kind: k.label, name: x.name, difference: 'Changed' }); });
      (k.onlyA || []).forEach(function (n) { rows.push({ kind: k.label, name: n, difference: 'Only in this tenant' }); });
      (k.onlyB || []).forEach(function (n) { rows.push({ kind: k.label, name: n, difference: 'Only in the other tenant' }); });
    });
    var done = X.signoff.done;
    var keyOf = function (r) { return r.kind + '|' + r.name + '|' + r.difference; };
    var count = rows.filter(function (r) { return done[keyOf(r)]; }).length;
    var exportBtn = el('button', { className: 'btn primary', disabled: !rows.length, onclick: function () {
      api('/api/x/signoff/run', 'POST', { rows: rows.map(function (r) { return { kind: r.kind, name: r.name, difference: r.difference, reviewed: !!done[keyOf(r)] }; }), from: $('tenant').textContent, to: (state.cp.info && state.cp.info.other) || 'the other tenant' })
        .then(function (r) { X.signoff.job = r.job; pollJob(r.job, function () {}, function () { renderXPage(); }, function (e) { toast(e); }); }).catch(function (e) { toast(errorText(e)); });
    } }, icon('download'), 'Make sign-off sheet');
    w.appendChild(section('Sign-off: ' + count + ' of ' + rows.length + ' differences reviewed', rows.length, el('div', {},
      el('div', { className: 'bar', style: 'margin-bottom:10px' }, el('span', { className: 'muted', style: 'flex:1', text: 'The ticks are kept in this browser tab only. Nothing is written to either tenant.' }), exportBtn, X.signoff.job ? downloads(X.signoff.job) : null),
      simpleTable(['Reviewed', 'Kind', 'Name', 'Difference'], rows.slice(0, 1000).map(function (r) {
        var cb = el('input', { type: 'checkbox', 'aria-label': 'Reviewed ' + r.name, style: 'width:18px;height:18px' });
        cb.checked = !!done[keyOf(r)];
        cb.addEventListener('change', function () { done[keyOf(r)] = cb.checked; X.signoff.job = null; });
        return [cb, r.kind, r.name, el('span', { className: 'tagc ' + (r.difference === 'Changed' ? 'chg' : r.difference === 'Only in this tenant' ? 'add' : 'mis'), text: r.difference })];
      })))));
  };

  // ---------- Changes: go-live checklist ----------
  // Each failed item opens the exact tab, check or report that lists what failed.
  var openReport = function (id) { return function () { leaving(); showPage('reports'); loadLibrary(id); }; };
  var openCheck = function (id) { return jump('checks', function () { state.chk.selected = id; }); };
  var GOLIVE_LINK = {
    'source-owner': ['Show sources without an owner', openCheck('sources-in-error')],
    'source-health': ['Show sources with a problem', openCheck('sources-in-error')],
    va: ['Show Virtual Appliances', jump('tenant', function () { state.tn.tab = 'clusters'; })],
    'profile-states': ['Show lifecycle settings', jump('warnings', function () { wnState().tab = 'lcset'; })],
    'leaver-state': ['Show lifecycle settings', jump('warnings', function () { wnState().tab = 'lcset'; })],
    workflows: ['Show failed workflow runs', openCheck('workflow-failures')],
    'role-owner': ['Open report: roles without owner', openReport('roles-without-owner')],
    'ap-owner': ['Open report: access profiles without owner', openReport('access-profiles-without-owner')],
    processing: ['Open report: processing errors', openReport('identities-with-processing-errors')],
    sod: ['Show separation of duties', jump('certs', function () { state.au.tab = 'sod'; })]
  };
  XPAGES.golive = function (w) {
    var G = X.golive;
    xHead(w, 'check', 'Go-live checklist', 'Is this tenant ready? Owners, connections, lifecycle states, workflows and controls, checked in one go.',
      el('button', { className: 'btn primary', disabled: !!G.busy, onclick: function () { xRun(G, '/api/x/golive/run', {}); } }, icon('play'), G.data ? 'Check again' : 'Run the checklist'));
    if (xWait(w, G)) return;
    var d = G.data, pct = d.items.length ? Math.round(d.done * 100 / d.items.length) : 0;
    w.appendChild(el('div', { className: 'banner ' + (d.done === d.items.length ? 'ok' : 'warn') }, el('b', { text: d.done + ' of ' + d.items.length + ' checks pass' }), el('div', { style: 'flex:1;min-width:140px' }, progressBar(pct, pct < 100)), downloads(G.job)));
    var area = '';
    var card = el('section', { className: 'card' });
    d.items.forEach(function (i) {
      if (i.area !== area) { area = i.area; card.appendChild(el('div', { className: 'lab', style: 'margin-top:12px', text: area })); }
      card.appendChild(el('div', { className: 'lrow' },
        el('span', {}, el('b', { className: i.ok === true ? 'pos' : i.ok === false ? 'neg' : 'warnc', text: i.ok === true ? '✓  ' : i.ok === false ? '✗  ' : '?  ' }), el('b', { text: i.label }), el('div', { className: 'muted small', style: 'margin-left:22px', text: i.detail + (i.examples.length ? ': ' + i.examples.join(', ') + (i.count > i.examples.length ? ' and ' + (i.count - i.examples.length) + ' more' : '') : '') })),
        i.ok === false && GOLIVE_LINK[i.id] ? el('button', { className: 'btn link', style: 'padding:0;white-space:nowrap', text: GOLIVE_LINK[i.id][0] + ' →', onclick: function () { leaving(i.label); GOLIVE_LINK[i.id][1](); } }) : null));
    });
    w.appendChild(card);
    xNotes(w, d);
  };

  // ---------- Changes: deprecated APIs ----------
  XPAGES.apis = function (w) {
    var A = X.apis;
    xHead(w, 'code', 'Deprecated APIs', 'SailPoint retires APIs over time. This finds ISC API calls in your workflows, and in a folder of scripts on this computer if you name one, and marks the ones SailPoint has deprecated.');
    var folder = el('input', { className: 'input', value: A.folder, placeholder: 'Optional: a folder of scripts on this computer, e.g. C:\\scripts\\isc' });
    folder.addEventListener('input', function () { A.folder = folder.value; });
    w.appendChild(el('section', { className: 'card' }, el('div', { className: 'bar', style: 'gap:10px' }, el('div', { style: 'flex:1;min-width:260px' }, folder),
      el('button', { className: 'btn primary', disabled: !!A.busy, onclick: function () { xRun(A, '/api/x/apis/run', { folder: A.folder }); } }, icon('play'), 'Check')),
      el('p', { className: 'muted small', style: 'margin:10px 0 0', text: 'Files are read on this computer only; nothing is sent anywhere. It cannot see calls that other programs make to the tenant.' })));
    if (xWait(w, A)) return;
    var d = A.data;
    var dep = d.findings.filter(function (f) { return f.status !== 'current'; });
    w.appendChild(xStats([[d.workflows, 'workflows read'], [d.withCalls, 'workflows that call ISC APIs'], [d.files ? d.files.files : '—', 'files read'], [d.findings.length + d.more, 'API calls found'], [dep.length, 'deprecated or legacy', dep.length ? 'lose' : 'gain']]));
    w.appendChild(el('div', { className: 'callout ' + (dep.length ? 'bad' : 'ok'), text: dep.length ? dep.length + ' calls use an API that SailPoint has marked deprecated or legacy. They still work today; plan to move them.' : 'No deprecated API call was found in what was read.' }));
    w.appendChild(section('API calls found', d.findings.length, el('div', {}, el('div', { className: 'bar', style: 'justify-content:flex-end;margin-bottom:8px' }, downloads(A.job)),
      simpleTable(['Found in', 'Name', 'Method', 'API', 'Status', 'Note'], d.findings.slice(0, 1000).map(function (f) {
        return [f.kind, f.where, f.method || '', el('code', { text: f.path }), el('span', { className: 'tagc ' + (f.status === 'current' ? 'add' : 'chg'), text: f.status === 'current' ? 'Current' : f.status === 'legacy' ? 'Legacy' : 'Deprecated' }), f.note];
      })))));
    xNotes(w, d);
  };

  // ---------- Reports: owner statements ----------
  XPAGES.statements = function (w) {
    var O = X.owners, S = X.statement;
    xHead(w, 'people', 'Owner statements', 'One page for each owner about what they own: how many accounts or identities each thing has and what needs their attention. Download it and send it to them.',
      el('button', { className: 'btn primary', disabled: !!O.busy, onclick: function () { X.statement = {}; xRun(O, '/api/x/statements/run', {}); } }, icon('play'), O.data ? 'Read owners again' : 'Read owners'));
    if (!O.data && !O.busy && !O.error) w.appendChild(el('p', { className: 'muted', text: 'Reading owners looks at every source, role, access profile and entitlement, so it takes a while on a big tenant.' }));
    if (xWait(w, O)) return;
    var owners = O.data.owners;
    var f = el('input', { className: 'input', placeholder: 'Filter owners...', value: O.filter || '', style: 'max-width:280px;margin-bottom:10px' });
    var box = el('div');
    var draw = function () {
      var q = (O.filter || '').toLowerCase();
      box.textContent = '';
      box.appendChild(simpleTable(['Owner', 'Email', 'Status', 'Objects owned', ''], owners.filter(function (o) { return !q || (o.name + ' ' + (o.email || '')).toLowerCase().indexOf(q) >= 0; }).slice(0, 300).map(function (o) {
        return [o.name, o.email || '', el('span', { className: 'chg ' + (o.status === 'active' ? 'gain' : 'lose'), text: o.status === 'not found' ? 'no longer in ISC' : o.status }), fmtNum(o.total),
          el('button', { className: 'btn sm', onclick: function () { S.ownerId = o.id; xRun(S, '/api/x/statements/one/run', { ownerId: o.id }); } }, 'Make statement')];
      })));
    };
    f.addEventListener('input', function () { O.filter = f.value; draw(); });
    if (S.busy) w.appendChild(busyBox(S.busy));
    else if (S.error) w.appendChild(el('div', { className: 'error', text: S.error }));
    else if (S.data) {
      var d = S.data;
      w.appendChild(el('div', { className: 'banner', style: 'margin-bottom:12px' }, el('b', { text: 'Statement for ' + d.owner.name }), el('span', { className: 'muted', text: d.lines.length + ' objects owned, ' + d.attention + ' need attention' }), el('span', { style: 'flex:1' }), downloads(S.job)));
      xNotes(w, d);
      w.appendChild(section('What ' + d.owner.name + ' owns', d.lines.length, simpleTable(['Type', 'Name', 'Source', 'Size', 'Needs attention'], d.lines.slice(0, 1000).map(function (l) {
        return [l.type, l.name, l.source || '', l.size === null ? '' : fmtNum(l.size) + ' ' + l.sizeUnit, l.attention.length ? el('span', { className: 'neg', text: l.attention.join('; ') }) : ''];
      }))));
    }
    w.appendChild(section('Owners', owners.length, el('div', {}, f, box)));
    draw();
  };

  // ---------- Tenant: architecture document ----------
  function flowBoxes(steps) {
    var row = el('div', { className: 'steps', style: 'margin:10px 0 4px' });
    steps.forEach(function (s, i) { row.appendChild(el('div', { className: 'stepbox' + (i === 0 ? ' done' : '') }, el('b', { text: s.title }), el('span', { text: s.text }))); });
    return row;
  }
  XPAGES.docs = function (w) {
    var D = X.docs;
    xHead(w, 'file', 'Architecture document', 'How this tenant handles joiners, movers and leavers, written from the tenant itself: gaps and risks, a chapter for each identity profile, every source, each workflow as a flow chart and each transform in words. As PDF or Word, short for leadership or full for the team.',
      el('button', { className: 'btn primary', disabled: !!D.busy, onclick: function () { xRun(D, '/api/x/docs/run', {}); } }, icon('play'), D.data ? 'Create again' : 'Create document'));
    if (!D.data && !D.busy && !D.error) w.appendChild(el('p', { className: 'muted', text: 'Reads the configuration, counts accounts per source and identities per role, and reads one active identity per identity profile to use as the worked example. It takes a few minutes on a large tenant.' }));
    if (xWait(w, D)) return;
    var d = D.data;
    var dl = function (format, audience, label, primary) { return el('a', { className: 'btn' + (primary ? ' primary' : ''), href: '/api/x/docs/download?format=' + format + '&audience=' + audience + '&k=' + encodeURIComponent(KEY), download: '' }, icon('download'), label); };
    w.appendChild(el('section', { className: 'card' }, el('h3', { style: 'margin:0 0 4px', text: d.title }), el('p', { className: 'muted', style: 'margin:0 0 12px', text: 'Read on ' + d.generated.slice(0, 10) + '. Create it again after a change to bring it up to date.' }),
      el('div', { className: 'grid' },
        el('div', {}, el('div', { className: 'lab', text: 'For leadership (short)' }), el('div', { className: 'bar' }, dl('pdf', 'leadership', 'PDF', true), dl('docx', 'leadership', 'Word'))),
        el('div', {}, el('div', { className: 'lab', text: 'For the team (full detail)' }), el('div', { className: 'bar' }, dl('pdf', 'full', 'PDF', true), dl('docx', 'full', 'Word')))),
      el('p', { className: 'muted small', style: 'margin:12px 0 0', text: 'The PDF uses standard fonts: names in non-Latin scripts show as "?" there. The Word file keeps every character and can be edited.' })));
    w.appendChild(section('Summary', d.summary.length, el('ul', { style: 'margin:0;padding-left:20px' }, d.summary.map(function (s) { return el('li', { style: 'margin:4px 0', text: s }); }))));
    d.chapters.forEach(function (ch) {
      var noteBox = el('textarea', { className: 'input', rows: '2', style: 'width:100%;margin-top:6px', placeholder: 'Why the business chose this. Written once, kept on this computer, and printed at the end of this chapter.' });
      noteBox.value = ch.note || '';
      var saved = el('span', { className: 'muted small' });
      var saveBtn = el('button', { className: 'btn sm', onclick: function () {
        api('/api/x/docs/notes', 'POST', { chapter: ch.title, text: noteBox.value }).then(function () { ch.note = noteBox.value; saved.textContent = noteBox.value.trim() ? 'Saved. It is in the next download.' : 'Note removed.'; }).catch(function (e) { saved.textContent = errorText(e); });
      } }, icon('save'), 'Save note');
      w.appendChild(section(ch.title + (ch.technical ? ' (full document only)' : ''), ch.sections.length + (ch.more || 0), el('div', {}, el('p', { style: 'margin:0', text: ch.lead }),
        ch.facts ? xStats(ch.facts.map(function (f) { return [f.value, f.label]; })) : null,
        ch.flow ? flowBoxes(ch.flow) : null,
        (ch.flows || []).map(function (f) { return el('div', {}, el('div', { className: 'lab', style: 'margin-top:12px', text: f.title }), flowBoxes(f.steps)); }),
        ch.sections.map(function (s) { return el('div', { className: 'lrow' }, el('span', {}, el('b', { text: s.title + (s.summary ? ': ' : '') }), s.summary), s.rows ? el('span', { className: 'muted small', text: fmtNum(s.rows) + ' rows' }) : null); }),
        ch.more ? el('p', { className: 'muted small', style: 'margin:8px 0 0', text: 'And ' + fmtNum(ch.more) + ' more in the document.' }) : null,
        el('div', { className: 'lab', style: 'margin-top:14px', text: 'Your notes for this chapter' }), noteBox, el('div', { className: 'bar', style: 'margin-top:6px' }, saveBtn, saved))));
    });
    xNotes(w, d);
  };
