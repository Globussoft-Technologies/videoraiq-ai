import { PIT_BARRICADE_DEFAULTS, PIT_BARRICADE_SETTING } from "../constants/pitBarricadeDetection.js";
import { DEFAULT_MACHINE_ABSENCE_THRESHOLD_SEC } from "./machineOps.js";
import { sackDetector } from "./sackLoading.js";
import { postureDetectorPayload, cansStackDetectorPayload, personSittingOnCanDetectorPayload } from './postureCanStackPayload.js';
import { CASH_MOVEMENT_SETTING } from '../constants/cashMovement.js';
import { buildUniformDetector } from "./uniformDetection.js";
import { EMOTION_ALERT_GROUPS, EMOTION_DEFAULT_THRESHOLD } from "../constants/emotionDetection.js";
import Admin from '../core/v1/admin/admin.model.js';
import { assertDetectionServiceSuccess } from './detectionServiceResult.js';
import logger from "../utils/logger.js";
import getStreamingUrl, {
  buildRTSPUrl,
  buildStreamingUrl,
  resolveHost,
} from "../utils/rtspStream.js";
import config from "config";
import NVR from "../core/v1/NVR/nvr.model.js";
import axios from "axios";
import { aiAuthHeaders } from "../utils/aiAuthHeaders.js";
import { HYGIENE_CATEGORIES, HYGIENE_DEFAULTS } from "../constants/hygieneDetection.js";
import {
  DETECTION_MODES_MAP,
  DS_DETECTOR_BY_MODE,
  PERSON_INTELLIGENCE,
  INDUSTRIAL_SETTING_TYPES,
  normalizeStockSettingMode,
  STEEL_STACK_STOCK_SETTING_MODE,
  STOCK_SETTING_MODES,
  dsDetectorsForModes,
} from "../constants/detectionTypes.js";
import { DetectionSetting } from "../core/v1/detectionSettings/detectionSettings.model.js";
import { resolveAdminEndpoints } from "../utils/adminEndpoints.js";
const detectionHost = config.get("PythonService.detectionUrl");
const APP_ENV = config.get("APP_ENV");

const INDUSTRIAL_DETECTORS = new Set(INDUSTRIAL_SETTING_TYPES);

// zone_configs come from Mongoose as subdocuments; read them as plain objects.
const plainZoneConfig = (config) =>
  typeof config?.toObject === "function"
    ? config.toObject({
      depopulate: true,
      getters: false,
      virtuals: false,
    })
    : config?._doc && typeof config._doc === "object"
      ? config._doc
      : config;

const PPE_OPTIONS = {
  provider: "jev",
  sample_interval_sec: 1,
  best_crop_window_sec: 1,
  refresh_sec: 60,
  retry_sec: 15,
  dangri_upper_color: "blue",
  dangri_lower_color: "blue",
  mask_require_nose_mouth: false,
};

function buildPpeDetector(zones, zoneConfigs, severity, settings) {
  const requirements = ({ required_items, required_alternatives } = {}) => ({
    ...(required_items?.length ? { required_items } : {}),
    ...(required_alternatives !== undefined ? { required_alternatives } : {}),
  });
  const detectorRequirements = requirements(settings);
  const detector = {
    name: "personalProtectiveEquipmentSettings",
    zone_configs: zoneConfigs,
    zones: zones || [],
    severity,
    ...detectorRequirements,
  };
  const configs = Array.isArray(zoneConfigs) ? zoneConfigs.map(plainZoneConfig) : [];
  const hasZoneRequirements = configs.some(config => Array.isArray(config?.required_items) || Array.isArray(config?.required_alternatives));
  if (!hasZoneRequirements && !Object.keys(detectorRequirements).length) return detector;

  const polygons = typeof zones?.[0]?.[0] === "number" ? [zones] : detector.zones;
  return {
    ...detector,
    zones: polygons,
    zone_configs: polygons.map((_, index) => ({
      name: configs[index]?.name || `Zone ${index + 1}`,
      ...requirements(configs[index] ?? undefined),
    })),
    ppe_options: PPE_OPTIONS,
  };
}

