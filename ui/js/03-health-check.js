  // ---------- health check ----------
  function modal(title, text) {
    $('modal-title').textContent = title;
    $('modal-text').textContent = text;
    $('modal').classList.remove('hidden');
  }
  $('modal-close').addEventListener('click', function () { $('modal').classList.add('hidden'); });
  $('modal').addEventListener('click', function (e) { if (e.target === $('modal')) $('modal').classList.add('hidden'); });
  $('modal-copy').addEventListener('click', function () {
    navigator.clipboard.writeText($('modal-text').textContent).then(function () { toast('Copied'); });
  });
  $('btn-doctor').addEventListener('click', function () {
    modal('Health check', 'Checking sign-in, permissions and data... (about 30 seconds)');
    api('/api/doctor', 'POST', {}).then(function (r) { modal('Health check: safe to share, no names or IDs', r.text); })
      .catch(function (e) { modal('Health check failed', errorText(e)); });
  });

