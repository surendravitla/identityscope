  // ---------- The accounts behind one number of the accounts-per-source report ----------
  state.x.acct = {};
  /** which: { uncorrelated: true|false|undefined, disabled: true|false|undefined } */
  function openAccounts(sourceId, sourceName, which, label) {
    var A = X.acct;
    leaving('Number of accounts per source');
    A.sourceName = sourceName; A.label = label; A.data = null; A.q = '';
    showPage('acctlist');
    xRun(A, '/api/x/accounts/run', { sourceId: sourceId, uncorrelated: which.uncorrelated, disabled: which.disabled });
  }
  XPAGES.acctlist = function (w) {
    var A = X.acct;
    xHead(w, 'people', A.sourceName ? A.sourceName + ': ' + A.label : 'Accounts of a source', 'The accounts behind a number in the report "Number of accounts per source". Read from ISC now, so it can differ slightly from a report that ran earlier.');
    if (!A.sourceName) { w.appendChild(el('div', { className: 'empty', text: 'Run the report "Number of accounts per source" and click a number in it.' })); return; }
    if (xWait(w, A)) return;
    var d = A.data;
    w.appendChild(xStats([[d.rows.length + (d.more || 0), d.what], [d.read, 'accounts read on the source']]));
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
    w.appendChild(el('section', { className: 'card' }, el('div', { className: 'bar', style: 'gap:10px' }, f, el('span', { style: 'flex:1' }), downloads(A.job))));
    w.appendChild(el('section', { className: 'card', style: 'padding:0;overflow:auto' }, box));
    draw();
    if (d.more) w.appendChild(note(fmtNum(d.more) + ' more are in the download only.'));
    xNotes(w, d);
  };

  // ---------- Accounts per source over time ----------
  /** Each full run of the report left one point. Draws the trend of one measure and the change per source. */
  function sourceTrend(holder, rerender) {
    var T = state.trend || (state.trend = { days: 60, measure: 'uncorrelatedActive', source: '' });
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
    var pts = T.points;
    if (pts.length < 2) {
      box.appendChild(el('div', { className: 'empty' }, el('b', { text: pts.length ? 'One run so far' : 'No runs kept yet' }), 'A point is saved each time this report runs in full, by hand or on a schedule. Run it again later, or schedule it daily, and the trend appears here. Only the numbers are kept, on this computer.'));
      return box;
    }
    var last = pts[pts.length - 1], first = pts[0], prev = pts[pts.length - 2];
    var val = function (p, id) { var s = p.sources[id]; return s && typeof s[T.measure] === 'number' ? s[T.measure] : null; };
    var ids = Object.keys(last.sources).sort(function (a, b) { return (val(last, b) || 0) - (val(last, a) || 0); });
    if (!T.source || !last.sources[T.source]) T.source = ids[0];
    var total = function (p) { return Object.keys(p.sources).reduce(function (n, id) { return n + (val(p, id) || 0); }, 0); };
    var signed = function (n) { return n === null ? '—' : (n > 0 ? '+' : '') + fmtNum(n); };
    var label = measures.filter(function (m) { return m[0] === T.measure; })[0][1].toLowerCase();
    box.appendChild(el('div', { className: 'bigstats' },
      el('div', { className: 'bigstat' }, el('b', { text: fmtNum(pts.length) }), el('span', { text: 'runs kept, since ' + first.at.slice(0, 10) })),
      el('div', { className: 'bigstat' }, el('b', { text: fmtNum(total(last)) }), el('span', { text: label + ' now, all sources' })),
      el('div', { className: 'bigstat' }, el('b', { text: signed(total(last) - total(prev)) }), el('span', { text: 'since the run before (' + prev.at.slice(0, 10) + ')' })),
      el('div', { className: 'bigstat' }, el('b', { text: signed(total(last) - total(first)) }), el('span', { text: 'since ' + first.at.slice(0, 10) }))));
    // The line of one source.
    var series = pts.map(function (p) { return { at: p.at, v: val(p, T.source) }; }).filter(function (x) { return x.v !== null; });
    var pick = el('select', { className: 'input', style: 'width:auto', 'aria-label': 'Source' }, ids.map(function (id) { return el('option', { value: id, text: last.sources[id].name, selected: id === T.source }); }));
    pick.addEventListener('change', function () { T.source = pick.value; rerender(); });
    box.appendChild(el('div', { className: 'bar', style: 'gap:10px;margin:6px 0' }, el('b', { text: 'One source: ' }), pick));
    if (series.length >= 2) {
      var W = 640, H = 150, lo = Math.min.apply(null, series.map(function (x) { return x.v; })), hi = Math.max.apply(null, series.map(function (x) { return x.v; })), span = hi - lo || 1;
      var t0 = Date.parse(series[0].at), t1 = Date.parse(series[series.length - 1].at), tspan = t1 - t0 || 1;
      var xy = series.map(function (x) { return [(24 + (Date.parse(x.at) - t0) / tspan * (W - 48)).toFixed(1), (hi === lo ? H / 2 : H - 22 - (x.v - lo) / span * (H - 44)).toFixed(1)]; });
      var ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H); svg.setAttribute('class', 'trendline'); svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', last.sources[T.source].name + ', ' + label + ': ' + series.map(function (x) { return x.at.slice(0, 10) + ' ' + x.v; }).join(', '));
      var mk = function (tag, attrs, text) { var e = document.createElementNS(ns, tag); Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); }); if (text !== undefined) e.textContent = text; svg.appendChild(e); return e; };
      mk('polyline', { fill: 'none', stroke: 'currentColor', 'stroke-width': 2.5, points: xy.map(function (p) { return p.join(','); }).join(' ') });
      xy.forEach(function (p, i) { var c = mk('circle', { cx: p[0], cy: p[1], r: 3.5, fill: 'currentColor' }); var tt = document.createElementNS(ns, 'title'); tt.textContent = series[i].at.slice(0, 10) + ': ' + fmtNum(series[i].v); c.appendChild(tt); });
      mk('text', { x: 24, y: H - 4, 'font-size': 11 }, series[0].at.slice(0, 10) + ': ' + fmtNum(series[0].v));
      mk('text', { x: W - 24, y: H - 4, 'font-size': 11, 'text-anchor': 'end' }, series[series.length - 1].at.slice(0, 10) + ': ' + fmtNum(series[series.length - 1].v));
      box.appendChild(svg);
    } else box.appendChild(el('p', { className: 'muted small', text: 'This source has this number in fewer than two runs.' }));
    // The change per source.
    var rows = ids.map(function (id) {
      var now = val(last, id), before = val(prev, id), start = val(first, id);
      var d1 = now !== null && before !== null ? now - before : null, d2 = now !== null && start !== null ? now - start : null;
      var grow = T.measure !== 'accounts' && d2 !== null && start !== null && d2 > 0 && d2 >= Math.max(5, start * 0.1);
      var shrink = T.measure !== 'accounts' && d2 !== null && start !== null && d2 < 0 && -d2 >= Math.max(5, start * 0.1);
      return { cells: [last.sources[id].name, now, signed(d1), start, signed(d2), grow ? 'growing' : shrink ? 'shrinking' : ''], grow: grow, shrink: shrink };
    });
    var heads = ['Source', 'Now', 'Since the run before', 'On ' + first.at.slice(0, 10), 'Since then', ''];
    box.appendChild(el('div', { className: 'bar', style: 'justify-content:flex-end;margin:10px 0 6px' }, tableExport('Accounts per source over time, ' + label, heads.slice(0, 5).concat(['Trend']), function () { return rows.map(function (r) { return r.cells; }); })));
    box.appendChild(simpleTable(heads, rows.map(function (r) {
      return [el('b', { text: r.cells[0] }), r.cells[1] === null ? null : fmtNum(r.cells[1]), r.cells[2], r.cells[3] === null ? null : fmtNum(r.cells[3]), r.cells[4], r.grow ? el('span', { className: 'chg lose', text: 'growing' }) : r.shrink ? el('span', { className: 'chg gain', text: 'shrinking' }) : ''];
    }), 'Change per source'));
    box.appendChild(el('p', { className: 'muted small', text: '"Growing" and "shrinking" mark a change of 10% or more (and at least 5 accounts) over the period. Runs are kept for 400 days, per tenant, in the program’s own folder.' }));
    return box;
  }
