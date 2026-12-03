  // ---------- Developer toolkit: help with connectors, transforms, workflows and rules ----------
  // Everything a builder produces is text to copy. Nothing here writes to ISC.
  state.dev = { ws: { tab: 'map', text: '', root: '', probe: '', page: { style: 'offset', limit: 'limit', offset: 'offset', size: '100', path: '/users', token: 'nextToken', next: 'next', pageParam: 'page' }, curl: '' }, src: { sourceId: '' }, make: { tab: 'transform', recipe: 'email', f: {}, type: '', policy: [{ name: 'sAMAccountName', from: 'identityAttribute', value: 'uid', required: true }], wf: { name: 'My workflow', trigger: '', steps: [] }, rule: { type: '', code: '' } }, ex: { text: '' }, tryit: { tab: 'regex', re: '^[a-z]+\\.[a-z]+$', flags: '', samples: 'alice.ng\nBob Stone', pattern: "yyyy-MM-dd'T'HH:mm:ss", date: '', index: 'identities', query: 'attributes.cloudLifecycleState:active' } };
  var DV = state.dev;
  function devTabs(w, holder, tabs) {
    var bar = el('div', { className: 'tabs' });
    tabs.forEach(function (t) { bar.appendChild(el('button', { className: 'tab' + (holder.tab === t[0] ? ' active' : ''), onclick: function () { holder.tab = t[0]; renderXPage(); } }, t[1])); });
    w.appendChild(bar);
  }
  function area(value, rows, placeholder, onInput, readOnly) {
    var t = el('textarea', { className: 'input mono', rows: String(rows), placeholder: placeholder || '', spellcheck: 'false', style: 'width:100%;font-family:ui-monospace,Consolas,monospace;font-size:12.5px' });
    t.value = value || '';
    if (readOnly) t.readOnly = true;
    if (onInput) t.addEventListener('input', function () { onInput(t.value); });
    return t;
  }
  function copyBtn(getText, label) {
    var b = el('button', { className: 'btn sm', onclick: function () {
      var text = getText();
      var done = function () { b.lastChild.textContent = 'Copied'; setTimeout(function () { b.lastChild.textContent = label || 'Copy'; }, 1500); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () { toast('Select the text and copy it with Ctrl+C.'); });
      else toast('Select the text and copy it with Ctrl+C.');
    } }, icon('copy'), el('span', { text: label || 'Copy' }));
    return b;
  }
  function field(label, node) { return el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: label }), node); }
  function textIn(holder, key, placeholder, after) {
    var i = el('input', { className: 'input', value: holder[key] === undefined ? '' : holder[key], placeholder: placeholder || '' });
    i.addEventListener('input', function () { holder[key] = i.value; if (after) after(); });
    return i;
  }
  function selectIn(holder, key, options, after) {
    var s = el('select', { className: 'input' }, options.map(function (o) { return el('option', { value: o[0], text: o[1] }); }));
    s.value = holder[key];
    s.addEventListener('change', function () { holder[key] = s.value; if (after) after(); else renderXPage(); });
    return s;
  }
  var pretty = function (o) { return JSON.stringify(o, null, 2); };

  // ----- reading paths out of a JSON response -----
  function jsonPathGet(doc, path) {
    // Supports $, .name, ['name'], [0] and [*]. Returns every match.
    var parts = [];
    String(path).replace(/^\$/, '').replace(/\[\s*(\*|\d+|'[^']*'|"[^"]*")\s*\]|\.?([^.\[\]]+)/g, function (m, br, name) { parts.push(br !== undefined ? (br === '*' ? '*' : /^\d+$/.test(br) ? Number(br) : br.slice(1, -1)) : name); return ''; });
    var cur = [doc];
    parts.forEach(function (p) {
      var next = [];
      cur.forEach(function (c) {
        if (c === null || c === undefined) return;
        if (p === '*') { if (Array.isArray(c)) next = next.concat(c); else if (typeof c === 'object') next = next.concat(Object.keys(c).map(function (k) { return c[k]; })); }
        else if (typeof p === 'number') { if (Array.isArray(c) && p < c.length) next.push(c[p]); }
        else if (Array.isArray(c)) c.forEach(function (x) { if (x && typeof x === 'object' && p in x) next.push(x[p]); });
        else if (typeof c === 'object' && p in c) next.push(c[p]);
      });
      cur = next;
    });
    return cur;
  }
  function listsIn(doc) {
    var out = [];
    (function walk(v, path, depth) {
      if (depth > 6 || v === null || typeof v !== 'object') return;
      if (Array.isArray(v)) { if (v.length && v[0] && typeof v[0] === 'object' && !Array.isArray(v[0])) out.push({ path: path, size: v.length }); if (v[0] && typeof v[0] === 'object') walk(v[0], path + '[*]', depth + 1); return; }
      Object.keys(v).forEach(function (k) { walk(v[k], path + '.' + k, depth + 1); });
    })(doc, '$', 0);
    return out;
  }
  function leavesOf(item) {
    var out = [];
    (function walk(v, path, depth) {
      if (depth > 5) return;
      if (Array.isArray(v)) { if (v.length && v[0] && typeof v[0] === 'object') walk(v[0], path + '[*]', depth + 1); else out.push({ path: path, sample: v.slice(0, 3).join(', '), multi: true }); return; }
      if (v && typeof v === 'object') { Object.keys(v).forEach(function (k) { walk(v[k], path ? path + '.' + k : k, depth + 1); }); return; }
      out.push({ path: path, sample: v === null ? 'null' : String(v), multi: path.indexOf('[*]') >= 0 });
    })(item, '', 0);
    return out;
  }
  var attrName = function (path) { return path.replace(/\[\*\]/g, '').split('.').map(function (p, i) { return i ? p.charAt(0).toUpperCase() + p.slice(1) : p; }).join(''); };

  function wsMapping(w) {
    var W = DV.ws;
    w.appendChild(el('section', { className: 'card' }, el('p', { className: 'muted', style: 'margin:0 0 8px', text: 'Paste one response of the API (JSON or XML), for example from Postman. It stays in this browser tab: nothing is sent anywhere.' }),
      area(W.text, 9, '{ "data": [ { "id": 1, "userName": "alice", "profile": { "email": "a@acme.example" } } ], "next": null }', function (v) { W.text = v; clearTimeout(W.timer); W.timer = setTimeout(renderXPage, 500); })));
    if (!W.text.trim()) return;
    var txt = W.text.trim();
    if (txt.charAt(0) === '<') return wsXml(w, txt);
    var doc;
    try { doc = JSON.parse(txt); } catch (e) { w.appendChild(el('div', { className: 'error', text: 'This is not valid JSON: ' + e.message })); return; }
    var lists = listsIn(doc);
    var roots = (Array.isArray(doc) ? [{ path: '$', size: doc.length }] : []).concat(lists);
    if (!roots.some(function (r) { return r.path === W.root; })) W.root = roots.length ? roots.slice().sort(function (a, b) { return b.size - a.size; })[0].path : '$';
    var rootIsList = roots.some(function (r) { return r.path === W.root; });
    var items = rootIsList ? jsonPathGet(doc, W.root + (W.root === '$' && Array.isArray(doc) ? '[*]' : /\]$/.test(W.root) ? '' : '[*]')) : [doc];
    if (W.root === '$' && Array.isArray(doc)) items = doc;
    var first = items[0] || {};
    var leaves = leavesOf(first);
    var rootSel = el('select', { className: 'input' }, (roots.length ? roots : [{ path: '$', size: 1 }]).map(function (r) { return el('option', { value: r.path, text: r.path + '   (' + r.size + (r.size === 1 ? ' item)' : ' items)') }); }));
    rootSel.value = W.root;
    rootSel.addEventListener('change', function () { W.root = rootSel.value; renderXPage(); });
    var mapping = leaves.map(function (l) { return attrName(l.path) + ' = ' + l.path; }).join('\n');
    w.appendChild(el('section', { className: 'card' }, el('div', { className: 'grid', style: 'align-items:end' }, field('Root path (the list that holds one item per account)', rootSel),
      el('div', { className: 'muted small', text: roots.length ? 'The root path must point at the list. Attribute paths below are then written from one item of that list, without the root in front.' : 'No list of objects was found, so the whole response is one object. Leave the root path empty or "$".' }))));
    w.appendChild(section('Fields of one item', leaves.length, el('div', {}, simpleTable(['Schema attribute (suggested)', 'Attribute path', 'Value in the first item', 'Many values'], leaves.map(function (l) { return [attrName(l.path), el('code', { text: l.path }), l.sample.length > 60 ? l.sample.slice(0, 60) + '…' : l.sample, l.multi ? 'yes' : '']; })),
      el('div', { className: 'bar', style: 'margin-top:10px' }, el('span', { className: 'muted small', style: 'flex:1', text: 'Response mapping, one line per attribute: schema attribute = attribute path.' }), copyBtn(function () { return mapping; }, 'Copy mapping')), area(mapping, Math.min(10, leaves.length + 1), '', null, true))));
    var probe = textIn(W, 'probe', 'An attribute path to try, e.g. profile.email or groups[*].name', function () { clearTimeout(W.pt); W.pt = setTimeout(renderXPage, 400); });
    var res = el('div');
    if (W.probe.trim()) {
      var rows = items.slice(0, 8).map(function (it, i) { var v = jsonPathGet(it, '$.' + W.probe.trim().replace(/^\$?\.?/, '')); return ['Item ' + (i + 1), v.length ? v.map(function (x) { return typeof x === 'object' ? JSON.stringify(x) : String(x); }).join(', ') : el('span', { className: 'neg', text: 'nothing found' })]; });
      res.appendChild(simpleTable(['', 'What ISC would read'], rows));
    }
    w.appendChild(section('Try a path', items.length, el('div', {}, probe, res)));
  }
  function wsXml(w, txt) {
    var W = DV.ws;
    var doc = new DOMParser().parseFromString(txt, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) { w.appendChild(el('div', { className: 'error', text: 'This is not valid XML.' })); return; }
    // Elements that repeat under the same parent are the candidates for the root path.
    var counts = {};
    (function walk(node, path) {
      var seen = {};
      Array.prototype.forEach.call(node.children, function (c) { seen[c.localName] = (seen[c.localName] || 0) + 1; });
      Array.prototype.forEach.call(node.children, function (c) { var p = path + '/' + c.localName; if (seen[c.localName] > 1) counts[p] = seen[c.localName]; if (!counts[p] || c === node.getElementsByTagName(c.tagName)[0]) walk(c, p); });
    })(doc.documentElement, '//' + doc.documentElement.localName);
    var roots = Object.keys(counts).map(function (p) { return { path: p, size: counts[p] }; });
    if (!roots.some(function (r) { return r.path === W.root; })) W.root = roots.length ? roots.sort(function (a, b) { return b.size - a.size; })[0].path : '//' + doc.documentElement.localName;
    var xp = function (expr, ctx) { var out = []; try { var r = doc.evaluate(expr, ctx || doc, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null); for (var i = 0; i < r.snapshotLength; i++) out.push(r.snapshotItem(i)); } catch (e) { /* not a valid path */ } return out; };
    var loose = W.root.split('/').filter(Boolean).map(function (n) { return "*[local-name()='" + n + "']"; }).join('/');
    var items = xp('//' + loose);
    var first = items[0];
    var leaves = [];
    if (first) (function walk(node, path) {
      Array.prototype.forEach.call(node.attributes || [], function (a) { leaves.push({ path: (path ? path + '/' : '') + '@' + a.name, sample: a.value }); });
      if (!node.children.length) { if (path) leaves.push({ path: path, sample: node.textContent.trim() }); return; }
      Array.prototype.forEach.call(node.children, function (c) { walk(c, (path ? path + '/' : '') + c.localName); });
    })(first, '');
    var rootSel = el('select', { className: 'input' }, (roots.length ? roots : [{ path: W.root, size: 1 }]).map(function (r) { return el('option', { value: r.path, text: r.path + '   (' + r.size + ' items)' }); }));
    rootSel.value = W.root;
    rootSel.addEventListener('change', function () { W.root = rootSel.value; renderXPage(); });
    var mapping = leaves.map(function (l) { return attrName(l.path.replace(/[@/]/g, '.').replace(/^\./, '')) + ' = ' + l.path; }).join('\n');
    w.appendChild(el('section', { className: 'card' }, field('Root path (XPath to the element that repeats once per account)', rootSel),
      doc.documentElement.namespaceURI ? el('div', { className: 'callout bad', text: 'This XML uses a namespace (' + doc.documentElement.namespaceURI + '). The connector needs the namespace declared in the operation, or paths that ignore it; a plain path often reads nothing.' }) : null));
    w.appendChild(section('Fields of one item', leaves.length, el('div', {}, simpleTable(['Schema attribute (suggested)', 'Attribute path', 'Value in the first item'], leaves.map(function (l) { return [attrName(l.path.replace(/[@/]/g, '.').replace(/^\./, '')), el('code', { text: l.path }), l.sample.slice(0, 60)]; })),
      el('div', { className: 'bar', style: 'margin-top:10px' }, el('span', { style: 'flex:1' }), copyBtn(function () { return mapping; }, 'Copy mapping')), area(mapping, Math.min(10, leaves.length + 1), '', null, true))));
  }

  function wsPaging(w) {
    var P = DV.ws.page;
    var out = '', why = '';
    var url = '$application.baseUrl$ + "' + P.path + '?';
    if (P.style === 'offset') { out = 'TERMINATE_IF $RECORDS_COUNT$ < $' + P.limit + '$\n$' + P.offset + '$ = $' + P.offset + '$ + $' + P.limit + '$\n$endpoint.fullUrl$ = ' + url + P.limit + '=$' + P.limit + '$&' + P.offset + '=$' + P.offset + '$"'; why = 'Stops when a page comes back with fewer records than the page size; otherwise moves the offset forward and asks again. Set the first values (' + P.limit + '=' + P.size + ', ' + P.offset + '=0) in the address of the operation.'; }
    else if (P.style === 'page') { out = 'TERMINATE_IF $RECORDS_COUNT$ < ' + P.size + '\n$' + P.pageParam + '$ = $' + P.pageParam + '$ + 1\n$endpoint.fullUrl$ = ' + url + P.pageParam + '=$' + P.pageParam + '$&' + P.limit + '=' + P.size + '"'; why = 'Stops when a page has fewer records than the page size; otherwise asks for the next page number. Start with ' + P.pageParam + '=1 (or 0, if the API counts from 0) in the address of the operation.'; }
    else if (P.style === 'token') { out = 'TERMINATE_IF $response.' + P.token + '$ == NULL\n$endpoint.fullUrl$ = ' + url + P.token + '=$response.' + P.token + '$"'; why = 'Reads the token for the next page from the response body and stops when there is none. The token must be reachable from the response; if it sits outside the root path and is not read, use a Before Operation rule.'; }
    else if (P.style === 'next') { out = 'TERMINATE_IF $response.' + P.next + '$ == NULL\n$endpoint.fullUrl$ = $response.' + P.next + '$'; why = 'The response carries the full address of the next page; the connector follows it until it is empty.'; }
    else { out = 'TERMINATE_IF $responseHeaders.Link.next$ == NULL\n$endpoint.fullUrl$ = $responseHeaders.Link.next$'; why = 'The next page comes in the Link header of the response (as GitHub or Okta do); the connector follows it until there is none.'; }
    var again = function () { clearTimeout(P.t); P.t = setTimeout(renderXPage, 400); };
    w.appendChild(el('section', { className: 'card' }, el('div', { className: 'grid', style: 'align-items:end' },
      field('How the API pages', selectIn(P, 'style', [['offset', 'Offset and limit'], ['page', 'Page number'], ['token', 'Token or cursor in the response body'], ['next', 'Address of the next page in the response body'], ['link', 'Link header']])),
      P.style !== 'next' && P.style !== 'link' ? field('Path of the list call', textIn(P, 'path', '/users', again)) : null,
      P.style === 'offset' || P.style === 'page' ? field('Name of the page-size parameter', textIn(P, 'limit', 'limit', again)) : null,
      P.style === 'offset' || P.style === 'page' ? field('Page size', textIn(P, 'size', '100', again)) : null,
      P.style === 'offset' ? field('Name of the offset parameter', textIn(P, 'offset', 'offset', again)) : null,
      P.style === 'page' ? field('Name of the page parameter', textIn(P, 'pageParam', 'page', again)) : null,
      P.style === 'token' ? field('Name of the token in the response', textIn(P, 'token', 'nextToken', again)) : null,
      P.style === 'next' ? field('Name of the next-page field in the response', textIn(P, 'next', 'next', again)) : null)));
    w.appendChild(section('Paging steps for the operation', null, el('div', {}, el('div', { className: 'bar', style: 'margin-bottom:8px' }, el('span', { className: 'muted', style: 'flex:1', text: why }), copyBtn(function () { return out; })), area(out, 4, '', null, true),
      el('p', { className: 'muted small', style: 'margin:10px 0 0', text: 'Paste these into the Paging box of the Account Aggregation (or Group Aggregation) operation and adjust the names. $RECORDS_COUNT$ is the number of records in the page just read; values compared must be numbers on both sides. Check the syntax against the paging page of your connector version (VA and SaaS Web Services differ in places).' }))));
  }

  function parseCurl(text) {
    var tokens = [];
    text.replace(/\\\r?\n/g, ' ').replace(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|(\S+)/g, function (m, a, b, c) { tokens.push(a !== undefined ? a : b !== undefined ? b.replace(/\\"/g, '"') : c); return ''; });
    var o = { method: '', url: '', headers: [], body: '', user: '' };
    for (var i = 0; i < tokens.length; i++) {
      var t = tokens[i];
      if (t === 'curl') continue;
      if (t === '-X' || t === '--request') o.method = tokens[++i] || '';
      else if (t === '-H' || t === '--header') { var h = tokens[++i] || ''; var k = h.indexOf(':'); o.headers.push([h.slice(0, k).trim(), h.slice(k + 1).trim()]); }
      else if (/^(-d|--data|--data-raw|--data-binary|--data-urlencode)$/.test(t)) o.body = tokens[++i] || '';
      else if (t === '-u' || t === '--user') o.user = tokens[++i] || '';
      else if (/^(--url)$/.test(t)) o.url = tokens[++i] || '';
      else if (/^-/.test(t)) { if (/^(-o|--output|-A|--user-agent|-b|--cookie|-e|--referer|--connect-timeout|-m|--max-time)$/.test(t)) i++; }
      else if (!o.url) o.url = t;
    }
    if (!o.method) o.method = o.body ? 'POST' : 'GET';
    return o;
  }
  function wsCurl(w) {
    var W = DV.ws;
    w.appendChild(el('section', { className: 'card' }, el('p', { className: 'muted', style: 'margin:0 0 8px', text: 'Paste a curl command that works (from Postman: Code > cURL, or from the API\'s documentation). Secrets in it are hidden below and never leave this browser tab.' }),
      area(W.curl, 5, "curl -X GET 'https://api.acme.example/v1/users?limit=100' -H 'Authorization: Bearer ...' -H 'Accept: application/json'", function (v) { W.curl = v; clearTimeout(W.ct); W.ct = setTimeout(renderXPage, 500); })));
    if (!W.curl.trim()) return;
    var c = parseCurl(W.curl), base = '', ctx = c.url;
    var m = /^(https?:\/\/[^/?#]+)(.*)$/.exec(c.url);
    if (m) { base = m[1]; ctx = m[2] || '/'; }
    var secret = function (k, v) { return /authorization|token|secret|key|password|cookie/i.test(k) ? v.replace(/^(Bearer|Basic)\s+.*/i, '$1 (hidden)').replace(/^(?!Bearer|Basic).+$/i, '(hidden)') : v; };
    var auth = c.headers.filter(function (h) { return /^authorization$/i.test(h[0]); })[0];
    var kind = c.user ? 'Basic (user name and password)' : auth && /^Bearer/i.test(auth[1]) ? 'Bearer token, or OAuth2 if the token expires' : auth && /^Basic/i.test(auth[1]) ? 'Basic (user name and password)' : c.headers.some(function (h) { return /api[-_]?key/i.test(h[0]); }) ? 'API key in a header' : 'none seen in the command';
    w.appendChild(section('For the source', null, simpleTable(['Setting', 'Value'], [['Base URL', el('code', { text: base || '(not found)' })], ['Authentication type', kind]])));
    w.appendChild(section('For the operation', null, el('div', {}, simpleTable(['Setting', 'Value'], [['HTTP method', c.method.toUpperCase()], ['Context URL', el('code', { text: ctx.replace(/([?&](?:key|token|secret|password|apikey|api_key|access_token)=)[^&]+/gi, '$1(hidden)') })]].concat(c.headers.filter(function (h) { return !/^authorization$/i.test(h[0]); }).map(function (h) { return ['Header: ' + h[0], secret(h[0], h[1])]; })).concat(c.body ? [['Body', el('code', { text: c.body.length > 400 ? c.body.slice(0, 400) + '…' : c.body })]] : [])),
      el('p', { className: 'muted small', style: 'margin:10px 0 0', text: 'The Authorization header is not listed as an operation header: set the authentication on the source, so ISC keeps the secret encrypted. The Web Services connector can also read a curl command directly in the operation; this table is for checking what goes where.' }))));
  }
  function wsZero(w) {
    var list = [
      ['The root path does not point at the list', 'If the accounts sit in a list inside the response, the root path must lead to that list (for example $.data or $.value). With the wrong root path the call succeeds and nothing is read. Use "Response mapping" here to find it.'],
      ['Attribute paths repeat the root path', 'Attribute paths are written from one item of the list. With root path $.data, the path for the email is profile.email, not data[*].profile.email.'],
      ['The account ID attribute comes back empty', 'ISC drops an account that has no value for the account ID attribute of the schema. Check that the mapping for that attribute reads a value in every item.'],
      ['A mapped name is not in the account schema', 'The left side of each mapping line must be an attribute of the account schema, spelled the same, upper and lower case included.'],
      ['The success code does not match', 'If the operation expects 200 and the API answers 201 or 206, the response is treated as a failure. Use 2** to accept any success.'],
      ['Paging stops after the first page', 'A TERMINATE_IF that compares text with a number, or reads a field that is not in the response, ends paging at once. Use "Paging" here to build the steps.'],
      ['The token for the next page is outside the root path', 'A value that sits beside the list (for example $.nextToken next to $.data) may not be readable in paging. A Before or After Operation rule can carry it.'],
      ['The response is XML with a namespace', 'A plain XPath reads nothing from XML that declares a namespace. Declare the namespace in the operation or use paths that ignore it.'],
      ['A filter on the source removes everything', 'An account filter set on the source drops matching accounts after they are read. Clear it to test.'],
      ['The call returns an empty list for this credential', 'Run the same call in Postman with the same credential. Some APIs return an empty list, not an error, when the credential may not see users.']
    ];
    w.appendChild(el('section', { className: 'card' }, el('p', { style: 'margin:0 0 4px', text: 'The aggregation says "success" but no accounts appear. The usual reasons, most common first:' }),
      list.map(function (x, i) { return el('div', { className: 'lrow', style: 'align-items:flex-start' }, el('span', {}, el('b', { text: (i + 1) + '. ' + x[0] }), el('div', { className: 'muted', text: x[1] }))); })));
  }
  XPAGES.devws = function (w) {
    xHead(w, 'code', 'Web Services helper', 'For building a Web Services connector: find the root path and the response mapping from a sample response, build the paging steps, split a curl command into the settings ISC asks for, and check why an aggregation reads nothing.');
    devTabs(w, DV.ws, [['map', 'Response mapping'], ['paging', 'Paging'], ['curl', 'From a curl command'], ['zero', 'Reads 0 accounts?']]);
    ({ map: wsMapping, paging: wsPaging, curl: wsCurl, zero: wsZero })[DV.ws.tab](w);
  };

  // ----- Connector setup review -----
  XPAGES.devsource = function (w) {
    var S = DV.src;
    xHead(w, 'db', 'Connector review', 'What is set up on one source and what is missing: owner, connection, schema, matching rule, create policy, and for a Web Services source every operation with its root path, mapping and paging. Read-only.');
    w.appendChild(el('section', { className: 'card' }, el('div', { className: 'bar', style: 'gap:10px' }, el('div', { style: 'flex:1;min-width:260px' }, picker({ options: loadPick('sources'), value: S.sourceId, placeholder: 'Choose a source...', onChange: function (v) { S.sourceId = v; S.data = null; renderXPage(); } })),
      el('button', { className: 'btn primary', disabled: !S.sourceId || !!S.busy, onclick: function () { xRun(S, '/api/x/dev/source-review/run', { sourceId: S.sourceId }); } }, icon('play'), 'Review'))));
    if (xWait(w, S)) return;
    var d = S.data, fix = d.findings.filter(function (f) { return f.level === 'Fix'; }).length, look = d.findings.filter(function (f) { return f.level === 'Look'; }).length;
    w.appendChild(el('div', { className: 'banner ' + (fix ? 'bad' : look ? 'warn' : 'ok') }, el('b', { text: d.source.name + ': ' + fix + ' to fix, ' + look + ' to look at' }), el('span', { style: 'flex:1' }), downloads(S.job)));
    w.appendChild(section('Findings', d.findings.length, el('div', {}, d.findings.map(function (f) { return el('div', { className: 'lrow', style: 'justify-content:flex-start;align-items:flex-start' }, el('span', { className: 'cbadge ' + (f.level === 'Fix' ? 'bad' : f.level === 'Look' ? 'warn' : 'ok'), text: f.level }), el('span', { text: f.text })); }))));
    w.appendChild(section('Setup', d.facts.length, simpleTable(['', ''], d.facts.map(function (f) { return [el('b', { text: f[0] }), f[1]]; }))));
    if (d.operations.length) w.appendChild(section('Web Services operations', d.operations.length, simpleTable(['Operation', 'Type', 'Method', 'Address', 'Root path', 'Mapped', 'Paging', 'Rules'], d.operations.map(function (o) { return [o.name, o.type, o.method, el('code', { text: o.url }), o.rootPath ? el('code', { text: o.rootPath }) : '', String(o.mapped), o.paging ? 'yes' : '', [o.beforeRule, o.afterRule].filter(Boolean).join(', ')]; }))));
    if (d.schemas.length) w.appendChild(section('Schemas', d.schemas.length, simpleTable(['Schema', 'Attributes', 'ID attribute', 'Name attribute', 'Entitlement attributes'], d.schemas.map(function (s) { return [s.name, String(s.attributes), s.identity || '', s.display || '', s.entitlements.join(', ')]; }))));
    xNotes(w, d);
  };

  // ----- Builders -----
  var acct = function (source, attr) { return { type: 'accountAttribute', attributes: { sourceName: source || 'Source name', attributeName: attr || 'attribute' } }; };
  var RECIPES = [
    ['email', 'Email from first and last name', [['source', 'Source name', 'Workday'], ['first', 'First-name attribute', 'FIRST_NAME'], ['last', 'Last-name attribute', 'LAST_NAME'], ['domain', 'Domain', 'acme.example']], function (f) { return { type: 'lower', attributes: { input: { type: 'replace', attributes: { regex: '[^a-zA-Z0-9.@-]', replacement: '', input: { type: 'decomposeDiacriticalMarks', attributes: { input: { type: 'concat', attributes: { values: [acct(f.source, f.first), '.', acct(f.source, f.last), '@' + (f.domain || 'acme.example')] } } } } } } } }; }],
    ['first', 'First filled value of several attributes', [['source', 'Source name', 'Workday'], ['a', 'First choice', 'WORK_EMAIL'], ['b', 'Second choice', 'HOME_EMAIL'], ['fallback', 'If none is filled', 'none']], function (f) { return { type: 'firstValid', attributes: { values: [acct(f.source, f.a), acct(f.source, f.b), { type: 'static', attributes: { value: f.fallback || 'none' } }] } }; }],
    ['lookup', 'Turn codes into names (lookup table)', [['source', 'Source name', 'Workday'], ['attr', 'Attribute with the code', 'COUNTRY_CODE'], ['pairs', 'Pairs, as code=name separated by commas', 'US=United States, IN=India'], ['other', 'For any other code', 'Unknown']], function (f) { var t = {}; String(f.pairs || '').split(',').forEach(function (p) { var k = p.split('='); if (k[0].trim()) t[k[0].trim()] = (k[1] || '').trim(); }); t['default'] = f.other || 'Unknown'; return { type: 'lookup', attributes: { input: acct(f.source, f.attr), table: t } }; }],
    ['lcs', 'Lifecycle state from start and end dates', [['source', 'Source name', 'Workday'], ['start', 'Start-date attribute', 'HIRE_DATE'], ['end', 'End-date attribute', 'TERMINATION_DATE'], ['format', 'How the dates are written', 'yyyy-MM-dd']], function (f) { var d = function (a, def) { return { type: 'firstValid', attributes: { values: [{ type: 'dateFormat', attributes: { inputFormat: f.format || 'yyyy-MM-dd', outputFormat: 'ISO8601', input: acct(f.source, a) } }, def] } }; }; return { type: 'dateCompare', attributes: { firstDate: d(f.end, '2999-12-31T00:00:00Z'), secondDate: 'now', operator: 'lte', positiveCondition: 'inactive', negativeCondition: { type: 'dateCompare', attributes: { firstDate: d(f.start, '1970-01-01T00:00:00Z'), secondDate: 'now', operator: 'lte', positiveCondition: 'active', negativeCondition: 'prehire' } } } }; }],
    ['date', 'Write a date in another format', [['source', 'Source name', 'Workday'], ['attr', 'Date attribute', 'HIRE_DATE'], ['in', 'How it is written now', 'MM/dd/yyyy'], ['out', 'How it should be written', 'ISO8601']], function (f) { return { type: 'dateFormat', attributes: { inputFormat: f['in'] || 'MM/dd/yyyy', outputFormat: f.out || 'ISO8601', input: acct(f.source, f.attr) } }; }],
    ['part', 'Take part of a text', [['source', 'Source name', 'Active Directory'], ['attr', 'Attribute', 'userPrincipalName'], ['delim', 'Split at', '@'], ['index', 'Which part (1 = first)', '1']], function (f) { return { type: 'split', attributes: { delimiter: f.delim || '@', index: Math.max(0, (Number(f.index) || 1) - 1), input: acct(f.source, f.attr) } }; }],
    ['cond', 'One value or another, by a condition', [['source', 'Source name', 'Workday'], ['attr', 'Attribute to test', 'WORKER_TYPE'], ['equals', 'Equals', 'Contractor'], ['yes', 'Then', 'contractor'], ['no', 'Otherwise', 'employee']], function (f) { return { type: 'conditional', attributes: { expression: '$value eq ' + (f.equals || 'Contractor'), positiveCondition: f.yes || 'yes', negativeCondition: f.no || 'no', value: acct(f.source, f.attr) } }; }],
    ['name', 'Tidy the capital letters of a name', [['source', 'Source name', 'Workday'], ['attr', 'Name attribute', 'LAST_NAME']], function (f) { return { type: 'normalizeNames', attributes: { input: acct(f.source, f.attr) } }; }],
    ['phone', 'Phone number in international form', [['source', 'Source name', 'Workday'], ['attr', 'Phone attribute', 'WORK_PHONE'], ['region', 'Country when none is given', 'US']], function (f) { return { type: 'e164phone', attributes: { defaultRegion: f.region || 'US', input: acct(f.source, f.attr) } }; }],
    ['pad', 'Fill a number with zeros in front', [['source', 'Source name', 'Workday'], ['attr', 'Attribute', 'EMPLOYEE_ID'], ['len', 'Total length', '8']], function (f) { return { type: 'leftPad', attributes: { length: String(f.len || '8'), padding: '0', input: acct(f.source, f.attr) } }; }],
    ['manager', 'An attribute of the manager', [['attr', 'Attribute of the manager', 'email']], function (f) { return { type: 'getReferenceIdentityAttribute', attributes: { name: 'Cloud Services Deployment Utility', operation: 'getReferenceIdentityAttribute', uid: 'manager', attributeName: f.attr || 'email' } }; }],
    ['user', 'Unique user name from patterns', [['p1', 'First pattern', '$fi$ln'], ['p2', 'Second pattern', '$fi$mi$ln'], ['p3', 'Last pattern', '$fi$ln${uniqueCounter}'], ['max', 'Longest allowed', '20']], function (f) { return { type: 'usernameGenerator', attributes: { sourceCheck: true, patterns: [f.p1, f.p2, f.p3].filter(Boolean), fn: { type: 'identityAttribute', attributes: { name: 'firstname' } }, ln: { type: 'identityAttribute', attributes: { name: 'lastname' } }, fi: { type: 'substring', attributes: { input: { type: 'identityAttribute', attributes: { name: 'firstname' } }, begin: 0, end: 1 } }, mi: { type: 'substring', attributes: { input: { type: 'identityAttribute', attributes: { name: 'middlename' } }, begin: 0, end: 1 } }, cloudMaxSize: String(f.max || '20'), cloudMaxUniqueChecks: '25', cloudRequired: 'true' } }; }]
  ];
  // Every transform type, with the attributes it takes, to start from when no recipe fits.
  var TYPES = { accountAttribute: { sourceName: '', attributeName: '' }, base64Decode: {}, base64Encode: {}, concat: { values: ['a', 'b'] }, conditional: { expression: '$value eq x', positiveCondition: 'yes', negativeCondition: 'no', value: 'x' }, dateCompare: { firstDate: 'now', secondDate: '2030-01-01T00:00:00Z', operator: 'lt', positiveCondition: 'yes', negativeCondition: 'no' }, dateFormat: { inputFormat: 'yyyy-MM-dd', outputFormat: 'ISO8601' }, dateMath: { expression: 'now+7d/d', roundUp: false }, decomposeDiacriticalMarks: {}, displayName: {}, e164phone: { defaultRegion: 'US' }, firstValid: { values: [], ignoreErrors: false }, getEndOfString: { numChars: '4' }, getReferenceIdentityAttribute: { name: 'Cloud Services Deployment Utility', operation: 'getReferenceIdentityAttribute', uid: 'manager', attributeName: 'email' }, identityAttribute: { name: 'email' }, indexOf: { substring: '@' }, iso3166: { format: 'alpha2' }, lastIndexOf: { substring: '.' }, leftPad: { length: '8', padding: '0' }, lookup: { table: { a: 'A', 'default': 'other' } }, lower: {}, nameNormalizer: {}, normalizeNames: {}, randomAlphaNumeric: { length: '10' }, randomNumeric: { length: '6' }, reference: { id: 'Name of another transform' }, replace: { regex: '[^a-z]', replacement: '' }, replaceAll: { table: { 'ä': 'ae', 'ö': 'oe' } }, rightPad: { length: '8', padding: ' ' }, rule: { name: 'Name of the rule' }, split: { delimiter: ',', index: 0, throws: false }, 'static': { value: 'fixed text' }, substring: { begin: 0, end: 3 }, trim: {}, upper: {}, usernameGenerator: { patterns: ['$fi$ln'], sourceCheck: true, cloudMaxSize: '20', cloudMaxUniqueChecks: '25', cloudRequired: 'true' }, uuid: {} };
  function explainBox(holder, text) {
    var box = el('div');
    var go = function () {
      box.textContent = '';
      api('/api/x/dev/explain', 'POST', { text: text() }).then(function (r) { box.appendChild(explainedView(r)); }).catch(function (e) { box.appendChild(el('div', { className: 'error', text: errorText(e) })); });
    };
    return { box: box, btn: el('button', { className: 'btn sm', onclick: go }, icon('eye'), 'Explain in words') };
  }
  function explainedView(r) {
    var d = el('div', { style: 'margin-top:10px' });
    if (r.kind === 'transform') d.appendChild(el('ol', { style: 'margin:0;padding-left:22px' }, r.steps.map(function (s) { return el('li', { style: 'margin:4px 0', text: s }); })));
    else d.appendChild(el('div', { style: 'display:flex;flex-direction:column;gap:6px;max-width:560px' }, r.nodes.map(function (n) { return el('div', { className: 'stepbox' + (n.kind === 'start' ? ' done' : n.kind === 'decision' ? ' stuck' : ''), style: n.kind === 'decision' ? 'background:var(--warn-soft);color:var(--warn);outline:0' : '' }, el('b', { text: n.title }), el('span', { text: n.text })); })));
    (r.notes || []).forEach(function (n) { d.appendChild(el('div', { className: 'note', text: n })); });
    return d;
  }
  function makeTransform(w) {
    var M = DV.make;
    var rec = RECIPES.filter(function (r) { return r[0] === M.recipe; })[0];
    var json;
    var again = function () { clearTimeout(M.t); M.t = setTimeout(renderXPage, 500); };
    var form = el('div', { className: 'grid', style: 'align-items:end' }, field('What do you need?', selectIn(M, 'recipe', RECIPES.map(function (r) { return [r[0], r[1]]; }).concat([['type', 'Start from a transform type...']]), function () { M.f = {}; renderXPage(); })));
    if (rec) {
      rec[2].forEach(function (f) { if (M.f[f[0]] === undefined) M.f[f[0]] = f[2]; form.appendChild(field(f[1], textIn(M.f, f[0], f[2], again))); });
      json = rec[3](M.f);
    } else {
      if (!TYPES[M.type]) M.type = 'concat';
      form.appendChild(field('Transform type', selectIn(M, 'type', Object.keys(TYPES).map(function (k) { return [k, k]; }))));
      var a = JSON.parse(JSON.stringify(TYPES[M.type]));
      if (['accountAttribute', 'identityAttribute', 'static', 'reference', 'rule', 'uuid', 'randomAlphaNumeric', 'randomNumeric', 'concat', 'firstValid', 'conditional', 'dateCompare', 'usernameGenerator', 'getReferenceIdentityAttribute'].indexOf(M.type) < 0) a.input = acct('Source name', 'attribute');
      json = { type: M.type, attributes: a };
    }
    if (M.f.tname === undefined) M.f.tname = 'My transform';
    form.appendChild(field('Name of the transform', textIn(M.f, 'tname', 'My transform', again)));
    var full = { name: M.f.tname || 'My transform', type: json.type, attributes: json.attributes };
    var ex = explainBox(M, function () { return pretty(full); });
    w.appendChild(el('section', { className: 'card' }, form));
    w.appendChild(section('The transform', null, el('div', {}, el('div', { className: 'bar', style: 'margin-bottom:8px' }, el('span', { className: 'muted', style: 'flex:1', text: 'Copy it into ISC (or its API) yourself; IdentityScope does not create it. Try it first in Test lab > Transform lab.' }), ex.btn, copyBtn(function () { return pretty(full); }, 'Copy JSON')),
      area(pretty(full), Math.min(22, pretty(full).split('\n').length + 1), '', null, true), ex.box)));
  }
  function makePolicy(w) {
    var M = DV.make, rows = M.policy;
    var tbl = el('div');
    rows.forEach(function (r, i) {
      var req = el('input', { type: 'checkbox', 'aria-label': 'Required', style: 'width:18px;height:18px' });
      req.checked = !!r.required; req.addEventListener('change', function () { r.required = req.checked; renderXPage(); });
      tbl.appendChild(el('div', { className: 'grid', style: 'align-items:end;margin-bottom:8px;grid-template-columns:2fr 2fr 2fr auto auto' }, field(i ? '' : 'Account attribute', textIn(r, 'name', 'mail', function () { clearTimeout(M.pt); M.pt = setTimeout(renderXPage, 500); })),
        field(i ? '' : 'Value comes from', selectIn(r, 'from', [['identityAttribute', 'An identity attribute'], ['static', 'A fixed value'], ['reference', 'A transform'], ['rule', 'An attribute generator rule'], ['none', 'Nothing (set elsewhere)']])),
        field(i ? '' : 'Which', textIn(r, 'value', r.from === 'static' ? 'value' : 'name', function () { clearTimeout(M.pt); M.pt = setTimeout(renderXPage, 500); })),
        el('label', { className: 'bar', style: 'gap:6px;padding-bottom:8px' }, req, 'Required'), el('button', { className: 'btn sm ghost', title: 'Remove this field', onclick: function () { rows.splice(i, 1); renderXPage(); } }, icon('trash'))));
    });
    var json = { name: 'Account', description: 'Fields ISC fills when it creates an account', usageType: 'CREATE', fields: rows.filter(function (r) { return r.name; }).map(function (r) {
      var f = { name: r.name, attributes: {}, isRequired: !!r.required, type: 'string', isMultiValued: false };
      if (r.from === 'identityAttribute') f.transform = { type: 'identityAttribute', attributes: { name: r.value || 'uid' } };
      else if (r.from === 'static') f.transform = { type: 'static', attributes: { value: r.value || '' } };
      else if (r.from === 'reference') f.transform = { type: 'reference', attributes: { id: r.value || 'Name of the transform' } };
      else if (r.from === 'rule') f.transform = { type: 'rule', attributes: { name: r.value || 'Name of the rule' } };
      else f.transform = { type: 'static', attributes: { value: '' } };
      return f;
    }) };
    w.appendChild(el('section', { className: 'card' }, tbl, el('button', { className: 'btn sm', onclick: function () { rows.push({ name: '', from: 'identityAttribute', value: '', required: false }); renderXPage(); } }, icon('plus'), 'Add a field')));
    w.appendChild(section('The create policy', json.fields.length, el('div', {}, el('div', { className: 'bar', style: 'margin-bottom:8px' }, el('span', { className: 'muted', style: 'flex:1', text: 'Copy it into the source\'s create policy in ISC yourself. Then use Test lab > Account create preview to see what it gives for one identity.' }), copyBtn(function () { return pretty(json); }, 'Copy JSON')), area(pretty(json), Math.min(24, pretty(json).split('\n').length + 1), '', null, true))));
  }
  function makeWorkflow(w) {
    var M = DV.make, F = M.wf;
    if (!M.lib && !M.libBusy) { M.libBusy = true; api('/api/x/dev/library').then(function (r) { M.lib = r; M.libBusy = false; renderXPage(); }).catch(function (e) { M.lib = { items: [], notes: [errorText(e)] }; M.libBusy = false; renderXPage(); }); }
    if (!M.lib) { w.appendChild(el('div', { className: 'progress' }, el('span', { className: 'spinner' }), 'Reading the triggers and actions this tenant offers...')); return; }
    var of = function (k) { return M.lib.items.filter(function (i) { return i.kind === k; }); };
    var triggers = of('trigger'), actions = of('action').concat(of('operator'));
    xNotes(w, M.lib);
    if (!triggers.length && !actions.length) { w.appendChild(el('div', { className: 'note', text: 'ISC returned no triggers or actions, so a workflow cannot be put together here.' })); return; }
    if (!F.trigger && triggers.length) F.trigger = triggers[0].id;
    var find = function (re) { return actions.filter(function (a) { return re.test(a.id); })[0]; };
    // Starters: each is offered only if this tenant has the trigger and actions it needs.
    var STARTERS = [
      ['Tell the manager when someone leaves', /identity-attributes-changed/, [/get-identity/, /send-email/]],
      ['Welcome a new joiner by email', /identity-created/, [/get-identity/, /send-email/]],
      ['Alert when a Virtual Appliance cluster changes state', /va-cluster-status/, [/send-email/]],
      ['Tell someone when provisioning finishes', /provisioning-(action-)?completed/, [/send-email/]],
      ['Tell the owner when a source is changed', /source-updated/, [/send-email/]],
      ['Email when an account aggregation finishes', /account-aggregation-completed/, [/send-email/]],
      ['Email when a certification campaign ends', /campaign-ended/, [/send-email/]],
      ['Call another system when an identity is created', /identity-created/, [/^sp:http/]],
      ['Call another system when an identity changes', /identity-attributes-changed/, [/^sp:http/]],
      ['Email when an access request is decided', /access-request-decision|post-approval/, [/send-email/]],
      ['Email when a saved search finds something', /saved-search-complete/, [/send-email/]],
      ['Run something every day', /scheduled/, [/get-identity|^sp:http|send-email/]],
      ['Email when a form is submitted', /form-submitted/, [/send-email/]],
      ['Email when an account is found with no owner', /account-uncorrelated/, [/send-email/]],
      ['Email when an access outlier is found', /outlier/, [/send-email/]]
    ].filter(function (s) { return triggers.some(function (t) { return s[1].test(t.id); }) && s[2].every(function (re) { return !!find(re); }); });
    var starterSel = el('select', { className: 'input' }, [el('option', { value: '', text: STARTERS.length + ' starters this tenant supports...' })].concat(STARTERS.map(function (s, i) { return el('option', { value: String(i), text: s[0] }); })));
    starterSel.addEventListener('change', function () {
      var s = STARTERS[Number(starterSel.value)];
      if (!s) return;
      F.name = s[0]; F.trigger = triggers.filter(function (t) { return s[1].test(t.id); })[0].id; F.steps = s[2].map(function (re) { return find(re).id; });
      renderXPage();
    });
    var addSel = el('select', { className: 'input' }, [el('option', { value: '', text: 'Add a step... (' + actions.length + ' available)' })].concat(actions.map(function (a) { return el('option', { value: a.id, text: a.name + (a.kind === 'operator' ? '  (decision or end)' : '') }); })));
    addSel.addEventListener('change', function () { if (addSel.value) { F.steps.push(addSel.value); renderXPage(); } });
    var trig = triggers.filter(function (t) { return t.id === F.trigger; })[0];
    w.appendChild(el('section', { className: 'card' }, el('div', { className: 'grid', style: 'align-items:end' }, field('Start from a starter', starterSel), field('Name', textIn(F, 'name', 'My workflow', function () { clearTimeout(M.wt); M.wt = setTimeout(renderXPage, 500); })),
      field('Starts when (' + triggers.length + ' triggers)', selectIn(F, 'trigger', triggers.map(function (t) { return [t.id, t.name]; }))), field('Steps', addSel)),
      trig && trig.description ? el('p', { className: 'muted small', style: 'margin:10px 0 0', text: trig.description }) : null,
      F.steps.length ? el('div', { style: 'margin-top:10px' }, F.steps.map(function (id, i) { var a = actions.filter(function (x) { return x.id === id; })[0]; return el('div', { className: 'lrow' }, el('span', {}, el('b', { text: (i + 1) + '. ' + (a ? a.name : id) }), el('span', { className: 'muted', text: a && a.description ? '  ' + a.description : '' })), el('button', { className: 'btn sm ghost', onclick: function () { F.steps.splice(i, 1); renderXPage(); } }, icon('trash'))); })) : null));
    var steps = {}, names = [];
    F.steps.forEach(function (id, i) {
      var a = actions.filter(function (x) { return x.id === id; })[0] || { name: id, fields: [] };
      var name = a.name + (names.indexOf(a.name) >= 0 ? ' ' + (i + 1) : '');
      names.push(name);
      var attrs = {};
      a.fields.forEach(function (f) { if (f.required) attrs[f.name] = /\.\$$/.test(f.name) ? '$.trigger' : ''; });
      steps[name] = { actionId: id, attributes: attrs, type: a.kind === 'operator' ? 'operator' : 'action', versionNumber: 1 };
    });
    names.forEach(function (n, i) { steps[n].nextStep = names[i + 1] || 'End'; });
    steps.End = { type: 'success' };
    var tAttrs = { id: F.trigger };
    if (trig) trig.fields.forEach(function (f) { if (f.required) tAttrs[f.name] = ''; });
    var json = { name: F.name || 'My workflow', description: '', definition: { start: names[0] || 'End', steps: steps }, trigger: { type: /schedul/i.test(F.trigger) ? 'SCHEDULED' : 'EVENT', attributes: tAttrs }, enabled: false };
    var ex = explainBox(M, function () { return pretty(json); });
    w.appendChild(section('The workflow', names.length, el('div', {}, el('div', { className: 'bar', style: 'margin-bottom:8px' }, el('span', { className: 'muted', style: 'flex:1', text: 'A skeleton with every required field of each step left empty for you to fill. Import it in ISC yourself (Workflows > New > Upload a file); it is created switched off. Then walk it in Test lab > Workflow lab.' }), ex.btn, copyBtn(function () { return pretty(json); }, 'Copy JSON')),
      area(pretty(json), Math.min(26, pretty(json).split('\n').length + 1), '', null, true), ex.box)));
    if (trig && trig.example) w.appendChild(section('What the trigger sends', null, area(pretty(trig.example), Math.min(14, pretty(trig.example).split('\n').length + 1), '', null, true)));
    w.appendChild(section('Every trigger and action of this tenant', M.lib.items.length, simpleTable(['Kind', 'Name', 'ID', 'What it does', 'Fields it needs'], M.lib.items.map(function (i) { return [i.kind, i.name, el('code', { text: i.id }), i.description.length > 110 ? i.description.slice(0, 110) + '…' : i.description, i.fields.filter(function (f) { return f.required; }).map(function (f) { return f.name; }).join(', ')]; }))));
  }
  function makeRule(w) {
    var M = DV.make, R = M.rule;
    if (!M.rules) { w.appendChild(el('div', { className: 'progress' }, el('span', { className: 'spinner' }), 'Loading...')); api('/api/x/dev/rules').then(function (r) { M.rules = r.rules; renderXPage(); }).catch(function (e) { toast(errorText(e)); }); return; }
    if (!R.type) { R.type = M.rules[0].type; R.code = M.rules[0].code; }
    var cur = M.rules.filter(function (r) { return r.type === R.type; })[0];
    var sel = el('select', { className: 'input' }, [['cloud', 'Cloud rules (run in ISC, reviewed by SailPoint)'], ['connector', 'Connector rules (run on the Virtual Appliance)']].map(function (g) { return el('optgroup', { label: g[1] }, M.rules.filter(function (r) { return r.runs === g[0]; }).map(function (r) { return el('option', { value: r.type, text: r.name }); })); }));
    sel.value = R.type;
    sel.addEventListener('change', function () { R.type = sel.value; R.code = M.rules.filter(function (r) { return r.type === sel.value; })[0].code; R.findings = null; renderXPage(); });
    var code = area(R.code, 18, '', function (v) { R.code = v; });
    w.appendChild(el('section', { className: 'card' }, el('div', { className: 'grid', style: 'align-items:end' }, field('Rule type (' + M.rules.length + ')', sel), el('div', { className: 'muted', text: cur.purpose + ' Used by: ' + cur.usedBy.charAt(0).toLowerCase() + cur.usedBy.slice(1) + '.' }))));
    w.appendChild(section('What the rule receives and must return', cur.inputs.length, el('div', {}, simpleTable(['Name', 'Type', 'What it is'], cur.inputs.map(function (i) { return [el('code', { text: i[0] }), i[1], i[2]]; })), el('p', { style: 'margin:10px 0 0' }, el('b', { text: 'Returns: ' }), cur.returns))));
    var out = el('div');
    if (R.findings) R.findings.forEach(function (f) { out.appendChild(el('div', { className: 'lrow', style: 'justify-content:flex-start;align-items:flex-start' }, el('span', { className: 'cbadge ' + (f.level === 'Fix' ? 'bad' : 'warn'), text: f.level }), el('span', { text: (f.line ? 'Line ' + f.line + ': ' : '') + f.text }))); });
    w.appendChild(section('Starter code: change it, or paste your own rule to check it', null, el('div', {}, el('div', { className: 'bar', style: 'margin-bottom:8px' }, el('span', { className: 'muted', style: 'flex:1', text: 'The starter follows SailPoint\'s rule guide as of this version. Check the inputs against the guide for your connector before use.' }),
      el('button', { className: 'btn sm primary', onclick: function () { api('/api/x/dev/rule-check', 'POST', { type: R.type, code: R.code }).then(function (r) { R.findings = r.findings; renderXPage(); }).catch(function (e) { toast(errorText(e)); }); } }, icon('shield'), 'Check for common mistakes'), copyBtn(function () { return R.code; }, 'Copy code')), code, out)));
  }
  XPAGES.devmake = function (w) {
    xHead(w, 'plus', 'Builders', 'Put together a transform, an account create policy, a workflow or a rule from a form, and get the text to copy into ISC. IdentityScope stays read-only: it never creates anything in your tenant.');
    devTabs(w, DV.make, [['transform', 'Transform'], ['policy', 'Account create policy'], ['workflow', 'Workflow'], ['rule', 'Rule']]);
    ({ transform: makeTransform, policy: makePolicy, workflow: makeWorkflow, rule: makeRule })[DV.make.tab](w);
  };

  // ----- Explain this -----
  XPAGES.devexplain = function (w) {
    var E = DV.ex;
    xHead(w, 'eye', 'Explain this', 'Paste the JSON of any transform or workflow and read it in plain words, with a note on anything that looks broken. Useful when you inherit a tenant or review a change.');
    var out = el('div');
    var run = function () { out.textContent = ''; api('/api/x/dev/explain', 'POST', { text: E.text }).then(function (r) { out.appendChild(section(r.kind === 'transform' ? 'Transform' + (r.name ? ': ' + r.name : '') + (r.type ? ' (' + r.type + ')' : '') : 'Workflow' + (r.name ? ': ' + r.name : ''), (r.steps || r.nodes).length, explainedView(r))); }).catch(function (e) { out.appendChild(el('div', { className: 'error', text: errorText(e) })); }); };
    w.appendChild(el('section', { className: 'card' }, area(E.text, 12, 'Paste a transform ({ "name": ..., "type": ..., "attributes": ... }) or a workflow ({ "definition": { "start": ..., "steps": ... }, "trigger": ... })', function (v) { E.text = v; }),
      el('div', { className: 'bar', style: 'margin-top:8px' }, el('button', { className: 'btn primary', onclick: run }, icon('eye'), 'Explain'), el('span', { className: 'muted small', text: 'Worked out on this computer; nothing is sent to ISC.' }))));
    w.appendChild(out);
  };

  // ----- Testers -----
  // Writes a date the way a Java date pattern would, for the letters used most.
  function javaDate(d, p) {
    var pad = function (n, l) { return String(n).padStart(l, '0'); };
    var M = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'], D = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    var unknown = [];
    var out = p.replace(/'([^']*)'|([A-Za-z])\2*/g, function (m, lit, ch) {
      if (lit !== undefined) return lit === '' ? "'" : lit;
      var n = m.length;
      switch (ch) {
        case 'y': return n === 2 ? pad(d.getUTCFullYear() % 100, 2) : pad(d.getUTCFullYear(), n);
        case 'M': return n >= 4 ? M[d.getUTCMonth()] : n === 3 ? M[d.getUTCMonth()].slice(0, 3) : pad(d.getUTCMonth() + 1, n);
        case 'd': return pad(d.getUTCDate(), n);
        case 'H': return pad(d.getUTCHours(), n);
        case 'h': return pad(d.getUTCHours() % 12 || 12, n);
        case 'm': return pad(d.getUTCMinutes(), n);
        case 's': return pad(d.getUTCSeconds(), n);
        case 'S': return pad(d.getUTCMilliseconds(), 3).slice(0, n);
        case 'a': return d.getUTCHours() < 12 ? 'AM' : 'PM';
        case 'E': return n >= 4 ? D[d.getUTCDay()] : D[d.getUTCDay()].slice(0, 3);
        case 'Z': return '+0000';
        case 'X': return 'Z';
        case 'z': return 'UTC';
        default: unknown.push(ch); return m;
      }
    });
    return { text: out, unknown: unknown };
  }
  XPAGES.devtry = function (w) {
    var T = DV.tryit;
    xHead(w, 'sliders', 'Testers', 'Try a regular expression, a date pattern or a search query on sample values before you put it in a transform, a rule or a report.');
    devTabs(w, T, [['regex', 'Regular expression'], ['date', 'Date pattern'], ['search', 'Search query']]);
    var again = function () { clearTimeout(T.t); T.t = setTimeout(renderXPage, 500); };
    if (T.tab === 'regex') {
      var res = el('div');
      var re = null, err = '';
      try { re = new RegExp(T.re, T.flags.replace(/[^gimsu]/g, '')); } catch (e) { err = e.message; }
      if (err) res.appendChild(el('div', { className: 'error', text: err }));
      else res.appendChild(simpleTable(['Sample', 'Matches', 'What matched', 'Groups'], T.samples.split('\n').filter(function (s) { return s !== ''; }).map(function (s) { re.lastIndex = 0; var m = re.exec(s); return [s, el('span', { className: 'cbadge ' + (m ? 'ok' : 'bad'), text: m ? 'yes' : 'no' }), m ? m[0] : '', m ? m.slice(1).map(function (g, i) { return (i + 1) + ': ' + g; }).join('   ') : '']; })));
      w.appendChild(el('section', { className: 'card' }, el('div', { className: 'grid', style: 'align-items:end' }, field('Regular expression', textIn(T, 're', '^[a-z]+$', again)), field('Flags (i = ignore case)', textIn(T, 'flags', '', again))), el('div', { style: 'margin-top:10px' }, field('Samples, one per line', area(T.samples, 5, '', function (v) { T.samples = v; again(); })))));
      w.appendChild(section('Result', null, el('div', {}, res, el('p', { className: 'muted small', style: 'margin:10px 0 0', text: 'Tested with the browser\'s engine. ISC transforms and rules use Java, which reads almost all patterns the same way; possessive quantifiers (a*+) and some named classes are Java-only.' }))));
    } else if (T.tab === 'date') {
      var when = T.date ? new Date(T.date) : new Date();
      var good = !isNaN(when.getTime());
      var r = good ? javaDate(when, T.pattern) : null;
      w.appendChild(el('section', { className: 'card' }, el('div', { className: 'grid', style: 'align-items:end' }, field('Date pattern (as in dateFormat)', textIn(T, 'pattern', "yyyy-MM-dd'T'HH:mm:ss", again)), field('A date to try (empty = now)', textIn(T, 'date', '2026-03-09T14:05:00Z', again)))));
      w.appendChild(section('Result', null, el('div', {}, good ? el('div', { style: 'font-size:20px;font-weight:700', text: r.text }) : el('div', { className: 'error', text: 'That date could not be read. Write it like 2026-03-09T14:05:00Z.' }),
        r && r.unknown.length ? el('div', { className: 'note', text: 'Not worked out here: the letter' + (r.unknown.length > 1 ? 's ' : ' ') + r.unknown.join(', ') + '. Java knows more pattern letters than this tester.' }) : null,
        simpleTable(['Letters', 'Meaning', 'Example'], [['yyyy', 'year', '2026'], ['MM', 'month as a number', '03'], ['MMM / MMMM', 'month as a word', 'Mar / March'], ['dd', 'day of the month', '09'], ['HH', 'hour, 0 to 23', '14'], ['hh a', 'hour, 1 to 12, with AM or PM', '02 PM'], ['mm', 'minute (lower case; MM is the month)', '05'], ['ss', 'second', '00'], ['SSS', 'milliseconds', '000'], ["'T'", 'text in single quotes is copied as it is', 'T'], ['ISO8601', 'in dateFormat: the whole ISO form, not a pattern', '2026-03-09T14:05:00.000Z']]),
        el('p', { className: 'muted small', style: 'margin:10px 0 0', text: 'Shown in UTC. A frequent mistake: "mm" means minutes and "MM" months; "YYYY" (upper case) is the week-based year and gives the wrong year around New Year.' }))));
    } else {
      var box = el('div');
      if (T.busy) box.appendChild(el('div', { className: 'progress' }, el('span', { className: 'spinner' }), 'Asking ISC...'));
      else if (T.error) box.appendChild(el('div', { className: 'error', text: T.error }));
      else if (T.res) box.appendChild(el('div', {}, el('div', { style: 'font-size:20px;font-weight:700', text: T.res.count === null ? 'ISC gave no count' : fmtNum(T.res.count) + ' found' }), T.res.first.length ? el('p', { className: 'muted', text: 'First: ' + T.res.first.join(', ') }) : null));
      w.appendChild(el('section', { className: 'card' }, el('div', { className: 'grid', style: 'align-items:end;grid-template-columns:1fr 3fr auto' }, field('Search in', selectIn(T, 'index', [['identities', 'Identities'], ['accounts', 'Accounts'], ['roles', 'Roles'], ['accessprofiles', 'Access profiles'], ['entitlements', 'Entitlements'], ['events', 'Events'], ['accountactivities', 'Account activities']], function () {})), field('Query', textIn(T, 'query', 'attributes.department:Finance AND NOT inactive:true')),
        el('button', { className: 'btn primary', onclick: function () { T.busy = true; T.error = ''; T.res = null; renderXPage(); api('/api/x/dev/search', 'POST', { index: T.index, query: T.query }).then(function (r) { T.res = r; }).catch(function (e) { T.error = errorText(e); }).then(function () { T.busy = false; renderXPage(); }); } }, icon('play'), 'Count')),
        el('p', { className: 'muted small', style: 'margin:10px 0 0', text: 'Runs the query in your tenant (a read) and shows how many it finds. Use it to check a filter for a workflow trigger, a role rule or a report before relying on it.' })));
      w.appendChild(section('Result', null, box));
    }
  };
