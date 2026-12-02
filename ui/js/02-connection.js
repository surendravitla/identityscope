  // ---------- connection ----------
  function showConnect(st) {
    $('connect').classList.remove('hidden');
    $('app').classList.add('hidden');
    $('partner').classList.add('hidden');
    $('btn-partner-nav').classList.add('hidden');
    $('demo-bar').classList.add('hidden');
    ['btn-doctor', 'btn-disconnect', 'nav', 'home', 'build', 'schedules', 'roles', 'checks', 'lookup', 'tenant-page', 'certs', 'monthly', 'warnings', 'nerm', 'logs', 'tenant-chip', 'calls-chip', 'token-chip', 'btn-help'].forEach(function (id) { $(id).classList.add('hidden'); });
    if (st && st.signIn) {
      if (st.signIn.baseUrl && !$('si-base').value) $('si-base').value = st.signIn.baseUrl;
      if (st.signIn.clientId && !$('si-client').value) $('si-client').value = st.signIn.clientId;
      $('redirect-uri').textContent = st.signIn.redirectUri;
    }
    if (st && st.saved && st.saved.hasCredentials) {
      $('saved-box').classList.remove('hidden');
      $('saved-url').textContent = st.saved.baseUrl;
    } else $('saved-box').classList.add('hidden');
  }
  function showApp(tenant, user) {
    // All tenants is one click away from every page, whether or not tenants were added yet.
    $('btn-partner-nav').classList.remove('hidden');
    $('connect').classList.add('hidden');
    ['btn-doctor', 'btn-disconnect', 'nav', 'tenant-chip', 'calls-chip', 'btn-help'].forEach(function (id) { $(id).classList.remove('hidden'); });
    api('/api/state').then(function (st) { state.consoleUrl = st.consoleUrl; state.diagnostics = st.diagnostics; state.demo = !!st.demo; $('demo-bar').classList.toggle('hidden', !st.demo); });
    state.tn.data = {};
    state.ins = null; state.sd = {}; state.ch = {}; state.rc = {}; state.rq = { days: 90 }; state.mn.data = null; state.ev = { days: 365 };
    state.wn = null;
    state.ct.data = null; state.ow.data = null; state.cp.info = null; state.cp.data = null; state.mr.data = null;
    $('tenant').textContent = (tenant || '') + (user ? ' · ' + user : '');
    state.picks = {};
    state.disc = {};
    state.chk.meta = null; state.chk.results = null; state.chk.selected = null;
    state.lk.sources = null; state.lk.person = null; state.lk.source = null; state.lk.matches = null;
    showPage('home');
    loadLibrary();
    state.pt.data = null;
    loadPartner().catch(function () {});
    if (!state.updateNoticed) { state.updateNoticed = true; noticeNewVersion(); }
    noticeTokenExpiry();
  }
  // Warns in the header when the token this connection uses expires within 14 days.
  function noticeTokenExpiry() {
    var chip = $('token-chip');
    chip.classList.add('hidden');
    api('/api/credentials/mine').then(function (m) {
      if (m.kind !== 'token' || m.daysToExpiry === null || m.daysToExpiry > 14) return;
      var long = m.daysToExpiry < 0 ? 'Token expired' : m.daysToExpiry === 0 ? 'Token expires today' : 'Token expires in ' + m.daysToExpiry + ' day' + (m.daysToExpiry === 1 ? '' : 's');
      var short = m.daysToExpiry < 0 ? 'Token expired' : 'Token: ' + m.daysToExpiry + 'd';
      chip.textContent = '';
      chip.appendChild(el('span', { className: 'tk-long', text: long }));
      chip.appendChild(el('span', { className: 'tk-short', text: short }));
      chip.title = 'The personal access token IdentityScope uses (' + m.name + ') expires ' + (m.expires || '').slice(0, 10) + '. Create a new one in ISC and sign in again with it; scheduled reports stop working when it expires.';
      chip.onclick = function () { state.tn.tab = 'credentials'; showPage('tenant'); };
      chip.classList.remove('hidden');
    }).catch(function () {});
  }
  function showPage(name) {
    state.page = name;
    $('partner').classList.add('hidden');
    $('nav-reports').classList.toggle('active', name === 'reports');
    $('nav-schedules').classList.toggle('active', name === 'schedules');
    $('nav-roles').classList.toggle('active', name === 'roles');
    $('nav-checks').classList.toggle('active', name === 'checks');
    $('nav-lookup').classList.toggle('active', name === 'lookup');
    $('nav-tenant').classList.toggle('active', name === 'tenant');
    $('nav-build').classList.toggle('active', name === 'build');
    $('nav-certs').classList.toggle('active', name === 'certs');
    $('nav-monthly').classList.toggle('active', name === 'monthly');
    $('nav-warnings').classList.toggle('active', name === 'warnings');
    $('nav-nerm').classList.toggle('active', name === 'nerm');
    $('nav-logs').classList.toggle('active', name === 'logs');
    $('app').classList.toggle('hidden', name !== 'reports');
    ['home', 'schedules', 'roles', 'checks', 'lookup', 'certs', 'monthly', 'warnings', 'nerm', 'logs', 'build'].forEach(function (p) { $(p).classList.toggle('hidden', name !== p); });
    if (name === 'home') renderHomePage();
    if (name === 'certs') renderAudit();
    if (name === 'monthly') { state.mr.data = null; renderInsights(); }
    if (name === 'warnings') renderWarnings();
    if (name === 'nerm') renderNerm();
    if (name === 'logs') renderLogs();
    $('tenant-page').classList.toggle('hidden', name !== 'tenant');
    if (name === 'tenant') renderTenant();
    if (name === 'build') renderBuild();
    if (name === 'schedules') loadSchedules();
    if (name === 'roles') renderRoles();
    if (name === 'checks') renderChecks();
    if (name === 'lookup') renderLookup();
  }
  $('nav-checks').addEventListener('click', function () { showPage('checks'); });
  $('nav-lookup').addEventListener('click', function () { showPage('lookup'); });
  $('nav-tenant').addEventListener('click', function () { showPage('tenant'); });
  $('nav-build').addEventListener('click', function () { showPage('build'); });
  $('nav-certs').addEventListener('click', function () { showPage('certs'); });
  $('nav-monthly').addEventListener('click', function () { showPage('monthly'); });
  $('nav-warnings').addEventListener('click', function () { showPage('warnings'); });
  $('nav-nerm').addEventListener('click', function () { showPage('nerm'); });
  $('nav-logs').addEventListener('click', function () { showPage('logs'); });
  $('nav-roles').addEventListener('click', function () { showPage('roles'); });
  $('nav-reports').addEventListener('click', function () { showPage('reports'); });
  // The name at the top left is the way back to Home, once a tenant is connected.
  var goHomePage = function () { if (!$('nav').classList.contains('hidden')) showPage('home'); };
  $('brand').addEventListener('click', goHomePage);
  $('brand').addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goHomePage(); } });
  $('nav-schedules').addEventListener('click', function () { state.editing = null; showPage('schedules'); });
  function doConnect(body, button) {
    var err = $('connect-error');
    err.classList.add('hidden');
    button.disabled = true;
    var label = button.textContent;
    button.textContent = 'Connecting...';
    api('/api/connect', 'POST', body).then(function (r) {
      $('in-secret').value = '';
      state.signedIn = false;
      showApp(r.tenant);
    }).catch(function (e) {
      err.textContent = errorText(e);
      err.classList.remove('hidden');
    }).then(function () { button.disabled = false; button.textContent = label; });
  }
  $('btn-connect').addEventListener('click', function () {
    doConnect({ baseUrl: $('in-base').value, clientId: $('in-id').value, clientSecret: $('in-secret').value }, $('btn-connect'));
  });
  $('in-secret').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('btn-connect').click(); });
  $('btn-signin').addEventListener('click', function () {
    var err = $('signin-error');
    err.classList.add('hidden');
    var win = window.open('about:blank', '_blank');
    api('/api/login/start', 'POST', { baseUrl: $('si-base').value, clientId: $('si-client').value, clientSecret: $('si-secret').value }).then(function (r) {
      $('si-secret').value = '';
      if (win) win.location.href = r.authorizeUrl;
      $('signin-link').href = r.authorizeUrl;
      $('signin-wait').classList.remove('hidden');
      var waitUntil = Date.now() + 10 * 60 * 1000;
      (function check() {
        api('/api/state').then(function (st) {
          if (st.connected) { $('signin-wait').classList.add('hidden'); state.signedIn = true; showApp(st.tenant, st.signedInAs); }
          else if (Date.now() < waitUntil) setTimeout(check, 1500);
          else { $('signin-wait').classList.add('hidden'); err.textContent = 'Sign-in timed out. Try again.'; err.classList.remove('hidden'); }
        });
      })();
    }).catch(function (e) {
      if (win) win.close();
      err.textContent = errorText(e);
      err.classList.remove('hidden');
    });
  });
  $('btn-use-saved').addEventListener('click', function () { doConnect({ useSaved: true }, $('btn-use-saved')); });
  $('btn-demo').addEventListener('click', function () {
    var b = $('btn-demo'), err = $('connect-error');
    err.classList.add('hidden');
    b.disabled = true; b.textContent = 'Starting the demo...';
    api('/api/demo/start', 'POST', {}).then(function (r) { state.signedIn = false; showApp(r.tenant); }, function (e) { err.textContent = errorText(e); err.classList.remove('hidden'); })
      .then(function () { b.disabled = false; b.textContent = 'Try the demo tenant'; });
  });
  $('btn-disconnect').addEventListener('click', function () {
    api('/api/disconnect', 'POST', {}).then(function () { return api('/api/state'); }).then(showConnect);
  });

