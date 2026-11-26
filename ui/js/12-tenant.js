  // ---------- tenant ----------
  state.tn = { tab: 'overview', data: {}, days: 1, filter: '' };
  function renderTenant() {
    var T = state.tn;
    var outer = $('tenant-page');
    outer.textContent = '';
    var w = el('div', { className: 'wrap', style: 'max-width:1240px' });
    outer.appendChild(w);
    w.appendChild(el('div', { className: 'rhead', style: 'margin-bottom:4px' }, el('span', { className: 'cat-ico', style: 'color:#0f766e;background:#e0f4f1' }, icon('db')),
      el('div', {}, el('h2', { text: 'Tenant' }), el('p', { className: 'desc', text: 'The size and health of the setup behind the identities: Virtual Appliances, workflows, transforms and API credentials. Read-only.' }))));
    var tabs = el('div', { className: 'tabs' });
    [['overview', 'Overview', 'grid'], ['clusters', 'Virtual Appliances', 'db'], ['workflows', 'Workflows', 'lifecycle'], ['transforms', 'Transforms', 'code'], ['credentials', 'API credentials', 'shield'], ['compare', 'Compare tenants', 'cols'], ['tlab', 'Transform lab', 'sliders'], ['wlab', 'Workflow lab', 'play'], ['cmap', 'Credential map', 'eye']].forEach(function (t) {
      tabs.appendChild(el('button', { className: 'tab' + (T.tab === t[0] ? ' active' : ''), onclick: function () { T.tab = t[0]; renderTenant(); } }, icon(t[2]), t[1]));
    });
    w.appendChild(tabs);
    if (T.tab === 'compare') { renderCompare2(w); return; }
    if (T.tab === 'credentials') { renderCredentials(w); return; }
    if (T.tab === 'tlab') { renderTransformLab(w); return; }
    if (T.tab === 'wlab') { renderWorkflowLab(w); return; }
    if (T.tab === 'cmap') { renderCredentialMap(w); return; }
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


  // ---------- API credentials ----------
  state.cr = { expiringDays: 30, unusedDays: 90, only: 'attention', q: '' };
  function credFlagClass(f) { return /^Expired|^Owner|^Expires (today|in [0-9] )/.test(f) ? 'lose' : /^Expires|^Never expires|^Not used|^Never used|^Can change|^All of/.test(f) ? 'off' : 'keep-other'; }
  function renderCredentials(w) {
    var C = state.cr;
    var exp = el('select', { className: 'input', style: 'width:auto', 'aria-label': 'Expiring within' }, [7, 14, 30, 60, 90].map(function (n) { return el('option', { value: String(n), text: 'Expiring within ' + n + ' days' }); }));
    exp.value = String(C.expiringDays);
    exp.addEventListener('change', function () { C.expiringDays = Number(exp.value); });
    var un = el('select', { className: 'input', style: 'width:auto', 'aria-label': 'Unused for' }, [30, 60, 90, 180, 365].map(function (n) { return el('option', { value: String(n), text: 'Unused for ' + n + '+ days' }); }));
    un.value = String(C.unusedDays);
    un.addEventListener('change', function () { C.unusedDays = Number(un.value); });
    w.appendChild(el('div', { className: 'bar', style: 'margin-bottom:14px' }, el('span', { className: 'muted', style: 'flex:1', text: 'Personal access tokens and API clients: when they expire, when they were last used, whether their owner is still here, and how much they can do. Secrets are never read.' }), exp, un,
      el('button', { className: 'btn primary', disabled: !!C.busy, onclick: function () { runJobInto(C, '/api/credentials/run', { expiringDays: C.expiringDays, unusedDays: C.unusedDays }, renderTenant); } }, icon('play'), C.data ? 'Read again' : 'Read credentials')));
    if (C.busy) { w.appendChild(busyBox(C.busy)); return; }
    if (C.error) { w.appendChild(el('div', { className: 'error', text: C.error })); return; }
    var d = C.data;
    if (!d) return;
    d.notes.forEach(function (n) { w.appendChild(el('div', { className: 'note', text: n })); });
    if (d.thisConnection) {
      var dd = d.thisConnection.daysToExpiry;
      w.appendChild(el('div', { className: 'banner ' + (dd !== null && dd <= 14 ? 'bad' : 'ok') }, el('b', { text: 'The token IdentityScope uses (' + d.thisConnection.name + ')' }),
        el('span', { text: d.thisConnection.expires === null ? 'never expires' : dd < 0 ? 'expired ' + (-dd) + ' days ago' : 'expires ' + d.thisConnection.expires.slice(0, 10) + ' (in ' + dd + ' day' + (dd === 1 ? '' : 's') + ')' })));
    }
    var T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' },
      el('div', { className: 'bigstat' }, el('b', { text: fmtNum(T.tokens) }), el('span', { text: 'personal access tokens' })),
      el('div', { className: 'bigstat' }, el('b', { text: fmtNum(T.clients) }), el('span', { text: 'API clients' })),
      el('div', { className: 'bigstat' + (T.expiringSoon ? ' lose' : '') }, el('b', { text: fmtNum(T.expiringSoon) }), el('span', { text: 'expire within ' + d.expiringDays + ' days' })),
      el('div', { className: 'bigstat' + (T.ownerLeft ? ' lose' : '') }, el('b', { text: fmtNum(T.ownerLeft) }), el('span', { text: 'active, owner has left' })),
      el('div', { className: 'bigstat' }, el('b', { text: fmtNum(T.neverExpire) }), el('span', { text: 'tokens that never expire' })),
      el('div', { className: 'bigstat' }, el('b', { text: fmtNum(T.unused) }), el('span', { text: 'unused ' + d.unusedDays + '+ days' })),
      el('div', { className: 'bigstat' }, el('b', { text: fmtNum(T.expired) }), el('span', { text: 'already expired' }))));
    var only = el('select', { className: 'input', style: 'width:auto', 'aria-label': 'Show' }, [['attention', 'Needing attention'], ['all', 'All'], ['tokens', 'Personal access tokens'], ['clients', 'API clients']].map(function (o) { return el('option', { value: o[0], text: o[1] }); }));
    only.value = C.only;
    var f = el('input', { className: 'input', placeholder: 'Filter by name or owner...', value: C.q, style: 'max-width:260px', 'aria-label': 'Filter by name or owner' });
    var box = el('div');
    var draw = function () {
      var q = C.q.toLowerCase();
      var list = d.credentials.filter(function (c) {
        if (C.only === 'attention' && !c.flags.length) return false;
        if (C.only === 'tokens' && c.kind !== 'Personal access token') return false;
        if (C.only === 'clients' && c.kind !== 'API client') return false;
        return !q || (c.name + ' ' + (c.owner || '')).toLowerCase().indexOf(q) >= 0;
      });
      box.textContent = '';
      box.appendChild(list.length ? simpleTable(['Type', 'Name', 'Owner', 'Expires', 'Last used', 'Scopes', 'Needs attention'], list.map(function (c) {
        return [c.kind === 'API client' ? 'API client' : 'Token',
          el('span', {}, c.name, c.thisConnection ? el('span', { className: 'chg gain', style: 'margin-left:6px', text: 'used by IdentityScope' }) : null, c.managed ? el('span', { className: 'chg keep-other', style: 'margin-left:6px', text: 'managed by SailPoint' }) : null),
          c.owner ? c.owner + (c.ownerStatus && c.ownerStatus !== 'active' ? ' (' + c.ownerStatus + ')' : '') : null,
          el('span', { style: 'white-space:nowrap', text: c.kind === 'API client' ? 'does not expire' : c.expires === null ? 'never' : c.expires.slice(0, 10) }),
          el('span', { style: 'white-space:nowrap', text: c.lastUsed ? c.lastUsed.slice(0, 10) : 'never' }),
          el('span', { className: 'small', text: c.scopes.length ? c.scopes.join(' ') : 'all of the owner\u2019s rights' }),
          el('span', {}, c.flags.map(function (x) { return el('span', { className: 'chg ' + credFlagClass(x), style: 'margin:0 4px 2px 0;display:inline-block', text: x }); }))];
      })) : el('p', { className: 'muted', text: C.only === 'attention' ? 'Nothing needs attention.' : 'None.' }));
    };
    only.addEventListener('change', function () { C.only = only.value; draw(); });
    f.addEventListener('input', function () { C.q = f.value; draw(); });
    w.appendChild(section('Credentials', d.credentials.length, el('div', {}, el('div', { className: 'bar', style: 'margin-bottom:10px' }, only, f, el('span', { style: 'flex:1' }), downloads(C.job)), box)));
    draw();
    w.appendChild(el('p', { className: 'muted small', text: 'API clients have no expiry date in ISC; their secret can be rotated. "Last used" is updated by SailPoint about once a day. Tokens managed by SailPoint (for example for workflows) are not flagged for never expiring.' }));
  }
