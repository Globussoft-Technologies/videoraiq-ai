import { PIT_BARRICADE_SETTING } from "../../../constants/pitBarricadeDetection.js";
import Joi from "joi";
import { CASH_MOVEMENT_SETTING, CASH_ZONE_ROLES } from '../../../constants/cashMovement.js';
import { EMOTION_ALERT_GROUPS } from "../../../constants/emotionDetection.js";
import { validateUniformSettings } from "../../../services/uniformDetection.js";
import { HYGIENE_CATEGORIES } from "../../../constants/hygieneDetection.js";
import { normalizeStockSettingMode, POSTURE_SEAT_TARGETS, PPE_REQUIRED_ITEMS, STEEL_STACK_STOCK_SETTING_MODE, STOCK_SETTING_MODES } from "../../../constants/detectionTypes.js";
import {
  WEEKDAYS as weekdays,
  findScheduleConflict,
  hasAnyWindow,
  isValidTimezone,
} from "../../../utils/scheduleWindows.js";

/**
 * Window rules now live in utils/scheduleWindows.js, shared with the runtime
 * evaluator (services/detectionSchedule.resolver.js) and re-exported to the
 * NVR-level global schedule. Keeping one implementation is what guarantees a
 * schedule cannot pass validation under one set of rules and then be evaluated
 * under another - the exact way an overnight range used to be accepted by the
 * UI and silently ignored by the scheduler.
 *
 * What changed for callers: a window whose end is before its start is no longer
 * an error, it is an overnight range (22:00 -> 08:00 = "until 08:00 tomorrow").
 * start === end stays rejected, so nobody gets a 24-hour window by accident.
 * Overlap detection now accounts for the minutes an overnight range occupies on
 * the following day. Normal same-day windows validate exactly as before,
 * touching boundaries included.
 */
const validateScheduleWindows = (value, helpers) => {
  if (value.mode !== "custom") return value;

  const days = value.days || {};

  if (!hasAnyWindow(days)) {
    return helpers.message("Custom schedule must include at least one time window");
  }

  const conflict = findScheduleConflict(days);
  if (conflict) return helpers.message(conflict.message);

  return value;
};

/**
 * A zone the runtime cannot resolve must not reach storage: the one-minute
 * schedule runner projects every schedule through Intl, which throws a
 * RangeError on an unknown zone. Probing the runtime (rather than matching a
 * hardcoded list) accepts the same aliases admin.service.js updateTimezone
 * does, so "Asia/Calcutta" keeps working wherever the ICU build knows it.
 */
const ianaTimezone = (value, helpers) =>
  isValidTimezone(value)
    ? value
    : helpers.message(`${value} is not a valid IANA timezone`);

const timeWindowSchema = Joi.object({
  start: Joi.string()
    .pattern(/^([01]\d|2[0-3]):[0-5]\d$/)
    .required(),
  end: Joi.string()
    .pattern(/^([01]\d|2[0-3]):[0-5]\d$/)
    .required(),
});

const daysSchema = Joi.object(
  weekdays.reduce((schema, day) => {
    schema[day] = Joi.array().items(timeWindowSchema).default([]);
    return schema;
  }, {}),
).default({});

// Exported so the NVR-level global schedule validates by exactly the same
// rules as a camera schedule (HH:mm, no overlaps, at least one window in
// custom mode) instead of a second, drifting copy.
export const scheduleSchema = Joi.object({
  mode: Joi.string().valid("always", "custom").required(),
  timezone: Joi.when("mode", {
    is: "custom",
    // .allow(null, "") short-circuits Joi's rule chain, so in "always" mode an
    // absent zone still skips the probe below - only a real string is checked.
    then: Joi.string().trim().required().custom(ianaTimezone),
    otherwise: Joi.string().trim().allow(null, "").optional().custom(ianaTimezone),
  }),
  days: Joi.when("mode", {
    is: "custom",
    then: daysSchema.required(),
    otherwise: daysSchema.optional(),
  }),
}).custom(validateScheduleWindows);