const appendIndustrialDetectors = (
  detectors,
  modes,
  { zones, zone_configs, severity, stockSettings = {} } = {},
) => {
  for (const name of modes || []) {
    if (name === 'suspendedLoadSettings') {
      detectors.push({
        name,
        zones: zones || [],
        zone_configs: (zone_configs || []).map(config => ({ name: config.name })),
        severity: severity ?? stockSettings.levelOfImportance ?? 'high',
        trigger_notification: stockSettings.trigger_notification ?? true,
      });
      continue;
    }
    if (INDUSTRIAL_DETECTORS.has(name)) {
      if (name === CASH_MOVEMENT_SETTING) {
        const polygons = Array.isArray(zones) && zones.length && !Array.isArray(zones[0]?.[0]) ? [zones] : zones || [];
        if (polygons.length) {
          detectors.push({
            name,
            zones: polygons,
            zone_configs: polygons.map((_, index) => {
              const zone = plainZoneConfig(zone_configs?.[index]);
              return { name: zone?.name, zone_role: zone?.zone_role };
            }),
            report_uncertain: stockSettings.report_uncertain ?? false,
            counting_min_sec: stockSettings.counting_min_sec ?? 3,
            severity: severity ?? stockSettings.levelOfImportance ?? 'moderate',
            trigger_notification: stockSettings.trigger_notification ?? true,
          });
        }
        continue;
      }
      if (name === 'machineOpsDetectionSettings') {
        if (stockSettings.machine_type === 'roller') {
          detectors.push({
            name,
            machine_type: 'roller',
            machine_name: stockSettings.machine_name,
            zones: stockSettings.zones ?? [],
            absence_threshold_sec: stockSettings.absence_threshold_sec ?? DEFAULT_MACHINE_ABSENCE_THRESHOLD_SEC,
            severity: severity ?? 'low',
            trigger_notification: stockSettings.trigger_notification ?? false,
          });
          continue;
        }
        detectors.push({ name, severity: severity ?? 'low',
          trigger_notification: stockSettings.trigger_notification ?? true,
          machines: (stockSettings.machines || []).map(machine => ({
            machine_id: machine.machine_id, name: machine.name,
            machine_zone: machine.machine_zone, indicator_zone: machine.indicator_zone,
          })),
        });
        continue;
      }
      if (name === "genderAgeDetectionSettings") {
        const configs = Array.isArray(zone_configs) ? zone_configs : [];
        const polygons = Array.isArray(zones) && zones.length && !Array.isArray(zones[0]?.[0]) ? [zones] : zones || [];
        const defaults = {
          name,
          target_gender: stockSettings.target_gender ?? "Female",
          gender_confidence_threshold: stockSettings.gender_confidence_threshold ?? 0.6,
          gender_age_min_confirmation_frames: stockSettings.gender_age_min_confirmation_frames ?? 2,
          face_crop_padding: stockSettings.face_crop_padding ?? 0.15,
          severity: severity ?? "high",
          trigger_notification: stockSettings.trigger_notification ?? true,
        };
        detectors.push({
          ...defaults,
          ...(polygons.length ? {
            zones: polygons,
            zone_configs: polygons.map((_, index) => {
              const zone = plainZoneConfig(configs[index]) || {};
              return { name: zone.name || `Zone ${index + 1}`, target_gender: zone.target_gender ?? defaults.target_gender };
            }),
          } : {}),
        });
        continue;
      }
      if (name === "hygieneSanitationFoodSafetyDetectionSettings") {
        const configs = Array.isArray(zone_configs) ? zone_configs : [];
        const polygons = Array.isArray(zones) && zones.length && !Array.isArray(zones[0]?.[0])
          ? [zones]
          : zones || [];
        polygons.forEach((polygon, index) => {
          const config = plainZoneConfig(configs[index]) || {};
          detectors.push({
            name,
            zones: [polygon],
            zone_name: config.name ?? stockSettings.zone_name ?? `Zone ${index + 1}`,
            severity: severity ?? "high",
            trigger_notification: stockSettings.trigger_notification ?? true,
            hygiene_categories: config.hygiene_categories ?? stockSettings.hygiene_categories ?? [...HYGIENE_CATEGORIES],
            ...Object.fromEntries(Object.entries(HYGIENE_DEFAULTS).map(([field, fallback]) => [
              field, config[field] ?? stockSettings[field] ?? fallback,
            ])),
          });
        });
        continue;
      }
      if (name === PIT_BARRICADE_SETTING) {
        const polygons = typeof zones?.[0]?.[0] === "number" ? [zones] : zones;
        if (!Array.isArray(polygons) || !polygons.length || polygons.some(polygon => !Array.isArray(polygon) || polygon.length < 3)) {
          throw new Error("Pit Barricade Detection requires at least one polygon zone");
        }
        polygons.forEach((polygon, index) => {
          const zone = plainZoneConfig(zone_configs?.[index]);
          detectors.push({
            name,
            zones: [polygon],
            zone_name: zone?.name || (polygons.length === 1 && stockSettings.zone_name) || `Zone ${index + 1}`,
            ...Object.fromEntries(Object.entries(PIT_BARRICADE_DEFAULTS).map(([field, fallback]) => [
              field, zone?.[field] ?? stockSettings[field] ?? fallback,
            ])),
          });
        });
        continue;
      }
      if (name === "lightingVisibilitySiteConditionsDetectionSettings") {
        const configs = Array.isArray(zone_configs) ? zone_configs : [];
        const polygons = Array.isArray(zones) && zones.length && !Array.isArray(zones[0]?.[0]) ? [zones] : zones || [];
        polygons.forEach((polygon, index) => {
          const config = plainZoneConfig(configs[index]) || {};
          detectors.push({
            name,
            zones: [polygon],
            zone_name: config.name ?? stockSettings.zone_name ?? `Zone ${index + 1}`,
            severity: severity ?? "high",
            trigger_notification: stockSettings.trigger_notification ?? true,
            lighting_categories: config.lighting_categories ?? stockSettings.lighting_categories ?? ["lowVisibility", "roadSurfaceDamage", "weatherSiteHazard"],
            lighting_interval_sec: config.lighting_interval_sec ?? stockSettings.lighting_interval_sec ?? 3600,
            lighting_min_confidence: config.lighting_min_confidence ?? stockSettings.lighting_min_confidence ?? 0.6,
            lighting_cooldown_sec: config.lighting_cooldown_sec ?? stockSettings.lighting_cooldown_sec ?? 21600,
          });
        });
        continue;
      }
      if (name === "deskSolarShoulderDetectionSettings") {
        // DS takes only name/capacity/threshold_sec per zone; the stored
        // Telegram and alert-window fields stay on our side.
        const configs = Array.isArray(zone_configs) ? zone_configs : [];
        detectors.push({
          name,
          zones: Array.isArray(zones) ? zones : [],
          zone_configs: configs.map((config) => {
            const { name: zoneName, capacity, threshold_sec } = plainZoneConfig(config) || {};
            return { name: zoneName, capacity, threshold_sec };
          }),
        });
        continue;
      }
      if (name === "emotionDetectionSettings") {
        const configs = Array.isArray(zone_configs) ? zone_configs : [];
        const polygons = Array.isArray(zones) && zones.length && !Array.isArray(zones[0]?.[0]) ? [zones] : zones || [];
        detectors.push({
          name,
          zones: polygons,
          emotion_confidence_threshold: stockSettings.emotion_confidence_threshold ?? EMOTION_DEFAULT_THRESHOLD,
          emotion_threshold: stockSettings.emotion_threshold ?? EMOTION_DEFAULT_THRESHOLD,
          // Groups belong to each zone; never send a detector-wide selection.
          zone_configs: (polygons.length ? polygons : configs).map((_, index) => {
            const zone = plainZoneConfig(configs[index]) || {};
            return {
              name: zone.name || `Zone ${index + 1}`,
              emotion_alert_groups: [...(zone.emotion_alert_groups ?? EMOTION_ALERT_GROUPS)],
            };
          }),
        });
        continue;
      }
      if (name === "boxPackingDetectionSettings") {
        // Send zone names; keep routing fields local.
        const configs = Array.isArray(zone_configs) ? zone_configs : [];
        detectors.push({
          name,
          zones: Array.isArray(zones) ? zones : [],
          zone_configs: configs.map((config) => {
            const zone = plainZoneConfig(config);
            return {
              name: zone?.name,
            };
          }),
        });
        continue;
      }
      if (name === "sackLoadingUnloadingSettings") {
        detectors.push(sackDetector({ zones, zone_configs, settings: stockSettings }));
        continue;
      }
      if (name === "loadingUnloadingStockCountingSettings") {
        const configs = Array.isArray(zone_configs) ? zone_configs : [];
        const stockZones = Array.isArray(zones) ? zones : [];
        const settingMode = normalizeStockSettingMode(stockSettings.settingMode);
        if (settingMode === STEEL_STACK_STOCK_SETTING_MODE) {
          if (stockZones.length) {
            detectors.push({
              name,
              settingMode,
              zones: stockZones,
              zone_configs: stockZones.map((_, index) => {
                const config = plainZoneConfig(configs[index]);
                return { name: config?.name, stack_limit: config?.stack_limit };
              }),
              trigger_notification: stockSettings.trigger_notification ?? true,
            });
          }
          continue;
        }
        stockZones.forEach((zone, index) => {
          const plainConfig = plainZoneConfig(configs[index]);
          const activityMode = plainConfig?.activity_mode ?? plainConfig?.mode
            ?? stockSettings.activity_mode ?? stockSettings.mode;
          detectors.push({
            name,
            ...(STOCK_SETTING_MODES.includes(settingMode) || settingMode === null ? { settingMode } : {}),
            activity_mode: ["loading", "unloading", "all"].includes(activityMode) ? activityMode : "all",
            zones: [zone],
            zone_configs: [{ name: plainConfig?.name }],
            trigger_notification: stockSettings.trigger_notification ?? true,
          });
        });
        continue;
      }
      detectors.push({
        name,
        zone_configs,
        zones: zones || [],
        severity,
      });
    }
  }
};

const THRESHOLD_FIELDS_BY_DETECTOR = {
  personMovementSettings: ["person_threshold"],
  personTrackingNoFaceAuthSettings: ["person_threshold"],
  [PERSON_INTELLIGENCE]: ["person_threshold"],
  faceAuth: ["person_threshold"],
  uniformDetectionSettings: ["person_threshold", "uniform_confidence"],
  personalProtectiveEquipmentSettings: [
    "person_threshold",
    "vest_threshold",
    "helmet_threshold",
  ],
  foodServicePPEDetection: [
    "person_threshold",
    "emp_floor",
    "glove_floor",
    "apron_floor",
  ],
  crowdDetectionSettings: ["person_threshold"],
  lineCrossingSettings: ["person_threshold"],
  countPersonsSettings: ["person_threshold"],
  zoneIntrusionSettings: ["person_threshold"],
  deskAbsenceDetection: ["person_threshold"],
  tableOccupancySettings: ["person_threshold"],
  loiteringDetectionSettings: ["person_threshold"],
  countVehiclesSettings: ["vehicle_threshold"],
  vehicleObstructionSettings: ["vehicle_threshold"],
  unauthorizedParkingDetectionSettings: ["vehicle_threshold"],
  vehicleTypeDetectionSettings: ["vehicle_threshold", "forklift_threshold"],
  numberPlateDetectionSettings: ["plate_confidence", "ocr_min_confidence"],
  mobilePhoneDetectionSettings: ["mobile_phone_confidence"],
  conveyorDetectionSettings: [],
  crusherDetectionSettings: [],
  waterSpillageDetectionSettings: [],
  cylinderStackDetectionSettings: ["cylinder_confidence", "cylinder_iou"],
};

const buildCylinderStackDetector = (zones, severity, settings = {}) => ({
  name: "cylinderStackDetectionSettings",
  // DS expects an array of polygons. Existing settings store one polygon per
  // camera, while newer clients may already send the outer array.
  zones:
    Array.isArray(zones) && zones.length && !Array.isArray(zones[0]?.[0])
      ? [zones]
      : zones || [],
  cylinder_confidence: settings.cylinder_confidence ?? 0.35,
  cylinder_iou: settings.cylinder_iou ?? 0.45,
  horizontal_aspect_ratio_threshold:
    settings.horizontal_aspect_ratio_threshold ?? 1.6,
  cylinder_cooldown_sec: settings.cylinder_cooldown_sec ?? 60,
  severity,
  trigger_notification: settings.trigger_notification ?? true,
});

