import { defaultBrandName } from '@/lib/branding';
import {
  LayoutDashboard,
  Grid2x2,
  Video,
  TriangleAlert,
  ShieldAlert,
  BarChart3,
  ScanFace,
  CalendarCheck,
  DoorOpen,
  Car,
  UserMinus,
  Tags,
  UserCheck,
  Cctv,
  Users,
  Settings,
  MapPin,
  Building2,
  Clock,
  CalendarRange,
  UserPlus,
  ShieldCheck,
  Bell,
  MailPlus,
  Container,
  OctagonAlert,
  CarFront,
  ArrowLeftRight,
  Hammer,
  Database,
  GitBranch,
  Droplets,
  Ban,
  Activity,
  TrendingUp,
  Eye,
  Moon,
  ScanEye,
  SlidersHorizontal,
  Settings2,
  CirclePlay,
  Cpu,
  Move3d,
  HardDrive,
  ScanLine,
  Flame,
  HeartPulse,
  HardHat,
  Droplet,
  PackageSearch,
  Trash2,
  PawPrint,
  BrushCleaning,
  Grid3x3,
  FileChartColumn,
  Package,
  Armchair,
  Footprints,
} from 'lucide-react';

import { ADMIN_STORAGE_UI_ENABLED } from '../lib/featureFlags';

// The sidebar group whose order the user can customise (Settings ▸ Log Order).
// Exported so Sidebar.jsx and lib/logOrder.js match on one literal instead of
// each carrying their own copy.
export const LOGS_GROUP_LABEL = 'LOGS & RECORDS';

/**
 * `logsConfigKey` ties a log item to its flag in GET /logs-configuration.
 *
 * That endpoint is the single source of truth for whether a log page shows: it
 * already folds together the admin's stored preference, auto-enable (a log
 * switches on once its detection runs) and the detection licence (an
 * unlicensed detection's log is forced off). The sidebar therefore renders what
 * the server says instead of carrying its own detection→log mapping, which
 * would drift.
 *
 * The key is NOT always the nav key or the permission sub-key — taggedUsers,
 * detectedUsers, deskAbsenceLogs and anprLogs all differ from theirs, which is
 * why this is spelled out per item.
 */

