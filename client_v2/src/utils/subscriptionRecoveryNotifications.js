export const RECOVERY_TOAST_DURATION_MS = 30000;
const POLL_INTERVAL_MS = 5000;

// Read immediately after login, then only while recovery remains pending.
// Seen IDs prevent a retry's unchanged error from restarting the toast timer.
export function watchSubscriptionRecovery({ fetchStatus, showError, seen = new Set() }) {
  let stopped = false;
  let timer;
  const controller = new AbortController();
  const check = async () => {
    let pollAgain = true;
    try {
      const status = await fetchStatus(controller.signal);
      if (stopped) return;
      for (const error of status.errors || []) {
        if (!error.id || !error.message || seen.has(error.id)) continue;
        seen.add(error.id);
        showError(error.cameraName ? `Could not resume detection on ${error.cameraName}` : 'Could not resume detection', {
          id: `subscription-recovery:${error.id}`, description: error.message,
          duration: RECOVERY_TOAST_DURATION_MS,
        });
      }
      pollAgain = status.pending === true;
    } catch { /* Retry a failed status read without replacing the DS error. */ }
    if (!stopped && pollAgain) timer = setTimeout(check, POLL_INTERVAL_MS);
  };
  void check();
  return () => { stopped = true; clearTimeout(timer); controller.abort(); };
}
