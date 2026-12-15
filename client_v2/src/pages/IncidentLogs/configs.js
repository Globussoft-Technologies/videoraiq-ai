/**
 * Config for each stevinrock incident-log page. All pages share the same
 * IncidentLogsPage component; only these values differ.
 *
 * Fields:
 *  - endpoint       API path under VITE_BACKEND
 *  - title          header + PDF/toast title
 *  - fileName       export file base name
 *  - sheetName      Excel sheet name
 *  - storagePrefix  localStorage key prefix for auto-refresh persistence
 *  - permissionKey  logs.<key>.view gate (falls back to logs.global.view)
 *  - accessDenied   message shown when the user lacks the permission
 *  - showStatus     render a Current Status column/badge
 *  - formatStatus   map ON/OFF → Loaded/Not-Loaded (conveyor only)
 *  - sortable       enable table header sorting (line-crossing = false)
 */

export const CONVEYOR_CONFIG = {
  endpoint: '/incidents/logs/conveyor-detection',
  title: 'Conveyor Detection Logs',
  fileName: 'conveyor_logs',
  sheetName: 'Conveyor Logs',
  storagePrefix: 'conveyor',
  permissionKey: 'conveyorLogs',
  accessDenied: "You don't have permission to view Conveyor Logs.",
  showStatus: false,
  formatStatus: true,
  sortable: true,
  datePickerVariant: 'preset',
};

export const CRUSHER_CONFIG = {
  endpoint: '/incidents/logs/crusher-detection',
  title: 'Crusher Detection Logs',
  fileName: 'crusher_logs',
  sheetName: 'Crusher Logs',
  storagePrefix: 'crusher',
  permissionKey: 'crusherLogs',
  accessDenied: "You don't have permission to view Crusher Logs.",
  showStatus: true,
  formatStatus: false,
  sortable: true,
  datePickerVariant: 'preset',
};

export const CYLINDER_STACKING_CONFIG = {
  endpoint: '/incidents/logs/cylinder-detection',
  method: 'post',
  title: 'Cylinder Stacking Detection Logs',
  fileName: 'cylinder_stacking_logs',
  sheetName: 'Cylinder Stacking Logs',
  storagePrefix: 'cylinder_stacking',
  permissionKey: 'cylinderLogs',
  accessDenied: "You don't have permission to view Cylinder Stacking Logs.",
  showStats: false,
  showIncidentName: false,
  showStatus: false,
  showSeverity: false,
  showSeverityFilter: false,
  formatStatus: false,
  sortable: true,
  datePickerVariant: 'preset',
};

export const VEHICLE_OBSTRUCTION_CONFIG = {
  endpoint: '/incidents/logs/vehicle-detection',
  title: 'Vehicle & Obstruction Detection Logs',
  fileName: 'vehicle_obstruction_logs',
  sheetName: 'Vehicle Obstruction Logs',
  storagePrefix: 'vehicle_obstruction',
  permissionKey: 'vehicleObstructionLogs',
  accessDenied: "You don't have permission to view Vehicle Obstruction Logs.",
  showStatus: false,
  sortable: true,
  datePickerVariant: 'preset',
};

export const LINE_CROSSING_CONFIG = {
  endpoint: '/incidents/logs/line-crossing',
  title: 'Line Crossing Logs',
  fileName: 'line_crossing_logs',
  sheetName: 'Line Crossing Logs',
  storagePrefix: 'line_crossing',
  permissionKey: 'lineCrossingLogs',
  accessDenied: "You don't have permission to view Line Crossing Logs.",
  showStatus: false,
  sortable: false,
};

export const WATER_SPILL_CONFIG = {
  endpoint: '/incidents/logs/water-spillage-detection',
  title: 'Water Spillage Detection Logs',
  fileName: 'water_spillage_logs',
  sheetName: 'Water Spillage Logs',
  storagePrefix: 'water_spillage',
  permissionKey: 'waterSpillLogs',
  accessDenied: "You don't have permission to view Water Spillage Logs.",
  showStatus: false,
  sortable: true,
  datePickerVariant: 'preset',
};

export const UNAUTHORIZED_ACCESS_CONFIG = {
  endpoint: '/incidents/logs/unauthorized-access',
  title: 'Unauthorized Access Logs',
  fileName: 'unauthorized_access_logs',
  sheetName: 'Unauthorized Access Logs',
  storagePrefix: 'unauthorized_access',
  permissionKey: 'unauthorizedAccessLogs',
  accessDenied: "You don't have permission to view Unauthorized Access Logs.",
  showStatus: false,
  sortable: true,
  gridVariant: 'details',
  datePickerVariant: 'preset',
};

