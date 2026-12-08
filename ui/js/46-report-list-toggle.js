  // ---------- Reports: hide or show the list of reports ----------
  // Hidden, the open report gets the width of the list. The choice is kept in this browser.
  function setReportList(shown) {
    $('app').classList.toggle('nolist', !shown);
    try { localStorage.setItem('identityscope.reportlist', shown ? 'shown' : 'hidden'); } catch (e) { /* not kept */ }
  }
  if ($('btn-hide-list')) {
    $('btn-hide-list').addEventListener('click', function () { setReportList(false); $('btn-show-list').focus(); });
    $('btn-show-list').addEventListener('click', function () { setReportList(true); $('search').focus(); });
    try { if (localStorage.getItem('identityscope.reportlist') === 'hidden') $('app').classList.add('nolist'); } catch (e) { /* shown */ }
  }
