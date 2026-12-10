function aborted() {
  return new DOMException('Preview request cancelled', 'AbortError');
}

export function waitForPreviewRetry(milliseconds, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(aborted()); return; }
    const cancel = () => { clearTimeout(timer); reject(aborted()); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', cancel); resolve(); }, milliseconds);
    signal?.addEventListener('abort', cancel, { once: true });
  });
}

export async function requestPlaybackPreviewWithRetry(request, { signal, wait = waitForPreviewRetry } = {}) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (signal?.aborted) throw aborted();
    try {
      const result = await request();
      if (signal?.aborted) throw aborted();
      if (!result || result.size === 0) throw new Error('Empty playback preview');
      return result;
    } catch (error) {
      const status = error?.response?.status;
      const cancelled = signal?.aborted || error?.name === 'AbortError'
        || error?.name === 'CanceledError' || error?.code === 'ERR_CANCELED';
      const retryable = !status || [408, 409, 425, 429].includes(status) || status >= 500;
      if (cancelled || !retryable || attempt === 2) throw error;
      await wait(500 * 2 ** attempt, signal);
    }
  }
}

export function nearbyPlaybackPreview(cache, targetMs) {
  let closest = null;
  let distance = Infinity;
  for (const [timeMs, url] of cache || []) {
    const delta = Math.abs(timeMs - targetMs);
    if (url && delta <= 5000 && delta < distance) {
      closest = { url, timeMs, still: true };
      distance = delta;
    }
  }
  return closest;
}
