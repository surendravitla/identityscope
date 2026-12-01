  // ---------- library ----------
  function loadLibrary(selectId) {
    return Promise.all([api('/api/reports'), state.catalog ? Promise.resolve(state.catalog) : api('/api/catalog')]).then(function (r) {
      state.reports = r[0];
      state.catalog = r[1];
      var pick = selectId && state.reports.filter(function (x) { return x.definition.id === selectId; })[0];
      if (pick) select(pick);
      else { renderLibrary(); if (!state.current) renderHome(); if (state.page === 'home') renderHomePage(); }
    }).catch(function (e) { $('main').textContent = ''; $('main').appendChild(el('div', { className: 'wrap' }, el('div', { className: 'error', text: errorText(e) }))); });
  }
  function matches(r, q) {
    var d = r.definition;
    return !q || (d.name + ' ' + (d.description || '') + ' ' + d.id + ' ' + (d.tags || []).join(' ') + ' ' + (d.category || '')).toLowerCase().indexOf(q) >= 0;
  }
  function grouped(q) {
    var groups = {};
    state.reports.forEach(function (r) {
      if (!matches(r, q)) return;
      var g = catOf(r);
      (groups[g] = groups[g] || []).push(r);
    });
    var order = Object.keys(groups).sort(function (a, b) {
      var ia = CAT_ORDER.indexOf(a), ib = CAT_ORDER.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
    });
    return { groups: groups, order: order };
  }
  function renderLibrary() {
    var q = $('search').value.trim().toLowerCase();
    var g = grouped(q);
    var box = $('library');
    box.textContent = '';
    box.appendChild(el('button', { className: 'entry' + (!state.current ? ' active' : ''), onclick: goHome }, icon('grid'), ' All reports'));
    g.order.forEach(function (name) {
      box.appendChild(el('div', { className: 'group' },
        el('div', { className: 'group-h' }, el('span', { text: name }), el('span', { className: 'count', text: String(g.groups[name].length) })),
        g.groups[name].map(function (r) {
          var active = state.current && state.current.source === r;
          return el('button', { className: 'entry' + (active ? ' active' : ''), title: r.definition.description || '', text: r.definition.name, onclick: function () { select(r); } });
        })));
    });
    if (!g.order.length) box.appendChild(el('div', { className: 'muted small', style: 'padding:10px', text: 'No report matches.' }));
  }
  $('search').addEventListener('input', function () { renderLibrary(); if (!state.current) renderHome(); });
  function goHome() { state.current = null; renderLibrary(); renderHome(); }

  function reportCard(r) {
    var d = r.definition;
    var params = Object.keys(d.params || {});
    return el('button', { className: 'rcard', onclick: function () { select(r); } },
      el('div', { className: 'top' }, catIcon(catOf(r)), el('h3', { text: d.name })),
      el('p', { text: d.description || '' }),
      el('div', { className: 'foot' }, el('span', { text: catOf(r) }), params.length ? el('span', { text: '· ' + params.length + (params.length === 1 ? ' option' : ' options') }) : null));
  }
  function renderHome() {
    var m = $('main');
    m.textContent = '';
    var w = el('div', { className: 'wrap' });
    m.appendChild(w);
    var q = $('search').value.trim().toLowerCase();
    var big = el('input', { className: 'input', placeholder: 'Search reports: orphan accounts, leavers, roles, passwords...', value: $('search').value });
    big.addEventListener('input', function () { $('search').value = big.value; renderLibrary(); drawCards(); });
    var builtins = state.reports.filter(function (r) { return !r.custom; }).length;
    var mine = state.reports.length - builtins;
    w.appendChild(el('div', { className: 'hero' },
      el('h2', { text: 'What do you want to know about your tenant?' }),
      el('p', { text: 'Pick a ready-made report, or build your own with point-and-click filters. Everything is read-only.' }),
      el('div', { className: 'searchbox' }, icon('search'), big),
      el('div', { className: 'hero-stats' },
        el('div', {}, el('b', { text: String(builtins) }), 'ready-made reports'),
        el('div', {}, el('b', { text: String(mine) }), 'my reports'),
        el('div', {}, el('b', { text: String((state.catalog.datasets || []).length) }), 'kinds of data'),
        el('button', { className: 'btn sm', style: 'align-self:center;margin-left:auto', onclick: sharePanel }, icon('copy'), 'Share reports: import / export'))));
    var chips = el('div', { className: 'chips' });
    var cards = el('div');
    var glanceBox = el('div');
    w.appendChild(glanceBox);
    glance(glanceBox);
    w.appendChild(el('div', { className: 'cards', style: 'margin-bottom:18px' },
      el('button', { className: 'rcard', style: 'min-height:0', onclick: function () { showPage('checks'); } },
        el('div', { className: 'top' }, catIcon('Operations'), el('h3', { text: 'Instant check' })), el('p', { text: 'Provisioning errors, failed aggregations, sources, leavers and more: every daily check in one click.' })),
      el('button', { className: 'rcard', style: 'min-height:0', onclick: function () { state.lk.tab = 'person'; showPage('lookup'); } },
        el('div', { className: 'top' }, catIcon('Identities'), el('h3', { text: 'Look up an identity or source' })), el('p', { text: 'Accounts, access, recent failures and hints on one page: "why can\u2019t this identity log in?"' })),
      el('button', { className: 'rcard', style: 'min-height:0', onclick: function () { state.roleTab = 'compare'; showPage('roles'); } },
        el('div', { className: 'top' }, catIcon('Access model'), el('h3', { text: 'Compare roles' })), el('p', { text: 'Side by side: shared and different access, overlap of members, how similar they are.' })),
      el('button', { className: 'rcard', style: 'min-height:0', onclick: function () { state.roleTab = 'impact'; showPage('roles'); } },
        el('div', { className: 'top' }, catIcon('Lifecycle'), el('h3', { text: 'Preview a role change' })), el('p', { text: 'Change membership criteria and see who would gain or lose the role, before you save it in ISC.' }))));
    w.appendChild(chips);
    w.appendChild(cards);
    function drawCards() {
      var qq = $('search').value.trim().toLowerCase();
      var g = grouped(qq);
      chips.textContent = '';
      chips.appendChild(el('button', { className: 'chip' + (!state.homeCat ? ' active' : ''), text: 'All', onclick: function () { state.homeCat = ''; drawCards(); } }));
      g.order.forEach(function (c) {
        chips.appendChild(el('button', { className: 'chip' + (state.homeCat === c ? ' active' : ''), onclick: function () { state.homeCat = c; drawCards(); } }, c, el('span', { className: 'muted', text: String(g.groups[c].length) })));
      });
      cards.textContent = '';
      if (!qq && !state.homeCat) {
        var pop = POPULAR.map(function (id) { return state.reports.filter(function (r) { return r.definition.id === id; })[0]; }).filter(Boolean);
        if (pop.length) {
          cards.appendChild(el('div', { className: 'sec-h' }, el('h3', { text: 'Most used' }), el('span', { className: 'muted small', text: 'what IAM teams ask for most' })));
          cards.appendChild(el('div', { className: 'cards' }, pop.map(reportCard)));
        }
      }
      g.order.filter(function (c) { return !state.homeCat || c === state.homeCat; }).forEach(function (c) {
        cards.appendChild(el('div', { className: 'sec-h' }, el('h3', { text: c }), el('span', { className: 'muted small', text: g.groups[c].length + ' reports' })));
        cards.appendChild(el('div', { className: 'cards' }, g.groups[c].map(reportCard)));
      });
      if (!g.order.length) cards.appendChild(el('div', { className: 'empty' }, el('b', { text: 'No report matches "' + qq + '".' }), 'Try another word, or build it yourself with ', el('button', { className: 'btn link', text: 'New report', onclick: function () { $('btn-new').click(); } }), '.'));
    }
    drawCards();
    if (q) big.focus();
  }

  function select(r) {
    state.current = { source: r, def: clone(r.definition), custom: r.custom, yaml: r.yaml };
    state.result = null;
    state.job = null;
    state.dirty = false;
    state.tab = 'run';
    state.groupBy = '';
    state.runError = null;
    state.running = false;
    state.paramValues = {};
    var p = r.definition.params || {};
    Object.keys(p).forEach(function (k) {
      var d = p[k].default;
      state.paramValues[k] = d === undefined ? (p[k].type === 'list' ? [] : '') : d;
    });
    renderLibrary();
    renderMain();
    $('main').scrollTop = 0;
  }

