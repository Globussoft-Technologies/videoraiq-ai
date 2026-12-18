import { PIT_BARRICADE_DEFAULTS, PIT_BARRICADE_SETTING } from "../../../constants/pitBarricadeDetection.js";
import mongoose from "mongoose";
import { isMachineAbsencePolygon, isMachinePolygon } from '../../../services/machineOps.js';
import { EMOTION_ALERT_GROUPS, EMOTION_DEFAULT_THRESHOLD } from "../../../constants/emotionDetection.js";
import { HYGIENE_CATEGORIES, HYGIENE_DEFAULTS } from "../../../constants/hygieneDetection.js";
import { CASH_MOVEMENT_SETTING, CASH_ZONE_ROLES } from "../../../constants/cashMovement.js";
import {
  DETECTION_TYPES,
  normalizeStockSettingMode,
  POSTURE_SEAT_TARGETS,
  PPE_REQUIRED_ITEMS,
  STOCK_SETTING_MODES,
  TYPE_MAP,
} from "../../../constants/detectionTypes.js";
const baseOptions = { discriminatorKey: "settingType", timestamps: true };

// Shared per-zone config, available on every detection's `settings`.
const zoneConfigsField = {
  telegramChatId: { type: String, default: null },
  telegramChatIds: { type: [String], default: [] },
  zone_configs: [
    {
      name: { type: String },
      trigger_on: { type: String, enum: ["sitting", "standing", "both"] },
      seat_targets: { type: [{ type: String, enum: POSTURE_SEAT_TARGETS }], default: undefined },
      machine_id: { type: String },
      zone_role: { type: String, enum: ['machine', 'indicator'] },
      // Undefined preserves legacy account routing; [] explicitly disables this zone.
      whatsappRecipientIds: { type: [mongoose.Schema.Types.ObjectId], default: undefined },
      fire_outside_zone_enabled: { type: Boolean },
      capacity: { type: Number },
      threshold_sec: { type: Number },
      activity_mode: {
        type: String,
        enum: ["loading", "unloading", "all", "both"],
      },
      mode: {
        type: String,
        enum: ["loading", "unloading", "both"],
      },
      // Daily Telegram-alert window for this zone, in the admin's timezone.
      // 12-hour clock strings, e.g. "09:00 AM" / "06:30 PM". null = no window;
      // Telegram is only sent when both are set AND the incident's local time
      // (UTC converted to the admin's timezone) falls inside the window.
      startTime: { type: String, default: null },
      endTime: { type: String, default: null },
      telegramChatId: { type: String, default: null },
      telegramChatIds: { type: [String], default: [] },
    },
  ],
};

const confidenceThresholdFields = {
  person_threshold: { type: Number, min: 0, max: 1 },
  vest_threshold: { type: Number, min: 0, max: 1 },
  helmet_threshold: { type: Number, min: 0, max: 1 },
  vehicle_threshold: { type: Number, min: 0, max: 1 },
  forklift_threshold: { type: Number, min: 0, max: 1 },
  plate_confidence: { type: Number, min: 0, max: 1 },
  ocr_min_confidence: { type: Number, min: 0, max: 1 },
  mobile_phone_confidence: { type: Number, min: 0, max: 1 },
  emp_floor: { type: Number, min: 0, max: 1 },
  glove_floor: { type: Number, min: 0, max: 1 },
  apron_floor: { type: Number, min: 0, max: 1 },
};

const DetectionSettingBaseSchema = new mongoose.Schema(
  {
    userId: {
      type: String,
      required: true,
    },
    settingType: {
      type: String,
      required: true,
      enum: Object.keys(DETECTION_TYPES),
    },
    name: {
      type: String,
      required: true,
    },
    enabled: {
      type: Boolean,
      required: true,
    },
    detectionType: {
      type: String,
    },
    modelThresholds: {
      type: Object,
      default: {},
    },
    alerts: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "recipients",
      },
    ],
  },
  baseOptions,
);

// hooks
DetectionSettingBaseSchema.pre("save", function (next) {
  if (!this.detectionType) {
    this.detectionType = TYPE_MAP[this.settingType] || this.settingType;
  }
  next();
});

DetectionSettingBaseSchema.index({ userId: 1, settingType: 1, createdAt: -1 });

const DetectionSetting = mongoose.model(
  "DetectionSetting",
  DetectionSettingBaseSchema,
);

const CountPersonsDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  person_threshold: confidenceThresholdFields.person_threshold,
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  videoResolution: [Number],
  detectionTimeGap: { type: Number, default: 30 },
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});

// The discriminator key must match the enum string in base schema ("countPersonsSettings")
const CountPersonsDetectionSetting = DetectionSetting.discriminator(
  "countPersonsSettings",
  new mongoose.Schema({ settings: CountPersonsDetectionSchema }),
);

const GenericObjectDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  detectionTimeGap: { type: Number, default: 1 },
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
  objectList: {
    type: [String],
    default: ["generic"],
  },
});

// The discriminator key must match the enum string in base schema ("genericObjectDetectionSettings")
const GenericObjectDetectionSetting = DetectionSetting.discriminator(
  "genericObjectDetectionSettings",
  new mongoose.Schema({ settings: GenericObjectDetectionSchema }),
);

const MotionDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  detectionTimeGap: { type: Number, default: 1 },
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "binary",
  },
});

// The discriminator key must match the enum string in base schema ("motionDetectionSettings")
const MotionDetectionSetting = DetectionSetting.discriminator(
  "motionDetectionSettings",
  new mongoose.Schema({ settings: MotionDetectionSchema }),
);

