  // ---------- lookup ----------
  state.lk = { tab: 'person', q: '', matches: null, person: null, sources: null, source: null, filter: '' };
  function renderLookup() {
    if (onXPage()) return renderXPage();
    var L = state.lk;
    var outer = $('lookup');
    outer.textContent = '';
    var w = el('div', { className: 'wrap', style: 'max-width:1240px' });
    outer.appendChild(w);
    w.appendChild(el('div', { className: 'rhead', style: 'margin-bottom:4px' }, el('span', { className: 'cat-ico', style: 'color:#2457d6;background:#eaf0fd' }, icon('search')),
      el('div', {}, el('h2', { text: 'Lookup' }), el('p', { className: 'desc', text: 'Everything about one identity or one source on one page. Read-only.' }))));
    var tabs = el('div', { className: 'tabs' });
    [['person', 'Identity', 'people'], ['source', 'Source', 'db'], ['ownership', 'Ownership', 'layers']].forEach(function (t) {
      tabs.appendChild(el('button', { className: 'tab' + (L.tab === t[0] ? ' active' : ''), onclick: function () { L.tab = t[0]; renderLookup(); } }, icon(t[2]), t[1]));
    });
    w.appendChild(tabs);
    if (L.tab === 'person') renderPerson(w); else if (L.tab === 'ownership') renderOwnership(w); else renderSourceLookup(w);
  }
  var searchTimer;
  function renderPerson(w) {
    var L = state.lk;
    var input = el('input', { className: 'input', value: L.q, placeholder: 'Name, username or email (at least 2 characters)', style: 'font-size:15px;padding:11px 12px 11px 36px' });
    var list = el('div');
    input.addEventListener('input', function () {
      L.q = input.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function () {
        if (L.q.trim().length < 2) { L.matches = null; drawMatches(); return; }
        list.textContent = ''; list.appendChild(el('div', { className: 'progress' }, el('span', { className: 'spinner' }), 'Searching...'));
        var asked = L.q;
        api('/api/people?q=' + encodeURIComponent(asked)).then(function (r) { if (asked === L.q) { L.matches = r.people; drawMatches(); } }).catch(function (e) { list.textContent = ''; list.appendChild(el('div', { className: 'error', text: errorText(e) })); });
      }, 300);
    });
    function drawMatches() {
      list.textContent = '';
      if (!L.matches) return;
      if (!L.matches.length) { list.appendChild(el('div', { className: 'muted', style: 'padding:10px', text: 'Nobody found.' })); return; }
      list.appendChild(el('div', { className: 'matches' }, L.matches.map(function (m) {
        return el('button', { className: 'match' + (L.person && L.person.id === m.id ? ' sel' : ''), onclick: function () { openPerson(m.id); } },
          el('b', { text: m.name }), el('span', { className: 'muted', text: [m.username, m.email, m.department, m.lifecycleState].filter(Boolean).join(' · ') }));
      })));
    }
    w.appendChild(el('section', { className: 'card' }, el('div', { className: 'searchbox' }, icon('search'), input), list));
    drawMatches();
    setTimeout(function () { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }, 0);
    if (L.loading) w.appendChild(el('div', { className: 'progress' }, el('span', { className: 'spinner' }), 'Reading accounts, access and recent activity...'));
    else if (L.personError) w.appendChild(el('div', { className: 'error', text: L.personError }));
    else if (L.person) { w.appendChild(identityActions(L.person)); w.appendChild(personView(L.person)); }
  }
  function openPerson(id) {
    var L = state.lk;
    L.loading = true; L.personError = null; renderLookup();
    api('/api/people/' + id).then(function (p) { L.person = p; L.loading = false; L.matches = null; renderLookup(); }).catch(function (e) { L.loading = false; L.personError = errorText(e); renderLookup(); });
  }
  /** The cells of a table on the page as plain values, for a download of what is shown. */
  function tableCells(table) {
    var text = function (c) { var t = (c.textContent || '').replace(/\s+/g, ' ').trim(); return t === '—' ? null : c.title && /In UTC: /.test(c.title) ? c.title.replace(/^.*In UTC: /, '') + 'Z' : t; };
    // A column without a heading holds buttons, not data: it is left out.
    var heads = Array.prototype.map.call(table.querySelectorAll('thead th'), function (h) { return (h.textContent || '').replace(/[▲▼]/g, '').trim(); });
    var keep = heads.map(function (h, i) { return h ? i : -1; }).filter(function (i) { return i >= 0; });
    return {
      columns: keep.map(function (i) { return heads[i]; }),
      rows: Array.prototype.map.call(table.querySelectorAll('tbody tr'), function (tr) { return keep.map(function (i) { return tr.children[i] ? text(tr.children[i]) : null; }); })
    };
  }
  /** Excel, CSV and HTML buttons that download a table as it stands on the page when pressed. */
  function domExport(name, getTable) {
    return el('div', { className: 'bar tblx' }, ['xlsx', 'csv', 'html'].map(function (f, i) {
      return el('button', { className: 'btn sm' + (i === 0 ? ' primary' : ''), title: 'Download this table', onclick: function () {
        var table = getTable();
        if (!table) { toast('There is no table to download yet.'); return; }
        var t = tableCells(table);
        tableExport(name, t.columns.map(function (c, k) { return c || 'Column ' + (k + 1); }), function () { return t.rows; }).children[i].click();
      } }, icon('download'), ['Excel', 'CSV', 'HTML'][i]);
    }));
  }
  /**
   * A titled card. When its body holds one table and no download of its own, the card gets
   * Excel, CSV and HTML buttons for that table, so every list on a page can be taken along.
   */
  function section(title, count, body) {
    var head = el('div', { className: 'card-h' }, el('h3', {}, title, count !== null && count !== undefined ? el('span', { className: 'pill off', text: String(count) }) : null));
    var card = el('section', { className: 'card' }, head, body);
    var tables = body && body.querySelectorAll ? body.querySelectorAll('table') : [];
    if (tables.length === 1 && !body.querySelector('a[href*="/download"], .tblx') && tables[0].querySelector('tbody tr')) {
      var bar = domExport(typeof title === 'string' ? title : (head.textContent || 'Table'), function () { return card.querySelector('table'); });
      head.appendChild(bar);
    }
    return card;
  }
  function simpleTable(headers, rows, label) {
    if (!rows.length) return el('div', { className: 'muted', text: 'None.' });
    // Focusable so a long table can be scrolled with the keyboard.
    return el('div', { className: 'table-wrap', style: 'max-height:46vh', tabindex: '0', role: 'region', 'aria-label': label || 'Table: ' + headers.filter(Boolean).join(', ') }, el('table', {},
      el('thead', {}, el('tr', {}, headers.map(function (h) { return el('th', { text: h, style: 'cursor:default' }); }))),
      el('tbody', {}, rows.map(function (r) { return el('tr', {}, r.map(function (v) {
        if (v && v.nodeType) return el('td', {}, v);
        return el('td', { className: v === null || v === undefined || v === '' ? 'empty-cell' : '', text: v === null || v === undefined || v === '' ? '—' : String(v) });
      })); }))));
  }
  function yesNo(v, badWhenYes) { return el('span', { className: v ? (badWhenYes ? 'chg lose' : 'yes') : 'no', text: v ? 'Yes' : 'No' }); }
  function personView(p) {
    var box = el('div');
    var lcBad = p.inactive || /inactive|terminat|disabled|leaver/i.test(p.lifecycleState || '');
    box.appendChild(el('section', { className: 'card' },
      el('div', { className: 'bar', style: 'align-items:flex-start' }, el('div', { className: 'avatar', text: (p.name || '?').split(/\s+/).map(function (x) { return x.charAt(0); }).slice(0, 2).join('').toUpperCase() }),
        el('div', { style: 'flex:1' }, el('h2', { style: 'margin:0;font-size:20px', text: p.name }),
          el('div', { className: 'kv', style: 'margin-top:4px' }, el('span', { text: p.username || '' }), el('span', { text: p.email || 'no email' }), el('span', { text: 'Manager: ' + (p.manager || 'none') }), el('span', { text: 'Profile: ' + (p.identityProfile || '?') }))),
        el('span', { className: 'pill ' + (lcBad ? 'off' : 'on'), text: p.lifecycleState || 'no lifecycle state' }), openInIsc('/ui/a/admin/identities/' + encodeURIComponent(p.id) + '/details/attributes', true)),
      el('div', { className: 'flags' }, p.flags.map(function (f) { return el('div', { className: 'flag ' + f.level, text: f.text }); }))));
    p.notes.forEach(function (n) { box.appendChild(note(n)); });
    var byType = {}, srcs = {}, priv = 0, direct = 0;
    p.access.forEach(function (a) { byType[a.type] = (byType[a.type] || 0) + 1; if (a.source) srcs[a.source] = 1; if (a.privileged) priv++; if (a.type === 'ENTITLEMENT' && a.direct) direct++; });
    box.appendChild(el('div', { className: 'bigstats' },
      el('div', { className: 'bigstat' }, el('b', { text: String(p.accounts.length) }), el('span', { text: 'accounts' })),
      el('div', { className: 'bigstat' }, el('b', { text: String(byType.ROLE || 0) }), el('span', { text: 'roles' })),
      el('div', { className: 'bigstat' }, el('b', { text: String(byType.ACCESS_PROFILE || 0) }), el('span', { text: 'access profiles' })),
      el('div', { className: 'bigstat' }, el('b', { text: String(byType.ENTITLEMENT || 0) }), el('span', { text: 'entitlements (' + direct + ' assigned directly)' })),
      el('div', { className: 'bigstat' + (priv ? ' lose' : '') }, el('b', { text: String(priv) }), el('span', { text: 'privileged access items' })),
      el('div', { className: 'bigstat' }, el('b', { text: String(Object.keys(srcs).length) }), el('span', { text: 'sources with access' }))));
    box.appendChild(section('Accounts', p.accounts.length, simpleTable(['Source', 'Account', 'Disabled', 'Locked', 'Privileged', 'Password set'],
      p.accounts.map(function (a) { return [a.source, a.name, yesNo(a.disabled, true), yesNo(a.locked, true), yesNo(a.privileged), (a.passwordLastSet || '').slice(0, 10)]; }))));
    box.appendChild(section('Recent provisioning (30 days)', p.activities.length, simpleTable(['Time', 'Action', 'Sources', 'Status', 'Errors'],
      p.activities.map(function (a) { return [when(a.created), a.action, a.sources, a.status, a.errors.join('; ')]; }))));
    box.appendChild(section('Access', p.access.length, simpleTable(['Type', 'Access', 'Source', 'Privileged', 'Assigned directly'],
      p.access.map(function (a) { return [a.type, a.name, a.source, yesNo(a.privileged), a.type === 'ENTITLEMENT' ? (a.direct ? 'Yes' : 'Through a role or access profile') : 'Yes']; }))));
    box.appendChild(timelineSection(p));
    box.appendChild(section('Access requests', p.requests.length, simpleTable(['Submitted', 'Access', 'Type', 'State'], p.requests.map(function (r) { return [when(r.created), r.name, r.type, r.state]; }))));
    box.appendChild(section('Audit events about this identity (30 days)', p.events.length, simpleTable(['Time', 'Event', 'Status', 'By'], p.events.map(function (e) { return [when(e.created), e.name, e.status, e.actor]; }))));
    box.appendChild(section('Identity attributes', p.attributes.length, simpleTable(['Attribute', 'Value'], p.attributes.map(function (a) { return [a.name, a.value]; }))));
    return box;
  }
  function renderSourceLookup(w) {
    var L = state.lk;
    if (L.source || L.sourceLoading || L.sourceError) {
      w.appendChild(el('button', { className: 'btn ghost', style: 'margin-bottom:10px', onclick: function () { L.source = null; L.sourceError = null; renderLookup(); } }, '← All sources'));
      if (L.sourceLoading) w.appendChild(el('div', { className: 'progress' }, el('span', { className: 'spinner' }), 'Reading counts, aggregations and errors for this source...'));
      else if (L.sourceError) w.appendChild(el('div', { className: 'error', text: L.sourceError }));
      else w.appendChild(sourceView(L.source));
      return;
    }
    if (!L.sources) {
      w.appendChild(el('div', { className: 'progress' }, el('span', { className: 'spinner' }), 'Reading sources and their recent aggregations...'));
      api('/api/sources').then(function (r) { L.sources = r; renderLookup(); }).catch(function (e) { L.sources = { sources: [], notes: [errorText(e)] }; renderLookup(); });
      return;
    }
    var f = el('input', { className: 'input', placeholder: 'Filter sources...', value: L.filter, style: 'max-width:320px' });
    var tableBox = el('div');
    function draw() {
      var q = L.filter.toLowerCase();
      var list = L.sources.sources.filter(function (s) { return !q || (s.name + ' ' + (s.type || '') + ' ' + (s.owner || '')).toLowerCase().indexOf(q) >= 0; });
      tableBox.textContent = '';
      tableBox.appendChild(simpleTable(['Source', 'Connection', 'Last aggregation', 'Last success', 'Owner', 'Type'], list.map(function (s) {
        var agg = s.lastAggregation ? el('span', {}, el('span', { className: 'chg ' + (s.lastAggregation.status === 'PASSED' ? 'gain' : 'lose'), text: s.lastAggregation.status === 'PASSED' ? 'Passed' : 'Failed' }), ' ' + ago(s.lastAggregation.created)) : el('span', { className: 'muted', text: 'none in 7 days' });
        return [el('button', { className: 'btn link', style: 'padding:0', text: s.name, onclick: function () { openSource(s.id); } }), el('span', { className: 'chg ' + (s.healthy ? 'gain' : 'lose'), text: s.healthy ? 'OK' : (s.status || '').replace('SOURCE_STATE_', '').replace(/_/g, ' ').toLowerCase() }), agg, s.lastSuccess ? ago(s.lastSuccess) : null, s.owner || null, s.type || null];
      })));
    }
    f.addEventListener('input', function () { L.filter = f.value; draw(); });
    var bad = L.sources.sources.filter(function (s) { return !s.healthy; }).length;
    w.appendChild(el('section', { className: 'card' }, el('div', { className: 'card-h' }, el('h3', { text: 'Sources' }), el('span', { className: 'muted small', text: L.sources.sources.length + ' sources, ' + bad + ' with a connection problem' }), f, domExport('Sources', function () { return tableBox.querySelector('table'); })), tableBox));
    L.sources.notes.forEach(function (n) { w.appendChild(note(n)); });
    draw();
  }
  function openSource(id) {
    var L = state.lk;
    L.sourceLoading = true; L.sourceError = null; renderLookup();
    api('/api/sources/' + id).then(function (d) { L.source = d; L.sourceLoading = false; renderLookup(); }).catch(function (e) { L.sourceLoading = false; L.sourceError = errorText(e); renderLookup(); });
  }
  function sourceView(d) {
    var s = d.source, box = el('div');
    box.appendChild(el('section', { className: 'card' },
      el('div', { className: 'bar' }, el('h2', { style: 'margin:0;font-size:20px;flex:1', text: s.name }), el('span', { className: 'pill ' + (s.healthy ? 'on' : 'off'), text: s.healthy ? 'Connection OK' : (s.status || '').replace('SOURCE_STATE_', '').replace(/_/g, ' ').toLowerCase() }), openInIsc('/ui/a/admin/connections/sources/' + encodeURIComponent(s.id) + '/menu/base_configuration')),
      el('div', { className: 'kv', style: 'margin-top:6px' }, el('span', { text: s.type || '' }), el('span', { text: 'Owner: ' + (s.owner || 'none') }), el('span', { text: s.authoritative ? 'Authoritative' : 'Not authoritative' }), s.description ? el('span', { text: s.description }) : null)));
    var cnt = d.counts;
    var stat = function (v, label, cls) { return el('div', { className: 'bigstat' + (cls ? ' ' + cls : '') }, el('b', { text: v === null ? '—' : fmtNum(v) }), el('span', { text: label })); };
    box.appendChild(el('div', { className: 'bigstats' }, stat(cnt.accounts, 'accounts'), stat(cnt.uncorrelated, 'not linked to an identity', cnt.uncorrelated ? 'lose' : ''), stat(cnt.entitlements, 'entitlements'), stat(cnt.entitlementsWithoutOwner, 'entitlements without owner', cnt.entitlementsWithoutOwner ? 'lose' : ''),
      el('div', { className: 'bigstat' }, el('b', { text: s.lastSuccess ? ago(s.lastSuccess) : 'none' }), el('span', { text: 'last successful aggregation (30 days)' }))));
    var open = function (id, params) { return el('button', { className: 'btn sm', onclick: function () {
      var rep = state.reports.filter(function (x) { return x.definition.id === id; })[0];
      showPage('reports'); select(rep); Object.keys(params).forEach(function (k) { state.paramValues[k] = params[k]; }); renderMain();
    } }, icon('file'), 'Open report'); };
    box.appendChild(el('div', { className: 'bar', style: 'margin-bottom:16px' }, el('span', { className: 'muted', text: 'Reports for this source:' }),
      el('span', {}, 'Unlinked accounts ', open('uncorrelated-accounts', { sources: [s.id] })), el('span', {}, 'Everyone with an account ', open('application-accounts', { sources: [s.id] })), el('span', {}, 'Entitlements without owner ', open('entitlements-without-owner', { sources: [s.id] }))));
    d.notes.forEach(function (n) { box.appendChild(note(n)); });
    if (d.usedBy) box.appendChild(section('Used by', null, el('div', {},
      d.usedBy.identityProfiles.length ? simpleTable(['Identity profile', 'How it uses this source'], d.usedBy.identityProfiles.map(function (x) { return [x.name, x.how]; })) : el('div', { className: 'muted', text: 'No identity profile reads this source.' }),
      el('div', { className: 'kv', style: 'margin-top:10px' }, el('span', {}, el('b', { text: d.usedBy.accessProfiles === null ? '\u2014' : fmtNum(d.usedBy.accessProfiles) }), ' access profiles on this source'), el('span', {}, el('b', { text: fmtNum(d.usedBy.mappedAttributes) }), ' identity attribute mappings read it')))));
    box.appendChild(diagnosticsCard(s));
    box.appendChild(sourceConfigCard(s.id));
    box.appendChild(section('Provisioning errors by cause (7 days)', d.causes.length, simpleTable(['Cause', 'Errors'], d.causes.map(function (c) { return [c.cause, c.count]; }))));
    box.appendChild(section('Aggregations (30 days)', d.aggregations.length, simpleTable(['Time', 'Event', 'Status', 'Errors'], d.aggregations.map(function (a) { return [when(a.created), a.name, el('span', { className: 'chg ' + (a.status === 'PASSED' ? 'gain' : 'lose'), text: a.status || '?' }), a.errors]; }))));
    box.appendChild(section('Latest provisioning errors (7 days)', d.errors.length, simpleTable(['Time', 'Action', 'For', 'Error'], d.errors.map(function (e) { return [when(e.created), e.action, e.person, e.error]; }))));
    return box;
  }

