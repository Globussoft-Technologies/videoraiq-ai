// Blocking first-party script: remove handoff data before fonts/app/providers load.
if (location.pathname === '/sso/return' || location.pathname === '/sso/start') {
  const values = new URLSearchParams(location.hash.slice(1));
  window.__vqDemoHandoff = { code: values.get('code'), transaction: values.get('transaction') };
  history.replaceState(null, '', location.pathname);
}
