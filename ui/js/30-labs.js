  // ---------- Transform lab, Workflow lab, Credential map (all read-only; evaluated on this computer) ----------
  var LAB_SAMPLE_TRANSFORM = { type: 'static', attributes: { fn: { type: 'identityAttribute', attributes: { name: 'firstname' } }, ln: { type: 'identityAttribute', attributes: { name: 'lastname' } }, value: '$fn.substring(0,1).toLowerCase()$ln.toLowerCase()' } };
  var LAB_SAMPLE_TRIGGER = { identity: { id: 'id-1', name: 'jane.doe' }, changes: [{ attribute: 'cloudLifecycleState', oldValue: 'active', newValue: 'inactive' }] };
  function labState() {
    if (!state.lab) state.lab = {
      t: { json: JSON.stringify(LAB_SAMPLE_TRANSFORM, null, 2), name: '', implicit: '', identity: JSON.stringify(LAB_IDENTITY, null, 2), accounts: JSON.stringify([LAB_HR_ACCOUNT], null, 2), drafts: '', result: null, cases: [], people: {}, count: 200, query: '', attribute: '' },
      w: { json: '', trigger: JSON.stringify(LAB_SAMPLE_TRIGGER, null, 2), mocks: '{}', pick: '', result: null, replay: {} },
      c: {},
    };
    return state.lab;
  }
  function labCode(value, label, rows, oninput) {
    var ta = el('textarea', { className: 'yaml', spellcheck: 'false', 'aria-label': label, style: 'min-height:' + (rows * 20 + 28) + 'px' });
    ta.value = value;
    ta.addEventListener('input', function () { oninput(ta.value); });
    return ta;
  }
  function labParse(text, what) {
    if (!String(text).trim()) return undefined;
    try { return JSON.parse(text); } catch (e) { throw new Error(what + ' is not valid JSON: ' + e.message); }
  }
  function labValue(v) {
    if (v === null || v === undefined) return el('span', { className: 'muted', text: 'null (no value)' });
    return el('code', { text: typeof v === 'string' ? v : JSON.stringify(v) });
  }
  var LAB_STATUS = { ok: ['worked offline', 'gain'], error: ['fails (ISC would fail too)', 'lose'], 'isc-only': ['only ISC can work this out', 'keep-other'], random: ['different every run', 'keep-other'] };
  function labStatus(s) { var x = LAB_STATUS[s] || [s, 'keep-other']; return pill(x[0], x[1]); }
  function labLoadTenant(H, path, rerender) {
    if (H.list || H.loading) return;
    H.loading = true;
    api(path).then(function (r) { H.list = r; }, function (e) { H.listError = errorText(e); }).then(function () { H.loading = false; rerender(); });
  }

  // Tenant > Transform lab
  function renderTransformLab(w) {
    var L = labState().t, rr = renderBuild;
    labLoadTenant(L, '/api/lab/transforms', rr);
    w.appendChild(el('div', { className: 'note', text: 'Runs the transform on this computer, nothing is saved to ISC. Pick one of your transforms or identity profile mappings, or paste a draft. Velocity, dates and lookups work the way SailPoint documents them; anything only ISC can know (custom rules, uniqueness) is marked.' }));
    var pick = el('select', { className: 'input', style: 'max-width:420px', 'aria-label': 'Start from' }, el('option', { value: '', text: L.listError ? 'Could not read transforms' : L.list ? 'Start from one of yours...' : 'Reading your transforms...' }));
    if (L.list) {
      var g1 = el('optgroup', { label: 'Identity profile mappings' });
      L.list.mappings.forEach(function (m, i) { g1.appendChild(el('option', { value: 'm' + i, text: m.profile + ': ' + m.attribute + ' (' + m.summary + ')' })); });
      var g2 = el('optgroup', { label: 'Transforms' });
      L.list.transforms.forEach(function (t, i) { g2.appendChild(el('option', { value: 't' + i, text: t.name + ' (' + t.type + ')' })); });
      pick.appendChild(g1); pick.appendChild(g2);
    }
    pick.addEventListener('change', function () {
      var v = pick.value; if (!v) return;
      if (v[0] === 'm') { var m = L.list.mappings[Number(v.slice(1))]; L.json = JSON.stringify(m.transformDefinition, null, 2); L.name = m.profile + ' / ' + m.attribute; L.attribute = m.attribute; }
      else { var t = L.list.transforms[Number(v.slice(1))]; L.json = JSON.stringify({ type: t.type, attributes: t.attributes || {} }, null, 2); L.name = t.name; L.attribute = ''; }
      L.help = ''; L.result = null; L.people = {}; L.cases = (L.saved && L.saved[L.name]) || [];
      rr();
    });
    if (!L.saved) api('/api/lab/tests').then(function (r) { L.saved = r; }, function () { L.saved = {}; });
    var nameIn = el('input', { className: 'input', value: L.name, placeholder: 'Name (for saved test cases)', style: 'max-width:260px', 'aria-label': 'Transform name' });
    nameIn.addEventListener('input', function () { L.name = nameIn.value; });
    var exPick = el('select', { className: 'input', style: 'max-width:320px', 'aria-label': 'Examples' }, el('option', { value: '', text: 'Or start from an example...' }));
    TRANSFORM_EXAMPLES.forEach(function (x, i) { exPick.appendChild(el('option', { value: String(i), text: x.title })); });
    exPick.addEventListener('change', function () {
      var x = TRANSFORM_EXAMPLES[Number(exPick.value)]; if (!x) return;
      L.json = JSON.stringify(x.transform, null, 2); L.name = x.title; L.attribute = '';
      L.implicit = x.implicit || ''; L.identity = JSON.stringify(x.identity || LAB_IDENTITY, null, 2);
      L.accounts = JSON.stringify(x.accounts || [], null, 2); L.drafts = x.drafts ? JSON.stringify(x.drafts, null, 2) : '';
      L.help = x.help; L.result = null; L.people = {}; L.cases = [];
      rr();
    });
    w.appendChild(el('div', { className: 'bar', style: 'margin-bottom:10px' }, pick, exPick, nameIn));
    if (L.help) w.appendChild(el('div', { className: 'note' }, el('b', { text: 'About this example: ' }), L.help));

    var runBtn = el('button', { className: 'btn primary', onclick: function () { labRunTransform(L, rr); } }, icon('play'), 'Run');
    var left = el('div', { style: 'flex:1.2;min-width:340px' }, el('div', { className: 'lbl', text: 'Transform (JSON)' }), labCode(L.json, 'Transform JSON', 16, function (v) { L.json = v; }));
    var imp = el('input', { className: 'input', value: L.implicit, placeholder: 'e.g. 2024-03-01 or Sales', 'aria-label': 'Input value' });
    imp.addEventListener('input', function () { L.implicit = imp.value; });
    var right = el('div', { style: 'flex:1;min-width:300px' },
      el('label', { className: 'field' }, el('span', { className: 'lbl', text: 'Input value (what the identity profile mapping passes in)' }), imp),
      el('div', { className: 'lbl', text: 'Identity attributes (JSON)' }), labCode(L.identity, 'Identity attributes JSON', 4, function (v) { L.identity = v; }),
      el('div', { className: 'lbl', style: 'margin-top:10px', text: 'Accounts (JSON list; used by accountAttribute)' }), labCode(L.accounts, 'Accounts JSON', 7, function (v) { L.accounts = v; }),
      el('p', { className: 'muted small', style: 'margin:4px 0 0', text: 'Each account: "source" (the source name the transform asks for), "attributes" (the account\'s attributes); optional "nativeIdentity", "name" and "created", which accountFilter and the oldest-first rule use.' }),
      el('div', { className: 'lbl', style: 'margin-top:10px', text: 'Other transforms (JSON list; used by reference)' }), labCode(L.drafts, 'Other transforms JSON', 4, function (v) { L.drafts = v; }),
      el('p', { className: 'muted small', style: 'margin:4px 0 0', text: 'Drafts with a "name", "type" and "attributes". A reference looks here first, then in your tenant\'s saved transforms, so you can test a chain before saving any of it.' }),
      el('div', { className: 'bar', style: 'margin-top:10px' }, runBtn));
    w.appendChild(el('div', { style: 'display:flex;gap:16px;flex-wrap:wrap;margin-bottom:14px' }, left, right));

    if (L.error) w.appendChild(el('div', { className: 'error', text: L.error }));
    var R = L.result;
    if (R) {
      var r = R.result;
      w.appendChild(section('Result', null, el('div', {},
        el('div', { className: 'bar', style: 'margin-bottom:10px' }, el('b', { text: 'Value: ' }), labValue(r.value), labStatus(r.status)),
        r.error ? el('div', { className: 'error', text: r.error }) : null,
        r.assumptions.length ? el('div', { className: 'note' }, el('b', { text: 'Assumed where SailPoint does not document it: ' }), r.assumptions.join(' · ')) : null,
        simpleTable(['Step', 'Transform', 'Input', 'Output', 'Note'], r.trace.map(function (s) {
          return [el('span', { style: 'padding-left:' + (s.depth * 14) + 'px', text: s.type }), s.name || null, s.input === undefined ? null : labValue(s.input), s.error ? pill(s.error, 'lose') : labValue(s.output), s.note || null];
        }), 'How the value was worked out'))));
    }
    renderLabCases(w, L, rr);
    renderLabPeople(w, L, rr);
  }
  function labInput(L, implicit) {
    var input = { implicit: implicit === undefined ? (L.implicit === '' ? undefined : L.implicit) : implicit };
    var id = labParse(L.identity, 'Identity attributes'); if (id) input.identity = id;
    var ac = labParse(L.accounts, 'Accounts'); if (ac) input.accounts = ac;
    return input;
  }
  function labRunTransform(L, rr) {
    L.error = null;
    try {
      var tr = labParse(L.json, 'The transform');
      var cases = L.cases.map(function (c) { return { name: c.name, expected: c.expected, input: labInput(L, c.implicit) }; });
      api('/api/lab/transform/run', 'POST', { transform: tr, input: labInput(L), cases: cases, transforms: labParse(L.drafts, 'Other transforms') }).then(function (r) {
        L.result = r;
        (r.cases || []).forEach(function (x, i) { if (L.cases[i]) L.cases[i].last = x; });
      }, function (e) { L.error = errorText(e); }).then(rr);
    } catch (e) { L.error = e.message; rr(); }
  }
  function renderLabCases(w, L, rr) {
    var addBtn = el('button', { className: 'btn sm', onclick: function () {
      var got = L.result && L.result.result.value;
      L.cases.push({ name: 'Case ' + (L.cases.length + 1), implicit: L.implicit, expected: got === null || got === undefined ? '' : String(got) });
      rr();
    } }, icon('plus'), 'Add the current input as a case');
    var saveBtn = el('button', { className: 'btn sm', disabled: !L.name, onclick: function () {
      api('/api/lab/tests', 'POST', { transform: L.name, cases: L.cases.map(function (c) { return { name: c.name, implicit: c.implicit, expected: c.expected }; }) }).then(function (r) { L.saved = r; toast('Test cases saved on this computer'); }, function (e) { toast(errorText(e)); });
    } }, icon('save'), 'Save cases');
    var passed = L.cases.filter(function (c) { return c.last && c.last.pass; }).length, ran = L.cases.filter(function (c) { return c.last; }).length;
    var body = el('div', {}, el('div', { className: 'bar', style: 'margin-bottom:10px' }, addBtn, saveBtn, el('span', { className: 'muted small', text: L.name ? 'Saved for "' + L.name + '" in your IdentityScope folder.' : 'Give the transform a name to save its cases.' }), el('span', { style: 'flex:1' }), ran ? pill(passed + ' of ' + ran + ' pass', passed === ran ? 'gain' : 'lose') : null));
    if (L.cases.length) {
      body.appendChild(simpleTable(['Case', 'Input value', 'Expected', 'Got', ''], L.cases.map(function (c, i) {
        var n = el('input', { className: 'input', value: c.name, 'aria-label': 'Case name ' + (i + 1) }); n.addEventListener('input', function () { c.name = n.value; });
        var v = el('input', { className: 'input', value: c.implicit || '', 'aria-label': 'Case input ' + (i + 1) }); v.addEventListener('input', function () { c.implicit = v.value; });
        var x = el('input', { className: 'input', value: c.expected || '', 'aria-label': 'Expected value ' + (i + 1) }); x.addEventListener('input', function () { c.expected = x.value; });
        return [n, v, x, c.last ? el('span', {}, pill(c.last.pass ? 'pass' : 'fail', c.last.pass ? 'gain' : 'lose'), ' ', el('code', { text: c.last.got })) : null,
          el('button', { className: 'btn sm', 'aria-label': 'Remove case ' + (i + 1), onclick: function () { L.cases.splice(i, 1); rr(); } }, icon('trash'))];
      }), 'Test cases'));
      body.appendChild(el('p', { className: 'muted small', text: 'Cases use the identity attributes and accounts above with their own input value. Run checks every case.' }));
    }
    w.appendChild(section('Test cases', L.cases.length, body));
  }
  function renderLabPeople(w, L, rr) {
    var H = L.people;
    var count = numSelect(L, 'count', [[50, '50 identities'], [200, '200 identities'], [500, '500 identities'], [2000, '2,000 identities']], 'How many identities');
    var q = attrInput(L, 'query', 'Which identities (search query, optional)', 'attributes.department:Sales');
    var at = attrInput(L, 'attribute', 'Compare with identity attribute (optional)', 'email');
    var go = el('button', { className: 'btn primary', disabled: !!H.busy, onclick: function () {
      try { runJobInto(H, '/api/lab/transform/people', { transform: labParse(L.json, 'The transform'), transforms: labParse(L.drafts, 'Other transforms'), attribute: L.attribute || undefined, query: L.query || undefined, count: L.count }, rr); } catch (e) { toast(e.message); }
    } }, icon('people'), 'Run on real identities');
    var body = el('div', {}, el('p', { className: 'muted', text: 'Reads real identities and their accounts from ISC and works the value out for each, on this computer. With an attribute to compare, it shows where the offline result differs from what ISC holds now: use it before changing a mapping, or to check this engine against your tenant.' }),
      el('div', { className: 'bar', style: 'margin-bottom:12px;align-items:flex-end' }, q, at, el('label', { className: 'field', style: 'margin:0' }, el('span', { className: 'lbl', text: 'How many' }), count), go));
    if (H.busy) body.appendChild(busyBox(H.busy));
    if (H.error) body.appendChild(el('div', { className: 'error', text: H.error }));
    if (H.data) {
      var d = H.data, S = d.summary;
      (d.notes || []).forEach(function (n) { body.appendChild(el('div', { className: 'note', text: n })); });
      body.appendChild(el('div', { className: 'bigstats' }, d.attribute ? stat(S.same, 'same as ISC') : null, d.attribute ? stat(S.different, 'different from ISC', 'lose') : null, stat(S.empty, 'no value'), stat(S.errors, 'errors', 'lose'), stat(S.iscOnly + S.random, 'only ISC can say'), stat(d.people, 'identities')));
      if (d.distinct.length) body.appendChild(el('p', { className: 'muted small', text: 'Most common results: ' + d.distinct.slice(0, 8).map(function (x) { return (x.value || '(empty)') + ' × ' + x.people; }).join(', ') }));
      var show = d.attribute ? d.rows.slice().sort(function (a, b) { return (a.same === false ? 0 : 1) - (b.same === false ? 0 : 1); }) : d.rows;
      body.appendChild(filteredTable(H, show, ['Identity', d.attribute ? 'In ISC now' : 'Current', 'Offline result', 'Result'], function (r) {
        return [r.person, r.current === undefined ? null : labValue(r.current), labValue(r.result), r.status !== 'ok' ? labStatus(r.status) : d.attribute ? pill(r.same ? 'same' : 'different', r.same ? 'gain' : 'lose') : null];
      }, 'Transform results per identity'));
    }
    w.appendChild(section('Try it on real identities', null, body));
  }

  // Tenant > Workflow lab
  function renderWorkflowLab(w) {
    var L = labState().w, rr = renderBuild;
    labLoadTenant(L, '/api/lab/workflows', rr);
    w.appendChild(el('div', { className: 'note', text: 'Walks a workflow step by step on this computer with a trigger you give it: which branch each condition takes, what each variable becomes and what each action would send. Nothing is called, so the workflow does not need to be disabled. Secrets are never shown.' }));
    var pick = el('select', { className: 'input', style: 'max-width:420px', 'aria-label': 'Workflow' }, el('option', { value: '', text: L.listError ? 'Could not read workflows' : L.list ? 'Pick one of your workflows...' : 'Reading your workflows...' }));
    (L.list || []).forEach(function (x) { pick.appendChild(el('option', { value: x.id, text: x.name + (x.enabled ? '' : ' (disabled)') })); });
    pick.value = L.pick;
    pick.addEventListener('change', function () {
      L.pick = pick.value;
      var x = (L.list || []).filter(function (y) { return y.id === L.pick; })[0];
      if (x) L.json = JSON.stringify(x.definition || {}, null, 2);
      L.help = '';
      L.result = null; L.replay = {}; rr();
    });
    var exPick = el('select', { className: 'input', style: 'max-width:360px', 'aria-label': 'Workflow examples' }, el('option', { value: '', text: 'Or start from an example...' }));
    WORKFLOW_EXAMPLES.forEach(function (x, i) { exPick.appendChild(el('option', { value: String(i), text: x.title })); });
    exPick.addEventListener('change', function () {
      var x = WORKFLOW_EXAMPLES[Number(exPick.value)]; if (!x) return;
      L.pick = ''; L.json = JSON.stringify(x.definition, null, 2); L.trigger = JSON.stringify(TRIGGER_SAMPLES[x.trigger].input, null, 2);
      L.mocks = JSON.stringify(x.mocks || {}, null, 2); L.help = x.help; L.result = null; L.replay = {};
      rr();
    });
    var trPick = el('select', { className: 'input', style: 'max-width:280px', 'aria-label': 'Trigger input samples' }, el('option', { value: '', text: 'Trigger input sample...' }));
    TRIGGER_SAMPLES.forEach(function (x, i) { trPick.appendChild(el('option', { value: String(i), text: x.title })); });
    trPick.addEventListener('change', function () { var x = TRIGGER_SAMPLES[Number(trPick.value)]; if (!x) return; L.trigger = JSON.stringify(x.input, null, 2); L.result = null; rr(); });
    w.appendChild(el('div', { className: 'bar', style: 'margin-bottom:10px' }, pick, exPick, trPick));
    if (L.help) w.appendChild(el('div', { className: 'note' }, el('b', { text: 'About this example: ' }), L.help));
    var runBtn = el('button', { className: 'btn primary', onclick: function () {
      L.error = null;
      try {
        api('/api/lab/workflow/simulate', 'POST', { definition: labParse(L.json, 'The definition'), trigger: labParse(L.trigger, 'The trigger') || {}, mocks: labParse(L.mocks, 'Step outputs') || {} }).then(function (r) { L.result = r; }, function (e) { L.error = errorText(e); }).then(rr);
      } catch (e) { L.error = e.message; rr(); }
    } }, icon('play'), 'Simulate');
    w.appendChild(el('div', { style: 'display:flex;gap:16px;flex-wrap:wrap;margin-bottom:14px' },
      el('div', { style: 'flex:1.2;min-width:340px' }, el('div', { className: 'lbl', text: 'Definition (JSON: "start" and "steps")' }), labCode(L.json, 'Workflow definition JSON', 16, function (v) { L.json = v; })),
      el('div', { style: 'flex:1;min-width:300px' }, el('div', { className: 'lbl', text: 'Trigger input (JSON)' }), labCode(L.trigger, 'Trigger JSON', 8, function (v) { L.trigger = v; }),
        el('p', { className: 'muted small', style: 'margin:4px 0 0', text: 'What the trigger passes in; steps read it as $.trigger. Pick a sample above for the shape SailPoint documents per trigger, or replay a real run to use its actual input.' }),
        el('div', { className: 'lbl', style: 'margin-top:10px', text: 'Step outputs to pretend (JSON: step name → output, optional)' }), labCode(L.mocks, 'Step outputs JSON', 4, function (v) { L.mocks = v; }),
        el('p', { className: 'muted small', style: 'margin:4px 0 0', text: 'For steps that would read ISC or call a system, e.g. {"Get Identity": {"attributes": {"manager": {"email": "x@acme.com"}}}}. Later steps read it as $.getIdentity (the step name in camel case).' }),
        el('div', { className: 'bar', style: 'margin-top:10px' }, runBtn))));
    if (L.error) w.appendChild(el('div', { className: 'error', text: L.error }));
    var R = L.result;
    if (R) {
      var tone = R.outcome === 'success' ? 'ok' : 'bad';
      w.appendChild(el('div', { className: 'banner ' + tone }, el('b', { text: 'Ends in ' + R.outcome + (R.endStep ? ' at "' + R.endStep + '"' : '') }), el('span', { text: R.path.join(' → ') })));
      R.warnings.forEach(function (x) { w.appendChild(el('div', { className: 'note', text: x })); });
      if (R.failure) w.appendChild(el('div', { className: 'error', text: R.failure }));
      w.appendChild(section('Steps', R.steps.length, simpleTable(['Step', 'Kind', 'What happens', 'Details', 'Next'], R.steps.map(function (s) {
        var details = s.resolved !== undefined ? s.resolved : s.output;
        return [el('span', { style: 'padding-left:' + (s.depth * 14) + 'px', text: s.step }), s.kind + (s.mocked ? ' (' + s.mocked + ' output)' : ''), el('span', {}, s.note || '', s.warning ? el('div', {}, pill(s.warning, 'lose')) : null), details === undefined ? null : el('code', { className: 'small', style: 'white-space:pre-wrap;word-break:break-word', text: JSON.stringify(details) }), s.next || null];
      }), 'Simulated steps')));
    }
    renderReplay(w, L, rr);
  }
  function renderReplay(w, L, rr) {
    var H = L.replay;
    if (!L.replayCount) L.replayCount = 20;
    var count = numSelect(L, 'replayCount', [[10, 'Last 10 runs'], [20, 'Last 20 runs'], [50, 'Last 50 runs'], [100, 'Last 100 runs']], 'How many runs');
    var go = function (draft) {
      return function () {
        try { runJobInto(H, '/api/lab/workflow/replay', { workflowId: L.pick, count: L.replayCount, definition: draft ? labParse(L.json, 'The definition') : undefined }, rr); } catch (e) { toast(e.message); }
      };
    };
    var body = el('div', {}, el('p', { className: 'muted', text: 'Reads the history of real runs (ISC keeps it for 90 days) and runs each one again here. "As it ran" checks the simulator against ISC. "With my edits" uses the definition above, so you can see which real runs would now take a different path before you publish.' }),
      el('div', { className: 'bar', style: 'margin-bottom:12px' }, count,
        el('button', { className: 'btn primary', disabled: !L.pick || !!H.busy, onclick: go(false) }, icon('lifecycle'), 'Replay as it ran'),
        el('button', { className: 'btn', disabled: !L.pick || !!H.busy, onclick: go(true) }, icon('play'), 'Replay with my edits'),
        L.pick ? null : el('span', { className: 'muted small', text: 'Pick one of your workflows first.' })));
    if (H.busy) body.appendChild(busyBox(H.busy));
    if (H.error) body.appendChild(el('div', { className: 'error', text: H.error }));
    if (H.data) {
      var d = H.data;
      (d.notes || []).forEach(function (n) { body.appendChild(el('div', { className: 'note', text: n })); });
      body.appendChild(el('div', { className: 'bigstats' }, stat(d.same, d.draft ? 'would take the same path' : 'same path as ISC'), stat(d.total - d.same, d.draft ? 'would take a different path' : 'different from ISC', 'lose'), stat(d.total, 'runs replayed')));
      body.appendChild(filteredTable(H, d.results, ['Started', 'Status in ISC', 'Path in ISC', d.draft ? 'Path with your edits' : 'Simulated path', 'Result'], function (x) {
        return [x.started ? x.started.slice(0, 16).replace('T', ' ') : null, x.status || null, x.realPath.join(' → '), x.simPath.join(' → '), x.same ? pill('same', 'gain') : pill(x.noTrigger ? 'no trigger recorded' : 'different at step ' + ((x.divergence && x.divergence.index + 1) || '?'), 'lose')];
      }, 'Replayed runs'));
    }
    w.appendChild(section('Replay real runs', null, body));
  }

  // Tenant > Credential map
  function renderCredentialMap(w) {
    var H = labState().c, rr = rerenderHost;
    w.appendChild(el('div', { className: 'bar', style: 'margin-bottom:14px' }, el('span', { className: 'muted', style: 'flex:1;min-width:260px', text: 'Every place a client ID, user or endpoint is used in workflows and source connections: a checklist for rotating a secret or promoting to production. Secret values are never read or shown; only whether one is typed in.' }),
      el('button', { className: 'btn primary', disabled: !!H.busy, onclick: function () { runJobInto(H, '/api/lab/credentials/run', {}, rr); } }, icon('search'), H.data ? 'Read again' : 'Map credentials')));
    if (H.busy) { w.appendChild(busyBox(H.busy)); return; }
    if (H.error) { w.appendChild(el('div', { className: 'error', text: H.error })); return; }
    if (!H.data) return;
    var d = H.data, T = d.totals;
    (d.notes || []).forEach(function (n) { w.appendChild(el('div', { className: 'note', text: n })); });
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.inline, 'secrets typed into a step or source', 'lose'), stat(T.otherTenant, 'calls to another ISC tenant', T.otherTenant ? 'lose' : undefined), stat(T.thisTenantByName, 'call this tenant by its name (break when promoted)', T.thisTenantByName ? 'lose' : undefined), stat(T.parameterStorage, 'use Parameter Storage'), stat(T.workflowSteps, 'workflow steps with a connection'), stat(T.sources, 'sources with a connection')));
    w.appendChild(section('By credential', d.groups.length, simpleTable(['Target', 'Client ID or user', 'Uses', 'Workflows', 'Sources', 'Secret typed in'], d.groups.map(function (g) {
      return [g.target || '—', g.clientId || g.user || '—', g.uses, g.workflows, g.sources, g.inline ? pill(String(g.inline), 'lose') : 0];
    }), 'Credentials grouped by target')));
    w.appendChild(section('Every use', d.uses.length, filteredTable(H, d.uses, ['Where', 'Name', 'Step', 'Target', 'Client ID or user', 'Secret kept as', 'Notes'], function (u) {
      return [u.where, el('span', {}, u.object, u.objectEnabled === false ? el('div', { className: 'muted small', text: 'disabled' }) : null), u.step || null, u.target || null, u.clientId || u.user || null,
        u.parameterStorage ? pill('Parameter Storage', 'gain') : u.hasSecret ? pill('typed in', 'lose') : 'none', u.flags.length ? el('span', {}, u.flags.map(function (f) { return el('div', { className: 'small', text: f }); })) : null];
    }, 'Credential uses')));
    w.appendChild(el('p', { className: 'muted small', text: 'To rotate: change the secret in the application, then update each place listed here in ISC (or once, in Parameter Storage, for steps that use it). IdentityScope stays read-only and does not change them for you.' }));
  }
