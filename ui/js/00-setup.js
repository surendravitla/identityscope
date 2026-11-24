  var hash = new URLSearchParams(location.hash.slice(1));
  var KEY = hash.get('k') || sessionStorage.getItem('isc-reports-key') || '';
  if (hash.get('k')) { sessionStorage.setItem('isc-reports-key', KEY); history.replaceState(null, '', location.pathname); }

  var state = { reports: [], catalog: null, current: null, tab: 'run', job: null, result: null, dirty: false, picks: {}, disc: {}, homeCat: '' };

