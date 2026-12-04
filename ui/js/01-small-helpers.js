  // ---------- small helpers ----------
  function $(id) { return document.getElementById(id); }
  function el(tag, attrs) {
    var e = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      var v = attrs[k];
      if (v === undefined || v === null || v === false) continue;
      if (k === 'text') {
        // One way to show a moment in time in every table: the person's own clock, the exact value on hover.
        var w = tag === 'td' && typeof v === 'string' ? whenText(v) : null;
        if (w) { e.textContent = w.text; e.title = w.title; e.style.whiteSpace = 'nowrap'; }
        else e.textContent = v;
      }
      else if (k === 'className') e.className = v;
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
      else if (k === 'value') e.value = v;
      else if (k === 'checked') e.checked = !!v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (var i = 2; i < arguments.length; i++) add(e, arguments[i]);
    return e;
  }
  var MOMENT = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/;
  function two(n) { return n < 10 ? '0' + n : String(n); }
  /** "2026-12-04T19:52:07Z" as "2026-12-04 14:52" on this computer's clock; null for anything else. */
  function whenText(v) {
    if (!MOMENT.test(v)) return null;
    var d = new Date(v.replace(' ', 'T'));
    if (isNaN(d.getTime())) return null;
    return { text: d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes()), title: 'Your computer\u2019s time. In UTC: ' + d.toISOString().replace('T', ' ').slice(0, 19) };
  }
  /** A note under a result. Yellow only when something is missing or cut short; plain information is a quiet line. */
  function note(text) {
    return el('div', { className: 'note' + (/could not|not allowed|no permission|stopped after|only the first|the first [\d,]+ |refused|failed|missing|not checked|cut short|too many|try again|expired/i.test(String(text)) ? ' warn' : ''), text: text });
  }
  /**
   * Excel, CSV and HTML buttons for a table that is already on the page. rows() gives the cells as
   * plain values at the moment of the click, so a filtered table downloads what is shown.
   */
  function tableExport(title, columns, rows) {
    var get = function (format) {
      return function () {
        fetch('/api/table/download', { method: 'POST', headers: { 'x-isc-reports-key': KEY, 'content-type': 'application/json' }, body: JSON.stringify({ title: title, columns: columns, rows: rows(), format: format }) })
          .then(function (res) { if (!res.ok) throw new Error(res.status === 413 ? 'This table is too large to download from here.' : 'The download failed (' + res.status + ').'); return res.blob().then(function (b) { return { blob: b, name: (/filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '') || [])[1] || 'table.' + format }; }); })
          .then(function (f) { var a = el('a', { href: URL.createObjectURL(f.blob), download: f.name }); document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000); })
          .catch(function (e) { toast(e.message); });
      };
    };
    var b = function (f, label, primary) { return el('button', { className: 'btn sm' + (primary ? ' primary' : ''), onclick: get(f) }, icon('download'), label); };
    return el('div', { className: 'bar' }, b('xlsx', 'Excel', true), b('csv', 'CSV'), b('html', 'HTML'));
  }
  function add(e, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) c.forEach(function (x) { add(e, x); });
    else e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  var ICONS = {
    back: 'M15 18l-6-6 6-6',
    tick: 'M5 12l5 5L20 7',
    people: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c0-3.5 3.6-6 8-6s8 2.5 8 6',
    lifecycle: 'M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5M20 12a8 8 0 0 1-14 5.3L4 15M4 20v-5h5',
    shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM8.5 12l2.5 2.5 4.5-5',
    layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
    apps: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
    cert: 'M9 3h6v3H9zM7 4.5H5V21h14V4.5h-2M9 13.5l2 2 4-4',
    inbox: 'M4 13h4l2 3h4l2-3h4M4 13l3-8h10l3 8v6H4z',
    pulse: 'M3 12h4l3-7 4 14 3-7h4',
    file: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5',
    search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-5-5',
    download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
    play: 'M7 5l12 7-12 7z',
    plus: 'M12 5v14M5 12h14',
    x: 'M6 6l12 12M18 6L6 18',
    chev: 'M6 9l6 6 6-6',
    clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
    up: 'M12 19V5M6 11l6-6 6 6',
    down: 'M12 5v14M6 13l6 6 6-6',
    trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
    logout: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',
    eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
    save: 'M5 3h11l3 3v15H5zM8 3v5h7M8 14h8v7H8z',
    filter: 'M4 5h16l-6 7v6l-4 2v-8z',
    cols: 'M4 4h16v16H4zM10 4v16M16 4v16',
    sigma: 'M18 5H6l6 7-6 7h12',
    sort: 'M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4',
    db: 'M12 8c4.4 0 8-1.3 8-3s-3.6-3-8-3-8 1.3-8 3 3.6 3 8 3zM4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
    grid: 'M4 4h16v16H4zM4 10h16M4 16h16M10 4v16',
    code: 'M8 8l-4 4 4 4M16 8l4 4-4 4M14 5l-4 14',
    sliders: 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4',
    copy: 'M8 8h12v12H8zM4 16V4h12',
    heart: 'M3 12h4l2-4 3 8 2-4h7'
  };
  function icon(name, cls) {
    var NS = 'http://www.w3.org/2000/svg';
    var s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('class', 'i' + (cls ? ' ' + cls : ''));
    s.setAttribute('aria-hidden', 'true');
    var p = document.createElementNS(NS, 'path');
    p.setAttribute('d', ICONS[name] || ICONS.file);
    if (name === 'play') { p.setAttribute('fill', 'currentColor'); }
    s.appendChild(p);
    return s;
  }
  var CATS = {
    'Identities': ['people', '#2457d6', '#eaf0fd'],
    'Lifecycle': ['lifecycle', '#7c3aed', '#f1ebfe'],
    'Hygiene': ['shield', '#0e7c66', '#e3f5f0'],
    'Access model': ['layers', '#b45309', '#fdf1e2'],
    'Application owners': ['apps', '#0369a1', '#e2f1fa'],
    'Certifications': ['cert', '#be185d', '#fce8f1'],
    'Requests': ['inbox', '#4d7c0f', '#eef6df'],
    'Operations': ['pulse', '#b91c1c', '#fdeaea'],
    'Configuration': ['sliders', '#0f766e', '#e0f4f1'],
    'My reports': ['file', '#334155', '#eef1f5']
  };
  var CAT_ORDER = ['My reports', 'Identities', 'Lifecycle', 'Hygiene', 'Operations', 'Access model', 'Application owners', 'Certifications', 'Requests', 'Configuration'];
  function catOf(r) { return r.custom ? 'My reports' : (r.definition.category || 'Other'); }
  function catIcon(cat) {
    var c = CATS[cat] || ['file', '#334155', '#eef1f5'];
    return el('span', { className: 'cat-ico', style: 'color:' + c[1] + ';background:' + c[2] }, icon(c[0]));
  }
  var POPULAR = ['provisioning-errors', 'aggregation-failures', 'uncorrelated-accounts', 'terminated-users-with-active-accounts', 'person-access', 'application-accounts', 'identity-attribute-mappings', 'privileged-access', 'new-identities'];

  function api(path, method, body) {
    return fetch(path, {
      method: method || 'GET',
      headers: Object.assign({ 'x-isc-reports-key': KEY }, body ? { 'content-type': 'application/json' } : {}),
      body: body ? JSON.stringify(body) : undefined
    }).then(function (res) {
      var n = res.headers.get('x-isc-api-calls');
      if (n !== null && $('calls')) $('calls').textContent = Number(n).toLocaleString('en-US');
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) {
          var err = new Error(data.error || ('Request failed (' + res.status + ')'));
          err.problems = data.problems || [];
          err.data = data;
          throw err;
        }
        return data;
      });
    });
  }
  var NOT_ANSWERING = 'IdentityScope on this computer is not answering. If its window was closed or shows an error, start it again and reload this page.';
  function errorText(e) { if (e && e.name === 'TypeError' && /fetch|network|load failed/i.test(e.message || '')) return NOT_ANSWERING; return e.message + (e.problems && e.problems.length ? '\n- ' + e.problems.join('\n- ') : ''); }
  var toastTimer;
  function toast(text) {
    var t = $('toast');
    t.textContent = text;
    t.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.add('hidden'); }, 2600);
  }
  function fmtNum(n) { return Number(n).toLocaleString('en-US'); }

  // static icons in the page frame
  add($('side-home'), [icon('grid'), 'Home']);
  add($('side-health'), [icon('pulse'), 'Health']);
  add($('side-investigate'), [icon('search'), 'Investigate']);
  add($('side-reports'), [icon('file'), 'Reports']);
  add($('side-audit'), [icon('cert'), 'Audit']);
  add($('side-model'), [icon('layers'), 'Access Model']);
  add($('side-ready'), [icon('tick'), 'Go-Live Readiness']);
  add($('side-developer'), [icon('code'), 'Developer']);
  add($('side-tenant'), [icon('db'), 'Tenant']);
  add($('btn-find'), [icon('search'), el('span', { text: 'Search an identity, a page or a report' }), el('kbd', { text: 'Ctrl K' })]);
  $('btn-find').addEventListener('click', function () { openFinder(); });
  add($('btn-doctor'), [icon('heart'), 'Health check']);
  add($('btn-help'), ['?  Help']);
  add($('btn-partner-nav'), [icon('db'), 'All tenants']);
  $('btn-partner-nav').addEventListener('click', function () { showPartner(); });
  $('btn-partner').addEventListener('click', function () { showPartner(); });
  $('btn-help').addEventListener('click', function () { openHelp(); });
  add($('btn-disconnect'), [icon('logout'), 'Disconnect']);
  add($('btn-new'), [icon('plus'), 'New report']);
  add($('search-ico'), icon('search'));

