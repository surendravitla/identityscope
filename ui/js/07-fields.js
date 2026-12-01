  // ---------- fields ----------
  var ALIAS_LABEL = { profile: 'Identity profile', mapping: 'Mapping', identity: 'Identity', account: 'Account', access: 'Access item', entitlement: 'Entitlement', source: 'Source', role: 'Role', accessProfile: 'Access profile', event: 'Audit event', activity: 'Account activity', campaign: 'Campaign', item: 'Review item', request: 'Access request', request2: 'Request' };
  function datasetOf(name) { return state.catalog.datasets.filter(function (d) { return d.name === name; })[0]; }
  function ensureDisc(dataset) {
    if (state.disc[dataset]) return;
    state.disc[dataset] = { loading: true };
    api('/api/discover/' + dataset).then(function (r) { state.disc[dataset] = r; }, function (e) { state.disc[dataset] = { error: errorText(e) }; })
      .then(function () {
        if (state.page === 'build' && state.bt && state.bt.tab === 'roles' && dataset === 'identities' && !state.imp.busy) { renderBuild(); return; }
        if (!$('roles').classList.contains('hidden')) { if (dataset === 'identities' && ((state.roleTab === 'impact' && !state.imp.busy) || (state.roleTab === 'mining' && !state.mn.busy))) renderRoles(); return; }
        if (state.current && !state.running && state.tab !== 'yaml' && state.current.def.from.dataset === dataset) renderMain();
      });
  }
  /** Field choices grouped by alias. Each field: { value, label, type, values, path }. */
  function fieldChoices(d, forCounting) {
    var ds = datasetOf(d.from.dataset);
    if (!ds) return [];
    var disc = state.disc[d.from.dataset];
    var discOk = disc && disc.fields;
    var groups = [];
    function addGroup(alias, label, catalog, found) {
      var byPath = {};
      (found || []).forEach(function (f) { byPath[f.path] = f; });
      var known = [], extra = [];
      (catalog || []).forEach(function (f) {
        if (f.type === 'object' || (forCounting && f.type === 'list' && !f.expandable && f.path !== 'tags')) return;
        if (f.expandable) return;
        var df = byPath[f.path];
        known.push({ value: alias + '.' + f.path, label: f.label, type: f.type, values: df ? df.values : [], path: f.path });
      });
      (found || []).forEach(function (f) {
        if (f.known || f.type === 'object') return;
        if ((catalog || []).some(function (c) { return c.path === f.path || f.path.indexOf(c.path + '.') === 0 && c.expandable; })) return;
        extra.push({ value: alias + '.' + f.path, label: f.label, type: f.type, values: f.values, path: f.path });
      });
      if (known.length) groups.push({ label: label, fields: known });
      if (extra.length) groups.push({ label: label + ': more found in your tenant', fields: extra });
    }
    var root = d.from.as || ds.alias;
    addGroup(root, ALIAS_LABEL[root] || ds.label, ds.fields, discOk ? disc.fields : null);
    if (d.expand) {
      var key = d.expand.path.split('.').slice(1).join('.');
      var items = ds.itemFields && ds.itemFields[key];
      if (items) addGroup(d.expand.as, ALIAS_LABEL[d.expand.as] || d.expand.as, items, discOk && disc.items ? disc.items[key] : null);
    }
    (d.joins || []).forEach(function (j) {
      var jd = datasetOf(j.dataset);
      if (jd) addGroup(j.as, (ALIAS_LABEL[j.as] || jd.label) + ' (looked up)', jd.fields, null);
    });
    return groups;
  }
  function flatFields(d) { return [].concat.apply([], fieldChoices(d).map(function (g) { return g.fields; })); }
  function fieldInfo(d, value) {
    var f = flatFields(d).filter(function (x) { return x.value === value; })[0];
    return f || { value: value, label: value, type: 'string', values: [] };
  }
  function fieldSelect(d, value, onChange, opts) {
    opts = opts || {};
    var s = el('select', { className: 'input' });
    if (opts.empty) s.appendChild(el('option', { value: '', text: opts.empty }));
    var found = false;
    fieldChoices(d, opts.counting).forEach(function (g) {
      s.appendChild(el('optgroup', { label: g.label }, g.fields.map(function (f) { if (f.value === value) found = true; return el('option', { value: f.value, text: f.label }); })));
    });
    if (value && !found) s.insertBefore(el('option', { value: value, text: value }), s.firstChild);
    s.value = value || '';
    s.addEventListener('change', function () { onChange(s.value); });
    return s;
  }
  function isSourceId(path) { return /(^|\.)source\.id$|(^|\.)sourceId$/.test(path); }
  function isSourceName(path) { return /(^|\.)source\.name$|(^|\.)sourceName$|(^|\.)source\.displayableName$/.test(path); }
  function formatFor(type) { return type === 'date' ? 'date' : type === 'boolean' ? 'boolean' : type === 'number' ? 'number' : type === 'list' ? 'list' : undefined; }

  // operators shown for each kind of field
  var OPS_BY_TYPE = {
    string: [['eq', 'is'], ['ne', 'is not'], ['in', 'is one of'], ['notIn', 'is none of'], ['contains', 'contains'], ['notContains', 'does not contain'], ['startsWith', 'starts with'], ['endsWith', 'ends with'], ['exists', 'has a value'], ['missing', 'is empty'], ['matches', 'matches pattern']],
    list: [['eq', 'includes'], ['in', 'includes one of'], ['notIn', 'includes none of'], ['contains', 'has an item containing'], ['exists', 'is not empty'], ['missing', 'is empty']],
    boolean: [['isTrue', 'is Yes'], ['isFalse', 'is No'], ['missing', 'is empty']],
    number: [['eq', '='], ['ne', '≠'], ['gt', '>'], ['gte', '≥'], ['lt', '<'], ['lte', '≤'], ['exists', 'has a value'], ['missing', 'is empty']],
    date: [['newerThanDays', 'in the last (days)'], ['olderThanDays', 'more than (days) ago'], ['exists', 'has a value'], ['missing', 'is empty']]
  };
  function opsFor(type) { return OPS_BY_TYPE[type] || OPS_BY_TYPE.string; }
  function needsValue(op) { var o = state.catalog.operators.filter(function (x) { return x.op === op; })[0]; return o ? o.needsValue : true; }
  var ASK = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/;

