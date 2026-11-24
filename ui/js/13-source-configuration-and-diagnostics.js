  // ---------- source configuration and diagnostics (used by the source page) ----------
  function openInIsc(path, unverified) {
    if (!state.consoleUrl) return null;
    return el('a', { className: 'btn sm', href: state.consoleUrl + path, target: '_blank', rel: 'noopener', title: unverified ? 'Opens the ISC admin console. If the page is not found, tell us the right address.' : 'Opens the ISC admin console' }, icon('eye'), 'Open in ISC');
  }
  function sourceConfigCard(id) {
    var pre = el('pre', { className: 'json' });
    var det = el('details', { className: 'adv' }, el('summary', { text: 'Configuration (secrets hidden)' }), el('div', { className: 'bar', style: 'margin:10px 0' },
      el('button', { className: 'btn sm', onclick: function () { navigator.clipboard.writeText(pre.textContent).then(function () { toast('Copied'); }); } }, icon('copy'), 'Copy')), pre);
    det.addEventListener('toggle', function () {
      if (!det.open || pre.textContent) return;
      pre.textContent = 'Loading...';
      api('/api/sources/' + id + '/config').then(function (r) { pre.textContent = JSON.stringify(r.config, null, 2); }).catch(function (e) { pre.textContent = errorText(e); });
    });
    return el('section', { className: 'card' }, det);
  }
  function diagnosticsCard(s) {
    var card = el('section', { className: 'card' }, el('div', { className: 'card-h' }, el('h3', {}, icon('pulse'), 'Connector diagnostics'), el('span', { className: 'pill ' + (state.diagnostics ? 'on' : 'off'), text: state.diagnostics ? 'on' : 'off' })));
    if (!state.diagnostics) {
      card.appendChild(el('p', { className: 'muted', style: 'margin-top:0', text: 'Test connection, ping cluster and peek change nothing in ISC or in the application, but they make the Virtual Appliance contact the application, and peek shows live data from it. They are off unless you turn them on. Every use is written to logs/diagnostics.log.' }));
      card.appendChild(el('button', { className: 'btn', onclick: function () {
        if (!confirm('Turn on connector diagnostics on this computer? Each action still asks before it runs.')) return;
        api('/api/settings/diagnostics', 'PUT', { enabled: true }).then(function (r) { state.diagnostics = r.diagnostics; renderLookup(); });
      } }, 'Turn on diagnostics'));
      return card;
    }
    var out = el('div', { style: 'margin-top:12px' });
    var run = function (action, extra) {
      var label = { test: 'Test the connection to', ping: 'Ping the VA cluster of', peek: 'Read live objects from' }[action];
      if (!confirm(label + ' "' + s.name + '"?')) return;
      out.textContent = '';
      out.appendChild(el('div', { className: 'progress' }, el('span', { className: 'spinner' }), 'Waiting for the Virtual Appliance...'));
      api('/api/sources/' + s.id + '/diagnostics', 'POST', Object.assign({ action: action, confirm: true }, extra || {})).then(function (r) {
        out.textContent = '';
        var res = r.result || {};
        if (action === 'peek') {
          var objs = res.resourceObjects || [];
          out.appendChild(el('div', { className: 'muted small', text: objs.length + ' object(s) in ' + (res.elapsedMillis || '?') + ' ms. Shown here only, not saved.' }));
          objs.forEach(function (o) {
            var attrs = o.attributes || {};
            out.appendChild(el('details', { className: 'adv', style: 'margin-top:8px' }, el('summary', { text: (o.name || o.identity || '?') + (o.identity && o.identity !== o.name ? '  (' + o.identity + ')' : '') }),
              simpleTable(['Attribute', 'Value'], Object.keys(attrs).sort().map(function (k) { var v = attrs[k]; return [k, typeof v === 'object' ? JSON.stringify(v) : String(v)]; }))));
          });
        } else {
          var good = /success/i.test(res.status || '');
          out.appendChild(el('div', { className: good ? 'success' : 'error', text: (good ? 'Succeeded' : 'Result: ' + (res.status || 'unknown')) + (res.elapsedMillis ? ' in ' + res.elapsedMillis + ' ms' : '') + '.' }));
          if (res.details && Object.keys(res.details).length) out.appendChild(el('pre', { className: 'json', text: JSON.stringify(res.details, null, 2) }));
        }
      }).catch(function (e) { out.textContent = ''; out.appendChild(el('div', { className: 'error', text: errorText(e) })); });
    };
    var objType = el('select', { className: 'input', style: 'width:auto' }, el('option', { value: 'account', text: 'accounts' }), el('option', { value: 'group', text: 'groups' }));
    var count = el('select', { className: 'input', style: 'width:auto' }, [5, 10, 25].map(function (n) { return el('option', { value: String(n), text: String(n) }); }));
    count.value = '10';
    card.appendChild(el('div', { className: 'bar' },
      el('button', { className: 'btn', onclick: function () { run('test'); } }, 'Test connection'),
      el('button', { className: 'btn', onclick: function () { run('ping'); } }, 'Ping VA cluster'),
      el('span', { className: 'muted', style: 'margin-left:10px', text: 'Peek' }), count, objType,
      el('button', { className: 'btn', onclick: function () { run('peek', { objectType: objType.value, maxCount: Number(count.value) }); } }, 'Peek live objects'),
      el('span', { style: 'flex:1' }),
      el('button', { className: 'btn ghost sm', onclick: function () { api('/api/settings/diagnostics', 'PUT', { enabled: false }).then(function (r) { state.diagnostics = r.diagnostics; renderLookup(); }); } }, 'Turn off')));
    card.appendChild(out);
    return card;
  }

