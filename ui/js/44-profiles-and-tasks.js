  // ---------- Access Model > What is in every access profile ----------
  function ptState() {
    if (!state.aptk) state.aptk = { profiles: { show: 'all', sourceIds: [], countHolders: true }, tasks: { days: 3, sourceOwners: true, groupMembers: true, people: [], find: {} } };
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
