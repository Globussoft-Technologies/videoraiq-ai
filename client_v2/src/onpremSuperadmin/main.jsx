import { backendApiRoot } from './utils/apiRoot.js';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { Toaster } from 'sonner';
import App from './App';
import { ThemeProvider } from './context/ThemeContext';
import http from './utils/http';
import './index.css';

function Console() {
  const [state, setState] = useState('loading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setState('loading');
    http.get(`${backendApiRoot}/onprem-superadmin/status`)
      .then(() => setState('ready')).catch(error => setState(error.response?.status === 404 ? 'disabled' : 'error'));
  }, [attempt]);
  if (state !== 'ready') return <main className="flex min-h-screen items-center justify-center bg-slate-950 p-8 text-white">
    {state === 'loading' ? 'Loading…' : <div className="max-w-lg space-y-4 text-center">
      <h1 className="text-xl font-semibold">{state === 'disabled' ? 'Super admin unavailable' : 'Unable to connect to the server'}</h1>
      <p className="text-sm leading-6 text-slate-300">{state === 'disabled'
        ? 'The selected backend has not enabled on-prem super admin. Run the core backend with NODE_ENV=onprem and configure a six-digit ONPREM_SUPERADMIN_PIN in its environment or on-prem backend configuration, then restart it. Also check that this backend includes the embedded super admin routes.'
        : 'Check that the core backend is running and that the frontend backend URL points to it.'}</p>
      <p className="break-all text-xs text-slate-400">Backend: {backendApiRoot}</p>
      <button onClick={() => setAttempt(value => value + 1)} className="rounded-lg bg-purple-600 px-5 py-2 font-semibold hover:bg-purple-500">Try again</button>
    </div>}
  </main>;
  return <ThemeProvider><HashRouter><App /><Toaster position="top-right" richColors closeButton /></HashRouter></ThemeProvider>;
}
createRoot(document.getElementById('root')).render(<StrictMode><Console /></StrictMode>);
