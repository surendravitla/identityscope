  // ---------- Tenant > Governance groups: where each one is used ----------
  function tuState() {
    if (!state.tu) state.tu = { groups: { show: 'look', open: null }, triggers: { open: null } };
    return state.tu;
  }
  var TU_TONE = { bad: 'lose', warn: 'keep', info: 'off' };
  function tuFindings(r) {
    if (!r.findings.length) return '';
    return el('div', {}, r.findings.map(function (f, i) { return el('div', { style: 'margin:1px 0' }, pill(f, i === 0 ? (TU_TONE[r.level] || 'off') : (/Not used|Switched off/.test(f) ? 'off' : 'keep'))); }));
  }
  function tuChips(H, options) {
    return el('div', { className: 'bar', style: 'gap:6px' }, options.map(function (o) {
      return el('button', { className: 'chip' + (H.show === o[0] ? ' active' : ''), 'aria-pressed': H.show === o[0] ? 'true' : 'false', onclick: function () { H.show = o[0]; H.open = null; renderTenant(); } }, o[1] + ' (' + o[2] + ')');
    }));
  }
  function renderGroupUsage(w) {
    var H = tuState().groups;
    if (!owRunBar(w, H, '/api/watch/group-usage/run', 'Read governance groups', 'Before you change or delete a governance group, see everything that depends on it: access profiles, roles, sources, SoD policies and workflows. A group that is still used but has nobody active in it sends its approvals to no one.', groupFilter(H), function () { return { group: H.group || undefined }; }, renderTenant)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.groups, 'governance groups'), stat(T.used, 'used somewhere'), stat(T.unused, 'not used anywhere'), stat(T.nobodyActive, 'used, but nobody active in it', 'lose'), stat(T.noOwner, 'without an active owner', 'lose')));
    var sets = {
      look: d.rows.filter(function (r) { return r.level === 'bad' || r.level === 'warn'; }),
      used: d.rows.filter(function (r) { return r.usedIn > 0; }),
      unused: d.rows.filter(function (r) { return r.usedIn === 0; }),
      all: d.rows
    };
    if (H.show === 'look' && !sets.look.length) H.show = 'all';
    var q = el('input', { className: 'input', placeholder: 'Search a group, member or object', value: H.q || '', style: 'max-width:300px', 'aria-label': 'Search governance groups' });
    var box = el('div');
    var draw = function () {
      var needle = (H.q || '').toLowerCase();
      var list = sets[H.show].filter(function (r) { return !needle || JSON.stringify([r.group, r.owner, r.memberList, r.uses, r.findings]).toLowerCase().indexOf(needle) >= 0; });
      box.textContent = '';
      if (!list.length) { box.appendChild(el('p', { className: 'muted', text: needle ? 'Nothing matches.' : 'None.' })); return; }
      box.appendChild(simpleTable(['Group', 'Owner', 'Active members', 'Used in', 'What stands out'], list.slice(0, 1000).map(function (r) {
        var open = H.open === r.id;
        return [
          el('button', { className: 'linklike', 'aria-expanded': open ? 'true' : 'false', title: r.description || '', onclick: function () { H.open = open ? null : r.id; renderTenant(); } }, (open ? '▾ ' : '▸ ') + r.group),
          r.owner ? el('span', {}, r.owner, r.ownerState !== 'active' ? el('span', { className: 'muted small', text: ' (' + r.ownerState + ')' }) : null) : '',
          r.activeMembers === null ? r.members + ' (not read)' : r.activeMembers + ' of ' + r.members,
          r.usedIn === null ? '' : r.usedIn + (r.usedIn === 1 ? ' place' : ' places'),
          tuFindings(r)
        ];
      }), 'Governance groups'));
    };
    q.addEventListener('input', function () { H.q = q.value; draw(); });
    draw();
    w.appendChild(section('Groups', sets[H.show].length, el('div', {},
      el('div', { className: 'bar', style: 'margin-bottom:10px' }, tuChips(H, [['look', 'Needs a look', sets.look.length], ['used', 'Used', sets.used.length], ['unused', 'Not used', sets.unused.length], ['all', 'All', sets.all.length]]), q, el('span', { style: 'flex:1' }), downloads(H.job)), box)));
    var r = d.rows.filter(function (x) { return x.id === H.open; })[0];
    if (!r) return;
    var kinds = {};
    r.uses.forEach(function (u) { kinds[u.kind] = (kinds[u.kind] || 0) + 1; });
    var why = r.level === 'bad' ? 'Whatever is sent to this group reaches nobody: ' + (r.members ? 'all ' + r.members + ' members have left.' : 'it has no members.')
      : r.usedIn === 0 ? 'Nothing IdentityScope can see depends on this group.' : 'These depend on the group. Change them first if you plan to remove it.';
    var card = el('section', { className: 'card', style: 'border:2px solid var(--accent)' },
      el('div', { className: 'card-h' }, el('h3', { text: r.group + ' · used in ' + (r.usedIn === null ? 'an unknown number of places' : r.usedIn + (r.usedIn === 1 ? ' place' : ' places')) })),
      el('p', { className: 'muted', style: 'margin:0 0 10px', text: why }));
    if (r.uses.length) {
      card.appendChild(el('div', { className: 'bar', style: 'gap:6px;margin-bottom:8px' }, Object.keys(kinds).sort().map(function (k) { return el('span', { className: 'pill off', text: k + ' ' + kinds[k] }); })));
      card.appendChild(simpleTable(['Kind', 'Name', 'How the group is used'], r.uses.map(function (u) { return [u.kind, u.name, u.how]; }), 'Where ' + r.group + ' is used'));
      card.appendChild(el('div', { style: 'margin-top:8px' }, tableExport('Where ' + r.group + ' is used', ['Group', 'Kind', 'Name', 'How the group is used'], function () { return r.uses.map(function (u) { return [r.group, u.kind, u.name, u.how]; }); })));
    } else if (r.usedIn) card.appendChild(note('ISC counts ' + r.usedIn + ' connections for this group, but the list could not be read.'));
    card.appendChild(el('h4', { text: 'Members', style: 'margin:16px 0 6px' }));
    card.appendChild(r.activeMembers === null ? el('p', { className: 'muted', text: 'The members could not be read.' })
      : simpleTable(['Member', 'State in ISC'], r.memberList.map(function (m) { return [m.name, m.active ? 'active' : pill(m.state, 'lose')]; }), 'Members of ' + r.group));
    w.appendChild(card);
  }

  // ---------- Tenant > Event triggers: are the deliveries arriving? ----------
  function tuDayBars(days, now) {
    var list = [], max = 1, i, day, c;
    for (i = 13; i >= 0; i--) {
      day = new Date(now - i * 86400000).toISOString().slice(0, 10);
      c = (days || {})[day] || { ok: 0, failed: 0 };
      list.push({ day: day, ok: c.ok, failed: c.failed });
      max = Math.max(max, c.ok + c.failed);
    }
    return el('div', { className: 'daybars', role: 'img', 'aria-label': 'Deliveries per day over the last 14 days: ' + list.map(function (x) { return x.day + ' ' + x.ok + ' delivered, ' + x.failed + ' failed'; }).join('; ') },
      list.map(function (x) {
        return el('div', { className: 'daybar', title: x.day + ': ' + x.ok + ' delivered, ' + x.failed + ' failed' },
          el('i', { className: 'bad', style: 'height:' + Math.round(x.failed / max * 100) + '%' }), el('i', { className: 'ok', style: 'height:' + Math.round(x.ok / max * 100) + '%' }),
          el('span', { text: x.day.slice(8) }));
      }));
  }
  function tuWhen(v) {
    if (!v) return '';
    if (String(v).length <= 10) return v;
    var t = whenText(String(v).replace('T', ' ').slice(0, 19) + 'Z');
    return t ? el('span', { title: t.title, text: t.text }) : String(v).slice(0, 16).replace('T', ' ');
  }
  function renderTriggerDeliveries(w) {
    var H = tuState().triggers;
    if (!owRunBar(w, H, '/api/watch/trigger-deliveries/run', 'Read deliveries', 'Event triggers send what happens in ISC to other systems. ISC keeps the result of a delivery for 24 hours, or 48 when it failed, and tells nobody when one fails. This page reads the results and keeps the number per day on this computer, so a subscription that broke last week still shows.', null, null, renderTenant)) return;
    var d = H.data, T = d.totals;
    w.appendChild(el('div', { className: 'bigstats' }, stat(T.subscriptions, 'subscriptions'), stat(T.on, 'switched on'), stat(T.failing, 'with failed deliveries', 'lose'), stat(T.quiet, 'gone quiet', 'lose'), stat(d.keptDays, d.keptDays === 1 ? 'day of counts kept' : 'days of counts kept')));
    if (d.keptDays < 15) w.appendChild(note('Counts are kept from the first read' + (d.keptDays ? ', ' + (d.keptDays === 1 ? 'today' : d.keptDays + ' days ago') : '') + '. "Gone quiet" needs two weeks of them. To add to them every day without opening this page, switch on the check "Event trigger deliveries" in the check settings and schedule the daily check.'));
    if (!d.rows.length) { w.appendChild(el('p', { className: 'muted', text: 'This tenant has no event trigger subscriptions.' })); return; }
    w.appendChild(section('Subscriptions', d.rows.length, el('div', {},
      el('div', { className: 'bar', style: 'margin-bottom:10px' }, el('span', { style: 'flex:1' }), downloads(H.job)),
      simpleTable(['Subscription', 'Event', 'Sent to', 'On', 'Delivered (24 h)', 'Failed (48 h)', 'Last delivery', 'What stands out'], d.rows.map(function (r) {
        var open = H.open === r.id;
        return [
          el('button', { className: 'linklike', 'aria-expanded': open ? 'true' : 'false', onclick: function () { H.open = open ? null : r.id; renderTenant(); } }, (open ? '▾ ' : '▸ ') + r.name),
          r.event, r.sentTo, r.enabled ? 'on' : 'off', r.delivered, r.failed, r.last ? tuWhen(r.last) : el('span', { className: 'muted', text: 'none recorded' }), tuFindings(r)
        ];
      }), 'Event trigger subscriptions'))));
    var r = d.rows.filter(function (x) { return x.id === H.open; })[0];
    if (!r) return;
    var fails = d.failures.filter(function (f) { return f.subscriptionId === r.id; });
    var card = el('section', { className: 'card', style: 'border:2px solid var(--accent)' },
      el('div', { className: 'card-h' }, el('h3', { text: r.name + (r.failed === null ? '' : ' · ' + r.failed + ' failed, ' + r.delivered + ' delivered') })),
      el('p', { className: 'muted', style: 'margin:0 0 10px', text: r.event + ' → ' + r.sentTo.toLowerCase() + '. ' + (r.enabled ? '' : 'Switched off. ') + (r.waiting ? r.waiting + ' still waiting for an answer.' : '') }),
      el('div', { className: 'muted small', text: 'Deliveries per day (UTC) over the last 14 days, from the counts kept on this computer' }),
      tuDayBars(d.kept[r.id], Date.now()),
      el('div', { className: 'muted small', style: 'margin:4px 0 12px' }, el('span', { className: 'daykey ok' }), ' delivered  ', el('span', { className: 'daykey bad' }), ' failed'));
    if (fails.length) {
      card.appendChild(simpleTable(['When', 'Event', 'What ISC recorded'], fails.slice(0, 200).map(function (f) { return [tuWhen(f.when), f.event, f.error]; }), 'Failed deliveries of ' + r.name));
      if (fails.length > 200) card.appendChild(el('p', { className: 'muted small', text: 'The first 200 of ' + fails.length + ' are shown; the download has all of them.' }));
      card.appendChild(el('div', { style: 'margin-top:8px' }, tableExport('Failed deliveries of ' + r.name, ['Subscription', 'When (UTC)', 'Event', 'What ISC recorded'], function () { return fails.map(function (f) { return [r.name, String(f.when).replace('T', ' ').slice(0, 19) + 'Z', f.event, f.error]; }); })));
    } else card.appendChild(el('p', { className: 'muted', text: r.failed === null ? 'The delivery results could not be read.' : 'No failed delivery in the last 48 hours.' }));
    card.appendChild(el('p', { className: 'muted small', style: 'margin-top:10px', text: 'The content of an event is not shown or kept: only the time, the event and the error.' }));
    w.appendChild(card);
  }
