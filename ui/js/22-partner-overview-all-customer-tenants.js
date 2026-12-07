  // ---------- partner overview: all customer tenants ----------
  state.pt = { only: false, form: null, sel: null };
  var ST_WORD = { ok: 'OK', warn: 'Attention', bad: 'Problem', error: 'Could not check', off: 'Off' };
  var ST_CLS = { ok: 'ok', warn: 'warn', bad: 'bad', error: 'err', off: 'off' };
  function showPartner() {
    state.page = 'partner';
    $('connect').classList.add('hidden');
    $('app').classList.add('hidden');
    hideAllPages();
    markSection(null);
    $('partner').classList.remove('hidden');
    $('btn-help').classList.remove('hidden');
    renderPartner();
  }
  function hidePartner() { $('partner').classList.add('hidden'); }
  function loadPartner() {
    return api('/api/tenants').then(function (d) { state.pt.data = d; state.pt.count = d.tenants.length; $('btn-partner-nav').classList.toggle('hidden', $('nav').classList.contains('hidden')); return d; });
  }
  function renderPartner() {
    var P = state.pt;
    var outer = $('partner');
    outer.textContent = '';
    var w = el('div', { className: 'wrap', style: 'max-width:1500px' });
    outer.appendChild(w);
    var back = $('nav').classList.contains('hidden')
      ? el('button', { className: 'btn', onclick: function () { hidePartner(); api('/api/state').then(showConnect); } }, icon('logout'), 'Back to sign-in')
      : el('button', { className: 'btn', onclick: function () { hidePartner(); showPage('home'); } }, 'Back to ' + ($('tenant').textContent || 'the tenant'));
    pageHead(w, 'db', '#0e7c66', '#e3f5f0', 'All tenants', 'The instant check of all your tenants in one place: sandbox, QA and production of one company, or the tenants of every customer a partner looks after. Read-only: each tenant uses its own credentials, kept for this session unless you choose to save them on this computer.', back);
    if (!P.data) { w.appendChild(el('div', { className: 'progress' }, el('span', { className: 'spinner' }), 'Loading...')); loadPartner().then(renderPartner).catch(function (e) { w.appendChild(el('div', { className: 'error', text: errorText(e) })); }); return; }
    var d = P.data;
    var R = state.ptRun;
    var runBtn = el('button', { className: 'btn primary', disabled: !!R.busy || !d.tenants.length, onclick: function () { partnerRun({}); } }, icon('play'), d.lastRun ? 'Check all again' : 'Check all tenants');
    var only = el('input', { type: 'checkbox', checked: P.only });
    only.addEventListener('change', function () { P.only = only.checked; renderPartner(); });
    w.appendChild(el('div', { className: 'bar', style: 'margin-bottom:14px' },
      el('button', { className: 'btn', onclick: function () { P.form = { isNew: true }; renderPartner(); } }, icon('plus'), 'Add a tenant'),
      d.savedSecrets ? (function () {
        var b = el('button', { className: 'btn ghost', title: 'Removes every secret saved on this computer', onclick: function () {
          b.replaceWith(el('span', { className: 'inline' }, el('span', { text: 'Remove all ' + d.savedSecrets + ' saved secrets from this computer (tenants, the tenant for scheduled runs, mail password, chat addresses)? Scheduled runs stop until you save them again.' }),
            el('button', { className: 'btn sm', onclick: function () { api('/api/secrets/forget', 'POST', {}).then(function (r) { P.data = null; toast(r.removed + ' saved secrets removed'); renderPartner(); }).catch(function (e) { toast(errorText(e)); }); } }, 'Yes, remove all'),
            el('button', { className: 'btn sm ghost', onclick: function () { renderPartner(); } }, 'No')));
        } }, icon('trash'), 'Forget all saved secrets (' + d.savedSecrets + ')');
        return b;
      })() : null,
      el('label', { className: 'inline small' }, only, 'Only tenants that need attention'),
      el('span', { style: 'flex:1' }),
      el('button', { className: 'btn', 'aria-expanded': String(!!P.pick), onclick: function () { P.pick = P.pick ? null : d.checks.map(function (c) { return c.id; }); renderPartner(); } }, icon('cols'), 'Checks (' + d.checks.length + ' of ' + (d.allChecks || d.checks).length + ')'), runBtn));
    if (P.pick) {
      var boxes = el('div', { style: 'display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:6px 18px;margin:10px 0' });
      (d.allChecks || []).forEach(function (c) {
        var cb = el('input', { type: 'checkbox', checked: P.pick.indexOf(c.id) >= 0 });
        cb.addEventListener('change', function () { P.pick = cb.checked ? P.pick.concat([c.id]) : P.pick.filter(function (x) { return x !== c.id; }); });
        boxes.appendChild(el('label', { className: 'inline small' }, cb, c.label, c.quick ? null : el('span', { className: 'muted', text: ' (reads every identity or account; slow on large tenants)' })));
      });
      var savePick = function (ids) {
        api('/api/tenants/checks', 'PUT', { ids: ids }).then(function () { P.pick = null; P.data = null; renderPartner(); }, function (e) { toast(errorText(e)); });
      };
      w.appendChild(el('div', { className: 'card', style: 'padding:14px 16px' },
        el('b', { text: 'Checks on this page' }),
        el('p', { className: 'muted small', style: 'margin:4px 0 0', text: 'The quick checks show whether each tenant is running. The others stay on each tenant\u2019s own Instant check; tick one here only if you want it across all tenants. This also applies to the scheduled All tenants summary.' }),
        boxes,
        el('div', { className: 'bar' }, el('button', { className: 'btn primary', onclick: function () { savePick(P.pick); } }, 'Save'),
          el('button', { className: 'btn', onclick: function () { savePick((d.allChecks || []).filter(function (c) { return c.quick; }).map(function (c) { return c.id; })); } }, 'Back to the quick checks'),
          el('button', { className: 'btn', onclick: function () { P.pick = null; renderPartner(); } }, 'Cancel'))));
    }
    if (P.form) w.appendChild(partnerForm(P));
    if (R.busy) w.appendChild(busyBox(R.busy));
    if (R.error) w.appendChild(el('div', { className: 'error', text: R.error }));
    if (!d.tenants.length) {
      w.appendChild(el('div', { className: 'empty' }, el('b', { text: 'No tenants yet' }), 'Add each tenant (your sandbox, QA and production, or each customer) with a read-only personal access token or API client from that tenant. Then check all of them with one click, or schedule "All tenants" daily for one summary by email or Teams.'));
      return;
    }
    var run = P.data.lastRun;
    var byId = {};
    if (run) run.results.forEach(function (r) { byId[r.id] = r; });
    var known = {};
    d.lastKnown.forEach(function (k) { known[k.id] = k; });
    if (run) w.appendChild(el('div', { className: 'banner ' + (/problem/.test(run.headline) ? 'bad' : /look at/.test(run.headline) ? 'warn' : 'ok') }, el('b', { text: run.headline }), el('span', { className: 'muted', text: 'checked ' + fmtWhen(run.at) }), el('span', { style: 'flex:1' }), R.job && R.data ? downloads(R.job) : null));
    else w.appendChild(note('Showing the last results kept on this computer. Check all tenants for fresh numbers.'));
    var order = { error: 0, bad: 1, warn: 2, ok: 3, off: 4, none: 5 };
    var rows = d.tenants.map(function (t) {
      var r = byId[t.id];
      var k = known[t.id] || { status: {}, values: {} };
      var overall = r ? r.status : worstOf(d.checks.map(function (c) { return k.status[c.id]; }).filter(Boolean));
      return { t: t, r: r, k: k, overall: overall || 'none' };
    }).filter(function (x) { return !P.only || x.overall === 'warn' || x.overall === 'bad' || x.overall === 'error'; })
      .sort(function (a, b) { return order[a.overall] - order[b.overall] || a.t.name.localeCompare(b.t.name); });
    var table = el('table', { className: 'grid-table ptable' });
    var head = el('tr', {}, el('th', { text: 'Tenant' }), el('th', { text: 'Overall' }), d.checks.map(function (c) { return el('th', { className: 'pcol', title: c.label, text: c.label }); }), el('th', {}, el('span', { className: 'sr-only', text: 'Actions' })));
    table.appendChild(el('thead', {}, head));
    var body = el('tbody');
    rows.forEach(function (x) {
      var t = x.t;
      var tr = el('tr', { className: P.sel && P.sel.id === t.id ? 'sel' : '' });
      tr.appendChild(el('td', {}, el('b', { text: t.name }), el('div', { className: 'muted small', text: new URL(t.baseUrl).host }), t.hasSecret ? el('div', { className: 'small ' + (t.saved ? 'muted' : 'sessiontag'), text: t.saved ? 'Saved on this computer' : 'This session only' }) : el('div', { className: 'error small', text: 'No secret: edit and enter it' }), tokenNote(x.r)));
      tr.appendChild(el('td', {}, x.overall === 'none' ? el('span', { className: 'muted small', text: 'Not checked yet' }) : el('span', { className: 'pstat ' + ST_CLS[x.overall], text: x.r && x.r.error ? 'Could not check' : ST_WORD[x.overall] })));
      if (x.r && x.r.error) {
        tr.appendChild(el('td', { colSpan: String(d.checks.length), className: 'small' }, el('span', { className: 'error', style: 'display:inline-block;margin:0', text: x.r.error })));
      } else d.checks.forEach(function (c) {
        var res = x.r ? x.r.results.filter(function (y) { return y.id === c.id; })[0] : null;
        var st = res ? res.status : x.k.status[c.id];
        var v = res ? res.value : x.k.values[c.id];
        var cell = el('td', { className: 'pcell' });
        if (st && st !== 'off') {
          var b = el('button', { className: 'pval ' + ST_CLS[st], title: c.label + ': ' + (res ? res.summary : ST_WORD[st]), text: st === 'error' ? '!' : (v === null || v === undefined ? '—' : fmtNum(v)), onclick: function () { P.sel = { id: t.id, check: c.id }; renderPartner(); } });
          if (res && x.r.worse.indexOf(c.id) >= 0) b.appendChild(el('span', { className: 'pnew', text: 'new' }));
          cell.appendChild(b);
        } else cell.appendChild(el('span', { className: 'muted', text: st === 'off' ? 'off' : '' }));
        tr.appendChild(cell);
      });
      tr.appendChild(el('td', { style: 'white-space:nowrap' },
        el('button', { className: 'btn sm primary', title: 'Open this tenant with all pages', disabled: !t.hasSecret, onclick: function () { openTenant(t); } }, 'Open'),
        el('button', { className: 'btn sm ghost', title: 'Edit', onclick: function () { P.form = { id: t.id, name: t.name, baseUrl: t.baseUrl, clientId: t.clientId, notes: t.notes || '', save: t.saved === true }; renderPartner(); } }, icon('sliders')),
        el('button', { className: 'btn sm ghost', title: 'Check only this tenant', disabled: !!R.busy, onclick: function () { partnerRun({ ids: [t.id] }); } }, icon('play'))));
      body.appendChild(tr);
      if (P.sel && P.sel.id === t.id) {
        var res = x.r ? x.r.results.filter(function (y) { return y.id === P.sel.check; })[0] : null;
        var c = d.checks.filter(function (y) { return y.id === P.sel.check; })[0];
        var inner = el('div', { className: 'pdetail' }, el('b', { text: t.name + ' · ' + (c ? c.label : '') }));
        if (res) {
          inner.appendChild(el('div', { text: res.summary }));
          if (res.error) inner.appendChild(el('div', { className: 'error small', text: res.error }));
          if (res.top && res.top.length) inner.appendChild(el('div', { className: 'muted small', text: res.top.slice(0, 5).map(function (y) { return y.label + ' (' + y.count + ')'; }).join(' · ') }));
          if (FIX && FIX[res.id]) inner.appendChild(el('div', { className: 'small', style: 'margin-top:6px' }, el('b', { text: 'How to fix: ' }), FIX[res.id][0]));
        } else inner.appendChild(el('div', { className: 'muted', text: 'From the last check kept on this computer. Check this tenant for details.' }));
        var go = CHECK_GOTO[P.sel.check];
        inner.appendChild(el('div', { className: 'bar', style: 'margin-top:8px' },
          el('button', { className: 'btn sm primary', disabled: !t.hasSecret, title: go ? 'Opens ' + t.name + ' on ' + go[2] : 'Opens ' + t.name, onclick: function () { openTenant(t, null, P.sel.check); } }, icon('play'), go ? 'Open ' + go[2] : 'Open in this tenant'),
          el('button', { className: 'btn sm ghost', onclick: function () { P.sel = null; renderPartner(); } }, 'Close')));
        body.appendChild(el('tr', {}, el('td', { colSpan: String(d.checks.length + 3) }, inner)));
      }
    });
    table.appendChild(body);
    w.appendChild(el('div', { className: 'card', style: 'padding:0;overflow-x:auto' }, table));
    w.appendChild(el('p', { className: 'muted small', text: 'Click a number for details and a link to the report or page behind it. "new" means new or worse since that tenant\'s previous check. Limits are the ones set on the Instant check page. Schedule "All tenants" on the Schedules page for one daily summary of every tenant.' }));
  }
  state.ptRun = {};
  function partnerRun(body) {
    runJobInto(state.ptRun, '/api/tenants/run', body, function () {
      if (state.ptRun.data && state.pt.data) state.pt.data.lastRun = state.ptRun.data;
      if (state.page === 'partner') renderPartner();
    });
  }
  function worstOf(list) {
    var rank = { error: 4, bad: 3, warn: 2, ok: 1, off: 0 };
    var best = null;
    list.forEach(function (s) { if (s && (best === null || rank[s] > rank[best])) best = s; });
    return best;
  }
  function fmtWhen(iso) { try { return new Date(iso).toLocaleString(); } catch (e) { return iso; } }
  // Where each check's details are: a report (run as soon as it opens) or a page and tab.
  var CHECK_GOTO = {
    'provisioning-errors': ['report', 'provisioning-errors', 'the Provisioning errors report'],
    'aggregation-failures': ['report', 'aggregation-failures', 'the Aggregation failures report'],
    'stale-sources': ['report', 'aggregation-history', 'the Aggregation runs per source report'],
    'sources-in-error': ['report', 'sources-needing-attention', 'the Sources needing attention report'],
    'identity-errors': ['report', 'identities-with-processing-errors', 'the Identities with processing errors report'],
    'stuck-requests': ['report', 'stuck-access-requests', 'the Stuck access requests report'],
    'leavers-with-access': ['report', 'terminated-users-with-active-accounts', 'the Terminated identities with active accounts report'],
    'uncorrelated-growth': ['report', 'uncorrelated-accounts', 'the Uncorrelated accounts report'],
    'campaigns-at-risk': ['report', 'campaign-progress', 'the Campaign progress report'],
    'va-clusters': ['tenant', 'clusters', 'Tenant > Virtual Appliances'],
    'api-credentials': ['tenant', 'credentials', 'Tenant > API credentials'],
    'workflow-failures': ['tenant', 'workflows', 'Tenant > Workflows'],
    'access-ending': ['warnings', 'ending', 'Warnings > Access ending'],
    'stuck-on-leavers': ['warnings', 'stuck', 'Warnings > Waiting on leavers'],
    'admins-left': ['warnings', 'admins', 'Warnings > ISC admins'],
    'past-end-date': ['warnings', 'people', 'Warnings > End dates'],
    'event-triggers': ['tenant', 'triggers', 'Tenant > Event triggers'],
    'lifecycle-gaps': ['warnings', 'joiners', 'Warnings > Missed joiners'],
    'slow-removals': ['certs', 'speed', 'Audit > Provisioning speed'],
  };
  function goToCheck(id) {
    var g = CHECK_GOTO[id];
    if (!g) { showPage('checks'); return; }
    if (g[0] === 'report') {
      showPage('reports');
      loadLibrary(g[1]).then(function () { if (state.current && state.current.def.id === g[1]) run(false); });
      return;
    }
    if (g[0] === 'tenant') state.tn.tab = g[1];
    if (g[0] === 'build') state.bt.tab = g[1];
    if (g[0] === 'warnings') wnState().tab = g[1];
    if (g[0] === 'certs') state.au.tab = g[1];
    showPage(g[0]);
  }
  function openTenant(t, page, check) {
    toast('Opening ' + t.name + '...');
    api('/api/tenants/' + t.id + '/open', 'POST', {}).then(function (r) {
      hidePartner();
      state.signedIn = false;
      showApp(r.tenant);
      $('tenant').textContent = t.name + ' · ' + r.tenant;
      $('tenant-chip').title = t.name + ' · ' + r.tenant;
      $('btn-partner-nav').classList.remove('hidden');
      if (check) goToCheck(check);
      else if (page) showPage(page);
    }).catch(function (e) { toast(errorText(e)); });
  }
  function partnerForm(P) {
    var F = P.form;
    var msg = el('div');
    var inp = function (key, ph, type) { var i = el('input', { className: 'input', value: F[key] || '', placeholder: ph || '', type: type || 'text', autocomplete: 'off' }); i.addEventListener('input', function () { F[key] = i.value; }); return i; };
    var save = el('button', { className: 'btn primary', onclick: function () {
      msg.textContent = '';
      save.disabled = true;
      var body = { name: F.name, baseUrl: F.baseUrl, clientId: F.clientId, clientSecret: F.clientSecret || '', notes: F.notes, save: F.save === true };
      (F.isNew ? api('/api/tenants', 'POST', body) : api('/api/tenants/' + F.id, 'PUT', body)).then(function (r) {
        P.form = null; P.data = null;
        toast((F.isNew ? 'Added ' : 'Saved ') + r.tenant.name + (r.note ? ' · ' + r.note : ''));
        renderPartner();
      }).catch(function (e) { save.disabled = false; msg.appendChild(el('div', { className: 'error', text: errorText(e) })); });
    } }, icon('save'), F.isNew ? 'Test and add' : 'Save');
    var remove = F.isNew ? null : el('button', { className: 'btn ghost', onclick: function () {
      remove.replaceWith(el('span', { className: 'inline' }, el('span', { text: 'Remove ' + F.name + ' and its saved secret from this computer?' }),
        el('button', { className: 'btn sm', onclick: function () { api('/api/tenants/' + F.id, 'DELETE').then(function () { P.form = null; P.data = null; P.sel = null; toast('Removed'); renderPartner(); }); } }, 'Yes, remove'),
        el('button', { className: 'btn sm ghost', onclick: function () { renderPartner(); } }, 'No')));
    } }, icon('trash'), 'Remove');
    return el('section', { className: 'card', style: 'margin-bottom:14px' },
      el('h3', { style: 'margin-top:0', text: F.isNew ? 'Add a tenant' : 'Edit ' + F.name }),
      el('div', { className: 'grid', style: 'grid-template-columns:1fr 1fr' },
        el('label', { className: 'field' }, el('span', { className: 'lbl', text: 'Customer name (optional)' }), inp('name', 'e.g. Acme Corp. Left empty, the tenant\u2019s own name is used')),
        el('label', { className: 'field' }, el('span', { className: 'lbl', text: 'Tenant' }), inp('baseUrl', 'acme, or paste the ISC address from your browser')),
        el('label', { className: 'field' }, el('span', { className: 'lbl', text: 'Client ID' }), inp('clientId')),
        el('label', { className: 'field' }, el('span', { className: 'lbl', text: F.isNew ? 'Client secret' : 'Client secret (leave empty to keep the saved one)' }), inp('clientSecret', '', 'password'))),
      el('label', { className: 'field' }, el('span', { className: 'lbl', text: 'Notes (optional)' }), inp('notes', 'e.g. contract ends June, contact: J. Smith')),
      (function () {
        var cb = el('input', { type: 'checkbox', id: 'pt-save', style: 'width:18px;height:18px;margin:0' });
        cb.checked = F.save === true;
        cb.addEventListener('change', function () { F.save = cb.checked; });
        return el('div', { className: 'savebox' }, el('label', { className: 'bar', style: 'gap:10px;cursor:pointer', htmlFor: 'pt-save' }, cb, el('b', { text: 'Save this tenant and its secret on this computer' })),
          el('div', { className: 'muted small', style: 'margin:4px 0 0 28px', text: 'Not ticked: the tenant is kept only until you close IdentityScope, and nothing about it is written to this computer. Ticked: it is stored encrypted for your Windows user, so it is here next time and scheduled runs can use it.' }));
      })(),
      el('p', { className: 'muted small', text: 'Use a personal access token or API client of a read-only identity in that tenant (for a customer\u2019s tenant, ask the customer for one). The secret is never shown again. IdentityScope tests the connection first.' }),
      el('div', { className: 'bar' }, save, el('button', { className: 'btn ghost', onclick: function () { P.form = null; renderPartner(); } }, 'Cancel'), el('span', { style: 'flex:1' }), remove),
      msg);
  }


  function tokenNote(r) {
    var d = r && r.token ? r.token.daysToExpiry : null;
    if (d === null || d === undefined || d > 30) return null;
    return el('div', { className: 'small', style: 'margin-top:2px;white-space:nowrap;font-weight:600;color:' + (d <= 14 ? 'var(--danger)' : 'var(--warn)'), title: 'The personal access token IdentityScope uses for this tenant', text: d < 0 ? 'Token expired' : d === 0 ? 'Token expires today' : 'Token: ' + d + ' day' + (d === 1 ? '' : 's') + ' left' });
  }
