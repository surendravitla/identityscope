  // ---------- role tools ----------
  function pollJob(id, onProgress, onDone, onError, misses, tenantNo) {
    // A job started on one tenant is not followed once another tenant is open.
    var no = tenantNo === undefined ? state.tenantNo : tenantNo;
    if (no !== state.tenantNo) return;
    state.activeJob = id;
    api('/api/jobs/' + id).then(function (s) {
      if (no !== state.tenantNo) return;
      if (s.state === 'running') { onProgress(s.progress + ' · ' + s.seconds + 's', s); setTimeout(function () { pollJob(id, onProgress, onDone, onError, 0, no); }, 800); }
      else if (s.state === 'error') onError(s.error);
      else onDone(s);
    }).catch(function (e) {
      if (no !== state.tenantNo) return;
      // The local program may be busy for a moment: try again for about a minute before giving up.
      var n = (misses || 0) + 1;
      if (e && e.name === 'TypeError' && n <= 20) { onProgress('Waiting for IdentityScope to answer...'); setTimeout(function () { pollJob(id, onProgress, onDone, onError, n, no); }, 3000); }
      else onError(errorText(e));
    });
  }
  function downloads(job) {
    var dl = function (f, label, primary) { return el('a', { className: 'btn sm' + (primary ? ' primary' : ''), href: '/api/jobs/' + job + '/download?format=' + f + '&k=' + encodeURIComponent(KEY), download: '' }, icon('download'), label); };
    return el('div', { className: 'bar' }, dl('xlsx', 'Excel', true), dl('csv', 'CSV'), dl('html', 'HTML'));
  }
  state.roleTab = state.roleTab || 'compare';
  state.cmp = { roles: [] };
  state.imp = { roleId: '', criteria: null, loaded: null };

  function renderRoles() {
    // The role change preview also lives on the Build & test page: redraw that page when it is open.
    if (state.page === 'build') { renderBuild(); return; }
    var outer = $('roles');
    outer.textContent = '';
    var w = el('div', { className: 'wrap', style: 'max-width:1180px' });
    outer.appendChild(w);
    w.appendChild(el('div', { className: 'rhead', style: 'margin-bottom:4px' }, catIcon('Access model'),
      el('div', {}, el('h2', { text: (ROLE_PAGE[state.page] || ROLE_PAGE.roles)[1] }), el('p', { className: 'desc', text: { compare: 'See how two to six roles overlap and differ.', impact: 'Who would gain or lose a role if its membership criteria changed.', mining: 'Groups of people who hold the same access: candidates for a role.' }[state.roleTab] + ' Read-only: nothing is changed in ISC.' }))));
    if (state.roleTab === 'compare') renderCompare(w); else if (state.roleTab === 'mining') renderMining(w); else renderImpact(w);
  }

  function renderCompare(w) {
    var c = state.cmp;
    var card = el('section', { className: 'card' }, el('div', { className: 'card-h' }, el('h3', { text: 'Pick two to six roles' })));
    card.appendChild(el('div', { className: 'runbar', style: 'margin-top:0;padding-top:0;border-top:none' },
      el('label', { className: 'field', style: 'flex:1;min-width:320px' }, el('span', { className: 'lbl', text: 'Roles' }), picker({ options: loadPick('roles'), multiple: true, value: c.roles, placeholder: 'Pick roles', onChange: function (v) { c.roles = v; } })),
      el('button', { className: 'btn primary', onclick: function () {
        c.error = null; c.data = null; c.busy = 'Starting...'; renderRoles();
        api('/api/roles/compare', 'POST', { roles: c.roles }).then(function (r) {
          c.job = r.job;
          pollJob(r.job, function (m) { c.busy = m; var p = $('cmp-progress'); if (p) p.textContent = m; }, function (s) { c.busy = null; c.data = s.extra; renderRoles(); }, function (e) { c.busy = null; c.error = e; renderRoles(); });
        }).catch(function (e) { c.busy = null; c.error = errorText(e); renderRoles(); });
      } }, icon('cols'), 'Compare')));
    w.appendChild(card);
    if (c.busy) { w.appendChild(el('section', { className: 'card' }, el('div', { className: 'progress', style: 'margin:0' }, el('span', { className: 'spinner' }), el('span', { id: 'cmp-progress', text: c.busy, style: 'flex:1' }), stopButton()))); return; }
    if (c.error) { w.appendChild(el('div', { className: 'error', text: c.error })); return; }
    var d = c.data;
    if (!d) { w.appendChild(el('div', { className: 'empty' }, el('b', { text: 'Which roles overlap?' }), 'Compare roles to find duplicates to merge, or to explain how two job roles differ.')); return; }
    w.appendChild(el('div', { className: 'rolecards' }, d.roles.map(function (r) {
      return el('div', { className: 'rolecard' }, el('h4', { text: r.name }),
        el('div', { className: 'kv' }, el('span', {}, el('b', { text: fmtNum(r.members) }), ' members'), el('span', {}, el('b', { text: String(r.accessProfiles.length) }), ' access profiles'), el('span', {}, el('b', { text: String(r.effectiveEntitlements) }), ' entitlements')),
        el('div', { className: 'kv', style: 'margin-top:4px' }, el('span', { text: 'Owner: ' + (r.owner || 'none') }), el('span', { text: r.enabled === false ? 'Disabled' : 'Enabled' }), el('span', { text: r.requestable ? 'Requestable' : 'Not requestable' })),
        el('div', { className: 'crit', text: r.criteriaText }));
    })));
    var stats = el('section', { className: 'card' });
    if (d.similarity !== undefined && d.similarity !== null) {
      var pct = Math.round(d.similarity * 100);
      stats.appendChild(el('div', { className: 'bar', style: 'justify-content:space-between' }, el('b', { text: 'Entitlement overlap of the first two roles: ' + pct + '%' }),
        el('span', { className: 'muted small', text: pct >= 80 ? 'Very similar: candidates to merge.' : pct >= 40 ? 'Partly overlapping.' : 'Mostly different.' })));
      stats.appendChild(el('div', { className: 'meter' }, el('span', { style: 'width:' + pct + '%' })));
    }
    stats.appendChild(el('div', { className: 'kv', style: 'margin-top:6px' },
      el('span', {}, el('b', { text: fmtNum(d.members.inAll) }), ' identities hold all of them'),
      d.roles.map(function (r, i) { return el('span', {}, el('b', { text: fmtNum(d.members.only[i]) }), ' only ' + r.name); })));
    w.appendChild(stats);
    var filter = c.filter || 'all';
    var chips = el('div', { className: 'chips' }, [['all', 'All access'], ['shared', 'In every role'], ['diff', 'Differences']].map(function (f) {
      return el('button', { className: 'chip' + (filter === f[0] ? ' active' : ''), text: f[1], onclick: function () { c.filter = f[0]; renderRoles(); } });
    }));
    var rows = d.items.filter(function (x) { var all = x.inRole.every(Boolean); return filter === 'all' || (filter === 'shared' ? all : !all); });
    var tcard = el('section', { className: 'card', style: 'padding:16px' }, el('div', { className: 'bar', style: 'justify-content:space-between;margin-bottom:12px' }, chips, downloads(c.job)));
    tcard.appendChild(el('div', { className: 'table-wrap' }, el('table', {},
      el('thead', {}, el('tr', {}, ['Type', 'Access', 'Source'].concat(d.roles.map(function (r) { return r.name; }), ['Granted through']).map(function (h) { return el('th', { text: h, style: 'cursor:default' }); }))),
      el('tbody', {}, rows.map(function (x) {
        return el('tr', {}, el('td', { text: x.type }), el('td', { text: x.name }), el('td', { className: x.source ? '' : 'empty-cell', text: x.source || '—' }),
          x.inRole.map(function (v) { return el('td', {}, el('span', { className: v ? 'tick' : 'dash', text: v ? '✓' : '—' })); }),
          el('td', { className: 'muted', text: x.via.join(', ') }));
      })))));
    if (!rows.length) tcard.appendChild(el('div', { className: 'empty', text: 'Nothing in this view.' }));
    w.appendChild(tcard);
  }

  var CRIT_OPS = [['EQUALS', 'is'], ['NOT_EQUALS', 'is not'], ['CONTAINS', 'contains'], ['DOES_NOT_CONTAIN', 'does not contain'], ['STARTS_WITH', 'starts with'], ['ENDS_WITH', 'ends with'], ['GREATER_THAN', '>'], ['LESS_THAN', '<'], ['GREATER_THAN_EQUALS', '≥'], ['LESS_THAN_EQUALS', '≤']];
  function newLeaf() { return { operation: 'EQUALS', key: { type: 'IDENTITY', property: 'attribute.department', sourceId: null }, stringValue: '' }; }
  function normalizeCriteria(c) {
    if (!c) return { operation: 'AND', children: [newLeaf()] };
    c = clone(c);
    if (c.operation !== 'AND' && c.operation !== 'OR') return { operation: 'AND', children: [c] };
    return c;
  }
  function identityAttrs() {
    var disc = state.disc.identities;
    if (!disc) { ensureDisc('identities'); return []; }
    return (disc.fields || []).filter(function (f) { return f.path.indexOf('attributes.') === 0; }).map(function (f) { return { name: f.path.slice(11), values: f.values }; });
  }
  function critRow(leaf, onRemove) {
    leaf.key = leaf.key || { type: 'IDENTITY', property: '', sourceId: null };
    var attrs = identityAttrs();
    var type = el('select', { className: 'input', 'aria-label': 'Condition on' }, el('option', { value: 'IDENTITY', text: 'Identity attribute' }), el('option', { value: 'ACCOUNT', text: 'Account attribute' }), el('option', { value: 'ENTITLEMENT', text: 'Entitlement' }));
    type.value = leaf.key.type;
    type.addEventListener('change', function () {
      leaf.key.type = type.value;
      leaf.key.sourceId = type.value === 'IDENTITY' ? null : leaf.key.sourceId;
      if (type.value === 'ENTITLEMENT') leaf.key.property = 'attribute.memberOf';
      renderRoles();
    });
    var src = leaf.key.type === 'IDENTITY' ? el('div', { className: 'muted small', style: 'padding:9px 4px', text: 'any source' })
      : picker({ options: loadPick('sources'), value: leaf.key.sourceId || '', placeholder: 'Pick a source', onChange: function (v) { leaf.key.sourceId = v || null; } });
    var dl1 = 'ca' + Math.random().toString(36).slice(2), dl2 = 'cv' + Math.random().toString(36).slice(2);
    var name = (leaf.key.property || '').replace(/^attribute\./, '');
    var prop = el('input', { className: 'input', value: name, placeholder: leaf.key.type === 'ENTITLEMENT' ? 'memberOf' : 'attribute name', list: leaf.key.type === 'IDENTITY' ? dl1 : null });
    prop.addEventListener('input', function () { leaf.key.property = 'attribute.' + prop.value.trim(); });
    prop.addEventListener('change', function () { renderRoles(); });
    var op = el('select', { className: 'input', 'aria-label': 'Comparison' }, CRIT_OPS.map(function (o) { return el('option', { value: o[0], text: o[1] }); }));
    op.value = leaf.operation;
    op.addEventListener('change', function () { leaf.operation = op.value; });
    var a = attrs.filter(function (x) { return x.name === name; })[0];
    var val = el('input', { className: 'input', value: leaf.stringValue || '', placeholder: leaf.key.type === 'ENTITLEMENT' ? 'entitlement value, e.g. CN=VPN Users,...' : 'value', list: a && a.values.length ? dl2 : null });
    val.addEventListener('input', function () { leaf.stringValue = val.value; });
    return el('div', { className: 'crit-row' }, type, src, el('div', {}, prop, leaf.key.type === 'IDENTITY' ? el('datalist', { id: dl1 }, attrs.map(function (x) { return el('option', { value: x.name }); })) : null),
      op, el('div', {}, val, a && a.values.length ? el('datalist', { id: dl2 }, a.values.map(function (v) { return el('option', { value: v }); })) : null),
      el('button', { className: 'btn icon ghost', title: 'Remove', onclick: onRemove }, icon('x')));
  }
  function opSelect(node) {
    var s = el('select', { className: 'input', style: 'width:auto;display:inline-block;font-weight:600', 'aria-label': 'AND or OR', title: 'AND: every condition must be true. OR: one true condition is enough.' }, el('option', { value: 'AND', text: 'AND' }), el('option', { value: 'OR', text: 'OR' }));
    s.value = node.operation;
    s.addEventListener('change', function () { node.operation = s.value; renderRoles(); });
    return s;
  }
  // The word between two conditions, so the list reads the way ISC shows it.
  function critJoin(op) {
    return el('div', { className: 'crit-join', text: op });
  }
  function renderImpact(w) {
    var im = state.imp;
    if (!im.criteria) im.criteria = normalizeCriteria(null);
    var card = el('section', { className: 'card' }, el('div', { className: 'card-h' }, el('h3', { text: 'Which role?' })));
    card.appendChild(el('div', { className: 'grid', style: 'grid-template-columns:minmax(280px,1fr) 2fr' },
      el('label', { className: 'field' }, el('span', { className: 'lbl', text: 'Role (leave empty to try criteria for a new role)' }),
        picker({ options: loadPick('roles'), value: im.roleId, placeholder: 'New role', onChange: function (v) {
          im.roleId = v; im.loaded = null; im.data = null; im.error = null;
          if (!v) { im.criteria = normalizeCriteria(null); renderRoles(); return; }
          api('/api/roles/' + v).then(function (r) { im.loaded = r; im.criteria = normalizeCriteria(r.criteria); renderRoles(); }).catch(function (e) { im.error = errorText(e); renderRoles(); });
        } })),
      im.loaded ? el('div', { className: 'field' }, el('span', { className: 'lbl', text: 'Current criteria' }), el('div', { className: 'crit', style: 'font:12.5px/1.5 ui-monospace,Consolas,monospace;background:var(--sunken);border-radius:8px;padding:9px 11px', text: im.loaded.criteriaText }),
        im.loaded.rawCriteria ? el('div', { className: 'bar', style: 'margin-top:6px;gap:10px' },
          el('button', { className: 'btn sm ghost', onclick: function () { modal('The criteria as ISC returned them', JSON.stringify(im.loaded.rawCriteria, null, 2)); } }, icon('code'), 'As ISC returned it'),
          /\(no value\)/.test(im.loaded.criteriaText) ? el('span', { className: 'muted small', text: '"(no value)" means ISC returned no value for that condition.' }) : null) : null) : el('div')));
    if (im.loaded && im.loaded.membershipType === 'IDENTITY_LIST') card.appendChild(note('This role is given to a fixed list of identities today. You can still try criteria to see who they would cover.'));
    w.appendChild(card);

    var ed = el('section', { className: 'card' }, el('div', { className: 'card-h' }, el('h3', { text: 'New criteria' }), el('span', { className: 'muted small', text: 'compared without case, like ISC' })));
    var root = im.criteria;
    ed.appendChild(el('div', { className: 'joiner' }, 'Give the role to identities who meet the conditions below, joined with', opSelect(root), el('span', { className: 'muted small', text: root.operation === 'AND' ? 'every condition must be true' : 'one true condition is enough' })));
    (root.children || []).forEach(function (ch, i) {
      var removeMe = function () { root.children.splice(i, 1); renderRoles(); };
      if (i > 0) ed.appendChild(critJoin(root.operation));
      if (ch.operation === 'AND' || ch.operation === 'OR') {
        var g = el('div', { className: 'crit-group' }, el('div', { className: 'joiner', style: 'justify-content:space-between' }, el('span', {}, 'A group of conditions joined with ', opSelect(ch)), el('button', { className: 'btn icon ghost', title: 'Remove group', onclick: removeMe }, icon('x'))));
        (ch.children || []).forEach(function (leaf, j) { if (j > 0) g.appendChild(critJoin(ch.operation)); g.appendChild(critRow(leaf, function () { ch.children.splice(j, 1); if (!ch.children.length) root.children.splice(i, 1); renderRoles(); })); });
        g.appendChild(el('button', { className: 'btn sm', onclick: function () { ch.children.push(newLeaf()); renderRoles(); } }, icon('plus'), 'Condition in this group'));
        ed.appendChild(g);
      } else ed.appendChild(critRow(ch, removeMe));
    });
    ed.appendChild(el('div', { className: 'bar', style: 'margin-top:6px' },
      el('button', { className: 'btn', onclick: function () { root.children.push(newLeaf()); renderRoles(); } }, icon('plus'), 'Add condition'),
      el('button', { className: 'btn', onclick: function () { root.children.push({ operation: root.operation === 'AND' ? 'OR' : 'AND', children: [newLeaf()] }); renderRoles(); } }, icon('plus'), 'Add group'),
      el('span', { style: 'flex:1' }),
      el('button', { className: 'btn ghost', onclick: function () { modal('Criteria as JSON (for the ISC role API, membership.criteria)', JSON.stringify(im.criteria, null, 2)); } }, icon('code'), 'Show JSON'),
      el('button', { className: 'btn primary', onclick: function () {
        im.error = null; im.data = null; im.busy = 'Starting...'; renderRoles();
        api('/api/roles/impact', 'POST', { roleId: im.roleId || undefined, criteria: im.criteria }).then(function (r) {
          im.job = r.job;
          pollJob(r.job, function (m) { im.busy = m; var p = $('imp-progress'); if (p) p.textContent = m; }, function (s) { im.busy = null; im.data = s.extra; renderRoles(); }, function (e) { im.busy = null; im.error = e; renderRoles(); });
        }).catch(function (e) { im.busy = null; im.error = errorText(e); renderRoles(); });
      } }, icon('eye'), 'Preview who is affected')));
    w.appendChild(ed);
    if (im.busy) { w.appendChild(el('section', { className: 'card' }, el('div', { className: 'progress', style: 'margin:0' }, el('span', { className: 'spinner' }), el('span', { id: 'imp-progress', text: im.busy, style: 'flex:1' }), stopButton()))); return; }
    if (im.error) { w.appendChild(el('div', { className: 'error', text: im.error })); return; }
    var d = im.data;
    if (!d) return;
    var res = el('section', { className: 'card' });
    res.appendChild(el('div', { className: 'card-h' }, el('h3', { text: 'What would change' }), downloads(im.job)));
    res.appendChild(el('div', { className: 'crit', style: 'font:12.5px/1.5 ui-monospace,Consolas,monospace;background:var(--sunken);border-radius:8px;padding:9px 11px;margin-bottom:12px', text: 'New: ' + d.newCriteria }));
    res.appendChild(el('div', { className: 'bigstats' },
      el('div', { className: 'bigstat gain' }, el('b', { text: '+' + fmtNum(d.gain) }), el('span', { text: 'would gain the role' })),
      el('div', { className: 'bigstat lose' }, el('b', { text: '−' + fmtNum(d.lose) }), el('span', { text: 'would lose it' })),
      d.role ? el('div', { className: 'bigstat' }, el('b', { text: fmtNum(d.holdersNow) }), el('span', { text: 'hold it now' })) : null,
      el('div', { className: 'bigstat' }, el('b', { text: fmtNum(d.matchNew) }), el('span', { text: 'match the new criteria' })),
      d.keepOther ? el('div', { className: 'bigstat' }, el('b', { text: fmtNum(d.keepOther) }), el('span', { text: 'keep it (given another way)' })) : null,
      el('div', { className: 'bigstat' }, el('b', { text: fmtNum(d.identitiesChecked) }), el('span', { text: 'identities checked' }))));
    d.warnings.forEach(function (x) { res.appendChild(note(x)); });
    if (d.conditions && d.conditions.length) {
      res.appendChild(el('div', { className: 'muted small', style: 'margin:14px 0 6px;font-weight:600', text: 'Each condition on its own (of ' + fmtNum(d.identitiesChecked) + ' identities)' }));
      res.appendChild(el('div', { className: 'table-wrap', style: 'margin-bottom:14px' }, el('table', {},
        el('thead', {}, el('tr', {}, ['Condition', 'Identities matching', 'Identities with any value', 'Most common values'].map(function (h) { return el('th', { text: h, style: 'cursor:default' }); }))),
        el('tbody', {}, d.conditions.map(function (c) {
          return el('tr', {}, el('td', { style: 'font-family:ui-monospace,Consolas,monospace;font-size:12.5px', text: c.text }),
            el('td', { className: 'num' }, el('span', { className: c.matches ? '' : 'chg lose', text: fmtNum(c.matches) })),
            el('td', { className: 'num', text: c.withValue === null ? '\u2014' : fmtNum(c.withValue) }),
            el('td', { className: 'muted', text: c.topValues.map(function (v) { return v.value + ' (' + fmtNum(v.count) + ')'; }).join(', ') || '\u2014' }));
        })))));
    }
    var filter = im.filter || 'all';
    res.appendChild(el('div', { className: 'chips' }, [['all', 'Everyone affected'], ['gain', 'Gain'], ['lose', 'Lose'], ['keep-other', 'Keep (other way)']].map(function (f) {
      return el('button', { className: 'chip' + (filter === f[0] ? ' active' : ''), text: f[1], onclick: function () { im.filter = f[0]; renderRoles(); } });
    })));
    var people = d.people.filter(function (p) { return filter === 'all' || p.change === filter; });
    var label = { gain: 'Gains', lose: 'Loses', 'keep-other': 'Keeps' };
    if (people.length) {
      res.appendChild(el('div', { className: 'table-wrap' }, el('table', {},
        el('thead', {}, el('tr', {}, ['Change', 'Identity', 'Email', 'Department', 'Lifecycle state', 'Manager'].map(function (h) { return el('th', { text: h, style: 'cursor:default' }); }))),
        el('tbody', {}, people.slice(0, 1000).map(function (p) {
          return el('tr', {}, el('td', {}, el('span', { className: 'chg ' + p.change, text: label[p.change] })), el('td', { text: p.name }), el('td', { text: p.email || '—' }), el('td', { text: p.department || '—' }), el('td', { text: p.lifecycleState || '—' }), el('td', { text: p.manager || '—' }));
        })))));
      if (people.length > 1000) res.appendChild(note('Showing 1,000 of ' + fmtNum(people.length) + '. Downloads contain everyone.'));
    } else res.appendChild(el('div', { className: 'empty', text: d.gain + d.lose === 0 ? 'Nobody would gain or lose the role.' : 'Nobody in this view.' }));
    w.appendChild(res);
  }

