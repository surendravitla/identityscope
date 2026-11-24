  // ---------- start ----------
  api('/api/state').then(function (st) {
    if (st.connected) { state.signedIn = st.signedInAs !== undefined && st.signedInAs !== null; showApp(st.tenant, st.signedInAs); } else showConnect(st);
  }).catch(function (e) {
    document.body.textContent = '';
    document.body.appendChild(el('div', { className: 'error', style: 'margin:40px', text: errorText(e) }));
  });
