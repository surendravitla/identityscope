  // ---------- yaml ----------
  function renderYaml(w) {
    var c = state.current;
    var ta = el('textarea', { className: 'yaml', spellcheck: 'false' });
    var problems = el('div');
    w.appendChild(el('p', { className: 'muted', style: 'margin-top:0', text: 'The full report definition. Copy it to share the report, or edit it directly and press Apply.' }));
    w.appendChild(ta);
    w.appendChild(problems);
    w.appendChild(el('div', { className: 'bar', style: 'margin-top:12px' },
      el('button', { className: 'btn primary', onclick: function () {
        problems.textContent = '';
        api('/api/parse', 'POST', { yaml: ta.value }).then(function (r) { c.def = r.definition; changed(); c.yaml = ta.value; state.tab = 'design'; toast('Applied'); renderMain(); })
          .catch(function (e) { problems.appendChild(el('div', { className: 'error', text: errorText(e) })); });
      } }, 'Apply'),
      el('button', { className: 'btn', onclick: function () { navigator.clipboard.writeText(ta.value).then(function () { toast('Copied'); }); } }, icon('copy'), 'Copy')));
    if (c.yaml && !state.dirty) ta.value = c.yaml;
    else api('/api/yaml', 'POST', { definition: c.def }).then(function (r) {
      ta.value = r.yaml;
      if (r.problems.length) problems.appendChild(el('div', { className: 'error', text: 'Fix before running:\n- ' + r.problems.join('\n- ') }));
    });
  }