// Mining incident log tabs (conveyor, crusher, etc.).
const stevinrockLogItems = [
  { key: 'hygiene', label: 'Hygiene & Food Safety Logs', path: 'logs/hygiene', icon: ShieldCheck, permissionKey: 'logs', permissionSubKey: 'hygieneSanitationFoodSafetyLogs', logsConfigKey: 'hygieneSanitationFoodSafetyLogs' },
  { key: 'conveyor', label: 'Conveyor Logs', path: 'logs/conveyor', icon: Container, permissionKey: 'logs', permissionSubKey: 'conveyorLogs', logsConfigKey: 'conveyorLogs' },
  { key: 'vehicle-obstruction', label: 'Vehicle Obstruction Logs', path: 'logs/vehicle-obstruction', icon: OctagonAlert, permissionKey: 'logs', permissionSubKey: 'vehicleObstructionLogs', logsConfigKey: 'vehicleObstructionLogs' },
  { key: 'unauthorized-parking', label: 'Unauthorized Parking Logs', path: 'logs/unauthorized-parking', icon: OctagonAlert, permissionKey: 'logs', permissionSubKey: 'unauthorizedParkingLogs', logsConfigKey: 'unauthorizedParkingLogs' },
  { key: 'vehicle-count', label: 'Vehicle Count Logs', path: 'logs/vehicle-count', icon: CarFront, permissionKey: 'logs', permissionSubKey: 'vehicleCountLogs', logsConfigKey: 'vehicleCountLogs' },
  { key: 'car', label: 'Car Logs', path: 'logs/car', icon: Car, permissionKey: 'logs', permissionSubKey: 'carLogs', logsConfigKey: 'carLogs' },
  { key: 'vehicle-check-in-out', label: 'Vehicle Check-In/Out Logs', path: 'logs/vehicle-check-in-out', icon: ArrowLeftRight, permissionKey: 'logs', permissionSubKey: 'vehicleCheckInOutLogs', logsConfigKey: 'vehicleCheckInOutLogs' },
  { key: 'crusher', label: 'Crusher Logs', path: 'logs/crusher', icon: Hammer, permissionKey: 'logs', permissionSubKey: 'crusherLogs', logsConfigKey: 'crusherLogs' },
  { key: 'cylinder', label: 'Cylinder Stacking Logs', path: 'logs/cylinder', icon: Database , permissionKey: 'logs', permissionSubKey: 'cylinderLogs', logsConfigKey: 'cylinderLogs' },
  { key: 'line-crossing', label: 'Line Crossing Logs', path: 'logs/line-crossing', icon: GitBranch, permissionKey: 'logs', permissionSubKey: 'lineCrossingLogs', logsConfigKey: 'lineCrossingLogs' },
  { key: 'water-spill', label: 'Water Spill Logs', path: 'logs/water-spill', icon: Droplets, permissionKey: 'logs', permissionSubKey: 'waterSpillLogs', logsConfigKey: 'waterSpillLogs' },
  { key: 'unauthorized-access', label: 'Unauthorized Access Logs', path: 'logs/unauthorized-access', icon: Ban, permissionKey: 'logs', permissionSubKey: 'unauthorizedAccessLogs', logsConfigKey: 'unauthorizedAccessLogs' },
  { key: 'fire-smoke', label: 'Fire & Smoke Logs', path: 'logs/fire-smoke', icon: Flame, permissionKey: 'logs', permissionSubKey: 'fireSmokeLogs', logsConfigKey: 'fireSmokeLogs' },
  { key: 'uniform', label: 'Uniform Detection Logs', path: 'logs/uniform', icon: ShieldAlert, permissionKey: 'logs', permissionSubKey: 'uniformLogs', logsConfigKey: 'uniformLogs' },
  { key: 'person-fall-sick', label: 'Person Fall/Sick Logs', path: 'logs/person-fall-sick', icon: HeartPulse, permissionKey: 'logs', permissionSubKey: 'personFallSickLogs', logsConfigKey: 'personFallSickLogs' },
  { key: 'working-at-height', label: 'Working at Height Logs', path: 'logs/working-at-height', icon: HardHat, permissionKey: 'logs', permissionSubKey: 'workingAtHeightLogs', logsConfigKey: 'workingAtHeightLogs' },
  { key: 'oil-leakage', label: 'Oil Leakage Logs', path: 'logs/oil-leakage', icon: Droplet, permissionKey: 'logs', permissionSubKey: 'oilLeakageLogs', logsConfigKey: 'oilLeakageLogs' },
  { key: 'equipment-oil-leakage', label: 'Equipment Oil Leakage Logs', path: 'logs/equipment-oil-leakage', icon: Droplet, permissionKey: 'logs', permissionSubKey: 'equipmentOilLeakageLogs', logsConfigKey: 'equipmentOilLeakageLogs' },
  { key: 'vehicle-fuel-oil-leakage', label: 'Vehicle Fuel/Oil Leakage Logs', path: 'logs/vehicle-fuel-oil-leakage', icon: Droplets, permissionKey: 'logs', permissionSubKey: 'vehicleFuelOilLeakageLogs', logsConfigKey: 'vehicleFuelOilLeakageLogs' },
  { key: 'wrong-location', label: 'Gunny Bags/Materials Wrong Location Logs', path: 'logs/wrong-location', icon: PackageSearch, permissionKey: 'logs', permissionSubKey: 'wrongLocationLogs', logsConfigKey: 'wrongLocationLogs' },
  { key: 'waste-disposal', label: 'Sand, Dust, Waste & Scrap Disposal Logs', path: 'logs/waste-disposal', icon: Trash2, permissionKey: 'logs', permissionSubKey: 'wasteDisposalLogs', logsConfigKey: 'wasteDisposalLogs' },
  { key: 'animal-entry', label: 'Unauthorized Animal Entry Logs', path: 'logs/animal-entry', icon: PawPrint, permissionKey: 'logs', permissionSubKey: 'animalEntryLogs', logsConfigKey: 'animalEntryLogs' },
  { key: 'pit-barricade', label: 'Pit Barricade Detection Logs', path: 'logs/pit-barricade', icon: TriangleAlert, permissionKey: 'logs', permissionSubKey: 'pitBarricadeLogs', logsConfigKey: 'pitBarricadeLogs' },
  { key: 'lighting-visibility-site-conditions', label: 'Lighting / Visibility / Site Conditions Logs', path: 'logs/lighting-visibility-site-conditions', icon: ScanEye, permissionKey: 'logs', permissionSubKey: 'lightingVisibilitySiteConditionsLogs', logsConfigKey: 'lightingVisibilitySiteConditionsLogs' },
  { key: 'messy-area', label: 'Messy Area Logs', path: 'logs/messy-area', icon: BrushCleaning, permissionKey: 'logs', permissionSubKey: 'messyAreaLogs', logsConfigKey: 'messyAreaLogs' },
  {
    key: 'stock-counting',
    label: 'Loading/Unloading Stock Logs',
    path: 'logs/stock-counting',
    icon: PackageSearch,
    permissionKey: 'logs',
    permissionSubKey: 'stockCountingLogs',
    logsConfigKey: 'stockCountingLogs',
    children: [
      { key: 'stock-counting-logs', label: 'Logs', path: 'logs/stock-counting', icon: Activity },
      { key: 'stock-counting-analytics', label: 'Analytics', path: 'logs/stock-counting/analytics', icon: BarChart3 },
    ],
  },
  { key: 'sack-loading-unloading', label: 'Sack Loading/Unloading Logs', path: 'logs/sack-loading-unloading', icon: PackageSearch, permissionKey: 'logs', permissionSubKey: 'sackLoadingLogs', logsConfigKey: 'sackLoadingLogs' },
  { key: 'blurred-camera', label: 'Camera Tampering Logs', path: 'logs/blurred-camera', icon: ScanEye, permissionKey: 'logs', permissionSubKey: 'blurredCameraLogs', logsConfigKey: 'blurredCameraLogs' },
  { key: 'person-posture', label: 'Person Posture Logs', path: 'logs/person-posture', icon: UserCheck, permissionKey: 'logs', permissionSubKey: 'personPostureLogs', logsConfigKey: 'personPostureLogs' },
  { key: 'person-sitting-on-can', label: 'Person Sitting On Can Logs', path: 'logs/person-sitting-on-can', icon: Armchair, permissionKey: 'logs', permissionSubKey: 'personSittingOnCanLogs', logsConfigKey: 'personSittingOnCanLogs' },
  { key: 'suspended-load', label: 'Suspended Load Logs', path: 'logs/suspended-load', icon: Users, permissionKey: 'logs', permissionSubKey: 'suspendedLoadLogs', logsConfigKey: 'suspendedLoadLogs' },
  { key: 'cash-movement', label: 'Cash Movement Logs', path: 'logs/cash-movement', icon: Activity, permissionKey: 'logs', permissionSubKey: 'cashMovementLogs', logsConfigKey: 'cashMovementLogs' },
  { key: 'cans-stack', label: 'Cans Stack Logs', path: 'logs/cans-stack', icon: Package, permissionKey: 'logs', permissionSubKey: 'cansStackLogs', logsConfigKey: 'cansStackLogs' },
];

