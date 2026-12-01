import { backendApiRoot } from '../utils/apiRoot.js';
import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import BrandPanel from './LoginPage/components/BrandPanel';
import NetworkCanvas from './LoginPage/components/NetworkCanvas';
import http from '../utils/http';
import session from '../utils/sessionStorage';
import { setAuthUser } from '../utils/authUser';

export default function PinLogin() {
  const navigate = useNavigate();
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      const { data } = await http.post(`${backendApiRoot}/onprem-superadmin/login`, { pin });
      session.set('access-token', data.token);
      setAuthUser(data.user);
      setPin('');
      navigate('/clients', { replace: true });
    } catch (error) { setError(error.response?.data?.body?.message || error.response?.data?.message || 'Unable to sign in. Try again.'); }
    finally { setBusy(false); }
  }
  return <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#05060a] px-6 py-12 text-white">
    <NetworkCanvas className="pointer-events-none absolute inset-0 h-full w-full opacity-40" />
    <div className="relative z-10 flex w-full max-w-6xl flex-col items-center gap-16 lg:flex-row lg:justify-between">
      <BrandPanel />
      <form onSubmit={submit} className="w-full max-w-md rounded-2xl border border-white/10 bg-slate-900/90 p-8 shadow-2xl">
        <p className="mb-3 text-xs font-semibold uppercase tracking-widest text-purple-400">On-prem administration</p>
        <h1 className="mb-2 text-2xl font-bold">Super admin access</h1>
        <p className="mb-8 text-sm text-slate-400">Enter your installation’s six-digit PIN.</p>
        <label htmlFor="superadmin-pin" className="mb-2 block text-sm text-slate-300">PIN</label>
        <div className="relative">
        <input id="superadmin-pin" type={showPin ? 'text' : 'password'} inputMode="numeric" autoComplete="off" pattern="[0-9]{6}" minLength={6} maxLength={6} required autoFocus
          value={pin} onChange={event => setPin(event.target.value.replace(/\D/g, ''))} disabled={busy}
          className="w-full rounded-lg border border-white/15 bg-black/30 p-3 pr-12 text-center text-2xl tracking-[0.5em] outline-none focus:border-purple-400" />
        <button type="button" onClick={() => setShowPin(value => !value)} disabled={busy}
          aria-label={showPin ? 'Hide PIN' : 'Show PIN'} aria-pressed={showPin} aria-controls="superadmin-pin"
          className="absolute right-3 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-purple-400 disabled:opacity-50">
          {showPin ? <EyeOff size={20} aria-hidden="true" /> : <Eye size={20} aria-hidden="true" />}
        </button>
        </div>
        {error && <p role="alert" className="mt-4 text-sm text-red-400">{error}</p>}
        <button type="submit" disabled={busy || pin.length !== 6} className="mt-6 w-full rounded-lg bg-purple-600 px-4 py-3 font-semibold hover:bg-purple-500 disabled:opacity-50">
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  </main>;
}
