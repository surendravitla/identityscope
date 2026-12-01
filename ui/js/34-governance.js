  // ---------- 0.22.0: access request audit trail, approver chain, accounts expiring, revokes not done, person timeline ----------
  function gvState() {
    if (!state.gv) state.gv = { trail: { days: 30, item: '', person: '' }, chain: {}, expiry: { days: 30, attribute: 'accountExpires', sourceIds: [] }, revokes: { days: 90 } };
    return state.gv;
  }
  function gvRunBar(w, H, path, label, desc, extras, body, rerender) {
    w.appendChild(el('div', { className: 'bar', style: 'margin-bottom:14px' }, el('span', { className: 'muted', style: 'flex:1;min-width:260px', text: desc }), extras || null,
      el('button', { className: 'btn primary', disabled: !!H.busy, onclick: function () { runJobInto(H, '/api/warnings/' + path + '/run', body ? body() : {}, rerender); } }, icon('play'), H.data ? 'Read again' : label)));
    if (H.busy) { w.appendChild(busyBox(H.busy)); return false; }
    if (H.error) { w.appendChild(el('div', { className: 'error', text: H.error })); return false; }
    if (!H.data) return false;
    (H.data.notes || []).forEach(function (n) { w.appendChild(el('div', { className: 'note', text: n })); });
    return true;
  }
  function gvText(H, key, label, placeholder) {
    var i = el('input', { className: 'input', value: H[key] || '', placeholder: placeholder, style: 'max-width:200px', 'aria-label': label });
    i.addEventListener('input', function () { H[key] = i.value; });
    return el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: label }), i);
  }
  function gvTime(s) { return s ? String(s).slice(0, 16).replace('T', ' ') : ''; }
  var GV_DECISION = { APPROVED: 'win', REJECTED: 'lose', PENDING: 'off', EXPIRED: 'lose', CANCELLED: 'off' };
  var GV_OUTCOME = { completed: ['completed', 'win'], rejected: ['rejected', 'lose'], cancelled: ['cancelled', 'off'], failed: ['failed', 'lose'], open: ['in progress', 'off'] };

  // Audit > Request trail
  function renderRequestTrail(w) {
    var H = gvState().trail;
    var extras = el('div', { className: 'bar' },
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Submitted in the last' }), numSelect(H, 'days', [[7, '7 days'], [30, '30 days'], [90, '90 days'], [180, '180 days'], [365, '365 days']], 'Period')),
      gvText(H, 'item', 'Access item contains', 'e.g. VPN'), gvText(H, 'person', 'Identity contains', 'requester or recipient'));
    if (!gvRunBar(w, H, 'request-trail', 'Build the trail', 'Every access request with each approval step: who decided, the decision, their comment and when, and how provisioning ended. One row per step in the download, ready for auditors.', extras,
      function () { return { days: H.days, item: H.item || undefined, person: H.person || undefined }; }, renderAudit)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.requests, 'requests'), stat(T.completed, 'completed'), stat(T.rejected, 'rejected', 'lose'), stat(T.failed, 'failed', 'lose'), stat(T.open, 'in progress'), stat(T.withoutApproval, 'without an approval step'),
      stat(T.decisions ? Math.round(T.decisionsWithComment * 100 / T.decisions) : 0, '% of decisions with a comment')));
    if (!d.requests.length) return;
    if ((d.approvers || []).length) w.appendChild(section('How fast approvers decide', d.approvers.length, simpleTable(['Approver', 'Decisions', 'Usual time', 'Slowest', 'Waiting now', 'Oldest waiting'], d.approvers.slice(0, 200).map(function (a) {
      return [a.approver, fmtNum(a.decided), hrs(a.medianHours), hrs(a.slowestHours), a.waiting ? pill(String(a.waiting), 'lose') : '0', a.oldestWaitingDays === null ? '—' : a.oldestWaitingDays + ' days'];
    }), 'How fast approvers decide')));
    var rows = d.requests.map(function (r) {
      var o = GV_OUTCOME[r.outcome] || [r.outcome, 'off'];
      var steps = r.steps.length ? el('div', {}, r.steps.map(function (s) {
        return el('div', { style: 'margin:2px 0' }, el('b', { text: s.step + '. ' }), s.approver || '?', s.originalApprover ? el('span', { className: 'muted', text: ' (was ' + s.originalApprover + ')' }) : null, ' ',
          pill(s.decision.toLowerCase(), GV_DECISION[s.decision] || 'off'), s.decided ? el('span', { className: 'muted small', text: ' ' + gvTime(s.decided) }) : null,
          s.comment ? el('div', { className: 'small', style: 'margin-left:16px;font-style:italic', text: '“' + s.comment + '”' }) : null);
      })) : el('span', { className: 'muted', text: 'No approval step' });
      return { r: r, cells: [gvTime(r.submitted), r.requestedFor, r.requestedBy, el('span', {}, r.access, r.accessType ? el('span', { className: 'muted small', text: ' ' + r.accessType.toLowerCase().replace('_', ' ') }) : null, r.requestType === 'REVOKE_ACCESS' ? el('span', {}, ' ', pill('revoke', 'lose')) : null),
        r.requesterComment ? el('span', { className: 'small', style: 'font-style:italic', text: '“' + r.requesterComment + '”' }) : '', steps, el('span', {}, pill(o[0], o[1]), r.errors.length ? el('div', { className: 'small', style: 'color:var(--bad)', text: r.errors.join('; ') }) : null)] };
    });
    w.appendChild(section('Requests', d.requests.length + (d.more || 0), filteredTable(H, rows, ['Submitted', 'Requested for', 'Requested by', 'Access', 'Requester comment', 'Approvals', 'Outcome'], function (x) { return x.cells; }, 'Access request audit trail')));
  }

  // Audit > Approver chain
  function renderApproverChain(w) {
    var H = gvState().chain;
    if (!gvRunBar(w, H, 'approver-chain', 'Read approval settings', 'Who approves a request, in what order, and who approves a revoke, for every access profile, role and requestable entitlement. Flags requestable access that needs no approval or whose approver cannot be reached.', null, null, renderAudit)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.accessProfiles, 'access profiles'), stat(T.roles, 'roles'), stat(T.entitlements, 'requestable entitlements'), stat(T.noApproval, 'requestable without approval', 'lose'), stat(T.flagged, 'with a problem', 'lose')));
    var list = function (xs) { return xs.length ? el('div', {}, xs.map(function (x) { return el('div', { text: x }); })) : el('span', { className: 'muted', text: 'none' }); };
    var H2 = H.view || (H.view = { only: 'requestable' });
    var only = el('select', { className: 'input', style: 'width:auto', 'aria-label': 'Show' }, [['requestable', 'Requestable only'], ['problems', 'Only with problems'], ['all', 'Everything']].map(function (o) { return el('option', { value: o[0], text: o[1] }); }));
    only.value = H2.only;
    only.addEventListener('change', function () { H2.only = only.value; renderAudit(); });
    var rows = d.rows.filter(function (r) { return H2.only === 'all' || (H2.only === 'problems' ? r.flags.length : r.requestable); });
    w.appendChild(section('Approval settings', rows.length, filteredTable(H, rows, ['Type', 'Name', 'Source', 'Owner', 'Request approvals', 'Revoke approvals', 'Comment required', 'Problems'], function (r) {
      return [r.type, r.name, r.source, r.owner, list(r.request), list(r.revoke), r.commentsRequired ? 'Yes' : 'No', r.flags.length ? el('div', {}, r.flags.map(function (f) { return el('div', { className: 'small', style: 'color:var(--bad)', text: f }); })) : ''];
    }, 'Approver chain', only)));
  }

  // Warnings > Accounts expiring
  function wnExpiry(w, _H, desc) {
    var H = gvState().expiry;
    if (!H.sources) {
      H.sources = 'loading';
      api('/api/sources').then(function (r) { H.sources = (r.sources || []).slice().sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); }); }, function () { H.sources = []; }).then(function () { if (state.page === 'warnings') renderWarnings(); });
    }
    var pick = el('select', { className: 'input', multiple: true, size: 4, style: 'min-width:220px', 'aria-label': 'Sources to check' }, (Array.isArray(H.sources) ? H.sources : []).map(function (s) {
      return el('option', { value: s.id, text: s.name, selected: H.sourceIds.indexOf(s.id) >= 0 });
    }));
    if (!H.sourceIds.length && Array.isArray(H.sources)) {
      var ad = H.sources.filter(function (s) { return /active directory|\bad\b/i.test(s.name + ' ' + (s.type || '')); })[0];
      if (ad) { H.sourceIds = [ad.id]; Array.prototype.forEach.call(pick.options, function (o) { o.selected = o.value === ad.id; }); }
    }
    pick.addEventListener('change', function () { H.sourceIds = Array.prototype.filter.call(pick.options, function (o) { return o.selected; }).map(function (o) { return o.value; }); });
    var extras = el('div', { className: 'bar' },
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Sources (Ctrl+click for more)' }), pick),
      attrInput(H, 'attribute', 'Expiry attribute', 'accountExpires'),
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Expiring within' }), numSelect(H, 'days', [[7, '7 days'], [14, '14 days'], [30, '30 days'], [60, '60 days'], [90, '90 days']], 'Expiring within')));
    if (!gvRunBar(w, H, 'account-expiry', 'Find expiring accounts', desc, extras, function () { return { days: H.days, attribute: H.attribute || 'accountExpires', sourceIds: H.sourceIds }; }, renderWarnings)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.accounts, 'accounts read'), stat(T.withDate, 'with an expiry date'), stat(T.never, 'set to never expire'), stat(T.missing, 'without a value'), stat(T.expiring, 'expire in the next ' + d.days + ' days', 'lose'), stat(T.expiredEnabled, 'expired but still enabled', 'lose'), stat(T.unreadable, 'values not readable as a date')));
    if (!d.rows.length) { w.appendChild(el('p', { className: 'muted', text: 'No account expires in this period.' })); return; }
    w.appendChild(section('Accounts', d.rows.length + (d.more || 0), filteredTable(H, d.rows, ['Account', 'Identity', 'Source', 'Expires', 'When', 'Account'], function (r) {
      return [r.account, r.person || el('span', { className: 'muted', text: 'not linked to an identity' }), r.source, r.expires, pill(daysText(r.daysLeft), r.daysLeft <= 7 ? 'lose' : 'off'), r.disabled ? 'disabled' : 'enabled'];
    }, 'Accounts expiring')));
  }

  // Warnings > Revokes not done
  function wnRevokes(w, _H, desc) {
    var H = gvState().revokes;
    var extras = el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Campaigns created in the last' }), numSelect(H, 'days', [[30, '30 days'], [90, '90 days'], [180, '180 days'], [365, '365 days']], 'Campaign period'));
    if (!gvRunBar(w, H, 'revokes', 'Check revokes', desc, extras, function () { return { days: H.days }; }, renderWarnings)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(d.campaigns, 'campaigns checked'), stat(T.revokes, 'revoke decisions'), stat(T.removed, 'removed'), stat(T.stillHeld, 'signed off but still held', 'lose'), stat(T.notSignedOff, 'waiting for sign-off')));
    if (!d.rows.length) { w.appendChild(el('p', { className: 'muted', text: 'Every revoked item has been removed.' })); return; }
    w.appendChild(section('Revoked but still there', d.rows.length + (d.more || 0), filteredTable(H, d.rows, ['Identity', 'Access', 'Type', 'Campaign', 'Reviewer', 'Signed off', 'Status'], function (r) {
      return [r.person, r.access, r.accessType, r.campaign, r.reviewer, r.signedOff ? r.signedOff.slice(0, 10) + (r.daysSinceSignOff !== null ? ' (' + r.daysSinceSignOff + ' days ago)' : '') : '—',
        el('span', {}, pill(r.status, r.status === 'still held' ? 'lose' : 'off'), r.alsoFromRole ? el('div', { className: 'small muted', text: 'May also come from a role or access profile' }) : null)];
    }, 'Revoked but still held')));
  }

  // Person lookup > Timeline
  function timelineSection(p) {
    var items = p.timeline || [];
    var L = state.tl || (state.tl = { kind: '' });
    var kinds = ['Identity', 'Lifecycle', 'Audit event', 'Account change', 'Access request'];
    var sel = el('select', { className: 'input', style: 'width:auto', 'aria-label': 'Show in timeline' }, [el('option', { value: '', text: 'Everything' })].concat(kinds.map(function (k) { return el('option', { value: k, text: k }); })));
    sel.value = L.kind;
    var box = el('div');
    var draw = function () {
      box.textContent = '';
      var list = items.filter(function (x) { return !L.kind || x.kind === L.kind; });
      box.appendChild(simpleTable(['When', 'Kind', 'What', 'Detail', 'Status'], list.slice(0, 500).map(function (x) {
        return [gvTime(x.when), x.kind, x.what, x.detail, x.status ? pill(String(x.status).toLowerCase(), x.failed ? 'lose' : 'off') : ''];
      }), 'Timeline'));
    };
    sel.addEventListener('change', function () { L.kind = sel.value; draw(); });
    draw();
    return section('Timeline (30 days, newest first)', items.length, el('div', {}, el('div', { className: 'bar', style: 'margin-bottom:8px' }, sel, el('span', { className: 'muted small', text: 'Lifecycle changes, audit events, account changes and access requests in one list.' })), box));
  }