const thresholdFieldsBySettingType = {
  personTrackingNoFaceAuthSettings: ["person_threshold"],
  personTrackingIntelligenceSettings: ["person_threshold"],
  uniformDetectionSettings: ["person_threshold", "uniform_confidence"],
  personalProtectiveEquipmentSettings: [
    "person_threshold",
    "vest_threshold",
    "helmet_threshold",
  ],
  foodServicePPEDetectionSettings: [
    "person_threshold",
    "emp_floor",
    "glove_floor",
    "apron_floor",
  ],
  crowdDetectionSettings: ["person_threshold"],
  lineCrossingSettings: ["person_threshold"],
  countPersonsSettings: ["person_threshold"],
  personFallSickDetectionSettings: ["person_threshold"],
  unauthorizedAccessSettings: ["person_threshold"],
  deskAbsenceSettings: ["person_threshold"],
  tableOccupancyDetectionSettings: ["person_threshold"],
  loiteringDetectionSettings: ["person_threshold"],
  countVehiclesSettings: ["vehicle_threshold"],
  vehicleObstructionSettings: ["vehicle_threshold"],
  vehicleTypeDetectionSettings: ["vehicle_threshold", "forklift_threshold"],
  vehicleDetectionSettings: ["plate_confidence", "ocr_min_confidence"],
  unauthorizedParkingDetectionSettings: ["vehicle_threshold"],
  mobilePhoneDetectionSettings: ["mobile_phone_confidence"],
  cylinderDetectionSettings: ["cylinder_confidence", "cylinder_iou"],
};

const thresholdFieldNames = new Set(
  Object.values(thresholdFieldsBySettingType).flat(),
);

const detectorThresholdAliasesBySettingType = {
  foodServicePPEDetectionSettings: ["foodServicePPEDetection"],
  unauthorizedAccessSettings: ["zoneIntrusionSettings"],
  deskAbsenceSettings: ["deskAbsenceDetection"],
  tableOccupancyDetectionSettings: ["tableOccupancySettings"],
  vehicleDetectionSettings: ["numberPlateDetectionSettings"],
};

const lineCrossingCountModes = new Set(["entry", "exit", "all"]);

