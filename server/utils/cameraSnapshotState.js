export const SNAPSHOT_INTERVAL_MS = 30 * 60 * 1000;

export function snapshotIsStale(snapshot, now = Date.now()) {
  const captured = snapshot?.capturedAt ? new Date(snapshot.capturedAt).getTime() : NaN;
  const recorded = snapshot?.recordedAt ? new Date(snapshot.recordedAt).getTime() : captured;
  return !snapshot?.path || !Number.isFinite(captured) || now - captured >= SNAPSHOT_INTERVAL_MS
    || (snapshot.source === 'playback' && (!Number.isFinite(recorded) || now - recorded >= SNAPSHOT_INTERVAL_MS));
}

export function snapshotRetryDelay(failures) {
  return Math.min(SNAPSHOT_INTERVAL_MS, 60000 * 2 ** Math.min(5, Math.max(0, failures - 1)));
}
