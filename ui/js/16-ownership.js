  // ---------- ownership (a Lookup tab) ----------
  state.ow = { filter: '', owner: null };
  function renderOwnership(w) {
    var O = state.ow;
    w.appendChild(el('div', { className: 'bar', style: 'margin-bottom:14px' }, el('span', { className: 'muted', style: 'flex:1', text: 'Who owns sources, roles, access profiles, entitlements, workflows and identity profiles, and what is owned by identities who left. Reads every entitlement, so it takes a while on big tenants.' }),
      el('button', { className: 'btn primary', disabled: !!O.busy, onclick: function () { runJobInto(O, '/api/ownership/run', {}, renderLookup); } }, icon('play'), O.data ? 'Read again' : 'Read ownership')));
    if (O.busy) { w.appendChild(busyBox(O.busy)); return; }
    if (O.error) { w.appendChild(el('div', { className: 'error', text: O.error })); return; }
    var d = O.data;
    if (!d) return;
    d.notes.forEach(function (n) { w.appendChild(el('div', { className: 'note', text: n })); });
    var types = ['Source', 'Role', 'Access profile', 'Entitlement', 'Workflow', 'Identity profile'];
    w.appendChild(el('div', { className: 'bigstats' }, types.map(function (ty) {
      var total = d.totals[ty] || 0, un = d.unowned[ty] || 0;
      return el('div', { className: 'bigstat' + (un ? ' lose' : '') }, el('b', { text: fmtNum(un) }), el('span', { text: ty.toLowerCase() + 's without owner (of ' + fmtNum(total) + ')' }));
    })));
    var ownerWord = function (st) { return st === 'not found' ? 'no longer in ISC' : st; };
    var left = d.owners.filter(function (o) { return o.status !== 'active'; });
    w.appendChild(el('div', { className: 'banner ' + (d.orphaned.length ? 'bad' : 'ok') }, el('b', { text: d.orphaned.length ? fmtNum(d.orphaned.length) + ' objects are owned by ' + left.length + ' identities who left or no longer exist' : 'Every owner is an active identity' }), el('span', { style: 'flex:1' }), downloads(O.job)));
    if (d.orphaned.length) w.appendChild(section('Owned by identities who left (hand these over)', d.orphaned.length, simpleTable(['Type', 'Object', 'Source', 'Owner', 'Owner status'], d.orphaned.slice(0, 1000).map(function (x) { return [x.type, x.name, x.source, x.ownerName, el('span', { className: 'chg lose', text: ownerWord(x.ownerStatus) + (x.lifecycleState ? ' (' + x.lifecycleState + ')' : '') })]; }))));
    var f = el('input', { className: 'input', placeholder: 'Filter owners...', value: O.filter, style: 'max-width:280px' });
    var box = el('div');
    var draw = function () {
      var q = O.filter.toLowerCase();
      box.textContent = '';
      box.appendChild(simpleTable(['Owner', 'Status', 'Sources', 'Roles', 'Access profiles', 'Entitlements', 'Workflows', 'Identity profiles', 'Total'], d.owners.filter(function (o) { return !q || (o.name + ' ' + (o.email || '')).toLowerCase().indexOf(q) >= 0; }).slice(0, 500).map(function (o) {
        return [el('button', { className: 'btn link', style: 'padding:0', text: o.name, onclick: function () { O.owner = o.id; renderLookup(); } }), el('span', { className: 'chg ' + (o.status === 'active' ? 'gain' : 'lose'), text: ownerWord(o.status) }), o.counts['Source'] || 0, o.counts['Role'] || 0, o.counts['Access profile'] || 0, o.counts['Entitlement'] || 0, o.counts['Workflow'] || 0, o.counts['Identity profile'] || 0, o.total];
      })));
    };
    f.addEventListener('input', function () { O.filter = f.value; draw(); });
    w.appendChild(section('Owners', d.owners.length, el('div', {}, el('div', { style: 'margin-bottom:10px' }, f), box)));
    draw();
    if (O.owner) {
      var who = d.owners.filter(function (o) { return o.id === O.owner; })[0];
      var mine = d.objects.filter(function (x) { return x.ownerId === O.owner; });
      w.appendChild(section('Owned by ' + (who ? who.name : '?'), mine.length, simpleTable(['Type', 'Object', 'Source'], mine.slice(0, 2000).map(function (x) { return [x.type, x.name, x.source]; }))));
    }
  }

