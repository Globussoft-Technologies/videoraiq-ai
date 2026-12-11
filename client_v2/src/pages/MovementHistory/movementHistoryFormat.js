import moment from 'moment-timezone';

export function formatDuration(totalSec, { showSeconds = false } = {}) {
  if (totalSec < 60) return `${totalSec}s`;
  const minutes = Math.floor(totalSec / 60);
  const duration = minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return showSeconds ? `${duration} ${totalSec % 60}s` : duration;
}

export const hhmm = iso => moment.parseZone(iso).format('HH:mm');

