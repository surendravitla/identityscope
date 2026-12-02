  // ---------- Six sections in a sidebar, each with a short row of pages ----------
  // Every page lives in exactly one section. An entry is [page, label, marked new].
  var SECTIONS = [
    ['health', 'Health', 'Is everything working today?', [['checks', 'Instant check'], ['warnings', 'Warnings'], ['changed', 'What changed', 1], ['logs', 'Logs']]],
    ['investigate', 'Investigate', 'Everything about one identity, source, role or request.', [['lookup', 'Identity or source'], ['rolelook', 'Role or access', 1], ['request', 'Request', 1]]],
    ['reports', 'Reports', 'Lists across the whole tenant, to export or send.', [['reports', 'Library'], ['schedules', 'Schedules'], ['monthly', 'Insights'], ['statements', 'Owner statements', 1]]],
    ['audit', 'Audit', 'What can I hand to an auditor?', [['sample', 'Sample workbench', 1], ['certs', 'Reviews and evidence'], ['campaign', 'Campaign preview', 1]]],
    ['changes', 'Changes', 'What would happen before I change something?', [['roles', 'Roles'], ['build', 'Transforms and workflows'], ['signoff', 'Compare and sign off', 1], ['golive', 'Go-live checklist', 1], ['apis', 'Deprecated APIs', 1]]],
    ['tenant', 'Tenant', 'How this tenant is set up.', [['tenant', 'Overview'], ['docs', 'Architecture document', 1], ['nerm', 'Non-employees']]]
  ];
  // Pages drawn into the shared #xpage box: name -> function (wrap).
  var XPAGES = {};
  function sectionOf(page) {
    for (var i = 0; i < SECTIONS.length; i++) for (var j = 0; j < SECTIONS[i][3].length; j++) if (SECTIONS[i][3][j][0] === page) return SECTIONS[i];
    return null;
  }
  function markSection(id) {
    ['home'].concat(SECTIONS.map(function (s) { return s[0]; })).forEach(function (s) { $('side-' + s).classList.toggle('active', s === id); });
  }
  function fitSectionBar() {
    var bar = $('secbar');
    document.body.style.setProperty('--sec', ((bar.classList.contains('hidden') ? 0 : bar.offsetHeight) + $('demo-bar').offsetHeight) + 'px');
  }
  function drawSectionBar(page) {
    var bar = $('secbar'), sec = sectionOf(page);
    markSection(page === 'home' ? 'home' : sec ? sec[0] : null);
    bar.textContent = '';
    bar.classList.toggle('hidden', !sec);
    if (sec) {
      bar.appendChild(el('h2', { text: sec[1] }));
      sec[3].forEach(function (p) {
        bar.appendChild(el('button', { className: 'secpill' + (p[0] === page ? ' on' : ''), 'aria-pressed': String(p[0] === page), onclick: function () { if (p[0] === 'schedules') state.editing = null; showPage(p[0]); } }, p[1]));
      });
    }
    fitSectionBar();
  }
  window.addEventListener('resize', fitSectionBar);
  function onXPage() { return !!XPAGES[state.page] && !$('xpage').classList.contains('hidden'); }
  function renderXPage() {
    var outer = $('xpage');
    outer.textContent = '';
    var w = el('div', { className: 'wrap', style: 'max-width:1240px' });
    outer.appendChild(w);
    XPAGES[state.page](w);
  }
  $('side-home').addEventListener('click', function () { showPage('home'); });
  SECTIONS.forEach(function (s) {
    // A section opens on the page last used in it, or on its first page.
    $('side-' + s[0]).addEventListener('click', function () {
      var memo = state.secMemo || (state.secMemo = {});
      showPage(memo[s[0]] || s[3][0][0]);
    });
  });
  function rememberSectionPage(page) {
    var sec = sectionOf(page);
    if (sec) (state.secMemo || (state.secMemo = {}))[sec[0]] = page;
  }

  // ---------- Health score: one number from the last instant check ----------
  // Every check counts the same. A check in trouble costs its full share, one to look at costs half.
  function healthScore(meta) {
    var n = 0, lost = 0, last = null, why = [];
    var labels = {};
    (meta.checks || []).forEach(function (c) { labels[c.id] = c.label; });
    Object.keys(meta.trends || {}).forEach(function (k) {
      var tr = meta.trends[k], p = tr.points && tr.points[tr.points.length - 1];
      if (!p || !labels[k]) return;
      n++;
      if (!last || p.at > last) last = p.at;
      var cost = tr.status === 'bad' ? 1 : tr.status === 'warn' ? 0.5 : 0;
      if (cost) { lost += cost; why.push({ id: k, label: labels[k], status: tr.status, cost: cost, value: p.value }); }
    });
    if (!n) return null;
    why.sort(function (a, b) { return b.cost - a.cost; });
    why.forEach(function (x) { x.points = Math.round(x.cost * 100 / n); });
    return { score: Math.round(100 - lost * 100 / n), checks: n, last: last, why: why };
  }
  function scoreRing(score) {
    var r = 52, c = 2 * Math.PI * r, color = score >= 80 ? '#12a3ae' : score >= 60 ? '#d97706' : '#b42318';
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 124 124'); svg.setAttribute('width', '124'); svg.setAttribute('height', '124');
    svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'Health score ' + score + ' out of 100');
    var mk = function (tag, a) { var e = document.createElementNS(ns, tag); Object.keys(a).forEach(function (k) { e.setAttribute(k, a[k]); }); svg.appendChild(e); return e; };
    mk('circle', { cx: 62, cy: 62, r: r, fill: 'none', stroke: '#e6ebf2', 'stroke-width': 12 });
    mk('circle', { cx: 62, cy: 62, r: r, fill: 'none', stroke: color, 'stroke-width': 12, 'stroke-linecap': 'round', 'stroke-dasharray': (c * score / 100).toFixed(1) + ' ' + c.toFixed(1), transform: 'rotate(-90 62 62)' });
    mk('text', { x: 62, y: 73, 'text-anchor': 'middle', 'font-size': 34, 'font-weight': 700, fill: '#0f172a' }).textContent = String(score);
    return svg;
  }
  function scoreWord(s) { return s >= 90 ? 'Very good' : s >= 80 ? 'Good' : s >= 60 ? 'Needs attention' : 'In trouble'; }
  function scoreCard(h, withWhy) {
    var left = el('div', { className: 'scorecard' }, scoreRing(h.score),
      el('div', {}, el('div', { className: 'lab', text: 'Tenant health' }), el('div', { className: 'scoreword', text: scoreWord(h.score) }),
        el('div', { className: 'muted small', text: 'From the last instant check, ' + ago(h.last) + '. ' + h.checks + ' checks, each counts the same.' }),
        el('div', { className: 'muted small', text: 'This score is calculated by IdentityScope; it is not a SailPoint figure.' })));
    if (!withWhy) return left;
    var right = el('div', { className: 'card', style: 'flex:2 1 380px;margin:0' }, el('div', { className: 'lab', text: h.why.length ? 'What lowers the score' : 'Nothing lowers the score' }));
    h.why.slice(0, 6).forEach(function (x) {
      right.appendChild(el('div', { className: 'lrow' }, el('span', { text: x.label }), el('b', { className: x.status === 'bad' ? 'neg' : 'warnc', text: '−' + x.points })));
    });
    if (!h.why.length) right.appendChild(el('p', { className: 'muted', style: 'margin:6px 0 0', text: 'Every check is within its limits.' }));
    return el('div', { style: 'display:flex;flex-wrap:wrap;gap:16px;margin-bottom:16px' }, left, right);
  }

  // ---------- Home ----------
  function renderHomePage() {
    var w = $('home');
    w.textContent = '';
    var wrap = el('div', { className: 'wrap' });
    w.appendChild(wrap);
    var builtins = (state.reports || []).filter(function (r) { return !r.custom; }).length;
    wrap.appendChild(el('div', { className: 'hero' },
      el('h2', { text: 'Welcome to IdentityScope' }),
      el('p', { text: 'One-click answers about your SailPoint Identity Security Cloud tenant' + (state.demo ? ' (this is the demo tenant: all data is made up).' : '.') }),
      el('div', { className: 'hero-stats' },
        el('div', {}, el('b', { text: String(builtins || 48) }), 'ready-made reports'),
        el('div', {}, el('b', { text: 'Read-only' }), 'nothing changes in ISC'),
        el('span', { style: 'flex:1' }),
        el('button', { className: 'btn', style: 'align-self:center', onclick: function () { showPage('checks'); } }, icon('pulse'), 'Run the instant check'),
        el('button', { className: 'btn', style: 'align-self:center', onclick: function () { openFinder(); } }, icon('search'), 'Search'))));
    var top = el('div');
    wrap.appendChild(top);
    api('/api/checks').then(function (m) {
      var h = healthScore(m);
      if (!h) {
        top.appendChild(el('div', { className: 'banner idle', style: 'margin-bottom:18px' }, el('b', { text: 'Start with the instant check' }), el('span', { text: 'It gives this tenant a health score and shows what needs attention today.' }), el('span', { style: 'flex:1' }),
          el('button', { className: 'btn sm primary', onclick: function () { showPage('checks'); } }, icon('pulse'), 'Run it now')));
        return;
      }
      var att = el('div', { className: 'card', style: 'flex:2 1 380px;margin:0' }, el('div', { className: 'lab', text: h.why.length ? 'Needs attention today' : 'Nothing needs attention' }));
      h.why.slice(0, 4).forEach(function (x) {
        att.appendChild(el('button', { className: 'lrow linkrow', onclick: function () { state.chk.selected = x.id; showPage('checks'); } },
          el('span', {}, el('b', { className: x.status === 'bad' ? 'neg' : 'warnc', text: x.value === null || x.value === undefined ? '' : fmtNum(x.value) + ' ' }), x.label), el('span', { className: 'go', text: 'Open' })));
      });
      if (!h.why.length) att.appendChild(el('p', { className: 'muted', style: 'margin:6px 0 0', text: 'Every check from the last run is within its limits.' }));
      top.appendChild(el('div', { style: 'display:flex;flex-wrap:wrap;gap:16px;margin-bottom:20px' }, scoreCard(h, false), att));
    }).catch(function () {});
    wrap.appendChild(el('h3', { className: 'h-sec', text: 'Where do you want to go?' }));
    var grid = el('div', { className: 'secgrid' });
    SECTIONS.forEach(function (s) {
      grid.appendChild(el('div', { className: 'seccard' },
        el('button', { className: 'sechead', onclick: function () { showPage(s[3][0][0]); } }, el('h3', { text: s[1] }), el('p', { text: s[2] })),
        el('div', { className: 'chips' }, s[3].map(function (p) {
          return el('button', { className: 'chipbtn' + (p[2] ? ' new' : ''), onclick: function () { showPage(p[0]); } }, p[1]);
        }))));
    });
    wrap.appendChild(grid);
    wrap.appendChild(el('p', { className: 'muted small', style: 'margin-top:14px', text: 'Several tenants? "All tenants" at the top right shows the daily checks of each one side by side.' }));
  }

  // Lets a test or a bookmark open a page by name.
  window.__go = function (p) { showPage(p); };