class DetectionSettingsValidation {
  validateNewDetectorSettings(settingType, settings = {}) {
    if (settingType !== "personalProtectiveEquipmentSettings" &&
      (settings?.required_alternatives !== undefined || (Array.isArray(settings?.zone_configs) &&
        settings.zone_configs.some(zone => zone?.required_alternatives !== undefined)))) {
      return { error: new Error("PPE alternatives are only supported for PPE detection.") };
    }
    if (settingType === PIT_BARRICADE_SETTING) {
      const fields = {
        pit_interval_sec: Joi.number().integer().min(1),
        pit_min_confidence: Joi.number().min(0).max(1),
        trigger_notification: Joi.boolean(),
      };
      return Joi.object({
        ...fields,
        zone_name: Joi.string().trim(),
        zone_configs: Joi.array().items(Joi.object({
          ...fields,
          name: Joi.string().trim().required(),
        }).unknown(true)),
      }).unknown(true).validate(settings, { convert: false });
    }
    if (settingType === "personTrackingNoFaceAuthSettings" || settingType === "personTrackingIntelligenceSettings") {
      const point = Joi.array().items(Joi.number().min(0)).length(2);
      const polygon = Joi.array().items(point).min(3);
      const theftOptions = {
        theft_role: Joi.string().valid("off", "billing", "store"),
        severity: Joi.string().valid("low", "moderate", "high"),
        trigger_notification: Joi.boolean(),
      };
      return Joi.object({
        ...theftOptions,
        theftByCamera: Joi.object().pattern(/^[\da-f]{24}$/i, Joi.object(theftOptions)),
        referencePoints: Joi.object().pattern(/^[\da-f]{24}$/i, Joi.array().items(polygon)),
      }).unknown(true).validate(settings, { convert: false });
    }
    if (settingType === CASH_MOVEMENT_SETTING) {
      return Joi.object({
        zone_configs: Joi.array().items(Joi.object({
          name: Joi.string().trim().required(),
          zone_role: Joi.string().valid(...CASH_ZONE_ROLES).required(),
        }).unknown(true)).unique((a, b) => a.name.toLowerCase() === b.name.toLowerCase()),
        report_uncertain: Joi.boolean(),
        counting_min_sec: Joi.number().min(0),
        trigger_notification: Joi.boolean(),
      }).unknown(true).custom((value, helpers) => {
        for (const points of Object.values(value.referencePoints || {})) {
          if (!Array.isArray(points) || !points.length) continue;
          const zoneCount = Array.isArray(points[0]?.[0]) ? points.length : 1;
          if (value.zone_configs?.length !== zoneCount) {
            return helpers.message('Each Cash Movement zone must have a name and role.');
          }
        }
        return value;
      }).validate(settings, { convert: false });
    }
    if (settingType === "personalProtectiveEquipmentSettings") {
      const ppeItems = Joi.array().items(Joi.string().valid(...PPE_REQUIRED_ITEMS)).unique();
      const ppeFields = { required_items: ppeItems.min(1), required_alternatives: ppeItems };
      return Joi.object({
        ...ppeFields,
        zone_configs: Joi.array().items(Joi.object(ppeFields).unknown(true)),
      }).unknown(true).custom((value, helpers) => {
        const zones = value.zone_configs ?? [];
        const required = value.required_items ?? ["helmet", "vest"];
        const alternatives = value.required_alternatives ?? [];
        const overlaps = (items, choices) => choices.some(item => items.includes(item));
        if (overlaps(required, alternatives) || zones.some(zone =>
          overlaps(zone.required_items ?? required, zone.required_alternatives ?? alternatives))) {
          return helpers.message("Required PPE items and alternatives must be different.");
        }
        if (zones.some(zone => zone.required_alternatives !== undefined)) {
          const polygons = value.zones === undefined ? Object.values(value.referencePoints ?? {}) : [value.zones];
          if ((value.zones !== undefined || value.referencePoints !== undefined) &&
            (!polygons.length || polygons.some(points =>
              (Array.isArray(points?.[0]?.[0]) ? points.length : Number(Boolean(points?.length))) !== zones.length))) {
            return helpers.message("PPE alternatives require one configuration per zone polygon.");
          }
        }
        return value;
      }).validate(settings, { convert: false });
    }
    if (settingType === "loadingUnloadingStockCountingSettings") {
      return Joi.object({
        settingMode: Joi.string().valid(...STOCK_SETTING_MODES).allow(null),
        zone_configs: Joi.when("settingMode", {
          is: Joi.valid(STEEL_STACK_STOCK_SETTING_MODE).required(),
          then: Joi.array().items(Joi.object({
            name: Joi.string().trim().required(),
            stack_limit: Joi.number().integer().min(0).required(),
          }).unknown(true)).required(),
        }),
      }).unknown(true).validate({ ...settings, settingMode: normalizeStockSettingMode(settings.settingMode) }, { convert: false });
    }
    if (settingType === 'personSittingOnCanDetectionSettings') {
      return Joi.object({
        zone_name: Joi.string().trim().allow(''),
        trigger_notification: Joi.boolean(),
        levelOfImportance: Joi.string().valid('low', 'moderate', 'high'),
      }).unknown(true).validate(settings, { convert: false });
    }
    if (settingType === 'suspendedLoadSettings') {
      const point = Joi.array().ordered(Joi.number().min(0).required(), Joi.number().min(0).required()).length(2);
      return Joi.object({
        referencePoints: Joi.object().pattern(Joi.string(), Joi.array().items(Joi.array().items(point).min(3)).min(1)).min(1).required(),
        zone_configs: Joi.array().items(Joi.object({ name: Joi.string().trim().required() }).unknown(true)).min(1).required(),
        trigger_notification: Joi.boolean(),
        levelOfImportance: Joi.string().valid('low', 'moderate', 'high'),
      }).unknown(true).custom((value, helpers) => {
        if (Object.values(value.referencePoints).some(zones => zones.length !== value.zone_configs.length)) return helpers.message('Each crane area needs a polygon and a name.');
        return value;
      }).validate(settings, { convert: false });
    }
    if (settingType === 'personPostureDetectionSettings') {
      const seatTargets = Joi.array().items(Joi.string().valid(...POSTURE_SEAT_TARGETS)).unique();
      return Joi.object({
        trigger_on: Joi.string().valid('sitting', 'standing', 'both'),
        seat_targets: seatTargets,
        zone_configs: Joi.array().items(Joi.object({ seat_targets: seatTargets }).unknown(true)),
        trigger_notification: Joi.boolean(),
        zone_name: Joi.string().trim().allow(''),
      }).unknown(true).validate(settings, { convert: false });
    }
    if (settingType === 'cansStackDetectionSettings') {
      return Joi.object({
        layers: Joi.number().integer().min(1),
        trigger_notification: Joi.boolean(),
        zone_name: Joi.string().trim().allow(''),
      }).unknown(true).validate(settings, { convert: false });
    }
    return { error: null };
  }
  validateGenderAgeSettings(settingType, settings = {}) {
    if (settingType !== "genderAgeDetectionSettings") return { error: null };
    const normalized = Array.isArray(settings?.zone_configs) ? {
      ...settings,
      zone_configs: settings.zone_configs.map(zone => typeof zone?.name === "string"
        ? { ...zone, name: zone.name.trim() }
        : zone),
    } : settings;
    return Joi.object({
      target_gender: Joi.string().valid("Male", "Female", "both"),
      gender_confidence_threshold: Joi.number().min(0).max(1),
      gender_age_min_confirmation_frames: Joi.number().integer().min(1),
      face_crop_padding: Joi.number().min(0).max(1),
      trigger_notification: Joi.boolean(),
      zone_configs: Joi.array().items(Joi.object({
        name: Joi.string().trim().required(),
        target_gender: Joi.string().valid("Male", "Female", "both"),
      }).unknown(true)),
    }).unknown(true).validate(normalized, { convert: false });
  }

