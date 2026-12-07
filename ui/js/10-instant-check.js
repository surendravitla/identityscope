  // ---------- instant check ----------
  state.chk = { results: null, meta: null, selected: null, auto: 0, timer: null, busy: null };
  var STATUS = { ok: ['OK', 'ok'], warn: ['Attention', 'warn'], bad: ['Problem', 'bad'], error: ['Could not check', 'err'], off: ['Off', 'off'] };
  function ago(iso) {
    if (!iso) return '';
    var s = Math.round((Date.now() - Date.parse(iso)) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago';
    return Math.round(s / 86400) + ' days ago';
  }
  function when(iso) { return iso ? iso.replace('T', ' ').slice(0, 16) : '—'; }
  function sparkline(points, w, h) {
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
    svg.setAttribute('width', w); svg.setAttribute('height', h);
    svg.setAttribute('class', 'spark');
    var vals = (points || []).filter(function (p) { return p.value !== null && p.value !== undefined; }).slice(-30);
    if (vals.length < 2) return svg;
    var max = Math.max.apply(null, vals.map(function (p) { return p.value; })), min = Math.min.apply(null, vals.map(function (p) { return p.value; }));
    var span = max - min || 1;
    var pts = vals.map(function (p, i) { return (i * (w - 4) / (vals.length - 1) + 2).toFixed(1) + ',' + (h - 3 - ((p.value - min) / span) * (h - 6)).toFixed(1); });
    var line = document.createElementNS(NS, 'polyline');
    line.setAttribute('points', pts.join(' '));
    line.setAttribute('fill', 'none'); line.setAttribute('stroke', 'currentColor'); line.setAttribute('stroke-width', '1.8'); line.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(line);
    var last = pts[pts.length - 1].split(',');
    var dot = document.createElementNS(NS, 'circle');
    dot.setAttribute('cx', last[0]); dot.setAttribute('cy', last[1]); dot.setAttribute('r', '2.6'); dot.setAttribute('fill', 'currentColor');
    svg.appendChild(dot);
    var t = document.createElementNS(NS, 'title');
    t.textContent = vals.length + ' checks, from ' + fmtNum(min) + ' to ' + fmtNum(max);
    svg.appendChild(t);
    return svg;
  }
  function loadCheckMeta() { return api('/api/checks').then(function (m) { state.chk.meta = m; return m; }); }
  function runAllChecks() {
    var c = state.chk;
    if (c.busy) return;
    c.busy = 'Starting the checks...'; c.error = null; c.partial = []; renderChecks();
    api('/api/checks/run', 'POST', {}).then(function (r) {
      c.job = r.job;
      pollJob(r.job, function (m, st) {
          c.busy = m;
          // Tiles fill in as each check finishes; the page is drawn again only when one more is done.
          var part = (st && st.partial) || [];
          if (part.length !== (c.partial || []).length) { c.partial = part; renderChecks(); return; }
          var p = $('chk-progress'); if (p) p.textContent = m;
        },
        function (s) { c.busy = null; c.partial = null; c.results = s.extra.results; c.headline = s.extra.headline; c.at = new Date().toISOString(); loadCheckMeta().then(renderChecks, renderChecks); },
        function (e) { c.busy = null; c.partial = null; c.error = e; renderChecks(); });
    }).catch(function (e) { c.busy = null; c.partial = null; c.error = errorText(e); renderChecks(); });
  }
  function setAuto(min) {
    var c = state.chk;
    c.auto = min;
    if (c.timer) clearInterval(c.timer);
    c.timer = min ? setInterval(function () { if (!$('checks').classList.contains('hidden')) runAllChecks(); }, min * 60000) : null;
  }
  function renderChecks() {
    var c = state.chk;
    var outer = $('checks');
    outer.textContent = '';
    var w = el('div', { className: 'wrap', style: 'max-width:1240px' });
    outer.appendChild(w);
    if (!c.meta) { w.appendChild(el('div', { className: 'progress' }, el('span', { className: 'spinner' }), 'Loading...')); loadCheckMeta().then(renderChecks, function (e) { w.appendChild(el('div', { className: 'error', text: errorText(e) })); }); return; }
    var autoSel = el('select', { className: 'input', style: 'width:auto', 'aria-label': 'Refresh the instant check automatically' }, [[0, 'Refresh: off'], [5, 'Every 5 min'], [15, 'Every 15 min'], [30, 'Every 30 min'], [60, 'Every hour']].map(function (o) { return el('option', { value: String(o[0]), text: o[1] }); }));
    autoSel.value = String(c.auto || 0);
    autoSel.addEventListener('change', function () { setAuto(Number(autoSel.value)); });
    w.appendChild(el('div', { className: 'rhead', style: 'margin-bottom:16px;align-items:center' }, el('span', { className: 'cat-ico', style: 'color:#b91c1c;background:#fdeaea' }, icon('pulse')),
      el('div', { style: 'flex:1' }, el('h2', { text: 'Instant check' }), el('p', { className: 'desc', text: 'Every daily check in one click: provisioning, aggregations, sources, identities, requests, leavers, campaigns. Read-only.' })),
      autoSel,
      el('button', { className: 'btn', onclick: function () { c.showLimits = !c.showLimits; renderChecks(); } }, icon('sliders'), 'Limits'),
      el('button', { className: 'btn primary', disabled: !!c.busy, onclick: runAllChecks }, icon('play'), c.results ? 'Check again' : 'Run all checks')));
    var hs = healthScore(c.meta);
    if (hs && !c.busy) w.appendChild(scoreCard(hs, true));
    if (c.showLimits) w.appendChild(limitsCard());
    if (c.error) w.appendChild(el('div', { className: 'error', text: c.error }));
    var trends = c.meta.trends || {};
    var results = c.busy ? (c.partial || []) : c.results;
    var bad = 0, warn = 0, err = 0;
    (results || []).forEach(function (r) { if (r.status === 'bad') bad++; else if (r.status === 'warn') warn++; else if (r.status === 'error') err++; });
    if (c.busy) w.appendChild(el('div', { className: 'banner run' }, el('span', { className: 'spinner' }), el('span', { id: 'chk-progress', text: c.busy, style: 'flex:1' }), stopButton()));
    else if (results) {
      var level = bad ? 'bad' : warn || err ? 'warn' : 'ok';
      w.appendChild(el('div', { className: 'banner ' + level },
        el('b', { text: level === 'ok' ? 'All checks OK' : c.headline.charAt(0).toUpperCase() + c.headline.slice(1) }),
        el('span', { text: 'Checked ' + ago(c.at) + (c.auto ? ' · refreshes every ' + c.auto + ' min' : '') }),
        el('span', { style: 'flex:1' }),
        c.job ? el('a', { className: 'btn sm', href: '/api/jobs/' + c.job + '/download?format=xlsx&k=' + encodeURIComponent(KEY), download: '' }, icon('download'), 'Summary in Excel') : null));
    } else {
      var lastAt = null;
      Object.keys(trends).forEach(function (k) { var p = trends[k].points; if (p && p.length && (!lastAt || p[p.length - 1].at > lastAt)) lastAt = p[p.length - 1].at; });
      w.appendChild(el('div', { className: 'banner idle' }, el('b', { text: lastAt ? 'Last checked ' + ago(lastAt) : 'Not checked yet' }), el('span', { text: 'Press "Run all checks". Each tile fills in as its check finishes. Most take seconds; on a large tenant the checks that read every identity can take much longer.' })));
    }
    var grid = el('div', { className: 'tiles-chk' });
    var byId = {};
    (results || []).forEach(function (r) { byId[r.id] = r; });
    c.meta.checks.forEach(function (m) {
      var r = byId[m.id];
      var tr = trends[m.id] || {};
      var off = m.optIn ? !(m.settings && m.settings.enabled === true) : (m.settings && m.settings.enabled === false);
      var st = off ? 'off' : r ? r.status : (tr.status || null);
      var stale = !r && st;
      var tile = el('button', { className: 'chk ' + (st ? STATUS[st][1] : 'none') + (c.selected === m.id ? ' sel' : '') + (stale ? ' stale' : ''), onclick: function () { c.selected = c.selected === m.id ? null : m.id; renderChecks(); } });
      tile.appendChild(el('div', { className: 'chk-top' }, el('span', { className: 'chk-dot' }), el('span', { className: 'chk-label', text: m.label }), c.busy && !r && !off ? el('span', { className: 'chk-st', text: 'checking\u2026' }) : st ? el('span', { className: 'chk-st', text: STATUS[st][0] + (stale && !off ? ' (last time)' : '') }) : null));
      var value = r ? r.value : (tr.points && tr.points.length ? tr.points[tr.points.length - 1].value : null);
      tile.appendChild(el('div', { className: 'chk-mid' }, el('b', { text: value === null || value === undefined ? '—' : fmtNum(value) }), el('span', { className: 'muted', text: value === 1 ? (m.unit === 'people' ? 'person' : m.unit.replace(/ies$/, 'y').replace(/s$/, '')) : m.unit }),
        el('span', { style: 'flex:1' }), sparkline(tr.points, 92, 30)));
      tile.appendChild(el('div', { className: 'chk-sum', text: off ? (m.optIn && !(m.settings && m.settings.enabled === false) ? (m.id === 'event-triggers' ? 'Off. Switch it on in Limits to check deliveries and keep the counts per day.' : 'Needs setting up: save the end-date attribute on Warnings > End dates.') : 'Switched off in Limits.') : r ? r.summary : (tr.summary || m.description) }));
      if (r && r.newCount && !m.growth) tile.appendChild(el('span', { className: 'pill blue', text: r.newCount + ' new' }));
      if (r && r.top && r.top.length) tile.appendChild(el('div', { className: 'chk-top3' }, r.top.map(function (x) { return el('div', {}, el('span', { text: x.label }), el('b', { text: fmtNum(x.count) })); })));
      grid.appendChild(tile);
    });
    w.appendChild(grid);
    if (c.selected) w.appendChild(checkDetail(c.meta.checks.filter(function (m) { return m.id === c.selected; })[0], byId[c.selected], trends[c.selected]));
  }
  function checkDetail(m, r, tr) {
    var card = el('section', { className: 'card', style: 'margin-top:16px' });
    card.appendChild(el('div', { className: 'card-h' }, el('h3', { text: m.label }),
      m.report ? el('button', { className: 'btn sm', onclick: function () {
        var rep = state.reports.filter(function (x) { return x.definition.id === m.report; })[0];
        if (!rep) return;
        showPage('reports'); select(rep);
        if (r && r.params) Object.keys(r.params).forEach(function (k) { state.paramValues[k] = r.params[k]; });
        renderMain();
      } }, icon('file'), 'Open the full report') : null));
    card.appendChild(el('p', { className: 'muted', style: 'margin-top:0', text: m.description + ' Amber from ' + fmtNum((m.settings.warn || m.defaults.warn)) + ', red from ' + fmtNum((m.settings.bad || m.defaults.bad)) + (m.growth ? ' more than the previous check.' : '.') }));
    var pts = (tr && tr.points) || [];
    if (pts.length >= 2) {
      card.appendChild(el('div', { className: 'trend' }, el('div', { className: 'muted small', text: 'Trend (' + pts.length + ' checks since ' + when(pts[0].at).slice(0, 10) + ')' }), sparkline(pts, 640, 90)));
    }
    var fx = fixCard(m.id);
    if (fx && (!r || r.status !== 'ok')) card.appendChild(fx);
    if (!r) { card.appendChild(el('div', { className: 'muted', text: 'Run the checks to see the details.' })); return card; }
    if (r.newItems && r.newItems.length) {
      // One quiet line; the list opens on request.
      state.chk.showNew = state.chk.showNew || {};
      var open = state.chk.showNew[m.id];
      card.appendChild(el('p', { className: 'muted small', style: 'margin:8px 0' }, el('b', { text: fmtNum(r.newCount) + ' new since the previous check. ' }),
        el('button', { className: 'btn link', style: 'padding:0', text: open ? 'Hide' : 'Show which', onclick: function () { state.chk.showNew[m.id] = !open; renderChecks(); } })));
      if (open) card.appendChild(el('ul', { className: 'muted small', style: 'margin:0 0 10px;padding-left:18px' }, r.newItems.map(function (x) { return el('li', { text: x }); }),
        r.newCount > r.newItems.length ? el('li', { text: 'and ' + (r.newCount - r.newItems.length) + ' more' }) : null));
    }
    if (r.status === 'error') { card.appendChild(el('div', { className: 'error', text: r.error })); return card; }
    var c = state.chk, rt = r.retry, showLater = false;
    if (c.job && (r.rows.length || (rt && rt.laterRows.length))) {
      var dl = function (f, label, primary) { return el('a', { className: 'btn sm' + (primary ? ' primary' : ''), href: '/api/jobs/' + c.job + '/download?format=' + f + '&check=' + encodeURIComponent(m.id) + '&k=' + encodeURIComponent(KEY), download: '' }, icon('download'), label); };
      card.appendChild(el('div', { className: 'bar', style: 'margin:8px 0;gap:8px' }, el('span', { className: 'muted small', text: rt ? 'Download these rows, with the ones that succeeded later:' : 'Download these rows:' }), dl('xlsx', 'Excel', true), dl('csv', 'CSV'), dl('html', 'HTML')));
    }
    if (rt && rt.failed) {
      c.retryView = c.retryView || {};
      showLater = c.retryView[m.id] === 'later' && rt.laterRows.length > 0;
      var tiles = [[rt.failed, 'failed in all'], [rt.later, 'succeeded on a later try', 'gain']];
      if (rt.part) tiles.push([rt.part, 'part succeeded']);
      tiles.push([rt.still, m.id === 'workflow-failures' ? 'not yet succeeded' : 'still failing', rt.still ? 'lose' : '']);
      card.appendChild(xStats(tiles));
      var pick = function (v, label) { return el('button', { className: 'sg' + ((showLater ? 'later' : 'open') === v ? ' on' : ''), onclick: function () { c.retryView[m.id] = v; renderChecks(); } }, label); };
      card.appendChild(el('div', { className: 'bar', style: 'margin:10px 0' }, el('div', { className: 'sgs' }, pick('open', 'Not yet succeeded (' + fmtNum(r.value) + ')'), pick('later', 'Succeeded later (' + fmtNum(rt.later) + ')')),
        el('span', { className: 'muted small', text: 'The check counts only what has not succeeded yet.' })));
    }
    if (showLater) {
      card.appendChild(el('div', { className: 'table-wrap', style: 'max-height:50vh' }, el('table', {},
        el('thead', {}, el('tr', {}, r.columns.map(function (h) { return el('th', { text: h, style: 'cursor:default' }); }))),
        el('tbody', {}, rt.laterRows.map(function (row) { return el('tr', {}, row.map(function (v) { return el('td', { className: v === null || v === '' ? 'empty-cell' : '', text: v === null || v === '' ? '—' : cellText(v) }); })); })))));
      if (rt.later > rt.laterRows.length) card.appendChild(note('Showing ' + rt.laterRows.length + ' of ' + fmtNum(rt.later) + '.'));
      return card;
    }
    if (!r.rows.length) { card.appendChild(el('div', { className: 'empty', text: rt && rt.later ? 'Nothing is still failing: every failure went through on a later try.' : 'Nothing found. Good.' })); return card; }
    card.appendChild(el('div', { className: 'table-wrap', style: 'max-height:50vh' }, el('table', {},
      el('thead', {}, el('tr', {}, r.columns.map(function (h) { return el('th', { text: h, style: 'cursor:default' }); }), m.growth ? null : el('th', { style: 'cursor:default' }, el('span', { className: 'sr-only', text: 'Exception' })))),
      el('tbody', {}, r.rows.map(function (row, i) {
        var key = r.rowKeys && r.rowKeys[i];
        return el('tr', {}, row.map(function (v) { return el('td', { className: typeof v === 'number' ? 'num' : v === null || v === '' ? 'empty-cell' : '', text: v === null || v === '' ? '—' : cellText(v) }); }),
          m.growth ? null : el('td', { style: 'width:1%;white-space:nowrap' }, key ? el('button', { className: 'btn sm', title: 'Accept this item as an exception, with a reason and an end date', 'aria-label': 'Accept ' + key + ' as an exception', onclick: function () { acceptDialog(m, key, runAllChecks); } }, 'Accept…') : null));
      })))));
    if (r.value > r.rows.length) card.appendChild(note('Showing ' + r.rows.length + ' of ' + fmtNum(r.value) + '. Open the full report for everything.'));
    if (r.accepted) card.appendChild(el('p', { className: 'muted small' }, fmtNum(r.accepted) + ' accepted as exception' + (r.accepted === 1 ? '' : 's') + ' and left out. ', el('button', { className: 'btn link', style: 'padding:0', text: 'See exceptions', onclick: function () { state.au.tab = 'exceptions'; showPage('certs'); } })));
    return card;
  }
  function limitsCard() {
    var c = state.chk;
    var edits = {};
    var rows = c.meta.checks.map(function (m) {
      var s = m.settings || {};
      var e = edits[m.id] = { enabled: m.optIn ? s.enabled === true : s.enabled !== false, optIn: !!m.optIn, warn: s.warn, bad: s.bad, days: s.days };
      var on = el('input', { type: 'checkbox', checked: e.enabled });
      on.addEventListener('change', function () { e.enabled = on.checked; });
      var num = function (key, ph) {
        var i = el('input', { className: 'input', type: 'number', min: '1', value: e[key] === undefined ? '' : String(e[key]), placeholder: String(ph), style: 'width:110px;padding:5px 8px' });
        i.addEventListener('input', function () { e[key] = i.value === '' ? undefined : Number(i.value); });
        return i;
      };
      return el('tr', {}, el('td', {}, el('label', { className: 'check' }, on, m.label)),
        el('td', {}, num('warn', m.defaults.warn)), el('td', {}, num('bad', m.defaults.bad)),
        el('td', {}, m.defaults.days !== undefined ? num('days', m.defaults.days) : el('span', { className: 'muted', text: '—' })),
        el('td', { className: 'muted small', text: m.growth ? 'limits apply to the increase' : '' }));
    });
    var msg = el('span');
    return el('section', { className: 'card' }, el('div', { className: 'card-h' }, el('h3', { text: 'Limits' }), el('span', { className: 'muted small', text: 'empty = default (shown in grey). Also used by scheduled instant checks.' })),
      el('div', { className: 'table-wrap' }, el('table', {}, el('thead', {}, el('tr', {}, ['Check', 'Amber from', 'Red from', 'Days', ''].map(function (h) { return el('th', { text: h, style: 'cursor:default' }); }))), el('tbody', {}, rows))),
      el('div', { className: 'bar', style: 'margin-top:12px' }, el('button', { className: 'btn primary', onclick: function () {
        var out = {};
        Object.keys(edits).forEach(function (k) { var e = edits[k]; var o = {}; if (!e.enabled) o.enabled = false; else if (e.optIn) o.enabled = true; ['warn', 'bad', 'days'].forEach(function (x) { if (e[x] !== undefined && !isNaN(e[x])) o[x] = e[x]; }); out[k] = o; });
        msg.textContent = '';
        api('/api/checks/settings', 'PUT', { checks: out }).then(function () { toast('Limits saved'); c.showLimits = false; return loadCheckMeta(); }).then(renderChecks).catch(function (e) { msg.appendChild(el('span', { className: 'error', text: errorText(e) })); });
      } }, icon('save'), 'Save limits'), msg));
  }

