import { describe, it, expect } from 'vitest';
import { snapshotIsStale, snapshotRetryDelay, SNAPSHOT_INTERVAL_MS } from '../../../utils/cameraSnapshotState.js';
import { isChannelConfigurationPath } from '../../../utils/channelVersion.js';

describe('snapshot recovery policy', () => {
  it('backs off failures and caps the delay at the normal refresh interval', () => {
    expect([1, 2, 3, 4, 5, 6, 20].map(snapshotRetryDelay))
      .toEqual([1, 2, 4, 8, 16, 30, 30].map(minutes => minutes * 60000));
  });
  it('detects absent, undated, and old frames while accepting a recent live frame', () => {
    const now = Date.now();
    expect(snapshotIsStale(null, now)).toBe(true);
    expect(snapshotIsStale({ path: '/image.jpg' }, now)).toBe(true);
    expect(snapshotIsStale({ path: '/image.jpg', capturedAt: new Date(now - SNAPSHOT_INTERVAL_MS) }, now)).toBe(true);
    expect(snapshotIsStale({ path: '/image.jpg', capturedAt: new Date(now - 1000) }, now)).toBe(false);
  });
  it('does not call old playback footage fresh just because it was extracted recently', () => {
    const now = Date.now();
    expect(snapshotIsStale({ path: '/image.jpg', source: 'playback', capturedAt: new Date(now), recordedAt: new Date(now - 7 * 86400000) }, now)).toBe(true);
  });
  it('does not invalidate detector configuration when retry diagnostics change', () => {
    for (const path of ['snapshotLastAttemptAt', 'snapshotLastSuccessAt', 'snapshotConsecutiveFailures', 'snapshotLastError.stage']) {
      expect(isChannelConfigurationPath(path)).toBe(false);
    }
    expect(isChannelConfigurationPath('control')).toBe(true);
  });
});
