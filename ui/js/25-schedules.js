  // ---------- schedules ----------
  var DAYNAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  function loadSchedules(message) {
    var box = $('schedules');
    box.textContent = '';
    box.appendChild(el('div', { className: 'wrap' }, el('div', { className: 'progress' }, el('span', { className: 'spinner' }), el('span', { text: 'Loading schedules...' }))));
    Promise.all([api('/api/schedules'), state.reports.length ? Promise.resolve(state.reports) : api('/api/reports')]).then(function (r) {
      state.sched = r[0];
      state.reports = r[1];
      renderSchedules(message);
    }).catch(function (e) { box.textContent = ''; box.appendChild(el('div', { className: 'error', text: errorText(e) })); });
  }

  function renderSchedules(message) {
    var sd = state.sched, outer = $('schedules');
    outer.textContent = '';
    var box = el('div', { className: 'wrap', style: 'max-width:1120px' });
    outer.appendChild(box);
    box.appendChild(el('div', { className: 'rhead', style: 'margin-bottom:18px' }, el('span', { className: 'cat-ico', style: 'color:#2457d6;background:#eaf0fd' }, icon('clock')),
      el('div', {}, el('h2', { text: 'Schedules' }), el('p', { className: 'desc', text: 'Send reports by email or to Teams/Slack automatically. Files are also saved in ' + sd.outputDir + '.' }))));
    if (message) box.appendChild(el('div', { className: 'success', text: message }));

    if (state.editing) {
      box.appendChild(jobForm(state.editing));
      if (!sd.email) {
        box.appendChild(el('div', { className: 'note', text: 'To send this report by email, fill in the email server once (below). For Teams or Slack only, you can skip it.' }));
        box.appendChild(emailCard(true));
      }
      return;
    }

    // tenant for automatic runs
    var remember = el('section', { className: 'card' }, el('div', { className: 'card-h' }, el('h3', { text: 'Tenant for automatic runs' })));
    if (sd.remembered) {
      remember.appendChild(el('div', { className: 'bar' }, el('span', { className: 'pill on', text: 'Saved on this computer' }),
        el('span', { className: 'muted', text: 'Automatic runs sign in with the saved token, even when this screen is closed.' }),
        el('button', { className: 'btn sm', text: 'Forget it', onclick: function () { api('/api/remember', 'POST', { remember: false }).then(function () { loadSchedules('Saved tenant details removed.'); }); } })));
    } else if (state.signedIn) {
      remember.appendChild(el('div', { className: 'bar' }, el('span', { className: 'pill off', text: 'Not saved' }),
        el('span', { className: 'muted', text: 'You signed in with SailPoint. Sign-ins expire, so automatic runs need a personal access token: disconnect, connect with a token of a reporting identity, then click "Remember my tenant". "Run now" works with your sign-in.' })));
    } else {
      remember.appendChild(el('div', { className: 'bar' }, el('span', { className: 'pill off', text: 'Not saved' }),
        el('span', { className: 'muted', text: 'Automatic runs happen when this screen is closed, so they need your tenant details saved on this computer (in your user profile, readable only by you).' }),
        el('button', { className: 'btn primary sm', text: 'Remember my tenant', onclick: function () {
          api('/api/remember', 'POST', { remember: true }).then(function () { loadSchedules('Tenant details saved for automatic runs.'); }).catch(function (e) { alert(errorText(e)); });
        } })));
    }
    box.appendChild(remember);

    // jobs
    var jobsCard = el('section', { className: 'card' }, el('div', { className: 'card-h' }, el('h3', { text: 'My schedules' }),
      el('button', { className: 'btn primary', text: '+ New schedule', onclick: function () { state.editing = { isNew: true }; renderSchedules(); } })));
    if (!sd.jobs.length) jobsCard.appendChild(el('div', { className: 'muted', text: 'No schedules yet. Click "New schedule", or open a report and click "Schedule this report".' }));
    else {
      var t = el('table', { className: 'jobs' }, el('thead', {}, el('tr', {}, ['Name', 'Report', 'When', 'Sends to', 'Runs automatically', ''].map(function (h) { return el('th', { text: h }); }))));
      var tb = el('tbody');
      sd.jobs.forEach(function (j) {
        var to = [];
        if (j.emailTo.length) to.push(j.emailTo.join(', '));
        if (j.webhookKind) to.push(j.webhookKind === 'teams' ? 'Teams' : j.webhookKind === 'slack' ? 'Slack' : 'Webhook');
        var status = el('div');
        var auto = j.automatic
          ? el('div', {}, el('span', { className: 'pill on', text: 'On' }), el('div', { className: 'muted', style: 'font-size:12px', text: 'Next: ' + j.automatic.next }))
          : el('span', { className: 'pill off', text: 'Off' });
        tb.appendChild(el('tr', {},
          el('td', { text: j.name }), el('td', { text: j.reportName }), el('td', { text: j.whenText }), el('td', { text: to.join(' + ') || 'files only' }), el('td', {}, auto),
          el('td', {}, el('div', { className: 'actions' },
            el('button', { className: 'btn sm', text: 'Run now', onclick: function () { runNow(j, status); } }),
            el('button', { className: 'btn sm', text: j.automatic ? 'Turn off' : 'Turn on', title: sd.windows === false ? '' : 'Uses Windows Task Scheduler', onclick: function () { toggleAuto(j); } }),
            el('button', { className: 'btn sm', text: 'Edit', onclick: function () { state.editing = j; renderSchedules(); } }),
            el('button', { className: 'btn sm', text: 'Delete', onclick: function () {
              if (!confirm('Delete the schedule "' + j.name + '"?')) return;
              api('/api/schedules/jobs/' + encodeURIComponent(j.name), 'DELETE').then(function () { loadSchedules('Schedule deleted.'); });
            } })))));
        tb.appendChild(el('tr', {}, el('td', { colspan: '6', style: 'border-bottom:none;padding-top:0' }, status, j.lastLog ? el('details', {}, el('summary', { className: 'muted', text: 'Last automatic runs' }), el('div', { className: 'log', text: j.lastLog })) : null)));
      });
      t.appendChild(tb);
      jobsCard.appendChild(el('div', { className: 'table-wrap', style: 'max-height:none' }, t));
    }
    box.appendChild(jobsCard);
    box.appendChild(emailCard());
  }

  function runNow(j, status) {
    status.textContent = '';
    status.appendChild(el('div', { className: 'progress' }, el('span', { className: 'spinner' }), el('span', { text: 'Running "' + j.name + '" now...' })));
    api('/api/schedules/jobs/' + encodeURIComponent(j.name) + '/run', 'POST', {}).then(function (r) {
      var check = function () {
        api('/api/schedules/runs/' + r.run).then(function (s) {
          if (s.state === 'running') { setTimeout(check, 1000); return; }
          var o = s.outcome;
          status.textContent = '';
          if (o.ok) {
            var parts = [(o.rows || 0).toLocaleString('en-US') + ' rows'];
            if (o.skipped) parts.push('nothing sent (no rows)');
            if (o.delivered.length) parts.push('sent: ' + o.delivered.join(', '));
            if (o.files.length) parts.push('saved ' + o.files.length + ' file(s)');
            status.appendChild(el('div', { className: 'success', text: 'Done: ' + parts.join(' · ') }));
          } else status.appendChild(el('div', { className: 'error', text: o.error || 'Failed' }));
        });
      };
      check();
    }).catch(function (e) { status.textContent = ''; status.appendChild(el('div', { className: 'error', text: errorText(e) })); });
  }

  function toggleAuto(j) {
    api('/api/schedules/jobs/' + encodeURIComponent(j.name) + '/automatic', 'POST', { on: !j.automatic })
      .then(function () { loadSchedules(j.automatic ? 'Automatic runs turned off for "' + j.name + '".' : '"' + j.name + '" will now run automatically (' + j.whenText + ') while this computer is on.'); })
      .catch(function (e) { alert(errorText(e)); });
  }

  function emailCard(inForm) {
    var e = state.sched.email || {};
    var host = el('input', { className: 'input', value: e.host || '', placeholder: 'smtp.office365.com' });
    var port = el('input', { className: 'input', value: e.port || 587, style: 'width:90px' });
    var user = el('input', { className: 'input', value: e.user || '', placeholder: 'reports@company.com' });
    var pass = el('input', { className: 'input', type: 'password', placeholder: e.passwordSaved ? 'saved (leave empty to keep)' : '' });
    var from = el('input', { className: 'input', value: e.from || '', placeholder: 'IAM Reports <reports@company.com>' });
    var testTo = el('input', { className: 'input', placeholder: 'you@company.com', style: 'width:240px' });
    var msg = el('div');
    var card = el('section', { className: 'card' }, el('div', { className: 'card-h' }, el('h3', { text: 'Email server' })),
      el('p', { className: 'muted', style: 'margin-top:0', text: 'Ask your mail team for an SMTP relay or an app password. The password is stored only on this computer.' }),
      el('div', { className: 'grid' }, el('label', { className: 'field' }, el('span', { className: 'lbl', text: 'Server' }), host), el('label', { className: 'field' }, el('span', { className: 'lbl', text: 'Port' }), port),
        el('label', { className: 'field' }, el('span', { className: 'lbl', text: 'User name' }), user), el('label', { className: 'field' }, el('span', { className: 'lbl', text: 'Password' }), pass)),
      el('div', { className: 'grid' }, el('label', { className: 'field' }, el('span', { className: 'lbl', text: 'From' }), from)),
      el('div', { className: 'bar' },
        el('button', { className: 'btn primary', text: 'Save email settings', onclick: function () {
          msg.textContent = '';
          api('/api/schedules/email', 'PUT', { host: host.value, port: Number(port.value), user: user.value, password: pass.value, from: from.value })
            .then(function () {
              if (!inForm) return loadSchedules('Email settings saved.');
              return api('/api/schedules').then(function (sd) {
                state.sched = sd;
                msg.appendChild(el('div', { className: 'success', text: 'Email settings saved. Now click "Save schedule" above.' }));
              });
            })
            .catch(function (er) { msg.appendChild(el('div', { className: 'error', text: errorText(er) })); });
        } }),
        el('span', { className: 'muted', text: 'Send a test to' }), testTo,
        el('button', { className: 'btn', text: 'Send test email', onclick: function () {
          msg.textContent = '';
          msg.appendChild(el('div', { className: 'progress' }, el('span', { className: 'spinner' }), el('span', { text: 'Sending...' })));
          api('/api/schedules/email/test', 'POST', { to: testTo.value }).then(function () { msg.textContent = ''; msg.appendChild(el('div', { className: 'success', text: 'Test email sent to ' + testTo.value + '.' })); })
            .catch(function (er) { msg.textContent = ''; msg.appendChild(el('div', { className: 'error', text: errorText(er) })); });
        } })),
      msg);
    return card;
  }

  function jobForm(j) {
    var editing = !j.isNew;
    var reports = state.reports.map(function (r) { return r.definition; });
    var name = el('input', { className: 'input', value: j.name || '', placeholder: 'weekly-leavers' });
    var reportSel = el('select', { className: 'input' }, el('option', { value: '', text: 'Choose a report' }), el('option', { value: '@instant-check', text: 'Instant check (all checks, a summary)' }), el('option', { value: '@all-tenants-check', text: 'All tenants: instant check of every customer tenant (partner overview)' }), reports.map(function (d) { return el('option', { value: d.id, text: d.name }); }));
    reportSel.value = j.report || '';
    var paramsBox = el('div');
    var paramValues = Object.assign({}, j.params || {});
    function drawParams() {
      paramsBox.textContent = '';
      var d = reports.filter(function (x) { return x.id === reportSel.value; })[0];
      if (!d || !d.params) return;
      var g = paramsGrid(d.params, paramValues);
      if (g) { g.style.marginBottom = '14px'; paramsBox.appendChild(g); }
    }
    var nameFor = function (r) { return r === '@instant-check' ? 'daily-instant-check' : r === '@all-tenants-check' ? 'daily-all-tenants' : r; };
    reportSel.addEventListener('change', function () { paramValues = {}; drawParams(); if ((!name.value || name.value === '@instant-check' || name.value === '@all-tenants-check') && reportSel.value) name.value = nameFor(reportSel.value); });
    drawParams();
    if (!name.value && j.report) name.value = nameFor(j.report);

    var w = j.when || { every: 'week', time: '08:00', weekday: 1, day: 1 };
    var every = el('select', { className: 'input' }, el('option', { value: 'day', text: 'Every day' }), el('option', { value: 'week', text: 'Every week' }), el('option', { value: 'month', text: 'Every month' }));
    every.value = w.every;
    var time = el('input', { className: 'input', type: 'time', value: w.time || '08:00' });
    var weekday = el('select', { className: 'input' }, DAYNAMES.map(function (n, i) { return el('option', { value: String(i), text: 'on ' + n }); }));
    weekday.value = String(w.weekday === undefined ? 1 : w.weekday);
    var day = el('select', { className: 'input' }, Array.from({ length: 28 }, function (_, i) { return el('option', { value: String(i + 1), text: 'on day ' + (i + 1) }); }));
    day.value = String(w.day || 1);
    var syncWhen = function () { weekday.style.display = every.value === 'week' ? '' : 'none'; day.style.display = every.value === 'month' ? '' : 'none'; };
    every.addEventListener('change', syncWhen); syncWhen();

    var fmts = j.formats || ['xlsx'];
    var checks = ['xlsx', 'csv', 'html'].map(function (f) {
      var c = el('input', { type: 'checkbox' });
      c.checked = fmts.indexOf(f) >= 0;
      return { f: f, c: c };
    });
    var emailTo = el('input', { className: 'input', value: (j.emailTo || []).join(', '), placeholder: 'audit@company.com, you@company.com' });
    var allow = {};
    (j.allowUnverified || []).forEach(function (a) { allow[a.toLowerCase()] = true; });
    var recipientsBox = el('div');
    function showRecipients(list) {
      recipientsBox.textContent = '';
      list.forEach(function (r) {
        var line = el('div', { style: 'font-size:13px;margin:3px 0' });
        if (r.ok) {
          line.appendChild(el('span', { className: 'ok', text: '\u2713 ' + r.email }));
          line.appendChild(el('span', { className: 'muted', text: r.identity ? '  (' + r.identity + ')' : r.reason ? '  (' + r.reason + ')' : '' }));
        } else {
          line.appendChild(el('span', { style: 'color:var(--danger)', text: '\u2717 ' + r.email + ': ' + r.reason }));
          if (r.reason === 'no identity in ISC has this email') {
            var c = el('input', { type: 'checkbox' });
            c.checked = !!allow[r.email.toLowerCase()];
            c.addEventListener('change', function () { if (c.checked) allow[r.email.toLowerCase()] = true; else delete allow[r.email.toLowerCase()]; });
            line.appendChild(el('label', { className: 'check', style: 'margin-left:12px' }, c, 'It is a shared mailbox or distribution list of our company: allow it'));
          }
        }
        recipientsBox.appendChild(line);
      });
    }
    var checkBtn = el('button', { className: 'btn sm', text: 'Check recipients in ISC', onclick: function () {
      recipientsBox.textContent = 'Checking...';
      api('/api/schedules/recipients', 'POST', { emails: emailTo.value, allowUnverified: Object.keys(allow) })
        .then(function (r) { showRecipients(r.recipients); })
        .catch(function (e) { recipientsBox.textContent = ''; recipientsBox.appendChild(el('div', { className: 'error', text: errorText(e) })); });
    } });
    var kind = el('select', { className: 'input' }, el('option', { value: '', text: 'No chat message' }), el('option', { value: 'teams', text: 'Microsoft Teams' }), el('option', { value: 'slack', text: 'Slack' }));
    kind.value = j.webhookKind || '';
    var hook = el('input', { className: 'input', placeholder: j.webhookSaved ? 'saved (leave empty to keep)' : 'https://...' });
    var syncHook = function () { hook.parentNode.style.display = kind.value ? '' : 'none'; };
    var sendWhen = el('select', { className: 'input', style: 'width:auto' },
      el('option', { value: 'always', text: 'every time it runs' }),
      el('option', { value: 'rows', text: 'only when there is something (rows, or a check that is not OK)' }),
      el('option', { value: 'new', text: 'only when something is new or got worse since the last run' }));
    sendWhen.value = j.sendWhen || (j.skipWhenEmpty ? 'rows' : (j.isNew && (j.report === '@instant-check' || j.report === '@all-tenants-check') ? 'new' : 'always'));
    reportSel.addEventListener('change', function () { if ((reportSel.value === '@instant-check' || reportSel.value === '@all-tenants-check') && sendWhen.value === 'always') sendWhen.value = 'new'; });
    var msg = el('div');
    var hookLabel = el('label', { className: 'field' }, el('span', { className: 'lbl', text: 'Webhook address (Teams: channel > Workflows > "Send webhook alerts to a channel")' }), hook);
    var form = el('section', { className: 'card' }, el('div', { className: 'card-h' }, el('h3', { text: editing ? 'Edit schedule' : 'New schedule' })),
      el('div', { className: 'grid' }, el('label', { className: 'field' }, el('span', { className: 'lbl', text: 'Name' }), name), el('label', { className: 'field' }, el('span', { className: 'lbl', text: 'Report' }), reportSel)),
      paramsBox,
      el('div', { className: 'inline', style: 'margin-bottom:14px' }, el('span', { className: 'muted', text: 'Runs' }), every, weekday, day, el('span', { className: 'muted', text: 'at' }), time),
      el('div', { className: 'bar', style: 'margin-bottom:12px' }, el('span', { className: 'muted', text: 'Files:' }), checks.map(function (x) { return el('label', { className: 'check' }, x.c, x.f === 'xlsx' ? 'Excel' : x.f.toUpperCase()); }),
        el('span', { className: 'muted', style: 'margin-left:12px', text: 'Send' }), sendWhen),
      el('div', { className: 'inline', style: 'align-items:flex-start;margin:6px 0 16px' },
        el('label', { className: 'field', style: 'flex:1;min-width:300px;margin:0' }, el('span', { className: 'lbl', text: 'Email to' }), emailTo, el('span', { className: 'hint', text: 'Comma separated. Each address must belong to an active identity in ISC.' })),
        el('div', { style: 'padding-top:23px' }, checkBtn)),
      recipientsBox,
      el('div', { className: 'grid' }, el('label', { className: 'field' }, el('span', { className: 'lbl', text: 'Also post a summary to' }), kind), hookLabel),
      el('p', { className: 'muted', text: 'Chat messages carry only counts and check results, never names; the data goes by email or stays in the saved files.' }),
      msg,
      el('div', { className: 'bar' },
        el('button', { className: 'btn primary', text: 'Save schedule', onclick: function () {
          msg.textContent = '';
          var body = {
            previousName: editing ? j.name : undefined,
            name: name.value.trim(), report: reportSel.value, params: paramValues,
            when: { every: every.value, time: time.value, weekday: Number(weekday.value), day: Number(day.value) },
            formats: checks.filter(function (x) { return x.c.checked; }).map(function (x) { return x.f; }),
            emailTo: emailTo.value, allowUnverified: Object.keys(allow), webhookKind: kind.value || undefined, webhookUrl: hook.value, sendWhen: sendWhen.value
          };
          api('/api/schedules/jobs', 'POST', body).then(function (r) {
            state.editing = null;
            loadSchedules('Schedule "' + r.saved + '" saved. Click "Run now" to try it, and "Turn on" to run it automatically.');
          }).catch(function (e) {
            if (e.data && e.data.recipients) { msg.appendChild(el('div', { className: 'error', text: e.message })); showRecipients(e.data.recipients); }
            else msg.appendChild(el('div', { className: 'error', text: errorText(e) }));
          });
        } }),
        el('button', { className: 'btn', text: 'Cancel', onclick: function () { state.editing = null; renderSchedules(); } })));
    kind.addEventListener('change', syncHook);
    setTimeout(syncHook, 0);
    return form;
  }

