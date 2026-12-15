import { PIT_BARRICADE_INCIDENT } from "../../../constants/pitBarricadeDetection.js";
import Joi from "joi";
import { CASH_ZONE_ROLES } from "../../../constants/cashMovement.js";
import { HYGIENE_CATEGORIES } from "../../../constants/hygieneDetection.js";

class IncidentsValidator {
  validateSuspendedLoadIncident(body) {
    const id = Joi.string().hex().length(24);
    return Joi.object({
      incidentType: Joi.valid('personUnderSuspendedLoad').required(), incidentName: Joi.string().trim().required(),
      description: Joi.string().trim().required(), timeOfIncident: Joi.string().isoDate().required(),
      cameraId: id.required(), nvrId: id.required(), channelId: id.required(), adminId: id.required(),
      Image: Joi.string().trim().required(), zoneName: Joi.string().trim().required(), zone: Joi.string().trim().required(),
      severity: Joi.string().valid('low', 'moderate', 'high').default('high'), triggerNotification: Joi.boolean().default(true),
      count: Joi.number().integer().min(1).required(), playbackStart: Joi.string().isoDate().required(), playbackEnd: Joi.string().isoDate().required(),
    }).custom((value, helpers) => {
      const at = Date.parse(value.timeOfIncident);
      if (Date.parse(value.playbackStart) > at || Date.parse(value.playbackEnd) < at || Date.parse(value.playbackStart) >= Date.parse(value.playbackEnd)) return helpers.message('Playback window must contain the incident time.');
      return value;
    }).validate(body, { convert: false });
  }
  validateCashMovementIncident(body) {
    const id = Joi.string().hex().length(24);
    return Joi.object({
      adminId: id.required(),
      nvrId: id.required(),
      channelId: id.required(),
      cameraId: id,
      incidentName: Joi.string().trim().required(),
      timeOfIncident: Joi.string().isoDate().required(),
      zoneName: Joi.string().trim(),
      zone: Joi.string().trim(),
      zoneRole: Joi.string().valid(...CASH_ZONE_ROLES),
      activityType: Joi.string().trim().required(),
      verification: Joi.string().trim(),
      personCount: Joi.number().integer().min(0),
      durationSec: Joi.number().min(0),
      ConfidenceScoreInPercentage: Joi.number().min(0).max(100),
      playbackStart: Joi.string().isoDate(),
      playbackEnd: Joi.string().isoDate(),
      triggerNotification: Joi.boolean(),
    }).or('zone', 'zoneName').unknown(true).validate(body, { convert: false });
  }

  validateSteelStackOverloadIncident(body) {
    const objectId = Joi.string().hex().length(24);
    return Joi.object({
      adminId: objectId.required(),
      nvrId: objectId.required(),
      channelId: objectId.required(),
      cameraId: objectId,
      timeOfIncident: Joi.string().isoDate().required(),
      stackLimit: Joi.number().integer().min(0).required(),
      overloadStatus: Joi.string().trim().required(),
      eventId: Joi.string().trim(),
      triggerNotification: Joi.boolean(),
    }).unknown(true).validate(body, { convert: false });
  }

  validatePotentialTheftIncident(body) {
    if (body.incidentType !== 'potentialTheft') return { value: body };
    const id = Joi.string().hex().length(24);
    const timestamp = Joi.string().isoDate();
    return Joi.object({
      incidentType: Joi.string().valid('potentialTheft').required(),
      incidentName: Joi.string().valid('Potential Theft').required(),
      description: Joi.string().required(),
      timeOfIncident: timestamp.required(),
      cameraId: id.required(),
      channelId: id.valid(Joi.ref('cameraId')).required(),
      nvrId: id.required(),
      adminId: id.required(),
      Image: Joi.string().required(),
      zone: Joi.string().valid('').required(),
      zoneName: Joi.string().valid('').required(),
      severity: Joi.string().valid('low', 'moderate', 'high').required(),
      triggerNotification: Joi.boolean().required(),
      personId: Joi.string().pattern(/^\d{4}-\d{2}-\d{2}-\d+$/).required(),
      personLabel: Joi.string().required(),
      pickupTime: timestamp.required(),
      exitTime: timestamp.valid(Joi.ref('timeOfIncident')).required(),
      lastSeenCameraId: id,
      verification: Joi.string().valid('confirmed').required(),
      ConfidenceScoreInPercentage: Joi.number().min(0).max(100).required(),
      playbackStart: timestamp,
      playbackEnd: timestamp,
    }).validate(body, { convert: false });
  }

