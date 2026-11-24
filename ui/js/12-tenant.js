  // ---------- tenant ----------
  state.tn = { tab: 'overview', data: {}, days: 1, filter: '' };
  function renderTenant() {
    var T = state.tn;
    var outer = $('tenant-page');
    outer.textContent = '';
    var w = el('div', { className: 'wrap', style: 'max-width:1240px' });
    outer.appendChild(w);
    w.appendChild(el('div', { className: 'rhead', style: 'margin-bottom:4px' }, el('span', { className: 'cat-ico', style: 'color:#0f766e;background:#e0f4f1' }, icon('db')),
      el('div', {}, el('h2', { text: 'Tenant' }), el('p', { className: 'desc', text: 'The size and health of the setup behind the identities: Virtual Appliances, workflows and transforms. Read-only.' }))));
    var tabs = el('div', { className: 'tabs' });
    [['overview', 'Overview', 'grid'], ['clusters', 'Virtual Appliances', 'db'], ['workflows', 'Workflows', 'lifecycle'], ['transforms', 'Transforms', 'code'], ['compare', 'Compare tenants', 'cols']].forEach(function (t) {
      tabs.appendChild(el('button', { className: 'tab' + (T.tab === t[0] ? ' active' : ''), onclick: function () { T.tab = t[0]; renderTenant(); } }, icon(t[2]), t[1]));
    });
    w.appendChild(tabs);
    if (T.tab === 'compare') { renderCompare2(w); return; }
    var key = T.tab + (T.tab === 'workflows' ? ':' + T.days : '');
    var d = T.data[key];
    var reload = el('button', { className: 'btn sm', onclick: function () { delete T.data[key]; renderTenant(); } }, icon('lifecycle'), 'Reload');
    if (!d) {
      w.appendChild(el('div', { className: 'progress' }, el('span', { className: 'spinner' }), 'Reading from your tenant...'));
      T.data[key] = { loading: true };
      api('/api/tenant/' + T.tab + (T.tab === 'workflows' ? '?days=' + T.days : '')).then(function (r) { T.data[key] = r; }, function (e) { T.data[key] = { error: errorText(e) }; }).then(function () { if (!$('tenant-page').classList.contains('hidden')) renderTenant(); });
      return;
    }
    if (d.loading) { w.appendChild(el('div', { className: 'progress' }, el('span', { className: 'spinner' }), 'Reading from your tenant...')); return; }
    if (d.error) { w.appendChild(el('div', { className: 'error', text: d.error })); w.appendChild(reload); return; }
    (d.notes || []).forEach(function (n) { w.appendChild(el('div', { className: 'note', text: n })); });
    if (T.tab === 'overview') {
      w.appendChild(el('div', { className: 'bigstats' }, d.counts.map(function (c) { return el('div', { className: 'bigstat' }, el('b', { text: c.count === null ? '—' : fmtNum(c.count) }), el('span', { text: c.label })); })));
      w.appendChild(el('div', { className: 'bar' }, reload, el('span', { className: 'muted small', text: 'A dash means the current sign-in or token cannot read that number.' })));
      var gl = el('div', { style: 'margin-top:18px' });
      w.appendChild(gl);
      glance(gl);
    } else if (T.tab === 'clusters') {
      var bad = d.clusters.filter(function (c) { return !c.healthy; }).length;
      w.appendChild(el('div', { className: 'banner ' + (bad ? 'bad' : 'ok') }, el('b', { text: bad ? bad + ' cluster' + (bad > 1 ? 's' : '') + ' need attention' : 'All clusters normal' }), el('span', { text: d.clusters.length + ' clusters' }), el('span', { style: 'flex:1' }), reload));
      d.clusters.forEach(function (c) {
        w.appendChild(section(c.name, c.clients.length, el('div', {},
          el('div', { className: 'kv', style: 'margin-bottom:10px' }, el('span', {}, el('span', { className: 'chg ' + (c.healthy ? 'gain' : 'lose'), text: c.status || (c.healthy ? 'NORMAL' : '?') })), c.type ? el('span', { text: 'Type: ' + c.type }) : null, c.alert ? el('span', { text: 'Alert: ' + c.alert }) : null, c.operational === false ? el('span', { text: 'Not operational' }) : null),
          simpleTable(['Appliance', 'Status', 'Last seen', 'Version', 'IP address'], c.clients.map(function (v) {
            return [v.name, el('span', { className: 'chg ' + (v.healthy ? 'gain' : 'lose'), text: v.status || '?' }), v.sinceLastSeen ? v.sinceLastSeen + ' ago' : when(v.lastSeen), v.version, v.ip];
          })))));
      });
    } else if (T.tab === 'workflows') {
      var daysSel = el('select', { className: 'input', style: 'width:auto' }, [1, 7, 30].map(function (n) { return el('option', { value: String(n), text: 'Last ' + (n === 1 ? 'day' : n + ' days') }); }));
      daysSel.value = String(T.days);
      daysSel.addEventListener('change', function () { T.days = Number(daysSel.value); renderTenant(); });
      w.appendChild(el('div', { className: 'banner ' + (d.failed.length ? 'bad' : 'ok') }, el('b', { text: d.failed.length ? d.failed.length + ' failed run' + (d.failed.length > 1 ? 's' : '') : 'No failed runs' }), daysSel, el('span', { style: 'flex:1' }), reload));
      if (d.failed.length) w.appendChild(section('Failed runs', d.failed.length, simpleTable(['Workflow', 'Started', 'Status', 'Run ID'], d.failed.map(function (r) { return [r.workflow, when(r.started), el('span', { className: 'chg lose', text: r.status }), r.id]; }))));
      w.appendChild(section('Workflows', d.workflows.length, simpleTable(['Workflow', 'Enabled', 'Trigger', 'Owner', 'Runs in period', 'Failed in period', 'Last run', 'All-time failures'], d.workflows.map(function (x) {
        return [x.name, yesNo(x.enabled), x.trigger, x.owner, x.enabled ? x.runsRecently : null, x.failedRecently ? el('span', { className: 'chg lose', text: String(x.failedRecently) }) : (x.enabled ? 0 : null), x.lastRun ? (x.lastRun.status + ', ' + ago(x.lastRun.started)) : null, x.failureCount];
      }))));
    } else {
      var f = el('input', { className: 'input', placeholder: 'Filter transforms...', value: T.filter, style: 'max-width:300px' });
      var box = el('div');
      var draw = function () {
        var q = T.filter.toLowerCase();
        var list = d.transforms.filter(function (x) { return !q || (x.name + ' ' + (x.type || '')).toLowerCase().indexOf(q) >= 0; });
        box.textContent = '';
        box.appendChild(simpleTable(['Transform', 'Type', 'Used by identity profiles', 'Used by transforms'], list.map(function (x) {
          var unused = !x.usedByProfiles.length && !x.usedByTransforms.length;
          return [x.name, x.type, unused ? el('span', { className: 'chg keep-other', text: 'not referenced' }) : x.usedByProfiles.join(', ') || null, x.usedByTransforms.join(', ') || null];
        })));
      };
      f.addEventListener('input', function () { T.filter = f.value; draw(); });
      var unusedN = d.transforms.filter(function (x) { return !x.usedByProfiles.length && !x.usedByTransforms.length; }).length;
      w.appendChild(section('Transforms', d.transforms.length, el('div', {}, el('div', { className: 'bar', style: 'margin-bottom:10px' }, f, el('span', { className: 'muted small', text: unusedN + ' not referenced by an identity profile or another transform' }), el('span', { style: 'flex:1' }), reload), box)));
      draw();
    }
  }

