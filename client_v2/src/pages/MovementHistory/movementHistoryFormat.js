import moment from 'moment-timezone';

export function formatDuration(totalSec) {
  if (totalSec < 60) return `${totalSec}s`;
  const minutes = Math.floor(totalSec / 60);
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export const hhmm = iso => moment.parseZone(iso).format('HH:mm');