export const DOOR_DETECTION_CONFIG = {
  endpoint: '/incidents/logs/door-detection',
  title: 'Door Logs',
  fileName: 'door_logs',
  sheetName: 'Door Logs',
  storagePrefix: 'door_detection',
  permissionKey: 'doorDetectionLogs',
  accessDenied: "You don't have permission to view Door Logs.",
  showIncidentName: true,
  showStatus: false,
  showDoorFields: true,
  statsLabel: 'Door Logs',
  sortable: true,
  gridVariant: 'details',
  enableViewExports: true,
  datePickerVariant: 'preset',
};

export const FIRE_SMOKE_CONFIG = {
  endpoint: '/incidents/logs/fire-smoke-detection',
  title: 'Fire & Smoke Detection Logs',
  fileName: 'fire_smoke_logs',
  sheetName: 'Fire & Smoke Logs',
  storagePrefix: 'fire_smoke',
  permissionKey: 'fireSmokeLogs',
  accessDenied: "You don't have permission to view Fire & Smoke Logs.",
  showIncidentName: false,
  showStatus: false,
  sortable: true,
  showFireSmokeFields: true,
  gridVariant: 'details',
  enableViewExports: true,
  datePickerVariant: 'preset',
};

export const PERSON_FALL_SICK_CONFIG = {
  endpoint: '/incidents/logs/person-fall-sick-detection',
  title: 'Person Fall/Sick Detection Logs',
  fileName: 'person_fall_sick_logs',
  sheetName: 'Person Fall/Sick Logs',
  storagePrefix: 'person_fall_sick',
  permissionKey: 'personFallSickLogs',
  accessDenied: "You don't have permission to view Person Fall/Sick Logs.",
  showStatus: false,
  sortable: true,
  showPersonFallSickFields: true,
  gridVariant: 'details',
  enableViewExports: true,
  datePickerVariant: 'preset',
};

export const PERSON_POSTURE_CONFIG = {
  endpoint: '/incidents/logs/person-posture-detection',
  title: 'Person Posture Detection Logs',
  fileName: 'person_posture_logs',
  sheetName: 'Person Posture Logs',
  storagePrefix: 'person_posture',
  permissionKey: 'personPostureLogs',
  accessDenied: "You don't have permission to view Person Posture Logs.",
  showStatus: false,
  showDescription: true,
  showPostureFields: true,
  showPostureFilter: true,
  hideIncidentCardLabel: true,
  hideSeverityCardLabel: true,
  showSeverity: true,
  showSeverityFilter: true,
  sortable: true,
  gridVariant: 'details',
  enableViewExports: true,
  datePickerVariant: 'preset',
};

export const PERSON_SITTING_ON_CAN_CONFIG = {
  endpoint: '/incidents/logs/person-sitting-on-can',
  title: 'Person Sitting On Can Logs',
  fileName: 'person_sitting_on_can_logs',
  sheetName: 'Person Sitting On Can Logs',
  storagePrefix: 'person_sitting_on_can',
  permissionKey: 'personSittingOnCanLogs',
  accessDenied: "You don't have permission to view Person Sitting On Can Logs.",
  statsLabel: 'Total Person Sitting On Can',
  // Keep the list focused on the shared incident fields. The detector name,
  // detection status and notification are intentionally omitted; zone and
  // detected people count are useful in both the table and detail card.
  showIncidentName: false,
  showDescription: true,
  showStatus: false,
  showSittingOnCanFields: false,
  showSittingOnCanCount: true,
  showSittingOnCanZone: true,
  showZoneFilter: true,
  showPeopleCountFilter: true,
  showSeverity: true,
  hideIncidentCardLabel: true,
  hideSeverityCardLabel: true,
  showSeverityFilter: true,
  sortable: true,
  gridVariant: 'details',
  enableViewExports: true,
  datePickerVariant: 'preset',
};

export const SUSPENDED_LOAD_CONFIG = {
  endpoint: '/incidents/logs/suspended-load', title: 'Suspended Load Logs', exportTitle: 'Person Under Suspended Load Logs',
  fileName: 'suspended_load_logs', sheetName: 'Suspended Load Logs', storagePrefix: 'suspended_load', permissionKey: 'suspendedLoadLogs',
  accessDenied: 'You do not have permission to view Suspended Load Logs.', statsLabel: 'Suspended Load Incidents',
  showIncidentName: true, showDescription: true, showStatus: false, showZoneFilter: true, showSeverity: true, showSeverityOnCard: false, showSuspendedLoadFields: true,
  sortable: true, gridVariant: 'details', enableViewExports: true, datePickerVariant: 'preset', defaultDateRangeToday: true,
};