  validateEmotionSettings(settingType, settings = {}) {
    if (settingType !== "emotionDetectionSettings") return { error: null };
    return Joi.object({
      emotion_confidence_threshold: Joi.number().min(0).max(1),
      emotion_threshold: Joi.number().min(0).max(1),
      zone_configs: Joi.array().items(Joi.object({
        emotion_alert_groups: Joi.array().items(Joi.string().valid(...EMOTION_ALERT_GROUPS)).min(1).unique().required(),
      }).unknown(true)),
    }).unknown(true).validate(settings, { convert: false });
  }

  validateUniformSettings(settingType, settings, requireZones = false) {
    return validateUniformSettings(settingType, settings, requireZones);
  }

  validateHygieneSettings(settingType, settings = {}) {
    if (settingType !== "hygieneSanitationFoodSafetyDetectionSettings") return { error: null };
    const fields = {
      hygiene_categories: Joi.array().items(Joi.string().valid(...HYGIENE_CATEGORIES)).min(1).unique(),
      hygiene_interval_sec: Joi.number().min(60).max(3600),
      hygiene_min_confidence: Joi.number().min(0.5).max(1),
      hygiene_cooldown_sec: Joi.number().min(0).max(86400),
    };
    return Joi.object({
      ...fields,
      trigger_notification: Joi.boolean(),
      zone_configs: Joi.array().items(Joi.object(fields).unknown(true)),
    }).unknown(true).validate(settings, { convert: false });
  }

  validateLightingSettings(settingType, settings = {}) {
    if (settingType !== "lightingVisibilitySiteConditionsDetectionSettings") return { error: null };
    const fields = {
      lighting_categories: Joi.array().items(Joi.string().valid("lowVisibility", "roadSurfaceDamage", "weatherSiteHazard")).min(1).unique(),
      lighting_interval_sec: Joi.number().min(600).max(86400),
      lighting_min_confidence: Joi.number().min(0.5).max(1),
      lighting_cooldown_sec: Joi.number().min(0).max(86400),
    };
    return Joi.object({
      ...fields,
      zone_name: Joi.string().trim(),
      trigger_notification: Joi.boolean(),
      zone_configs: Joi.array().items(Joi.object(fields).unknown(true)),
    }).unknown(true).validate(settings, { convert: false });
  }

  createDetectionSettingsValidation(body) {
    const schema = Joi.object().keys({
      name: Joi.string().required(),
      settingType: Joi.string().required(),
      channelId: Joi.array().required(),
      NVRId: Joi.string().required(),
      enabled: Joi.boolean().required(),
      settings: Joi.object().required(),
      alerts: Joi.array().default([]) // comment later
    });
    const result = schema.validate(body);
    return result;
  }

