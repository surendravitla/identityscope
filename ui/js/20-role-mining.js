  // ---------- role mining (a Role tools tab) ----------
  state.mn = { attribute: 'department', minGroup: 5, minShare: 80 };
  function renderMining(w) {
    var M = state.mn;
    var attrs = identityAttrs();
    var names = attrs.map(function (a) { return a.name; });
    if (names.indexOf(M.attribute) < 0) names.unshift(M.attribute);
    var attr = el('select', { className: 'input', style: 'width:auto', 'aria-label': 'Group identities by' }, names.map(function (n) { return el('option', { value: n, text: n }); }));
    attr.value = M.attribute;
    attr.addEventListener('change', function () { M.attribute = attr.value; });
    var minG = el('input', { className: 'input', type: 'number', min: '1', value: String(M.minGroup), style: 'width:80px', 'aria-label': 'Smallest group size' });
    minG.addEventListener('input', function () { M.minGroup = Number(minG.value); });
    var share = el('select', { className: 'input', style: 'width:auto', 'aria-label': 'Held by at least' }, [60, 70, 80, 90, 100].map(function (n) { return el('option', { value: String(n), text: n + '%' }); }));
    share.value = String(M.minShare);
    share.addEventListener('change', function () { M.minShare = Number(share.value); });
    w.appendChild(el('section', { className: 'card' },
      el('p', { className: 'muted', style: 'margin-top:0', text: 'Groups identities by an identity attribute (department, job title, location...) and lists the entitlements most of each group already hold. Those are candidates for a birthright role with that attribute as membership criteria. Items an existing role already gives are marked.' }),
      el('div', { className: 'bar' }, el('span', { text: 'Group identities by' }), attr, el('span', { text: 'groups of at least' }), minG, el('span', { text: 'identities, access held by at least' }), share,
        el('button', { className: 'btn primary', disabled: !!M.busy, onclick: function () { runJobInto(M, '/api/mining/run', { attribute: M.attribute, minGroup: M.minGroup, minShare: M.minShare }, renderRoles); } }, icon('play'), 'Find candidate roles'))));
    if (M.busy) { w.appendChild(busyBox(M.busy)); return; }
    if (M.error) { w.appendChild(el('div', { className: 'error', text: M.error })); return; }
    var d = M.data;
    if (!d) return;
    d.notes.forEach(function (n) { w.appendChild(el('div', { className: 'note', text: n })); });
    var fresh = d.candidates.filter(function (c) { return c.newItems > 0; }).length;
    w.appendChild(el('div', { className: 'banner ' + (fresh ? 'warn' : 'ok') }, el('b', { text: fresh ? fresh + ' group' + (fresh > 1 ? 's have' : ' has') + ' common access no role gives yet' : 'No new candidate roles' }), el('span', { className: 'muted', text: fmtNum(d.peopleChecked) + ' active identities in ' + fmtNum(d.groups) + ' groups' }), el('span', { style: 'flex:1' }), downloads(M.job)));
    d.candidates.slice(0, 60).forEach(function (c) {
      w.appendChild(section(d.attribute + ' = ' + c.value, fmtNum(c.members) + (c.members === 1 ? ' identity' : ' identities'), el('div', {},
        simpleTable(['Entitlement', 'Source', 'Held by', 'Already in a role'], c.items.map(function (i) {
          return [i.name, i.source, i.holders + ' (' + i.share + '%)', i.covered ? el('span', { className: 'chg gain', text: 'Yes' }) : el('span', { className: 'chg lose', text: 'No' })];
        })),
        c.newItems ? el('p', { className: 'muted small', text: 'Candidate role: members where ' + d.attribute + ' is "' + c.value + '", with the ' + c.newItems + ' item' + (c.newItems > 1 ? 's' : '') + ' marked No. Check it first with "Preview a role change".' }) : null)));
    });
  }

