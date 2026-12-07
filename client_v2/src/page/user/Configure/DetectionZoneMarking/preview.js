// Keep this export for cached detection pages from the previous deployment.
export function cameraForDetectionPreview(camera) {
  const nvrId = camera.nvrId?._id || camera.nvrId || camera.NVRId || camera.nvr?._id || camera.nvr;
  const cameraId = camera._id || camera.id || camera.channelId;
  const streamingUrl = camera.streamingUrl || camera.StreamingUrl || camera.config?.StreamingUrl ||
    (camera.localChannelId ? `stream/${camera.localChannelId}/playlist.m3u8` : '') ||
    (nvrId && cameraId ? `stream/${nvrId}-${cameraId}/playlist.m3u8` : '');
  return { ...camera, streamingUrl };
}

export function shouldShowSnapshot({ snapshotUrl, snapshotFailed, url, videoState, streamTimedOut }) {
  return !!snapshotUrl && !snapshotFailed && (!url || videoState === 'error' || streamTimedOut);
}

export function canResumeLivePreview(showSnapshot, size, video) {
  return !showSnapshot || !size.w || !video?.videoWidth ||
    (video.videoWidth === size.w && video.videoHeight === size.h);
}

export function snapshotForPreview(nextCamera, previousCamera) {
  if (nextCamera?.latestSnapshot?.path) return nextCamera.latestSnapshot;
  // Detection-setting responses may contain only a partial linked camera.
  if (String(nextCamera?._id) === String(previousCamera?._id)) return previousCamera?.latestSnapshot;
  return undefined;
}