const CountVehiclesSchema = new mongoose.Schema({
  ...zoneConfigsField,
  vehicle_threshold: confidenceThresholdFields.vehicle_threshold,
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  objectList: {
    type: [String],
    default: ["vehicles"],
  },
  videoResolution: [Number],
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});

// The discriminator key must match the enum string in base schema ("countVehiclesSettings")
const CountVehiclesSetting = DetectionSetting.discriminator(
  "countVehiclesSettings",
  new mongoose.Schema({ settings: CountVehiclesSchema }),
);

const LoiteringWithoutAuthSchema = new mongoose.Schema({
  ...zoneConfigsField,
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  crowdCountThreshold: { type: Number, default: 1 },
  peopleCountThreshold: { type: Number, default: 5 },
  loiteringThreshold: { type: Number, default: 600 },
  videoResolution: [Number],
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});

// The discriminator key must match the enum string in base schema ("loiteringWithoutAuthSettings")
const LoiteringWithoutAuthSetting = DetectionSetting.discriminator(
  "loiteringWithoutAuthSettings",
  new mongoose.Schema({ settings: LoiteringWithoutAuthSchema }),
);

const LoiteringWithAuthSchema = new mongoose.Schema({
  ...zoneConfigsField,
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  crowdCountThreshold: { type: Number, default: 1 },
  peopleCountThreshold: { type: Number, default: 5 },
  loiteringThreshold: { type: Number, default: 600 },
  videoResolution: [Number],
  authorisedUsers: [
    {
      type: mongoose.Schema.Types.ObjectId,
      ref: "authorizedUsers",
    },
  ],
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});

// The discriminator key must match the enum string in base schema ("loiteringWithAuthSettings")
const LoiteringWithAuthSetting = DetectionSetting.discriminator(
  "loiteringWithAuthSettings",
  new mongoose.Schema({ settings: LoiteringWithAuthSchema }),
);

const UnAuthorisedAccessSchema = new mongoose.Schema({
  ...zoneConfigsField,
  person_threshold: confidenceThresholdFields.person_threshold,
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  authorisedUsers: [
    {
      type: mongoose.Schema.Types.ObjectId,
      ref: "authorizedUsers",
    },
  ],
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});

// The discriminator key must match the enum string in base schema ("unauthorizedAccessSettings")
const UnAuthorisedAccessSetting = DetectionSetting.discriminator(
  "unauthorizedAccessSettings",
  new mongoose.Schema({ settings: UnAuthorisedAccessSchema }),
);

const LineCrossingSchema = new mongoose.Schema({
  ...zoneConfigsField,
  person_threshold: confidenceThresholdFields.person_threshold,
  inside_reference_point: {
    type: [Number],
    default: undefined,
  },
  count_mode: {
    type: String,
    enum: ["entry", "exit", "all"],
    default: "entry",
  },
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  faceAuth: { type: Boolean, default: false },
  authorisedUsers: [
    {
      type: mongoose.Schema.Types.ObjectId,
      ref: "authorizedUsers",
    },
  ],
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "counter",
  },
});

LineCrossingSchema.pre("save", function (next) {
  this.faceAuth =
    Array.isArray(this.authorisedUsers) && this.authorisedUsers.length > 0;
  next();
});

// The discriminator key must match the enum string in base schema ("lineCrossingSettings")
const LineCrossingSetting = DetectionSetting.discriminator(
  "lineCrossingSettings",
  new mongoose.Schema({ settings: LineCrossingSchema }),
);

const FireSmokeDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  fire_confidence: { type: Number, min: 0, max: 1, default: 0.25 },
  smoke_confidence: { type: Number, min: 0, max: 1, default: 0.25 },
  fire_smoke_iou: { type: Number, min: 0, max: 1, default: 0.3 },
  fire_smoke_cooldown_sec: { type: Number, min: 0, default: 60 },
  fire_outside_zone_enabled: { type: Boolean, default: false },
  trigger_notification: { type: Boolean, default: true },
  zone_name: { type: String, default: "Full Frame" },
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});

// The discriminator key must match the enum string in base schema ("lineCrossingSettings")
const FireSmokeDetectionSetting = DetectionSetting.discriminator(
  "fireSmokeDetectionSettings",
  new mongoose.Schema({ settings: FireSmokeDetectionSchema }),
);

const PersonFallSickDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  person_threshold: { type: Number, min: 0, max: 1, default: 0.65 },
  fall_max_transition_sec: { type: Number, min: 0, default: 2 },
  fall_confirmation_sec: { type: Number, min: 0, default: 2 },
  fall_recovery_sec: { type: Number, min: 0, default: 2 },
  fall_min_descent_ratio: { type: Number, min: 0, max: 1, default: 0.25 },
  fall_min_horizontal_bbox_ratio: { type: Number, min: 0, default: 0.95 },
  fall_min_torso_angle_deg: { type: Number, min: 0, max: 180, default: 55 },
  fall_min_person_px_height: { type: Number, min: 0, default: 80 },
  fall_annotation_hold_sec: { type: Number, min: 0, default: 3 },
  trigger_notification: { type: Boolean, default: false },
  zone_name: { type: String, default: "Full Frame" },
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "high",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});

const PersonFallSickDetectionSetting = DetectionSetting.discriminator(
  "personFallSickDetectionSettings",
  new mongoose.Schema({ settings: PersonFallSickDetectionSchema }),
);

const WeaponDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
  objectList: { type: [String], default: ["weapons"] },
});

// The discriminator key must match the enum string in base schema ("lineCrossingSettings")
const WeaponDetectionSetting = DetectionSetting.discriminator(
  "weaponDetectionSettings",
  new mongoose.Schema({ settings: WeaponDetectionSchema }),
);

const UnattendedBaggageDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  alertThreshold: { type: Number, default: 600 },
  videoResolution: [Number],
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
  objectList: { type: [String], default: ["bag"] },
});

// The discriminator key must match the enum string in base schema ("unattendedBaggageDetectionSettings")
const UnattendedBaggageDetectionSetting = DetectionSetting.discriminator(
  "unattendedBaggageDetectionSettings",
  new mongoose.Schema({ settings: UnattendedBaggageDetectionSchema }),
);

const CrowdDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  person_threshold: confidenceThresholdFields.person_threshold,
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  videoResolution: [Number],
  detectionTimeGap: { type: Number, default: 30 },
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});

const CrowdDetectionSetting = DetectionSetting.discriminator(
  "crowdDetectionSettings",
  new mongoose.Schema({ settings: CrowdDetectionSchema }),
);

const PersonalProtectiveEquipmentSchema = new mongoose.Schema({
  ...zoneConfigsField,
  person_threshold: confidenceThresholdFields.person_threshold,
  vest_threshold: confidenceThresholdFields.vest_threshold,
  helmet_threshold: confidenceThresholdFields.helmet_threshold,
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});

const ppeRequirements = {
  required_items: { type: [{ type: String, enum: PPE_REQUIRED_ITEMS }], default: undefined },
  required_alternatives: { type: [{ type: String, enum: PPE_REQUIRED_ITEMS }], default: undefined },
};
PersonalProtectiveEquipmentSchema.add(ppeRequirements);
PersonalProtectiveEquipmentSchema.path("zone_configs").schema.add(ppeRequirements);

const PersonalProtectiveEquipmentSetting = DetectionSetting.discriminator(
  "personalProtectiveEquipmentSettings",
  new mongoose.Schema({ settings: PersonalProtectiveEquipmentSchema }),
);

const DoorDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  // Door points from the AI team, per camera; sent to DS unchanged.
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
  // Which door state alerts once it lasts zone_configs[].threshold_sec.
  door_alert_mode: { type: String, enum: ["open", "closed", "all"], default: "open" },
  trigger_notification: { type: Boolean, default: true },
});

const DoorDetectionSetting = DetectionSetting.discriminator(
  "doorDetectionSettings",
  new mongoose.Schema({ settings: DoorDetectionSchema }),
);

const DoorAccessSchema = new mongoose.Schema({
  ...zoneConfigsField,
  referencePoints: Object,
  videoResolution: [Number],
  levelOfImportance: { type: String, enum: ["low", "moderate", "high"], default: "high" },
  trigger_notification: { type: Boolean, default: true },
});
DoorAccessSchema.path("zone_configs").schema.add({
  allowedPersonIds: { type: [String], default: undefined },
});
const DoorAccessSetting = DetectionSetting.discriminator(
  "doorAccessSettings",
  new mongoose.Schema({ settings: DoorAccessSchema }),
);

const LightDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});

const LightDetectionSetting = DetectionSetting.discriminator(
  "lightDetectionSettings",
  new mongoose.Schema({ settings: LightDetectionSchema }),
);

const VehicleDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  plate_confidence: confidenceThresholdFields.plate_confidence,
  ocr_min_confidence: confidenceThresholdFields.ocr_min_confidence,
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  referencePoints: Object,
  obstruction_threshold_sec: { type: Number, default: 0 },
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});

const VehiclDetectionSetting = DetectionSetting.discriminator(
  "vehicleDetectionSettings",
  new mongoose.Schema({ settings: VehicleDetectionSchema }),
);

const DeskAbsenceDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  person_threshold: confidenceThresholdFields.person_threshold,
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  absenceThreshold: { type: Number, default: 300 },
  videoResolution: [Number],
  detectionTimeGap: { type: Number, default: 30 },
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});
const DeskAbsenceDetectionSetting = DetectionSetting.discriminator(
  "deskAbsenceSettings",
  new mongoose.Schema({ settings: DeskAbsenceDetectionSchema }),
);

const GuardAbsenceDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  absenceThreshold: { type: Number, default: 300 },
  videoResolution: [Number],
  detectionTimeGap: { type: Number, default: 30 },
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});



const GuardAbsenceDetectionSetting = DetectionSetting.discriminator(
  "guardAbsenceSettings",
  new mongoose.Schema({ settings: GuardAbsenceDetectionSchema }),
);

const GuardSleepingDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  person_threshold: confidenceThresholdFields.person_threshold,
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  sleepingThreshold: { type: Number, default: 300 },
  videoResolution: [Number],
  detectionTimeGap: { type: Number, default: 30 },
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});

const GuardSleepingDetectionSetting = DetectionSetting.discriminator(
  "guardSleepingDetectionSettings",
  new mongoose.Schema({ settings: GuardSleepingDetectionSchema }),
);

const ConveyorDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  referencePoints: Object,
  obstruction_threshold_sec: { type: Number, default: 0 },
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});

const ConveyorDetectionSetting = DetectionSetting.discriminator(
  "conveyorDetectionSettings",
  new mongoose.Schema({ settings: ConveyorDetectionSchema }),
);

const CrusherDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  referencePoints: Object,
  obstruction_threshold_sec: { type: Number, default: 0 },
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});

const CrusherDetectionSetting = DetectionSetting.discriminator(
  "crusherDetectionSettings",
  new mongoose.Schema({ settings: CrusherDetectionSchema }),
);

