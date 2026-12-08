  // ---------- pickers ----------
  function loadPick(kind) {
    if (!state.picks[kind]) state.picks[kind] = api('/api/pick/' + kind).then(function (r) { return r.options; }).catch(function (e) { delete state.picks[kind]; throw e; });
    return state.picks[kind];
  }
  /**
   * A drop-down with search. opts: { options: Promise<[{value,label,hint}]> | array, multiple, value, onChange, placeholder, valueKey }
   * valueKey 'label' stores the names instead of the IDs.
   */
  function picker(opts) {
    var multiple = !!opts.multiple;
    var key = opts.valueKey || 'value';
    var selected = multiple ? (Array.isArray(opts.value) ? opts.value.slice() : opts.value ? String(opts.value).split(',').map(function (s) { return s.trim(); }).filter(Boolean) : []) : (opts.value ? [String(opts.value)] : []);
    var all = null, failed = null;
    var wrap = el('div', { className: 'picker' });
    var btn = el('button', { type: 'button', className: 'picker-btn' });
    wrap.appendChild(btn);
    var pop = null;
    function labelOf(v) {
      if (!all) return v;
      var o = all.filter(function (x) { return x[key] === v; })[0];
      return o ? o.label : v;
    }
    function emit() { opts.onChange(multiple ? selected.slice() : (selected[0] || '')); }
    function drawBtn() {
      btn.textContent = '';
      if (!selected.length) btn.appendChild(el('span', { className: 'ph', text: opts.placeholder || (multiple ? 'All (pick to narrow)' : 'Choose...') }));
      selected.forEach(function (v) {
        btn.appendChild(el('span', { className: 'tok' }, el('span', { text: labelOf(v) }), el('button', { type: 'button', title: 'Remove', text: '×', onclick: function (e) {
          e.stopPropagation();
          selected = selected.filter(function (x) { return x !== v; });
          drawBtn(); emit(); if (pop) drawList();
        } })));
      });
      btn.appendChild(el('span', { className: 'chev' }, icon('chev')));
    }
    var search, list, foot;
    function drawList() {
      list.textContent = '';
      if (failed) { list.appendChild(el('div', { className: 'error', text: failed })); return; }
      if (!all) { list.appendChild(el('div', { className: 'progress' }, el('span', { className: 'spinner' }), 'Loading from your tenant...')); return; }
      var q = search.value.trim().toLowerCase();
      var shown = all.filter(function (o) { return !q || (o.label + ' ' + (o.hint || '')).toLowerCase().indexOf(q) >= 0; });
      shown.slice(0, 300).forEach(function (o) {
        var on = selected.indexOf(o[key]) >= 0;
        var row = el('label', { className: 'opt' });
        if (multiple) row.appendChild(el('input', { type: 'checkbox', checked: on }));
        row.appendChild(el('span', { text: o.label, style: on && !multiple ? 'font-weight:600;color:var(--accent)' : '' }));
        if (o.hint) row.appendChild(el('span', { className: 'hint', text: o.hint }));
        row.addEventListener('click', function (e) {
          e.preventDefault();
          if (multiple) {
            if (on) selected = selected.filter(function (x) { return x !== o[key]; }); else selected.push(o[key]);
            drawList();
          } else { selected = [o[key]]; close(); }
          drawBtn(); emit();
        });
        list.appendChild(row);
      });
      // Free typing: a value that is not in the list can still be used (the comparison ignores upper and lower case).
      var typed = search.value.trim();
      if (opts.allowCustom && typed && !all.some(function (o) { return String(o[key]).toLowerCase() === q || String(o.label).toLowerCase() === q; }) && selected.indexOf(typed) < 0) {
        var use = el('label', { className: 'opt' }, el('span', { text: 'Use "' + typed + '"', style: 'font-weight:600;color:var(--accent)' }), el('span', { className: 'hint', text: 'typed, not in the list' }));
        use.addEventListener('click', function (e) { e.preventDefault(); if (multiple) selected.push(typed); else selected = [typed]; search.value = ''; drawBtn(); emit(); if (multiple) drawList(); else close(); });
        list.appendChild(use);
      } else if (!shown.length) list.appendChild(el('div', { className: 'muted small', style: 'padding:8px', text: 'Nothing matches.' }));
      if (shown.length > 300) list.appendChild(el('div', { className: 'muted small', style: 'padding:8px', text: 'Showing 300 of ' + shown.length + '. Type to narrow.' }));
      foot.textContent = '';
      foot.appendChild(el('span', { text: all.length + ' in your tenant' + (multiple ? ' · ' + selected.length + ' picked' : '') }));
      if (selected.length) foot.appendChild(el('button', { type: 'button', className: 'btn link', text: 'Clear', onclick: function () { selected = []; drawBtn(); emit(); drawList(); } }));
    }
    function open() {
      if (pop) return;
      search = el('input', { className: 'input', placeholder: opts.allowCustom ? 'Search, or type your own...' : 'Search...' });
      list = el('div', { className: 'pop-list' });
      foot = el('div', { className: 'pop-foot' });
      pop = el('div', { className: 'pop' }, search, list, foot);
      wrap.appendChild(pop);
      search.addEventListener('input', drawList);
      search.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
      drawList();
      setTimeout(function () { search.focus(); document.addEventListener('mousedown', outside); }, 0);
    }
    function close() { if (pop) { pop.remove(); pop = null; document.removeEventListener('mousedown', outside); } }
    function outside(e) { if (!wrap.contains(e.target)) close(); }
    btn.addEventListener('click', function () { if (pop) close(); else open(); });
    Promise.resolve(opts.options).then(function (o) { all = o; drawBtn(); if (pop) drawList(); }, function (e) { failed = errorText(e); if (pop) drawList(); });
    drawBtn();
    return wrap;
  }
  /** Free-text list with suggestions: type and press Enter or comma. */
  function tokenInput(opts) {
    var values = Array.isArray(opts.value) ? opts.value.slice() : opts.value ? String(opts.value).split(',').map(function (s) { return s.trim(); }).filter(Boolean) : [];
    var id = 'dl' + Math.random().toString(36).slice(2);
    var input = el('input', { placeholder: values.length ? '' : (opts.placeholder || 'Type and press Enter'), 'aria-label': opts.label || opts.placeholder || 'Add a value (press Enter)', list: opts.suggestions && opts.suggestions.length ? id : null });
    var box = el('div', { className: 'tokinput' });
    function draw() {
      box.textContent = '';
      values.forEach(function (v) {
        box.appendChild(el('span', { className: 'tok' }, el('span', { text: v }), el('button', { type: 'button', text: '×', 'aria-label': 'Remove ' + v, onclick: function () { values = values.filter(function (x) { return x !== v; }); draw(); opts.onChange(values.slice()); } })));
      });
      input.placeholder = values.length ? '' : (opts.placeholder || 'Type and press Enter');
      box.appendChild(input);
      if (opts.suggestions && opts.suggestions.length) box.appendChild(el('datalist', { id: id }, opts.suggestions.map(function (s) { return el('option', { value: s }); })));
    }
    function commit() {
      input.value.split(',').map(function (s) { return s.trim(); }).filter(Boolean).forEach(function (v) { if (values.indexOf(v) < 0) values.push(v); });
      input.value = '';
      draw(); opts.onChange(values.slice()); input.focus();
    }
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); commit(); }
      else if (e.key === 'Backspace' && !input.value && values.length) { values.pop(); draw(); opts.onChange(values.slice()); input.focus(); }
    });
    input.addEventListener('change', function () { if (input.value.trim()) commit(); });
    input.addEventListener('blur', function () { if (input.value.trim()) commit(); });
    box.addEventListener('click', function (e) { if (e.target === box) input.focus(); });
    draw();
    return box;
  }
  /** Values seen in the tenant for the field a parameter filters on (for suggestions). */
  function suggestionsFor(d, name) {
    if (!d || !state.catalog) return [];
    var field = null;
    (function walk(c) {
      if (!c || field) return;
      if (c.all || c.any) (c.all || c.any).forEach(walk);
      else if (c.not) walk(c.not);
      else if (c.value === '${' + name + '}') field = c.field;
    })({ all: [d.where, d.filter, d.expand && d.expand.where].filter(Boolean) });
    if (!field) return [];
    var disc = state.disc[d.from.dataset];
    if (!disc || !disc.fields) { ensureDisc(d.from.dataset); return []; }
    return fieldInfo(d, field).values || [];
  }
  /** The input for one report parameter. */
  function paramInput(p, value, onChange, suggestions) {
    if (p.pick) return picker({ valueKey: p.pickValue === 'name' ? 'label' : undefined, options: loadPick(p.pick), allowCustom: p.pick === 'lifecycleStates', multiple: p.type === 'list', value: value, onChange: onChange, placeholder: p.placeholder || (p.type === 'list' ? (p.required ? 'Pick one or more' : 'All (pick to narrow)') : 'Choose...') });
    if (p.options) {
      if (p.type === 'list') return picker({ options: p.options.map(function (o) { return { value: o, label: o }; }), multiple: true, value: value, onChange: onChange });
      var s = el('select', { className: 'input' }, el('option', { value: '', text: p.required ? 'Choose...' : '(any)' }), p.options.map(function (o) { return el('option', { value: o, text: o }); }));
      s.value = value || '';
      s.addEventListener('change', function () { onChange(s.value); });
      return s;
    }
    if (p.type === 'list') return tokenInput({ value: value, onChange: onChange, suggestions: suggestions, placeholder: suggestions && suggestions.length ? 'e.g. ' + suggestions.slice(0, 3).join(', ') : 'Type a value and press Enter' });
    if (p.type === 'boolean') {
      var b = el('select', { className: 'input' }, el('option', { value: '', text: '(default)' }), el('option', { value: 'true', text: 'Yes' }), el('option', { value: 'false', text: 'No' }));
      b.value = value === true ? 'true' : value === false ? 'false' : String(value || '');
      b.addEventListener('change', function () { onChange(b.value); });
      return b;
    }
    var dlId = suggestions && suggestions.length && p.type !== 'number' ? 'pv' + Math.random().toString(36).slice(2) : null;
    var i = el('input', { className: 'input', type: p.type === 'number' ? 'number' : 'text', value: value === undefined || value === null ? '' : String(value), list: dlId });
    i.addEventListener('input', function () { onChange(i.value); });
    if (!dlId) return i;
    return el('div', {}, i, el('datalist', { id: dlId }, suggestions.map(function (v) { return el('option', { value: v }); })));
  }
  function paramsGrid(params, values, onChange, def) {
    var names = Object.keys(params || {});
    if (!names.length) return null;
    return el('div', { className: 'grid' }, names.map(function (k) {
      var p = params[k];
      return el('label', { className: 'field', onclick: function (e) { if (e.target.tagName === 'LABEL') e.preventDefault(); } },
        el('span', { className: 'lbl' }, p.description || k, p.required ? el('span', { className: 'req', text: '*' }) : null),
        paramInput(p, values[k], function (v) { values[k] = v; if (onChange) onChange(k, v); }, def ? suggestionsFor(def, k) : null));
    }));
  }