export const CANS_STACK_CONFIG = {
  endpoint: '/incidents/logs/cans-stack-detection',
  title: 'Cans Stack Detection Logs',
  statsLabel: 'Total Cans Stack Logs',
  fileName: 'cans_stack_logs',
  sheetName: 'Cans Stack Logs',
  storagePrefix: 'cans_stack',
  permissionKey: 'cansStackLogs',
  accessDenied: "You don't have permission to view Cans Stack Logs.",
  showStatus: false,
  showDescription: true,
  showCansStackFields: true,
  showObservedLayersFilter: true,
  hideIncidentCardLabel: true,
  hideSeverityCardLabel: true,
  showSeverity: true,
  showSeverityFilter: true,
  sortable: true,
  gridVariant: 'details',
  enableViewExports: true,
  datePickerVariant: 'preset',
};

const industrialDetectionConfig = ({
  endpoint,
  title,
  fileName,
  sheetName,
  storagePrefix,
  permissionKey,
  showAlertThreshold = true,
}) => ({
  endpoint,
  title,
  fileName,
  sheetName,
  storagePrefix,
  permissionKey,
  accessDenied: `You don't have permission to view ${title}.`,
  showStatus: false,
  sortable: true,
  showIndustrialFields: true,
  showAlertThreshold,
  gridVariant: 'details',
  enableViewExports: true,
  datePickerVariant: 'preset',
});

export const UNAUTHORIZED_PARKING_CONFIG = industrialDetectionConfig({
  endpoint: '/incidents/logs/unauthorized-parking-detection',
  title: 'Unauthorized Parking Detection Logs',
  fileName: 'unauthorized_parking_logs',
  sheetName: 'Unauthorized Parking Logs',
  storagePrefix: 'unauthorized_parking',
  permissionKey: 'unauthorizedParkingLogs',
});

export const PIT_BARRICADE_CONFIG = {
  ...industrialDetectionConfig({
    endpoint: '/incidents/logs/pit-barricade-detection',
    title: 'Pit Barricade Detection Logs',
    fileName: 'pit_barricade_logs',
    sheetName: 'Pit Barricade Logs',
    storagePrefix: 'pit_barricade',
    permissionKey: 'pitBarricadeLogs',
  }),
  showSeverity: true,
  showSeverityFilter: true,
};

export const WORKING_AT_HEIGHT_CONFIG = industrialDetectionConfig({
  endpoint: '/incidents/logs/working-at-height-detection',
  title: 'Working at Height Detection Logs',
  fileName: 'working_at_height_logs',
  sheetName: 'Working at Height Logs',
  storagePrefix: 'working_at_height',
  permissionKey: 'workingAtHeightLogs',
});

export const OIL_LEAKAGE_CONFIG = industrialDetectionConfig({
  endpoint: '/incidents/logs/oil-leakage-detection',
  title: 'Oil Leakage Detection Logs',
  fileName: 'oil_leakage_logs',
  sheetName: 'Oil Leakage Logs',
  storagePrefix: 'oil_leakage',
  permissionKey: 'oilLeakageLogs',
  showAlertThreshold: false,
});

export const EQUIPMENT_OIL_LEAKAGE_CONFIG = industrialDetectionConfig({
  endpoint: '/incidents/logs/equipment-oil-leakage-detection',
  title: 'Equipment Oil Leakage Detection Logs',
  fileName: 'equipment_oil_leakage_logs',
  sheetName: 'Equipment Oil Leakage Logs',
  storagePrefix: 'equipment_oil_leakage',
  permissionKey: 'equipmentOilLeakageLogs',
});

export const VEHICLE_FUEL_OIL_LEAKAGE_CONFIG = industrialDetectionConfig({
  endpoint: '/incidents/logs/vehicle-fuel-oil-leakage-detection',
  title: 'Vehicle Fuel/Oil Leakage Detection Logs',
  fileName: 'vehicle_fuel_oil_leakage_logs',
  sheetName: 'Vehicle Fuel Oil Leakage Logs',
  storagePrefix: 'vehicle_fuel_oil_leakage',
  permissionKey: 'vehicleFuelOilLeakageLogs',
});

