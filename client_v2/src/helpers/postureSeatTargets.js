// Objects a person can be sitting on for Person Posture Detection.
// Keep in sync with POSTURE_SEAT_TARGETS in server/constants/detectionTypes.js.
export const POSTURE_SEAT_TARGETS = [
  { value: 'machine', label: 'Machine' },
  { value: 'coil', label: 'Coil' },
];

export const seatTargetLabel = value =>
  POSTURE_SEAT_TARGETS.find(option => option.value === String(value || '').toLowerCase())?.label || value || '--';

export const seatTargetsSummary = (values = []) =>
  values.length ? POSTURE_SEAT_TARGETS.filter(option => values.includes(option.value)).map(option => option.label).join(', ') : 'Any seat';