const buildPersonFallSickDetector = (severity, settings = {}) => ({
  name: "personFallSickDetectionSettings",
  person_threshold: settings.person_threshold ?? 0.65,
  fall_max_transition_sec: settings.fall_max_transition_sec ?? 2,
  fall_confirmation_sec: settings.fall_confirmation_sec ?? 2,
  fall_recovery_sec: settings.fall_recovery_sec ?? 2,
  fall_min_descent_ratio: settings.fall_min_descent_ratio ?? 0.25,
  fall_min_horizontal_bbox_ratio:
    settings.fall_min_horizontal_bbox_ratio ?? 0.95,
  fall_min_torso_angle_deg: settings.fall_min_torso_angle_deg ?? 55,
  fall_min_person_px_height: settings.fall_min_person_px_height ?? 80,
  fall_annotation_hold_sec: settings.fall_annotation_hold_sec ?? 3,
  severity: severity ?? "high",
  trigger_notification: settings.trigger_notification ?? false,
  zone_name: settings.zone_name ?? "Full Frame",
});

const buildFireSmokeDetector = (
  zones,
  zone_configs,
  severity,
  settings = {},
) => ({
  name: "fireSmokeDetectionSettings",
  zone_configs,
  zones: zones || [],
  fire_confidence: settings.fire_confidence ?? 0.25,
  smoke_confidence: settings.smoke_confidence ?? 0.25,
  fire_smoke_iou: settings.fire_smoke_iou ?? 0.3,
  fire_smoke_cooldown_sec: settings.fire_smoke_cooldown_sec ?? 60,
  fire_outside_zone_enabled: settings.fire_outside_zone_enabled ?? false,
  severity: severity ?? "high",
  zone_name: settings.zone_name ?? "Full Frame",
  trigger_notification: settings.trigger_notification ?? true,
});

const buildBlurredCameraDetector = (severity, settings = {}) => ({
  // DS's name since its 2026-10-22 rename (was blurredCameraDetectionSettings).
  name: "cameraTamperingDetectionSettings",
  severity: severity ?? "high",
  trigger_notification: settings.trigger_notification ?? true,
});

// DS door contract: `zones` are the door points the AI team gave for this
// camera, sent unchanged; one zone_config { name, threshold_sec } per door, in
// the same order. Refused here (not by DS) when that can't hold.
export const buildDoorAccessDetector = (zones, zoneConfigs, severity, settings = {}) => {
  const config = plainZoneConfig(zoneConfigs?.[0]);
  if (zones?.length !== 1 || !config?.name?.trim() || !config.allowedPersonIds?.length) {
    throw new Error("Door Access requires a named zone and at least one authorized user.");
  }
  return {
    name: "doorAccessSettings",
    zones,
    zone_configs: [{ name: config.name.trim() }],
    allowedPersonIds: config.allowedPersonIds,
    severity: severity ?? "high",
    trigger_notification: settings.trigger_notification ?? true,
  };
};

export const buildDoorDetector = (zones, zone_configs, severity, settings = {}) => {
  const polygons = Array.isArray(zones) && zones.length && !Array.isArray(zones[0]?.[0]) ? [zones] : zones || [];
  const configs = (Array.isArray(zone_configs) ? zone_configs : []).map(plainZoneConfig);
  if (!polygons.length) {
    throw new Error("Door detection has no door points for this camera yet. The AI team sets each door camera up first.");
  }
  if (!polygons.every((polygon) => Array.isArray(polygon) && polygon.length >= 3 && polygon.every((point) => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)))) {
    throw new Error("Invalid door configuration: each door needs at least three coordinate pairs.");
  }
  if (configs.length !== polygons.length) {
    throw new Error(`Door detection needs a name and duration for each door (${polygons.length} doors, ${configs.length} configured).`);
  }
  const short = configs.find((config) => !(Number(config?.threshold_sec) >= 60));
  if (short) throw new Error(`${short?.name || "Each door"} needs an alert duration of at least 1 minute.`);
  if (settings.door_alert_mode !== undefined && !["open", "closed", "all"].includes(settings.door_alert_mode)) {
    throw new Error("Invalid alert mode.");
  }
  return {
    name: "doorDetectionSettings",
    zones: polygons,
    zone_configs: configs.map(({ name, threshold_sec }) => ({ name, threshold_sec: Number(threshold_sec) })),
    door_alert_mode: settings.door_alert_mode ?? "open",
    severity: severity || "moderate",
    trigger_notification: settings.trigger_notification ?? true,
  };
};

// DS explains a refusal in `detail` (e.g. "camera <id> is not onboarded for
// door detection"); show that instead of axios's "status code 400".
const withDsDetail = (error) => {
  const detail = error?.response?.data?.detail;
  // 422s carry FastAPI's list of { loc, msg }; 400s a plain string.
  const text = Array.isArray(detail) ? detail.map((d) => d?.msg || JSON.stringify(d)).join("; ") : detail;
  if (typeof text === "string" && text) error.message = text;
  return error;
};

const pickDetectorThresholds = (detectorName, settings = {}) => {
  const fields = THRESHOLD_FIELDS_BY_DETECTOR[detectorName] || [];

  return fields.reduce((thresholds, field) => {
    if (settings[field] !== undefined) thresholds[field] = settings[field];
    return thresholds;
  }, {});
};

const ANONYMOUS_TRACKING = "personTrackingNoFaceAuthSettings";

function trackingTheftOptions(settings, cameraId) {
  const { theft_role, severity = "high", trigger_notification = true } = settings.theftByCamera?.[cameraId] ?? settings;
  if (theft_role === undefined) return {};
  return { theft_role, ...(theft_role !== "off" && { severity, trigger_notification }) };
}

function trackingZones(zones) {
  if (!Array.isArray(zones) || !zones.length) return [];
  return Array.isArray(zones[0]?.[0]) ? zones : [zones];
}

const pickLineCrossingSettings = (settings = {}) => {
  const payload = {};

  if (Array.isArray(settings.inside_reference_point)) {
    payload.inside_reference_point = settings.inside_reference_point;
  }

  if (settings.count_mode) {
    payload.count_mode = settings.count_mode;
  }

  return payload;
};

const pickVehicleCheckInOutSettings = (settings = {}) => {
  const payload = {};

  // The crossing line and which side of it counts as inside. Both are optional
  // on the way through: DS rejects a check-in/out detector that has neither,
  // and a clearer error comes back from DS than from a half-built payload here.
  if (Array.isArray(settings.line_coordinates)) {
    payload.line_coordinates = settings.line_coordinates;
  }

  if (Array.isArray(settings.inside_reference_point)) {
    payload.inside_reference_point = settings.inside_reference_point;
  }

  if (settings.zone_name) {
    payload.zone_name = settings.zone_name;
  }

  return payload;
};

class PythonService {
  // Explicit admin resets target one DS service. The schedule runner's bulk
  // helper below deliberately targets both and must not be used for these.
  async stopAdminPipelines(admin_id, target, cameraIds = []) {
    if (!admin_id || !['detections', 'camera-types'].includes(target)) {
      throw new Error('admin_id and a valid reset target are required');
    }
    const endpoints = await resolveAdminEndpoints(admin_id);
    const base = String(target === 'detections' ? endpoints.detectionUrl : endpoints.attendanceUrl).replace(/\/+$/, '');
    const faceBase = base.endsWith('/face-auth') ? base : `${base}/face-auth`;
    const url = target === 'detections' ? `${base}/stream/stop-all` : `${faceBase}/api/v1/cameras/stop-all`;
    const payload = { admin_id: String(admin_id) };
    if (cameraIds.length) payload.camera_id = cameraIds.length === 1 ? String(cameraIds[0]) : cameraIds.map(String);
    const response = await axios.post(url, payload, {
      headers: { 'Content-Type': 'application/json', ...aiAuthHeaders() },
      timeout: 45000,
    });
    return assertDetectionServiceSuccess(response.data);
  }

