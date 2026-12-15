import moment from 'moment';
import { utcToConfiguredTimezone } from '@/utils/timezone';

const INCIDENT_URL = import.meta.env.VITE_INCIDENT_URL || '';

/**
 * Prefix a backend-relative incident/snapshot image path with VITE_INCIDENT_URL.
 * Mirrors V1 (`${VITE_INCIDENT_URL}${item.Image}`). Already-absolute URLs and
 * empty values pass through unchanged.
 */
export function mediaUrl(path) {
  if (!path) return '';
  const value = String(path).trim();
  if (/^(https?:)?\/\//i.test(value) || /^(?:data|blob):/i.test(value)) return value;
  const base = String(INCIDENT_URL || '').replace(/\/+$/, '');
  // Incident records store paths beginning with `/uploads/...`. Keep that
  // storage prefix intact because the v2 media route is mounted beneath its
  // own `/uploads` endpoint (the working URL is `/api/v2/uploads/uploads/...`).
  return `${base}/${value.replace(/^\/+/, '')}`;
}

/** "5 min ago" style relative time. */
export function timeAgo(date) {
  if (!date) return '';
  const m = moment.utc(date);
  if (!m.isValid()) return '';
  return m.fromNow();
}

/** "14:32:05" local time-of-day. */
export function timeOfDay(date) {
  if (!date) return '';
  const m = utcToConfiguredTimezone(date);
  return m ? m.format('HH:mm:ss') : '';
}

/** "Jun 29, 14:32" */
export function shortDateTime(date, { seconds = false } = {}) {
  if (!date) return '';
  const m = utcToConfiguredTimezone(date);
  return m ? m.format(seconds ? 'MMM D, HH:mm:ss' : 'MMM D, HH:mm') : '';
}

export const incidentTimestamp = (incident) =>
  incident?.timeOfIncident || incident?.createdAt || incident?.timestamp;

/** Thousands-separated integer. */
export function num(n) {
  if (n == null || Number.isNaN(Number(n))) return '0';
  return Number(n).toLocaleString();
}

/** Map a backend severity to a short label + color. */
// Labels are spelled out rather than clipped to 4 chars: the old truncation
// turned "moderate" into "MODE", and abbreviating it to "MED" still didn't
// match the "Medium" the severity filter chips use. Kept in sync with
// SEV_LABEL in Incidents/IncidentCard.jsx.
export function severity(sev) {
  const s = (sev || '').toLowerCase();
  if (s === 'critical') return { short: 'CRIT', color: 'var(--crit)' };
  if (s === 'high') return { short: 'HIGH', color: 'var(--crit)' };
  if (s === 'moderate' || s === 'medium') return { short: 'MEDIUM', color: 'var(--warn)' };
  if (s === 'low') return { short: 'LOW', color: 'var(--tx3)' };
  // Unknown severity: show it in full. Truncating here is what hid the bug.
  return { short: (sev || 'INFO').toUpperCase(), color: 'var(--blue)' };
}

const CUSTOM_DETECTION_LABELS = {
  uniformDetection: 'Uniform Detection',
  uniformDetectionSettings: 'Uniform Detection',
  fireSmokeDetection: 'Fire & Smoke Detection',
  fireSmokeDetectionSettings: 'Fire & Smoke Detection',
  personFallSickDetection: 'Person Fall/Sick Detection',
  personFallSickDetectionSettings: 'Person Fall/Sick Detection',
  workingAtHeightDetection: 'Working at Height Detection',
  workingAtHeightDetectionSettings: 'Working at Height Detection',
  oilLeakageDetection: 'Oil Leakage Detection',
  oilLeakageDetectionSettings: 'Oil Leakage Detection',
  equipmentOilLeakageDetection: 'Equipment Oil Leakage Detection',
  equipmentOilLeakageDetectionSettings: 'Equipment Oil Leakage Detection',
  vehicleFuelOilLeakageDetection: 'Vehicle Fuel/Oil Leakage Detection',
  vehicleFuelOilLeakageDetectionSettings: 'Vehicle Fuel/Oil Leakage Detection',
  gunnyBagsMaterialsWrongLocationDetection: 'Gunny Bags/Materials Wrong Location Detection',
  gunnyBagsMaterialsWrongLocationDetectionSettings: 'Gunny Bags/Materials Wrong Location Detection',
  sandDustWasteScrapDisposalDetection: 'Sand, Dust, Waste & Scrap Disposal Detection',
  sandDustWasteScrapDisposalDetectionSettings: 'Sand, Dust, Waste & Scrap Disposal Detection',
  unauthorizedAnimalEntryDetection: 'Unauthorized Animal Entry Detection',
  unauthorizedAnimalEntryDetectionSettings: 'Unauthorized Animal Entry Detection',
  spillsDirtyMessyAreasDetection: 'Spills, Dirty or Messy Areas Detection',
  spillsDirtyMessyAreasDetectionSettings: 'Spills, Dirty or Messy Areas Detection',
  loadingUnloadingStockCountingDetection: 'Loading/Unloading Stock Counting Detection',
  sackLoadingUnloadingDetection: 'Sack Loading/Unloading Detection',
  loadingUnloadingStockCountingSettings: 'Loading/Unloading Stock Counting Detection',
  sackLoadingUnloadingSettings: 'Sack Loading/Unloading Detection',
  blurredCameraDetection: 'Camera Tampering Detection',
  emotionDetection: 'Emotion Detection',
  emotionDetectionSettings: 'Emotion Detection',
  genderAgeDetection: 'Gender & Age Detection',
  machinePersonAbsence: 'Machine Person Absence',
  potentialTheft: 'Potential Theft',
  personUnderSuspendedLoad: 'Person Under Suspended Load',
  machineOpsDetection: 'Machine Operations Detection',
  cashMovement: 'Cash Movement Detection',
  cashMovementSettings: 'Cash Movement Detection',
  genderAgeCount: 'Gender Counts',
  blurredCameraDetectionSettings: 'Camera Tampering Detection',
  deskSolarShoulderDetection: 'Desk Solar Shoulder Detection',
  boxPackingDetection: 'Box Packing Detection',
  deskSolarShoulderDetectionSettings: 'Desk Solar Shoulder Detection',
  boxPackingDetectionSettings: 'Box Packing Detection',
  pitBarricadeDetection: 'Pit Barricade Detection',
  pitBarricadeDetectionSettings: 'Pit Barricade Detection',
  lightingVisibilitySiteConditionsDetection: 'Lighting / Visibility / Site Conditions Detection',
  lightingVisibilitySiteConditionsDetectionSettings: 'Lighting / Visibility / Site Conditions Detection',
  hygieneSanitationFoodSafetyDetection: 'Hygiene, Sanitation & Food Safety Detection',
  hygieneSanitationFoodSafetyDetectionSettings: 'Hygiene, Sanitation & Food Safety Detection',
};

/** Human display name for an incident/detection type. */
export function detectionLabel(type) {
  if (!type) return 'Detection';
  if (CUSTOM_DETECTION_LABELS[type]) return CUSTOM_DETECTION_LABELS[type];
  return String(type)
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, (c) => c.toUpperCase())
    .replace(/\s+/g, ' ')
    .trim();
}
