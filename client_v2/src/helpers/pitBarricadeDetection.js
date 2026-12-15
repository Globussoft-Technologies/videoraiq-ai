export const PIT_BARRICADE_SETTING = 'pitBarricadeDetectionSettings';
export const PIT_BARRICADE_INCIDENT = 'pitBarricadeDetection';

export function pitBarricadeZoneOptions(zone, settings) {
  return {
    pit_interval_sec: zone?.pit_interval_sec ?? settings?.pit_interval_sec ?? 1800,
    pit_min_confidence: zone?.pit_min_confidence ?? settings?.pit_min_confidence ?? 0.6,
    trigger_notification: zone?.trigger_notification ?? settings?.trigger_notification ?? true,
  };
}

export function pitBarricadeZoneErrors(zone) {
  const errors = {};
  if (!Number.isInteger(zone.pit_interval_sec) || zone.pit_interval_sec < 1) {
    errors.pit_interval_sec = 'Enter a whole number of seconds greater than zero.';
  }
  if (!Number.isFinite(zone.pit_min_confidence) || zone.pit_min_confidence < 0 || zone.pit_min_confidence > 1) {
    errors.pit_min_confidence = 'Enter a confidence from 0 to 1.';
  }
  return errors;
}