  async toggleCamerasBulk(admin_id, camera_ids = [], enable = true) {
    try {
      if (!admin_id) {
        throw new Error("admin_id is required");
      }

      const normalizedCameraIds = (Array.isArray(camera_ids) ? camera_ids : [camera_ids])
        .map((cameraId) => String(cameraId || "").trim())
        .filter(Boolean);

      const payload = {
        admin_id: String(admin_id),
      };

      if (normalizedCameraIds.length === 1) {
        payload.camera_id = normalizedCameraIds[0];
      } else if (normalizedCameraIds.length > 1) {
        payload.camera_id = normalizedCameraIds;
      }

      const { detectionUrl, attendanceUrl } = await resolveAdminEndpoints(admin_id);
      const detectionEndpoint = enable ? `${detectionUrl}/stream/resume-all` : `${detectionUrl}/stream/stop-all`;
      const attendanceEndpoint = enable
        ? `${attendanceUrl}/api/v1/cameras/resume-all`
        : `${attendanceUrl}/api/v1/cameras/stop-all`;

      // allSettled, not all: these are two independent services, and with
      // Promise.all a single unreachable one rejected the whole call. The
      // schedule runner treats that as a total failure and leaves every
      // camera in the batch at its old state — so one sick attendance host
      // silently kept detection pipelines running past their stop time.
      const [detectionResult, attendanceResult] = await Promise.allSettled([
        axios.post(detectionEndpoint, payload, {
          timeout: 45000,
          headers: {
            "Content-Type": "application/json",
            ...aiAuthHeaders(),
          },
        }),
        axios.post(attendanceEndpoint, payload, {
          timeout: 45000,
          headers: {
            "Content-Type": "application/json",
            ...aiAuthHeaders(),
          },
        }),
      ]);

      const failureDetail = (result) =>
        result?.reason?.response?.data || result?.reason?.message || "unknown error";

      if (detectionResult.status === "rejected") {
        logger.error(
          `Bulk ${enable ? "resume" : "stop"} failed on detection ` +
            `(${detectionEndpoint}): ${JSON.stringify(failureDetail(detectionResult))}`,
        );
      }
      if (attendanceResult.status === "rejected") {
        logger.error(
          `Bulk ${enable ? "resume" : "stop"} failed on attendance ` +
            `(${attendanceEndpoint}): ${JSON.stringify(failureDetail(attendanceResult))}`,
        );
      }

      // Both down means nothing changed, so surface it and let the caller
      // leave the stored state alone — the next tick retries.
      if (detectionResult.status === "rejected" && attendanceResult.status === "rejected") {
        throw detectionResult.reason;
      }

      const result = {
        detection: detectionResult.value?.data ?? null,
        attendance: attendanceResult.value?.data ?? null,
      };

      // Added ONLY on a partial failure, so the success shape is byte-identical
      // to before — callers that deep-equal or serialise this response keep
      // working, and the field's presence itself means something went wrong.
      if (detectionResult.status === "rejected") {
        result.partialFailure = "attendance-only";
      } else if (attendanceResult.status === "rejected") {
        result.partialFailure = "detection-only";
      }

      return result;
    } catch (error) {
      logger.error(
        `Error toggling cameras in bulk:`,
        error?.response?.data || error.message,
      );
      throw error;
    }
  }

  // attendance
  async registerChannel(channel, type, admin_id, requestOptions) {
    try {
      if (channel?.subscriptionPaused && channel?.detections?.faceAuthenticationSettings?.subscriptionPaused !== false) {
        throw new Error('Attendance is paused pending subscription recovery');
      }
      const nvr = await NVR.findById(channel?.nvrId);
      if (channel && type && admin_id && nvr) {
        // Zones come from the camera's linked faceAuthenticationSettings
        // detection setting when one exists; without one the start proceeds
        // with empty zones (whole-frame face authentication).
        const linkedFaceAuth = channel?.detections?.faceAuthenticationSettings?.id;
        const faceAuthSetting = linkedFaceAuth?.settings
          ? linkedFaceAuth // already populated
          : linkedFaceAuth
            ? await DetectionSetting.findById(linkedFaceAuth)
            : null;

        const cameraId = channel?._id?.toString();
        const zones =
          faceAuthSetting?.settings?.referencePoints?.[cameraId] || [];
        const zone_configs = faceAuthSetting?.settings?.zone_configs || [];

        // ! old
        // const uid = `${nvr?._id}-${channel?._id}`;
        // const rtspUrl = buildRTSPUrl(nvr, channel, "main");
        // const streamingPath = await getStreamingUrl(uid, rtspUrl);
        const streamingPath = await buildStreamingUrl(nvr, channel);
        const needsStreamHost = APP_ENV === "cloud" && streamingPath && !/^https?:\/\//i.test(streamingPath);
        const streamingUrl = needsStreamHost
          ? `${await resolveHost(nvr?.userId)}/${streamingPath}`
          : streamingPath;

        // ! new
        // const streamingUrl = `${nvr?.domain}${channel?.streamingPath}`;

        const payload = {
          camera_id: cameraId,
          nvr_id: channel?.nvrId?._id?.toString(),
          admin_id: admin_id?.toString(),
          stream_url: streamingUrl,
          camera_type: type,
          zones,
          zone_configs,
          camera_name: channel?.customName || channel?.name,
          pipeline_mode: "object_detection",
          detection_modes: ["face"],
        };

        const response = requestOptions
          ? await this.startDetection(payload, admin_id, requestOptions)
          : await this.startDetection(payload, admin_id);

        console.log("Channel registered successfully:", response);
        return response;
      }
    } catch (error) {
      logger.error("Error registering Python channel:", error.message);
      throw error;
    }
  }

  async handleDetectionStartStop(
    channel,
    admin_id,
    enable,
    type,
    zones,
    zone_configs,
    videoResolution,
    obstruction_threshold_sec,
    severity,
    confidence_thresholds = {},
    line_crossing_settings = {},
    vehicle_check_in_out_settings = {},
    detectionControlToken = null,
    requestOptions,
  ) {
    if (await Admin.exists({ _id: admin_id, 'detectionControlLock.expiresAt': { $gt: new Date() },
      'detectionControlLock.token': { $ne: detectionControlToken } })) {
      throw new Error('Another detection action is running. Please retry after it finishes.');
    }
    if (enable && channel?.subscriptionPaused && channel?.detections?.[type]?.subscriptionPaused !== false) {
      throw new Error('Detection is paused due to subscription expiry');
    }
            if (enable && channel?.detectionBulkPaused && type !== 'faceAuthenticationSettings' &&
        !channel.detectionBulkPauseExceptions?.includes(type)) {
      throw new Error('Resume all detections before starting a detector on a paused camera');
    }
    if (enable) {
      // ! old
      const nvr = await NVR.findById(channel?.nvrId?._id);
      if (!nvr) throw new Error("NVR not found");

      const detectionModes = DETECTION_MODES_MAP[type] || [];

      // const uid = `${nvr?._id}-${channel?._id}`;
      // const rtspUrl = buildRTSPUrl(nvr, channel, "main");
      // const streamingPath = await getStreamingUrl(uid, rtspUrl);
      const streamingPath = await buildStreamingUrl(nvr, channel);

      // stream_url MUST be absolute: DS fetches it directly, and a bare
      // "stream/<nvr>-<cam>/playlist.m3u8" is not fetchable from there. The old
      // check only prefixed the host when APP_ENV was "cloud", but every config
      // ships APP_ENV "local", so DS was handed a relative path on every start -
      // the pipeline came up, found nothing to read, and produced no detections.
      // Prefix whenever the path is not already absolute, whatever the env.
      const isAbsolute = /^https?:\/\//i.test(String(streamingPath || ""));
      const streamHost = String((await resolveHost(nvr?.userId)) || "").replace(/\/+$/, "");
      const streamingUrl = isAbsolute
        ? String(streamingPath)
        : `${streamHost}/${String(streamingPath || "").replace(/^\/+/, "")}`;

      // ! new
      // const streamingUrl = `${nvr?.domain}${channel?.streamingPath}`;

      // const payload = {
      //   camera_id: channel?._id?.toString(),
      //   nvr_id: channel?.nvrId?._id?.toString(),
      //   admin_id,
      //   stream_url: streamingUrl,
      //   camera_type: channel?.checkType || "",
      //   camera_name: channel?.customName || channel?.name,
      //   pipeline_mode: "object_detection",
      //   detection_modes: detectionModes,
      //   zones,
      //   videoResolution
      // };
      // return await this.startDetection(payload);
      const payload = {
        camera_id: channel?._id?.toString(),
        nvr_id: channel?.nvrId?._id?.toString(),
        admin_id,
        stream_url: streamingUrl,
        camera_type: channel?.checkType || "",
        camera_name: channel?.customName || channel?.name,
        pipeline_mode: "object_detection",
        detection_modes: detectionModes,
        zones,
        zone_configs,
        videoResolution,
        obstruction_threshold_sec,
        severity,
        confidence_thresholds,
        line_crossing_settings,
        vehicle_check_in_out_settings,
      };
      return requestOptions ? await this.startNewDetection(payload, requestOptions) : await this.startNewDetection(payload);
    } else {
      // return await this.stopDetection(channel?._id?.toString());
      // Pass the detector modes and the admin. Without the modes the payload
      // carries no `detectors` list and DS stops the WHOLE camera, killing
      // every other detection on it. Without the admin the request goes to
      // the global default host even when this admin has its own, so the
      // stop lands on a server that is not running the pipeline.
      return await this.stopNewDetection(
        channel?._id?.toString(),
        channel?.nvrId?._id?.toString(),
        DETECTION_MODES_MAP[type] || [],
        admin_id,
      );
    }
  }

