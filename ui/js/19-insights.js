  // ---------- Insights (Monthly report, License reclaim, Access requests) ----------
  state.inz = { tab: 'monthly' };
  function renderInsights() {
    var outer = $('monthly');
    outer.textContent = '';
    var w = el('div', { className: 'wrap', style: 'max-width:1240px' });
    outer.appendChild(w);
    w.appendChild(el('div', { className: 'rhead', style: 'margin-bottom:4px' }, el('span', { className: 'cat-ico', style: 'color:#0e7c66;background:#e3f5f0' }, icon('sigma')),
      el('div', {}, el('h2', { text: 'Insights' }), el('p', { className: 'desc', text: 'The monthly report for management, licenses you could reclaim, and how access requests flow. Read-only.' }))));
    var tabs = el('div', { className: 'tabs' });
    [['monthly', 'Monthly report', 'file'], ['reclaim', 'License reclaim', 'down'], ['requests', 'Access requests', 'inbox']].forEach(function (t) {
      tabs.appendChild(el('button', { className: 'tab' + (state.inz.tab === t[0] ? ' active' : ''), onclick: function () { state.inz.tab = t[0]; if (t[0] === 'monthly') state.mr.data = null; renderInsights(); } }, icon(t[2]), t[1]));
    });
    w.appendChild(tabs);
    if (state.inz.tab === 'reclaim') renderReclaim(w);
    else if (state.inz.tab === 'requests') renderRequests(w);
    else monthlyTab(w);
  }

  // license reclaim
  state.rc = {};
  function renderReclaim(w) {
    var R = state.rc;
    if (!state.ins) { w.appendChild(el('div', { className: 'progress' }, el('span', { className: 'spinner' }), 'Loading...')); loadInsightSettings(renderInsights); return; }
    var cfg = state.ins.reclaim || {};
    if (!R.form) R.form = { dormantDays: cfg.dormantDays || 90, currency: cfg.currency || '', leaverStates: (cfg.leaverStates || ['inactive', 'terminated']).slice(), sources: clone(cfg.sources || {}) };
    var F = R.form;
    var sources = R.sources;
    if (!sources) loadPick('sources').then(function (list) { R.sources = list; if (state.page === 'monthly' && state.inz.tab === 'reclaim') renderInsights(); }).catch(function (e) { toast(errorText(e)); });
    var msg = el('div');
    var days = el('input', { className: 'input', type: 'number', min: '7', value: String(F.dormantDays), style: 'width:100px', 'aria-label': 'Dormant after (days)' });
    days.addEventListener('input', function () { F.dormantDays = Number(days.value); });
    var cur = el('input', { className: 'input', value: F.currency, placeholder: 'USD', style: 'width:90px', 'aria-label': 'Currency' });
    cur.addEventListener('input', function () { F.currency = cur.value; });
    var rows = (sources || []).map(function (s) {
      var one = F.sources[s.label] || {};
      var cost = el('input', { className: 'input', type: 'number', min: '0', step: '0.01', 'aria-label': 'Cost per account per month for ' + s.label, value: one.cost === undefined ? '' : String(one.cost), placeholder: 'e.g. 12.50', style: 'width:120px' });
      cost.addEventListener('input', function () { F.sources[s.label] = F.sources[s.label] || {}; F.sources[s.label].cost = cost.value === '' ? undefined : Number(cost.value); });
      var ll = el('input', { className: 'input', 'aria-label': 'Last login attribute for ' + s.label, value: one.lastLogin || '', placeholder: s.hint && /active directory/i.test(s.hint) ? 'lastLogonTimestamp' : 'attribute name', style: 'width:220px' });
      ll.addEventListener('input', function () { F.sources[s.label] = F.sources[s.label] || {}; F.sources[s.label].lastLogin = ll.value; });
      return [s.label, s.hint, cost, ll];
    });
    w.appendChild(el('details', { className: 'card adv', open: !Object.keys(cfg.sources || {}).length || null }, el('summary', { style: 'font-weight:600', text: 'Settings: cost per account and sign-in dates' }),
      el('p', { className: 'muted small', text: 'Cost: what one account on the application costs per month (license or subscription), to estimate savings. Sign-in attribute: the account attribute that holds the last sign-in date, for example lastLogonTimestamp for Active Directory. It must be in the source’s account schema in ISC. Leave both empty for sources you do not pay for.' }),
      el('div', { className: 'bar', style: 'margin-bottom:10px' }, el('span', { text: 'Dormant after' }), days, el('span', { text: 'days without sign-in. Currency' }), cur,
        el('span', { text: 'Identities have left when lifecycle state is' }), tokenInput({ value: F.leaverStates, onChange: function (v) { F.leaverStates = v; } })),
      sources ? simpleTable(['Source', 'Type', 'Monthly cost per account', 'Sign-in date attribute'], rows) : el('div', { className: 'progress' }, el('span', { className: 'spinner' }), 'Loading sources...'),
      el('div', { className: 'bar', style: 'margin-top:10px' }, el('button', { className: 'btn', onclick: function () {
        msg.textContent = '';
        api('/api/reclaim/settings', 'PUT', F).then(function () { return loadInsightSettings(function () { R.form = null; toast('Settings saved'); renderInsights(); }); }).catch(function (e) { msg.appendChild(el('div', { className: 'error', text: errorText(e) })); });
      } }, icon('save'), 'Save settings')), msg));
    w.appendChild(el('div', { className: 'bar', style: 'margin:14px 0' }, el('span', { className: 'muted', style: 'flex:1', text: 'Finds enabled accounts of identities who left and accounts nobody signed in with for a long time, so licenses can be taken back. Disabling them is up to you in ISC.' }),
      el('button', { className: 'btn primary', disabled: !!R.busy, onclick: function () { runJobInto(R, '/api/reclaim/run', {}, renderInsights); } }, icon('play'), R.data ? 'Look again' : 'Find licenses to reclaim')));
    if (R.busy) { w.appendChild(busyBox(R.busy)); return; }
    if (R.error) { w.appendChild(el('div', { className: 'error', text: R.error })); return; }
    var d = R.data;
    if (!d) return;
    d.notes.forEach(function (n) { w.appendChild(el('div', { className: 'note', text: n })); });
    var T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' },
      el('div', { className: 'bigstat' + (T.accounts ? ' lose' : '') }, el('b', { text: fmtNum(T.accounts) }), el('span', { text: 'accounts to reclaim' })),
      el('div', { className: 'bigstat' }, el('b', { text: fmtNum(T.leaver) }), el('span', { text: 'held by identities who left' })),
      el('div', { className: 'bigstat' }, el('b', { text: fmtNum(T.dormant) }), el('span', { text: 'no sign-in for ' + d.dormantDays + '+ days' })),
      el('div', { className: 'bigstat' + (T.monthly ? ' gain' : '') }, el('b', { text: T.priced ? moneyText(T.monthly, d.currency) : '—' }), el('span', { text: 'possible saving per month' })),
      el('div', { className: 'bigstat' + (T.yearly ? ' gain' : '') }, el('b', { text: T.priced ? moneyText(T.yearly, d.currency) : '—' }), el('span', { text: 'per year' }))));
    w.appendChild(section('By application', d.sources.length, simpleTable(['Source', 'Identities who left', 'Dormant', 'Cost per account', 'Per month', 'Per year'], d.sources.map(function (s) {
      return [el('button', { className: 'btn link', style: 'padding:0', text: s.source, onclick: function () { R.only = R.only === s.source ? null : s.source; renderInsights(); } }), s.leaver, s.dormant, moneyText(s.costPerAccount, d.currency), moneyText(s.monthly, d.currency), moneyText(s.yearly, d.currency)];
    }))));
    var list = d.rows.filter(function (r) { return !R.only || r.source === R.only; });
    w.appendChild(section(R.only ? 'Accounts on ' + R.only : 'Accounts', list.length, el('div', {}, el('div', { className: 'bar', style: 'justify-content:flex-end;margin-bottom:8px' }, R.only ? el('button', { className: 'btn ghost sm', onclick: function () { R.only = null; renderInsights(); } }, 'Show all') : null, downloads(R.job)),
      simpleTable(['Source', 'Account', 'Identity', 'Why', 'Last sign-in', 'Privileged'], list.slice(0, 2000).map(function (r) {
        return [r.source, r.account, r.person, el('span', { className: 'chg ' + (r.reason === 'Identity has left' ? 'lose' : 'off'), text: r.reason + (r.lifecycleState && r.reason === 'Identity has left' ? ' (' + r.lifecycleState + ')' : '') }), r.lastLogin ? r.lastLogin.slice(0, 10) + ' (' + r.daysSince + ' days)' : null, yesNo(r.privileged, true)];
      })))));
  }

  // access requests
  state.rq = { days: 90 };
  function renderRequests(w) {
    var Q = state.rq;
    var period = el('select', { className: 'input', style: 'width:auto', 'aria-label': 'Period' }, [[30, 'Last 30 days'], [90, 'Last 90 days'], [180, 'Last 180 days'], [365, 'Last year']].map(function (o) { return el('option', { value: String(o[0]), text: o[1] }); }));
    period.value = String(Q.days);
    period.addEventListener('change', function () { Q.days = Number(period.value); });
    w.appendChild(el('div', { className: 'bar', style: 'margin-bottom:14px' }, el('span', { className: 'muted', style: 'flex:1', text: 'How long requests wait for approval, which approvers are slow or have requests waiting, and which access is requested and rejected most. An admin sign-in sees everyone’s requests.' }), period,
      el('button', { className: 'btn primary', disabled: !!Q.busy, onclick: function () { runJobInto(Q, '/api/requests/run', { days: Q.days }, renderInsights); } }, icon('play'), Q.data ? 'Read again' : 'Read requests')));
    if (Q.busy) { w.appendChild(busyBox(Q.busy)); return; }
    if (Q.error) { w.appendChild(el('div', { className: 'error', text: Q.error })); return; }
    var d = Q.data;
    if (!d) return;
    d.notes.forEach(function (n) { w.appendChild(el('div', { className: 'note', text: n })); });
    var T = d.totals;
    var hrs = function (h) { return h === null ? '—' : h < 48 ? h + ' h' : Math.round(h / 24 * 10) / 10 + ' days'; };
    w.appendChild(el('div', { className: 'bigstats' },
      el('div', { className: 'bigstat' }, el('b', { text: fmtNum(T.requests) }), el('span', { text: 'requests in ' + d.days + ' days' })),
      el('div', { className: 'bigstat' }, el('b', { text: hrs(T.medianHoursToApprove) }), el('span', { text: 'typical wait for an approval' })),
      el('div', { className: 'bigstat' }, el('b', { text: hrs(T.medianHoursToComplete) }), el('span', { text: 'typical time to get the access' })),
      el('div', { className: 'bigstat' }, el('b', { text: fmtNum(T.rejected) }), el('span', { text: 'rejected' })),
      el('div', { className: 'bigstat' + (T.open ? ' lose' : '') }, el('b', { text: fmtNum(T.open) }), el('span', { text: 'still open' })),
      el('div', { className: 'bigstat' + (T.failed ? ' lose' : '') }, el('b', { text: fmtNum(T.failed) }), el('span', { text: 'failed' }))));
    if (d.weekly.length > 1) w.appendChild(section('Requests per week', null, el('div', { style: 'color:var(--accent)' }, sparkline(d.weekly.map(function (x) { return { value: x.requests }; }), 900, 60), el('div', { className: 'muted small', text: d.weekly[0].week + ' to ' + d.weekly[d.weekly.length - 1].week }))));
    w.appendChild(section('Approvers', d.approvers.length, el('div', {}, el('div', { className: 'bar', style: 'justify-content:flex-end;margin-bottom:8px' }, downloads(Q.job)),
      simpleTable(['Approver', 'Decisions', 'Approved', 'Rejected', 'Typical time to decide', 'Waiting now', 'Oldest waiting'], d.approvers.map(function (a) {
        return [a.name, a.decisions, a.approved, a.rejected, hrs(a.medianHours), a.pending ? el('span', { className: 'chg lose', text: String(a.pending) }) : 0, a.oldestPendingDays === null ? null : a.oldestPendingDays + ' days'];
      })))));
    w.appendChild(section('Most requested access', d.items.length, simpleTable(['Access', 'Type', 'Requests', 'Completed', 'Rejected', 'Reject rate'], d.items.slice(0, 100).map(function (i) {
      return [i.name, i.type, i.requests, i.completed, i.rejected, i.rejectRate === null ? null : (i.rejectRate >= 50 && i.rejected > 1 ? el('span', { className: 'chg lose', text: i.rejectRate + '%' }) : i.rejectRate + '%')];
    }))));
  }

