  // ---------- Six sections in a sidebar, each with a short row of pages ----------
  // Every page lives in exactly one section. An entry is [page, label, marked new].
  var SECTIONS = [
    ['health', 'Health', 'Is everything working today?', [['checks', 'Instant check'], ['warnings', 'Warnings'], ['changed', 'What changed', 1], ['logs', 'Logs']]],
    ['investigate', 'Investigate', 'Everything about one identity, source or request, and what each can reach.', [['lookup', 'Identity or source'], ['request', 'Request', 1], ['amap', 'Access map', 1], ['nonhuman', 'Non-human identities', 1]]],
    ['reports', 'Reports', 'Lists across the whole tenant, to export or send.', [['reports', 'Report library'], ['schedules', 'Schedules'], ['monthly', 'Monthly insights'], ['statements', 'Owner statements', 1]]],
    ['audit', 'Audit', 'What can I hand to an auditor?', [['certs', 'Certifications'], ['auwho', 'Who has what'], ['auspeed', 'Speed and history'], ['auevid', 'Evidence pack'], ['sample', 'Sample workbench', 1]]],
    ['model', 'Access Model', 'Roles and access: what is in them, who has them and why.', [['roles', 'Compare roles'], ['rolelook', 'Role or access lookup', 1], ['rmcomp', 'What is in every role'], ['rmout', 'Access outside roles'], ['rolechg', 'Role change preview'], ['rolemine', 'Role mining']]],
    ['ready', 'Go-Live Readiness', 'Is this tenant ready to go live?', [['golive', 'Go-live checklist', 1], ['signoff', 'Compare and sign off', 1], ['campaign', 'Campaign preview', 1], ['apis', 'Deprecated APIs', 1]]],
    ['developer', 'Developer', 'Build and test connectors, transforms, workflows and rules.', [['build', 'Test lab'], ['devmake', 'Builders', 1], ['devws', 'Web Services helper', 1], ['devsource', 'Connector review', 1], ['devexplain', 'Explain this', 1], ['devtry', 'Testers', 1]]],
    ['tenant', 'Tenant', 'How this tenant is set up.', [['tenant', 'Overview'], ['docs', 'Architecture document', 1], ['nerm', 'Non-employees']]]
  ];
  // Some pages share one drawing area: the four Audit pages and two Access Model pages are drawn by the
  // audit renderer, the three role tools by the roles renderer. name -> [area, tabs or role tab, title, description].
  var AU_PAGE = {
    certs: ['Certifications', 'Certification campaigns, what was never reviewed, reassigned reviews, exceptions and separation of duties. Read-only.', ['certs', 'coverage', 'reassigned', 'exceptions', 'sod']],
    auwho: ['Who has what', 'Unusual access compared with peers, admin accounts and who owns each entitlement. Read-only.', ['outliers', 'adminaccts', 'owners']],
    auspeed: ['Speed and history', 'How fast access is given and removed, and how identity attributes changed. Read-only.', ['speed', 'leavertimes', 'attrhist']],
    auevid: ['Evidence pack', 'One download for the auditor, built from the tenant as it is now. Read-only.', ['evidence']],
    rmcomp: ['What is in every role', 'Every role and access profile with what it contains, and who has an entitlement through which role. Read-only.', ['composition', 'apcontents', 'entreach']],
    rmout: ['Access outside roles', 'Entitlements people hold on their own, not through any role or access profile. Read-only.', ['outmodel']]
  };
  var ROLE_PAGE = { roles: ['compare', 'Compare roles'], rolechg: ['impact', 'Role change preview'], rolemine: ['mining', 'Role mining'] };
  function areaOf(page) { return AU_PAGE[page] ? 'certs' : ROLE_PAGE[page] ? 'roles' : page; }
  // A link that only knows the tab it wants (from older code) lands on the page that holds that tab.
  function pageForTab(page) {
    var k;
    if (page === 'certs') { for (k in AU_PAGE) if (AU_PAGE[k][2].indexOf(state.au.tab) >= 0) return k; }
    if (page === 'roles') { for (k in ROLE_PAGE) if (ROLE_PAGE[k][0] === state.roleTab) return k; }
    return page;
  }
  // Pages drawn into the shared #xpage box: name -> function (wrap).
  var SEC_ICON = { health: 'pulse', investigate: 'search', reports: 'file', audit: 'cert', model: 'layers', ready: 'tick', developer: 'code', tenant: 'db' };
  var XPAGES = {};
  // Pages reached from a link, not listed in the panel on the left: page -> the section they belong to.
  var UNLISTED = { acctlist: 'reports', members: 'reports' };
  function sectionOf(page) {
    for (var i = 0; i < SECTIONS.length; i++) for (var j = 0; j < SECTIONS[i][3].length; j++) if (SECTIONS[i][3][j][0] === page) return SECTIONS[i];
    for (var k = 0; k < SECTIONS.length; k++) if (SECTIONS[k][0] === UNLISTED[page]) return SECTIONS[k];
    return null;
  }
  function markSection(id) {
    ['home'].concat(SECTIONS.map(function (s) { return s[0]; })).forEach(function (s) { $('side-' + s).classList.toggle('active', s === id); });
  }
  function fitSectionBar() {
    var h = 0;
    // The pages of a section sit in a panel on the left on a wide window, and in a row under the top bar on a narrow one.
    var side = window.innerWidth > 1100;
    ['backbar', 'demo-bar'].concat(side ? [] : ['secbar']).forEach(function (id) { if (!$(id).classList.contains('hidden')) h += $(id).offsetHeight; });
    document.body.style.setProperty('--head-h', document.querySelector('header').offsetHeight + 'px');
    document.body.style.setProperty('--sec', h + 'px');
  }

  // ---------- Back: where you came from, after a link took you to another page ----------
  // A link that leaves the page calls leaving() first; the page it lands on then shows a bar that leads back.
  // Choosing something from the top menu or the row of pages clears it.
  var PAGE_TITLE = { home: 'Home' };
  SECTIONS.forEach(function (s) { s[3].forEach(function (p) { PAGE_TITLE[p[0]] = p[1]; }); });
  function leaving(from) {
    if (state.page && state.page !== 'partner' && !state.pendingBack) state.pendingBack = { page: state.page, title: PAGE_TITLE[state.page] || 'the previous page', from: from || '' };
  }
  function takeBack(name) {
    var p = state.pendingBack;
    state.pendingBack = null;
    if (p && p.page !== name) state.back = p;
    else if (!(state.back && state.keepBack === name)) state.back = null;
    state.keepBack = state.back ? name : null;
    drawBackBar();
  }
  function drawBackBar() {
    var bar = $('backbar'), b = state.back;
    bar.textContent = '';
    bar.classList.toggle('hidden', !b);
    if (!b) return;
    bar.appendChild(el('button', { onclick: function () { state.back = null; state.keepBack = null; showPage(b.page); } }, icon('back'), 'Back to ' + b.title));
    if (b.from) bar.appendChild(el('span', { className: 'from', text: '· you came from "' + b.from + '"' }));
    bar.appendChild(el('button', { className: 'x', title: 'Hide this bar', onclick: function () { state.back = null; state.keepBack = null; drawBackBar(); fitSectionBar(); } }, 'Hide'));
  }
  function drawSectionBar(page) {
    var bar = $('secbar'), sec = sectionOf(page);
    markSection(page === 'home' ? 'home' : sec ? sec[0] : null);
    bar.textContent = '';
    bar.classList.toggle('hidden', !sec);
    document.body.classList.toggle('withside', !!sec);
    if (sec) {
      bar.appendChild(el('div', { className: 'sectitle', text: sec[1] }));
      sec[3].forEach(function (p) {
        bar.appendChild(el('button', { className: 'secpill' + (p[0] === page ? ' on' : ''), 'aria-pressed': String(p[0] === page), onclick: function () { if (p[0] === 'schedules') state.editing = null; showPage(p[0], true); } }, p[1]));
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
      showPage(memo[s[0]] || s[3][0][0], true);
    });
  });
  function rememberSectionPage(page) {
    var sec = sectionOf(page);
    if (sec && !UNLISTED[page]) (state.secMemo || (state.secMemo = {}))[sec[0]] = page;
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
    var r = 52, c = 2 * Math.PI * r, color = score >= 80 ? 'var(--btn)' : score >= 60 ? '#d97706' : '#b42318';
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 124 124'); svg.setAttribute('width', '124'); svg.setAttribute('height', '124');
    svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'Health score ' + score + ' out of 100');
    var mk = function (tag, a) { var e = document.createElementNS(ns, tag); Object.keys(a).forEach(function (k) { e.setAttribute(k, a[k]); }); svg.appendChild(e); return e; };
    mk('circle', { cx: 62, cy: 62, r: r, fill: 'none', stroke: 'var(--line)', 'stroke-width': 12 });
    mk('circle', { cx: 62, cy: 62, r: r, fill: 'none', stroke: color, 'stroke-width': 12, 'stroke-linecap': 'round', 'stroke-dasharray': (c * score / 100).toFixed(1) + ' ' + c.toFixed(1), transform: 'rotate(-90 62 62)' });
    mk('text', { x: 62, y: 73, 'text-anchor': 'middle', 'font-size': 34, 'font-weight': 700, fill: 'var(--text)' }).textContent = String(score);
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
  // A link that opens the exact tab somewhere else, and leaves a way back.
  function jump(page, set, from) { return function () { leaving(from); if (set) set(); showPage(page); }; }
  function renderHomePage() {
    var w = $('home');
    w.textContent = '';
    var band = el('div', { className: 'homeband' });
    w.appendChild(band);
    var body = el('div', { className: 'homein' });
    w.appendChild(body);
    var hour = new Date().getHours();
    band.appendChild(el('div', { className: 'hometop' },
      el('div', { style: 'flex:1;min-width:280px' }, el('h1', { text: hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening' }),
        el('div', { className: 'muted', text: ($('tenant').textContent || 'Your tenant') + ' · read-only · nothing in your tenant is ever changed' + (state.demo ? ' · demo tenant, all data is made up' : '') }),
        el('button', { className: 'bigfind', onclick: function () { openFinder(); } }, icon('search'), 'Search an identity, a page or a report (Ctrl K)')),
      el('button', { className: 'btn primary', onclick: function () { showPage('checks'); } }, icon('pulse'), 'Run the instant check')));
    var tiles = el('div', { className: 'hometiles' });
    body.appendChild(tiles);
    var tile = function (value, label, kind, ico) { return el('button', { className: 'hometile ' + (kind || 'acc'), onclick: function () { showPage('checks'); } }, el('span', { className: 'tic ' + kind }, icon(ico)), el('span', {}, el('b', { text: value }), el('span', { className: 'l', text: label }))); };
    var drawTiles = function (h) {
      tiles.textContent = '';
      var bad = 0, warn = 0;
      if (h) h.why.forEach(function (x) { if (x.status === 'bad') bad++; else warn++; });
      tiles.appendChild(tile(h ? String(bad) : '—', bad === 1 ? 'problem' : 'problems', 'bad', 'x'));
      tiles.appendChild(tile(h ? String(warn) : '—', 'to look at', 'warn', 'eye'));
      tiles.appendChild(tile(h ? String(h.checks - bad - warn) : '—', 'checks fine', 'ok', 'tick'));
      tiles.appendChild(tile(h ? ago(h.last) : 'Not run yet', 'last instant check', '', 'pulse'));
    };
    drawTiles(null);
    var cols = el('div', { className: 'homecols' });
    body.appendChild(cols);
    var grid = el('div', { className: 'secgrid', style: 'flex:2' });
    SECTIONS.forEach(function (s) {
      grid.appendChild(el('div', { className: 'seccard' },
        el('button', { className: 'sechead', onclick: function () { showPage(s[3][0][0], true); } }, el('span', { className: 'tic' }, icon(SEC_ICON[s[0]])), el('span', {}, el('h3', { text: s[1] }), el('p', { text: s[2] }))),
        el('div', { className: 'chips' }, s[3].map(function (p) { return el('button', { className: 'chipbtn', onclick: function () { showPage(p[0], true); } }, p[1]); }))));
    });
    cols.appendChild(grid);
    var att = el('div', { className: 'card', style: 'flex:1;margin:0' });
    cols.appendChild(att);
    att.appendChild(el('b', { style: 'font-size:16px', text: 'Needs attention today' }));
    att.appendChild(el('p', { className: 'muted', style: 'margin:6px 0 0', text: 'Run the instant check to see what needs attention.' }));
    api('/api/checks').then(function (m) {
      var h = healthScore(m);
      if (!h) return;
      drawTiles(h);
      att.textContent = '';
      att.appendChild(el('b', { style: 'font-size:16px', text: h.why.length ? 'Needs attention today' : 'Nothing needs attention' }));
      h.why.slice(0, 7).forEach(function (x) {
        att.appendChild(el('button', { className: 'lrow linkrow', onclick: jump('checks', function () { state.chk.selected = x.id; }, x.label) },
          el('span', {}, el('span', { className: 'cbadge ' + (x.status === 'bad' ? 'bad' : 'warn'), text: x.value === null || x.value === undefined ? '!' : fmtNum(x.value) }), x.label), el('span', { className: 'go', text: 'Open →' })));
      });
      if (!h.why.length) att.appendChild(el('p', { className: 'muted', style: 'margin:6px 0 0', text: 'Every check from the last run is within its limits.' }));
    }).catch(function () {});
  }

  // ---------- Appearance: light or dark, and the accent colour ----------
  // Kept in this browser on this computer only. Nothing about the tenant is stored.
  var ACCENTS = [['blue', 'Electric blue', '#2563eb'], ['emerald', 'Emerald', '#0e9f6e'], ['violet', 'Violet', '#7c3aed'], ['cyan', 'Cyan', '#0891b2'], ['tangerine', 'Tangerine', '#ea6a0c'], ['magenta', 'Magenta', '#d61f7f']];
  var THEMES = [['sunset', 'Sunset', 'linear-gradient(100deg,#dd5a0a,#d11a6a 55%,#6d2fd0)'], ['ocean', 'Ocean', 'linear-gradient(100deg,#0b7fc0,#1d5fe0 55%,#4338ca)'], ['aurora', 'Aurora', 'linear-gradient(100deg,#0a8f63,#0889a3 55%,#4f52d9)'], ['berry', 'Berry', 'linear-gradient(100deg,#c81e6a,#8427d6 55%,#4338ca)'], ['forest', 'Forest', 'linear-gradient(100deg,#4d7f0a,#04795a 55%,#0c615b)'], ['midnight', 'Midnight', 'linear-gradient(100deg,#131a3a,#312e81 55%,#6d28d9)']];
  var look = { theme: 'auto', accent: 'blue', text: 'normal' };
  try { var savedLook = JSON.parse(localStorage.getItem('identityscope-look') || '{}'); if (savedLook.theme) look.theme = savedLook.theme; if (savedLook.accent) look.accent = savedLook.accent; if (savedLook.text === 'large') look.text = 'large'; } catch (e) { /* no storage: the choice lasts until the page is closed */ }
  var prefersDark = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function applyLook() {
    var dark = look.theme === 'dark' || (look.theme === 'auto' && prefersDark && prefersDark.matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    document.documentElement.setAttribute('data-text', look.text === 'large' ? 'large' : 'normal');
    document.documentElement.setAttribute('data-accent', ACCENTS.concat(THEMES).some(function (a) { return a[0] === look.accent; }) ? look.accent : 'blue');
  }
  function saveLook() { applyLook(); try { localStorage.setItem('identityscope-look', JSON.stringify(look)); } catch (e) { /* ignore */ } }
  applyLook();
  if (prefersDark && prefersDark.addEventListener) prefersDark.addEventListener('change', applyLook);
  add($('btn-looks'), [icon('sliders')]);
  $('btn-looks').setAttribute('aria-label', 'Appearance');
  function closeLooks() { var m = document.querySelector('.looks'); if (m) m.remove(); }
  $('btn-looks').addEventListener('click', function (ev) {
    ev.stopPropagation();
    if (document.querySelector('.looks')) return closeLooks();
    var box = el('div', { className: 'looks', role: 'dialog', 'aria-label': 'Appearance' });
    var draw = function () {
      box.textContent = '';
      box.appendChild(el('div', { className: 'lab', text: 'Light or dark' }));
      box.appendChild(el('div', { className: 'opts' }, [['light', 'Light'], ['dark', 'Dark'], ['auto', 'Same as this computer']].map(function (t) {
        return el('button', { className: 'opt' + (look.theme === t[0] ? ' on' : ''), onclick: function () { look.theme = t[0]; saveLook(); draw(); } }, t[1]);
      })));
      box.appendChild(el('div', { className: 'lab', text: 'One colour' }));
      box.appendChild(el('div', { className: 'opts' }, ACCENTS.map(function (a) {
        return el('button', { className: 'dot' + (look.accent === a[0] ? ' on' : ''), title: a[1], 'aria-label': a[1], style: 'background:' + a[2], onclick: function () { look.accent = a[0]; saveLook(); draw(); } });
      })));
      box.appendChild(el('div', { className: 'lab', text: 'Colourful themes' }));
      box.appendChild(el('div', { className: 'opts' }, THEMES.map(function (a) {
        return el('button', { className: 'dot wide' + (look.accent === a[0] ? ' on' : ''), title: a[1], 'aria-label': a[1], style: 'background:' + a[2], onclick: function () { look.accent = a[0]; saveLook(); draw(); } });
      })));
      box.appendChild(el('div', { className: 'lab', text: 'Text size' }));
      box.appendChild(el('div', { className: 'opts' }, [['normal', 'Normal'], ['large', 'Large']].map(function (t) {
        return el('button', { className: 'opt' + (look.text === t[0] ? ' on' : ''), onclick: function () { look.text = t[0]; saveLook(); draw(); fitSectionBar(); } }, t[1]);
      })));
      box.appendChild(el('p', { className: 'muted small', style: 'margin:12px 0 0', text: 'Remembered in this browser on this computer. Red, amber and green always mean problem, look and fine.' }));
    };
    draw();
    box.addEventListener('click', function (e) { e.stopPropagation(); });
    document.body.appendChild(box);
  });
  document.addEventListener('click', closeLooks);
  // Lets a test or a bookmark open a page by name.
  window.__go = function (p) { showPage(p); };
