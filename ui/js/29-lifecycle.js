  // ---------- Joiner, mover and leaver gaps; admin accounts; accepted exceptions ----------
  function lcState() {
    if (!state.lc) state.lc = { joiners: { graceDays: 3, share: 90, startDateAttribute: '' }, leavers: { kind: 'all' }, movers: { groupBy: 'department', maxShare: 5 }, accounts: { words: 'admin, adm, svc, service, test, tst, sa, root, sys, shared, generic' }, exceptions: {} };
    return state.lc;
  }
  function lcRunBar(w, H, path, label, desc, extras, body, rerender) {
    w.appendChild(el('div', { className: 'bar', style: 'margin-bottom:14px' }, el('span', { className: 'muted', style: 'flex:1;min-width:260px', text: desc }), extras || null,
      el('button', { className: 'btn primary', disabled: !!H.busy, onclick: function () { runJobInto(H, '/api/lifecycle/' + path + '/run', body ? body() : {}, rerender); } }, icon('play'), H.data ? 'Read again' : label)));
    if (H.busy) { w.appendChild(busyBox(H.busy)); return false; }
    if (H.error) { w.appendChild(el('div', { className: 'error', text: H.error })); return false; }
    if (!H.data) return false;
    (H.data.notes || []).forEach(function (n) { w.appendChild(el('div', { className: 'note', text: n })); });
    return true;
  }
  function filteredTable(H, rows, headers, toCells, label, extraBar) {
    var f = el('input', { className: 'input', placeholder: 'Filter...', value: H.q || '', style: 'max-width:280px', 'aria-label': 'Filter ' + label });
    var box = el('div');
    var draw = function () {
      var q = (H.q || '').toLowerCase();
      var list = rows.filter(function (r) { return !q || JSON.stringify(r).toLowerCase().indexOf(q) >= 0; });
      box.textContent = '';
      box.appendChild(list.length ? simpleTable(headers, list.slice(0, 2000).map(toCells), label) : el('p', { className: 'muted', text: 'Nothing matches.' }));
      if (list.length > 2000 || H.data.more) box.appendChild(el('p', { className: 'muted small', text: 'Showing the first 2,000. The download has all of them.' }));
    };
    f.addEventListener('input', function () { H.q = f.value; draw(); });
    draw();
    return el('div', {}, el('div', { className: 'bar', style: 'margin-bottom:10px' }, f, extraBar || null, el('span', { style: 'flex:1' }), downloads(H.job)), box);
  }

  // Warnings > Missed joiners
  function wnJoiners(w, _H, desc) {
    var H = lcState().joiners;
    var extras = el('div', { className: 'bar' },
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Birthright when held by' }), numSelect(H, 'share', [[80, '80% of the profile'], [90, '90% of the profile'], [95, '95% of the profile']], 'Birthright share')),
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Grace period' }), numSelect(H, 'graceDays', [[1, '1 day'], [3, '3 days'], [7, '7 days'], [14, '14 days']], 'Grace period')),
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Also check joiners of the last' }), numSelect(H, 'recentDays', [[7, '7 days'], [30, '30 days'], [90, '90 days']], 'Recent joiners')),
      attrInput(H, 'startDateAttribute', 'Start-date attribute (optional)', 'startDate'));
    if (!H.recentDays) H.recentDays = 30;
    if (!lcRunBar(w, H, 'joiners', 'Find missed joiners', desc, extras, function () { return { share: H.share, graceDays: H.graceDays, recentDays: H.recentDays, startDateAttribute: H.startDateAttribute || undefined }; }, renderWarnings)) return;
    var d = H.data, E = d.evidence;
    if (!E) {
      var started = d.rows.filter(function (r) { return !r.missing.length; }).length;
      w.appendChild(el('div', { className: 'bigstats' }, stat(d.rows.length - started, 'missing a birthright account', 'lose'), stat(started, 'past start date, still pre-hire', 'lose'), stat(d.checked, 'active identities checked')));
      if (d.rows.length) w.appendChild(section('Missed joiners', d.rows.length + (d.more || 0), filteredTable(H, d.rows, ['Identity', 'Identity profile', 'Created', 'Why', 'Missing accounts on'], function (r) {
        return [el('span', {}, r.person, r.email ? el('div', { className: 'muted small', text: r.email }) : null), r.profile, r.created ? r.created.slice(0, 10) : null, r.reason, r.missing.length ? el('span', {}, r.missing.map(function (m) { return pill(m, 'lose'); })) : null];
      }, 'Missed joiners')));
      return;
    }
    var T = E.totals, bad = T['Criteria met, state not applied'] + T['Joiner ran, provisioning failed'] + T['No joiner activity recorded'] + T['Joiner ran, access not in place'];
    w.appendChild(el('div', { className: 'bigstats' },
      stat(T['Criteria met, state not applied'], 'criteria met, state not applied', 'lose'), stat(T['Joiner ran, provisioning failed'], 'joiner ran, provisioning failed', 'lose'),
      stat(T['No joiner activity recorded'] + T['Joiner ran, access not in place'], 'access missing, no create recorded', 'lose'), stat(T['Joiner ran, still in progress'], 'still in progress'),
      stat(T['Joiner complete'], 'joiner complete'), stat(T.checked, 'identities checked')));
    w.appendChild(el('p', { className: 'muted', text: 'ISC has no single "joiner triggered" event, so each identity is checked three ways: what their lifecycle state is set up to grant, whether the identity profile\'s lifecycle mapping puts them in that state today (worked out with the Transform lab engine), and what ISC recorded (lifecycle changes, account activities, account creates passed or failed).' }));
    if (E.states.length) w.appendChild(section('What each lifecycle state grants', E.states.length, simpleTable(['Identity profile', 'Lifecycle state', 'Access profiles', 'Enables accounts on'], E.states.map(function (x) {
      return [x.profile, x.name + (x.enabled ? '' : ' (disabled)'), x.accessProfiles.map(function (a) { return a.name + (a.source ? ' (' + a.source + ')' : ''); }).join(', ') || '—', x.enableSources.map(function (a) { return a.name; }).join(', ') || '—'];
    }), 'Lifecycle state configuration')));
    if (d.birthright.length) w.appendChild(section('Accounts most of each profile has', d.birthright.length, simpleTable(['Identity profile', 'Active identities', 'Sources nearly everyone has'], d.birthright.map(function (b) {
      return [b.profile, b.people, b.sources.length ? b.sources.map(function (s) { return s.source + ' (' + s.share + '%)'; }).join(', ') : '—'];
    }), 'Birthright accounts per identity profile')));
    if (!bad && !T['State does not match the criteria']) w.appendChild(el('div', { className: 'banner ok' }, el('b', { text: 'No missed joiners: every identity checked has what their lifecycle state grants, or it is in progress' })));
    var tone = function (v) { return v === 'Joiner complete' ? 'gain' : v === 'Joiner ran, still in progress' || v === 'Could not tell' ? 'keep-other' : 'lose'; };
    w.appendChild(section('Identities checked', E.rows.length, filteredTable(H, E.rows, ['Identity', 'Lifecycle state', 'Verdict', 'Why', 'Recorded by ISC'], function (r) {
      var ev = r.evidence.length ? el('details', {}, el('summary', { text: r.evidence.length + ' record' + (r.evidence.length === 1 ? '' : 's') }),
        el('ul', { className: 'evlist' }, r.evidence.map(function (e) { return el('li', {}, el('span', { className: 'muted small', text: e.when ? e.when.slice(0, 16).replace('T', ' ') + ' ' : '' }), e.what, e.status ? ' ' : null, e.status ? pill(e.status.toLowerCase(), /fail|error/i.test(e.status) ? 'lose' : /pass|complete|commit/i.test(e.status) ? 'gain' : 'keep-other') : null, e.detail ? el('div', { className: 'small', text: e.detail }) : null); })))
        : el('span', { className: 'muted', text: 'nothing' });
      return [el('span', {}, r.person, el('div', { className: 'muted small', text: r.profile + (r.created ? ' · created ' + r.created.slice(0, 10) : '') })),
        el('span', {}, r.lifecycle || '—', r.criteria ? el('div', { className: 'small' + (r.criteria === r.lifecycle ? ' muted' : ''), text: 'criteria: ' + r.criteria }) : r.criteriaNote ? el('div', { className: 'muted small', text: r.criteriaNote }) : null),
        el('span', {}, pill(r.verdict, tone(r.verdict)), el('div', { className: 'muted small', text: r.reason })), r.why, ev];
    }, 'Joiner check')));
    w.appendChild(el('p', { className: 'muted small', text: 'Checked: identities missing what their lifecycle state grants, identities flagged by the birthright pattern (a source most of their identity profile has), past start dates, and everyone who joined in the period chosen. Birthright access given by roles with membership criteria is covered by the pattern, not the lifecycle state.' }));
  }

  // Warnings > Missed leavers
  function wnLeavers(w, _H, desc) {
    var H = lcState().leavers;
    if (!lcRunBar(w, H, 'leavers', 'Find missed leavers', desc, null, null, renderWarnings)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.hrDisabled, 'HR says gone, ISC says active', 'lose'), stat(T.enabledAccounts, 'enabled accounts of leavers', 'lose'), stat(T.roles, 'roles or access profiles of leavers', 'lose'), stat(T.leavers, 'leavers checked')));
    if (!d.rows.length) { w.appendChild(el('div', { className: 'banner ok' }, el('b', { text: 'No missed leavers found' }))); return; }
    var kinds = [['all', 'All gaps'], ['HR account disabled, identity active', 'HR says gone, ISC says active'], ['Left, account still enabled', 'Accounts still enabled'], ['Left, still holds a role or access profile', 'Roles and access profiles']];
    var sel = el('select', { className: 'input', style: 'width:auto', 'aria-label': 'Which gaps' }, kinds.map(function (k) { return el('option', { value: k[0], text: k[1] }); }));
    sel.value = H.kind;
    sel.addEventListener('change', function () { H.kind = sel.value; renderWarnings(); });
    var rows = H.kind === 'all' ? d.rows : d.rows.filter(function (r) { return r.kind === H.kind; });
    w.appendChild(section('Missed leavers', rows.length, filteredTable(H, rows, ['Identity', 'Lifecycle state', 'Gap', 'Detail', 'Source'], function (r) {
      return [el('span', {}, r.person, r.email ? el('div', { className: 'muted small', text: r.email }) : null), r.lifecycle, pill(r.kind, /HR/.test(r.kind) ? 'lose' : 'off'), r.detail, r.source];
    }, 'Missed leavers', sel)));
    w.appendChild(el('p', { className: 'muted small', text: '"HR says gone" means the account on the identity’s own authoritative source is disabled while ISC still treats them as active: usually the lifecycle state does not follow the HR status. Identities active after their end date are on the End dates tab.' }));
  }

  // Warnings > Mover leftovers
  function renderMovers(w) {
    var H = lcState().movers;
    var extras = el('div', { className: 'bar' }, attrInput(H, 'groupBy', 'Compare identities by attribute', 'department'),
      el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Unusual when held by under' }), numSelect(H, 'maxShare', [[2, '2% of the group'], [5, '5% of the group'], [10, '10% of the group']], 'Unusual share')));
    if (!lcRunBar(w, H, 'movers', 'Find unusual access', 'Access that almost no one else in the identity’s group has: often left over from a previous job (movers) or given as a one-off.', extras, function () { return { groupBy: H.groupBy || 'department', maxShare: H.maxShare }; }, renderWarnings)) return;
    var d = H.data;
    var people = {}; d.rows.forEach(function (r) { people[r.person] = 1; });
    w.appendChild(el('div', { className: 'bigstats' }, stat(d.rows.length, 'unusual access items', 'lose'), stat(Object.keys(people).length, 'identities'), stat(d.rows.filter(function (r) { return r.privileged; }).length, 'of them privileged', 'lose'), stat(d.groups, 'groups compared')));
    if (!d.rows.length) { w.appendChild(el('div', { className: 'banner ok' }, el('b', { text: 'No unusual access found' }))); return; }
    w.appendChild(section('Unusual access', d.rows.length + (d.more || 0), filteredTable(H, d.rows, ['Identity', 'Group (' + d.groupBy + ')', 'Access', 'Source', 'Holders in group'], function (r) {
      return [el('span', {}, r.person, r.email ? el('div', { className: 'muted small', text: r.email }) : null), r.group, el('span', {}, r.access + ' ', r.privileged ? pill('privileged', 'lose') : null, el('div', { className: 'muted small', text: r.type })), r.source, r.holders + ' of ' + fmtNum(r.groupSize)];
    }, 'Unusual access')));
    w.appendChild(el('p', { className: 'muted small', text: 'Groups need at least 10 active identities. Access held by at most 3 identities of the group, and by fewer than the share you chose, counts as unusual. ISC user levels are left out (see Warnings > ISC admins).' }));
  }

  // Audit > Admin accounts
  function renderAdminAccounts(w) {
    var H = lcState().accounts;
    var inp = el('input', { className: 'input', value: H.words, style: 'min-width:340px', 'aria-label': 'Words in account names' });
    inp.addEventListener('input', function () { H.words = inp.value; });
    var extras = el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'Words in account names' }), inp);
    if (!lcRunBar(w, H, 'accounts', 'Find accounts', 'Admin, service and test accounts that are linked to a person: often shared or privileged accounts hiding under a normal identity.', extras, function () { return { words: H.words.split(/[\s,;]+/).filter(Boolean) }; }, renderAudit)) return;
    var d = H.data;
    var leftEnabled = d.rows.filter(function (r) { return r.left && !r.disabled; }).length;
    w.appendChild(el('div', { className: 'bigstats' }, stat(d.rows.length, 'accounts found'), stat(leftEnabled, 'enabled, identity has left', 'lose'), stat(d.rows.filter(function (r) { return r.privileged; }).length, 'privileged')));
    if (!d.rows.length) { w.appendChild(el('div', { className: 'banner ok' }, el('b', { text: 'No such accounts linked to identities' }))); return; }
    w.appendChild(section('Accounts', d.rows.length + (d.more || 0), filteredTable(H, d.rows, ['Account', 'Source', 'Linked to', 'Matched', 'State'], function (r) {
      return [el('span', {}, r.account + ' ', r.privileged ? pill('privileged', 'lose') : null), r.source, el('span', {}, r.person, ' ', r.left ? pill('has left', 'lose') : null), r.word, r.disabled ? 'disabled' : 'enabled'];
    }, 'Admin and service accounts linked to identities')));
    w.appendChild(el('p', { className: 'muted small', text: 'A word matches when it is a separate part of the name: adm.alice, svc_backup and alice-test match; "sample" does not match "sa". Decide per account whether it should belong to the identity, to a service owner, or be removed.' }));
  }

  // Audit > Exceptions
  function renderExceptions(w) {
    var H = lcState().exceptions;
    if (!H.data && !H.busy) {
      H.busy = 'Loading...';
      api('/api/exceptions').then(function (d) { H.data = d; }, function (e) { H.error = errorText(e); }).then(function () { H.busy = null; if (state.au && state.au.tab === 'exceptions') renderAudit(); });
    }
    w.appendChild(el('p', { className: 'muted', text: 'Known findings someone accepted, with a reason and an end date. Until then they are left out of the instant check (on this computer and in scheduled checks), and they go into the evidence pack as your risk-acceptance register. Accept an item from the details of an instant check tile.' }));
    if (H.busy) { w.appendChild(busyBox(H.busy)); return; }
    if (H.error) { w.appendChild(el('div', { className: 'error', text: H.error })); return; }
    var mine = H.data.exceptions.filter(function (e) { return e.tenant === H.data.tenant; });
    var inForce = mine.filter(function (e) { return e.state === 'in force'; }).length;
    w.appendChild(el('div', { className: 'bigstats' }, stat(inForce, 'in force'), stat(mine.filter(function (e) { return e.state === 'expired'; }).length, 'expired: decide again', 'lose'), stat(mine.filter(function (e) { return e.state === 'ended'; }).length, 'ended')));
    if (!mine.length) { w.appendChild(el('p', { className: 'muted', text: 'No exceptions for this tenant yet.' })); return; }
    w.appendChild(section('Exceptions for this tenant', mine.length, simpleTable(['Check', 'Item', 'Reason', 'Accepted by', 'Until', 'State', 'Action'], mine.map(function (e) {
      return [e.checkLabel, e.key, e.reason, e.acceptedBy + ' (' + e.created.slice(0, 10) + ')', e.until,
        pill(e.state + (e.ended ? ' ' + e.ended.slice(0, 10) : ''), e.state === 'in force' ? 'keep-other' : e.state === 'expired' ? 'lose' : 'off'),
        e.state === 'in force' ? el('button', { className: 'btn sm', onclick: function () { endExceptionDialog(e); } }, 'End now') : null];
    }), 'Accepted exceptions')));
  }
  function endExceptionDialog(e) {
    var who = el('input', { className: 'input', placeholder: 'Your name', 'aria-label': 'Ended by' });
    var msg = el('div');
    var box = el('div', { className: 'card', role: 'dialog', 'aria-label': 'End exception', style: 'position:fixed;inset:auto 0 0 0;margin:0 auto 24px;max-width:520px;z-index:50;box-shadow:0 10px 40px rgba(0,0,0,.25)' },
      el('h3', { text: 'End this exception now?' }), el('p', { className: 'muted', text: e.checkLabel + ': ' + e.key }), who, msg,
      el('div', { className: 'bar', style: 'margin-top:10px;justify-content:flex-end' },
        el('button', { className: 'btn', onclick: function () { box.remove(); } }, 'Cancel'),
        el('button', { className: 'btn primary', onclick: function () {
          if (who.value.trim().length < 2) { msg.textContent = ''; msg.appendChild(el('div', { className: 'error', text: 'Say who ends it.' })); return; }
          api('/api/exceptions/' + e.id + '/end', 'POST', { by: who.value.trim() }).then(function () { box.remove(); lcState().exceptions.data = null; toast('Exception ended'); renderAudit(); }, function (err) { msg.textContent = ''; msg.appendChild(el('div', { className: 'error', text: errorText(err) })); });
        } }, 'End it')));
    box.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') box.remove(); });
    document.body.appendChild(box);
    who.focus();
  }
  // Instant check: accept one row as an exception
  function acceptDialog(m, key, done) {
    var inYear = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);
    var reason = el('textarea', { className: 'input', rows: '2', placeholder: 'Why this is acceptable (e.g. vendor-managed account, reviewed by the security team)', 'aria-label': 'Reason' });
    var who = el('input', { className: 'input', placeholder: 'Name and role, e.g. Priya Shah, IAM lead', 'aria-label': 'Accepted by' });
    var until = el('input', { className: 'input', type: 'date', value: inYear, 'aria-label': 'Until', style: 'max-width:180px' });
    var msg = el('div');
    var box = el('div', { className: 'card', role: 'dialog', 'aria-label': 'Accept as exception', style: 'position:fixed;inset:auto 0 0 0;margin:0 auto 24px;max-width:560px;z-index:50;box-shadow:0 10px 40px rgba(0,0,0,.25)' },
      el('h3', { text: 'Accept as an exception' }), el('p', { className: 'muted', text: m.label + ': ' + key }),
      el('label', { className: 'field' }, el('span', { className: 'lbl', text: 'Reason' }), reason),
      el('label', { className: 'field' }, el('span', { className: 'lbl', text: 'Accepted by' }), who),
      el('label', { className: 'field' }, el('span', { className: 'lbl', text: 'Until (at most two years)' }), until), msg,
      el('div', { className: 'bar', style: 'justify-content:flex-end' },
        el('button', { className: 'btn', onclick: function () { box.remove(); } }, 'Cancel'),
        el('button', { className: 'btn primary', onclick: function () {
          api('/api/exceptions', 'POST', { check: m.id, key: key, reason: reason.value, acceptedBy: who.value, until: until.value }).then(function () {
            box.remove(); lcState().exceptions.data = null; toast('Accepted until ' + until.value + '. It is left out from the next check.'); if (done) done();
          }, function (err) { msg.textContent = ''; msg.appendChild(el('div', { className: 'error', text: errorText(err) })); });
        } }, 'Accept')));
    box.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') box.remove(); });
    document.body.appendChild(box);
    reason.focus();
  }
