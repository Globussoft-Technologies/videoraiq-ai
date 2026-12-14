export function classifyHealthResponse(status, body) {
  const code = body?.code || body?.body?.code;
  if (status === 503 && ['MAINTENANCE', 'MAINTENANCE_MODE'].includes(code)) return 'maintenance';
  if (status >= 500) return 'unavailable';
  if (status === 200 && body?.status === 'ok') return 'healthy';
  // Older servers, auth proxies and HTML rewrites must not block the app.
  return 'unsupported';
}

export async function probeServiceHealth(url, signal, fetcher = fetch) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  const timeout = setTimeout(abort, 5000);
  try {
    const response = await fetcher(url, { signal: controller.signal, cache: 'no-store', credentials: 'omit' });
    const body = await response.json().catch(() => null);
    return classifyHealthResponse(response.status, body);
  } catch {
    return 'unavailable';
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
  }
}

export function createServiceHealthMonitor({ probe, onChange, threshold = 3 }) {
  let failures = 0;
  let stopped = false;
  let pending;
  const controller = new AbortController();
  return {
    check() {
      if (stopped) return Promise.resolve();
      if (pending) return pending;
      pending = (async () => {
        let result;
        try { result = await probe(controller.signal); }
        catch { result = 'unavailable'; }
        if (stopped) return;
        if (result === 'unavailable') {
          failures += 1;
          if (failures >= threshold) onChange('unavailable');
        } else {
          failures = 0;
          onChange(result === 'maintenance' ? 'maintenance' : null);
        }
      })().finally(() => { pending = null; });
      return pending;
    },
    stop() { stopped = true; controller.abort(); },
  };
}