export const WRONG_LOCATION_CONFIG = industrialDetectionConfig({
  endpoint: '/incidents/logs/gunny-bags-materials-wrong-location-detection',
  title: 'Gunny Bags/Materials Wrong Location Detection Logs',
  fileName: 'wrong_location_logs',
  sheetName: 'Wrong Location Logs',
  storagePrefix: 'wrong_location',
  permissionKey: 'wrongLocationLogs',
  showAlertThreshold: false,
});

export const WASTE_DISPOSAL_CONFIG = industrialDetectionConfig({
  endpoint: '/incidents/logs/sand-dust-waste-scrap-disposal-detection',
  title: 'Sand, Dust, Waste & Scrap Disposal Detection Logs',
  fileName: 'waste_disposal_logs',
  sheetName: 'Waste Disposal Logs',
  storagePrefix: 'waste_disposal',
  permissionKey: 'wasteDisposalLogs',
});

export const ANIMAL_ENTRY_CONFIG = industrialDetectionConfig({
  endpoint: '/incidents/logs/unauthorized-animal-entry-detection',
  title: 'Unauthorized Animal Entry Detection Logs',
  fileName: 'animal_entry_logs',
  sheetName: 'Animal Entry Logs',
  storagePrefix: 'animal_entry',
  permissionKey: 'animalEntryLogs',
});

export const MESSY_AREA_CONFIG = industrialDetectionConfig({
  endpoint: '/incidents/logs/spills-dirty-messy-areas-detection',
  title: 'Spills, Dirty or Messy Areas Detection Logs',
  fileName: 'messy_area_logs',
  sheetName: 'Messy Area Logs',
  storagePrefix: 'messy_area',
  permissionKey: 'messyAreaLogs',
});

export const LIGHTING_CONFIG = {
  ...industrialDetectionConfig({
    endpoint: '/incidents/logs/lighting-visibility-site-conditions-detection',
    title: 'Lighting / Visibility / Site Conditions Logs',
    fileName: 'lighting_visibility_site_conditions_logs',
    sheetName: 'Lighting Logs',
    storagePrefix: 'lighting_visibility_site_conditions',
    permissionKey: 'lightingVisibilitySiteConditionsLogs',
    showAlertThreshold: false,
  }),
  showIndustrialFields: false,
  showLightingFields: true,
  showIncidentName: false,
};

export const HYGIENE_CONFIG = {
  ...industrialDetectionConfig({
    endpoint: '/incidents/logs/hygiene-sanitation-food-safety-detection',
    title: 'Hygiene & Food Safety Logs',
    fileName: 'hygiene_food_safety_logs',
    sheetName: 'Hygiene Logs',
    storagePrefix: 'hygiene',
    permissionKey: 'hygieneSanitationFoodSafetyLogs',
    showAlertThreshold: false,
  }),
  showIndustrialFields: false,
  showHygieneFields: true,
  showIncidentName: false,
};

export const STOCK_COUNTING_CONFIG = {
  ...industrialDetectionConfig({
    endpoint: '/incidents/logs/loading-unloading-stock-counting-detection',
    title: 'Loading/Unloading Stock Counting Logs',
    fileName: 'loading_unloading_stock_counting_logs',
    sheetName: 'Stock Counting Logs',
    storagePrefix: 'stock_counting',
    permissionKey: 'stockCountingLogs',
    showAlertThreshold: false,
  }),
  showIndustrialFields: false,
  showStockCountingFields: true,
  showSeverity: false,
  showSeverityFilter: false,
  showVehicleNumberFilter: true,
  vehicleNumbersEndpoint: '/incidents/logs/loading-unloading-stock-counting-detection/numbers',
  showBoxTypeFilter: true,
  boxTypesEndpoint: '/incidents/logs/loading-unloading-stock-counting-detection/box-types',
  tableOnly: true,
  enableViewExports: false,
  statsLabel: 'Vehicles',
  useVehicleStyleExport: true,
};

export const BLURRED_CAMERA_CONFIG = {
  ...industrialDetectionConfig({
    endpoint: '/incidents/logs/blurred-camera-detection',
    title: 'Camera Tampering Detection Logs',
    fileName: 'camera_tampering_detection_logs',
    sheetName: 'Camera Tampering Logs',
    storagePrefix: 'blurred_camera',
    permissionKey: 'blurredCameraLogs',
  }),
  showIndustrialFields: false,
  showBlurredCameraFields: true,
};

