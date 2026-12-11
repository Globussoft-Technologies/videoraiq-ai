// Camera links describe what is running; shared configuration documents do not.
export function detectionEnabled(entry, fallback) {
  const enabled = entry && typeof entry === 'object' ? entry.enabled : entry;
  return typeof enabled === 'boolean' ? enabled : fallback;
}

// Background reconciliation must not replace populated settings: zone editors
// watch their identity and would otherwise reset an unsaved configuration.
export function mergeCameraDetectionStatus(current, fresh) {
  if (!current || !fresh || String(current._id) !== String(fresh._id)) return current;
  let changed = false;
  const detections = { ...current.detections };
  for (const [type, link] of Object.entries(fresh.detections || {})) {
    const previous = current.detections?.[type];
    const enabled = detectionEnabled(link);
    if (typeof enabled !== 'boolean') continue;
    const subscriptionPaused = link && typeof link === 'object' ? link.subscriptionPaused : undefined;
    if (detectionEnabled(previous) === enabled && previous?.subscriptionPaused === subscriptionPaused) continue;
    detections[type] = {
      ...(previous && typeof previous === 'object' ? previous : {}),
      enabled,
      subscriptionPaused,
    };
    changed = true;
  }
  if (current.subscriptionPaused !== fresh.subscriptionPaused) changed = true;
  return changed ? { ...current, detections, subscriptionPaused: fresh.subscriptionPaused } : current;
}
