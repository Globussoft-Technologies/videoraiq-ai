const RETRY_PARAM = '__vq_asset_retry';
const RETRY_WINDOW_MS = 60_000;
const RETRY_STORAGE_KEY = 'vq.asset-retry';
const ASSET_LOAD_ERROR = /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed|unable to preload css|loading chunk \S+ failed/i;

export function installPageAssetRecovery() {
  const currentUrl = new URL(window.location.href);
  let retrying = false;

  if (currentUrl.searchParams.has(RETRY_PARAM)) {
    try {
      // Keep the retry guard after restoring the original address.
      window.sessionStorage.setItem(RETRY_STORAGE_KEY, String(Date.now()));
      currentUrl.searchParams.delete(RETRY_PARAM);
      window.history.replaceState(window.history.state, '', currentUrl);
    } catch {
      // If storage is unavailable, the URL parameter remains the retry guard.
    }
  }

  window.addEventListener('vite:preloadError', ({ payload }) => {
    if (retrying || !ASSET_LOAD_ERROR.test(payload?.message ?? '') || window.navigator.onLine === false) return;

    const retryUrl = new URL(window.location.href);
    if (retryUrl.searchParams.has(RETRY_PARAM)) return;

    try {
      const lastRetry = Number(window.sessionStorage.getItem(RETRY_STORAGE_KEY));
      if (lastRetry && Date.now() - lastRetry < RETRY_WINDOW_MS) return;
      window.sessionStorage.setItem(RETRY_STORAGE_KEY, String(Date.now()));
    } catch {
      // The retry URL also protects against a loop in browsers that block storage.
    }

    retryUrl.searchParams.set(RETRY_PARAM, String(Date.now()));
    retrying = true;
    window.location.replace(retryUrl.href);
  });
}