// Storage schema shared by the v2 API. The v1 service intentionally does not
// register this discriminator in its modelMap, so cylinder CRUD remains v2-only.
const CylinderDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  cylinder_confidence: { type: Number, min: 0, max: 1, default: 0.35 },
  cylinder_iou: { type: Number, min: 0, max: 1, default: 0.45 },
  horizontal_aspect_ratio_threshold: { type: Number, min: 0, default: 1.6 },
  cylinder_cooldown_sec: { type: Number, min: 0, default: 60 },
  trigger_notification: { type: Boolean, default: true },
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  referencePoints: Object,
  obstruction_threshold_sec: { type: Number, default: 0 },
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});

const CylinderDetectionSetting = DetectionSetting.discriminator(
  "cylinderDetectionSettings",
  new mongoose.Schema({ settings: CylinderDetectionSchema }),
);

const WaterSpillageDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  referencePoints: Object,
  obstruction_threshold_sec: { type: Number, default: 0 },
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});

const WaterSpillageDetectionSetting = DetectionSetting.discriminator(
  "waterSpillageDetectionSettings",
  new mongoose.Schema({ settings: WaterSpillageDetectionSchema }),
);

const WorkingAtHeightDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  imageRequired: { type: Boolean, default: true },
  videoLinkRequirement: { type: Boolean, default: false },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "high",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  detectionTimeGap: { type: Number, default: 30 },
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});
const WorkingAtHeightDetectionSetting = DetectionSetting.discriminator(
  "workingAtHeightDetectionSettings",
  new mongoose.Schema({ settings: WorkingAtHeightDetectionSchema }),
);

const OilLeakageDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  imageRequired: { type: Boolean, default: true },
  videoLinkRequirement: { type: Boolean, default: false },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "high",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  detectionTimeGap: { type: Number, default: 30 },
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});
const OilLeakageDetectionSetting = DetectionSetting.discriminator(
  "oilLeakageDetectionSettings",
  new mongoose.Schema({ settings: OilLeakageDetectionSchema }),
);
const EquipmentOilLeakageDetectionSetting = DetectionSetting.discriminator(
  "equipmentOilLeakageDetectionSettings",
  new mongoose.Schema({ settings: OilLeakageDetectionSchema.clone() }),
);
const VehicleFuelOilLeakageDetectionSetting = DetectionSetting.discriminator(
  "vehicleFuelOilLeakageDetectionSettings",
  new mongoose.Schema({ settings: OilLeakageDetectionSchema.clone() }),
);

const GunnyBagsMaterialsWrongLocationDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  imageRequired: { type: Boolean, default: true },
  videoLinkRequirement: { type: Boolean, default: false },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "high",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  detectionTimeGap: { type: Number, default: 30 },
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});
const GunnyBagsMaterialsWrongLocationDetectionSetting = DetectionSetting.discriminator(
  "gunnyBagsMaterialsWrongLocationDetectionSettings",
  new mongoose.Schema({ settings: GunnyBagsMaterialsWrongLocationDetectionSchema }),
);

const SandDustWasteScrapDisposalDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  imageRequired: { type: Boolean, default: true },
  videoLinkRequirement: { type: Boolean, default: false },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "high",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  detectionTimeGap: { type: Number, default: 30 },
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});
const SandDustWasteScrapDisposalDetectionSetting = DetectionSetting.discriminator(
  "sandDustWasteScrapDisposalDetectionSettings",
  new mongoose.Schema({ settings: SandDustWasteScrapDisposalDetectionSchema }),
);

const UnauthorizedAnimalEntryDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  imageRequired: { type: Boolean, default: true },
  videoLinkRequirement: { type: Boolean, default: false },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "high",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  detectionTimeGap: { type: Number, default: 30 },
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});
const UnauthorizedAnimalEntryDetectionSetting = DetectionSetting.discriminator(
  "unauthorizedAnimalEntryDetectionSettings",
  new mongoose.Schema({ settings: UnauthorizedAnimalEntryDetectionSchema }),
);

const SpillsDirtyMessyAreasDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  imageRequired: { type: Boolean, default: true },
  videoLinkRequirement: { type: Boolean, default: false },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "high",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  detectionTimeGap: { type: Number, default: 30 },
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});
const SpillsDirtyMessyAreasDetectionSetting = DetectionSetting.discriminator(
  "spillsDirtyMessyAreasDetectionSettings",
  new mongoose.Schema({ settings: SpillsDirtyMessyAreasDetectionSchema }),
);

const UniformDetectionSchema = SpillsDirtyMessyAreasDetectionSchema.clone();
UniformDetectionSchema.add({
  person_threshold: { type: Number, min: 0, max: 1, default: 0.45 },
  uniform_confidence: { type: Number, min: 0, max: 1, default: 0.60 },
});
UniformDetectionSchema.path("levelOfImportance").default("moderate");
const UniformDetectionSetting = DetectionSetting.discriminator(
  "uniformDetectionSettings", new mongoose.Schema({ settings: UniformDetectionSchema }),
);

const LoadingUnloadingStockCountingDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  mode: {
    type: String,
    enum: ["loading", "unloading", "both"],
    default: "both",
  },
  imageRequired: { type: Boolean, default: true },
  videoLinkRequirement: { type: Boolean, default: false },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  alertThreshold: { type: Number, default: 1 },
  line_coordinates: [[Number]],
  inside_reference_point: [Number],
  trigger_notification: { type: Boolean, default: true },
  videoResolution: [Number],
  detectionTimeGap: { type: Number, default: 30 },
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});
const StockCountingSchema = LoadingUnloadingStockCountingDetectionSchema.clone();
StockCountingSchema.remove("zone_configs");
StockCountingSchema.add({
  settingMode: { type: String, enum: STOCK_SETTING_MODES, set: normalizeStockSettingMode },
  zone_configs: [{
    ...zoneConfigsField.zone_configs[0],
    stack_limit: { type: Number, min: 0, validate: Number.isSafeInteger },
  }],
});
const LoadingUnloadingStockCountingSetting = DetectionSetting.discriminator(
  "loadingUnloadingStockCountingSettings",
  new mongoose.Schema({ settings: StockCountingSchema }),
);

