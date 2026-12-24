  // ---------- Build & test: try changes before making them in ISC (read-only) ----------
  state.bt = { tab: 'tlab', impact: {}, pick: '', policy: { usageType: 'CREATE', person: '' }, health: { days: 30 }, drift: {} };
  // Build & test holds the tools for trying a change before making it. Where transforms and credentials
  // are used and workflow health live on the Tenant page, drift on Audit > Change history, and the role
  // change preview on Role tools: one home each.
  var BUILD_TABS = [
    ['tlab', 'Transform lab', 'sliders'], ['policy', 'Account create preview', 'plus'], ['wlab', 'Workflow lab', 'play'],
  ];
  /** Redraws whichever page the shared tools are on. */
  function rerenderHost() {
    if (state.page === 'tenant') renderTenant();
    else if (AU_PAGE[state.page]) renderAudit();
    else renderBuild();
  }
  function renderBuild() {
    var B = state.bt;
    var outer = $('build');
    outer.textContent = '';
    var w = el('div', { className: 'wrap', style: 'max-width:1240px' });
    outer.appendChild(w);
    w.appendChild(el('div', { className: 'rhead', style: 'margin-bottom:4px' }, el('span', { className: 'cat-ico', style: 'color:#6d28d9;background:#ede9fe' }, icon('code')),
      el('div', {}, el('h2', { text: 'Test lab' }), el('p', { className: 'desc', text: 'Try changes before you make them in ISC. Everything here runs on this computer or only reads ISC: nothing is created, changed or started.' }))));
    var tabs = el('div', { className: 'tabs' });
    BUILD_TABS.forEach(function (t) {
      tabs.appendChild(el('button', { className: 'tab' + (B.tab === t[0] ? ' active' : ''), onclick: function () { B.tab = t[0]; renderBuild(); } }, icon(t[2]), t[1]));
    });
    w.appendChild(tabs);
    if (!BUILD_TABS.some(function (t) { return t[0] === B.tab; })) B.tab = 'tlab';
    if (B.tab === 'policy') renderPolicyPreview(w);
    else if (B.tab === 'wlab') renderWorkflowLab(w);
    else renderTransformLab(w);
    w.appendChild(el('p', { className: 'muted small', style: 'margin-top:18px', text: 'Also: where each transform is used (Tenant > Transforms), workflow runs and failures (Tenant > Workflows), where credentials are used (Tenant > Credential map), drift from an approved baseline (Audit > Change history), and who a role change would affect (Role tools > Preview a role change).' }));
  }

  // Transform impact
  function renderImpactMap(w) {
    var B = state.bt, H = B.impact;
    w.appendChild(el('div', { className: 'bar', style: 'margin-bottom:14px' },
      el('span', { className: 'muted', style: 'flex:1;min-width:260px', text: 'Before you change a transform: every identity profile, other transform and provisioning policy that uses it, also through other transforms, and how many identities that covers. Also lists transforms nothing uses.' }),
      el('button', { className: 'btn primary', disabled: !!H.busy, onclick: function () { runJobInto(H, '/api/build/impact/run', {}, rerenderHost); } }, icon('search'), H.data ? 'Read again' : 'Find where transforms are used')));
    if (H.busy) { w.appendChild(busyBox(H.busy)); return; }
    if (H.error) { w.appendChild(el('div', { className: 'error', text: H.error })); return; }
    if (!H.data) return;
    var d = H.data;
    (d.notes || []).forEach(function (n) { w.appendChild(note(n)); });
    w.appendChild(el('div', { className: 'bigstats' }, stat(d.transforms.length, 'transforms'), stat(d.unused.length, 'used by nothing', d.unused.length ? 'lose' : undefined), stat(d.profiles.length, 'identity profiles'), stat(d.policiesRead, 'provisioning policies read')));
    var pick = el('select', { className: 'input', style: 'max-width:420px', 'aria-label': 'Transform' }, el('option', { value: '', text: 'Pick a transform to see where it is used...' }));
    d.transforms.forEach(function (t) { pick.appendChild(el('option', { value: t.name, text: t.name + ' (' + t.uses.length + ' use' + (t.uses.length === 1 ? '' : 's') + ')' })); });
    pick.value = B.pick;
    pick.addEventListener('change', function () { B.pick = pick.value; rerenderHost(); });
    w.appendChild(el('div', { className: 'bar', style: 'margin-bottom:12px' }, pick));
    var t = d.transforms.filter(function (x) { return x.name === B.pick; })[0];
    if (t) {
      var people = t.people === null ? 'an unknown number of' : fmtNum(t.people);
      w.appendChild(el('div', { className: 'banner ' + (t.uses.length ? 'bad' : 'ok') }, el('b', { text: t.uses.length ? 'Changing "' + t.name + '" affects ' + t.uses.length + ' place' + (t.uses.length === 1 ? '' : 's') : '"' + t.name + '" is not used anywhere IdentityScope can see' }),
        t.uses.length ? el('span', { text: t.people ? ' · identity attributes of ' + people + ' identities' : '' }) : null));
      if (t.uses.length) w.appendChild(section('Where "' + t.name + '" is used', t.uses.length, simpleTable(['Used by', 'Where', 'Attribute or field', 'How'], t.uses.map(function (u) {
        return [u.kind, u.where, u.detail || null, u.via.length ? 'through ' + u.via.join(' → ') : 'directly'];
      }), 'Uses of the transform')));
    }
    if (d.unused.length) w.appendChild(section('Used by nothing', d.unused.length, el('p', { className: 'muted', text: d.unused.join(', ') + '. Check rules before deleting: a rule can use a transform in its own code.' })));
    w.appendChild(section('All transforms', d.transforms.length, filteredTable(H, d.transforms, ['Transform', 'Type', 'Used directly', 'All uses', 'Identities'], function (x) {
      return [el('button', { className: 'linkbtn', text: x.name, onclick: function () { B.pick = x.name; rerenderHost(); } }), x.type, x.direct, x.uses.length ? x.uses.length : pill('not used', 'lose'), x.people === null ? null : x.people];
    }, 'Transforms and their uses')));
  }

  // Account create preview
  function renderPolicyPreview(w) {
    var P = state.bt.policy;
    if (!P.sources && !P.loading) {
      P.loading = true;
      api('/api/build/sources').then(function (r) { P.sources = r; }, function (e) { P.sourcesError = errorText(e); }).then(function () { P.loading = false; if (state.bt.tab === 'policy') renderBuild(); });
    }
    w.appendChild(note('What a source\'s create policy would produce for one identity, worked out on this computer with the Transform lab engine. Nothing is created. Use it to check a new or changed policy before the next joiner, or why a create failed.'));
    var src = el('select', { className: 'input', style: 'max-width:320px', 'aria-label': 'Source' }, el('option', { value: '', text: P.sourcesError ? 'Could not read sources' : P.sources ? 'Pick a source...' : 'Reading sources...' }));
    (P.sources || []).forEach(function (s) { src.appendChild(el('option', { value: s.id, text: s.name })); });
    src.value = P.sourceId || '';
    src.addEventListener('change', function () { P.sourceId = src.value; });
    var use = el('select', { className: 'input', style: 'max-width:160px', 'aria-label': 'Policy' });
    ['CREATE', 'UPDATE', 'ENABLE', 'DISABLE', 'CHANGE_PASSWORD'].forEach(function (u) { use.appendChild(el('option', { value: u, text: u === 'CREATE' ? 'Create account' : u.charAt(0) + u.slice(1).toLowerCase().replace('_', ' ') })); });
    use.value = P.usageType;
    use.addEventListener('change', function () { P.usageType = use.value; });
    var who = el('input', { className: 'input', value: P.person, placeholder: 'Username, email or display name', style: 'max-width:280px', 'aria-label': 'Identity' });
    who.addEventListener('input', function () { P.person = who.value; });
    who.addEventListener('keydown', function (e) { if (e.key === 'Enter') go.click(); });
    var go = el('button', { className: 'btn primary', disabled: !!P.busy, onclick: function () {
      if (!P.sourceId) { toast('Pick a source first'); return; }
      if (!P.person.trim()) { toast('Name the identity first'); return; }
      runJobInto(P, '/api/build/policy/run', { sourceId: P.sourceId, usageType: P.usageType, person: P.person }, renderBuild);
    } }, icon('play'), 'Preview');
    w.appendChild(el('div', { className: 'bar', style: 'margin-bottom:14px' }, src, use, who, go));
    if (P.busy) { w.appendChild(busyBox(P.busy)); return; }
    if (P.error) { w.appendChild(el('div', { className: 'error', text: P.error })); return; }
    if (!P.data) return;
    var d = P.data;
    d.warnings.forEach(function (x) { w.appendChild(el('div', { className: 'banner bad' }, el('span', { text: x }))); });
    if (!d.fields.length) return;
    w.appendChild(el('p', { className: 'muted', text: d.source + ' · ' + (d.policy || d.usageType) + (d.person ? ' · for ' + d.person.name : '') }));
    w.appendChild(section('Fields', d.fields.length, simpleTable(['Field', 'Required', 'Value', 'Result', 'Note'], d.fields.map(function (f) {
      return [el('code', { text: f.field }), f.required ? 'yes' : null, f.status === 'ok' || f.status === 'random' ? labValue(f.value) : null,
        f.status === 'none' ? pill('not set here', 'keep-other') : f.status === 'hidden' ? pill('hidden', 'keep-other') : labStatus(f.status), f.error || f.note || null];
    }), 'Account fields')));
    if (d.assumptions.length) w.appendChild(el('div', { className: 'note' }, el('b', { text: 'Assumed: ' }), d.assumptions.join(' · ')));
  }

  // Workflow health
  function weekBars(weeks) {
    var max = Math.max.apply(null, weeks.map(function (x) { return x.runs; }).concat([1]));
    var label = weeks.map(function (x, i) { return 'week ' + (i + 1) + ': ' + x.failed + ' failed of ' + x.runs; }).join(', ');
    var box = el('span', { className: 'wkbars', role: 'img', 'aria-label': label, title: label });
    weeks.forEach(function (x) {
      var h = x.runs ? Math.max(3, Math.round(22 * x.runs / max)) : 2;
      var bar = el('span', { className: 'wkbar', style: 'height:' + h + 'px' });
      if (x.failed) bar.appendChild(el('span', { className: 'wkfail', style: 'height:' + Math.max(2, Math.round(h * x.failed / x.runs)) + 'px' }));
      box.appendChild(bar);
    });
    return box;
  }
  function renderWorkflowHealth(w) {
    var H = state.bt.health;
    var days = numSelect(H, 'days', [[7, 'Last 7 days'], [30, 'Last 30 days'], [60, 'Last 60 days'], [90, 'Last 90 days']], 'Period');
    w.appendChild(el('div', { className: 'bar', style: 'margin-bottom:14px' },
      el('span', { className: 'muted', style: 'flex:1;min-width:260px', text: 'Runs and failures of every workflow per week, and why runs failed, grouped: the same error with different IDs or names counts as one cause.' }),
      days, el('button', { className: 'btn primary', disabled: !!H.busy, onclick: function () { runJobInto(H, '/api/build/health/run', { days: H.days }, rerenderHost); } }, icon('heart'), H.data ? 'Read again' : 'Check workflow health')));
    if (H.busy) { w.appendChild(busyBox(H.busy)); return; }
    if (H.error) { w.appendChild(el('div', { className: 'error', text: H.error })); return; }
    if (!H.data) return;
    var d = H.data, T = d.totals;
    (d.notes || []).forEach(function (n) { w.appendChild(note(n)); });
    var rate = T.runs ? Math.round(1000 * T.failed / T.runs) / 10 : null;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.runs, 'runs'), stat(T.failed, 'failed', T.failed ? 'lose' : undefined), stat(rate, 'failure rate (%)'), stat(T.failingEveryRun, 'fail every run', T.failingEveryRun ? 'lose' : undefined), stat(T.worse, 'failing more this week', T.worse ? 'lose' : undefined), stat(T.quiet, 'enabled, never ran'), stat(T.withHttp, 'have an HTTP Request step' + (T.withHttp ? ', ' + fmtNum(d.workflows.filter(function (x) { return x.httpSteps > 0 && x.enabled; }).length) + ' of them enabled' : ''))));
    var rt = d.retry;
    if (rt && rt.failed) w.appendChild(el('p', { className: 'muted', style: 'margin:0 0 12px' }, 'In the last ' + rt.days + ' days: ', el('b', { text: fmtNum(rt.failed) + ' failed' }), ', ', el('b', { text: fmtNum(rt.later) + ' of them succeeded on a later run' }), ' for the same identity or input, ', el('b', { className: rt.failed - rt.later ? 'neg' : '', text: fmtNum(rt.failed - rt.later) + ' have not' }), rt.unchecked ? ' (' + fmtNum(rt.unchecked) + ' could not be checked)' : '', '. The Instant check lists them one by one.'));
    var per = (rt && rt.perWorkflow) || {};
    var withHttp = d.workflows.filter(function (x) { return x.httpSteps > 0; });
    var shown = H.onlyHttp ? withHttp : d.workflows;
    var onlyHttp = withHttp.length ? el('label', { className: 'muted', style: 'display:flex;align-items:center;gap:6px' },
      el('input', { type: 'checkbox', checked: !!H.onlyHttp, onchange: function () { H.onlyHttp = !H.onlyHttp; rerenderHost(); } }),
      'Only workflows with an HTTP Request step (' + withHttp.length + ', ' + withHttp.filter(function (x) { return x.enabled; }).length + ' enabled)') : null;
    w.appendChild(section('Workflows', shown.length, filteredTable(H, shown, ['Workflow', 'Runs', 'Failed', 'Failure rate', 'Not yet succeeded, 7 days', 'Per week (grey: runs, red: failed)', 'Last run', 'Flags', 'Most common cause'], function (x) {
      return [el('span', {}, x.name, el('div', { className: 'muted small', text: [x.enabled ? null : 'disabled', x.trigger, x.owner ? 'owner ' + x.owner : null].filter(Boolean).join(' · ') }),
        x.httpSteps ? el('div', { className: 'muted small', text: x.httpSteps + ' HTTP Request step' + (x.httpSteps === 1 ? '' : 's') + ': ' + (x.httpTargets || []).join(', ') }) : null), x.failedOnly ? '—' : x.runs, x.failed, x.rate === null ? null : x.rate + '%', per[x.name] ? (per[x.name].failed - per[x.name].later) + ' of ' + per[x.name].failed : '—', weekBars(x.weeks), x.lastRun ? x.lastRun.slice(0, 16).replace('T', ' ') + (x.lastStatus ? ' · ' + x.lastStatus : '') : null,
        x.flags.length ? el('span', {}, x.flags.map(function (f) { return el('div', {}, pill(f, /Enabled/.test(f) ? 'keep-other' : 'lose')); })) : null, x.topCause || null];
    }, 'Workflow health', onlyHttp)));
    if (d.causes.length) w.appendChild(section('Why runs failed', d.causes.length, simpleTable(['Workflow', 'Step', 'Cause', 'Runs', 'Last'], d.causes.map(function (c) {
      return [c.workflow, c.step || null, el('code', { className: 'small', style: 'white-space:pre-wrap;word-break:break-word', text: c.cause }), c.runs, c.last.slice(0, 16).replace('T', ' ')];
    }), 'Failure causes')));
  }

  // Drift check
  function renderDrift(w) {
    var D = state.bt.drift;
    if (!D.info && !D.loading) {
      D.loading = true;
      api('/api/build/drift').then(function (r) { D.info = r; }, function (e) { D.infoError = errorText(e); }).then(function () { D.loading = false; if (state.bt.tab === 'drift') rerenderHost(); });
    }
    w.appendChild(note('Approve a configuration snapshot as the baseline (for example the day a release went live), then check at any time what changed since: sources, transforms, identity profiles, roles, access profiles and workflows added, removed or changed outside a release. The baseline is kept on this computer.'));
    if (D.infoError) { w.appendChild(el('div', { className: 'error', text: D.infoError })); return; }
    if (!D.info) { w.appendChild(busyBox('Reading saved snapshots...')); return; }
    var I = D.info;
    var reload = function () { D.info = null; rerenderHost(); };
    var takeSnap = el('button', { className: 'btn', disabled: !!D.snapBusy, onclick: function () {
      D.snapBusy = 'Taking a snapshot...'; rerenderHost();
      api('/api/changes/snapshot', 'POST', {}).then(function (r) {
        pollJob(r.job, function (p) { D.snapBusy = p; rerenderHost(); }, function () { D.snapBusy = null; toast('Snapshot saved'); reload(); }, function (e) { D.snapBusy = null; toast(e); rerenderHost(); });
      }, function (e) { D.snapBusy = null; toast(errorText(e)); rerenderHost(); });
    } }, icon('save'), D.snapBusy ? D.snapBusy : 'Take a snapshot now');
    if (!I.baseline || D.changing) {
      var card = el('section', { className: 'card' }, el('div', { className: 'card-h' }, el('h3', { text: I.baseline ? 'Change the baseline' : 'Approve a baseline' })));
      if (!I.days.length) {
        card.appendChild(el('p', { className: 'muted', text: 'There is no configuration snapshot yet. Take one now (it reads the configuration; nothing changes in ISC), then approve it.' }));
        card.appendChild(el('div', { className: 'bar' }, takeSnap));
      } else {
        var day = el('select', { className: 'input', style: 'max-width:200px', 'aria-label': 'Snapshot day' });
        I.days.forEach(function (x) { day.appendChild(el('option', { value: x, text: x })); });
        var noteIn = el('input', { className: 'input', placeholder: 'Note, e.g. Release 2026.12 to production', style: 'max-width:360px', 'aria-label': 'Note' });
        card.appendChild(el('div', { className: 'bar' }, day, noteIn,
          el('button', { className: 'btn primary', onclick: function () {
            api('/api/build/drift/baseline', 'POST', { day: day.value, note: noteIn.value }).then(function () { D.changing = false; D.data = null; toast('Baseline approved'); reload(); }, function (e) { toast(errorText(e)); });
          } }, icon('save'), 'Approve as baseline'), takeSnap,
          D.changing ? el('button', { className: 'btn', onclick: function () { D.changing = false; rerenderHost(); } }, 'Cancel') : null));
      }
      w.appendChild(card);
      return;
    }
    var b = I.baseline;
    w.appendChild(el('section', { className: 'card' }, el('div', { className: 'card-h' }, el('h3', { text: 'Baseline: ' + b.day })),
      el('p', { className: 'muted', text: (b.note ? b.note + ' · ' : '') + 'approved by ' + b.by + ' on ' + b.approvedAt.slice(0, 16).replace('T', ' ') }),
      el('div', { className: 'bar' },
        el('button', { className: 'btn primary', disabled: !!D.busy, onclick: function () { runJobInto(D, '/api/build/drift/run', {}, rerenderHost); } }, icon('cols'), 'Check for drift now'),
        el('button', { className: 'btn', onclick: function () { D.changing = true; rerenderHost(); } }, 'Change baseline'),
        el('button', { className: 'btn', onclick: function () { api('/api/build/drift/baseline', 'POST', { day: '' }).then(function () { D.data = null; reload(); }); } }, icon('trash'), 'Remove'))));
    if (D.busy) { w.appendChild(busyBox(D.busy)); return; }
    if (D.error) { w.appendChild(el('div', { className: 'error', text: D.error })); return; }
    if (!D.data) return;
    var d = D.data, T = d.totals, any = T.added + T.removed + T.changed;
    w.appendChild(el('div', { className: 'banner ' + (any ? 'bad' : 'ok') }, el('b', { text: any ? any + ' change' + (any === 1 ? '' : 's') + ' since the baseline' : 'No drift: the configuration matches the baseline' })));
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.added, 'added', T.added ? 'lose' : undefined), stat(T.removed, 'removed', T.removed ? 'lose' : undefined), stat(T.changed, 'changed', T.changed ? 'lose' : undefined), stat(T.same, 'unchanged')));
    d.kinds.forEach(function (k) {
      if (k.error) { w.appendChild(note(k.label + ': ' + k.error)); return; }
      var n = k.onlyA.length + k.onlyB.length + k.different.length;
      if (!n) return;
      var body = el('div', {});
      if (k.onlyB.length) body.appendChild(el('p', {}, el('b', { text: 'Added: ' }), k.onlyB.join(', ')));
      if (k.onlyA.length) body.appendChild(el('p', {}, el('b', { text: 'Removed: ' }), k.onlyA.join(', ')));
      if (k.different.length) body.appendChild(simpleTable(['Name', 'Setting', 'At the baseline', 'Now'], k.different.flatMap(function (x) {
        return x.differences.map(function (f, i) { return [i ? '' : x.name, el('code', { text: f.path || '(whole object)' }), f.a, f.b]; });
      }), k.label + ' changed since the baseline'));
      w.appendChild(section(k.label, n, body));
    });
    w.appendChild(el('div', { className: 'bar', style: 'margin-top:10px' }, downloads(D.job)));
  }