  validatePersonSittingOnCanIncident(body) {
    if (body?.incidentType !== 'personSittingOnCan') return { error: null };
    const objectId = Joi.string().hex().length(24);
    return Joi.object({
      incidentType: Joi.string().valid('personSittingOnCan').required(),
      incidentName: Joi.string().valid('Person Sitting On Can').required(),
      timeOfIncident: Joi.string().isoDate().required(),
      Image: Joi.string().allow('').required(),
      zone: Joi.string().allow(''),
      severity: Joi.string().valid('info', 'low', 'moderate', 'high').default('high'),
      description: Joi.string().required(),
      cameraId: objectId.required(), nvrId: objectId.required(), channelId: objectId.required(),
      userId: Joi.string().required(), adminId: objectId.required(),
      type: Joi.string().valid('gauge').required(),
      triggerNotification: Joi.boolean().default(true),
      currentStatus: Joi.string().valid('DETECTED').required(),
      count: Joi.number().integer().min(1).max(3).required(),
    }).unknown(true).validate(body, { convert: false });
  }
  validatePostureOrStackIncident(body) {
    if (!['personPostureDetection', 'cansStackDetection'].includes(body?.incidentType)) return { error: null };
    const shared = {
      incidentType: Joi.string().valid('personPostureDetection', 'cansStackDetection').required(),
      timeOfIncident: Joi.string().isoDate().required(),
      zone: Joi.string().allow(''),
      count: Joi.number().integer().min(0),
      triggerNotification: Joi.boolean(),
    };
    const specific = body.incidentType === 'personPostureDetection'
      ? { posture: Joi.string().valid('sitting', 'standing').required(), seat_target: Joi.string().trim().allow('', null), confidence: Joi.number().min(0).max(1) }
      : { layers: Joi.number().integer().min(1), observedLayers: Joi.number().integer().min(0), currentStatus: Joi.string() };
    return Joi.object({ ...shared, ...specific }).unknown(true).validate(body, { convert: false });
  }
  validateGenderAgeIncident(body) {
    if (!["genderAgeDetection", "genderAgeCount"].includes(body?.incidentType)) return { error: null };
    const count = Joi.number().integer().min(0);
    const fields = body.incidentType === "genderAgeCount" ? {
      femaleCount: count.required(), maleCount: count.required(),
      timeOfIncident: Joi.string().isoDate(),
      triggerNotification: Joi.boolean().valid(false),
      zones: Joi.array().items(Joi.object({
        zone_idx: count.required(), zone: Joi.string().trim().required(),
        female_count: count.required(), male_count: count.required(),
      })).unique("zone_idx"),
    } : {
      timeOfIncident: Joi.string().isoDate().required(),
      incidentName: Joi.string().trim().required(),
      description: Joi.string().allow(""),
      Image: Joi.string().trim().required(),
      targetGender: Joi.string().valid("Male", "Female").required(),
      zoneIdx: count, violatorCount: count,
      violatingTrackIds: Joi.array().items(count),
      details: Joi.array().items(Joi.object({
        track_id: count, bbox: Joi.array().items(Joi.number()).length(4),
        gender: Joi.string().valid("Male", "Female"),
        confidence: Joi.number().min(0).max(1), age: Joi.number().min(0),
      })),
    };
    const objectId = Joi.string().hex().length(24);
    return Joi.object({
      ...fields, adminId: objectId.required(), nvrId: objectId.required(),
      cameraId: objectId, channelId: objectId,
    }).or("cameraId", "channelId").unknown(true).validate(body, { convert: false });
  }

