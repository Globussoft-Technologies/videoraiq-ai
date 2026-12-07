import { useEffect, useRef, useState } from 'react';
import { saveAccessToken } from '@/utils/refreshAuth';
import { sessionHeaders } from '@/utils/sessionIdentity';
import { clearMobileEmbed } from '@/utils/mobileEmbed';

const handoff = window.__vqDemoHandoff || {};
delete window.__vqDemoHandoff;

export default function DemoSso() {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const start = useRef(null);
  const action = useRef(false);
  const starting = location.pathname === '/sso/start';

  async function post(path, body = {}) {
    const base = new URL(import.meta.env.VITE_BACKEND, location.origin);
    // VITE_BACKEND is already the deployment-controlled API used by normal login.
    // Do not accept an API override from Suite, URL parameters or browser storage.
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) {
      throw new Error('Demo sign-in is not configured for this host.');
    }
    const response = await fetch(`${base.href.replace(/\/$/, '')}/auth/demo-sso/${path}`, {
      method: 'POST', credentials: 'include', redirect: 'error',
      headers: { 'Content-Type': 'application/json', ...(await sessionHeaders()) },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok) {
      const code = result.body?.errorCode || result.errorCode || result.code;
      const messages = {
        DEMO_SSO_DISABLED: 'Demo sign-in is disabled on the API. Enable it in the backend configuration.',
        DEMO_SSO_NOT_CONFIGURED: 'Demo sign-in backend configuration is incomplete.',
        DEMO_SSO_HTTPS_REQUIRED: 'The API is not detecting HTTPS. Its trusted proxy/HTTPS forwarding must be fixed.',
        DEMO_SSO_ORIGIN_DENIED: 'This frontend origin does not match the backend demo sign-in configuration.',
      };
      throw new Error(messages[code] || 'Demo sign-in failed or expired. Start again from AI Suite, or use normal login.');
    }
    return result;
  }

  useEffect(() => {
    if (!starting) return;
    // Share one start request across React StrictMode's effect replay.
    let cancelled = false;
    start.current ||= post('start');
    start.current.then(result => {
      if (cancelled) return;
      const target = new URL(result.launch_url);
      if (target.protocol !== 'https:') throw new Error('Invalid Suite destination.');
      location.replace(target.href);
    }).catch(reason => { if (!cancelled) setError(reason.message); });
    return () => { cancelled = true; };
  }, []);

  async function complete(cancel) {
    if (action.current) return;
    action.current = true;
    setBusy(true);
    setError('');
    try {
      if (cancel) {
        await post('cancel');
        location.replace('/');
        return;
      }
      const result = await post('redeem', { ...handoff, confirm: true });
      if (!result.ok || !result.token || !result.sessionId) throw new Error('Unable to create a demo session.');
      clearMobileEmbed();
      saveAccessToken(result.token, result.sessionId);
      // Fixed internal destination; no caller-controlled next URL.
      location.replace('/');
    } catch (reason) { setError(reason.message); setBusy(false); action.current = false; }
  }

  const missing = !starting && (!handoff.code || !handoff.transaction);
  return <main style={{ maxWidth: 480, margin: '12vh auto', padding: 24 }}>
    <h1>VideoraIQ demo</h1>
    {error || missing ? <>
      <p role="alert">{error || 'This demo link is missing or has already been used. Start again from AI Suite.'}</p>
      <a href="/admin-login">Use normal login</a>
    </> : starting ? <p role="status">Connecting to AI Suite…</p> : <>
      <p>Continue into the shared demo account? This will replace the signed-in account in this browser. Use demo data only.</p>
      <button disabled={busy} onClick={() => complete(false)}>{busy ? 'Please wait…' : 'Continue to demo'}</button>{' '}
      <button disabled={busy} onClick={() => complete(true)}>Cancel</button>
    </>}
  </main>;
}