  updateDetectionScheduleValidation(body) {
    return scheduleSchema.validate(body, { abortEarly: false });
  }

  validateConfidenceThresholds(settingType, settings = {}) {
    const allowedFields = new Set(thresholdFieldsBySettingType[settingType] || []);

    for (const [field, value] of Object.entries(settings || {})) {
      if (!thresholdFieldNames.has(field)) continue;

      if (!allowedFields.has(field)) {
        return {
          error: {
            message: `${field} is not allowed for ${settingType}`,
          },
        };
      }

      if (typeof value !== "number" || Number.isNaN(value) || value < 0 || value > 1) {
        return {
          error: {
            message: `${field} must be a number between 0 and 1`,
          },
        };
      }
    }

    return { error: null };
  }

  validateLineCrossingSettings(settingType, settings = {}) {
    if (settingType !== "lineCrossingSettings") {
      return { error: null };
    }

    if (settings.inside_reference_point !== undefined) {
      const point = settings.inside_reference_point;
      const isValidPoint =
        Array.isArray(point) &&
        point.length === 2 &&
        point.every((value) => typeof value === "number" && Number.isFinite(value));

      if (!isValidPoint) {
        return {
          error: {
            message:
              "inside_reference_point must be an array of exactly two numbers",
          },
        };
      }
    }

    if (settings.count_mode !== undefined && !lineCrossingCountModes.has(settings.count_mode)) {
      return {
        error: {
          message: "count_mode must be entry, exit, or all",
        },
      };
    }

    return { error: null };
  }

  // DS's door contract: alert mode open/closed/all, and each door's alert
  // duration (zone_configs[].threshold_sec) at least one minute.
  validateDoorSettings(settingType, settings = {}) {
    if (settingType !== "doorDetectionSettings") return { error: null };
    if (settings.door_alert_mode !== undefined && !["open", "closed", "all"].includes(settings.door_alert_mode)) {
      return { error: { message: "door_alert_mode must be open, closed, or all" } };
    }
    const short = (Array.isArray(settings.zone_configs) ? settings.zone_configs : [])
      .find((config) => !(Number(config?.threshold_sec) >= 60));
    if (short) {
      return { error: { message: `${short.name || "Each door"} needs an alert duration of at least 1 minute` } };
    }
    return { error: null };
  }

  validateDoorAccessSettings(settings) {
    const config = settings?.zone_configs?.[0];
    const cameraZones = Object.values(settings?.referencePoints ?? {});
    if (settings?.zone_configs?.length !== 1 || typeof config?.name !== "string" || !config.name.trim()
      || cameraZones.length !== 1 || !cameraZones.every(zones => Array.isArray(zones) && zones.length === 1
        && Array.isArray(zones[0]) && zones[0].length >= 3 && zones[0].every(point =>
          Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)))) {
      return { error: { message: "Draw one polygon in front of the door and enter a door name." } };
    }
    const ids = config.allowedPersonIds === undefined ? [] : config.allowedPersonIds;
    if (!Array.isArray(ids) || !ids.every(id => typeof id === "string" && /^[a-f0-9]{24}$/.test(id))
      || new Set(ids).size !== ids.length) {
      return { error: { message: "Select valid authorized users. Each user must be selected once." } };
    }
    return { error: null };
  }

  extractModelThresholds(settingType, modelThresholds = {}) {
    const fields = thresholdFieldsBySettingType[settingType] || [];
    const detectorKeys = [
      settingType,
      ...(detectorThresholdAliasesBySettingType[settingType] || []),
    ];

    return detectorKeys.reduce((thresholds, detectorKey) => {
      const detectorThresholds = modelThresholds?.[detectorKey];
      if (!detectorThresholds || typeof detectorThresholds !== "object") {
        return thresholds;
      }

      fields.forEach((field) => {
        const value = detectorThresholds[field];
        if (typeof value === "number" && !Number.isNaN(value) && value >= 0 && value <= 1) {
          thresholds[field] = value;
        }
      });

      return thresholds;
    }, {});
  }
}
export default new DetectionSettingsValidation();