  validateEmotionIncident(body) {
    if (body?.incidentType !== "emotionDetection") return { error: null };
    return Joi.object({
      timeOfIncident: Joi.string().isoDate().required(),
      incidentName: Joi.string().trim().required(),
      Image: Joi.string().trim().required(),
    }).unknown(true).validate(body, { convert: false });
  }

  validatePitBarricadeIncident(body) {
    if (body?.incidentType !== PIT_BARRICADE_INCIDENT) return { error: null };
    return Joi.object({
      channelId: Joi.string().hex().length(24).required(),
      nvrId: Joi.string().hex().length(24).required(),
      cameraId: Joi.string().valid(Joi.ref("channelId")),
      timeOfIncident: Joi.string().isoDate().required(),
      severity: Joi.string().valid("low", "medium", "moderate", "high"),
      count: Joi.number().integer().min(0),
      alertThreshold: Joi.number().min(0),
      triggerNotification: Joi.boolean(),
    }).unknown(true).validate(body, { convert: false });
  }

  validateHygieneIncident(body) {
    if (body?.incidentType !== "hygieneSanitationFoodSafetyDetection") return { error: null };
    return Joi.object({
      selectedCategories: Joi.array().items(Joi.string().valid(...HYGIENE_CATEGORIES)).unique(),
      violationCount: Joi.number().integer().min(0),
      violations: Joi.array().items(Joi.object({
        category: Joi.string().valid(...HYGIENE_CATEGORIES).required(),
        categoryName: Joi.string(),
        description: Joi.string(),
        confidence: Joi.number().min(0).max(1),
        severity: Joi.string().valid("low", "medium", "moderate", "high"),
      })),
    }).unknown(true).validate(body, { convert: false });
  }

  getChannel(body) {
    const schema = Joi.object().keys({
      channelId: Joi.string().required(),
    });

    const result = schema.validate(body);
    return result;
  }

  deleteIncidentsByAdminAndDateRange(body) {
    const schema = Joi.object().keys({
      startDate: Joi.string()
        .optional()
        .pattern(/^\d{4}-\d{2}-\d{2}$/)
        .messages({
          "string.pattern.base": "startDate must be in YYYY-MM-DD format",
        }),
      endDate: Joi.string()
        .optional()
        .pattern(/^\d{4}-\d{2}-\d{2}$/)
        .messages({
          "string.pattern.base": "endDate must be in YYYY-MM-DD format",
        }),
    });

    return schema.validate(body);
  }

  editIncidentDetails(body) {
    const schema = Joi.object().keys({
      incidentType: Joi.string().optional(),
      nvrId: Joi.string().optional(),
      channelId: Joi.string().optional(),
      count: Joi.number().optional().min(0),
      objectsDetected: Joi.array().optional(),
      atoB: Joi.number().optional(),
      btoA: Joi.number().optional(),
      croudCount: Joi.number().optional().min(0),
      helmetCount: Joi.number().optional().min(0),
      currentStatus: Joi.string().optional(),
      personPresent: Joi.boolean().optional(),
      personCount: Joi.number().optional().min(0),
      zoneName: Joi.string().optional(),
      vehicleType: Joi.string().optional(),
      vehicleNumber: Joi.string().optional(),
      licensePlate: Joi.string().optional(),
      vehicleColor: Joi.string().optional(),
      confidence: Joi.number().optional().min(0).max(1),
      detectTime: Joi.date().optional(),
      ppe: Joi.object().optional(),
      timeOfIncident: Joi.date().optional(),
      detectionStatus: Joi.number().optional().valid(0, 1, 2),
      incidentName: Joi.string().optional(),
    }).unknown(true); // Allow additional fields not explicitly defined

    return schema.validate(body);
  }
}

export default new IncidentsValidator();