  async startNewDetection(payload, requestOptions) {
    try {
      const {
        camera_id,
        nvr_id,
        admin_id,
        stream_url,
        detection_modes,
        zones,
        zone_configs,
        obstruction_threshold_sec,
        severity,
        confidence_thresholds = {},
        line_crossing_settings = {},
        vehicle_check_in_out_settings = {},
      } = payload;

      // 🔹 Convert detection_modes → detectors
      const detectors = [];

      if (detection_modes?.includes("personSittingOnCanDetectionSettings")) {
        detectors.push(personSittingOnCanDetectorPayload({ zones, zoneConfigs: zone_configs, settings: confidence_thresholds, severity }));
      }

      if (detection_modes?.includes("personPostureDetectionSettings")) {
        detectors.push(postureDetectorPayload({ zones, zoneConfigs: zone_configs, settings: confidence_thresholds, severity }));
      }
      if (detection_modes?.includes("personMovementSettings")) {
        detectors.push({ name: "personMovementSettings" });
      }
      if (detection_modes?.includes(PERSON_INTELLIGENCE)) {
        const polygons = trackingZones(zones);
        detectors.push({ name: PERSON_INTELLIGENCE, ...(polygons.length && { zones: polygons }) });
      }
      if (detection_modes?.includes(ANONYMOUS_TRACKING)) {
        const polygons = trackingZones(zones);
        detectors.push({ name: ANONYMOUS_TRACKING, ...(polygons.length && { zones: polygons }), ...trackingTheftOptions(confidence_thresholds, camera_id) });
      }

      if (detection_modes?.includes("cansStackDetectionSettings")) {
        detectors.push(cansStackDetectorPayload({ zoneConfigs: zone_configs, settings: confidence_thresholds, severity }));
      }

      if (["helmet", "vest"].some((mode) => detection_modes?.includes(mode))) {
        detectors.push(buildPpeDetector(zones, zone_configs, severity, confidence_thresholds));
      }

      if (detection_modes?.includes("crowd")) {
        detectors.push({
          name: "crowdDetectionSettings",
          zone_configs,
          zones: zones || [],
          severity,
        });
      }

      if (detection_modes?.includes("line_crossing")) {
        detectors.push({
          name: "lineCrossingSettings",
          zone_configs,
          line_coordinates: zones || [],
          severity,
          ...pickLineCrossingSettings(line_crossing_settings),
        });
      }

      if (detection_modes?.includes("vehicleCheckInOut")) {
        detectors.push({
          name: "vehicleCheckInOutSettings",
          zone_configs,
          zones: zones || [],
          severity,
          ...pickVehicleCheckInOutSettings(vehicle_check_in_out_settings),
        });
      }

      if (detection_modes?.includes("vehicles")) {
        detectors.push({
          name: "countVehiclesSettings",
          zone_configs,
          zones: zones || [],
          severity,
        });
      }

      if (detection_modes?.includes("countPersons")) {
        detectors.push({
          name: "countPersonsSettings",
          zone_configs,
          zones: zones || [],
          severity,
        });
        console.log(zones, 'detectors');

      }

      if (detection_modes?.includes("ANPR")) {
        detectors.push({
          name: "numberPlateDetectionSettings",
          zone_configs,
          // obstruction_threshold_sec: obstruction_threshold_sec,
          zones: zones || [],
          severity,
        });
      }

      if (detection_modes?.includes("vehicleType")) {
        detectors.push({
          name: "vehicleTypeDetectionSettings",
          zone_configs,
          obstruction_threshold_sec: obstruction_threshold_sec,
          zones: zones || [],
        });
      }

      if (detection_modes?.includes("intrusion")) {
        detectors.push({
          name: "zoneIntrusionSettings",
          zone_configs,
          zones: zones || [],
          severity,
        });
      }

      if (detection_modes?.includes("conveyor")) {
        detectors.push({
          name: "conveyorDetectionSettings",
          zone_configs,
          zones: zones || [],
          severity,
        });
      }

      if (detection_modes?.includes("crusher")) {
        detectors.push({
          name: "crusherDetectionSettings",
          zone_configs,
          zones: zones || [],
          severity,
        });
      }

      if (detection_modes?.includes("cylinder_stack")) {
        detectors.push(
          buildCylinderStackDetector(zones, severity, confidence_thresholds),
        );
      }

      if (detection_modes?.includes("water_spillage")) {
        detectors.push({
          name: "waterSpillageDetectionSettings",
          zone_configs,
          zones: zones || [],
          severity,
        });
      }

      if (detection_modes?.includes("personFallSickDetectionSettings")) {
        detectors.push(
          buildPersonFallSickDetector(severity, confidence_thresholds),
        );
      }

      if (detection_modes?.includes("fireSmokeDetectionSettings")) {
        detectors.push(
          buildFireSmokeDetector(
            zones,
            zone_configs,
            severity,
            confidence_thresholds,
          ),
        );
      }

      if (detection_modes?.includes("blurredCameraDetectionSettings")) {
        detectors.push(buildBlurredCameraDetector(severity, confidence_thresholds));
      }


      if (detection_modes?.includes("intrusion")) {
        detectors.push({
          name: "zoneIntrusionSettings",
          zone_configs,
          zones: zones || [],
        });
      }

      if (detection_modes?.includes("vehicleType")) {
        detectors.push({
          name: "vehicleTypeDetectionSettings",
          zone_configs,
          obstruction_threshold_sec: obstruction_threshold_sec,
          zones: zones || [],
        });
      }

      if (detection_modes?.includes("loitering")) {
        detectors.push({
          name: "loiteringDetectionSettings",
          zone_configs,
          obstruction_threshold_sec: obstruction_threshold_sec,
          zones: zones || [],
        });
      }

      if (detection_modes?.includes("vehicleObstruction")) {
        detectors.push({
          name: "vehicleObstructionSettings",
          zone_configs,
          obstruction_threshold_sec: obstruction_threshold_sec,
          zones: zones || [],
        });
      }

      if (detection_modes?.includes("unauthorizedParking")) {
        detectors.push({
          name: "unauthorizedParkingDetectionSettings",
          zone_configs,
          zones: zones || [],
          vehicle_threshold: confidence_thresholds.vehicle_threshold ?? 0.5,
          severity,
        });
      }
      if (detection_modes?.includes("tableOccupancySettings")) {

        detectors.push({
          name: "tableOccupancySettings",
          zone_configs,
          obstruction_threshold_sec: obstruction_threshold_sec,
          zones: zones || [],
        });
      }

      if (detection_modes?.includes("foodServicePPEDetection")) {
        detectors.push({
          name: "foodServicePPEDetectionSettings",
          zone_configs,
          zones: zones || [],
        });
      }

      if (detection_modes?.includes("desk_absence")) {
        detectors.push({
          name: "deskAbsenceDetectionSettings",
          zones: zones || [],
          zone_configs
        });
      }

      if (detection_modes?.includes("mobilePhoneDetection")) {
        detectors.push({
          name: "mobilePhoneDetectionSettings",
          zones: zones || [],
          zone_configs
        });
      }

      if (detection_modes?.includes("carModelDetection")) {
        detectors.push({
          name: "carModelDetectionSettings",
          zones: zones || [],
          zone_configs,
          // Stored on the setting as `company` (what the frontend sends); DS
          // calls it `car_company` on the wire, so the rename happens here and
          // nowhere else. `confidence_thresholds` is the whole settings object
          // on every call path, so nothing extra has to be plumbed through.
          // Left off the payload entirely when unset (undefined is dropped by
          // JSON.stringify) rather than sent as an empty string.
          car_company: confidence_thresholds?.company || undefined,
        });
      }

      if (detection_modes?.includes("guard_sleeping")) {
        detectors.push({
          name: "sleepActivitySettings",
          zones: zones || [],
          zone_configs,
          only_guard: confidence_thresholds?.only_guard !== false,
          person_threshold: confidence_thresholds?.person_threshold || 0.5,
          sleep_min_duration_sec: confidence_thresholds?.sleep_min_duration_sec || 30,
          sleep_posture_score: confidence_thresholds?.sleep_posture_score || 0.55,
          min_person_px_height: confidence_thresholds?.min_person_px_height || 60,
          severity,
        });
      }

      if (detection_modes?.includes("doorAccessSettings")) {
        detectors.push(buildDoorAccessDetector(zones, zone_configs, severity, confidence_thresholds));
      }

      if (detection_modes?.includes("door")) {
        detectors.push(buildDoorDetector(zones, zone_configs, severity, confidence_thresholds));
      }

      if (detection_modes?.includes("uniformDetectionSettings")) {
        detectors.push(buildUniformDetector(zones, zone_configs, severity ?? "moderate", confidence_thresholds, payload.videoResolution));
      }
      appendIndustrialDetectors(detectors, detection_modes?.filter(mode => mode !== "uniformDetectionSettings"), {
        zones,
        zone_configs,
        severity,
        stockSettings: confidence_thresholds,
      });

      // ❗️ Validation
      if (!detectors.length) {
        throw new Error("No configurations found");
      }

      // 🔹 New payload (ONLY required fields)
      const detectorsWithThresholds = detectors.map((detector) => ({
        ...detector,
        ...pickDetectorThresholds(detector.name, confidence_thresholds),
        ...(detector.name === "lineCrossingSettings"
          ? pickLineCrossingSettings(line_crossing_settings)
          : {}),
        ...(detector.name === "vehicleCheckInOutSettings"
          ? pickVehicleCheckInOutSettings(vehicle_check_in_out_settings)
          : {}),
      }));

      const newPayload = {
        camera_id,
        nvr_id,
        admin_id,
        detectors: detectorsWithThresholds,
      };
      // console.log('newPayload', JSON.stringify(newPayload, null, 2));

      // include stream_url only if present
      if (stream_url) {
        newPayload.stream_url = stream_url;
      }

      const { detectionUrl } = await resolveAdminEndpoints(admin_id);
      const response = await axios.post(`${detectionUrl}/stream`, newPayload, {
        timeout: 45000,
        headers: {
          "Content-Type": "application/json",
          ...aiAuthHeaders(),
        },
        ...requestOptions,
      });

      return assertDetectionServiceSuccess(response.data);
    } catch (error) {
      logger.error(
        "Error starting detection:",
        error?.response?.data || error.message,
      );
      throw withDsDetail(error);
    }
  }

