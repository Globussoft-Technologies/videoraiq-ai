// All subscription writers use the same persisted fields. Missing metadata is
// explicit null; a cached title is reusable only while the product is unchanged.
export function subscriptionSnapshotUpdate(subscriptions, { previous = {}, currentPlan, source, now = new Date() } = {}) {
  previous ??= {};
  const normalized = {};
  let planId = null;
  let expiresAt = null;
  for (const [id, value] of Object.entries(subscriptions || {})) {
    if (value == null) continue;
    normalized[String(id)] = String(value);
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) continue;
    date.setUTCHours(23, 59, 59, 999);
    if (!expiresAt || date > expiresAt) {
      planId = String(id);
      expiresAt = date;
    }
  }
  const snapshot = {
    subscriptions: normalized,
    planId,
    planName: currentPlan && String(currentPlan.id) === planId
      ? currentPlan.name || null
      : previous.planId != null && String(previous.planId) === planId ? previous.planName || null : null,
    expiresAt,
    syncedAt: now,
    source: source ?? previous.source ?? null,
  };
  return Object.fromEntries(Object.entries(snapshot).map(([key, value]) => [`subscriptionSnapshot.${key}`, value]));
}
