  // ---------- monthly report ----------
  state.mr = { month: '' };
  function renderMonthly() { renderInsights(); }
  function monthlyTab(w) {
    var M = state.mr;
    if (!M.data) {
      w.appendChild(el('div', { className: 'progress' }, el('span', { className: 'spinner' }), 'Building the report...'));
      api('/api/monthly' + (M.month ? '?month=' + M.month : '')).then(function (d) { M.data = d; M.month = d.month; renderMonthly(); }).catch(function (e) { w.appendChild(el('div', { className: 'error', text: errorText(e) })); });
      return;
    }
    var d = M.data;
    var sel = el('select', { className: 'input', style: 'width:auto', 'aria-label': 'Month' }, (d.months.length ? d.months : [d.month]).map(function (m) { return el('option', { value: m, text: m }); }));
    sel.value = d.month;
    sel.addEventListener('change', function () { M.month = sel.value; M.data = null; renderMonthly(); });
    w.appendChild(el('div', { className: 'bar', style: 'margin-bottom:14px' }, el('span', { style: 'flex:1' }, el('b', { text: 'Monthly report: ' + d.monthLabel }), el('span', { className: 'muted', text: ' — from the instant checks recorded on this computer. Lower is better for every check.' })), sel, el('a', { className: 'btn primary', href: '/api/monthly/download?month=' + d.month + '&k=' + encodeURIComponent(KEY), download: '' }, icon('download'), 'Download (open and print to PDF)')));
    w.appendChild(section('Highlights', null, el('ul', { style: 'margin:0;padding-left:20px' }, d.highlights.map(function (h) { return el('li', { style: 'margin:4px 0', text: h }); }))));
    w.appendChild(section('Daily checks during the month', null, simpleTable(['Check', 'First day', 'Last day', 'Change', 'Days checked', 'Days red / amber', 'Trend'], d.checks.map(function (c) {
      var ch = c.change === null ? null : el('span', { style: 'font-weight:600;color:' + (c.change < 0 ? 'var(--ok)' : c.change > 0 ? 'var(--danger)' : 'var(--text2)'), text: c.change === 0 ? 'no change' : (c.change > 0 ? '+' : '−') + fmtNum(Math.abs(c.change)) + (c.changePercent !== null ? ' (' + (c.changePercent > 0 ? '+' : '') + c.changePercent + '%)' : '') });
      var sp = el('span', { style: 'color:var(--accent)' }, sparkline(c.days.map(function (x) { return { value: x.value }; }), 140, 30));
      return [c.label, c.start === null ? null : fmtNum(c.start), c.end === null ? null : fmtNum(c.end), ch, c.daysChecked, c.daysRed + ' / ' + c.daysAmber, sp];
    }))));
    if (d.snapshot) w.appendChild(section('The tenant today', null, el('div', { className: 'bigstats', style: 'margin:0' }, d.snapshot.map(function (s) { return el('div', { className: 'bigstat' }, el('b', { text: s.count === null ? '—' : fmtNum(s.count) }), el('span', { text: s.label })); }))));
  }