const SackLoadingUnloadingSetting = DetectionSetting.discriminator(
  "sackLoadingUnloadingSettings", new mongoose.Schema({ settings: LoadingUnloadingStockCountingDetectionSchema.clone() }),
);

const BlurredCameraDetectionSchema = new mongoose.Schema({
  imageRequired: { type: Boolean, default: true },
  videoLinkRequirement: { type: Boolean, default: false },
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "high",
  },
  alertThreshold: { type: Number, default: 80 },
  trigger_notification: { type: Boolean, default: true },
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});
const BlurredCameraDetectionSetting = DetectionSetting.discriminator(
  "blurredCameraDetectionSettings",
  new mongoose.Schema({ settings: BlurredCameraDetectionSchema }),
);

// Solder-line desk absence: one zone per workstation, each with its own
// capacity and threshold_sec in zone_configs.
const DeskSolarShoulderDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  imageRequired: { type: Boolean, default: true },
  videoLinkRequirement: { type: Boolean, default: false },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  trigger_notification: { type: Boolean, default: true },
  videoResolution: [Number],
  detectionTimeGap: { type: Number, default: 30 },
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});
const DeskSolarShoulderDetectionSetting = DetectionSetting.discriminator(
  "deskSolarShoulderDetectionSettings",
  new mongoose.Schema({ settings: DeskSolarShoulderDetectionSchema }),
);

// The setting and DS detector key is emotionDetectionSettings; incoming
// emotionDetection incidents have their own discriminator.
const emotionAlertGroupsField = {
  type: [{ type: String, enum: EMOTION_ALERT_GROUPS }],
  required: true,
  default: () => [...EMOTION_ALERT_GROUPS],
  validate: {
    validator: value => Array.isArray(value) && value.length > 0 && new Set(value).size === value.length,
    message: "emotion_alert_groups must contain at least one unique emotion group",
  },
};
const EmotionDetectionSchema = SpillsDirtyMessyAreasDetectionSchema.clone();
// Replace the array path so the shared zone sub-schema stays unchanged.
EmotionDetectionSchema.remove("zone_configs");
EmotionDetectionSchema.add({
  emotion_confidence_threshold: { type: Number, min: 0, max: 1, default: EMOTION_DEFAULT_THRESHOLD },
  emotion_threshold: { type: Number, min: 0, max: 1, default: EMOTION_DEFAULT_THRESHOLD },
  zone_configs: [{ ...zoneConfigsField.zone_configs[0], emotion_alert_groups: emotionAlertGroupsField }],
});
const EmotionDetectionSetting = DetectionSetting.discriminator(
  "EmotionDetectionSetting",
  new mongoose.Schema({ settings: EmotionDetectionSchema }),
  "emotionDetectionSettings",
);

const GenderAgeDetectionSchema = SpillsDirtyMessyAreasDetectionSchema.clone();
GenderAgeDetectionSchema.remove("zone_configs");
GenderAgeDetectionSchema.add({
  zone_configs: [{
    ...zoneConfigsField.zone_configs[0],
    target_gender: { type: String, enum: ["Male", "Female", "both"] },
  }],
  target_gender: { type: String, enum: ["Male", "Female", "both"], default: "Female" },
  gender_confidence_threshold: { type: Number, min: 0, max: 1, default: 0.6 },
  gender_age_min_confirmation_frames: { type: Number, min: 1, default: 2, validate: Number.isInteger },
  face_crop_padding: { type: Number, min: 0, max: 1, default: 0.15 },
  trigger_notification: { type: Boolean, default: true },
});
const GenderAgeDetectionSetting = DetectionSetting.discriminator(
  "genderAgeDetectionSettings", new mongoose.Schema({ settings: GenderAgeDetectionSchema }),
);

const MachineOpsSchema = SpillsDirtyMessyAreasDetectionSchema.clone();
MachineOpsSchema.add({
  machine_type: { type: String, enum: ['roller'] },
  zones: { type: [[[Number]]], default: undefined, validate: zones => zones.every(isMachineAbsencePolygon) },
  machine_name: { type: String, trim: true, required() { return this.machine_type === 'roller'; } },
  absence_threshold_sec: { type: Number, min: 1, validate: Number.isInteger },
  trigger_notification: Boolean,
  whatsappRecipientIds: { type: [mongoose.Schema.Types.ObjectId], default: undefined },
  schedule: { type: Object, default: undefined },
  machines: {
    type: [new mongoose.Schema({
      machine_id: { type: String, required: true, trim: true },
      name: { type: String, required: true, trim: true },
      machine_zone: { type: [[Number]], required: true, validate: isMachinePolygon },
      indicator_zone: { type: [[Number]], required: true, validate: isMachinePolygon },
    }, { _id: false })],
    default: undefined,
    required() { return this.machine_type !== 'roller'; },
    validate: value => value.length > 0 && new Set(value.map(machine => machine.machine_id)).size === value.length,
  },
});
const MachineOpsDetectionSetting = DetectionSetting.discriminator(
  'machineOpsDetectionSettings', new mongoose.Schema({ settings: MachineOpsSchema }),
);

