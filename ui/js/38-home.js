  // ---------- 0.28.9: Home, the first page after connecting ----------
  // A map of what the program does, by the question someone arrives with. Every card opens a page
  // that already exists; nothing is read from ISC to draw this page.
  function renderHomePage() {
    var w = $('home');
    w.textContent = '';
    var wrap = el('div', { className: 'wrap' });
    w.appendChild(wrap);
    var builtins = (state.reports || []).filter(function (r) { return !r.custom; }).length;
    var checks = state.chk && state.chk.meta ? state.chk.meta.checks.length : 0;
    var stats = el('div', { className: 'hero-stats' },
      el('div', {}, el('b', { text: builtins ? String(builtins) : '48' }), 'ready-made reports'),
      checks ? el('div', {}, el('b', { text: String(checks) }), 'health checks') : null,
      el('div', {}, el('b', { text: 'Read-only' }), 'nothing changes in ISC'),
      el('span', { style: 'flex:1' }),
      el('button', { className: 'btn', style: 'align-self:center', onclick: function () { showPage('checks'); } }, icon('pulse'), 'Run the instant check'),
      el('button', { className: 'btn', style: 'align-self:center', onclick: function () { showPage('reports'); } }, icon('grid'), 'Browse reports'));
    wrap.appendChild(el('div', { className: 'hero' },
      el('h2', { text: 'Welcome to IdentityScope' }),
      el('p', { text: 'One-click answers about your SailPoint Identity Security Cloud tenant' + (state.demo ? ' (this is the demo tenant: all data is made up).' : '.') + ' Pick where to start.' }),
      stats));
    var card = function (cat, title, text, go) {
      return el('button', { className: 'rcard', style: 'min-height:0', onclick: go }, el('div', { className: 'top' }, catIcon(cat), el('h3', { text: title })), el('p', { text: text, style: 'display:block;overflow:visible' }));
    };
    var group = function (title, hint, cards) {
      wrap.appendChild(el('div', { className: 'sec-h' }, el('h3', { text: title }), el('span', { className: 'muted small', text: hint })));
      wrap.appendChild(el('div', { className: 'cards', style: 'margin-bottom:6px;grid-template-columns:repeat(auto-fit,minmax(270px,1fr))' }, cards));
    };
    group('Every day', 'is everything healthy?', [
      card('Operations', 'Instant check', 'Provisioning, aggregations, Virtual Appliances, workflows, leavers and more in one click. Failures are grouped by cause.', function () { showPage('checks'); }),
      card('Lifecycle', 'Warnings', 'What is about to go wrong: access ending soon, missed joiners and leavers, items waiting on someone who left.', function () { showPage('warnings'); }),
      card('Configuration', 'Logs', 'What ISC recorded for a source, and a reader for a connector log file from your Virtual Appliance.', function () { showPage('logs'); })
    ]);
    group('Find an answer', 'who has what, and why?', [
      card('Identities', 'Reports', (builtins || 48) + ' ready-made reports: terminated identities with active accounts, uncorrelated accounts, privileged access and more. Export to Excel, CSV or HTML.', function () { showPage('reports'); }),
      card('My reports', 'Build your own report', 'Pick the kind of data, add filters by pointing and clicking, choose the columns. No query language needed.', function () { showPage('reports'); newReport(); }),
      card('Application owners', 'Look up an identity or source', 'Accounts, access, recent failures and hints on one page: "why can’t this identity log in?"', function () { state.lk.tab = 'person'; showPage('lookup'); })
    ]);
    group('Before you change something', 'what would happen?', [
      card('Lifecycle', 'Preview a role change', 'Change a role’s membership criteria and see exactly who would gain or lose it, before you save anything in ISC.', function () { state.roleTab = 'impact'; showPage('roles'); }),
      card('Access model', 'Compare roles', 'Two roles side by side: shared and different access, overlap of members, how similar they are.', function () { state.roleTab = 'compare'; showPage('roles'); }),
      card('Configuration', 'Build & test', 'Try a transform on test values or real identities, and see where each transform is used, before changing it.', function () { showPage('build'); })
    ]);
    group('For audits and reviews', 'what can I hand over?', [
      card('Certifications', 'Audit', 'Certification progress, separation of duties, review coverage, and an evidence pack ready to hand to an auditor.', function () { showPage('certs'); }),
      card('Requests', 'Insights', 'A monthly summary, unused access that could be reclaimed, and how access requests are going.', function () { showPage('monthly'); }),
      card('Hygiene', 'Schedules', 'Send any report or the instant check by email, Teams or Slack on a schedule. Alerts only when something is new or worse.', function () { state.editing = null; showPage('schedules'); })
    ]);
    group('Your setup', 'one tenant or several', [
      card('Application owners', 'All tenants', 'Sandbox, QA and production, or several customers: the daily checks of every tenant side by side. Also at the top right of every page.', function () { showPartner(); }),
      card('Configuration', 'Tenant', 'Size and health of this tenant, API credentials, change history, and a comparison with another tenant.', function () { showPage('tenant'); }),
      card('Identities', 'Non-employees', 'For tenants with Non-Employee Risk Management: profiles, end dates and portal users who left.', function () { showPage('nerm'); })
    ]);
    wrap.appendChild(el('p', { className: 'muted small', style: 'margin-top:22px', text: 'IdentityScope only reads from ISC. Nothing on these pages changes your tenant. Click the IS logo at the top left to come back here.' }));
  }