  async updateNewDetection(payload) {
    try {
      const {
        camera_id,
        nvr_id,
        admin_id,
        stream_url,
        camera_type,
        camera_name,
        pipeline_mode,
        detection_modes,
        zones,
        zone_configs,
        videoResolution,
        obstruction_threshold_sec,
        severity,
        zone_name,
        confidence_thresholds = {},
        line_crossing_settings = {},
        vehicle_check_in_out_settings = {},
      } = payload;

      // 🔹 Convert detection_modes → detectors
      const detectors = [];

      if (detection_modes?.includes("personPostureDetectionSettings")) {
        detectors.push(postureDetectorPayload({ zones, zoneConfigs: zone_configs, settings: confidence_thresholds, severity }));
      }

      if (detection_modes?.includes("personMovementSettings")) {
        detectors.push({ name: "personMovementSettings" });
      }
      if (detection_modes?.includes(ANONYMOUS_TRACKING)) {
        detectors.push({ name: ANONYMOUS_TRACKING, zones: trackingZones(zones), ...trackingTheftOptions(confidence_thresholds, camera_id) });
      }

      if (["helmet", "vest"].some((mode) => detection_modes?.includes(mode))) {
        detectors.push(buildPpeDetector(zones, zone_configs, severity, confidence_thresholds));
      }

      if (detection_modes?.includes("crowd")) {
        detectors.push({
          name: "crowdDetectionSettings",
          zone_configs,
          zones: zones || [],
          severity,
        });
      }

      if (detection_modes?.includes("line_crossing")) {
        detectors.push({
          name: "lineCrossingSettings",
          zone_configs,
          line_coordinates: zones || [],
          severity,
          ...pickLineCrossingSettings(line_crossing_settings),
        });
      }

      if (detection_modes?.includes("vehicleCheckInOut")) {
        detectors.push({
          name: "vehicleCheckInOutSettings",
          zone_configs,
          zones: zones || [],
          severity,
          ...pickVehicleCheckInOutSettings(vehicle_check_in_out_settings),
        });
      }

      if (detection_modes?.includes("vehicles")) {
        detectors.push({
          name: "countVehiclesSettings",
          zone_configs,
          zones: zones || [],
          severity,
        });
      }

      if (detection_modes?.includes("countPersons")) {
        detectors.push({
          name: "countPersonsSettings",
          zone_configs,
          zones: zones || [],
          severity,
        });
      }

      if (detection_modes?.includes("vehicle_obstruction")) {
        detectors.push({
          name: "vehicleObstructionSettings",
          zone_configs,
          obstruction_threshold_sec: obstruction_threshold_sec,
          zones: zones || [],
        });
      }

      if (detection_modes?.includes("intrusion")) {
        detectors.push({
          name: "zoneIntrusionSettings",
          zone_configs,
          zones: zones || [],
          severity,
        });
      }

      if (detection_modes?.includes("conveyor")) {
        detectors.push({
          name: "conveyorDetectionSettings",
          zone_configs,
          zones: zones || [],
          severity,
        });
      }

      if (detection_modes?.includes("crusher")) {
        detectors.push({
          name: "crusherDetectionSettings",
          zone_configs,
          zones: zones || [],
          severity,
        });
      }

      if (detection_modes?.includes("cylinder_stack")) {
        detectors.push(
          buildCylinderStackDetector(zones, severity, confidence_thresholds),
        );
      }

      if (detection_modes?.includes("water_spillage")) {
        detectors.push({
          name: "waterSpillageDetectionSettings",
          zone_configs,
          zones: zones || [],
          severity,
        });
      }


      if (detection_modes?.includes("personFallSickDetectionSettings")) {
        detectors.push(
          buildPersonFallSickDetector(severity, confidence_thresholds),
        );
      }

      if (detection_modes?.includes("fireSmokeDetectionSettings")) {
        detectors.push(
          buildFireSmokeDetector(
            zones,
            zone_configs,
            severity,
            confidence_thresholds,
          ),
        );
      }


      if (detection_modes?.includes("blurredCameraDetectionSettings")) {
        detectors.push(buildBlurredCameraDetector(severity, confidence_thresholds));
      }

      if (detection_modes?.includes("vehicleType")) {
        detectors.push({
          name: "vehicleTypeDetectionSettings",
          zone_configs,
          obstruction_threshold_sec: obstruction_threshold_sec,
          zones: zones || [],
        });
      }

      if (detection_modes?.includes("loitering")) {
        detectors.push({
          name: "loiteringDetectionSettings",
          zone_configs,
          obstruction_threshold_sec: obstruction_threshold_sec,
          zones: zones || [],
        });
      }
      if (detection_modes?.includes("vehicleObstruction")) {
        detectors.push({
          name: "vehicleObstructionSettings",
          zone_configs,
          obstruction_threshold_sec: obstruction_threshold_sec,
          zones: zones || [],
        });
      }

      if (detection_modes?.includes("unauthorizedParking")) {
        detectors.push({
          name: "unauthorizedParkingDetectionSettings",
          zone_configs,
          zones: zones || [],
          vehicle_threshold: confidence_thresholds.vehicle_threshold ?? 0.5,
          severity,
        });
      }
      if (detection_modes?.includes("tableOccupancySettings")) {
        detectors.push({
          name: "tableOccupancySettings",
          zone_configs,
          obstruction_threshold_sec: obstruction_threshold_sec,
          zones: zones || [],
        });
      }

      if (detection_modes?.includes("desk_absence")) {
        detectors.push({
          name: "deskAbsenceDetection",
          zones: zones || [],
          zone_configs,
        });
      }

      if (detection_modes?.includes("mobilePhoneDetection")) {
        detectors.push({
          name: "mobilePhoneDetectionSettings",
          zones: zones || [],
          zone_name,
          zone_configs,
        });
      }

      if (detection_modes?.includes("carModelDetection")) {
        detectors.push({
          name: "carModelDetectionSettings",
          zones: zones || [],
          zone_configs,
          // Stored on the setting as `company` (what the frontend sends); DS
          // calls it `car_company` on the wire, so the rename happens here and
          // nowhere else. `confidence_thresholds` is the whole settings object
          // on every call path, so nothing extra has to be plumbed through.
          // Left off the payload entirely when unset (undefined is dropped by
          // JSON.stringify) rather than sent as an empty string.
          car_company: confidence_thresholds?.company || undefined,
        });
      }

      if (detection_modes?.includes("doorAccessSettings")) {
        detectors.push(buildDoorAccessDetector(zones, zone_configs, severity, confidence_thresholds));
      }

      if (detection_modes?.includes("door")) {
        detectors.push(buildDoorDetector(zones, zone_configs, severity, confidence_thresholds));
      }

      if (detection_modes?.includes("uniformDetectionSettings")) {
        detectors.push(buildUniformDetector(zones, zone_configs, severity ?? "moderate", confidence_thresholds, payload.videoResolution));
      }
      appendIndustrialDetectors(detectors, detection_modes?.filter(mode => mode !== "uniformDetectionSettings"), {
        zones,
        zone_configs,
        severity,
        stockSettings: confidence_thresholds,
      });

      // ❗️ Validation
      if (!detectors.length) {
        throw new Error("No configurations found");
      }

      // 🔹 New payload (ONLY required fields)
      const detectorsWithThresholds = detectors.map((detector) => ({
        ...detector,
        ...pickDetectorThresholds(detector.name, confidence_thresholds),
        ...(detector.name === "lineCrossingSettings"
          ? pickLineCrossingSettings(line_crossing_settings)
          : {}),
        ...(detector.name === "vehicleCheckInOutSettings"
          ? pickVehicleCheckInOutSettings(vehicle_check_in_out_settings)
          : {}),
      }));

      const trackingOnly = detectors.length === 1 && detectors[0].name === ANONYMOUS_TRACKING;
      const newPayload = {
        camera_id,
        nvr_id,
        ...((!trackingOnly || detectors[0].theft_role !== undefined) && { admin_id }),
        detectors: detectorsWithThresholds,
      };

      // include stream_url only if present
      if (stream_url && !trackingOnly) {
        newPayload.stream_url = stream_url;
      }
      const doorAccessUpdate = detectors.some(detector => detector.name === "doorAccessSettings");
      const pitBarricadeUpdate = detectors.some(detector => detector.name === PIT_BARRICADE_SETTING);
      if (!doorAccessUpdate && !pitBarricadeUpdate) console.log(JSON.stringify(newPayload));
      const { detectionUrl } = await resolveAdminEndpoints(admin_id);
      const response = await axios.post(
        `${detectionUrl}/detectors/update`,
        newPayload,
        {
          headers: {
            "Content-Type": "application/json",
            ...aiAuthHeaders(),
          },
        },
      );

      return trackingOnly || doorAccessUpdate || pitBarricadeUpdate ? assertDetectionServiceSuccess(response.data) : response.data;
    } catch (error) {
      logger.error(
        "Error updating detection:",
        error?.response?.data || error.message,
      );
      throw withDsDetail(error);
    }
  }

