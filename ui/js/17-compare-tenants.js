  // ---------- compare tenants (a Tenant tab) ----------
  state.cp = { kinds: null };
  function renderCompare2(w) {
    var P = state.cp;
    if (!P.info) {
      w.appendChild(el('div', { className: 'progress' }, el('span', { className: 'spinner' }), 'Loading...'));
      api('/api/compare').then(function (r) { P.info = r; if (!P.kinds) P.kinds = r.kinds.map(function (k) { return k.kind; }); renderTenant(); });
      return;
    }
    if (!P.info.other) {
      var base = el('input', { className: 'input', placeholder: 'production tenant, e.g. acme  or  https://acme.api.identitynow.com', autocomplete: 'off' });
      var cid = el('input', { className: 'input', autocomplete: 'off' });
      var sec = el('input', { className: 'input', type: 'password', autocomplete: 'off' });
      var msg = el('div');
      w.appendChild(el('section', { className: 'card' }, el('div', { className: 'card-h' }, el('h3', { text: 'Connect the other tenant' })),
        el('p', { className: 'muted', style: 'margin-top:0', text: 'Compares ' + (P.info.tenant || 'this tenant') + ' with another tenant (for example sandbox with production) by object name. Read-only on both. The other tenant’s token is kept in memory only, never saved.' }),
        el('div', { className: 'grid' }, el('label', { className: 'field' }, el('span', { className: 'lbl', text: 'Other tenant' }), base), el('label', { className: 'field' }, el('span', { className: 'lbl', text: 'Client ID (personal access token)' }), cid), el('label', { className: 'field' }, el('span', { className: 'lbl', text: 'Client secret' }), sec)),
        el('button', { className: 'btn primary', style: 'margin-top:14px', onclick: function () {
          msg.textContent = '';
          api('/api/compare/connect', 'POST', { baseUrl: base.value, clientId: cid.value, clientSecret: sec.value }).then(function (r) { sec.value = ''; P.info.other = r.tenant; renderTenant(); }).catch(function (e) { msg.appendChild(el('div', { className: 'error', text: errorText(e) })); });
        } }, 'Connect'), msg));
      return;
    }
    var boxes = el('div', { className: 'bar' }, P.info.kinds.map(function (k) {
      var c = el('input', { type: 'checkbox', checked: P.kinds.indexOf(k.kind) >= 0, 'aria-label': k.label });
      c.addEventListener('change', function () { P.kinds = P.kinds.filter(function (x) { return x !== k.kind; }); if (c.checked) P.kinds.push(k.kind); renderTenant(); });
      return el('label', { className: 'check' }, c, k.label);
    }));
    w.appendChild(el('section', { className: 'card' }, el('div', { className: 'card-h' }, el('h3', {}, 'Compare ', el('span', { className: 'pill blue', text: P.info.tenant }), ' with ', el('span', { className: 'pill blue', text: P.info.other })),
      el('button', { className: 'btn ghost sm', onclick: function () { api('/api/compare/disconnect', 'POST', {}).then(function () { P.info.other = null; P.data = null; renderTenant(); }); } }, 'Disconnect other tenant')),
      boxes,
      el('p', { className: 'muted small', text: '"Where rules are used" compares which sources, transforms, identity profiles, identity attributes and provisioning policies use each rule: a rule used in one tenant and not the other is a deployment gap. Connector rules are compared in full, code included.' }),
      (function () {
        var c = el('input', { type: 'checkbox', checked: !!P.cloudRuleCode, 'aria-describedby': 'cloud-rule-note' });
        c.addEventListener('change', function () { P.cloudRuleCode = c.checked; renderTenant(); });
        return el('div', { className: 'note', style: 'margin-top:10px' },
          el('label', { className: 'check', style: 'font-weight:600' }, c, 'Also compare cloud rule code'),
          el('div', { id: 'cloud-rule-note', className: 'small', style: 'margin-top:4px', text: 'ISC has no plain read for cloud rules. With this on, IdentityScope starts one SP-Config export job of rules in each tenant, waits for it and compares the code. The export reads configuration and changes nothing, but it is a job you will see in the tenant, and the API client needs SP-Config access (the sp:config:read or sp:config:manage scope). Off by default; not used by change history or the drift check.' }));
      })(),
      el('div', { className: 'bar', style: 'margin-top:12px' },
        el('button', { className: 'btn primary', disabled: !!P.busy || (!P.kinds.length && !P.cloudRuleCode), onclick: function () { runJobInto(P, '/api/compare/run', { kinds: P.kinds, cloudRuleCode: !!P.cloudRuleCode }, renderTenant); } }, icon('cols'), 'Compare'),
        el('button', { className: 'btn ghost sm', onclick: function () { P.kinds = P.info.kinds.map(function (k) { return k.kind; }); renderTenant(); } }, 'All'),
        el('button', { className: 'btn ghost sm', onclick: function () { P.kinds = []; renderTenant(); } }, 'None'))));
    if (P.busy) { w.appendChild(busyBox(P.busy)); return; }
    if (P.error) { w.appendChild(el('div', { className: 'error', text: P.error })); return; }
    var d = P.data;
    if (!d) return;
    w.appendChild(el('div', { className: 'bar', style: 'justify-content:flex-end;margin-bottom:10px' }, downloads(P.job)));
    w.appendChild(simpleTable(['Type', 'Only in ' + d.a, 'Only in ' + d.b, 'Different', 'Same'], d.kinds.map(function (k) {
      return [k.label, k.error ? el('span', { className: 'chg lose', text: k.error }) : k.onlyA.length, k.error ? null : k.onlyB.length, k.error ? null : (k.different.length ? el('span', { className: 'chg lose', text: String(k.different.length) }) : 0), k.error ? null : k.same];
    })));
    d.kinds.forEach(function (k) {
      if (k.error || (!k.onlyA.length && !k.onlyB.length && !k.different.length)) return;
      var body = el('div');
      if (k.onlyA.length) body.appendChild(el('p', {}, el('b', { text: 'Only in ' + d.a + ': ' }), k.onlyA.join(', ')));
      if (k.onlyB.length) body.appendChild(el('p', {}, el('b', { text: 'Only in ' + d.b + ': ' }), k.onlyB.join(', ')));
      k.different.forEach(function (x) {
        body.appendChild(el('details', { className: 'adv', style: 'margin:8px 0' }, el('summary', { text: x.name + ' (' + x.differences.length + ' difference' + (x.differences.length > 1 ? 's' : '') + ')' }),
          simpleTable(['Setting', d.a, d.b], x.differences.map(function (y) { return [y.path, y.a, y.b]; }))));
      });
      w.appendChild(section(k.label, null, body));
    });
  }

