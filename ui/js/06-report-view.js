  // ---------- report view ----------
  function renderMain() {
    var m = $('main');
    var keep = m.scrollTop;
    m.textContent = '';
    var c = state.current;
    if (!c) { renderHome(); return; }
    var d = c.def;
    var w = el('div', { className: 'wrap' });
    m.appendChild(w);
    var cat = c.custom ? 'My reports' : (d.category || 'Other');
    w.appendChild(el('div', { className: 'crumbs' }, el('button', { text: 'All reports', onclick: goHome }), '/', el('span', { text: cat })));
    w.appendChild(el('div', { className: 'rhead' }, catIcon(cat), el('div', { style: 'flex:1' },
      el('h2', { text: d.name || 'New report' }),
      d.description ? el('p', { className: 'desc', text: d.description }) : null,
      (d.tags && d.tags.length) ? el('div', { style: 'margin-top:8px' }, d.tags.map(function (t) { return el('span', { className: 'tag', text: t }); })) : null)));
    var tabs = el('div', { className: 'tabs' });
    [['run', 'Run', 'play'], ['design', c.custom ? 'Design' : 'Customize', 'sliders'], ['yaml', 'YAML', 'code']].forEach(function (t) {
      tabs.appendChild(el('button', { className: 'tab' + (state.tab === t[0] ? ' active' : ''), onclick: function () { state.tab = t[0]; renderMain(); } }, icon(t[2]), t[1]));
    });
    w.appendChild(tabs);
    if (state.tab === 'run') renderRun(w);
    else if (state.tab === 'design') renderDesign(w);
    else renderYaml(w);
    m.scrollTop = keep;
  }

  function renderRun(w) {
    var c = state.current, d = c.def;
    var card = el('section', { className: 'card' });
    var grid = paramsGrid(d.params, state.paramValues, null, d);
    if (grid) card.appendChild(el('div', { className: 'card-h' }, el('h3', {}, icon('sliders'), 'Options')));
    if (grid) card.appendChild(grid);
    var groupSel = el('select', { className: 'input' }, el('option', { value: '', text: 'Every row' }), fieldChoices(d, true).map(function (g) {
      return el('optgroup', { label: g.label }, g.fields.map(function (o) { return el('option', { value: o.value, text: 'Count by ' + o.label }); }));
    }));
    groupSel.value = state.groupBy || '';
    groupSel.addEventListener('change', function () { state.groupBy = groupSel.value; });
    card.appendChild(el('div', { className: 'runbar', style: grid ? '' : 'margin-top:0;padding-top:0;border-top:none' },
      el('label', { className: 'field' }, el('span', { className: 'lbl', text: 'Show' }), groupSel),
      el('button', { className: 'btn', title: 'Reads only the first 500 records, to check the report quickly', onclick: function () { run(500); } }, icon('eye'), 'Preview'),
      el('button', { className: 'btn primary', onclick: function () { run(); } }, icon('play'), 'Run report'),
      el('span', { className: 'spacer' }),
      c.isNew ? null : el('button', { className: 'btn ghost', title: 'Send it by email or Teams on a schedule', onclick: function () {
        state.editing = { isNew: true, report: d.id, params: clone(state.paramValues || {}) };
        showPage('schedules');
      } }, icon('clock'), 'Schedule this report')));
    w.appendChild(card);
    var out = el('div', { id: 'run-out' });
    w.appendChild(out);
    renderResult();
  }

  function paramsForRun() {
    var out = {};
    Object.keys(state.paramValues || {}).forEach(function (k) {
      var v = state.paramValues[k];
      if (v === '' || v === null || v === undefined || (Array.isArray(v) && !v.length)) return;
      out[k] = v;
    });
    return out;
  }
  function run(preview) {
    var c = state.current;
    var params = paramsForRun();
    Object.keys(params).forEach(function (k) { if (!c.def.params || !c.def.params[k]) delete params[k]; });
    var body = { definition: c.def, params: params, preview: preview, groupBy: state.groupBy && state.tab === 'run' ? [state.groupBy] : [] };
    state.result = null;
    state.runError = null;
    state.progress = 'Starting...';
    state.running = true;
    state.sortCol = null;
    state.quick = '';
    renderResult();
    api('/api/run', 'POST', body).then(function (r) {
      state.job = r.job;
      poll(r.job);
    }).catch(function (e) { state.running = false; state.runError = errorText(e); renderResult(); });
  }
  function poll(job) {
    state.activeJob = job;
    api('/api/jobs/' + job).then(function (s) {
      if (state.job !== job) return;
      if (s.state === 'running') {
        state.progress = s.progress + ' · ' + s.seconds + 's';
        renderResult();
        setTimeout(function () { poll(job); }, 700);
      } else {
        state.running = false;
        if (s.state === 'error') state.runError = s.error;
        else state.result = s.result;
        renderResult();
      }
    }).catch(function (e) { state.running = false; state.runError = errorText(e); renderResult(); });
  }
  function cellText(v) { return v === null || v === undefined ? '' : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : typeof v === 'number' ? fmtNum(v) : String(v); }
  function renderResult() {
    var out = $('run-out');
    if (!out) return;
    out.textContent = '';
    if (state.running) {
      out.appendChild(el('section', { className: 'card' }, el('div', { className: 'progress', style: 'margin:0' }, el('span', { className: 'spinner' }), el('span', { text: state.progress, style: 'flex:1' }), stopButton())));
      return;
    }
    if (state.runError) { out.appendChild(el('div', { className: 'error', text: state.runError })); return; }
    var r = state.result;
    if (!r) {
      out.appendChild(el('div', { className: 'empty' }, el('b', { text: 'Ready when you are' }), 'Press Preview for a quick look at the first 500 records, or Run report for the full result.'));
      return;
    }
    var dl = function (f, label, primary) {
      return el('a', { className: 'btn sm' + (primary ? ' primary' : ''), href: '/api/jobs/' + state.job + '/download?format=' + f + '&k=' + encodeURIComponent(KEY), download: '' }, icon('download'), label);
    };
    var quick = el('input', { className: 'input', placeholder: 'Filter these rows...', value: state.quick || '', style: 'width:230px;padding:6px 10px' });
    var card = el('section', { className: 'card', style: 'padding:16px' });
    card.appendChild(el('div', { className: 'stats' },
      el('div', { className: 'stat' }, el('b', { text: fmtNum(r.total) }), el('span', { text: r.total === 1 ? 'row' : 'rows' })),
      el('div', { className: 'stat' }, el('b', { text: (r.durationMs / 1000).toFixed(1) + 's' }), el('span', { text: 'to run' })),
      el('span', { className: 'spacer', style: 'flex:1' }),
      r.total ? quick : null,
      dl('xlsx', 'Excel', true), dl('csv', 'CSV'), dl('html', 'HTML')));
    r.warnings.forEach(function (x) { card.appendChild(el('div', { className: 'note', text: x })); });
    if (r.total > r.shown) card.appendChild(el('div', { className: 'note', text: 'Showing the first ' + fmtNum(r.shown) + ' rows here. Downloads contain all ' + fmtNum(r.total) + '.' }));
    out.appendChild(card);
    if (!r.total) { card.appendChild(el('div', { className: 'empty' }, el('b', { text: 'No rows' }), 'Nothing in the tenant matches this report. That can be good news.')); return; }
    var tableBox = el('div', { className: 'table-wrap' });
    card.appendChild(tableBox);
    function drawTable() {
      var q = (state.quick || '').toLowerCase();
      var rows = r.rows.filter(function (row) { return !q || row.some(function (v) { return cellText(v).toLowerCase().indexOf(q) >= 0; }); });
      if (state.sortCol !== null && state.sortCol !== undefined) {
        var i = state.sortCol, dir = state.sortDir;
        rows = rows.slice().sort(function (a, b) {
          var x = a[i], y = b[i];
          if (x === null || x === '') return 1; if (y === null || y === '') return -1;
          if (typeof x === 'number' && typeof y === 'number') return (x - y) * dir;
          return String(x).localeCompare(String(y), 'en', { numeric: true, sensitivity: 'base' }) * dir;
        });
      }
      tableBox.textContent = '';
      tableBox.appendChild(el('table', {},
        el('thead', {}, el('tr', {}, r.columns.map(function (col, i) {
          return el('th', { title: 'Sort', onclick: function () { state.sortDir = state.sortCol === i ? -state.sortDir : 1; state.sortCol = i; drawTable(); } },
            col.label, state.sortCol === i ? el('span', { className: 'arrow', text: state.sortDir > 0 ? '▲' : '▼' }) : null);
        }))),
        el('tbody', {}, rows.map(function (row) {
          return el('tr', {}, row.map(function (v) {
            if (typeof v === 'boolean') return el('td', {}, el('span', { className: v ? 'yes' : 'no', text: v ? 'Yes' : 'No' }));
            return el('td', { className: typeof v === 'number' ? 'num' : v === null || v === '' ? 'empty-cell' : '', text: v === null || v === '' ? '—' : cellText(v) });
          }));
        }))));
      if (!rows.length) tableBox.appendChild(el('div', { className: 'empty', text: 'No shown row contains "' + state.quick + '".' }));
    }
    quick.addEventListener('input', function () { state.quick = quick.value; drawTable(); });
    drawTable();
  }