  async resetDetectionConfidence(payload) {
    try {
      const { camera_id, nvr_id, admin_id, detectors } = payload;
      const { detectionUrl } = await resolveAdminEndpoints(admin_id);
      const response = await axios.post(
        `${detectionUrl}/detectors/reset-confidence`,
        {
          camera_id,
          nvr_id,
          detectors,
        },
        {
          headers: {
            "Content-Type": "application/json",
            ...aiAuthHeaders(),
          },
        },
      );

      return response.data;
    } catch (error) {
      logger.error(
        "Error resetting detection confidence:",
        error?.response?.data || error.message,
      );
      throw error;
    }
  }

  async handleDetectionUpdate(
    channel,
    admin_id,
    type,
    zones,
    videoResolution,
    zone_configs,
    obstruction_threshold_sec,
    severity,
    zoneName,
    confidence_thresholds = {},
    line_crossing_settings = {},
    // Declared because every caller passes it in this position. Unused here --
    // the DS payload carries thresholds via confidence_thresholds -- but naming
    // it stops the next parameter from silently capturing it.
    mobile_phone_confidence = {},
    vehicle_check_in_out_settings = {},
  ) {
    if (type === PERSON_INTELLIGENCE) {
      return this.handleDetectionStartStop(channel, admin_id, true, type, zones, zone_configs, videoResolution,
        obstruction_threshold_sec, severity, confidence_thresholds, line_crossing_settings, vehicle_check_in_out_settings);
    }
    if (type === ANONYMOUS_TRACKING) {
      return this.updateNewDetection({
        camera_id: channel?._id?.toString(),
        nvr_id: channel?.nvrId?._id?.toString(),
        admin_id,
        detection_modes: [type],
        zones,
        confidence_thresholds,
      });
    }
    const nvr = await NVR.findById(channel?.nvrId?._id);
    if (!nvr) throw new Error("NVR not found");

    const detectionModes = DETECTION_MODES_MAP[type] || [];

    const streamingPath = await buildStreamingUrl(nvr, channel);
    const streamingUrl =
      APP_ENV === "cloud" ? `${await resolveHost(nvr?.userId)}/${streamingPath}` : streamingPath;

    const payload = {
      camera_id: channel?._id?.toString(),
      nvr_id: channel?.nvrId?._id?.toString(),
      admin_id,
      stream_url: streamingUrl,
      camera_type: channel?.checkType || "",
      camera_name: channel?.customName || channel?.name,
      pipeline_mode: "object_detection",
      detection_modes: detectionModes,
      zones,
      zone_configs,
      videoResolution,
      obstruction_threshold_sec,
      severity,
      zoneName,
      confidence_thresholds,
      line_crossing_settings,
      vehicle_check_in_out_settings,
    };
    try {
      return await this.updateNewDetection(payload);
    } catch (error) {
      // Door contract: DS answers 400 to an update when door detection isn't
      // running on the camera; the fix it asks for is POST /stream.
      if (type !== "doorDetectionSettings" || error?.response?.status !== 400) throw error;
      return await this.handleDetectionStartStop(
        channel, admin_id, true, type, zones, zone_configs, videoResolution,
        obstruction_threshold_sec, severity, confidence_thresholds, line_crossing_settings,
        vehicle_check_in_out_settings,
      );
    }
  }

  /**
   * Which detectors DS is ACTUALLY running on a camera right now.
   *
   * Read-only. Our stored `enabled` flag is only the last state we believe we
   * set; when a start silently failed, that flag says running while DS has
   * nothing — and because the runner is idempotent against its own flag, it
   * never retries. Asking DS is the only way out of that.
   *
   * Returns null (not an empty list) when the state cannot be determined, so
   * callers can tell "DS says nothing is running" from "DS did not answer"
   * and avoid acting on a failed probe.
   */
  async getCameraActiveLogics(camera_id, admin_id) {
    try {
      const { detectionUrl } = await resolveAdminEndpoints(admin_id);
      const response = await axios.get(
        `${detectionUrl}/stream/${camera_id}/status`,
        { timeout: 8000, headers: aiAuthHeaders() },
      );
      const logics = response?.data?.active_logics;
      return Array.isArray(logics) ? logics : null;
    } catch (error) {
      // 404 is a definite answer: DS has no pipeline for this camera at all.
      if (error?.response?.status === 404) return [];
      logger.error(
        `Could not read DS status for camera ${camera_id}: ` +
          `${error?.response?.data ? JSON.stringify(error.response.data) : error?.message}`,
      );
      return null;
    }
  }

