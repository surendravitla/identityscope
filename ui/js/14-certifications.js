  // ---------- certifications ----------
  state.ct = { days: 90, items: true };
  function runJobInto(holder, path, body, rerender) {
    holder.busy = 'Starting...'; holder.error = null; holder.data = null; rerender();
    // If another tenant is opened while this runs, the answer belongs to the tenant before and is dropped.
    var tenantNo = state.tenantNo;
    var stale = function () { return tenantNo !== state.tenantNo; };
    api(path, 'POST', body || {}).then(function (r) {
      if (stale()) return;
      holder.job = r.job;
      pollJob(r.job, function (m) { if (stale()) return; holder.busy = m; var p = document.querySelector('[data-progress]'); if (p) p.textContent = m; },
        function (s) {
          if (stale()) return;
          holder.busy = null; holder.data = s.extra;
          // Anything ISC cut short is shown as a note on the result.
          if (s.warnings && s.warnings.length && holder.data && typeof holder.data === 'object') holder.data.notes = (holder.data.notes || []).concat(s.warnings);
          rerender();
        },
        function (e) { if (stale()) return; holder.busy = null; holder.error = e; rerender(); });
    }).catch(function (e) { if (stale()) return; holder.busy = null; holder.error = errorText(e); rerender(); });
  }
  function stopButton() {
    var b = el('button', { className: 'btn sm ghost', title: 'Stop this job. Nothing is changed in ISC; a partly done check is not saved.', onclick: function () {
      if (!state.activeJob) return;
      b.disabled = true; b.textContent = 'Stopping...';
      api('/api/jobs/' + state.activeJob + '/stop', 'POST', {}).catch(function (e) { toast(errorText(e)); });
    } }, icon('x'), 'Stop');
    return b;
  }
  function busyBox(text) { return el('section', { className: 'card' }, el('div', { className: 'progress', style: 'margin:0', role: 'status', 'aria-live': 'polite' }, el('span', { className: 'spinner' }), el('span', { 'data-progress': '1', text: text, style: 'flex:1' }), stopButton())); }
  function pageHead(w, iconName, color, bg, title, desc, right) {
    w.appendChild(el('div', { className: 'rhead', style: 'margin-bottom:16px;align-items:center' }, el('span', { className: 'cat-ico', style: 'color:var(--accent);background:var(--accent-soft)' }, icon(iconName)),
      el('div', { style: 'flex:1' }, el('h2', { text: title }), el('p', { className: 'desc', text: desc })), right || null));
  }
  function progressBar(pct, warn) {
    return el('div', { style: 'display:flex;align-items:center;gap:8px;min-width:140px' }, el('div', { className: 'meter', style: 'flex:1;margin:0' }, el('span', { style: 'width:' + Math.min(100, pct) + '%;' + (warn ? 'background:linear-gradient(90deg,#f59e0b,#d97706)' : '') })), el('span', { className: 'small', text: pct + '%' }));
  }
  function renderCerts() { renderAudit(); }
  function certsTab(w) {
    var C = state.ct;
    var period = el('select', { className: 'input', style: 'width:auto', 'aria-label': 'Period' }, [[90, 'Last 90 days'], [180, 'Last 180 days'], [365, 'Last year']].map(function (o) { return el('option', { value: String(o[0]), text: o[1] }); }));
    period.value = String(C.days);
    period.addEventListener('change', function () { C.days = Number(period.value); });
    var items = el('input', { type: 'checkbox', checked: C.items });
    items.addEventListener('change', function () { C.items = items.checked; });
    w.appendChild(el('div', { className: 'bar', style: 'margin-bottom:14px' }, el('span', { className: 'muted', style: 'flex:1', text: 'Campaign progress, reviewers who are behind, and reviews that look rubber-stamped.' }), period, el('label', { className: 'check', title: 'Reads every review item: slower on big campaigns' }, items, 'Approve/revoke counts'),
        el('button', { className: 'btn primary', disabled: !!C.busy, onclick: function () { runJobInto(C, '/api/certifications/run', { days: C.days, items: C.items }, renderCerts); } }, icon('play'), C.data ? 'Read again' : 'Read certifications')));
    if (C.busy) { w.appendChild(busyBox(C.busy)); return; }
    if (C.error) { w.appendChild(el('div', { className: 'error', text: C.error })); return; }
    var d = C.data;
    if (!d) { w.appendChild(el('div', { className: 'empty' }, el('b', { text: 'Are reviews on track?' }), 'Reads campaigns, every reviewer’s progress and their decisions. A certification admin’s token or sign-in sees all reviewers.')); return; }
    d.notes.forEach(function (n) { w.appendChild(note(n)); });
    var T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' },
      el('div', { className: 'bigstat' }, el('b', { text: fmtNum(T.active) }), el('span', { text: 'active campaigns' })),
      el('div', { className: 'bigstat' + (T.overdue ? ' lose' : '') }, el('b', { text: fmtNum(T.overdue) }), el('span', { text: 'past the deadline' })),
      el('div', { className: 'bigstat' + (T.atRisk ? ' lose' : '') }, el('b', { text: fmtNum(T.atRisk) }), el('span', { text: 'due within 7 days, under 80%' })),
      el('div', { className: 'bigstat' }, el('b', { text: fmtNum(T.openDecisions) }), el('span', { text: 'decisions still open' })),
      el('div', { className: 'bigstat' }, el('b', { text: T.approvedInPeriod + T.revokedInPeriod ? Math.round(T.revokedInPeriod * 100 / (T.approvedInPeriod + T.revokedInPeriod)) + '%' : '—' }), el('span', { text: 'of decisions were revokes' }))));
    w.appendChild(section('Campaigns', d.campaigns.length, simpleTable(['Campaign', 'Type', 'Status', 'Deadline', 'Progress', ''], d.campaigns.map(function (c) {
      var flag = c.overdue ? el('span', { className: 'chg lose', text: 'Overdue' }) : c.atRisk ? el('span', { className: 'chg lose', text: 'At risk' }) : null;
      return [c.name, c.type, c.status, c.deadline ? c.deadline.slice(0, 10) + (c.status === 'ACTIVE' && c.daysLeft !== null ? ' (' + (c.daysLeft >= 0 ? c.daysLeft + ' days left' : -c.daysLeft + ' days late') + ')' : '') : null, progressBar(c.percent, c.overdue || c.atRisk), flag];
    }))));
    w.appendChild(section('Reviewers', d.reviewers.length, el('div', {}, el('div', { className: 'bar', style: 'justify-content:flex-end;margin-bottom:8px' }, el('button', { className: 'btn sm', onclick: function () { wnState().tab = 'reminders'; showPage('warnings'); } }, icon('clock'), 'Remind reviewers before the deadline'), downloads(C.job)),
      simpleTable(['Reviewer', 'Campaigns', 'Reviews', 'Decisions', 'Approved', 'Revoked', 'Approve %', 'Overdue reviews'], d.reviewers.map(function (r) {
        var pct = r.decisionsTotal ? Math.round(r.decisionsMade * 100 / r.decisionsTotal) : 0;
        return [r.name, r.campaigns.join(', '), r.certifications, r.decisionsTotal ? progressBar(pct, r.overdueOpen > 0) : null, r.approved, r.revoked, r.approveRate === null ? null : r.approveRate + '%', r.overdueOpen ? el('span', { className: 'chg lose', text: String(r.overdueOpen) }) : 0];
      })))));
    w.appendChild(section('Reviews that may be rubber-stamped', d.flags.length, d.flags.length ? el('div', {},
      el('p', { className: 'muted small', style: 'margin-top:0', text: 'Everything approved and signed off very fast, or a large review with not a single revoke. A signal worth a conversation, not proof.' }),
      simpleTable(['Reviewer', 'Campaign', 'Review', 'Decisions', 'Why it stands out'], d.flags.map(function (f) { return [f.reviewer, f.campaign, f.certification, f.decisions, f.reason]; }))) : el('div', { className: 'muted', text: 'None found.' })));
  }

