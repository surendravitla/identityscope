  // ---------- share reports (report packs) ----------
  function sharePanel() {
    var m = $('main');
    m.textContent = '';
    var w = el('div', { className: 'wrap', style: 'max-width:980px' });
    m.appendChild(w);
    pageHead(w, 'copy', '#334155', '#eef1f5', 'Share reports', 'Export reports to one file and import packs from colleagues or other companies. A pack holds report definitions only, never data or credentials.');
    var mine = state.reports.filter(function (r) { return r.custom; });
    var chosen = mine.map(function (r) { return r.definition.id; });
    var exportList = el('div', { className: 'checklist' }, (mine.length ? mine : state.reports.slice(0, 0)).map(function (r) {
      var c = el('input', { type: 'checkbox', checked: true });
      c.addEventListener('change', function () { chosen = chosen.filter(function (x) { return x !== r.definition.id; }); if (c.checked) chosen.push(r.definition.id); });
      return el('label', { className: 'cl-item' }, c, el('span', { text: r.definition.name + ' (' + r.definition.id + ')' }));
    }));
    w.appendChild(section('Export my reports', mine.length, mine.length ? el('div', {}, exportList, el('button', { className: 'btn primary', style: 'margin-top:12px', onclick: function () {
      if (!chosen.length) { toast('Choose at least one report'); return; }
      var a = el('a', { href: '/api/packs/download?ids=' + encodeURIComponent(chosen.join(',')) + '&k=' + encodeURIComponent(KEY), download: '' });
      document.body.appendChild(a); a.click(); a.remove();
    } }, icon('download'), 'Download pack')) : el('div', { className: 'muted', text: 'You have no reports of your own yet. Use New report or Customize on a ready-made report.' })));
    var box = el('div');
    var file = el('input', { type: 'file', accept: '.json,application/json' });
    file.addEventListener('change', function () {
      var f = file.files && file.files[0];
      if (!f) return;
      if (f.size > 1500000) { box.textContent = ''; box.appendChild(el('div', { className: 'error', text: 'The file is too large for a report pack.' })); return; }
      f.text().then(function (text) {
        return api('/api/packs/preview', 'POST', { text: text }).then(function (p) {
          box.textContent = '';
          var pick = p.entries.filter(function (e) { return e.status === 'new' || e.status === 'replaces yours'; }).map(function (e) { return e.id; });
          box.appendChild(simpleTable(['', 'Report', 'ID', 'What happens'], p.entries.map(function (e) {
            var ok = e.status === 'new' || e.status === 'replaces yours';
            var c = el('input', { type: 'checkbox', checked: ok, disabled: !ok });
            c.addEventListener('change', function () { pick = pick.filter(function (x) { return x !== e.id; }); if (c.checked) pick.push(e.id); });
            var what = e.status === 'new' ? el('span', { className: 'chg gain', text: 'Added' }) : e.status === 'replaces yours' ? el('span', { className: 'chg lose', text: 'Replaces your report with this ID' }) : e.status === 'built in' ? el('span', { className: 'chg off', text: 'Skipped: same ID as a ready-made report' }) : el('span', { className: 'chg lose', text: 'Skipped: ' + e.problems.join('; ') });
            return [c, e.name, e.id, what];
          })));
          box.appendChild(el('button', { className: 'btn primary', style: 'margin-top:12px', onclick: function () {
            api('/api/packs/import', 'POST', { text: text, ids: pick }).then(function (r) { toast(r.saved.length + ' report' + (r.saved.length === 1 ? '' : 's') + ' added'); loadLibrary(); }).catch(function (e) { box.appendChild(el('div', { className: 'error', text: errorText(e) })); });
          } }, icon('plus'), 'Add the chosen reports'));
        });
      }).catch(function (e) { box.textContent = ''; box.appendChild(el('div', { className: 'error', text: errorText(e) })); });
    });
    w.appendChild(section('Import a pack', null, el('div', {}, el('p', { className: 'muted small', style: 'margin-top:0', text: 'Choose a .json pack file. You see every report before anything is added. Ready-made reports are never replaced.' }), file, box)));
  }

