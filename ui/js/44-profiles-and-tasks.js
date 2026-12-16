  // ---------- Access Model > What is in every access profile ----------
  function ptState() {
    if (!state.aptk) state.aptk = { profiles: { show: 'all', sourceIds: [], countHolders: true }, tasks: { days: 3, sourceOwners: true, groupMembers: true, people: [], find: {} }, corr: { sourceIds: [], show: 'all' } };
    return state.aptk;
  }
  function ptPills(findings) {
    if (!findings.length) return '';
    return el('div', {}, findings.map(function (f) { return el('span', { style: 'margin-right:4px' }, pill(f, /^Empty/.test(f) ? 'lose' : /^Nobody|^Disabled/.test(f) ? 'off' : 'keep')); }));
  }
  function renderProfileContents(w) {
    var H = ptState().profiles;
    var cb = el('input', { type: 'checkbox', checked: H.countHolders });
    cb.addEventListener('change', function () { H.countHolders = cb.checked; });
    var extras = el('div', { className: 'bar', style: 'gap:12px;align-items:flex-end' }, sourcePick(H, true, renderAudit, 'Sources (leave empty for all)'),
      el('label', { className: 'check', title: 'One search per access profile. Untick it on a tenant with thousands of access profiles if you only need the contents.' }, cb, 'Count who holds each'));
    if (!owRunBar(w, H, '/api/watch/ap-contents/run', 'Read access profiles', 'Every access profile with the entitlements inside it, as one table to filter and download. A second view lists the entitlements that sit in more than one access profile.', extras,
      function () { return { sourceIds: H.sourceIds, countHolders: H.countHolders }; }, renderAudit)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.accessProfiles, 'access profiles'), stat(T.entitlements, 'entitlements in them'), stat(T.shared, 'entitlements in more than one'), stat(T.empty, 'empty: grant nothing', 'lose'), stat(T.nobody, 'nobody holds')));
    if (!d.rows.length) { w.appendChild(el('p', { className: 'muted', text: 'No access profiles' + (H.sourceIds.length ? ' on the chosen sources.' : '.') })); return; }
    var sets = {
      all: d.rows,
      empty: d.rows.filter(function (r) { return !r.entitlement; }),
      nobody: d.rows.filter(function (r) { return r.holders === 0; })
    };
    var chips = el('div', { className: 'bar', style: 'gap:6px' }, [['all', 'Everything', sets.all.length + (d.more || 0)], ['shared', 'In more than one', d.overlaps.length], ['empty', 'Empty', T.empty], ['nobody', 'Nobody holds', T.nobody === null ? 0 : T.nobody]].map(function (o) {
      return el('button', { className: 'chip' + (H.show === o[0] ? ' active' : ''), 'aria-pressed': H.show === o[0] ? 'true' : 'false', onclick: function () { H.show = o[0]; H.q = ''; renderAudit(); } }, o[1] + ' (' + fmtNum(o[2]) + ')');
    }));
    if (H.show === 'shared') {
      w.appendChild(section('Entitlements in more than one access profile', d.overlaps.length, filteredTable(H, d.overlaps, ['Entitlement', 'Source', 'In how many', 'Access profiles'], function (r) {
        return [r.entitlement, r.source, r.profiles.length, el('div', {}, r.profiles.map(function (p) { return el('div', { className: 'small', text: p }); }))];
      }, 'Entitlements in more than one access profile', chips)));
      w.appendChild(note('When one entitlement sits in several access profiles, taking one of them away from an identity does not take the entitlement away, and reviewers certify the same access twice. It can also be on purpose, so nothing here is marked as wrong.'));
      w.appendChild(el('div', { className: 'bar', style: 'margin-top:8px;gap:10px' }, el('span', { className: 'muted small', text: 'Download this view:' }), tableExport('Entitlements in more than one access profile', ['Entitlement', 'Source', 'In how many', 'Access profiles'], function () { return d.overlaps.map(function (r) { return [r.entitlement, r.source, r.profiles.length, r.profiles.join('; ')]; }); })));
      return;
    }
    w.appendChild(section('Access profiles and their entitlements', sets[H.show].length + (H.show === 'all' ? (d.more || 0) : 0), filteredTable(H, sets[H.show], ['Access profile', 'Source', 'Owner', 'Entitlement', 'Identities holding the profile', 'What stands out'], function (r) {
      return [r.accessProfile, r.source, r.owner, r.entitlement || el('span', { className: 'muted', text: '(no entitlements)' }), r.holders === null ? '' : r.holders, ptPills(r.findings)];
    }, 'What is in every access profile', chips)));
  }

  // ---------- Access Model > Who has an entitlement ----------
  // The entitlement box stays closed until a source is chosen: a large source has tens of thousands
  // of entitlements, so they are searched by typing and never listed whole.
  function entitlementFinder(H, rerender) {
    var sourceId = H.sourceIds[0] || '';
    if (H.ent) {
      return el('div', { className: 'bar', style: 'gap:6px' }, el('span', { className: 'chip active', text: H.ent.name }),
        el('button', { className: 'btn sm', onclick: function () { H.ent = null; H.find = { q: '' }; H.data = null; H.error = null; rerender(); } }, 'Change'));
    }
    var input = el('input', { className: 'input', value: H.find.q || '', disabled: !sourceId, style: 'min-width:320px',
      placeholder: sourceId ? 'Type 3 letters of the entitlement name' : 'Select a source first', 'aria-label': 'Entitlement' });
    var list = el('div');
    var timer;
    var show = function (r) {
      list.textContent = '';
      if (!r.matches.length) { list.appendChild(el('div', { className: 'muted', style: 'padding:8px', text: 'No entitlement on this source matches.' })); return; }
      list.appendChild(el('div', { className: 'matches' }, r.matches.map(function (m) {
        return el('button', { className: 'match', onclick: function () { H.ent = { id: m.id, name: m.name }; H.data = null; H.error = null; rerender(); } },
          el('b', { text: m.name }), el('span', { className: 'muted', text: [m.attribute, m.value !== m.name ? m.value : ''].filter(Boolean).join(' · ') }));
      })));
      if (r.more) list.appendChild(el('div', { className: 'muted small', style: 'padding:6px 2px', text: 'More than 20 match. Type more letters to narrow it down.' }));
    };
    input.addEventListener('input', function () {
      H.find.q = input.value;
      clearTimeout(timer);
      timer = setTimeout(function () {
        if (H.find.q.trim().length < 3) { list.textContent = ''; return; }
        var asked = H.find.q;
        api('/api/entitlements/find?source=' + encodeURIComponent(sourceId) + '&q=' + encodeURIComponent(asked)).then(function (r) {
          if (asked === H.find.q) show(r);
        }).catch(function (e) { list.textContent = ''; list.appendChild(el('div', { className: 'error', text: errorText(e) })); });
      }, 300);
    });
    return el('div', {}, input, list);
  }
  function reachPills(r) {
    return el('div', {}, r.findings.map(function (f) { return el('span', { style: 'margin-right:4px' }, pill(f, /^Not active|^No role|^Not through/.test(f) ? 'lose' : 'off')); }));
  }
  function renderEntitlementReach(w) {
    var S = ptState();
    if (!S.reach) S.reach = { sourceIds: [], ent: null, find: { q: '' }, show: 'all' };
    var H = S.reach;
    H.onSources = function () { H.ent = null; H.find = { q: '' }; H.data = null; H.error = null; renderAudit(); };
    var extras = el('div', { className: 'bar', style: 'gap:12px;align-items:flex-start' }, sourcePick(H, false, renderAudit, 'Source'),
      el('label', { className: 'field', style: 'margin:0;min-width:320px' }, el('span', { className: 'lbl', text: 'Entitlement' }), entitlementFinder(H, renderAudit)));
    w.appendChild(el('div', { className: 'bar', style: 'margin-bottom:14px;align-items:flex-end' },
      el('span', { className: 'muted', style: 'flex:1;min-width:260px', text: 'Pick a source, then an entitlement, to see the roles that contain it and every identity that holds it, with the role it comes through.' }), extras,
      el('button', { className: 'btn primary', disabled: !!H.busy || !H.ent, onclick: function () { runJobInto(H, '/api/watch/entitlement-reach/run', { entitlementId: H.ent.id }, renderAudit); } }, icon('play'), H.data ? 'Read again' : 'Show who has it')));
    if (H.busy) { w.appendChild(busyBox(H.busy)); return; }
    if (H.error) { w.appendChild(el('div', { className: 'error', text: H.error })); return; }
    if (!H.data) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.roles, 'roles contain it'), stat((d.profiles || []).length, 'access profiles contain it'), stat(T.holders, 'identities hold it'), stat(T.oneRole, 'through one role'), stat(T.severalRoles, 'through two or more roles'), stat(T.direct, 'assigned directly', 'lose'), stat(T.noRole, 'no role found for it', 'lose')));
    w.appendChild(section('Roles that contain ' + d.entitlement, d.roles.length, d.roles.length
      ? simpleTable(['Role', 'How the role grants it', 'Role owner', 'Identities with this role and the entitlement'], d.roles.map(function (r) {
        return [el('span', {}, el('b', { text: r.role }), r.enabled ? null : el('span', { className: 'muted small', text: ' (disabled)' })), r.how, r.owner || el('span', { className: 'muted', text: 'no owner' }), fmtNum(r.holders)];
      }), 'Roles that contain ' + d.entitlement)
      : el('p', { className: 'muted', text: 'No role contains this entitlement, directly or through an access profile.' })));
    if ((d.profiles || []).length) w.appendChild(section('Access profiles that contain ' + d.entitlement, d.profiles.length,
      simpleTable(['Access profile', 'Roles that contain it', 'Identities with this access profile and the entitlement'], d.profiles.map(function (p) {
        return [el('b', { text: p.accessProfile }), p.roles.length ? p.roles.join(', ') : el('span', { className: 'muted', text: 'in no role' }), fmtNum(p.holders)];
      }), 'Access profiles that contain ' + d.entitlement)));
    if (!d.rows.length) { w.appendChild(el('p', { className: 'muted', text: 'Nobody holds this entitlement.' })); (d.notes || []).forEach(function (n) { w.appendChild(note(n)); }); return; }
    var sets = {
      all: d.rows,
      several: d.rows.filter(function (r) { return r.kind === 'roles'; }),
      direct: d.rows.filter(function (r) { return r.kind === 'direct'; }),
      norole: d.rows.filter(function (r) { return r.kind === 'profile' || r.kind === 'unknown'; }),
      left: d.rows.filter(function (r) { return r.left; })
    };
    var chips = el('div', { className: 'bar', style: 'gap:6px' }, [['all', 'All', T.holders], ['several', 'Through two or more roles', T.severalRoles], ['direct', 'Assigned directly', T.direct], ['norole', 'No role found', T.noRole], ['left', 'Not active', sets.left.length]].map(function (o) {
      return el('button', { className: 'chip' + (H.show === o[0] ? ' active' : ''), 'aria-pressed': H.show === o[0] ? 'true' : 'false', onclick: function () { H.show = o[0]; H.q = ''; renderAudit(); } }, o[1] + ' (' + fmtNum(o[2]) + ')');
    }));
    w.appendChild(section('Identities that hold ' + d.entitlement, sets[H.show].length, filteredTable(H, sets[H.show], ['Identity', 'Lifecycle state', 'Account', 'Through', 'What stands out'], function (r) {
      return [el('div', {}, el('a', { href: '#', onclick: function (e) { e.preventDefault(); openIdentity(r.id, 'rmcomp'); } }, el('b', { text: r.identity })), el('div', { className: 'muted small', text: r.email })),
        r.lifecycle, r.account,
        r.through.length ? el('div', {}, r.through.map(function (x) { return el('span', { style: 'margin-right:4px' }, pill(x, r.kind === 'role' || r.kind === 'roles' ? 'keep' : 'off')); })) : el('span', { className: 'muted', text: 'not known' }),
        reachPills(r)];
    }, 'Identities that hold ' + d.entitlement, chips)));
    (d.notes || []).forEach(function (n) { w.appendChild(note(n)); });
  }

  // ---------- Warnings > Manual tasks ----------
  function wnManualTasks(w, _H, desc) {
    var H = ptState().tasks;
    w.appendChild(el('div', { className: 'callout', style: 'background:var(--accent-soft);color:var(--text);border:1px solid var(--line2)' },
      el('b', { text: 'What this page cannot see. ' }),
      'ISC has no list of all open tasks in a tenant, only the tasks of one holder at a time. This page asks for the people most likely to hold tasks: source owners and governance group members, plus anyone you add below. A task held by someone else is not found. It makes one call to ISC per person, so a tenant with many owners takes a while. It needs an org admin’s sign-in or token, and it only reads: no task is completed, forwarded or approved.'));
    var box = function (key, label) {
      var c = el('input', { type: 'checkbox', checked: H[key] });
      c.addEventListener('change', function () { H[key] = c.checked; });
      return el('label', { className: 'check' }, c, label);
    };
    var chosen = el('div', { className: 'bar', style: 'gap:6px;margin-top:6px' }, H.people.map(function (p) {
      return el('span', { className: 'pill off' }, p.name + ' ', el('button', { className: 'linklike', 'aria-label': 'Remove ' + p.name, onclick: function () { H.people = H.people.filter(function (x) { return x.id !== p.id; }); renderWarnings(); } }, '×'));
    }));
    var finder = identityFinder(H.find, function (p) {
      if (!H.people.some(function (x) { return x.id === p.id; })) H.people.push(p);
      H.find.q = '';
      renderWarnings();
    }, 'Also ask for this identity (name, username or email)');
    w.appendChild(el('section', { className: 'card' }, el('div', { className: 'card-h' }, el('h3', { text: 'Whose tasks to read' })),
      el('div', { className: 'bar', style: 'gap:18px;align-items:flex-start' }, box('sourceOwners', 'Owners of sources'), box('groupMembers', 'Members of governance groups'), el('div', { style: 'min-width:320px;flex:1' }, finder, chosen))));
    var sel = daysSelect(H, [[1, 'Flag after 1 day'], [3, 'Flag after 3 days'], [7, 'Flag after 7 days'], [14, 'Flag after 14 days'], [30, 'Flag after 30 days']], 'Flag a task after');
    if (!owRunBar(w, H, '/api/watch/manual-tasks/run', 'Read tasks', desc, sel, function () { return { days: H.days, sourceOwners: H.sourceOwners, groupMembers: H.groupMembers, identityIds: H.people.map(function (p) { return p.id; }) }; }, renderWarnings)) return;
    var d = H.data, T = d.totals, A = d.asked;
    w.appendChild(note('Asked ' + fmtNum(T.owners) + ' people: ' + fmtNum(A.sourceOwners) + ' source owners, ' + fmtNum(A.groupMembers) + ' governance group members' + (A.named ? ' and ' + fmtNum(A.named) + ' you added' : '') + '. Someone who is both is asked once.'));
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.owners, 'people asked'), stat(T.open, 'open tasks'), stat(T.old, 'open 7 days or longer', 'lose'), stat(T.forLeavers, 'for an identity who left', 'lose'), stat(T.ownerLeft, 'held by someone who left', 'lose')));
    if (!d.rows.length) { w.appendChild(el('p', { className: 'muted', text: 'None of the people asked has an open task.' })); return; }
    w.appendChild(section('Open tasks', d.rows.length + (d.more || 0), filteredTable(H, d.rows, ['Task', 'For', 'Waiting on', 'Requested by', 'Open for', 'What stands out'], function (r) {
      return [r.task, r.forWhom ? el('span', {}, r.forWhom, r.forLeft ? el('span', { className: 'muted small', text: ' (left)' }) : null) : '', el('span', {}, r.owner, r.ownerLeft ? el('span', { className: 'muted small', text: ' (left)' }) : null), r.requestedBy,
        r.days === null ? '' : r.days + (r.days === 1 ? ' day' : ' days'),
        r.findings.length ? el('div', {}, r.findings.map(function (f, i) { return el('span', { style: 'margin-right:4px' }, pill(f, r.level === 'bad' && (i === 0 || !/^Waiting/.test(f)) ? 'lose' : 'keep')); })) : ''];
    }, 'Open manual tasks')));
    w.appendChild(section('Per person', d.perOwner.length, simpleTable(['Waiting on', 'Open tasks', 'Oldest'], d.perOwner.map(function (r) { return [r.owner, r.open, r.oldestDays === null ? '' : r.oldestDays + (r.oldestDays === 1 ? ' day' : ' days')]; }), 'Open tasks per person')));
  }

  // ---------- Warnings > Uncorrelated account diagnosis ----------
  var CORR_TONE = { empty: 'lose', none: 'lose', close: 'keep', several: 'keep', now: 'off', 'not-evaluated': 'off', 'no-settings': 'lose' };
  function wnCorrelation(w, _H, desc) {
    var H = ptState().corr;
    if (!owRunBar(w, H, '/api/watch/correlation-diagnosis/run', 'Diagnose accounts', desc + ' Pick one source.', sourcePick(H, false, renderWarnings, 'Source'), function () { return { sourceIds: H.sourceIds }; }, renderWarnings)) return;
    var d = H.data, T = d.totals, R = d.reasons;
    var rules = el('section', { className: 'card', style: 'border-left:4px solid var(--accent)' }, el('div', { className: 'card-h' }, el('h3', { text: 'How ' + d.source + ' matches accounts to identities' })));
    if (d.rules.length) d.rules.forEach(function (r, i) {
      rules.appendChild(el('div', { style: 'margin:4px 0' }, d.rules.length > 1 ? el('span', { className: 'muted small', text: (i + 1) + '. ' }) : null, 'Account attribute ', el('code', { text: r.accountAttribute }), r.operation === 'EQ' ? ' equals identity attribute ' : ' ' + r.operation + ' identity attribute ', el('code', { text: r.identityAttribute }),
        el('span', { className: 'muted small', text: r.ignoreCase ? '  (upper and lower case do not matter)' : '  (upper and lower case must match)' }), r.evaluated ? null : el('span', { className: 'muted small', text: '  not worked out on this page' })));
    });
    else rules.appendChild(el('p', { className: 'muted', style: 'margin:0', text: d.codeRule ? 'This source has no attribute settings; it links accounts with the rule "' + d.codeRule + '".' : 'This source has no correlation settings in ISC.' }));
    if (d.rules.length > 1) rules.appendChild(el('p', { className: 'muted small', style: 'margin:6px 0 0', text: 'ISC tries them in this order and takes the first that finds an identity.' }));
    rules.appendChild(el('p', { className: 'muted small', style: 'margin:6px 0 0', text: 'From the source\u2019s correlation settings in ISC.' + (d.codeRule && d.rules.length ? ' It also has the rule "' + d.codeRule + '", which cannot be run here.' : '') }));
    w.appendChild(rules);
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.accounts, 'uncorrelated accounts'), stat(T.empty, 'nothing to match on', 'lose'), stat(T.none, 'no identity has the value', 'lose'), stat(T.close, 'close, but not equal'), stat(T.several, 'more than one identity'), stat(T.now, 'match now')));
    if (!d.rows.length) { w.appendChild(el('p', { className: 'muted', text: 'This source has no uncorrelated accounts.' })); return; }
    var keys = ['empty', 'none', 'close', 'several', 'now', 'not-evaluated', 'no-settings'].filter(function (k) { return T[k] > 0; });
    if (H.show !== 'all' && keys.indexOf(H.show) < 0) H.show = 'all';
    var chips = el('div', { className: 'bar', style: 'gap:6px' }, [['all', 'All', T.accounts]].concat(keys.map(function (k) { return [k, R[k], T[k]]; })).map(function (o) {
      return el('button', { className: 'chip' + (H.show === o[0] ? ' active' : ''), 'aria-pressed': H.show === o[0] ? 'true' : 'false', onclick: function () { H.show = o[0]; H.q = ''; renderWarnings(); } }, o[1] + ' (' + fmtNum(o[2]) + ')');
    }));
    var list = H.show === 'all' ? d.rows : d.rows.filter(function (r) { return r.reason === H.show; });
    w.appendChild(section('Accounts', list.length, filteredTable(H, list, ['Account', 'What ISC tried to match', 'Reason', 'Identity', 'What it means'], function (r) {
      return [el('span', {}, el('b', { text: r.account }), r.disabled ? el('span', { className: 'muted small', text: ' (disabled)' }) : null), r.tried ? el('code', { text: r.tried }) : '', pill(R[r.reason], CORR_TONE[r.reason]), r.identity, el('span', { className: 'muted', text: r.meaning })];
    }, 'Uncorrelated account diagnosis', chips)));
    if (d.more) w.appendChild(note(fmtNum(d.more) + ' more are in the download only.'));
  }
