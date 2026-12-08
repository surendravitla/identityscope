  // ---------- The accounts behind one number of the accounts-per-source report ----------
  state.x.acct = {};
  /** which: { uncorrelated: true|false|undefined, disabled: true|false|undefined } */
  function openAccounts(sourceId, sourceName, which, label) {
    var A = X.acct;
    leaving('Number of accounts per source');
    A.sourceName = sourceName; A.sourceId = sourceId; A.uncorrelated = which.uncorrelated === true; A.label = label; A.data = null; A.q = '';
    showPage('acctlist');
    xRun(A, '/api/x/accounts/run', { sourceId: sourceId, uncorrelated: which.uncorrelated, disabled: which.disabled });
  }
  // ---------- The identities behind a number of the member count reports ----------
  state.x.members = {};
  function openMembers(kind, name, source) {
    var M = X.members;
    leaving(kind === 'ROLE' ? 'Number of members per role' : 'Number of members per access profile');
    M.kind = kind; M.name = name; M.data = null; M.q = '';
    showPage('members');
    xRun(M, '/api/x/members/run', { kind: kind, name: name, source: source || '' });
  }
  XPAGES.members = function (w) {
    var M = X.members;
    xHead(w, 'people', M.name ? 'Members of ' + M.name : 'Members of a role or access profile', 'The identities behind a number in the member count reports, with a download. Read from ISC now.');
    if (!M.name) { w.appendChild(el('div', { className: 'empty', text: 'Run the report "Number of members per role" and click a number in it.' })); return; }
    if (xWait(w, M)) return;
    var d = M.data;
    w.appendChild(xStats([[d.total, d.total === 1 ? 'identity holds this ' + d.kind.toLowerCase() : 'identities hold this ' + d.kind.toLowerCase()]]));
    var f = el('input', { className: 'input', placeholder: 'Filter by name, email, state or department', value: M.q || '', style: 'max-width:320px' });
    var box = el('div');
    var draw = function () {
      var q = (M.q || '').toLowerCase();
      var rows = d.rows.filter(function (r) { return !q || [r.identity, r.username, r.email, r.state, r.department, r.manager].join(' ').toLowerCase().indexOf(q) >= 0; });
      box.textContent = '';
      box.appendChild(rows.length ? simpleTable(['Identity', 'Username', 'Email', 'Lifecycle state', 'Department', 'Manager'], rows.slice(0, 500).map(function (r) {
        return [el('b', { text: r.identity }), r.username || null, r.email || null, r.state || null, r.department || null, r.manager || null];
      }), 'Members') : el('p', { className: 'muted', style: 'padding:14px', text: 'Nothing matches.' }));
      if (rows.length > 500) box.appendChild(el('p', { className: 'muted small', text: 'The first 500 of ' + fmtNum(rows.length) + ' are shown; the download has all.' }));
    };
    f.addEventListener('input', function () { M.q = f.value; draw(); });
    w.appendChild(el('section', { className: 'card' }, el('div', { className: 'bar', style: 'gap:10px' }, f, el('span', { style: 'flex:1' }), el('b', { className: 'small', text: 'Download this list (' + fmtNum(d.total) + (d.total === 1 ? ' identity):' : ' identities):') }), downloads(M.job))));
    w.appendChild(el('section', { className: 'card', style: 'padding:0;overflow:auto' }, box));
    draw();
    if (d.more) w.appendChild(note(fmtNum(d.more) + ' more are in the download only.'));
    xNotes(w, d);
  };
  XPAGES.acctlist = function (w) {
    var A = X.acct;
    xHead(w, 'people', A.sourceName ? A.sourceName + ': ' + A.label : 'Accounts of a source', 'The accounts behind a number in the report "Number of accounts per source". Read from ISC now, so it can differ slightly from a report that ran earlier.');
    if (!A.sourceName) { w.appendChild(el('div', { className: 'empty', text: 'Run the report "Number of accounts per source" and click a number in it.' })); return; }
    if (xWait(w, A)) return;
    var d = A.data;
    w.appendChild(xStats([[d.rows.length + (d.more || 0), d.what], [d.read, 'accounts read on the source']]));
    if (A.uncorrelated && d.rows.length) w.appendChild(el('div', { className: 'bar', style: 'margin-bottom:12px;gap:10px' }, el('span', { className: 'small', text: 'Want to know why these accounts are not linked to an identity?' }),
      el('button', { className: 'btn sm', onclick: function () { var H = ptState().corr; H.sourceIds = [A.sourceId]; H.data = null; H.error = null; wnState().tab = 'corr'; leaving(A.sourceName + ': ' + A.label); showPage('warnings'); } }, icon('search'), 'Diagnose these accounts')));
    var f = el('input', { className: 'input', placeholder: 'Filter by account or identity', value: A.q || '', style: 'max-width:300px' });
    var box = el('div');
    var draw = function () {
      var q = (A.q || '').toLowerCase();
      var rows = d.rows.filter(function (r) { return !q || (r.account + ' ' + (r.nativeIdentity || '') + ' ' + (r.identity || '')).toLowerCase().indexOf(q) >= 0; });
      box.textContent = '';
      box.appendChild(rows.length ? simpleTable(['Account', 'Native identity', 'Identity', 'State', 'Has entitlements', 'First seen'], rows.slice(0, 500).map(function (r) {
        return [el('b', { text: r.account }), r.nativeIdentity || null, r.identity || el('span', { className: 'muted', text: 'not linked' }), r.disabled ? 'disabled' : 'active', r.hasAccess === null ? null : r.hasAccess ? 'yes' : 'no', r.created || null];
      }), 'Accounts') : el('p', { className: 'muted', style: 'padding:14px', text: 'Nothing matches.' }));
      if (rows.length > 500) box.appendChild(el('p', { className: 'muted small', text: 'The first 500 of ' + fmtNum(rows.length) + ' are shown; the download has all.' }));
    };
    f.addEventListener('input', function () { A.q = f.value; draw(); });
    w.appendChild(el('section', { className: 'card' }, el('div', { className: 'bar', style: 'gap:10px' }, f, el('span', { style: 'flex:1' }), el('b', { className: 'small', text: 'Download this list (' + fmtNum(d.rows.length + (d.more || 0)) + (d.rows.length + (d.more || 0) === 1 ? ' account):' : ' accounts):') }), downloads(A.job))));
    w.appendChild(el('section', { className: 'card', style: 'padding:0;overflow:auto' }, box));
    draw();
    if (d.more) w.appendChild(note(fmtNum(d.more) + ' more are in the download only.'));
    xNotes(w, d);
  };

  // ---------- Accounts per source over time ----------
  /** Each full run of the report left one point. Draws the trend of one measure and the change per source. */
  function sourceTrend(holder, rerender) {
    var T = state.trend || (state.trend = { days: 60, measure: 'uncorrelatedActive', source: '*' });
    var box = el('div', { className: 'splitchart' });
    if (!T.loaded || T.loadedDays !== T.days) {
      T.loaded = true; T.loadedDays = T.days; T.points = null;
      api('/api/x/source-counts?days=' + T.days).then(function (r) { T.points = r.points || []; }, function () { T.points = []; }).then(rerender);
    }
    var days = numSelect(T, 'days', [[30, 'Last 30 days'], [60, 'Last 60 days'], [90, 'Last 90 days'], [180, 'Last 180 days'], [400, 'Everything kept']], 'Period');
    days.addEventListener('change', rerender);
    var measures = [['accounts', 'Accounts'], ['uncorrelated', 'Uncorrelated'], ['uncorrelatedActive', 'Uncorrelated and active'], ['disabled', 'Disabled']];
    box.appendChild(el('div', { className: 'bar', style: 'gap:10px;margin-bottom:10px' }, days,
      el('div', { className: 'sgs' }, measures.map(function (m) { return el('button', { className: 'sg' + (T.measure === m[0] ? ' on' : ''), onclick: function () { T.measure = m[0]; rerender(); } }, m[1]); }))));
    if (!T.points) { box.appendChild(el('div', { className: 'progress' }, el('span', { className: 'spinner' }), 'Reading the runs kept on this computer...')); return box; }
    var all = T.points, ALL = '*';
    if (!all.length) {
      box.appendChild(el('div', { className: 'empty' }, el('b', { text: 'No runs kept yet' }), 'A point is saved each time this report runs in full, by hand or on a schedule, for all sources or for chosen ones. Run it again later, or schedule it daily, and the trend appears here. Only the numbers are kept, on this computer.'));
      return box;
    }
    var val = function (p, id) { var s = p.sources[id]; return s && typeof s[T.measure] === 'number' ? s[T.measure] : null; };
    // Every source seen in the period, by its latest name and number.
    var latest = {};
    all.forEach(function (p) { Object.keys(p.sources).forEach(function (id) { latest[id] = p; }); });
    var ids = Object.keys(latest).sort(function (a, b) { return (val(latest[b], b) || 0) - (val(latest[a], a) || 0); });
    var nameOf = function (id) { return latest[id].sources[id].name; };
    var full = all.filter(function (p) { return !p.partial; });
    var totalOf = function (p) { return Object.keys(p.sources).reduce(function (n, id) { return n + (val(p, id) || 0); }, 0); };
    // The runs that say something about the chosen line: all of a source's runs, or only runs of all sources for the total.
    var seriesOf = function (id) {
      return (id === ALL ? full.map(function (p) { return { at: p.at, v: totalOf(p) }; }) : all.map(function (p) { return { at: p.at, v: val(p, id) }; })).filter(function (x) { return x.v !== null; });
    };
    if (T.source !== ALL && !latest[T.source]) T.source = full.length >= 2 ? ALL : ids[0];
    var signed = function (n) { return n === null ? '—' : (n > 0 ? '+' : '') + fmtNum(n); };
    var label = measures.filter(function (m) { return m[0] === T.measure; })[0][1].toLowerCase();
    var series = seriesOf(T.source), who = T.source === ALL ? 'All sources' : nameOf(T.source);
    var pick = el('select', { className: 'input', style: 'width:auto', 'aria-label': 'Source' },
      [el('option', { value: ALL, text: 'All sources together (' + full.length + ' run' + (full.length === 1 ? '' : 's') + ' of all sources)', selected: T.source === ALL })].concat(ids.map(function (id) { return el('option', { value: id, text: nameOf(id) + ' (' + seriesOf(id).length + ' runs)', selected: id === T.source }); })));
    pick.addEventListener('change', function () { T.source = pick.value; rerender(); });
    box.appendChild(el('div', { className: 'bar', style: 'gap:10px;margin:6px 0' }, el('b', { text: 'Show: ' }), pick));
    if (series.length) {
      var s0 = series[0], sN = series[series.length - 1], sP = series.length > 1 ? series[series.length - 2] : null;
      box.appendChild(el('div', { className: 'bigstats' },
        el('div', { className: 'bigstat' }, el('b', { text: fmtNum(series.length) }), el('span', { text: 'runs kept for ' + who + ', since ' + s0.at.slice(0, 10) })),
        el('div', { className: 'bigstat' }, el('b', { text: fmtNum(sN.v) }), el('span', { text: label + ' at the last run (' + sN.at.slice(0, 10) + ')' })),
        el('div', { className: 'bigstat' }, el('b', { text: sP ? signed(sN.v - sP.v) : '—' }), el('span', { text: sP ? 'since the run before (' + sP.at.slice(0, 10) + ')' : 'no run before it yet' })),
        el('div', { className: 'bigstat' }, el('b', { text: sP ? signed(sN.v - s0.v) : '—' }), el('span', { text: 'since ' + s0.at.slice(0, 10) }))));
    }
    if (series.length >= 2) {
      var W = 640, H = 150, lo = Math.min.apply(null, series.map(function (x) { return x.v; })), hi = Math.max.apply(null, series.map(function (x) { return x.v; })), span = hi - lo || 1;
      var t0 = Date.parse(series[0].at), t1 = Date.parse(series[series.length - 1].at), tspan = t1 - t0 || 1;
      var xy = series.map(function (x) { return [(24 + (Date.parse(x.at) - t0) / tspan * (W - 48)).toFixed(1), (hi === lo ? H / 2 : H - 22 - (x.v - lo) / span * (H - 44)).toFixed(1)]; });
      var ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H); svg.setAttribute('class', 'trendline'); svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', who + ', ' + label + ': ' + series.map(function (x) { return x.at.slice(0, 10) + ' ' + x.v; }).join(', '));
      var mk = function (tag, attrs, text) { var e = document.createElementNS(ns, tag); Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); }); if (text !== undefined) e.textContent = text; svg.appendChild(e); return e; };
      mk('polyline', { fill: 'none', stroke: 'currentColor', 'stroke-width': 2.5, points: xy.map(function (p) { return p.join(','); }).join(' ') });
      xy.forEach(function (p, i) { var c = mk('circle', { cx: p[0], cy: p[1], r: 3.5, fill: 'currentColor' }); var tt = document.createElementNS(ns, 'title'); tt.textContent = series[i].at.slice(0, 10) + ': ' + fmtNum(series[i].v); c.appendChild(tt); });
      mk('text', { x: 24, y: H - 4, 'font-size': 11 }, series[0].at.slice(0, 10) + ': ' + fmtNum(series[0].v));
      mk('text', { x: W - 24, y: H - 4, 'font-size': 11, 'text-anchor': 'end' }, series[series.length - 1].at.slice(0, 10) + ': ' + fmtNum(series[series.length - 1].v));
      box.appendChild(svg);
    } else box.appendChild(el('p', { className: 'muted', text: T.source === ALL ? 'The total needs two runs of all sources; there ' + (full.length === 1 ? 'is one' : 'are none') + ' so far. Pick a source above to see its own runs.' : who + ' has this number in one run so far. Run the report for it again later and the line appears.' }));
    // The change per source, each against its own earlier runs.
    var rows = ids.map(function (id) {
      var se = seriesOf(id), now = se.length ? se[se.length - 1] : null, before = se.length > 1 ? se[se.length - 2] : null, start = se.length > 1 ? se[0] : null;
      var d1 = now && before ? now.v - before.v : null, d2 = now && start ? now.v - start.v : null;
      var grow = T.measure !== 'accounts' && d2 !== null && d2 > 0 && d2 >= Math.max(5, start.v * 0.1);
      var shrink = T.measure !== 'accounts' && d2 !== null && d2 < 0 && -d2 >= Math.max(5, start.v * 0.1);
      return { cells: [nameOf(id), se.length, now ? now.v : null, now ? now.at.slice(0, 10) : null, signed(d1), start ? start.at.slice(0, 10) : null, signed(d2), grow ? 'growing' : shrink ? 'shrinking' : ''], grow: grow, shrink: shrink };
    });
    var heads = ['Source', 'Runs', 'Last number', 'Last run', 'Since the run before', 'First run', 'Since the first run', ''];
    box.appendChild(el('div', { className: 'bar', style: 'justify-content:flex-end;margin:10px 0 6px' }, tableExport('Accounts per source over time, ' + label, heads.slice(0, 7).concat(['Trend']), function () { return rows.map(function (r) { return r.cells; }); })));
    box.appendChild(simpleTable(heads, rows.map(function (r) {
      return [el('b', { text: r.cells[0] }), r.cells[1], r.cells[2] === null ? null : fmtNum(r.cells[2]), r.cells[3], r.cells[4], r.cells[5], r.cells[6], r.grow ? el('span', { className: 'chg lose', text: 'growing' }) : r.shrink ? el('span', { className: 'chg gain', text: 'shrinking' }) : ''];
    }), 'Change per source'));
    box.appendChild(el('p', { className: 'muted small', text: 'Each source is compared with its own earlier runs, whether the report ran for all sources or for chosen ones. "Growing" and "shrinking" mark a change of 10% or more (and at least 5 accounts) over the period. Runs are kept for 400 days, per tenant, in the program’s own folder.' }));
    return box;
  }
