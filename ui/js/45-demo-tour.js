  // ---------- A short tour of the demo tenant ----------
  // Each step opens a page and says what to press and what to look for. Nothing is run for the visitor.
  var TOUR = [
    ['Start with the Instant check', 'Press "Run all checks". Each tile is one question about the tenant. Open "Provisioning errors" to see what is still failing and what went through on a later try.',
      function () { showPage('checks'); }],
    ['An approval group nobody is in', 'Press "Read governance groups". Finance Approvers is still used in four places, but both of its members have left. Click the group to see what depends on it.',
      function () { state.tn.tab = 'groups'; showPage('tenant'); }],
    ['An event trigger that stopped working', 'Press "Read deliveries". The leaver webhook has failed every time for two days, and ISC told nobody. Click it for the errors.',
      function () { state.tn.tab = 'triggers'; showPage('tenant'); }],
    ['Manual tasks that nobody did', 'Press "Read tasks". One task has been open for 41 days, and one is for an identity who already left.',
      function () { wnState().tab = 'tasks'; showPage('warnings'); }],
    ['Service accounts, found by name', 'Pick a source and press the button. Accounts named like svc or bot are listed with their last sign-in, without the Machine Identity Security licence.',
      function () { showPage('nonhuman'); }],
    ['What is in every access profile', 'Press "Read access profiles", then "In more than one" to see the entitlements that sit in several access profiles.',
      function () { state.au.tab = 'apcontents'; showPage('rmcomp'); }],
    ['50 ready-made reports', 'Search for "nobody holds" or "accounts per source", run one and download it. Every report can also be scheduled and sent by email, Teams or Slack.',
      function () { showPage('reports'); }]
  ];
  var tourAt = -1;
  function tourClose() {
    var c = $('tour-card');
    if (c) c.remove();
    tourAt = -1;
  }
  function tourShow(i) {
    tourClose();
    if (i < 0 || i > TOUR.length) return;
    tourAt = i;
    var last = i === TOUR.length;
    var step = TOUR[i];
    if (!last) step[2]();
    var card = el('aside', { id: 'tour-card', className: 'tour', role: 'dialog', 'aria-label': 'Tour of the demo tenant' },
      el('div', { className: 'bar', style: 'margin-bottom:4px' }, el('span', { className: 'muted small', style: 'flex:1', text: last ? 'End of the tour' : 'Step ' + (i + 1) + ' of ' + TOUR.length }),
        el('button', { className: 'btn icon ghost', title: 'Close the tour', onclick: tourClose }, icon('x'))),
      el('h3', { style: 'margin:0 0 6px', text: last ? 'That was the demo tenant' : step[0] }),
      el('p', { style: 'margin:0 0 12px', text: last ? 'Everything you saw was made up. To see your own tenant, click Disconnect at the top right and connect with a read-only token. IdentityScope only reads from ISC.' : step[1] }),
      el('div', { className: 'bar' },
        i > 0 ? el('button', { className: 'btn sm', onclick: function () { tourShow(i - 1); } }, 'Back') : null,
        el('span', { style: 'flex:1' }),
        last ? el('button', { className: 'btn sm primary', onclick: tourClose }, 'Done') : el('button', { className: 'btn sm primary', onclick: function () { tourShow(i + 1); } }, i === TOUR.length - 1 ? 'Finish' : 'Next')));
    document.body.appendChild(card);
    var b = card.querySelector('.btn.primary');
    if (b) b.focus();
  }
  if ($('btn-tour')) $('btn-tour').addEventListener('click', function () { tourShow(0); });