const CashMovementSetting = DetectionSetting.discriminator(CASH_MOVEMENT_SETTING, new mongoose.Schema({
  settings: new mongoose.Schema({
    ...zoneConfigsField,
    zone_configs: [{
      ...zoneConfigsField.zone_configs[0],
      name: { type: String, trim: true, required: true },
      zone_role: { type: String, enum: CASH_ZONE_ROLES, required: true },
    }],
    referencePoints: Object,
    videoResolution: [Number],
    levelOfImportance: { type: String, enum: ["low", "moderate", "high"], default: "moderate" },
    report_uncertain: { type: Boolean, default: false },
    counting_min_sec: { type: Number, min: 0, default: 3 },
    trigger_notification: { type: Boolean, default: true },
  }),
}));

// Box packing uses the generic named-zone settings shape.
const BoxPackingDetectionSetting = DetectionSetting.discriminator(
  "boxPackingDetectionSettings",
  new mongoose.Schema({ settings: SpillsDirtyMessyAreasDetectionSchema.clone() }),
);

const hygieneCategoryField = (defaultValue) => ({
  type: [{ type: String, enum: HYGIENE_CATEGORIES }],
  default: defaultValue,
  validate: {
    validator: (value) => value == null || (value.length > 0 && new Set(value).size === value.length),
    message: "hygiene_categories must contain at least one unique hygiene category",
  },
});
const hygieneNumericFields = {
  hygiene_interval_sec: { type: Number, min: 60, max: 3600 },
  hygiene_min_confidence: { type: Number, min: 0.5, max: 1 },
  hygiene_cooldown_sec: { type: Number, min: 0, max: 86400 },
};
const HygieneSanitationFoodSafetyDetectionSchema = SpillsDirtyMessyAreasDetectionSchema.clone();
HygieneSanitationFoodSafetyDetectionSchema.add({
  hygiene_categories: hygieneCategoryField([...HYGIENE_CATEGORIES]),
  ...Object.fromEntries(Object.entries(hygieneNumericFields).map(([field, definition]) => [
    field, { ...definition, default: HYGIENE_DEFAULTS[field] },
  ])),
  trigger_notification: { type: Boolean, default: true },
});
HygieneSanitationFoodSafetyDetectionSchema.path("zone_configs").schema.add({
  hygiene_categories: hygieneCategoryField(undefined),
  ...hygieneNumericFields,
});
const HygieneSanitationFoodSafetyDetectionSetting = DetectionSetting.discriminator(
  "hygieneSanitationFoodSafetyDetectionSettings",
  new mongoose.Schema({ settings: HygieneSanitationFoodSafetyDetectionSchema }),
);
const pitBarricadeFields = {
  pit_interval_sec: { type: Number, min: 1, validate: Number.isInteger },
  pit_min_confidence: { type: Number, min: 0, max: 1 },
  trigger_notification: { type: Boolean },
};
const PitBarricadeDetectionSchema = SpillsDirtyMessyAreasDetectionSchema.clone();
PitBarricadeDetectionSchema.add({
  zone_name: { type: String, trim: true },
  ...Object.fromEntries(Object.entries(pitBarricadeFields).map(([field, definition]) => [
    field, { ...definition, default: PIT_BARRICADE_DEFAULTS[field] },
  ])),
});
PitBarricadeDetectionSchema.path("zone_configs").schema.add(pitBarricadeFields);
const PitBarricadeDetectionSetting = DetectionSetting.discriminator(
  PIT_BARRICADE_SETTING,
  new mongoose.Schema({ settings: PitBarricadeDetectionSchema }),
);

const LightingVisibilitySiteConditionsDetectionSchema = SpillsDirtyMessyAreasDetectionSchema.clone();
LightingVisibilitySiteConditionsDetectionSchema.add({
  zone_name: { type: String, default: "default" },
  lighting_categories: { type: [String], default: ["lowVisibility", "roadSurfaceDamage", "weatherSiteHazard"] },
  lighting_interval_sec: { type: Number, default: 3600, min: 600, max: 86400 },
  lighting_min_confidence: { type: Number, default: 0.6, min: 0.5, max: 1 },
  lighting_cooldown_sec: { type: Number, default: 21600, min: 0, max: 86400 },
  trigger_notification: { type: Boolean, default: true },
});
LightingVisibilitySiteConditionsDetectionSchema.path("zone_configs").schema.add({
  lighting_categories: { type: [String], default: undefined },
  lighting_interval_sec: { type: Number, min: 600, max: 86400 },
  lighting_min_confidence: { type: Number, min: 0.5, max: 1 },
  lighting_cooldown_sec: { type: Number, min: 0, max: 86400 },
});
const LightingVisibilitySiteConditionsDetectionSetting = DetectionSetting.discriminator(
  "lightingVisibilitySiteConditionsDetectionSettings",
  new mongoose.Schema({ settings: LightingVisibilitySiteConditionsDetectionSchema }),
);



const VehicleTypeDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  vehicle_threshold: confidenceThresholdFields.vehicle_threshold,
  forklift_threshold: confidenceThresholdFields.forklift_threshold,
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  referencePoints: Object,
  obstruction_threshold_sec: { type: Number, default: 0 },
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});

const VehicleTypeDetectionSetting = DetectionSetting.discriminator(
  "vehicleTypeDetectionSettings",
  new mongoose.Schema({ settings: VehicleTypeDetectionSchema }),
);

const LoiteringDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  person_threshold: confidenceThresholdFields.person_threshold,
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  referencePoints: Object,
  obstruction_threshold_sec: { type: Number, default: 0 },
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});

const LoiteringDetectionSetting = DetectionSetting.discriminator(
  "loiteringDetectionSettings",
  new mongoose.Schema({ settings: LoiteringDetectionSchema }),
);


const TableOccupancyDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  person_threshold: confidenceThresholdFields.person_threshold,
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  referencePoints: Object,
  obstruction_threshold_sec: { type: Number, default: 0 },
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});

const TableOccupancyDetectionSetting = DetectionSetting.discriminator(
  "tableOccupancyDetectionSettings",
  new mongoose.Schema({ settings: TableOccupancyDetectionSchema }),
);

const VehicleObstructionDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  vehicle_threshold: confidenceThresholdFields.vehicle_threshold,
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  referencePoints: Object,
  obstruction_threshold_sec: { type: Number, default: 0 },
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});

const VehicleObstructionDetectionSetting = DetectionSetting.discriminator(
  "vehicleObstructionSettings",
  new mongoose.Schema({ settings: VehicleObstructionDetectionSchema }),
);

const UnauthorizedParkingDetectionSchema = VehicleObstructionDetectionSchema.clone();
const UnauthorizedParkingDetectionSetting = DetectionSetting.discriminator(
  "unauthorizedParkingDetectionSettings",
  new mongoose.Schema({ settings: UnauthorizedParkingDetectionSchema }),
);

const FoodServicePPEDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  person_threshold: confidenceThresholdFields.person_threshold,
  emp_floor: confidenceThresholdFields.emp_floor,
  glove_floor: confidenceThresholdFields.glove_floor,
  apron_floor: confidenceThresholdFields.apron_floor,
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
});

const FoodServicePPEDetectionSetting = DetectionSetting.discriminator(
  "foodServicePPEDetectionSettings",
  new mongoose.Schema({ settings: FoodServicePPEDetectionSchema }),
);


const MobilePhoneDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  mobile_phone_confidence: confidenceThresholdFields.mobile_phone_confidence,
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
  zone_name: { type: String, default: "default" },
});

const MobilePhoneDetectionSetting = DetectionSetting.discriminator(
  "mobilePhoneDetectionSettings",
  new mongoose.Schema({ settings: MobilePhoneDetectionSchema }),
);

const carModelDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  // Car model detection only. Comes from the frontend and is forwarded to DS
  // on the /stream detector payload. No default: an unset company stays
  // undefined so it is omitted from the DS request instead of being sent as "".
  company: { type: String, trim: true },
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
  zone_name: { type: String, default: "default" },
});

const carModelDetectionSchemaSetting = DetectionSetting.discriminator(
  "carModelDetectionSettings",
  new mongoose.Schema({ settings: carModelDetectionSchema }),
);

