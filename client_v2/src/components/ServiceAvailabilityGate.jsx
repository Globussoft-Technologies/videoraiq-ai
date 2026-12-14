import { useEffect, useState } from 'react';
import { useLocation, useMatches } from 'react-router-dom';
import { createServiceHealthMonitor, probeServiceHealth } from '../helpers/serviceHealth';
import FallbackScreen from './FallbackScreen';

export default function ServiceAvailabilityGate({ children }) {
  const { pathname } = useLocation();
  const matches = useMatches();
  const enabled = !matches.some(match => match.handle?.skipServiceHealth);
  const [failure, setFailure] = useState(null);
  const backend = import.meta.env.VITE_BACKEND?.replace(/\/+$/, '');
  const maintenance = import.meta.env.VITE_MAINTENANCE_MODE === 'true';
  useEffect(() => {
    setFailure(null);
    if (!enabled || !backend || maintenance) return undefined;
    const monitor = createServiceHealthMonitor({
      probe: signal => probeServiceHealth(`${backend}/health`, signal),
      onChange: setFailure,
    });
    const check = () => { if (!document.hidden) void monitor.check(); };
    check();
    const timer = setInterval(check, 10000);
    window.addEventListener('online', check);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      monitor.stop();
      clearInterval(timer);
      window.removeEventListener('online', check);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [enabled, backend, maintenance]);

  // Keep the underlying route mounted so recovery preserves filters and drafts.
  // Avoid redirecting: the original URL remains the target of Retry/Reload.
  const variant = enabled ? (maintenance ? 'maintenance' : failure) : null;
  return <>
    <div hidden={Boolean(variant)} style={variant ? undefined : { display: 'contents' }}>{children}</div>
    {variant && <FallbackScreen key={`${pathname}:${variant}`} variant={variant} />}
  </>;
}