/**
 * V2 navigation grouped exactly as the prototype sidebar
 * (MONITOR / INTELLIGENCE / LOGS & RECORDS / CONFIGURE / ADMINISTER).
 * `path` is relative to the /v2 mount; `key` matches the prototype view id.
 */
// `permissionKey` maps each item to its module in the permission matrix
// returned by GET /permissions/user-permissions (same module keys V1 uses —
// see server/core/v1/permission/permissions.config.js). An item with no
// permissionKey is always shown (nothing in V1 gates it either, e.g. Command
// Center/Analytics). Sidebar.jsx hides (not disables) any item whose module
// resolves to view:false, matching V1's Header.jsx nav filtering exactly.
export const NAV_GROUPS = [

  {
    label: 'EXPERIENCE',
    items: [
      { key: 'live-demo', label: 'Live Demo', path: 'live-demo', icon: CirclePlay, badge: 'NEW', hideForFloMattress: true, requiresLiveDemoPlan: true },
    ],
  }, {
    label: 'MONITOR',
    items: [
      { key: 'overview', label: 'Command Center', path: 'dashboard', icon: LayoutDashboard, end: true, permissionKey: 'dashboard' },
      { key: 'wall', label: 'Live Wall', path: 'live', icon: Grid2x2, permissionKey: 'LIVE' },
      { key: 'camera', label: 'Playback', path: 'playback', icon: Video, permissionKey: 'playbacks' },
      { key: 'alerts', label: 'Alerts', path: 'alerts', icon: TriangleAlert, badgeKey: 'alerts', permissionKey: 'alerts' },
      { key: 'incidents', label: 'Incident Center', path: 'incidents', icon: ShieldAlert, permissionKey: 'incidents' },
    ],
  },
  {
    label: 'INTELLIGENCE',
    items: [
      { key: 'analytics', label: 'Analytics', path: 'analytics', icon: BarChart3, permissionKey: 'analytics', hideForFloMattress: true },
    ],
  },
  {
    label: 'DIMENSIONAL QC',
    items: [
      {
        key: 'mattress-measurement',
        moduleKey: 'mattressMeasurement',
        label: 'Mattress Measurement',
        path: 'logs/measurement',
        icon: Move3d,
        children: [
          { key: 'measurement', label: 'Measurement Logs', path: 'logs/measurement', icon: Move3d, moduleKey: 'mattressMeasurement', modulePageKey: 'measurementLogs', permissionKey: 'logs', permissionSubKey: 'measurementLogs', logsConfigKey: 'measurementLogs' },
          { key: 'raspberry-pi-devices', label: 'Raspberry Pi Devices', path: 'raspberry-pi-devices', icon: Cpu, moduleKey: 'mattressMeasurement', modulePageKey: 'raspberryPiDevices', permissionKey: 'raspberryPiDevices' },
          { key: 'measurement-calibration', label: 'Measurement Calibration', path: 'measurement-calibration', icon: ScanLine, moduleKey: 'mattressMeasurement', modulePageKey: 'measurementCalibration', permissionKey: 'measurementCalibration' },
        ],
      },
    ],
  },
  {
    label: 'BOX PACKING QC',
    hideForFloMattress: true,
    items: [
      { key: 'box-packing', label: 'Box Packing', path: 'box-packing', icon: Package, moduleKey: 'boxPackingQc', modulePageKey: 'boxPacking', permissionKey: 'logs', permissionSubKey: 'boxPackingLogs', logsConfigKey: 'boxPackingLogs' },
    ],
  },
  {
    // Desk Solar Shoulder detection: one page with three tabs (SolderLine.jsx).
    label: 'SOLAR LINE QC',
    hideForFloMattress: true,
    items: [
      { key: 'solder-line', label: 'JB Solder Line', path: 'solder-line', end: true, icon: Grid3x3, moduleKey: 'solarLineQc', modulePageKey: 'solderLine', permissionKey: 'logs', permissionSubKey: 'deskSolarShoulderLogs', logsConfigKey: 'deskSolarShoulderLogs' },
      { key: 'solder-line-logs', label: 'Solder Alert Logs', path: 'solder-line/logs', icon: TriangleAlert, moduleKey: 'solarLineQc', modulePageKey: 'solderAlertLogs', permissionKey: 'logs', permissionSubKey: 'deskSolarShoulderLogs', logsConfigKey: 'deskSolarShoulderLogs' },
      { key: 'solder-line-reports', label: 'Operator Reports', path: 'solder-line/reports', icon: FileChartColumn, moduleKey: 'solarLineQc', modulePageKey: 'operatorReports', permissionKey: 'logs', permissionSubKey: 'deskSolarShoulderLogs', logsConfigKey: 'deskSolarShoulderLogs' },
    ],
  },
  {
    label: 'HYGIENE & FOOD SAFETY',
    hidden: true, // Analytics navigation disabled; use the standard detection log.
    hideForFloMattress: true,
    items: [
      { key: 'hygiene-analytics', label: 'Hygiene & Food Safety', path: 'hygiene-analytics', icon: ShieldCheck, permissionKey: 'logs', permissionSubKey: 'hygieneSanitationFoodSafetyLogs', logsConfigKey: 'hygieneSanitationFoodSafetyLogs' },
    ],
  },
  {
    label: 'INTELLIGENCE',
    hidden: true,
    items: [
      { key: 'faces', label: 'Face & Watchlist', path: 'faces', icon: ScanFace },
    ],
  },
  {
    label: LOGS_GROUP_LABEL,
    hideForFloMattress: true,
    items: [
      { key: 'attendance', label: 'Attendance Logs', path: 'logs/attendance', icon: CalendarCheck, permissionKey: 'logs', permissionSubKey: 'attendanceLogs', logsConfigKey: 'attendanceLogs' },
      { key: 'access', label: 'Access Logs', path: 'logs/access', icon: DoorOpen, permissionKey: 'logs', permissionSubKey: 'accessLogs', logsConfigKey: 'accessLogs' },
      // Shown once the AI has sent movement data for this admin (see logsConfiguration.service).
      { key: 'movement-history', label: 'Movement History', path: 'logs/movement-history', icon: Footprints, permissionKey: 'logs', permissionSubKey: 'movementLogs', logsConfigKey: 'movementLogs' },
      { key: 'theft-logs', label: 'Theft Detection Logs', path: 'logs/theft', icon: ShieldAlert, permissionKey: 'incidents', logsConfigKey: 'theftLogs' },
      { key: 'door-detection', label: 'Door Logs', path: 'logs/door', icon: DoorOpen, permissionKey: 'logs', permissionSubKey: 'doorDetectionLogs', logsConfigKey: 'doorDetectionLogs' },
      { key: 'door-access', label: 'Door Access Logs', path: 'logs/door-access', icon: DoorOpen, permissionKey: 'logs', permissionSubKey: 'doorAccessLogs', logsConfigKey: 'doorAccessLogs' },
      { key: 'tagged-users', label: 'Tagged Users', path: 'logs/tagged-users', icon: Tags, permissionKey: 'logs', permissionSubKey: 'taggedUsersLogs', logsConfigKey: 'taggedUsers' },
      { key: 'detected-users', label: 'Detected Users', path: 'logs/detected-users', icon: ScanFace, permissionKey: 'logs', permissionSubKey: 'detectedUsersLogs', logsConfigKey: 'detectedUsers' },
      { key: 'person-count', label: 'Person Count Analytics', path: 'logs/person-count', icon: UserCheck, permissionKey: 'logs', permissionSubKey: 'personCountLogs', logsConfigKey: 'personCountLogs' },
      { key: 'desk-absence', label: 'Desk Absence Logs', path: 'logs/desk-absence', icon: UserMinus, permissionKey: 'logs', permissionSubKey: 'deskLogs', logsConfigKey: 'deskAbsenceLogs' },
      { key: 'anpr', label: 'ANPR Logs', path: 'logs/anpr', icon: Car, permissionKey: 'logs', permissionSubKey: 'ANPRLogs', logsConfigKey: 'anprLogs' },
      // { key: 'productivity', label: 'Productivity Logs', path: 'logs/productivity', icon: TrendingUp },
      // Hidden from the sidebar, and from the header search with it — Header.jsx
      // builds its PAGE_INDEX from NAV_GROUPS, so an item that isn't listed here
      // isn't searchable either. The routes stay live in routes.jsx (as they do
      // for Productivity Logs above), so a direct URL still reaches the page.
      // { key: 'track', label: 'Track Logs', path: 'logs/track', icon: Activity, permissionKey: 'logs', permissionSubKey: 'trackLogs' , logsConfigKey: 'trackLogs' },
      // { key: 'visibility', label: 'Visibility Logs', path: 'logs/visibility', icon: Eye, permissionKey: 'logs', permissionSubKey: 'visibilityLogs' , logsConfigKey: 'visibilityLogs' },
      // { key: 'guard', label: 'Guard Logs', path: 'logs/guard', icon: Shield, permissionKey: 'logs', permissionSubKey: 'guardLogs' , logsConfigKey: 'guardLogs' },
      { key: 'emotion-detection', label: 'Emotion Logs', path: 'logs/emotion-detection', icon: ScanEye, permissionKey: 'logs', permissionSubKey: 'emotionLogs', logsConfigKey: 'emotionLogs' },
      { key: 'gender-age-detection', label: 'Gender & Age Logs', path: 'logs/gender-age-detection', icon: Users, permissionKey: 'logs', permissionSubKey: 'genderAgeLogs', logsConfigKey: 'genderAgeLogs' },
      { key: 'machine-ops-detection', label: 'Machine Operations Logs', path: 'logs/machine-ops-detection', icon: Users, permissionKey: 'logs', permissionSubKey: 'machineOpsLogs', logsConfigKey: 'machineOpsLogs' },
      { key: 'sleep-activity', label: 'Sleep Activity Logs', path: 'logs/sleep-activity', icon: Moon, permissionKey: 'logs', permissionSubKey: 'sleepActivityLogs', logsConfigKey: 'sleepActivityLogs' },
      // Mining incident logs — shown for every client.
      ...stevinrockLogItems,
    ],
  },
  {
    label: 'CONFIGURE',
    items: [
      { key: 'cameras', label: 'Cameras & NVRs', path: 'cameras', icon: Cctv, permissionKey: 'NVR' },
      { key: 'detection-settings', label: 'Detections', path: 'detection-settings', icon: Settings2, permissionKey: 'detectionSettings', hideForFloMattress: true },
    ],
  },
  {
    label: 'ADMINISTER',
    items: [
      { key: 'users', label: 'User Role Detail', path: 'users', icon: Users, permissionKey: 'Users' },
      { key: 'settings', label: 'Settings', path: 'settings', icon: Settings, permissionKey: 'settings' },
      ...(ADMIN_STORAGE_UI_ENABLED ? [{ key: 'storage-settings', label: 'Storage Settings', path: 'storage-settings', icon: HardDrive, permissionKey: 'storageSettings' }] : []),
      { key: 'roles', label: 'Roles & Permission', path: 'roles', icon: ShieldCheck, permissionKey: 'roles' },
      { key: 'locations', label: 'Locations', path: 'locations', icon: MapPin, permissionKey: 'locations' },
      { key: 'departments', label: 'Departments', path: 'departments', icon: Building2, permissionKey: 'departments' },
      { key: 'shifts', label: 'Shift Management', path: 'shifts', icon: Clock, permissionKey: 'shifts' },
      { key: 'shift-schedule', label: 'Shift Schedule', path: 'shift-schedule', icon: CalendarRange, permissionKey: 'shifts' },
      { key: 'register', label: 'Register your User', path: 'register-users', icon: UserPlus, permissionKey: 'Users' },
    ],
  },
  {
    label: 'SETTINGS',
    items: [
      // { key: 'engines', label: 'Detection Settings', path: 'engines', icon: SlidersHorizontal, permissionKey: 'detectionSettings' },
      { key: 'recipients', label: 'Alert Recipients', path: 'recipients', icon: Bell, permissionKey: 'recipients' },
      { key: 'auto-email-reports', label: 'Auto Email Reports', path: 'auto-email-reports', icon: MailPlus, permissionKey: 'autoEmailReports' },
    ],
  },
];