const vehicleCheckInOutSchema = new mongoose.Schema({
  ...zoneConfigsField,
  // Which side of the gate this camera watches. A single camera can cover both
  // directions, hence an array rather than one value — the same shape the
  // attendance check-in/check-out cameras use.
  camType: {
    type: [String],
    enum: ["checkin", "checkout"],
    default: ["checkin"],
  },
  // Minutes before the same vehicle may be recorded again in the same
  // direction, so a car idling under the camera is one event, not fifty.
  revisitCooldownMinutes: { type: Number, default: 5 },
  // The line a vehicle crosses to count as arriving or leaving, as [x, y]
  // pairs — the same point shape referencePoints uses elsewhere in this file.
  line_coordinates: {
    type: [[Number]],
    default: undefined,
  },
  // Which side of that line is "inside". Without it a crossing is directionless
  // and check-in cannot be told from check-out. Same shape as line crossing's.
  inside_reference_point: {
    type: [Number],
    default: undefined,
  },
  // Direction(s) this detection counts, same values line crossing uses. Without
  // this field Mongoose strips settings.count_mode on save, so the UI always
  // reloaded as "entry" regardless of the mode picked.
  count_mode: {
    type: String,
    enum: ["entry", "exit", "all"],
    default: "entry",
  },
  imageRequired: {
    type: Boolean,
    default: true,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
  zone_name: { type: String, default: "default" },
});

const vehicleCheckInOutDetectionSetting = DetectionSetting.discriminator(
  "vehicleCheckInOutSettings",
  new mongoose.Schema({ settings: vehicleCheckInOutSchema }),
);

const attendanceDetectionSchema = new mongoose.Schema({
  ...zoneConfigsField,
  imageRequired: {
    type: Boolean,
    default: false,
  },
  videoLinkRequirement: {
    type: Boolean,
    default: false,
  },
  videoMinLength: Number,
  videoMaxLength: Number,
  videoDuration: Number,
  levelOfImportance: {
    type: String,
    enum: ["low", "moderate", "high"],
    default: "moderate",
  },
  alertThreshold: { type: Number, default: 1 },
  videoResolution: [Number],
  referencePoints: Object,
  metricType: {
    type: String,
    enum: ["gauge", "counter", "binary"],
    default: "gauge",
  },
  zone_name: { type: String, default: "default" },
});

const attendanceDetectionSetting = DetectionSetting.discriminator(
  "faceAuthenticationSettings",
  new mongoose.Schema({ settings: attendanceDetectionSchema }),
);  

const PersonPostureDetectionSetting = DetectionSetting.discriminator(
  "personPostureDetectionSettings",
  new mongoose.Schema({ settings: new mongoose.Schema({
    ...zoneConfigsField,
    referencePoints: Object,
    videoResolution: [Number],
    levelOfImportance: { type: String, enum: ["low", "moderate", "high"], default: "moderate" },
    trigger_on: { type: String, enum: ["sitting", "standing", "both"], default: "both" },
    seat_targets: { type: [{ type: String, enum: POSTURE_SEAT_TARGETS }], default: [] },
    trigger_notification: { type: Boolean, default: true },
    zone_name: String,
  }) }),
);

const PersonSittingOnCanDetectionSetting = DetectionSetting.discriminator(
  "personSittingOnCanDetectionSettings",
  new mongoose.Schema({ settings: new mongoose.Schema({
    ...zoneConfigsField,
    referencePoints: Object,
    videoResolution: [Number],
    levelOfImportance: { type: String, enum: ["low", "moderate", "high"], default: "high" },
    zone_name: String,
    trigger_notification: { type: Boolean, default: true },
  }) }),
);

const SuspendedLoadSetting = DetectionSetting.discriminator(
  "suspendedLoadSettings",
  new mongoose.Schema({ settings: new mongoose.Schema({
    ...zoneConfigsField,
    referencePoints: Object,
    videoResolution: [Number],
    levelOfImportance: { type: String, enum: ["low", "moderate", "high"], default: "high" },
    trigger_notification: { type: Boolean, default: true },
  }) }),
);

const PersonMovementSetting = DetectionSetting.discriminator(
  "personMovementSettings",
  new mongoose.Schema({ settings: new mongoose.Schema({
    person_threshold: confidenceThresholdFields.person_threshold,
  }) }),
);

const PersonIntelligenceSetting = DetectionSetting.discriminator(
  "personTrackingIntelligenceSettings",
  new mongoose.Schema({ settings: new mongoose.Schema({
    ...zoneConfigsField,
    referencePoints: Object,
    videoResolution: [Number],
    person_threshold: confidenceThresholdFields.person_threshold,
  }) }),
);

const PersonTrackingNoFaceAuthSetting = DetectionSetting.discriminator(
  "personTrackingNoFaceAuthSettings",
  new mongoose.Schema({ settings: new mongoose.Schema({
    ...zoneConfigsField,
    referencePoints: Object,
    videoResolution: [Number],
    person_threshold: confidenceThresholdFields.person_threshold,
    theft_role: { type: String, enum: ["off", "billing", "store"] },
    severity: { type: String, enum: ["low", "moderate", "high"] },
    trigger_notification: Boolean,
    theftByCamera: Object,
  }) }),
);

const CansStackDetectionSetting = DetectionSetting.discriminator(
  "cansStackDetectionSettings",
  new mongoose.Schema({ settings: new mongoose.Schema({
    ...zoneConfigsField,
    referencePoints: Object,
    videoResolution: [Number],
    levelOfImportance: { type: String, enum: ["low", "moderate", "high"], default: "high" },
    layers: { type: Number, min: 1, default: 3 },
    trigger_notification: { type: Boolean, default: true },
    zone_name: String,
    // Can-stack has no polygon zones, so alert routing lives directly on the
    // detector settings rather than inside zone_configs.
    whatsappRecipientIds: { type: [mongoose.Schema.Types.ObjectId], default: undefined },
    telegramChatIds: { type: [String], default: [] },
    telegramChatId: { type: String, default: null },
    schedule: { type: Object, default: {} },
  }) }),
);

export {
  PersonMovementSetting,
  PersonTrackingNoFaceAuthSetting,
  PersonIntelligenceSetting,
  PersonSittingOnCanDetectionSetting,
  SuspendedLoadSetting,
  PersonPostureDetectionSetting,
  CansStackDetectionSetting,
  GenderAgeDetectionSetting,
  MachineOpsDetectionSetting,
  DetectionSetting,
  CountPersonsDetectionSetting,
  GenericObjectDetectionSetting,
  MotionDetectionSetting,
  CountVehiclesSetting,
  LoiteringWithoutAuthSetting,
  LoiteringWithAuthSetting,
  UnAuthorisedAccessSetting,
  LineCrossingSetting,
  FireSmokeDetectionSetting,
  PersonFallSickDetectionSetting,
  WeaponDetectionSetting,
  UnattendedBaggageDetectionSetting,
  CrowdDetectionSetting,
  PersonalProtectiveEquipmentSetting,
  DoorDetectionSetting,
  DoorAccessSetting,
  LightDetectionSetting,
  VehiclDetectionSetting,
  DeskAbsenceDetectionSetting,
  GuardAbsenceDetectionSetting,
  GuardSleepingDetectionSetting,
  ConveyorDetectionSetting,
  CrusherDetectionSetting,
  CylinderDetectionSetting,
  WaterSpillageDetectionSetting,
  VehicleTypeDetectionSetting,
  LoiteringDetectionSetting,
  VehicleObstructionDetectionSetting,
  UnauthorizedParkingDetectionSetting,
  TableOccupancyDetectionSetting,
  FoodServicePPEDetectionSetting,
  MobilePhoneDetectionSetting,
  carModelDetectionSchemaSetting,
  vehicleCheckInOutDetectionSetting,
  attendanceDetectionSetting,
  WorkingAtHeightDetectionSetting,
  OilLeakageDetectionSetting,
  EquipmentOilLeakageDetectionSetting,
  VehicleFuelOilLeakageDetectionSetting,
  GunnyBagsMaterialsWrongLocationDetectionSetting,
  SandDustWasteScrapDisposalDetectionSetting,
  UnauthorizedAnimalEntryDetectionSetting,
  SpillsDirtyMessyAreasDetectionSetting,
  LoadingUnloadingStockCountingSetting,
  SackLoadingUnloadingSetting,
  BlurredCameraDetectionSetting,
  DeskSolarShoulderDetectionSetting,
  BoxPackingDetectionSetting,
  CashMovementSetting,
  EmotionDetectionSetting,
  HygieneSanitationFoodSafetyDetectionSetting,
  PitBarricadeDetectionSetting,
  LightingVisibilitySiteConditionsDetectionSetting,
  UniformDetectionSetting,
};
