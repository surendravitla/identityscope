  // ---------- Investigate: access map and non-human identities ----------
  state.x.map = { start: 'identity', id: '', open: {}, onlyPriv: false, sel: null };
  state.x.nh = { kind: 'all', view: 'all', filter: '', sourceIds: [], words: ['svc', 'service', 'bot', 'app', 'api', 'batch', 'sa', 'sys', 'shared', 'generic'], askLimit: 300, mode: 'edge', unusedDays: 90, signIn: {}, showDiffer: {} };
  var MAP_START = [['identity', 'Start from an identity'], ['entitlement', 'Start from an entitlement'], ['source', 'Start from a source']];
  function openMap(start, id, from, name) { var M = X.map; if (state.page === 'amap' && M.data) M.prev = { start: M.start, id: M.id, title: M.data.title, q: M.q }; else { M.prev = null; if (from) leaving(from); } M.start = start; M.id = id; M.q = name || ''; M.open = {}; M.sel = null; M.data = null; showPage('amap'); xRun(M, '/api/x/map/run', { start: start, id: id, name: name }); }

  // Boxes a parent has too many of are shown as one box until it is opened.
  function mapLayout(d, M) {
    var nodes = d.nodes.filter(function (n) { return !M.onlyPriv || n.kind !== 'entitlement' || n.privileged; });
    var keep = {}; nodes.forEach(function (n) { keep[n.id] = n; });
    var edges = d.edges.filter(function (e) { return keep[e[0]] && keep[e[1]]; });
    if (M.onlyPriv && d.start === 'identity') {
      // Keep only what leads to something privileged.
      var live = {}; nodes.forEach(function (n) { if (n.kind === 'entitlement' || n.kind === 'identity' || (n.kind === 'account' && n.privileged)) live[n.id] = 1; });
      for (var pass = 0; pass < 4; pass++) edges.forEach(function (e) { if (live[e[1]]) live[e[0]] = 1; });
      nodes = nodes.filter(function (n) { return live[n.id]; }); edges = edges.filter(function (e) { return live[e[0]] && live[e[1]]; });
    }
    var parentOf = {}; edges.forEach(function (e) { if (!parentOf[e[1]]) parentOf[e[1]] = e[0]; });
    var alias = {}, out = [], groups = {};
    var LIMIT = 6;
    var byParent = {};
    nodes.forEach(function (n) { if (n.kind === 'entitlement' || n.kind === 'accessProfile' || n.kind === 'role') { var k = (parentOf[n.id] || '-') + '|' + n.col; (byParent[k] = byParent[k] || []).push(n); } });
    nodes.forEach(function (n) {
      var k = (parentOf[n.id] || '-') + '|' + n.col, sib = byParent[k];
      if (d.start === 'identity' && sib && sib.length > LIMIT && !M.open[k] && n.kind !== 'role') {
        if (!groups[k]) {
          var priv = sib.filter(function (x) { return x.privileged; }).length, word = n.kind === 'entitlement' ? 'entitlements' : 'access profiles';
          groups[k] = { id: 'grp:' + k, kind: n.kind, col: n.col, label: fmtNum(sib.length) + ' ' + word, sub: (priv ? priv + ' privileged · ' : '') + 'click to open', privileged: priv > 0, group: k };
          out.push(groups[k]);
        }
        alias[n.id] = groups[k].id;
      } else out.push(n);
    });
    var seen = {}, lines = [];
    edges.forEach(function (e) { var a = alias[e[0]] || e[0], z = alias[e[1]] || e[1], k = a + '>' + z; if (a !== z && !seen[k]) { seen[k] = 1; lines.push([a, z]); } });
    // Order each column by where its neighbours sit, so lines cross less.
    var cols = [], at = {};
    out.forEach(function (n) { (cols[n.col] = cols[n.col] || []).push(n); });
    var order = d.start === 'identity' ? cols.map(function (_, i) { return i; }) : [2, 1, 0, 3];
    order.forEach(function (ci) {
      var list = cols[ci] || [];
      list.forEach(function (n, i) { var ys = []; lines.forEach(function (l) { if (l[1] === n.id && at[l[0]] !== undefined) ys.push(at[l[0]]); if (l[0] === n.id && at[l[1]] !== undefined) ys.push(at[l[1]]); }); n._w = ys.length ? ys.reduce(function (a, b) { return a + b; }, 0) / ys.length : 1e6 + i; });
      list.sort(function (a, b) { return a._w - b._w; });
      list.forEach(function (n, i) { at[n.id] = i; });
    });
    return { cols: cols, lines: lines };
  }
  function drawMap(d, M) {
    var five = d.columns.length >= 5, L = mapLayout(d, M), W = five ? 172 : 210, H = 46, GX = five ? 44 : 64, GY = 10, TOP = 30;
    var ns = 'http://www.w3.org/2000/svg', pos = {}, rows = 0;
    L.cols.forEach(function (list) { rows = Math.max(rows, (list || []).length); });
    var height = TOP + rows * (H + GY) + 10, width = d.columns.length * (W + GX) - GX + 4;
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', width); svg.setAttribute('height', height); svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height); svg.setAttribute('xmlns', ns);
    svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'Access map of ' + d.title); svg.style.fontFamily = 'inherit';
    var mk = function (tag, a, parent) { var e = document.createElementNS(ns, tag); Object.keys(a).forEach(function (k) { e.setAttribute(k, a[k]); }); (parent || svg).appendChild(e); return e; };
    d.columns.forEach(function (c, i) { mk('text', { x: i * (W + GX) + 2, y: 14, 'font-size': 11.5, 'font-weight': 700, fill: 'var(--muted)', 'letter-spacing': '.06em' }).textContent = c.toUpperCase(); });
    L.cols.forEach(function (list, ci) {
      var off = (rows - (list || []).length) * (H + GY) / 2;
      (list || []).forEach(function (n, i) { pos[n.id] = { x: ci * (W + GX), y: TOP + off + i * (H + GY), n: n }; });
    });
    // The path through the selected box is drawn stronger.
    var hot = {};
    if (M.sel && pos[M.sel]) { var grow = function (id, dir) { L.lines.forEach(function (l) { if (l[dir] === id) { hot[l[0] + '>' + l[1]] = 1; grow(l[1 - dir], dir); } }); }; grow(M.sel, 1); grow(M.sel, 0); }
    L.lines.forEach(function (l) {
      var a = pos[l[0]], z = pos[l[1]]; if (!a || !z) return;
      if (a.x > z.x) { var t = a; a = z; z = t; }
      var x1 = a.x + W, y1 = a.y + H / 2, x2 = z.x, y2 = z.y + H / 2, mx = (x1 + x2) / 2, on = hot[l[0] + '>' + l[1]], red = z.n.privileged && (z.n.kind === 'entitlement');
      mk('path', { d: 'M' + x1 + ',' + y1 + ' C' + mx + ',' + y1 + ' ' + mx + ',' + y2 + ' ' + x2 + ',' + y2, fill: 'none', stroke: on ? 'var(--accent)' : red ? 'var(--danger)' : 'var(--line2)', 'stroke-width': on ? 2.6 : red ? 1.8 : 1.3, opacity: M.sel && !on ? 0.45 : 1 });
    });
    var cut = function (s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
    Object.keys(pos).forEach(function (id) {
      var p = pos[id], n = p.n, main = n.kind === 'identity' || (d.start !== 'identity' && (n.kind === d.start));
      var g = mk('g', { tabindex: 0, role: 'button', 'aria-label': n.label + (n.sub ? ', ' + n.sub : ''), style: 'cursor:pointer' });
      mk('rect', { x: p.x, y: p.y, width: W, height: H, rx: 9, fill: main ? 'var(--solid, var(--accent))' : n.privileged ? 'var(--danger-soft)' : n.group ? 'var(--sunken)' : 'var(--panel)', stroke: M.sel === id ? 'var(--accent)' : n.privileged ? 'var(--danger)' : 'var(--line2)', 'stroke-width': M.sel === id ? 3 : 1.4, 'stroke-dasharray': n.group ? '5 3' : 'none' }, g);
      mk('text', { x: p.x + 11, y: p.y + 19, 'font-size': 13, 'font-weight': 700, fill: main ? '#fff' : 'var(--text)' }, g).textContent = cut(n.label, five ? 21 : 26);
      var sub = [n.count !== undefined && n.count !== null && n.kind !== 'people' ? fmtNum(n.count) + (n.count === 1 ? ' identity' : ' identities') : '', n.sub || ''].filter(Boolean).join(' · ');
      mk('text', { x: p.x + 11, y: p.y + 35, 'font-size': 11.5, fill: main ? '#e6ecff' : 'var(--muted)' }, g).textContent = cut(sub, five ? 27 : 33);
      mk('title', {}, g).textContent = n.label + (sub ? ', ' + sub : '');
      var act = function () { if (n.group) M.open[n.group] = true; else M.sel = M.sel === id ? null : id; renderXPage(); };
      g.addEventListener('click', act);
      g.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } });
    });
    return { svg: svg, lines: L.lines, pos: pos };
  }
  // The picture as a file: the colours of the page are written into it, so it looks the same anywhere.
  function saveMapPicture(svg, title) {
    var copy = svg.cloneNode(true), cs = getComputedStyle(document.documentElement);
    var text = new XMLSerializer().serializeToString(copy).replace(/var\((--[a-z0-9-]+)(?:,\s*var\((--[a-z0-9-]+)\))?\)/g, function (_, a, b) { return (cs.getPropertyValue(a) || (b && cs.getPropertyValue(b)) || '#888').trim(); });
    text = text.replace('<svg ', '<svg style="background:' + (cs.getPropertyValue('--bg') || '#fff').trim() + ';font-family:Segoe UI,Arial,sans-serif" ');
    var a = el('a', { href: URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' })), download: 'access-map-' + String(title).replace(/[^A-Za-z0-9._-]+/g, '-') + '.svg' });
    document.body.appendChild(a); a.click(); a.remove();
  }
  XPAGES.amap = function (w) {
    var M = X.map;
    xHead(w, 'layers', 'Access map', 'What one identity can reach and through what path, who can reach one entitlement, or what gives access on one source. Nothing is changed in ISC.');
    var seg = el('div', { className: 'sgs' }, MAP_START.map(function (s) { return el('button', { className: 'sg' + (M.start === s[0] ? ' on' : ''), 'aria-pressed': String(M.start === s[0]), onclick: function () { if (M.start !== s[0]) { M.prev = null; M.start = s[0]; M.id = ''; M.data = null; M.error = null; M.sel = null; M.open = {}; M.q = ''; renderXPage(); } } }, s[1]); }));
    var pickBox;
    var go = function (id) { M.id = id; M.open = {}; M.sel = null; xRun(M, '/api/x/map/run', { start: M.start, id: id }); };
    if (M.start === 'identity') pickBox = identityFinder(M, function (p) { go(p.id); });
    else if (M.start === 'source') pickBox = picker({ options: loadPick('sources'), value: M.id, placeholder: 'Choose a source...', onChange: function (v) { if (v) go(v); } });
    else {
      var input = el('input', { className: 'input', value: M.q || '', placeholder: 'Name of an entitlement, for example Domain Admins' }), list = el('div'), timer;
      input.addEventListener('input', function () {
        M.q = input.value; clearTimeout(timer);
        timer = setTimeout(function () {
          var asked = M.q; if (asked.trim().length < 2) { list.textContent = ''; return; }
          api('/api/x/find-entitlements?q=' + encodeURIComponent(asked)).then(function (r) {
            if (asked !== M.q) return; list.textContent = '';
            if (!r.entitlements.length) { list.appendChild(el('div', { className: 'muted', style: 'padding:8px', text: 'No entitlement found.' })); return; }
            list.appendChild(el('div', { className: 'matches' }, r.entitlements.slice(0, 10).map(function (m) { return el('button', { className: 'match', onclick: function () { M.q = m.name; go(m.id); } }, el('b', { text: m.name }), el('span', { className: 'muted', text: [m.source, m.privileged ? 'privileged' : ''].filter(Boolean).join(' · ') })); })));
          }).catch(function (e) { list.textContent = ''; list.appendChild(el('div', { className: 'error', text: errorText(e) })); });
        }, 300);
      });
      pickBox = el('div', {}, input, list);
    }
    var privSeg = el('div', { className: 'sgs' }, [[false, 'Everything'], [true, 'Privileged only']].map(function (s) { return el('button', { className: 'sg' + (M.onlyPriv === s[0] ? ' on' : ''), onclick: function () { M.onlyPriv = s[0]; M.sel = null; renderXPage(); } }, s[1]); }));
    w.appendChild(el('section', { className: 'card' }, el('div', { className: 'bar', style: 'gap:12px;align-items:flex-start' }, seg, el('div', { style: 'flex:1;min-width:260px' }, pickBox), M.start === 'identity' ? privSeg : null)));
    if (!M.id && !M.busy) { w.appendChild(el('p', { className: 'muted', text: M.start === 'identity' ? 'Search for an identity to draw what it can reach.' : M.start === 'entitlement' ? 'Search for an entitlement to see who can reach it and how.' : 'Pick a source to see what gives access on it.' })); return; }
    if (xWait(w, M)) return;
    var d = M.data, drawn = drawMap(d, M);
    if (M.prev) w.appendChild(el('div', { className: 'bar', style: 'margin:0 0 10px' }, el('button', { className: 'btn sm ghost', onclick: function () { var p = M.prev; M.prev = null; M.start = p.start; M.id = p.id; M.q = p.q; M.open = {}; M.sel = null; M.data = null; renderXPage(); xRun(M, '/api/x/map/run', { start: p.start, id: p.id }); } }, '← Back to the map of ' + M.prev.title)));
    w.appendChild(el('div', { className: 'bar', style: 'margin:0 0 10px;gap:8px' }, el('b', { style: 'font-size:16px', text: d.title }), d.facts.map(function (f) { return el('span', { className: 'chg ' + (/privileged|inactive|direct/.test(f) ? 'lose' : ''), text: f }); }), el('span', { style: 'flex:1' }),
      Object.keys(M.open).length ? el('button', { className: 'btn sm ghost', onclick: function () { M.open = {}; renderXPage(); } }, 'Close all groups') : null,
      el('button', { className: 'btn sm', onclick: function () { saveMapPicture(drawn.svg, d.title); } }, icon('download'), 'Download picture'), downloads(M.job)));
    w.appendChild(el('section', { className: 'card', style: 'overflow:auto;max-height:62vh;padding:16px' }, drawn.svg));
    var sel = M.sel && drawn.pos[M.sel] && drawn.pos[M.sel].n;
    if (sel) {
      // The path back to the start, in words.
      var path = [], cur = M.sel, guard = 0;
      while (guard++ < 8) { var up = drawn.lines.filter(function (l) { return l[1] === cur; })[0]; if (!up) break; cur = up[0]; if (drawn.pos[cur]) path.unshift(drawn.pos[cur].n.label); }
      var acts = [];
      if (sel.ref && sel.kind === 'entitlement' && d.start !== 'entitlement') acts.push(el('button', { className: 'btn link', onclick: function () { openMap('entitlement', sel.ref, 'Access map of ' + d.title, sel.label); } }, 'Who else can reach it? →'));
      if (sel.ref && (sel.kind === 'role' || sel.kind === 'accessProfile')) acts.push(el('button', { className: 'btn link', onclick: function () { leaving('Access map of ' + d.title); X.look.kind = sel.kind === 'role' ? 'role' : 'accessProfile'; X.look.id = sel.ref; X.look.name = sel.label; X.why = {}; X.breaks = {}; showPage('rolelook'); } }, 'Open ' + (sel.kind === 'role' ? 'role' : 'access profile') + ' →'));
      if (sel.ref && sel.kind === 'identity') acts.push(el('button', { className: 'btn link', onclick: function () { openIdentity(sel.ref, 'Access map of ' + d.title); } }, 'Open identity →'));
      w.appendChild(el('section', { className: 'card' }, el('div', { className: 'bar', style: 'gap:18px' }, el('b', { text: 'Selected: ' + sel.label }), sel.sub ? el('span', { className: 'muted', text: sel.sub }) : null,
        path.length ? el('span', {}, 'Reached through ', el('b', { text: path.join(' → ') })) : null, sel.privileged ? el('span', { className: 'chg lose', text: 'privileged' }) : null, el('span', { style: 'flex:1' }), acts)));
    } else w.appendChild(el('p', { className: 'muted small', text: 'Click a box to see the path to it. A box with a dashed edge holds several items: click it to open them.' }));
    xNotes(w, d);
  };

  // ---------- Non-human identities: one page for accounts, API clients and tokens ----------
  XPAGES.nonhuman = function (w) {
    var N = X.nh;
    // What the person chose here is kept on this computer, per tenant: words and settings only.
    var chosen = function () { return { words: N.words, mode: N.mode, askLimit: N.askLimit, unusedDays: N.unusedDays, signIn: N.signIn }; };
    if (!N.loaded) {
      N.loaded = 'loading';
      api('/api/x/nonhuman/settings').then(function (r) {
        if (r.words && r.words.length) N.words = r.words;
        if (r.mode) N.mode = r.mode;
        if (typeof r.askLimit === 'number') N.askLimit = r.askLimit;
        if (typeof r.unusedDays === 'number') N.unusedDays = r.unusedDays;
        if (r.signIn) N.signIn = r.signIn;
      }, function () { /* first use: the defaults stay */ }).then(function () { N.loaded = true; if (onXPage()) renderXPage(); });
    }
    var run = function () {
      api('/api/x/nonhuman/settings', 'PUT', chosen()).catch(function () { /* the read goes ahead; only remembering failed */ });
      var body = chosen(); body.sourceIds = N.sourceIds;
      xRun(N, '/api/x/nonhuman/run', body);
    };
    xHead(w, 'code', 'Non-human identities', 'Service and machine accounts, API clients and personal access tokens in one place. Three ways an account gets here are kept apart: classified in ISC, suggested by ISC, and found by its name.',
      el('button', { className: 'btn primary', disabled: !!N.busy, onclick: run }, icon('play'), N.data ? 'Read again' : 'Read them'));
    var tab = xTabs(w, 'nonhuman', [['all', 'All in one list'], ['svc', 'Service accounts in detail'], ['credentials', 'API clients and tokens in detail']]);
    if (tab === 'svc') { hostWarning(w, 'svc'); return; }
    if (tab === 'credentials') { renderCredentials(w); return; }
    // What to look at beyond ISC's own classification: sources to read, and words to look for in names.
    var word = el('input', { className: 'input', placeholder: 'Add a word', style: 'width:130px', maxlength: 20, 'aria-label': 'Add a word to look for in account names' });
    var addWord = function () {
      var v = word.value.trim().toLowerCase();
      if (!/^[a-z0-9]{1,20}$/.test(v)) { toast('A word is letters and digits only.'); return; }
      if (N.words.indexOf(v) < 0) N.words.push(v);
      renderXPage();
    };
    word.addEventListener('keydown', function (e) { if (e.key === 'Enter') addWord(); });
    var ask = el('input', { className: 'input', type: 'number', min: 0, max: 2000, value: N.askLimit, style: 'width:90px', 'aria-label': 'How many accounts to ask ISC about' });
    ask.addEventListener('input', function () { N.askLimit = Math.max(0, Math.min(2000, Number(ask.value) || 0)); });
    w.appendChild(el('section', { className: 'card' },
      el('div', { className: 'bar', style: 'gap:16px;align-items:flex-start' },
        sourcePick(N, true, function () { if (onXPage()) renderXPage(); }, 'Also look for unclassified accounts on'),
        el('div', { style: 'flex:1;min-width:280px' },
          el('div', { className: 'lbl', text: 'Words to look for in account names' }),
          el('div', { className: 'bar', style: 'gap:6px;flex-wrap:wrap;margin-top:4px' }, N.words.map(function (x) {
            return el('button', { className: 'tagc mis', title: 'Remove ' + x, 'aria-label': 'Remove the word ' + x, style: 'cursor:pointer;border:0', onclick: function () { N.words = N.words.filter(function (y) { return y !== x; }); renderXPage(); } }, x + ' ×');
          }), word, el('button', { className: 'btn sm', onclick: addWord }, 'Add')),
          el('label', { className: 'muted small', style: 'display:flex;gap:8px;align-items:center;margin-top:10px' }, 'A word counts when it is',
            (function () {
              var sel = el('select', { className: 'input', style: 'width:auto', 'aria-label': 'How a word has to sit in a name' }, [['part', 'a separate part of the name (svc_backup, svcBackup)'], ['edge', 'also at the start or end of the name (svcbackup, backupsvc)'], ['any', 'anywhere in the name']].map(function (k) { return el('option', { value: k[0], text: k[1], selected: N.mode === k[0] }); }));
              sel.addEventListener('change', function () { N.mode = sel.value; });
              return sel;
            })()),
          el('label', { className: 'muted small', style: 'display:flex;gap:8px;align-items:center;margin-top:10px' }, 'Ask ISC what it suggests for up to', ask, 'accounts (ISC answers one account at a time; 0 skips it)'),
          el('label', { className: 'muted small', style: 'display:flex;gap:8px;align-items:center;margin-top:10px' }, 'An enabled account counts as unused after', numSelect(N, 'unusedDays', [[30, '30 days'], [90, '90 days'], [180, '180 days'], [365, '365 days']], 'Unused after'), 'without a sign-in'))),
      el('p', { className: 'muted small', style: 'margin:10px 0 0', text: N.sourceIds.length ? 'Only the accounts of the chosen sources are read. Large sources take a while.' : 'With no source chosen, no accounts are read: only ISC’s own machine account list, API clients and tokens are listed. Choose sources to find service accounts on them.' })));
    if (xWait(w, N)) return;
    var d = N.data, t = d.totals, u = d.unclassified;
    var found = u ? u.found : [];
    var nSuggested = found.filter(function (r) { return r.suggested; }).length, nNamed = found.filter(function (r) { return r.named; }).length, nBoth = found.filter(function (r) { return r.suggested && r.named; }).length;
    var foundTotal = found.length + (u && u.moreFound ? u.moreFound : 0);
    var nUnused = found.filter(function (r) { return r.unused && r.unused !== 'never signed in'; }).length, nNever = found.filter(function (r) { return r.unused === 'never signed in'; }).length;
    var stats = [[t.accounts + t.machine, 'classified in ISC']];
    // One account can be found both ways, so the total is given first and the two ways under it.
    if (u) stats.push([foundTotal, 'found, not classified: ' + (u.discovery === 'on' ? nSuggested + ' suggested by ISC, ' : '') + nNamed + ' named like one' + (nBoth ? ', ' + nBoth + ' both' : '')]);
    if (u && u.compare.some(function (c) { return c.signIn && c.signIn.attribute; })) stats.push([nUnused, 'found, enabled, not used for ' + u.unusedDays + ' days', nUnused ? 'lose' : ''], [nNever, 'found, enabled, never signed in', nNever ? 'lose' : '']);
    stats.push([t.credentials, 'API clients and tokens'], [t.ownerProblem, 'no owner or owner left', t.ownerProblem ? 'lose' : ''], [t.attention, 'need attention', t.attention ? 'lose' : 'gain']);
    w.appendChild(xStats(stats));
    if (u && u.compare.length) {
      var cmp = el('section', { className: 'card' }, el('h3', { style: 'margin-top:0', text: 'Compared with ISC' }),
        simpleTable(['Source', 'Accounts read', 'On ISC’s machine account list', 'Accounts ISC flags as machine', 'Match', 'Suggested by ISC', 'Named like one'], u.compare.map(function (c) {
          var same = c.inList !== null && !c.differ.length && c.inList === c.flagged;
          var match = c.inList === null ? el('span', { className: 'muted', text: 'ISC has no list here' }) : same ? el('span', { className: 'chg gain', text: 'same' })
            : el('span', {}, el('span', { className: 'chg lose', text: (c.differ.length || Math.abs(c.inList - c.flagged)) + ' differ' }), ' ', c.differ.length ? el('button', { className: 'btn link', style: 'padding:0', text: N.showDiffer[c.source] ? 'hide' : 'show them', onclick: function () { N.showDiffer[c.source] = !N.showDiffer[c.source]; renderXPage(); } }) : null,
              N.showDiffer[c.source] ? el('div', { className: 'muted small', text: c.differ.join('; ') }) : null);
          return [el('b', { text: c.source }), fmtNum(c.read), c.inList === null ? '—' : c.inList, c.flagged, match, c.suggested === null ? '—' : c.suggested, c.named];
        })));
      w.appendChild(cmp);
      // Without Machine Identity Security, the last sign-in is read from an attribute of the account itself.
      w.appendChild(el('section', { className: 'card' }, el('h3', { style: 'margin-top:0', text: 'Where the last sign-in comes from' }),
        el('p', { className: 'muted small', style: 'margin-top:0', text: 'One account attribute per source, used for every account found on it. The one most accounts have a date in is proposed; choose another and read again if your source uses a different one.' }),
        simpleTable(['Source', 'Account attribute with the last sign-in', 'Accounts with a date'], u.compare.map(function (c) {
          var si = c.signIn || { attribute: '', candidates: [], withValue: 0 };
          var names = si.candidates.map(function (x) { return x.name; });
          if (si.attribute && names.indexOf(si.attribute) < 0) names.unshift(si.attribute);
          var sel = el('select', { className: 'input', style: 'width:auto;min-width:220px', 'aria-label': 'Sign-in attribute of ' + c.source }, [el('option', { value: '', text: names.length ? '(none)' : '(this source sends no sign-in date)', selected: !si.attribute })].concat(names.map(function (n) {
            var cand = si.candidates.filter(function (x) { return x.name === n; })[0];
            return el('option', { value: n, text: n + (cand ? ' (' + fmtNum(cand.withValue) + ' accounts)' : ''), selected: si.attribute === n });
          })));
          sel.addEventListener('change', function () { N.signIn[c.sourceId] = sel.value; toast('Press Read again to use it.'); });
          return [el('b', { text: c.source }), sel, si.attribute ? fmtNum(si.withValue) + ' of ' + fmtNum(c.read) : '—'];
        })),
        el('p', { className: 'muted small', style: 'margin-bottom:0', text: 'The date is what the source reported at its last aggregation. Active Directory updates lastLogonTimestamp only every 9 to 14 days, so a recent sign-in can be missing.' })));
    }
    var kinds = [['all', 'All'], ['isc', 'Classified in ISC']];
    if (u) kinds.push(['Suggested by ISC', 'Suggested by ISC'], ['Named like one', 'Named like one']);
    kinds.push(['cred', 'API clients and tokens']);
    if (!kinds.some(function (k) { return k[0] === N.kind; })) N.kind = 'all';
    var f = el('input', { className: 'input', placeholder: 'Filter by name, owner or source', value: N.filter, style: 'max-width:280px' });
    var box = el('div');
    var isAccount = function (r) { return r.kind === 'Service account' || r.kind === 'Machine account'; };
    var draw = function () {
      var q = N.filter.toLowerCase();
      var hit = function (text) { return !q || text.toLowerCase().indexOf(q) >= 0; };
      var out = [];
      if (N.kind === 'all' || N.kind === 'isc' || N.kind === 'cred') d.rows.forEach(function (r) {
        if (N.kind === 'isc' && !isAccount(r)) return;
        if (N.kind === 'cred' && isAccount(r)) return;
        if (N.view === 'attention' && !r.attention) return;
        if (!hit(r.name + ' ' + (r.owner || '') + ' ' + r.where)) return;
        out.push([el('span', { className: 'tagc mis', text: isAccount(r) ? 'Classified in ISC' : r.kind }), el('b', { text: r.name }), r.where, r.owner || '—', el('span', { className: 'chg ' + (r.ownerStatus === 'active' ? 'gain' : r.ownerStatus === 'unknown' ? '' : 'lose'), text: r.ownerStatus }), r.enabled === false ? 'disabled' : r.enabled === true ? 'active' : '—', r.lastUsed ? ago(r.lastUsed) : '—', el('span'),
          r.standsOut.length ? el('span', { className: r.attention ? 'neg' : 'muted', text: r.standsOut.join('; ') }) : '',
          r.ownerId ? el('button', { className: 'btn link', style: 'padding:0;white-space:nowrap', text: "Owner's access map →", onclick: function () { openMap('identity', r.ownerId, 'Non-human identities'); } }) : el('span')]);
      });
      // An unclassified account needs attention when it is enabled and unused or never signed in. With no sign-in date from the source, nothing is known, so nothing is flagged.
      if (N.kind === 'all' || N.kind === 'Suggested by ISC' || N.kind === 'Named like one') found.forEach(function (r) {
        if (N.kind === 'Suggested by ISC' && !r.suggested) return;
        if (N.kind === 'Named like one' && !r.named) return;
        if (N.view === 'attention' && !r.attention) return;
        if (!hit(r.account + ' ' + r.source + ' ' + r.identity)) return;
        out.push([el('span', {}, r.suggested ? el('span', { className: 'tagc sug', text: 'Suggested by ISC' }) : null, r.suggested && r.named ? ' ' : null, r.named ? el('span', { className: 'tagc add', text: 'Named like one' }) : null), el('b', { text: r.account }), r.source, r.identity, el('span', { className: 'muted', text: 'not classified' }), r.disabled ? 'disabled' : 'active', r.lastSignIn ? ago(r.lastSignIn) : r.lastSignIn === null ? 'never' : el('span', { className: 'muted', text: 'not known' }), r.hasAccess === true ? 'yes' : r.hasAccess === false ? 'no' : el('span'),
          el('span', {}, r.unused ? el('span', { className: 'neg', text: r.unused + '; ' }) : null, el('span', { className: 'muted', text: r.why })), el('span')]);
      });
      box.textContent = '';
      if (!out.length) {
        var read = u ? u.compare.reduce(function (n, c) { return n + c.read; }, 0) : 0;
        // Accounts of this kind were found but none is marked: say so, and offer the full list.
        var ofKind = N.kind === 'Named like one' ? nNamed : N.kind === 'Suggested by ISC' ? nSuggested : N.kind === 'all' ? found.length : 0;
        if (N.view === 'attention' && !q && ofKind) {
          var noDate = u && u.compare.some(function (c) { return !(c.signIn && c.signIn.attribute); });
          box.appendChild(el('p', { className: 'muted', style: 'padding:14px' },
            fmtNum(ofKind) + (ofKind === 1 ? ' account was found here, and it is not marked as needing attention. ' : ' accounts were found here, and none is marked as needing attention. ')
            + (noDate ? 'A chosen source sends no sign-in date, so its accounts cannot be checked for use. ' : ''),
            el('button', { className: 'btn link', style: 'padding:0', text: 'Show ' + (ofKind === 1 ? 'it' : 'all ' + fmtNum(ofKind)), onclick: function () { N.view = 'all'; renderXPage(); } })));
          return;
        }
        var none = N.kind === 'Named like one' && !q && !nNamed ? 'None of the ' + fmtNum(read) + ' accounts read on the chosen sources has one of these words in its name. Add a word, or loosen how a word has to sit in a name, and read again.'
          : N.kind === 'Suggested by ISC' && !q && !nSuggested ? (u && u.discovery === 'on' ? 'ISC suggests none of the accounts it was asked about.' : 'This tenant has no machine account discovery, so ISC makes no suggestions.')
          : N.view === 'attention' ? 'Nothing needs attention with this filter.' : 'Nothing matches.';
        box.appendChild(el('p', { className: 'muted', style: 'padding:14px', text: none }));
        return;
      }
      box.appendChild(simpleTable(['How it was found', 'Name', 'Where', 'Owner or identity', 'Owner status', 'State', 'Last used', 'Holds entitlements', 'What stands out', ''], out.slice(0, 500)));
      if (out.length > 500) box.appendChild(el('p', { className: 'muted small', style: 'padding:0 14px', text: 'The first 500 of ' + fmtNum(out.length) + ' are shown; the download has all.' }));
    };
    f.addEventListener('input', function () { N.filter = f.value; draw(); });
    w.appendChild(el('section', { className: 'card' }, el('div', { className: 'bar', style: 'gap:10px' },
      el('div', { className: 'sgs' }, kinds.map(function (k) { return el('button', { className: 'sg' + (N.kind === k[0] ? ' on' : ''), onclick: function () { N.kind = k[0]; renderXPage(); } }, k[1]); })),
      el('div', { className: 'sgs' }, [['all', 'Everything'], ['attention', 'Needs attention']].map(function (k) { return el('button', { className: 'sg' + (N.view === k[0] ? ' on' : ''), onclick: function () { N.view = k[0]; renderXPage(); } }, k[1]); })),
      f, el('span', { style: 'flex:1' }), downloads(N.job))));
    w.appendChild(el('section', { className: 'card', style: 'padding:0;overflow:auto' }, box));
    draw();
    if (d.more) w.appendChild(note(fmtNum(d.more) + ' more are in the download only.'));
    // Quiet lines, not warnings: none of this is a problem to fix.
    var lines = (d.notes || []).concat(u ? u.notes : []);
    if (u && found.some(function (r) { return r.named; })) lines.push('A name match is a guess: it can catch a person’s initials and it misses a service account with an ordinary name.');
    if (lines.length) w.appendChild(el('div', { className: 'muted small', style: 'margin-top:12px' }, lines.map(function (x) { return el('p', { style: 'margin:0 0 4px', text: x }); })));
  };