/** Title + subtitle shown in the header per view (ported from the prototype). */
const logKeysByPath = new Map([
  ['logs/guard', 'guardLogs'],
  ['box-packing/alerts', 'boxPackingLogs'],
  ...NAV_GROUPS.flatMap(({ items }) => items
    .filter(isDetectionLogNav)
    .map(({ path, logsConfigKey }) => [path, logsConfigKey])),
]);

export function isDetectionLogNav({ path, logsConfigKey }) {
  return Boolean(logsConfigKey && (path?.startsWith('logs/') || path?.endsWith('/logs')));
}

export function detectionLogKeyForPath(path) {
  return logKeysByPath.get(path.replace(/^\/|\/$/g, ''));
}

export const VIEW_META = {
  theft: { title: 'Theft Detection Logs', sub: 'Review potential theft incidents and pickup footage' },
  overview: { title: 'Command Center', sub: 'Real-time intelligence across all sites' },
  wall: { title: 'Live Video Wall', sub: 'Multi-camera monitoring grid' },
  'live-demo': { title: 'Live Demo', sub: `Upload a clip, pick a detection, watch ${defaultBrandName} work` },
  camera: { title: 'Playback', sub: 'Recorded footage · scrub, seek & review events' },
  alerts: { title: 'Alerts & Events', sub: 'Investigate and respond to detections' },
  incidents: { title: 'Incident Center', sub: 'Visual evidence grid across all detections' },
  analytics: { title: 'Analytics', sub: 'Trends, heatmaps & engine performance' },
  'email-monitoring': { title: 'Email Monitoring', sub: 'SMTP traffic, delivery health & queue status' },
  assistant: { title: 'AI Assistant', sub: 'Ask questions about your live operational data' },
  agent: { title: 'VideoraAI', sub: 'Ask questions about incidents, cameras, and detections' },
  faces: { title: 'Face Recognition & Watchlist', sub: 'Identity verification & attendance' },
  cameras: { title: 'Cameras & NVRs', sub: 'Device inventory & recorder health' },
  'camera-settings': { title: 'Camera Settings', sub: 'Camera alias names & department assignment' },
  'detection-settings': { title: 'Detections', sub: 'AI detections - configure & investigate incidents' },
  'measurement-calibration': { title: 'Measurement Calibration', sub: 'Capture the RealSense surface and configure its measurement zone' },
  detections: { title: 'Detections', sub: 'AI detections — configure & investigate incidents' },
  engines: { title: 'Detection Settings', sub: 'Configure detection types per camera' },
  attendance: { title: 'Attendance Logs', sub: 'Face-recognition check-in & working hours' },
  access: { title: 'Access Logs', sub: 'Door & zone entry audit trail' },
  'tagged-users': { title: 'Tagged Users', sub: 'Manually tagged identity matches' },
  'detected-users': { title: 'Detected Users', sub: 'Review, delete & tag detected face folders' },
  'person-count': { title: 'Person Count Analytics', sub: 'Zone occupancy & headcount over time' },
  'emotion-detection': { title: 'Emotion Detection Logs', sub: 'Review facial emotion events across your sites' },
  'gender-age-detection': { title: 'Gender & Age Logs', sub: 'Review gender and age detection events across your sites' },
  anpr: { title: 'ANPR / Vehicle Logs', sub: 'Vehicle entry / exit & plate matches' },
  'movement-history': { title: 'Movement History', sub: 'Where an employee was seen during the day, and for how long' },
  'machine-ops-detection': { title: 'Machine Operations Logs', sub: 'Review machine operation and activity detection events across your sites' },
  'desk-absence': { title: 'Desk Absence Logs', sub: 'Post & seat absence detections' },
  // productivity: { title: 'Productivity Logs', sub: 'Productive vs. non-productive hours by employee' },
  track: { title: 'Track Logs', sub: 'Live user & vehicle activity tracking' },
  visibility: { title: 'Visibility Logs', sub: 'Per-channel presence/absence timeline' },
  guard: { title: 'Guard Logs', sub: 'Guard presence/absence timeline & export' },
  'sleep-activity': { title: 'Sleep Activity Logs', sub: 'Sleeping / awake detection events' },
  measurement: { title: 'Mattress Measurement Logs', sub: 'Declared vs measured L×W×H · deviation, exports & scheduled reports' },
  conveyor: { title: 'Conveyor Logs', sub: 'Conveyor load / running-state detections' },
  cylinder: { title: 'Cylinder Stacking Logs', sub: 'Cylinder stacking and placement detections' },
  'vehicle-obstruction': { title: 'Vehicle Obstruction Logs', sub: 'Blocked-path & obstruction detections' },
  'unauthorized-parking': { title: 'Unauthorized Parking Logs', sub: 'Vehicles detected in restricted parking zones' },
  'vehicle-count': { title: 'Vehicle Count Logs', sub: 'Vehicle throughput over time' },
  car: { title: 'Car Logs', sub: 'Detected vehicle model and year records' },
  'vehicle-check-in-out': { title: 'Vehicle Check-In/Out Logs', sub: 'Vehicle custody — one row per car, expand for its crossings' },
  crusher: { title: 'Crusher Logs', sub: 'Crusher operating-state detections' },
  'fire-smoke': { title: 'Fire & Smoke Logs', sub: 'Fire and smoke hazard detections' },
  uniform: { title: 'Uniform Detection Logs', sub: 'Uniform compliance detection events' },
  'person-fall-sick': { title: 'Person Fall/Sick Logs', sub: 'Person fall and illness detections' },
  'line-crossing': { title: 'Line Crossing Logs', sub: 'Boundary & line-crossing detections' },
  'water-spill': { title: 'Water Spill Logs', sub: 'Water spillage detections' },
  'unauthorized-access': { title: 'Unauthorized Access Logs', sub: 'Restricted-zone entry detections' },
  'working-at-height': { title: 'Working at Height Logs', sub: 'Unsafe work-at-height detections' },
  'oil-leakage': { title: 'Oil Leakage Logs', sub: 'Oil leakage and floor-hazard detections' },
  'equipment-oil-leakage': { title: 'Equipment Oil Leakage Logs', sub: 'Oil leakage detected from equipment' },
  'vehicle-fuel-oil-leakage': { title: 'Vehicle Fuel/Oil Leakage Logs', sub: 'Fuel or oil leakage detected from vehicles' },
  'wrong-location': { title: 'Wrong Location Logs', sub: 'Misplaced gunny bags and material detections' },
  'waste-disposal': { title: 'Waste Disposal Logs', sub: 'Sand, dust, waste and scrap disposal detections' },
  'animal-entry': { title: 'Unauthorized Animal Entry Logs', sub: 'Unauthorized animal entry detections' },
  'lighting-visibility-site-conditions': { title: 'Lighting / Visibility / Site Conditions Logs', sub: 'Poor visibility, road surface damage and weather-related site hazards' },
  'messy-area': { title: 'Messy Area Logs', sub: 'Spill, dirty and messy-area detections' },
  'stock-counting': { title: 'Loading/Unloading Stock Logs', sub: 'Stock movement and before/after counts' },
  'sack-loading-unloading': { title: 'Sack Loading/Unloading Logs', sub: 'Sack and cotton box movement records' },
  'stock-counting-analytics': { title: 'Loading/Unloading Analytics', sub: 'AI-powered stock movement trends and insights' },
  'box-packing': { title: 'Box Packing', sub: 'Completed packing activity, box counts and confirmation evidence' },
  'box-packing-alerts': { title: 'Box Packing Alert Logs', sub: 'Packing alerts, count variance and confirmation evidence' },
  'box-packing-reports': { title: 'Box Packing Reports', sub: 'Packing activity, worker comparison and review summaries' },
  'box-packing-analytics': { title: 'Box Packing Analytics', sub: 'Packing throughput, review queue and cycle-time insights' },
  'blurred-camera': { title: 'Camera Tampering Logs', sub: 'Covered, blurred or tampered camera incidents' },
  'person-posture': { title: 'Person Posture Logs', sub: 'Sitting and standing posture detection events' },
  'person-sitting-on-can': { title: 'Person Sitting On Can Logs', sub: 'People sitting on cans detected in configured zones' },
  'suspended-load': { title: 'Suspended Load Logs', sub: 'People detected beneath suspended loads in crane areas' },
  'cans-stack': { title: 'Cans Stack Logs', sub: 'Can stack layer detection events' },
  'door-detection': { title: 'Door Logs', sub: 'Door open/closed duration detections' },
  'door-access': { title: 'Door Access Logs', sub: 'Authorized and unauthorized door access events' },
  'solder-line': { title: 'Rayzon Energy · JB Soldering Line', sub: 'L3-JB-POTTING' },
  'hygiene-analytics': { title: 'Hygiene & Food Safety', sub: 'Risk trends, incident evidence and period reports' },
  hygiene: { title: 'Hygiene & Food Safety Logs', sub: 'Hand hygiene, product contact and contamination incidents' },
  users: { title: 'User Role Detail', sub: 'Manage users and their assigned roles' },
  roles: { title: 'Roles & Permission', sub: 'Define roles and per-module access' },
  recipients: { title: 'Alert Recipients', sub: 'Who gets notified for each detection type' },
  'auto-email-reports': { title: 'Auto Email Reports', sub: 'Schedule attendance logs for verified recipients' },
  settings: { title: 'Settings', sub: 'Platform, alerts, privacy and integrations' },
  'raspberry-pi-devices': { title: 'Raspberry Pi Devices', sub: 'Review and approve station pairing requests' },
  'storage-settings': { title: 'Storage', sub: 'Organisation storage provider and deployment fallback' },
  profile: { title: 'My Profile', sub: 'Your account, activity & preferences' },
  'admin-profile': { title: 'Detection Profile', sub: 'Your account and detection configuration' },
  locations: { title: 'Locations', sub: 'Locations' },
  departments: { title: 'Departments', sub: 'Departments ' },
  locations: { title: 'Locations', sub: 'Manage organization locations' },
  departments: { title: 'Departments', sub: 'Manage departments and teams' },
  shifts: { title: 'Shift Management', sub: 'Shift rules, working days & staff assignment' },
  'shift-schedule': { title: 'Shift Schedule', sub: 'View and manage shift assignments across your team' },
  'register-users': { title: 'Register your User', sub: 'Create a new employee profile and capture enrollment images' },
};


