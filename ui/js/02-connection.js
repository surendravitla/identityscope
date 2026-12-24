  // ---------- connection ----------
  function showConnect(st) {
    $('connect').classList.remove('hidden');
    $('app').classList.add('hidden');
    $('partner').classList.add('hidden');
    $('btn-partner-nav').classList.add('hidden');
    $('demo-bar').classList.add('hidden');
    if ($('tour-card')) $('tour-card').remove();
    ['btn-doctor', 'btn-disconnect', 'nav', 'secbar', 'xpage', 'btn-find', 'home', 'build', 'schedules', 'roles', 'checks', 'lookup', 'tenant-page', 'certs', 'monthly', 'warnings', 'nerm', 'logs', 'tenant-chip', 'calls-chip', 'token-chip', 'btn-help'].forEach(function (id) { $(id).classList.add('hidden'); });
    if (st && st.signIn) {
      if (st.signIn.baseUrl && !$('si-base').value) $('si-base').value = st.signIn.baseUrl;
      if (st.signIn.clientId && !$('si-client').value) $('si-client').value = st.signIn.clientId;
      if (st.signIn.baseUrl || st.signIn.clientId) { $('si-remember').checked = true; $('si-remembered').style.display = ''; }
      $('redirect-uri').textContent = st.signIn.redirectUri;
    }
    if (st && st.saved && st.saved.hasCredentials) {
      $('saved-box').classList.remove('hidden');
      $('saved-url').textContent = st.saved.baseUrl;
    } else $('saved-box').classList.add('hidden');
  }
  // Pages keep what they last read and chose. On another tenant that is the wrong tenant's data
  // (and the wrong tenant's source ids), so every page goes back to how it was when the screen opened.
  var NOT_PAGE_DATA = { pt: 1, ptRun: 1, chk: 1, reports: 1, catalog: 1, fresh: 1 };
  function plainObject(v) { return v !== null && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype; }
  function copyOf(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
  // In place, because pages hold on to these objects.
  function putBack(target, fresh) {
    Object.keys(target).forEach(function (k) { if (!(k in fresh)) delete target[k]; });
    Object.keys(fresh).forEach(function (k) {
      if (plainObject(target[k]) && plainObject(fresh[k])) putBack(target[k], fresh[k]);
      else target[k] = copyOf(fresh[k]);
    });
  }
  // Pages that make their data the first time they are opened. Emptied, they make it again.
  var MADE_ON_FIRST_USE = ['md', 'aptk', 'ar', 'lc', 'lab', 'gv', 'tl', 'wt', 'nm', 'tw', 'trend', 'tu', 'wn', 'lg'];
  function startClean() {
    // A read still running for the last tenant must not land on this one.
    state.tenantNo = (state.tenantNo || 0) + 1;
    if (!state.fresh) {
      state.fresh = {};
      Object.keys(state).forEach(function (k) { if (!NOT_PAGE_DATA[k] && plainObject(state[k])) state.fresh[k] = copyOf(state[k]); });
      return;
    }
    Object.keys(state.fresh).forEach(function (k) {
      if (plainObject(state[k])) putBack(state[k], state.fresh[k]);
      else state[k] = copyOf(state.fresh[k]);
    });    MADE_ON_FIRST_USE.forEach(function (k) { state[k] = null; });
    // The report that was open, its result and the way back belong to the tenant before as well.
    state.current = null; state.result = null; state.job = null; state.activeJob = null; state.running = false; state.runError = null;
    state.progress = ''; state.quick = ''; state.dirty = false; state.paramValues = {}; state.editing = null;
    state.back = null; state.keepBack = null; state.pendingBack = null;
  }
  function showApp(tenant, user) {
    startClean();
    // All tenants is one click away from every page, whether or not tenants were added yet.
    $('btn-partner-nav').classList.remove('hidden');
    $('connect').classList.add('hidden');
    ['btn-doctor', 'btn-disconnect', 'nav', 'btn-find', 'tenant-chip', 'calls-chip', 'btn-help'].forEach(function (id) { $(id).classList.remove('hidden'); });
    api('/api/state').then(function (st) { state.consoleUrl = st.consoleUrl; state.diagnostics = st.diagnostics; state.demo = !!st.demo; $('demo-bar').classList.toggle('hidden', !st.demo); fitSectionBar(); });
    state.tn.data = {};
    state.ins = null; state.sd = {}; state.ch = {}; state.rc = {}; state.rq = { days: 90 }; state.mn.data = null; state.ev = { days: 365 };
    state.ct.data = null; state.ow.data = null; state.cp.info = null; state.cp.data = null; state.mr.data = null;
    // The chip shows the short tenant name; the full address is in its tooltip.
    var shortName = String(tenant || '').replace(/^https?:\/\//, '').replace(/\.api\.[a-z0-9.-]+$/i, '');
    $('tenant').textContent = shortName + (user ? ' · ' + user : '');
    $('tenant-chip').title = (tenant || '') + (user ? ' · ' + user : '');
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
      chip.onclick = function () { state.x.tabs.nonhuman = 'credentials'; showPage('nonhuman'); };
      chip.classList.remove('hidden');
    }).catch(function () {});
  }
  var OLD_PAGES = ['home', 'schedules', 'roles', 'checks', 'lookup', 'certs', 'monthly', 'warnings', 'nerm', 'logs', 'build'];
  function hideAllPages() {
    $('app').classList.add('hidden');
    OLD_PAGES.concat(['tenant-page', 'xpage', 'secbar', 'backbar']).forEach(function (p) { $(p).classList.add('hidden'); });
    document.body.style.setProperty('--sec', '0px');
    document.body.classList.remove('withside');
  }
  function showPage(name, exact) {
    // exact: the person chose this very page. Otherwise a link that set a tab lands on the page holding it.
    if (!exact) name = pageForTab(name);
    if (ROLE_PAGE[name]) state.roleTab = ROLE_PAGE[name][0];
    state.page = name;
    var page = name;
    name = areaOf(page);
    $('partner').classList.add('hidden');
    hideAllPages();
    rememberSectionPage(page);
    takeBack(page);
    drawSectionBar(page);
    if (XPAGES[page]) { $('xpage').classList.remove('hidden'); renderXPage(); return; }
    $('app').classList.toggle('hidden', name !== 'reports');
    OLD_PAGES.forEach(function (p) { $(p).classList.toggle('hidden', name !== p); });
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
  // The name at the top left is the way back to Home, once a tenant is connected.
  var goHomePage = function () { if (!$('nav').classList.contains('hidden')) showPage('home'); };
  $('brand').addEventListener('click', goHomePage);
  $('brand').addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goHomePage(); } });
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
    api('/api/login/start', 'POST', { baseUrl: $('si-base').value, clientId: $('si-client').value, clientSecret: $('si-secret').value, remember: $('si-remember').checked }).then(function (r) {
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
  $('si-forget').addEventListener('click', function () {
    api('/api/login/forget', 'POST', {}).then(function () { $('si-base').value = ''; $('si-client').value = ''; $('si-remember').checked = false; $('si-remembered').style.display = 'none'; toast('Forgotten'); }).catch(function (e) { toast(errorText(e)); });
  });
