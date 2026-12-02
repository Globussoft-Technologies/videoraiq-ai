// Older access records may omit begin_date. An explicit start must be valid
// and already reached before its expiry can be used to grant access.
export function subscriptionHasStarted(record, now = new Date()) {
  if (!record?.begin_date) return true;
  const begin = Date.parse(record.begin_date);
  return !Number.isNaN(begin) && begin <= now.getTime();
}
