  // ---------- designer ----------
  var TEMPLATES = [
    { key: 'people', label: 'Identities', desc: 'One row per identity', icon: 'people', dataset: 'identities', cols: ['identity.displayName', 'identity.email', 'identity.attributes.department', 'identity.attributes.cloudLifecycleState', 'identity.manager.displayName'] },
    { key: 'people-accounts', label: 'Identities and their accounts', desc: 'One row per account of each identity', icon: 'apps', dataset: 'identities', expand: 'identity.accounts', cols: ['identity.displayName', 'identity.attributes.cloudLifecycleState', 'account.source.name', 'account.name', 'account.disabled'] },
    { key: 'people-access', label: 'Identities and their access', desc: 'One row per role, access profile or entitlement held', icon: 'layers', dataset: 'identities', expand: 'identity.access', cols: ['identity.displayName', 'identity.email', 'access.type', 'access.displayName', 'access.source.name', 'access.privileged'] },
    { key: 'accounts', label: 'Accounts', desc: 'All accounts, linked or not', icon: 'apps', dataset: 'accounts', cols: ['account.sourceName', 'account.name', 'account.nativeIdentity', 'account.uncorrelated', 'account.disabled'] },
    { key: 'entitlements', label: 'Entitlements', desc: 'Groups, profiles, permissions', icon: 'layers', dataset: 'entitlements', cols: ['entitlement.source.name', 'entitlement.name', 'entitlement.owner.name', 'entitlement.privileged', 'entitlement.requestable'] },
    { key: 'roles', label: 'Roles', desc: 'Role catalog', icon: 'layers', dataset: 'roles', cols: ['role.name', 'role.owner.name', 'role.enabled', 'role.requestable', 'role.accessProfileCount'] },
    { key: 'accessProfiles', label: 'Access profiles', desc: 'Access profile catalog', icon: 'layers', dataset: 'accessProfiles', cols: ['accessProfile.source.name', 'accessProfile.name', 'accessProfile.owner.name', 'accessProfile.enabled', 'accessProfile.requestable'] },
    { key: 'sources', label: 'Sources', desc: 'Connected applications', icon: 'db', dataset: 'sources', cols: ['source.name', 'source.type', 'source.status', 'source.owner.name', 'source.authoritative'] },
    { key: 'events', label: 'Audit events', desc: 'What happened, when, by whom', icon: 'pulse', dataset: 'events', cols: ['event.created', 'event.name', 'event.type', 'event.status', 'event.target.name', 'event.actor.name'] },
    { key: 'accessRequests', label: 'Access requests', desc: 'Requests and where they stand', icon: 'inbox', dataset: 'accessRequests', cols: ['request.created', 'request.requestedFor.name', 'request.name', 'request.type', 'request.state'] },
    { key: 'certificationItems', label: 'Review decisions', desc: 'Certification items and decisions', icon: 'cert', dataset: 'certificationItems', cols: ['item.campaign.name', 'item.certification.reviewer.name', 'item.identitySummary.name', 'item.accessSummary.access.name', 'item.decision'] },
    { key: 'activities', label: 'Account activities', desc: 'Provisioning: creates, changes, errors', icon: 'pulse', dataset: 'accountActivities', cols: ['activity.created', 'activity.action', 'activity.recipient.name', 'activity.sources', 'activity.status', 'activity.errors'] },
    { key: 'mappings', label: 'Identity mappings', desc: 'Where each identity attribute comes from', icon: 'db', dataset: 'identityProfiles', expand: 'profile.mappings', cols: ['profile.name', 'mapping.attribute', 'mapping.kind', 'mapping.source', 'mapping.sourceAttribute', 'mapping.transform'] },
    { key: 'campaigns', label: 'Campaigns', desc: 'Certification campaigns', icon: 'cert', dataset: 'campaigns', cols: ['campaign.name', 'campaign.status', 'campaign.deadline', 'campaign.totalCertifications', 'campaign.completedCertifications'] }
  ];
  function templateFor(d) {
    return TEMPLATES.filter(function (t) { return t.dataset === d.from.dataset && (t.expand || '') === (d.expand ? d.expand.path : ''); })[0];
  }
  function applyTemplate(d, t) {
    d.from = { dataset: t.dataset };
    if (t.expand) d.expand = { path: t.expand, as: t.expand === 'identity.access' ? 'access' : t.expand === 'profile.mappings' ? 'mapping' : 'account' }; else delete d.expand;
    delete d.where; delete d.joins; delete d.filter; delete d.sort; delete d.group; delete d.limit;
    Object.keys(d.params || {}).forEach(function (k) { delete d.params[k]; });
    delete d.params;
    var ds = datasetOf(t.dataset);
    d.columns = t.cols.map(function (p) {
      var root = p.split('.')[0], rest = p.split('.').slice(1).join('.');
      var list = root === (ds.alias) ? ds.fields : (ds.itemFields && ds.itemFields[(t.expand || '').split('.').slice(1).join('.')]) || [];
      var f = list.filter(function (x) { return x.path === rest; })[0];
      return { field: p, label: f ? f.label : undefined, format: f ? formatFor(f.type) : undefined };
    });
  }
  function newReport() {
    var def = { id: 'my-report-' + Date.now().toString(36), name: 'New report', category: 'My reports', from: { dataset: 'identities' } };
    applyTemplate(def, TEMPLATES[0]);
    state.current = { source: null, def: def, custom: true, isNew: true };
    state.tab = 'design';
    state.result = null;
    state.groupBy = '';
    state.runError = null;
    state.paramValues = {};
    state.dirty = true;
    renderLibrary();
    renderMain();
  }
  $('btn-new').addEventListener('click', newReport);

  function changed() { state.dirty = true; state.current.yaml = null; }
  function card(stepNo, iconName, title, hint) {
    return el('section', { className: 'card' }, el('div', { className: 'card-h' },
      el('h3', {}, stepNo ? el('span', { className: 'step', text: String(stepNo) }) : icon(iconName), title),
      hint ? el('span', { className: 'muted small', text: hint }) : null));
  }

  function renderDesign(w) {
    var c = state.current, d = c.def, ds = datasetOf(d.from.dataset);
    ensureDisc(d.from.dataset);
    var disc = state.disc[d.from.dataset] || {};

    // about
    var nameIn = el('input', { className: 'input', value: d.name });
    nameIn.addEventListener('input', function () { d.name = nameIn.value; changed(); });
    var descIn = el('input', { className: 'input', value: d.description || '', placeholder: 'What this report shows and who it is for' });
    descIn.addEventListener('input', function () { d.description = descIn.value || undefined; changed(); });
    var about = card(0, 'file', 'About this report');
    about.appendChild(el('div', { className: 'grid', style: 'grid-template-columns:1fr 2fr' },
      el('label', { className: 'field' }, el('span', { className: 'lbl', text: 'Name' }), nameIn),
      el('label', { className: 'field' }, el('span', { className: 'lbl', text: 'Description' }), descIn)));
    if (!c.custom) about.appendChild(el('div', { className: 'note', text: 'This is a ready-made report. Your changes are saved as your own copy under "My reports".' }));
    w.appendChild(about);

    // 1. data
    var tpl = templateFor(d);
    var data = card(1, null, 'What do you want a row to be?', disc.loading ? 'reading a sample of your tenant...' : disc.sampled !== undefined ? 'fields checked against ' + disc.sampled + ' records of your tenant' : '');
    data.appendChild(el('div', { className: 'tiles' }, TEMPLATES.map(function (t) {
      return el('button', { className: 'tile' + (tpl === t ? ' active' : ''), onclick: function () {
        if (tpl === t) return;
        if ((d.filter || d.where || d.group) && !confirm('Start over with "' + t.label + '"? Filters and columns are reset.')) return;
        applyTemplate(d, t); changed(); renderMain();
      } }, catIcon({ people: 'Identities', apps: 'Application owners', layers: 'Access model', db: 'Hygiene', pulse: 'Operations', inbox: 'Requests', cert: 'Certifications' }[t.icon]), el('div', {}, el('b', { text: t.label }), el('span', { text: t.desc })));
    })));
    if (!tpl) data.appendChild(el('div', { className: 'note', text: 'This report reads ' + ds.label.toLowerCase() + (d.expand ? ', one row per item of ' + d.expand.path : '') + '. Pick a tile to start over with another kind of row.' }));
    if (disc.error) data.appendChild(el('div', { className: 'note', text: 'Could not read a sample from your tenant, so only the standard fields are offered. ' + disc.error }));
    if (d.where || (d.expand && d.expand.where) || (d.joins && d.joins.length)) {
      data.appendChild(el('div', { className: 'note', text: 'This report also has built-in rules and lookups. They are kept as they are; see the YAML tab.' }));
    }
    w.appendChild(data);

    // 2. filters
    w.appendChild(filtersCard(d));

    // 3. columns or counts
    w.appendChild(columnsCard(d));

    // 4. sort and limit
    var sortCard = card(4, null, 'Order and size');
    var s0 = (d.sort && d.sort[0]) || '';
    var dir = el('select', { className: 'input' }, el('option', { value: '', text: 'A → Z, smallest, oldest first' }), el('option', { value: '-', text: 'Z → A, largest, newest first' }));
    dir.value = s0.charAt(0) === '-' ? '-' : '';
    var sortField = s0.replace(/^[-+]/, '');
    var writeSort = function () { if (sortField) d.sort = [dir.value + sortField]; else delete d.sort; changed(); };
    dir.addEventListener('change', writeSort);
    var lim = el('input', { className: 'input', type: 'number', min: '1', placeholder: 'all rows', value: d.limit || '' });
    lim.addEventListener('input', function () { var n = Number(lim.value); if (lim.value && n > 0) d.limit = Math.floor(n); else delete d.limit; changed(); });
    sortCard.appendChild(el('div', { className: 'grid' },
      el('label', { className: 'field' }, el('span', { className: 'lbl', text: 'Sort by' }), fieldSelect(d, sortField, function (v) { sortField = v; writeSort(); }, { empty: 'Report order' })),
      el('label', { className: 'field' }, el('span', { className: 'lbl', text: 'Direction' }), dir),
      el('label', { className: 'field' }, el('span', { className: 'lbl', text: 'Only the first' }), lim)));
    w.appendChild(sortCard);

    // advanced
    var search = ds.kind === 'search';
    var qv = search ? d.from.query : d.from.filter;
    var qIn = el('input', { className: 'input', value: Array.isArray(qv) ? qv.join(search ? ' AND ' : ' and ') : (qv || ''), placeholder: ds.hint || '' });
    qIn.addEventListener('input', function () {
      var key = search ? 'query' : 'filter';
      if (qIn.value.trim()) d.from[key] = qIn.value; else delete d.from[key];
      changed();
    });
    w.appendChild(el('section', { className: 'card' }, el('details', { className: 'adv' }, el('summary', { text: 'Advanced: make big reports faster' }),
      el('p', { className: 'muted small', text: search ? 'An ISC search query narrows what is read from the tenant before your filters run. Your filters above still decide the result.' : 'An ISC API filter narrows what is read from the tenant before your filters run.' }),
      el('label', { className: 'field' }, el('span', { className: 'lbl', text: search ? 'Search query' : 'API filter' }), qIn))));

    // values to try the asked filters with
    if (d.params && Object.keys(d.params).length) {
      state.paramValues = state.paramValues || {};
      var tc = card(0, 'sliders', 'Try it with', 'these are asked each time the report runs');
      tc.appendChild(paramsGrid(d.params, state.paramValues, null, d));
      w.appendChild(tc);
    }

    // actions
    var msg = el('span', { className: 'muted small' });
    w.appendChild(el('div', { className: 'actionbar' },
      el('button', { className: 'btn', onclick: function () { run(500); setTimeout(function () { var o = $('run-out'); if (o) o.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 50); } }, icon('eye'), 'Preview'),
      el('button', { className: 'btn primary', onclick: function () { save(msg); } }, icon('save'), c.custom ? 'Save' : 'Save as my report'),
      c.custom && !c.isNew ? el('button', { className: 'btn ghost danger', onclick: function () {
        if (!confirm('Delete "' + c.def.name + '"?')) return;
        api('/api/reports/' + c.def.id, 'DELETE').then(function () { state.current = null; toast('Report deleted'); loadLibrary(); }).catch(function (e) { msg.textContent = errorText(e); });
      } }, icon('trash'), 'Delete') : null,
      msg));
    w.appendChild(el('div', { id: 'run-out' }));
    renderResult();
  }

  function filtersCard(d) {
    var fc = card(2, null, 'Which rows?', 'leave empty for all');
    var f = d.filter;
    var list = !f ? [] : f.all ? f.all : f.any ? f.any : f.not ? null : [f];
    var flat = list && list.every(function (x) { return typeof x.field === 'string'; });
    if (!flat) { fc.appendChild(el('div', { className: 'muted', text: 'These filters are nested; edit them in the YAML tab.' })); return fc; }
    var mode = f && f.any ? 'any' : 'all';
    var write = function () {
      list.forEach(function (x) { if (!needsValue(x.op)) delete x.value; });
      var valid = list.filter(function (x) { return x.field; });
      if (!valid.length) delete d.filter; else if (valid.length === 1) d.filter = valid[0]; else d.filter = mode === 'any' ? { any: valid } : { all: valid };
      changed();
    };
    if (list.length > 1) {
      var modeSel = el('select', { className: 'input', style: 'width:auto' }, el('option', { value: 'all', text: 'all' }), el('option', { value: 'any', text: 'any' }));
      modeSel.value = mode;
      modeSel.addEventListener('change', function () { mode = modeSel.value; write(); });
      fc.appendChild(el('div', { className: 'joiner' }, 'Keep rows that match', modeSel, 'of these:'));
    }
    list.forEach(function (x, i) { fc.appendChild(conditionRow(d, x, function () { write(); }, function () { removeAsk(d, x); list.splice(i, 1); write(); renderMain(); })); });
    fc.appendChild(el('button', { className: 'btn', onclick: function () {
      var first = flatFields(d)[0];
      list.push({ field: first ? first.value : '', op: opsFor(first ? first.type : 'string')[0][0], value: '' });
      if (!needsValue(list[list.length - 1].op)) delete list[list.length - 1].value;
      write(); renderMain();
    } }, icon('plus'), 'Add a filter'));
    return fc;
  }

  function paramNameFor(d, label) {
    var base = label.replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/).map(function (w, i) { w = w.toLowerCase(); return i ? w.charAt(0).toUpperCase() + w.slice(1) : w; }).join('') || 'value';
    if (/^[0-9]/.test(base)) base = 'p' + base;
    var n = base, k = 2;
    while (d.params && d.params[n]) n = base + k++;
    return n;
  }
  function removeAsk(d, x) {
    var m = typeof x.value === 'string' && ASK.exec(x.value);
    if (m && d.params) { delete d.params[m[1]]; if (!Object.keys(d.params).length) delete d.params; }
  }

  function conditionRow(d, x, write, remove) {
    var info = fieldInfo(d, x.field);
    var ops = opsFor(info.type);
    if (!ops.some(function (o) { return o[0] === x.op; })) ops = ops.concat([[x.op, (state.catalog.operators.filter(function (o) { return o.op === x.op; })[0] || { label: x.op }).label]]);
    var askM = typeof x.value === 'string' && ASK.exec(x.value);
    var fieldSel = fieldSelect(d, x.field, function (v) {
      removeAsk(d, x);
      x.field = v;
      var t = fieldInfo(d, v).type;
      x.op = opsFor(t)[0][0];
      if (needsValue(x.op)) x.value = ''; else delete x.value;
      write(); renderMain();
    });
    var opSel = el('select', { className: 'input' }, ops.map(function (o) { return el('option', { value: o[0], text: o[1] }); }));
    opSel.value = x.op;
    opSel.addEventListener('change', function () {
      var wasList = x.op === 'in' || x.op === 'notIn';
      x.op = opSel.value;
      var isList = x.op === 'in' || x.op === 'notIn';
      if (!needsValue(x.op)) { removeAsk(d, x); delete x.value; }
      else if (!askM && wasList !== isList) x.value = isList ? (x.value ? [String(x.value)] : []) : (Array.isArray(x.value) ? (x.value[0] || '') : x.value || '');
      else if (askM) { var p = d.params[askM[1]]; p.type = isList ? 'list' : (x.op === 'newerThanDays' || x.op === 'olderThanDays' || info.type === 'number') ? 'number' : 'string'; }
      write(); renderMain();
    });
    var valueBox = el('div');
    if (askM) {
      var p = (d.params || {})[askM[1]] || {};
      var q = el('input', { className: 'input', value: p.description || '', placeholder: 'Question shown when running' });
      q.addEventListener('input', function () { p.description = q.value || undefined; changed(); });
      valueBox.appendChild(q);
    } else if (needsValue(x.op)) {
      valueBox.appendChild(valueEditor(d, x, info, write));
    }
    var askBox = el('input', { type: 'checkbox', checked: !!askM });
    askBox.addEventListener('change', function () {
      if (askBox.checked) {
        // Source names become a source drop-down: ask for the source, filter on its ID.
        var idField = isSourceName(x.field) ? x.field.replace(/source\.name$|source\.displayableName$/, 'source.id').replace(/sourceName$/, 'sourceId') : null;
        if (idField && flatFields(d).some(function (f) { return f.value === idField; })) { x.field = idField; x.value = Array.isArray(x.value) ? [] : ''; }
        var listOp = x.op === 'in' || x.op === 'notIn';
        var numeric = x.op === 'newerThanDays' || x.op === 'olderThanDays' || info.type === 'number';
        var name = paramNameFor(d, fieldInfo(d, x.field).label);
        d.params = d.params || {};
        var spec = { type: listOp ? 'list' : numeric ? 'number' : 'string', description: fieldInfo(d, x.field).label + (numeric && x.op !== 'eq' ? ' (days)' : '') };
        if (isSourceId(x.field)) spec.pick = 'sources';
        var cur = x.value;
        if (cur !== '' && cur !== undefined && !(Array.isArray(cur) && !cur.length) && !isSourceId(x.field)) spec['default'] = cur;
        d.params[name] = spec;
        x.value = '${' + name + '}';
        state.paramValues = state.paramValues || {};
        state.paramValues[name] = spec['default'] !== undefined ? spec['default'] : spec.type === 'list' ? [] : '';
      } else {
        var m = ASK.exec(x.value);
        var prev = m && d.params && d.params[m[1]];
        removeAsk(d, x);
        x.value = prev && prev['default'] !== undefined ? prev['default'] : (x.op === 'in' || x.op === 'notIn') ? [] : '';
      }
      write(); renderMain();
    });
    var ask = needsValue(x.op) ? el('label', { className: 'ask' }, askBox, el('span', { text: askM ? 'Asked when the report runs (and in schedules).' : 'Ask for this value each time the report runs' })) : null;
    return el('div', { className: 'cond' }, fieldSel, opSel, valueBox,
      el('button', { className: 'btn icon ghost', title: 'Remove this filter', onclick: remove }, icon('x')), ask);
  }

  function valueEditor(d, x, info, write) {
    var listOp = x.op === 'in' || x.op === 'notIn';
    var path = info.path || x.field;
    if (isSourceId(path) || isSourceName(path)) {
      return picker({ options: loadPick('sources'), multiple: listOp, value: x.value, valueKey: isSourceId(path) ? 'value' : 'label', onChange: function (v) { x.value = v; write(); }, placeholder: listOp ? 'Pick sources' : 'Pick a source' });
    }
    if (x.op === 'newerThanDays' || x.op === 'olderThanDays' || info.type === 'number') {
      var n = el('input', { className: 'input', type: 'number', value: x.value === undefined ? '' : String(x.value), placeholder: x.op === 'newerThanDays' || x.op === 'olderThanDays' ? 'days, e.g. 30' : 'number' });
      n.addEventListener('input', function () { x.value = n.value === '' ? '' : Number(n.value); write(); });
      return n;
    }
    if (listOp) {
      if (info.values && info.values.length && info.values.length <= 50) {
        return picker({ options: info.values.map(function (v) { return { value: v, label: v }; }), multiple: true, value: x.value, onChange: function (v) { x.value = v; write(); }, placeholder: 'Pick or type values' });
      }
      return tokenInput({ value: x.value, suggestions: info.values, onChange: function (v) { x.value = v; write(); } });
    }
    var id = 'sv' + Math.random().toString(36).slice(2);
    var t = el('input', { className: 'input', value: x.value === undefined ? '' : String(x.value), list: info.values && info.values.length ? id : null, placeholder: info.values && info.values.length ? 'e.g. ' + info.values.slice(0, 2).join(', ') : 'value' });
    t.addEventListener('input', function () { x.value = t.value; write(); });
    return el('div', {}, t, info.values && info.values.length ? el('datalist', { id: id }, info.values.map(function (v) { return el('option', { value: v }); })) : null);
  }

  function columnsCard(d) {
    var counting = !!(d.group && d.group.by && d.group.by.length);
    var cc = card(3, null, 'What to show', null);
    var modeSel = el('div', { className: 'chips', style: 'margin-bottom:14px' },
      el('button', { className: 'chip' + (!counting ? ' active' : ''), onclick: function () {
        if (!counting) return;
        d.columns = state.current.stash || d.columns; delete d.group; changed(); renderMain();
      } }, icon('cols'), 'A list of rows'),
      el('button', { className: 'chip' + (counting ? ' active' : ''), onclick: function () {
        if (counting) return;
        state.current.stash = clone(d.columns || []);
        var first = (d.columns && d.columns[0] && d.columns[0].field) || (flatFields(d)[0] || {}).value;
        d.group = { by: [first], countLabel: 'Count' };
        syncGroupColumns(d); changed(); renderMain();
      } }, icon('sigma'), 'Counts (summary)'));
    cc.appendChild(modeSel);
    if (counting) {
      cc.appendChild(el('p', { className: 'muted small', style: 'margin-top:0', text: 'One row per combination of these fields, with how many rows have it. Largest first.' }));
      d.group.by.forEach(function (b, i) {
        cc.appendChild(el('div', { className: 'colrow', style: 'grid-template-columns:28px 1fr auto' }, el('span', { className: 'n', text: String(i + 1) }),
          fieldSelect(d, b, function (v) { d.group.by[i] = v; syncGroupColumns(d); changed(); }, { counting: true }),
          el('button', { className: 'btn icon ghost', title: 'Remove', disabled: d.group.by.length === 1, onclick: function () { d.group.by.splice(i, 1); syncGroupColumns(d); changed(); renderMain(); } }, icon('x'))));
      });
      if (d.group.by.length < 4) cc.appendChild(fieldSelect(d, '', function (v) { if (!v) return; d.group.by.push(v); syncGroupColumns(d); changed(); renderMain(); }, { empty: '+ Also count by...', counting: true }));
      var cl = el('input', { className: 'input', value: d.group.countLabel || 'Count', style: 'max-width:260px' });
      cl.addEventListener('input', function () { d.group.countLabel = cl.value || undefined; changed(); });
      cc.appendChild(el('label', { className: 'field', style: 'margin:14px 0 0' }, el('span', { className: 'lbl', text: 'Heading of the count column' }), cl));
      return cc;
    }
    var formats = [['', 'Automatic'], ['text', 'Text'], ['date', 'Date'], ['datetime', 'Date and time'], ['daysAgo', 'Days since that date'], ['number', 'Number'], ['boolean', 'Yes / No'], ['list', 'List'], ['count', 'How many'], ['json', 'Raw']];
    d.columns = d.columns || [];
    d.columns.forEach(function (col, i) {
      var li = el('input', { className: 'input', value: col.label || '', placeholder: fieldInfo(d, col.field).label });
      li.addEventListener('input', function () { col.label = li.value || undefined; changed(); });
      var fs = el('select', { className: 'input' }, formats.map(function (x) { return el('option', { value: x[0], text: x[1] }); }));
      fs.value = col.format || '';
      fs.addEventListener('change', function () { col.format = fs.value || undefined; changed(); });
      var move = function (delta) {
        var j = i + delta;
        if (j < 0 || j >= d.columns.length) return;
        var t = d.columns[i]; d.columns[i] = d.columns[j]; d.columns[j] = t;
        changed(); renderMain();
      };
      cc.appendChild(el('div', { className: 'colrow' }, el('span', { className: 'n', text: String(i + 1) }),
        fieldSelect(d, col.field, function (v) { col.field = v; var inf = fieldInfo(d, v); col.label = inf.label; col.format = formatFor(inf.type); changed(); renderMain(); }),
        li, fs,
        el('div', { className: 'bar', style: 'gap:2px' },
          el('button', { className: 'btn icon ghost', title: 'Move up', disabled: i === 0, onclick: function () { move(-1); } }, icon('up')),
          el('button', { className: 'btn icon ghost', title: 'Move down', disabled: i === d.columns.length - 1, onclick: function () { move(1); } }, icon('down')),
          el('button', { className: 'btn icon ghost', title: 'Remove', onclick: function () { d.columns.splice(i, 1); changed(); renderMain(); } }, icon('x')))));
    });
    if (!d.columns.length) cc.appendChild(el('div', { className: 'note', text: 'Add at least one column.' }));
    var addSel = fieldSelect(d, '', function (v) {
      if (!v) return;
      var inf = fieldInfo(d, v);
      d.columns.push({ field: v, label: inf.label, format: formatFor(inf.type) });
      changed(); renderMain();
    }, { empty: '+ Add a column...' });
    addSel.style.maxWidth = '420px';
    cc.appendChild(el('div', { style: 'margin-top:10px' }, addSel));
    return cc;
  }
  function syncGroupColumns(d) {
    d.columns = d.group.by.filter(Boolean).map(function (b) { var inf = fieldInfo(d, b); return { field: b, label: inf.label, format: inf.type === 'date' ? 'date' : undefined }; });
  }

  function save(msg) {
    var c = state.current;
    var def = clone(c.def);
    if (!c.custom) {
      def.id = def.id + '-copy';
      def.name = def.name + ' (my copy)';
      var n = 2;
      while (state.reports.some(function (r) { return r.definition.id === def.id; })) def.id = c.def.id + '-copy-' + n++;
    }
    def.category = c.custom ? (def.category || 'My reports') : 'My reports';
    msg.textContent = '';
    api('/api/reports', 'POST', { definition: def }).then(function (r) {
      toast('Saved "' + def.name + '" to My reports');
      state.dirty = false;
      state.current = null;
      return loadLibrary(r.saved);
    }).catch(function (e) { msg.textContent = ''; msg.appendChild(el('span', { className: 'error', text: errorText(e) })); });
  }

