export const DETECTION_FIELD_KEYS = [
  'cashMovementSettings',
  'personSittingOnCanDetectionSettings',
  'suspendedLoadSettings',
  'personPostureDetectionSettings', 'cansStackDetectionSettings',
  'genderAgeDetectionSettings',
  'machineOpsDetectionSettings',
  'emotionDetectionSettings',
  'uniformDetectionSettings',
  'countPersonsSettings', 'motionDetectionSettings', 'genericObjectDetectionSettings',
  'countVehiclesSettings', 'loiteringWithoutAuthSettings', 'fireSmokeDetectionSettings',
  'weaponDetectionSettings', 'unattendedBaggageDetectionSettings', 'unauthorizedAccessSettings',
  'doorAccessSettings', 'lineCrossingSettings', 'loiteringWithAuthSettings', 'personalProtectiveEquipmentSettings',
  'crowdDetectionSettings', 'lightDetectionSettings', 'doorDetectionSettings',
  'vehicleDetectionSettings', 'deskAbsenceSettings', 'guardAbsenceSettings',
  'guardSleepingDetectionSettings',
  'conveyorDetectionSettings', 'crusherDetectionSettings', 'cylinderDetectionSettings', 'waterSpillageDetectionSettings',
  'vehicleTypeDetectionSettings', 'loiteringDetectionSettings', 'vehicleObstructionSettings',
  'unauthorizedParkingDetectionSettings',
  'tableOccupancyDetectionSettings', 'foodServicePPEDetectionSettings', 'mobilePhoneDetectionSettings',
  'carModelDetectionSettings', 'faceAuthenticationSettings', 'vehicleCheckInOutSettings',
  'personFallSickDetectionSettings',
  'workingAtHeightDetectionSettings', 'oilLeakageDetectionSettings',
  'gunnyBagsMaterialsWrongLocationDetectionSettings', 'sandDustWasteScrapDisposalDetectionSettings',
  'unauthorizedAnimalEntryDetectionSettings', 'spillsDirtyMessyAreasDetectionSettings',
  'loadingUnloadingStockCountingSettings',
  'sackLoadingUnloadingSettings',
  'deskSolarShoulderDetectionSettings',
  'boxPackingDetectionSettings',
  'hygieneSanitationFoodSafetyDetectionSettings',
  'lightingVisibilitySiteConditionsDetectionSettings',
  'pitBarricadeDetectionSettings',
];

export const FIRE_SMOKE_SETTING_TYPE = 'fireSmokeDetectionSettings';
export const PERSON_FALL_SICK_SETTING_TYPE = 'personFallSickDetectionSettings';
export const STOCK_COUNTING_SETTING_TYPE = 'loadingUnloadingStockCountingSettings';
export const ROLLER_STOCK_SETTING_MODE = 'rollerLoadingUnloadingSettings';
export const STEEL_STACK_STOCK_SETTING_MODE = 'steelStackOverloadSettings';
export const STOCK_MODES = [
  { value: ROLLER_STOCK_SETTING_MODE, label: 'Roller' },
  { value: STEEL_STACK_STOCK_SETTING_MODE, label: 'Steel Stack' },
];
export const isSteelStackStockMode = mode => mode === STEEL_STACK_STOCK_SETTING_MODE || mode === 'steelStackSettings';
export const PPE_SETTING_TYPE = 'personalProtectiveEquipmentSettings';
export const CANS_STACK_DETECTION_SETTING_TYPE = 'cansStackDetectionSettings';

export function isCansStackDetectionType(value) {
  const normalized = String(value || '')
    .replace(/settings$/i, '')
    .replace(/[^a-z0-9]/gi, '')
    .toLowerCase();
  return normalized === 'cansstackdetection';
}

export function isStockCountingType(value) {
  return [STOCK_COUNTING_SETTING_TYPE, 'sackLoadingUnloadingSettings'].includes(String(value || ''));
}

export function isSpecialDetectionType(value) {
  const normalized = String(value || '');
  return (
    normalized === 'fireSmokeDetectionSettings' ||
    normalized === 'personFallSickDetectionSettings'
  );
}

export const FULL_FRAME_DETECTION_TYPES = new Set([]);

export const isFullFrameDetectionType = (settingType) =>
  FULL_FRAME_DETECTION_TYPES.has(settingType);

// Vehicle Check-In / Check-Out draws polygon zones (each with just a name +
// entry/exit mode, like Line Crossing) plus one crossing line + inside
// reference point. It persists line_coordinates / inside_reference_point /
// camType alongside the usual referencePoints + zone_configs.
export const VEHICLE_CHECK_IN_OUT_SETTING_TYPE = 'vehicleCheckInOutSettings';

export function isVehicleCheckInOutType(value) {
  const normalized = String(value || '')
    .replace(/settings$/i, '')
    .replace(/[^a-z0-9]/gi, '')
    .toLowerCase();
  return normalized === 'vehiclecheckinout' || normalized === 'checkinout';
}

export const ATTENDANCE_DETECTION_NAME = 'Attendance-detection';
export const ATTENDANCE_DETECTION_SETTING_TYPE = 'faceAuthenticationSettings';

export function isAttendanceDetectionType(value) {
  const normalized = String(value || '')
    .replace(/settings$/i, '')
    .replace(/[^a-z0-9]/gi, '')
    .toLowerCase();
  return (
    normalized === 'attendancedetection' ||
    normalized === 'attendance' ||
    normalized === 'faceauthentication'
  );
}

export const DEFAULT_MAX_POINTS = 4;
export const MIN_POINTS_TO_CLOSE = 3;

export const ZONE_EXTRA_FIELDS = {
  vehicleObstructionSettings: ['threshold'],
  unauthorizedParkingDetectionSettings: ['threshold'],
  guardAbsenceSettings: ['threshold'],
  guardSleepingDetectionSettings: ['threshold'],
  loiteringDetectionSettings: ['threshold'],
  loiteringWithoutAuthSettings: ['threshold'],
  loiteringWithAuthSettings: ['threshold'],
  tableOccupancyDetectionSettings: ['threshold'],
  deskAbsenceSettings: ['threshold', 'capacity'],
  deskSolarShoulderDetectionSettings: ['threshold'],
  crowdDetectionSettings: ['capacity'],
  carModelDetectionSettings: ['company'],
  personFallSickDetectionSettings: ['threshold'],
  workingAtHeightDetectionSettings: ['threshold'],
  oilLeakageDetectionSettings: ['threshold'],
  sandDustWasteScrapDisposalDetectionSettings: ['threshold'],
  spillsDirtyMessyAreasDetectionSettings: ['threshold'],
  doorDetectionSettings: ['threshold'],
};

export const PRIORITY_OPTIONS = [
  { value: 'low', label: 'Low' },
  { value: 'moderate', label: 'Moderate' },
  { value: 'high', label: 'High' },
];

export const CAR_COMPANIES = ['Ford', 'Honda', 'Volvo', 'Maruti Suzuki', 'Mahindra'];

// Door open/close (DS door contract): door points come from the AI team and
// are pasted, never drawn; each door has a name and an alert duration.
export const DOOR_ACCESS_SETTING_TYPE = 'doorAccessSettings';
export const DOOR_DETECTION_SETTING_TYPE = 'doorDetectionSettings';
export const DOOR_MIN_THRESHOLD_SEC = 60;
export const DOOR_DEFAULT_THRESHOLD_SEC = 300;
export const DOOR_ALERT_MODE_OPTIONS = [
  { value: 'open', label: 'Open' },
  { value: 'closed', label: 'Closed' },
  { value: 'all', label: 'Both' },
];