  /**
   * Fetch the detector names DS actually accepts.
   *
   * DS is a FastAPI app that has never disabled `openapi_url`, so its full
   * schema — including the `DetectionLogic` enum that every detector name is
   * validated against — is already served at /openapi.json. That is the
   * authoritative list, live, with no work required on the DS side.
   *
   * A purpose-built catalog endpoint is tried first in case DS ever adds one
   * (path configurable via `detection.detectorCatalogPath`); OpenAPI is the
   * fallback that works today. Returns null when neither answers, so callers
   * can tell "DS said nothing" from "DS returned an empty list".
   */
  async fetchDsDetectorNames(admin_id) {
    const { detectionUrl } = await resolveAdminEndpoints(admin_id);

    const catalogPath = config.has("detection.detectorCatalogPath")
      ? config.get("detection.detectorCatalogPath")
      : "/detectors";

    // 1. A dedicated catalog endpoint, if DS ever grows one.
    try {
      const { data } = await axios.get(`${detectionUrl}${catalogPath}`, { timeout: 8000, headers: aiAuthHeaders() });
      const list = Array.isArray(data) ? data : data?.detectors;
      if (Array.isArray(list) && list.length) {
        return {
          source: catalogPath,
          names: list.map((e) => (typeof e === "string" ? e : e?.name)).filter(Boolean),
        };
      }
    } catch {
      // Expected — DS exposes no such endpoint today.
    }

    // 2. OpenAPI. The enum lives at components.schemas.DetectionLogic.enum.
    try {
      const { data } = await axios.get(`${detectionUrl}/openapi.json`, { timeout: 8000, headers: aiAuthHeaders() });
      const names = data?.components?.schemas?.DetectionLogic?.enum;
      if (Array.isArray(names) && names.length) {
        return { source: "/openapi.json", names };
      }
      logger.debug("[DS] openapi.json carried no DetectionLogic enum");
    } catch (error) {
      logger.debug(
        `[DS] openapi.json unavailable: ${error?.response?.status || error.message}`,
      );
    }

    return null;
  }

  /**
   * Reconcile DS_DETECTOR_BY_MODE against what DS accepts, so a name we send
   * that DS does not know is caught here instead of silently failing request
   * validation later, and so modes with no DS detector at all are reported.
   *
   * Never throws — it runs on boot and from the superadmin's Sync button.
   */
  async syncDsDetectorNames(admin_id) {
    const fetched = await this.fetchDsDetectorNames(admin_id);
    if (!fetched) {
      logger.debug("[DS] detector names unavailable — skipping reconciliation");
      return null;
    }

    const known = new Set(fetched.names);
    const ours = new Set(Object.values(DS_DETECTOR_BY_MODE).filter(Boolean));

    const weSendButDsRejects = [...ours].filter((name) => !known.has(name));
    const dsHasButWeNeverSend = [...known].filter((name) => !ours.has(name));
    // Modes with no DS name on our side. If DS also offers nothing spare, the
    // detector genuinely does not exist there — it is not a mapping oversight.
    const stillUnnamed = Object.entries(DS_DETECTOR_BY_MODE)
      .filter(([, name]) => !name)
      .map(([mode]) => mode);

    if (weSendButDsRejects.length) {
      logger.error(
        `[DS] names DS does not recognise: ${weSendButDsRejects.join(", ")} — ` +
          `those calls will fail validation. Fix DS_DETECTOR_BY_MODE.`,
      );
    }
    if (stillUnnamed.length) {
      logger.warn(
        `[DS] modes with no detector: ${stillUnnamed.join(", ")}. ` +
          (dsHasButWeNeverSend.length
            ? `DS offers unused: ${dsHasButWeNeverSend.join(", ")}.`
            : `DS offers nothing unused — it does not implement these.`),
      );
    }
    if (!weSendButDsRejects.length && !stillUnnamed.length) {
      logger.info(`[DS] detector names reconciled via ${fetched.source} — ${ours.size} in sync`);
    }

    return {
      source: fetched.source,
      dsNames: [...known],
      weSendButDsRejects,
      dsHasButWeNeverSend,
      stillUnnamed,
    };
  }

  async stopNewDetection(camera_id, nvr_id, detectionModes = [], admin_id) {
    try {
      // 🔹 Convert detectionModes → detectors (names expected by DS).
      // Sourced from DS_DETECTOR_BY_MODE so start and stop cannot drift apart,
      // and so adopting a name DS adds is a one-line data change.
      const { detectors, unmapped } = dsDetectorsForModes(detectionModes);

      if (unmapped.length) {
        logger.warn(
          `[DS] no detector name for mode(s) [${unmapped.join(", ")}] — ` +
            `see DS_DETECTOR_BY_MODE`,
        );
      }

      // 🔹 Build payload
      const payload = {
        camera_id,
        nvr_id,
      };

      // 👉 Only add detectors if you want partial stop
      if (detectors.length) {
        payload.detectors = detectors;
      } else if (detectionModes?.length) {
        // Modes were supplied but none resolved to a DS name, so `detectors` is
        // empty — and an empty list means "stop the WHOLE camera", killing every
        // other detection running on it.
        //
        // That is a caller asking to stop ONE detector and silently taking the
        // camera down instead. Fail loudly: not stopping one engine is far less
        // damaging than stopping five the client is still licensed for, and both
        // callers (toggleDetection, revokeDetectionEverywhere) record the
        // failure while still persisting the intended state.
        //
        // Fix by filling the name into DS_DETECTOR_BY_MODE once DS supplies it.
        throw new Error(
          `No DS detector mapping for detection_modes [${detectionModes.join(", ")}] — ` +
            `refusing to send a camera-wide stop for camera ${camera_id}. ` +
            `Add the name to DS_DETECTOR_BY_MODE.`,
        );
      }

      // Per-admin endpoint, matching startNewDetection. Using the global
      // config default here meant an admin with a custom detectionUrl had its
      // detections started on one host and stopped on another — so they never
      // actually stopped.
      const { detectionUrl } = await resolveAdminEndpoints(admin_id);

      const response = await axios.post(
        `${detectionUrl}/stream/stop`,
        payload,
        {
          timeout: 45000,
          headers: {
            "Content-Type": "application/json",
            ...aiAuthHeaders(),
          },
        },
      );
      return assertDetectionServiceSuccess(response.data);
    } catch (error) {
      logger.error(
        "Error stopping detection:",
        error?.response?.data || error.message,
      );
      throw error;
    }
  }

  // Submit an uploaded demo clip to the video-process service. source_url in
  // the payload must already be absolute — the service fetches it directly.
  async processVideoJob(payload) {
    try {
      const base = (
        config.has("PythonService.videoProcessUrl")
          ? config.get("PythonService.videoProcessUrl")
          : "https://meet-greet-video-process.videoraiq.com"
      ).replace(/\/+$/, "");
      const response = await axios.post(`${base}/video-process/jobs`, payload, {
        headers: { "Content-Type": "application/json" },
      });
      return response.data;
    } catch (error) {
      logger.error(
        "Error submitting video-process job:",
        error?.response?.data || error.message,
      );
      throw error;
    }
  }

  // to start detections
  async startDetection(payload, adminId, requestOptions) {
    try {
      const { attendanceUrl } = await resolveAdminEndpoints(adminId);
      const response = await axios.post(
        `${attendanceUrl}/api/v1/cameras/start`,
        payload,
        {
          headers: {
            "Content-Type": "application/json",
            ...aiAuthHeaders(),
          },
          ...requestOptions,
        },
      );
      return response.data;
    } catch (error) {
      logger.error("Error starting Python detection:", error.message);
      throw error;
    }
  }
  async stopDetection(camera_id, adminId) {
    try {
      const payload = {
        camera_id,
        force: true,
      };
      const { attendanceUrl } = await resolveAdminEndpoints(adminId);
      const response = await axios.post(
        `${attendanceUrl}/api/v1/cameras/stop`,
        payload,
        {
          headers: {
            "Content-Type": "application/json",
            ...aiAuthHeaders(),
          },
        },
      );

      return response.data;
    } catch (error) {
      logger.error("Error stopping Python detection:", error.message);
      throw error;
    }
  }

  async deregisterChannel(channel) {
    try {
    } catch (error) {
      logger.error("Error deregistering Python channel:", error);
    }
  }
  async checkChannelHealth(channel) {
    try {
    } catch (error) {
      logger.error("Error checking Python channel health:", error);
    }
  }
}

export default new PythonService();