export const BOX_PACKING_CONFIG = {
  endpoint: '/incidents/logs/box-packing-detection',
  title: 'Box Packing Alert Logs',
  fileName: 'box_packing_logs',
  sheetName: 'Box Packing Alert Logs',
  storagePrefix: 'box_packing',
  permissionKey: 'boxPackingLogs',
  accessDenied: "You don't have permission to view Box Packing Alert Logs.",
  showBoxPackingFields: true,
  showBoxPackingStatusFilter: true,
  showIncidentName: false,
  showStatus: false,
  showSeverity: false,
  showSeverityFilter: false,
  showStats: true,
  sortable: true,
  gridVariant: 'details',
  enableViewExports: false,
  datePickerVariant: 'preset',
};

export const UNIFORM_CONFIG = {
  endpoint: '/incidents/logs/uniform-detection', title: 'Uniform Detection Logs',
  fileName: 'uniform_detection_logs', sheetName: 'Uniform Detection Logs', storagePrefix: 'uniform_detection',
  permissionKey: 'uniformLogs', accessDenied: "You don't have permission to view Uniform Detection Logs.",
  showIncidentName: false, showStatus: false, showSeverity: true, showSeverityFilter: true, showSeverityOnCard: false, showDescription: true,
  statsLabel: 'Total Uniform Logs',
  sortable: true, gridVariant: 'details', enableViewExports: true, datePickerVariant: 'preset',
  timeLabel: 'Time of Incident',
};

export const GENDER_AGE_CONFIG = {
  endpoint: '/incidents/logs/gender-age-detection',
  title: 'Gender & Age Logs',
  fileName: 'gender_age_logs', sheetName: 'Gender & Age Logs', storagePrefix: 'gender_age',
  permissionKey: 'genderAgeLogs', accessDenied: "You don't have permission to view Gender & Age Logs.",
  showGenderAgeFields: true, showStatus: false, showSeverity: false, showSeverityFilter: false,
  showStats: false, sortable: true, gridVariant: 'details', enableViewExports: true,
  timeLabel: 'Time of Incident', datePickerVariant: 'preset',
};

export const MACHINE_OPS_CONFIG = {
  endpoint: '/incidents/logs/machine-ops-detection', title: 'Machine Operations Logs',
  fileName: 'machine_operations_logs', sheetName: 'Machine Operations Logs', storagePrefix: 'machine_ops',
  permissionKey: 'machineOpsLogs', accessDenied: "You don't have permission to view Machine Operations Logs.",
  showMachineOpsFields: true, showStatus: false, showMachineStateFilter: true, showSeverity: true, showSeverityFilter: true,
  showStats: true, sortable: true, enableViewExports: true, timeLabel: 'Time of Incident', datePickerVariant: 'preset',
};

export const CASH_MOVEMENT_CONFIG = {
  endpoint: '/incidents/logs/cash-movement', title: 'Cash Movement Logs',
  fileName: 'cash_movement_logs', sheetName: 'Cash Movement Logs', storagePrefix: 'cash_movement',
  permissionKey: 'cashMovementLogs', accessDenied: "You don't have permission to view Cash Movement Logs.",
  showCashMovementFields: true, showDescription: true, showStatus: false,
  showSeverity: false, showSeverityFilter: true, sortable: true, enableViewExports: true,
  gridVariant: 'details', timeLabel: 'Time of Incident', datePickerVariant: 'preset',
};

export const EMOTION_CONFIG = {
  endpoint: '/incidents/logs/emotion-detection',
  title: 'Emotion Detection Logs',
  fileName: 'emotion_detection_logs',
  sheetName: 'Emotion Logs',
  storagePrefix: 'emotion',
  permissionKey: 'emotionLogs',
  accessDenied: "You don't have permission to view Emotion Logs.",
  showEmotionFields: true,
  enableViewExports: true,
  showStatus: false,
  showSeverity: false,
  showSeverityFilter: false,
  showStats: false,
  sortable: true,
  gridVariant: 'details',
  timeLabel: 'Time of Incident',
  datePickerVariant: 'preset',
};

export const SACK_LOADING_CONFIG = {
  ...STOCK_COUNTING_CONFIG, endpoint: '/incidents/logs/sack-loading-unloading',
  title: 'Sack Loading/Unloading Logs', fileName: 'sack_loading_unloading_logs', sheetName: 'Sack Loading Logs',
  storagePrefix: 'sack_loading', permissionKey: 'sackLoadingLogs', showSackFields: true,
  filterDropdownsOutside: true,
  showBoxTypeFilter: false, boxTypesEndpoint: undefined,
  vehicleNumbersEndpoint: '/incidents/logs/sack-loading-unloading/numbers',
};
