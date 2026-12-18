import { sackSettingsSchema } from "../../../services/sackLoading.js";
import { acquireDetectionControlLease } from '../../../services/detectionControlLease.js';
import Admin from "../admin/admin.model.js";
import AuthorizedUser from "../authorizedUsers/authorizedUsers.model.js";
import {
  dsLogicNamesFor,
  DETECTION_TYPES,
  isMovementTrackingSetting,
  countPersonsSettings,
  genericObjectDetectionSettings,
  motionDetectionSettings,
  countVehiclesSettings,
  loiteringWithoutAuthSettings,
  loiteringWithAuthSettings,
  unauthorizedAccessSettings,
  lineCrossingSettings,
  fireSmokeDetectionSettings,
  personFallSickDetectionSettings,
  uniformDetectionSettings,
  weaponDetectionSettings,
  unattendedBaggageDetectionSettings,
  crowdDetectionSettings,
  personalProtectiveEquipmentSettings,
  doorDetectionSettings,
  lightDetectionSettings,
  vehicleDetectionSettings,
  deskAbsenceSettings,
  guardAbsenceSettings,
  guardSleepingDetectionSettings,
  conveyorDetectionSettings,
  crusherDetectionSettings,
  cylinderDetectionSettings,
  waterSpillageDetectionSettings,
  toPopulateDetections,
  vehicleObstructionSettings,
  unauthorizedParkingDetectionSettings,
  loiteringDetectionSettings,
  tableOccupancyDetectionSettings,
  foodServicePPEDetectionSettings,
  mobilePhoneDetectionSettings,
  workingAtHeightDetectionSettings,
  oilLeakageDetectionSettings,
  equipmentOilLeakageDetectionSettings,
  vehicleFuelOilLeakageDetectionSettings,
  gunnyBagsMaterialsWrongLocationDetectionSettings,
  sandDustWasteScrapDisposalDetectionSettings,
  unauthorizedAnimalEntryDetectionSettings,
  spillsDirtyMessyAreasDetectionSettings,
  loadingUnloadingStockCountingSettings,
  normalizeStockSettingMode,
  STEEL_STACK_STOCK_SETTING_MODE,
  sackLoadingUnloadingSettings,
  blurredCameraDetectionSettings,
  deskSolarShoulderDetectionSettings,
  boxPackingDetectionSettings,
  cashMovementSettings,
  emotionDetectionSettings,
  genderAgeDetectionSettings,
  machineOpsDetectionSettings,
  hygieneSanitationFoodSafetyDetectionSettings,
  lightingVisibilitySiteConditionsDetectionSettings,
  pitBarricadeDetectionSettings,
  suspendedLoadSettings,
} from "../../../constants/detectionTypes.js";
import { machineOpsSettingsSchema } from '../../../services/machineOps.js';
import pythonService from "../../../services/python.service.js";
import logger from "../../../utils/logger.js";
import Response from "../../../utils/response.js";
import DetectionSettingsValidation from "./detectionSettings.validate.js";
import { rejectAgentGatewayBypass } from "../agentActions/agentGateway.js";
import {
  PersonPostureDetectionSetting,
  PersonSittingOnCanDetectionSetting,
  CansStackDetectionSetting,
  PersonMovementSetting,
  PersonTrackingNoFaceAuthSetting,
  PersonIntelligenceSetting,
  CountPersonsDetectionSetting,
  GenericObjectDetectionSetting,
  MotionDetectionSetting,
  DetectionSetting,
  CountVehiclesSetting,
  LoiteringWithoutAuthSetting,
  LoiteringWithAuthSetting,
  UnAuthorisedAccessSetting,
  LineCrossingSetting,
  FireSmokeDetectionSetting,
  PersonFallSickDetectionSetting,
  UniformDetectionSetting,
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
  GenderAgeDetectionSetting,
  MachineOpsDetectionSetting,
  HygieneSanitationFoodSafetyDetectionSetting,
  PitBarricadeDetectionSetting,
  LightingVisibilitySiteConditionsDetectionSetting,
  SuspendedLoadSetting,
} from "./detectionSettings.model.js";
import Channel from "../channels/channels.model.js";
import {
  SCHEDULE_SOURCE,
  cameraCanBulkToggle,
  cameraDetectorTargetStates,
  isScheduleOpeningTick,
  resolveDesiredDetectionState, manualOverrideFor,
} from "../../../services/detectionSchedule.resolver.js";
import { sendPayloadToUser } from "../../../socket.js";
import mongoose, { Types } from "mongoose";
import {
  assertDetectionLicensed,
  assertCanEnableDetection,
  filterDetectionTypes,
  getAllowedDetectionTypes,
} from "../clientConfig/detectionLicense.service.js";

const modelMap = {
  personPostureDetectionSettings: PersonPostureDetectionSetting,
  personSittingOnCanDetectionSettings: PersonSittingOnCanDetectionSetting,
  cansStackDetectionSettings: CansStackDetectionSetting,
  personMovementSettings: PersonMovementSetting,
  personTrackingNoFaceAuthSettings: PersonTrackingNoFaceAuthSetting,
  personTrackingIntelligenceSettings: PersonIntelligenceSetting,
  countPersonsSettings: CountPersonsDetectionSetting,
  motionDetectionSettings: MotionDetectionSetting,
  genericObjectDetectionSettings: GenericObjectDetectionSetting,
  countVehiclesSettings: CountVehiclesSetting,
  loiteringWithoutAuthSettings: LoiteringWithoutAuthSetting,
  loiteringWithAuthSettings: LoiteringWithAuthSetting,
  unauthorizedAccessSettings: UnAuthorisedAccessSetting,
  lineCrossingSettings: LineCrossingSetting,
  fireSmokeDetectionSettings: FireSmokeDetectionSetting,
  personFallSickDetectionSettings: PersonFallSickDetectionSetting,
  uniformDetectionSettings: UniformDetectionSetting,
  weaponDetectionSettings: WeaponDetectionSetting,
  unattendedBaggageDetectionSettings: UnattendedBaggageDetectionSetting,
  crowdDetectionSettings: CrowdDetectionSetting,
  personalProtectiveEquipmentSettings: PersonalProtectiveEquipmentSetting,
  doorDetectionSettings: DoorDetectionSetting,
  doorAccessSettings: DoorAccessSetting,
  lightDetectionSettings: LightDetectionSetting,
  vehicleDetectionSettings: VehiclDetectionSetting,
  deskAbsenceSettings: DeskAbsenceDetectionSetting,
  guardAbsenceSettings: GuardAbsenceDetectionSetting,
  guardSleepingDetectionSettings: GuardSleepingDetectionSetting,
  conveyorDetectionSettings: ConveyorDetectionSetting,
  crusherDetectionSettings: CrusherDetectionSetting,
  cylinderDetectionSettings: CylinderDetectionSetting,
  waterSpillageDetectionSettings: WaterSpillageDetectionSetting,
  vehicleTypeDetectionSettings: VehicleTypeDetectionSetting,
  loiteringDetectionSettings: LoiteringDetectionSetting,
  vehicleObstructionSettings: VehicleObstructionDetectionSetting,
  unauthorizedParkingDetectionSettings: UnauthorizedParkingDetectionSetting,
  tableOccupancyDetectionSettings: TableOccupancyDetectionSetting,
  mobilePhoneDetectionSettings: MobilePhoneDetectionSetting,
  foodServicePPEDetectionSettings: FoodServicePPEDetectionSetting,
  carModelDetectionSettings: carModelDetectionSchemaSetting,
  vehicleCheckInOutSettings: vehicleCheckInOutDetectionSetting,
  faceAuthenticationSettings: attendanceDetectionSetting,
  workingAtHeightDetectionSettings: WorkingAtHeightDetectionSetting,
  oilLeakageDetectionSettings: OilLeakageDetectionSetting,
  equipmentOilLeakageDetectionSettings: EquipmentOilLeakageDetectionSetting,
  vehicleFuelOilLeakageDetectionSettings: VehicleFuelOilLeakageDetectionSetting,
  gunnyBagsMaterialsWrongLocationDetectionSettings: GunnyBagsMaterialsWrongLocationDetectionSetting,
  sandDustWasteScrapDisposalDetectionSettings: SandDustWasteScrapDisposalDetectionSetting,
  unauthorizedAnimalEntryDetectionSettings: UnauthorizedAnimalEntryDetectionSetting,
  spillsDirtyMessyAreasDetectionSettings: SpillsDirtyMessyAreasDetectionSetting,
  loadingUnloadingStockCountingSettings: LoadingUnloadingStockCountingSetting,
  sackLoadingUnloadingSettings: SackLoadingUnloadingSetting,
  blurredCameraDetectionSettings: BlurredCameraDetectionSetting,
  deskSolarShoulderDetectionSettings: DeskSolarShoulderDetectionSetting,
  boxPackingDetectionSettings: BoxPackingDetectionSetting,
  cashMovementSettings: CashMovementSetting,
  emotionDetectionSettings: EmotionDetectionSetting,
  genderAgeDetectionSettings: GenderAgeDetectionSetting,
  machineOpsDetectionSettings: MachineOpsDetectionSetting,
  hygieneSanitationFoodSafetyDetectionSettings: HygieneSanitationFoodSafetyDetectionSetting,
  pitBarricadeDetectionSettings: PitBarricadeDetectionSetting,
  lightingVisibilitySiteConditionsDetectionSettings: LightingVisibilitySiteConditionsDetectionSetting,
  suspendedLoadSettings: SuspendedLoadSetting,
};

const DEFAULT_DETECTION_SCHEDULE = { mode: "always" };
const DEFAULT_SCHEDULE_TIMEZONE = "Asia/Kolkata";
const SCHEDULE_TOGGLE_RETRY_ATTEMPTS = 4;
const SCHEDULE_TOGGLE_RETRY_DELAY_MS = 10000;

const isMongoObjectId = (value) => /^[a-f\d]{24}$/i.test(String(value || "").trim());

const resolveAdminObjectId = async ({
  adminId,
  userId,
  channelUserId,
}) => {
  if (isMongoObjectId(adminId)) return String(adminId);

  const resolvedUserId = [userId, channelUserId]
    .map((value) => String(value || "").trim())
    .find(Boolean);
  if (!resolvedUserId) return adminId ? String(adminId) : undefined;

  const admin = await Admin.findOne({ user_id: resolvedUserId }).select("_id").lean();
  return admin?._id ? String(admin._id) : (adminId ? String(adminId) : undefined);
};

const getDetectionSchedule = (channel, settingType) =>
  channel?.detections?.[settingType]?.schedule || DEFAULT_DETECTION_SCHEDULE;

const buildSchedulePayload = (channel, settingType) => ({
  channelId: channel?._id,
  channelName: channel?.customName || channel?.name,
  enabled: channel?.detections?.[settingType]?.enabled || false,
  schedule: getDetectionSchedule(channel, settingType),
});

const buildFetchUiData = (detectionSetting, linkedCameras = []) => {
  const settings = detectionSetting?.settings?.toObject?.()
    || detectionSetting?.settings
    || {};

  const {
    ocr_min_confidence: _ocrMinConfidence,
    ...displaySettings
  } = settings;

  const activeCameraCount = linkedCameras.filter(
    (channel) => channel?.detections?.[detectionSetting?.settingType]?.enabled === true,
  ).length;

  const primarySchedule =
    linkedCameras.find(
      (channel) => channel?.detections?.[detectionSetting?.settingType]?.schedule,
    )?.detections?.[detectionSetting?.settingType]?.schedule || DEFAULT_DETECTION_SCHEDULE;

  return {
    detectionName: DETECTION_TYPES[detectionSetting?.settingType],
    status: activeCameraCount > 0 ? "Active" : "Paused",
    schedule: primarySchedule,
    appliedCameras: linkedCameras.length,
    activeCameras: activeCameraCount,
    settings: displaySettings,
  };
};

const getAdminScheduleTimezone = async (adminId) => {
  if (!adminId) return DEFAULT_SCHEDULE_TIMEZONE;

  const admin = await Admin.findById(adminId).select("timezone").lean();
  return admin?.timezone || DEFAULT_SCHEDULE_TIMEZONE;
};

const GLOBAL_SCHEDULE_BULK_ENDPOINTS = {
  resume: "POST /stream/resume-all + POST /api/v1/cameras/resume-all",
  stop: "POST /stream/stop-all + POST /api/v1/cameras/stop-all",
};

/**
 * Mirrors the v1 emitter so a save/update made through v2 is visible in the UI
 * with the same DS call trace. Kept local and additive — the v2 execution flow
 * is otherwise untouched.
 */
const emitDetectionScheduleState = async (req, channel, detectionSetting, source, ds = {}) => {
  try {
    const adminId = req?.verified?.userData?.adminId;
    const userId = req?.verified?.userData?.user_id;
    const settingType = detectionSetting?.settingType;
    const link = channel?.detections?.[settingType];

    if (!adminId || !userId || !channel?._id || !detectionSetting?._id || !link) return;

    await sendPayloadToUser(userId, `detectionSchedule_${adminId}`, {
      source,
      ...buildSchedulePayload(channel, settingType),
      channelId: channel._id.toString(),
      channelName: channel.customName || channel.name,
      detectionSettingId: detectionSetting._id.toString(),
      settingType,
      detectionName: DETECTION_TYPES[settingType] || settingType,
      enabled: link.enabled === true,
      at: new Date().toISOString(),
      operation: ds.operation ?? null,
      status: ds.status ?? "success",
      scheduleSource: ds.scheduleSource ?? null,
      dsEndpoint: ds.endpoint ?? null,
      dsResponse: ds.response ?? null,
      dsError: ds.error ?? null,
    });
  } catch (error) {
    logger.error(`[DETECTION_SCHEDULE] emit failed: ${error?.message}`);
  }
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const normalizeTelegramChatIds = (ids, fallbackId = null) => {
  const normalizedIds = Array.isArray(ids)
    ? [...new Set(ids.map((id) => String(id || "").trim()).filter(Boolean))]
    : [];

  if (normalizedIds.length) return normalizedIds;

  const normalizedFallback = String(fallbackId || "").trim();
  return normalizedFallback ? [normalizedFallback] : [];
};

const normalizeTelegramSettings = (settings = {}) => {
  if (!settings || typeof settings !== "object") return settings;

  const telegramChatIds = normalizeTelegramChatIds(
    settings.telegramChatIds,
    settings.telegramChatId,
  );

  const zoneConfigs = Array.isArray(settings.zone_configs)
    ? settings.zone_configs.map((zoneConfig) => {
      const zoneTelegramChatIds = normalizeTelegramChatIds(
        zoneConfig?.telegramChatIds,
        zoneConfig?.telegramChatId,
      );

      return {
        ...zoneConfig,
        telegramChatIds: zoneTelegramChatIds,
        telegramChatId: zoneTelegramChatIds[0] || null,
      };
    })
    : settings.zone_configs;

  return {
    ...settings,
    telegramChatIds,
    telegramChatId: telegramChatIds[0] || null,
    zone_configs: zoneConfigs,
  };
};

const validateDoorAccessPeople = async (settings, adminId) => {
  const { error } = DetectionSettingsValidation.validateDoorAccessSettings(settings);
  if (error) return error.message;
  const ids = settings.zone_configs[0].allowedPersonIds ?? [];
  if (!ids.length) return null;
  const count = await AuthorizedUser.countDocuments({
    _id: { $in: ids },
    adminId,
    verified: true,
    status: { $ne: "suspended" },
    liveDemoData: { $ne: true },
  });
  return count === ids.length ? null : "Select active, registered users from this account.";
};

const applyNormalizedTelegramSettings = (target, incomingSettings = {}) => {
  const normalizedSettings = normalizeTelegramSettings(incomingSettings);
  const settings = {
    ...(target.settings?.toObject?.() || target.settings || {}),
    ...normalizedSettings,
  };
  if (target.settingType === "loadingUnloadingStockCountingSettings" && settings.settingMode === null) {
    delete settings.settingMode;
  }
  if (target.settingType === "machineOpsDetectionSettings" && settings.machine_type === null) {
    delete settings.whatsappRecipientIds;
    delete settings.schedule;
  }
  target.settings = settings;

  target.markModified("settings");
  target.markModified("settings.telegramChatIds");
  target.markModified("settings.telegramChatId");
  target.markModified("settings.zone_configs");

  return normalizedSettings;
};

const buildNormalizedDetectionSettingResponse = (detectionSetting) => {
  if (!detectionSetting) return detectionSetting;

  const serialized = detectionSetting?.toObject?.() || detectionSetting?._doc || detectionSetting;
  const settingType = serialized.settingType;
  const saved = DetectionSettingsValidation.extractModelThresholds(settingType, { [settingType]: serialized.modelThresholds || {} });
  const fallback = Object.keys(saved).length ? saved : DetectionSettingsValidation.extractModelThresholds(settingType, { [settingType]: serialized.settings || {} });
  return {
    ...serialized,
    settings: normalizeTelegramSettings(serialized?.settings || {}),
    hasSavedModelThresholds: Object.keys(fallback).length > 0,
  };
};

const handleDetectionStartStopWithRetry = async (args) => {
  let lastError;

  for (let attempt = 1; attempt <= SCHEDULE_TOGGLE_RETRY_ATTEMPTS; attempt += 1) {
    try {
      return await pythonService.handleDetectionStartStop(...args);
    } catch (error) {
      // Invalid AI credentials (401) need a configuration fix and a server at
      // capacity (503) needs time, not a retry seconds later.
      if ([401, 503].includes(error?.response?.status)) throw error;
      lastError = error;
      if (attempt < SCHEDULE_TOGGLE_RETRY_ATTEMPTS) {
        await sleep(SCHEDULE_TOGGLE_RETRY_DELAY_MS * attempt);
      }
    }
  }

  throw lastError;
};

const updateModelThresholds = async (detectionSetting, backendResponse) => {
  const thresholds = DetectionSettingsValidation.extractModelThresholds(
    detectionSetting?.settingType,
    backendResponse?.model_thresholds,
  );

  if (!Object.keys(thresholds).length) return;

  const currentModelThresholds =
    detectionSetting.modelThresholds?.toObject?.()
    || detectionSetting.modelThresholds
    || {};

  detectionSetting.modelThresholds = {
    ...currentModelThresholds,
    ...thresholds,
  };
  detectionSetting.markModified("modelThresholds");
  await detectionSetting.save();
};

const resetDetectorAliasesBySettingType = {
  foodServicePPEDetectionSettings: "foodServicePPEDetection",
  unauthorizedAccessSettings: "zoneIntrusionSettings",
  deskAbsenceSettings: "deskAbsenceDetection",
  tableOccupancyDetectionSettings: "tableOccupancySettings",
  vehicleDetectionSettings: "numberPlateDetectionSettings",
};

const getResetDetectorName = (settingType) =>
  resetDetectorAliasesBySettingType[settingType] || settingType;

const applyResetThresholds = async (detectionSetting, thresholds) => {
  if (!Object.keys(thresholds).length) return;

  const currentSettings =
    detectionSetting.settings?.toObject?.() || detectionSetting.settings || {};
  const currentModelThresholds =
    detectionSetting.modelThresholds?.toObject?.()
    || detectionSetting.modelThresholds
    || {};

  detectionSetting.settings = {
    ...currentSettings,
    ...thresholds,
  };
  detectionSetting.modelThresholds = {
    ...currentModelThresholds,
    ...thresholds,
  };
  detectionSetting.markModified("settings");
  detectionSetting.markModified("modelThresholds");
  await detectionSetting.save();
};

class DetectionSettingService {
  async getDetectionTypes(req, res, _next) {
    try {
      // Detection-visibility restriction. This endpoint is what every V2
      // detection picker, engine filter and card grid is built from, so
      // narrowing it here hides unlicensed detections across the whole admin UI
      // instead of each screen having to remember to filter.
      const allowedTypes = await getAllowedDetectionTypes({
        adminId: req?.verified?.userData?.adminId,
        userId: req?.verified?.userData?.user_id,
      });

      // Optional `?search=` narrows the licensed catalogue server-side. Matched
      // against the display name AND the settingType key, because the two often
      // share no words — "vehicle" has to reach vehicleDetectionSettings even
      // though it is labelled "ANPR Detection".
      const search = String(req?.query?.search ?? "").trim().toLowerCase();
      const detectionTypes = filterDetectionTypes(allowedTypes);

      return res.status(200).json(
        Response.userSuccessResp("Detection types fetched successfully", {
          detectionTypes: search
            ? Object.fromEntries(
                Object.entries(detectionTypes).filter(
                  ([settingType, label]) =>
                    String(label).toLowerCase().includes(search) ||
                    settingType.toLowerCase().includes(search),
                ),
              )
            : detectionTypes,
        }),
      );
    } catch (error) {
      logger.error("Error fetching detection types:", error);
      return res
        .status(500)
        .json(
          Response.errorResp("Failed to fetch detection types", error.message),
        );
    }
  }

  async createDetectionSettings(req, res, _next) {
    try {
      if (rejectAgentGatewayBypass(req, res)) return;
      const user_id = req?.verified?.userData?.user_id;

      // 1. Validate input
      const { error, value } =
        DetectionSettingsValidation.createDetectionSettingsValidation(req.body);

      if (error) {
        return res
          .status(400)
          .json(Response.userFailResp("Validation Failed", error.message));
      }

      const newDetectorValidation = DetectionSettingsValidation.validateNewDetectorSettings(value.settingType, value.settings);
      if (newDetectorValidation.error) return res.status(value.settingType === 'suspendedLoadSettings' ? 422 : 400).json(Response.userFailResp('Validation Failed', newDetectorValidation.error.message));

      const thresholdValidation =
        DetectionSettingsValidation.validateConfidenceThresholds(
          value.settingType,
          value.settings,
        );

      if (thresholdValidation.error) {
        return res
          .status(400)
          .json(
            Response.userFailResp(
              "Validation Failed",
              thresholdValidation.error.message,
            ),
          );
      }

      const lineCrossingValidation =
        DetectionSettingsValidation.validateLineCrossingSettings(
          value.settingType,
          value.settings,
        );

      if (lineCrossingValidation.error) {
        return res
          .status(400)
          .json(
            Response.userFailResp(
              "Validation Failed",
              lineCrossingValidation.error.message,
            ),
          );
      }

      const hygieneValidation = DetectionSettingsValidation.validateHygieneSettings(value.settingType, value.settings);
      if (value.settingType === 'sackLoadingUnloadingSettings' && value.settings) {
        const validation = sackSettingsSchema.validate(value.settings, { convert: false });
        if (validation.error) return res.status(400).json(Response.userFailResp('Validation Failed', validation.error.message));
      }
      if (value.settingType === 'machineOpsDetectionSettings' && value.settings) {
        const machineValidation = machineOpsSettingsSchema.validate(value.settings, { convert: false });
        if (machineValidation.error) return res.status(400).json(Response.userFailResp('Validation Failed', machineValidation.error.message));
      }
      const genderAgeValidation = DetectionSettingsValidation.validateGenderAgeSettings(value.settingType, value.settings);
      if (genderAgeValidation.error) return res.status(400).json(Response.userFailResp("Validation Failed", genderAgeValidation.error.message));
      if (genderAgeValidation.value && value.settings) value.settings = genderAgeValidation.value;
      const emotionValidation = DetectionSettingsValidation.validateEmotionSettings(value.settingType, value.settings);
      if (emotionValidation.error) return res.status(400).json(Response.userFailResp("Validation Failed", emotionValidation.error.message));
      if (hygieneValidation.error) {
        return res.status(400).json(Response.userFailResp("Validation Failed", hygieneValidation.error.message));
      }
      const uniformValidation = DetectionSettingsValidation.validateUniformSettings(value.settingType, value.settings, true);
      if (uniformValidation.error) return res.status(400).json(Response.userFailResp("Validation Failed", uniformValidation.error.message));
      const lightingValidation = DetectionSettingsValidation.validateLightingSettings(value.settingType, value.settings);
      if (lightingValidation.error) {
        return res.status(400).json(Response.userFailResp("Validation Failed", lightingValidation.error.message));
      }

      const doorValidation = DetectionSettingsValidation.validateDoorSettings(value.settingType, value.settings);
      if (doorValidation.error) {
        return res.status(400).json(Response.userFailResp("Validation Failed", doorValidation.error.message));
      }

      // 2. Check if admin is allowed to use this detection type
      // resolveAdminObjectId falls back to the owning channel's user_id when
      // the token carries neither a valid adminId nor a user_id. There is no
      // `channel` binding in this function -- and optional chaining guards a
      // null/undefined VALUE, not an undeclared identifier -- so `channel?.x`
      // threw ReferenceError and every create 500'd as "Detection settings
      // creation failed". Load the channel the setting is being attached to.
      const targetChannel = await Channel.findOne({
        _id: { $in: [].concat(value.channelId || []) },
        nvrId: value.NVRId,
      })
        .select("userId")
        .lean();

      const adminId = await resolveAdminObjectId({
        adminId: req?.verified?.userData?.adminId,
        userId: req?.verified?.userData?.user_id,
        channelUserId: targetChannel?.userId,
      });
      // Detection-visibility restriction. The superadmin decides which
      // detections exist for a client; creating a setting for one they were
      // never given is refused here rather than only being hidden in the UI.
      // (This supersedes the never-enabled Admin.detectionConfig check that
      // sat here — that map only ever held display-name overrides.)
      const licensed = await assertDetectionLicensed({
        adminId,
        userId: req?.verified?.userData?.user_id,
        channelUserId: targetChannel?.userId,
        settingType: value.settingType,
      });
      if (!licensed.ok) {
        return res
          .status(403)
          .json(Response.accessDeniedResp(licensed.message, { code: licensed.code }));
      }

      if (value.settingType === "doorAccessSettings") {
        const cameraId = String(value.channelId[0]);
        if (value.channelId.length !== 1 || String(targetChannel?.userId) !== String(user_id)
          || !value.settings?.referencePoints?.[cameraId]) {
          return res.status(422).json(Response.userFailResp("Door Access requires one camera owned by this account."));
        }
        const error = await validateDoorAccessPeople(value.settings, adminId);
        if (error) return res.status(422).json(Response.userFailResp("Validation failed", error));
      }

      // 3. Save to DB for each channelId
      const data = { ...value, userId: user_id };

      const existing = await DetectionSetting.findOne({
        name: data.name,
        settingType: data.settingType,
        userId: user_id,
      });
      // if (existing) {
      //   return res
      //     .status(400)
      //     .json(
      //       Response.userFailResp(
      //         "A detection setting with this name already exists."
      //       )
      //     );
      // }

      const savedDetectionSettings =
        await DetectionSettingService.saveDetectionSettings(data);

      // 3. Return success
      return res.status(201).json(
        Response.userSuccessResp("Detection settings created successfully", {
          savedDetectionSettings,
        }),
      );
    } catch (error) {
      logger.error(`Error creating detection settings requestId=${req.header?.("x-request-id") || "none"}:`, error);
      return res
        .status(500)
        .json(
          Response.errorResp(
            "Detection settings creation failed",
            error.message,
          ),
        );
    }
  }

  // Static method to save to appropriate discriminator model
  static async saveDetectionSettings(payload) {
    const {
      settingType,
      settings,
      channelId: channelIds,
      NVRId,
      ...baseData
    } = payload;

    const Model = modelMap[settingType];
    if (!Model) {
      throw new Error(`Unsupported detection type: ${settingType}`);
    }

    const savedDetections = [];
    const skippedChannels = [];

    // Check if any channel already has this detection type enabled
    const existingChannels = await Channel.find({
      _id: { $in: channelIds },
      nvrId: NVRId,
    });

    for (const channel of existingChannels) {
      if (channel.detections?.[settingType]?.enabled) {
        throw new Error(
          `Channel '${channel.name}' already has ${DETECTION_TYPES[settingType] || settingType
          } enabled.`,
        );
      }
    }

    // Create detection
    const detectionDoc = new Model({
      ...baseData,
      settingType,
      settings: {},
    });

    applyNormalizedTelegramSettings(detectionDoc, settings);

    const savedDetection = await detectionDoc.save();

    for (const channelId of channelIds) {
      try {
        const channel = await Channel.findOne({ _id: channelId, nvrId: NVRId });
        if (!channel) {
          skippedChannels.push({ channelId, reason: "Channel not found" });
          continue;
        }

        if (channel.detections?.[settingType]?.enabled) {
          skippedChannels.push({
            channelId,
            channelName: channel.name,
            reason: `${DETECTION_TYPES[settingType]} already linked`,
          });
          continue;
        }

        // Link to channel
        if (!channel.detections) channel.detections = {};
        channel.detections[settingType] = {
          id: savedDetection._id,
          enabled: false,
        };

        await channel.save();

        savedDetections.push({
          channelId,
          channelName: channel.name,
          detection: savedDetection,
        });
      } catch (err) {
        skippedChannels.push({ channelId, reason: err.message });
      }
    }

    return {
      saved: savedDetections,
      skipped: skippedChannels,
    };
  }

  async resetAllDetections(req, res, _next) {
    if (rejectAgentGatewayBypass(req, res)) return;
    return this.resetAdminConfiguration(req, res, "detections");
  }

  async resetAllCameraTypes(req, res, _next) {
    if (rejectAgentGatewayBypass(req, res)) return;
    return this.resetAdminConfiguration(req, res, "camera-types");
  }

  async resetAdminConfiguration(req, res, target) {
    if (rejectAgentGatewayBypass(req, res)) return;
    const user = req.verified?.userData;
    if (!user || user.memberId || !isMongoObjectId(user.adminId) || !user.user_id) {
      return res.status(403).json(Response.accessDeniedResp("An admin account is required for this reset"));
    }
    if (req.body?.confirm !== true) {
      return res.status(400).json(Response.userFailResp("Confirm the reset before continuing"));
    }

    let stoppedAll = false;
    let detectionLease;
    try {
      detectionLease = await acquireDetectionControlLease(user.adminId, 'reset');
      if (!detectionLease) return res.status(409).json(Response.userFailResp('Another detection action is running'));
      // Scope comes exclusively from authentication, never request IDs/filters.
      const owner = await Admin.findOne({ _id: user.adminId, user_id: String(user.user_id) }).select("_id").lean();
      if (!owner) return res.status(403).json(Response.accessDeniedResp("Admin account mismatch"));

      try {
        await pythonService.stopAdminPipelines(String(owner._id), target);
      } catch (error) {
        logger.error(`Reset ${target}: DS stop failed for admin ${owner._id}: ${error.message}`);
        return res.status(502).json(Response.errorResp(
          "The detection service did not confirm the stop. Saved settings and camera types were retained. Please retry.",
          error.message,
        ));
      }
      stoppedAll = true;

      const scope = { userId: String(user.user_id) };
      if (target === "camera-types") {
        await Channel.updateMany(scope, { $set: { checkType: "none" } });
        return res.status(200).json(Response.userSuccessResp("Face authentication stopped and all camera types reset to None"));
      }
      // Include every owned camera, even inactive cameras and cameras hidden by
      // the current page filters. Removing links also removes local schedules
      // and overrides. Face-auth belongs to the separate camera-type action.
      await Channel.updateMany(scope, [{ $set: {
        detectionBulkPaused: false, detectionBulkPauseExceptions: [], detectionResumeTypes: [],
        detections: { $arrayToObject: { $filter: {
          input: { $objectToArray: { $ifNull: ["$detections", {}] } },
          as: "link", cond: { $eq: ["$$link.k", "faceAuthenticationSettings"] },
        } } },
        control: { $cond: [{ $eq: ["$detections.faceAuthenticationSettings.enabled", true] }, 1, 0] },
      } }]);
      await DetectionSetting.deleteMany({ ...scope, settingType: { $ne: "faceAuthenticationSettings" } });
      await Admin.updateOne({ _id: user.adminId }, { $unset: { detectionBulkJob: 1 } });
      return res.status(200).json(Response.userSuccessResp("All object detections stopped and settings reset successfully"));
    } catch (error) {
      logger.error(`Reset all detections failed for admin ${user.adminId}: ${error.message}`);
      return res.status(500).json(Response.errorResp(
        stoppedAll
          ? "Detections were stopped, but the settings reset could not be completed. Please retry."
          : "Could not reset all detections. Please retry.",
        error.message,
      ));
    } finally {
      if (detectionLease) await detectionLease.release().catch(error => logger.error(`Reset lock release failed: ${error.message}`));
    }
  }

  async deleteDetectionSettings(req, res, _next) {
    try {
      if (rejectAgentGatewayBypass(req, res)) return;
      const { id } = req.params;
      const user_id = req?.verified?.userData?.user_id;

      // 1. Find the detection setting
      const detectionSetting = await DetectionSetting.findOne({
        _id: id,
        userId: user_id,
      });

      if (!detectionSetting) {
        return res
          .status(404)
          .json(Response.userFailResp("Detection setting not found"));
      }

      const settingType = detectionSetting.settingType;
      const channelId = req?.query?.channelId || req?.body?.channelId;

      // A DetectionSetting can be shared by multiple cameras. Stop it only on
      // the requested camera; legacy callers without channelId still select
      // every linked camera below.
      const linkedChannelQuery = {
        [`detections.${settingType}.id`]: id,
      };
      if (channelId) linkedChannelQuery._id = channelId;

      const linkedChannels = await Channel.find(linkedChannelQuery).populate("nvrId");
      if (channelId && linkedChannels.length === 0) {
        return res.status(404).json(
          Response.userFailResp("Detection setting is not linked to this camera"),
        );
      }
      const stopFailures = [];

      for (const channel of linkedChannels) {
        if (channel?.detections?.[settingType]?.enabled !== true) continue;

        try {
          const adminId = await resolveAdminObjectId({
            adminId: req?.verified?.userData?.adminId,
            userId: user_id,
            channelUserId: channel?.userId,
          });
          await pythonService.handleDetectionStartStop(
            channel,
            adminId,
            false,
            settingType,
          );
        } catch (error) {
          logger.error(
            `Failed to stop ${settingType} before deleting setting ${id} ` +
              `from channel ${channel?._id}:`,
            error,
          );
          stopFailures.push({
            channelId: String(channel?._id || ""),
            message: error?.response?.data?.message || error?.message || "Stop failed",
          });
        }
      }

      if (stopFailures.length) {
        return res.status(502).json(
          Response.errorResp(
            "Detection settings were not deleted because one or more running detectors could not be stopped",
            JSON.stringify(stopFailures),
          ),
        );
      }

      if (channelId) {
        await Channel.updateOne(
          { _id: channelId, [`detections.${settingType}.id`]: id },
          { $unset: { [`detections.${settingType}`]: 1 } },
        );

        const remainingLinkedCameras = await Channel.countDocuments({
          [`detections.${settingType}.id`]: id,
        });
        const deletedSetting = remainingLinkedCameras === 0;

        if (deletedSetting) {
          await DetectionSetting.deleteOne({ _id: id });
        } else {
          await DetectionSetting.updateOne(
            { _id: id },
            { $unset: { [`settings.referencePoints.${channelId}`]: 1 } },
          );
        }

        return res.status(200).json(
          Response.userSuccessResp("Detection settings reset for camera successfully", {
            channelId,
            deletedSetting,
            remainingLinkedCameras,
          }),
        );
      }

      // Legacy callers without channelId retain the previous global-delete
      // behavior. client_v2 always supplies channelId for camera resets.
      await Channel.updateMany(
        { [`detections.${settingType}.id`]: id },
        { $unset: { [`detections.${settingType}`]: 1 } },
      );

      // 3. Delete the detection setting
      await DetectionSetting.deleteOne({ _id: id });

      return res
        .status(200)
        .json(
          Response.userSuccessResp("Detection settings deleted successfully"),
        );
    } catch (error) {
      logger.error("Error deleting detection settings:", error);
      return res
        .status(500)
        .json(
          Response.errorResp(
            "Failed to delete detection settings",
            error.message,
          ),
        );
    }
  }
  async updateDetectionSettings(req, res, _next) {
    try {
      if (rejectAgentGatewayBypass(req, res)) return;
      const { id } = req.params;
      const user_id = req?.verified?.userData?.user_id;
      const value = { ...req.body };

      const detectionSetting = await DetectionSetting.findOne({
        _id: id,
        userId: user_id,
      });

      if (!detectionSetting) {
        return res
          .status(404)
          .json(Response.userFailResp("Detection setting not found"));
      }

      const settingType = detectionSetting.settingType;
      const anonymousTracking = settingType === "personTrackingNoFaceAuthSettings";
      const trackingSettings = anonymousTracking || settingType === "personTrackingIntelligenceSettings";

      // Detection-visibility restriction — a setting whose type has been taken
      // away from this client is read-only from here on.
      const licensed = await assertDetectionLicensed({
        adminId: req?.verified?.userData?.adminId,
        userId: user_id,
        channelUserId: detectionSetting?.userId,
        settingType,
      });
      if (!licensed.ok) {
        return res
          .status(403)
          .json(Response.accessDeniedResp(licensed.message, { code: licensed.code }));
      }

      if (value.settings && typeof value.settings === "object") {
        if (settingType === "cashMovementSettings" || trackingSettings || (settingType === "loadingUnloadingStockCountingSettings" && (
          normalizeStockSettingMode(value.settings.settingMode) === STEEL_STACK_STOCK_SETTING_MODE ||
          normalizeStockSettingMode(detectionSetting.settings?.settingMode) === STEEL_STACK_STOCK_SETTING_MODE
        ))) {
          value.settings = { ...(detectionSetting.settings?.toObject?.() || detectionSetting.settings), ...value.settings };
          if (anonymousTracking && value.settings.theftByCamera && typeof value.settings.theftByCamera === "object" && !Array.isArray(value.settings.theftByCamera)) {
            value.settings.theftByCamera = { ...detectionSetting.settings?.theftByCamera, ...value.settings.theftByCamera };
          }
        }
        let settingsToValidate = value.settings;
        if (settingType === "personalProtectiveEquipmentSettings") {
          const savedSettings = detectionSetting.settings?.toObject?.() || {};
          const savedZones = savedSettings.zone_configs?.map(({ required_items, ...zone }) =>
            required_items?.length ? { ...zone, required_items } : zone);
          settingsToValidate = { ...savedSettings, zone_configs: savedZones, ...value.settings };
        }
        const newDetectorValidation = DetectionSettingsValidation.validateNewDetectorSettings(settingType, settingsToValidate);
        if (newDetectorValidation.error) return res.status(settingType === 'suspendedLoadSettings' ? 422 : 400).json(Response.userFailResp('Validation Failed', newDetectorValidation.error.message));
        const thresholdValidation =
          DetectionSettingsValidation.validateConfidenceThresholds(
            settingType,
            value.settings,
          );

        if (thresholdValidation.error) {
          return res
            .status(400)
            .json(
              Response.userFailResp(
                "Validation Failed",
                thresholdValidation.error.message,
              ),
            );
        }

        const doorValidation = DetectionSettingsValidation.validateDoorSettings(settingType, value.settings);
        if (doorValidation.error) {
          return res.status(400).json(Response.userFailResp("Validation Failed", doorValidation.error.message));
        }
      }

      const hygieneValidation = DetectionSettingsValidation.validateHygieneSettings(settingType, value.settings);
      if ((value.settingType || settingType) === 'sackLoadingUnloadingSettings' && value.settings) {
        const validation = sackSettingsSchema.validate(value.settings, { convert: false });
        if (validation.error) return res.status(400).json(Response.userFailResp('Validation Failed', validation.error.message));
      }
      const genderAgeValidation = DetectionSettingsValidation.validateGenderAgeSettings(settingType, value.settings);
      if (genderAgeValidation.error) return res.status(400).json(Response.userFailResp("Validation Failed", genderAgeValidation.error.message));
      if (genderAgeValidation.value && value.settings) value.settings = genderAgeValidation.value;
      const emotionValidation = DetectionSettingsValidation.validateEmotionSettings(settingType, value.settings);
      if (emotionValidation.error) return res.status(400).json(Response.userFailResp("Validation Failed", emotionValidation.error.message));
      if (hygieneValidation.error) {
        return res.status(400).json(Response.userFailResp("Validation Failed", hygieneValidation.error.message));
      }
      const lightingValidation = DetectionSettingsValidation.validateLightingSettings(settingType, value.settings);
      if (lightingValidation.error) {
        return res.status(400).json(Response.userFailResp("Validation Failed", lightingValidation.error.message));
      }

      const isDoorAccess = settingType === "doorAccessSettings";
      if (isDoorAccess && (value.settings || value.channelId)) {
        const camera = await Channel.findOne({ userId: user_id, "detections.doorAccessSettings.id": id }).select("_id nvrId").lean();
        if (!camera || (value.channelId && (!Array.isArray(value.channelId) || value.channelId.length !== 1
          || String(value.channelId[0]) !== String(camera._id) || String(value.NVRId) !== String(camera.nvrId)))) {
          return res.status(422).json(Response.userFailResp("Door Access settings must stay on the linked camera."));
        }
        value.settings = { ...detectionSetting.settings?.toObject(), ...value.settings };
        if (!value.settings.referencePoints?.[String(camera._id)]) {
          return res.status(422).json(Response.userFailResp("Draw the Door Access zone on the linked camera."));
        }
        const adminId = await resolveAdminObjectId({
          adminId: req?.verified?.userData?.adminId,
          userId: user_id,
        });
        const error = await validateDoorAccessPeople(value.settings, adminId);
        if (error) return res.status(422).json(Response.userFailResp("Validation failed", error));
      }

      // Update base fields
      ["name", "enabled", "alerts"].forEach((field) => {
        if (value[field] !== undefined) {
          detectionSetting[field] = value[field];
        }
      });

      // Update nested settings
      if (value.settings && typeof value.settings === "object") {
        let nextSettings = value.settings;
        if (settingType === 'machineOpsDetectionSettings') {
          nextSettings = { ...(detectionSetting.settings?.toObject?.() || detectionSetting.settings), ...nextSettings };
          const machineValidation = machineOpsSettingsSchema.validate(nextSettings, { convert: false });
          if (machineValidation.error) return res.status(400).json(Response.userFailResp('Validation Failed', machineValidation.error.message));
        }
        applyNormalizedTelegramSettings(detectionSetting, nextSettings);
      }

      if (isDoorAccess) await detectionSetting.validate();

      // Validate the merged zones before changing any camera links.
      const finalUniformValidation = DetectionSettingsValidation.validateUniformSettings(settingType, detectionSetting.settings, true);
      if (finalUniformValidation.error) return res.status(400).json(Response.userFailResp("Validation Failed", finalUniformValidation.error.message));

      const saved = [];
      const skipped = [];

      if (!isDoorAccess && Array.isArray(value.channelId) && value.NVRId) {
        const newChannelIds = value.channelId.map(String);

        // Get all channels linked to this setting
        const previouslyLinkedChannels = await Channel.find({
          [`detections.${settingType}.id`]: id,
        });

        const previouslyLinkedIds = previouslyLinkedChannels.map((ch) =>
          String(ch._id),
        );

        // If there's any change (new or removed channels), unlink old ones
        const channelsToUnlink = previouslyLinkedIds.filter(
          (id) => !newChannelIds.includes(id),
        );

        if (channelsToUnlink.length) {
          await Channel.updateMany(
            {
              _id: { $in: channelsToUnlink },
              [`detections.${settingType}.id`]: id,
            },
            { $unset: { [`detections.${settingType}`]: "" } },
          );
        }

        for (const chId of newChannelIds) {
          const channel = await Channel.findOne({
            _id: chId,
            nvrId: value.NVRId,
          });

          if (!channel) {
            skipped.push({ channelId: chId, reason: "Channel not found" });
            continue;
          }

          const existingLink = channel.detections?.[settingType];

          if (
            existingLink?.id &&
            existingLink?.id?.toString() === id &&
            existingLink?.enabled
          ) {
            skipped.push({
              channelId: chId,
              channelName: channel.name,
              reason: `${DETECTION_TYPES[settingType]} already linked`,
            });
            continue;
          }

          // if (existingLink?.id) {
          //   skipped.push({
          //     channelId: chId,
          //     channelName: channel.name,
          //     reason: `${DETECTION_TYPES[settingType]} already linked to another detection`,
          //   });
          //   continue;
          // }

          // Link detection
          if (!channel.detections) channel.detections = {};
          channel.detections[settingType] = {
            id: detectionSetting._id,
            enabled: false,
          };
          channel.control = 1;
          await channel.save();

          saved.push({
            channelId: chId,
            channelName: channel.name,
            detection: detectionSetting,
          });
        }
      }

      if (!trackingSettings && !isDoorAccess) await detectionSetting.save();

      // Notify Python for all linked and enabled channels
      const adminId = await resolveAdminObjectId({
        adminId: req?.verified?.userData?.adminId,
        userId: req?.verified?.userData?.user_id,
        // Same ReferenceError as the create path: the only `channel` in this
        // function is the `const channel` inside the link loop above, which is
        // block-scoped and gone by here. The setting itself carries the owning
        // user_id, which is exactly what this fallback wanted.
        channelUserId: detectionSetting?.userId,
      });
      const linkedChannels = await Channel.find({
        [`detections.${settingType}.id`]: id,
        [`detections.${settingType}.enabled`]: true,
      })
        .populate("nvrId")
        .populate(toPopulateDetections);

      let trackingResponse;
      for (const channel of linkedChannels) {
        try {
          const cameraId = channel._id.toString();
          const zones =
            detectionSetting?.settings?.referencePoints?.[cameraId] || [];
          const obstruction_threshold_sec =
            detectionSetting?.settings?.obstruction_threshold_sec || 0;
          const videoResolution =
            detectionSetting?.settings?.videoResolution || [];
          const severity = detectionSetting?.settings?.levelOfImportance;
          const zone_configs =
            detectionSetting?.settings?.zone_configs || [];
          const zoneName = detectionSetting?.settings?.zoneName || [];
          const confidence_thresholds = settingType === "loadingUnloadingStockCountingSettings" && value.settings?.settingMode === null
            ? { ...(detectionSetting.settings?.toObject?.() || detectionSetting.settings || {}), settingMode: null }
            : detectionSetting?.settings || {};
          const line_crossing_settings = detectionSetting?.settings || {};
          const mobile_phone_confidence = detectionSetting?.settings || {};
          const vehicle_check_in_out_settings = detectionSetting?.settings || {};




          const backendResponse = await pythonService.handleDetectionUpdate(
            channel,
            adminId,
            settingType,
            zones,
            videoResolution,
            zone_configs,
            obstruction_threshold_sec,
            severity,
            zoneName,
            confidence_thresholds,
            line_crossing_settings,
            mobile_phone_confidence,
            vehicle_check_in_out_settings,
          );
          if (trackingSettings) trackingResponse = backendResponse;
          else await updateModelThresholds(detectionSetting, backendResponse);
        } catch (error) {
          logger.error(
            `Failed to notify python for channel ${channel?._id}:`,
            error,
          );
          if (trackingSettings || isDoorAccess || settingType === 'suspendedLoadSettings') {
            const status = [422, 503].includes(error.response?.status) ? error.response.status : 502;
            const message = settingType === 'suspendedLoadSettings' ? error.message : isDoorAccess ? "Could not apply Door Access settings on the camera" : "Could not apply tracking settings on the camera";
            return res.status(status).json(Response.errorResp(message, error.message));
          }
        }
      }
      if (trackingSettings || isDoorAccess || settingType === 'suspendedLoadSettings') {
        await detectionSetting.save();
        if (trackingResponse) await updateModelThresholds(detectionSetting, trackingResponse);
      }

      return res.status(200).json(
        Response.userSuccessResp("Detection settings updated successfully", {
          saved,
          skipped,
        }),
      );
    } catch (error) {
      logger.error("Error updating detection settings:", error);
      return res
        .status(500)
        .json(
          Response.errorResp(
            "Failed to update detection settings",
            error.message,
          ),
        );
    }
  }

  async getDetectionSchedule(req, res, _next) {
    try {
      const { id } = req.params;
      const user_id = req?.verified?.userData?.user_id;

      const detectionSetting = await DetectionSetting.findOne({
        _id: id,
        userId: user_id,
      });

      if (!detectionSetting) {
        return res
          .status(404)
          .json(Response.userFailResp("Detection setting not found"));
      }

      const settingType = detectionSetting.settingType;
      const linkedCameras = await Channel.find({
        [`detections.${settingType}.id`]: id,
      }).lean();

      return res.status(200).json(
        Response.userSuccessResp("Detection schedules fetched successfully", {
          detectionSettingId: id,
          settingType,
          schedules: linkedCameras.map((channel) =>
            buildSchedulePayload(channel, settingType),
          ),
        }),
      );
    } catch (error) {
      logger.error("Error fetching detection schedules:", error);
      return res
        .status(500)
        .json(
          Response.errorResp(
            "Failed to fetch detection schedules",
            error.message,
          ),
        );
    }
  }

  async getCameraDetectionSchedule(req, res, _next) {
    try {
      const { id, channelId } = req.params;
      const user_id = req?.verified?.userData?.user_id;

      const detectionSetting = await DetectionSetting.findOne({
        _id: id,
        userId: user_id,
      });

      if (!detectionSetting) {
        return res
          .status(404)
          .json(Response.userFailResp("Detection setting not found"));
      }

      const settingType = detectionSetting.settingType;
      const channel = await Channel.findOne({
        _id: channelId,
        userId: user_id,
        [`detections.${settingType}.id`]: id,
      }).lean();

      if (!channel) {
        return res
          .status(404)
          .json(
            Response.userFailResp(
              "Camera is not linked to this detection setting",
            ),
          );
      }

      return res.status(200).json(
        Response.userSuccessResp("Detection schedule fetched successfully", {
          detectionSettingId: id,
          settingType,
          ...buildSchedulePayload(channel, settingType),
        }),
      );
    } catch (error) {
      logger.error("Error fetching camera detection schedule:", error);
      return res
        .status(500)
        .json(
          Response.errorResp(
            "Failed to fetch camera detection schedule",
            error.message,
          ),
        );
    }
  }

  async updateCameraDetectionSchedule(req, res, _next) {
    try {
      if (rejectAgentGatewayBypass(req, res)) return;
      const { id, channelId } = req.params;
      const user_id = req?.verified?.userData?.user_id;
      const adminId = req?.verified?.userData?.adminId;
      const { timezone: _timezone, ...clientSchedulePayload } = req.body;
      const schedulePayload = { ...clientSchedulePayload };

      if (schedulePayload.mode === "custom") {
        schedulePayload.timezone = await getAdminScheduleTimezone(adminId);
      }

      const { error, value } =
        DetectionSettingsValidation.updateDetectionScheduleValidation(
          schedulePayload,
        );

      if (error) {
        return res
          .status(400)
          .json(Response.userFailResp("Validation Failed", error.message));
      }

      const detectionSetting = await DetectionSetting.findOne({
        _id: id,
        userId: user_id,
      });

      if (!detectionSetting) {
        return res
          .status(404)
          .json(Response.userFailResp("Detection setting not found"));
      }

      const settingType = detectionSetting.settingType;
      const channel = await Channel.findOne({
        _id: channelId,
        userId: user_id,
        [`detections.${settingType}.id`]: id,
      });

      if (!channel) {
        return res
          .status(404)
          .json(
            Response.userFailResp(
              "Camera is not linked to this detection setting",
            ),
          );
      }

      // Preserve whatever the admin last deliberately set (on or off) against
      // the schedule they just saved — the same override the manual toggle
      // endpoint (channels.service.js toggleDetection) computes for itself.
      // Without this, applyDetectionScheduleState below force-syncs `enabled`
      // to the new schedule's current verdict unconditionally: a detector the
      // admin turned on (or off) outside of any window it was governed by
      // before would otherwise flip the instant a schedule is attached to it,
      // even though nothing about their intent changed.
      const currentlyEnabled = channel.detections[settingType].enabled === true;
      const override = isMovementTrackingSetting(settingType)
        ? { overrideState: undefined, overrideUntil: undefined }
        : manualOverrideFor(value, currentlyEnabled);
      channel.detections[settingType].schedule = value;
      channel.detections[settingType].overrideState = override.overrideState;
      channel.detections[settingType].overrideUntil = override.overrideUntil;
      channel.control = 1;
      channel.markModified(`detections.${settingType}.schedule`);
      channel.markModified(`detections.${settingType}.overrideState`);
      channel.markModified(`detections.${settingType}.overrideUntil`);
      await channel.save();

      const populatedChannel = await Channel.findById(channel._id)
        .populate("nvrId")
        .populate(toPopulateDetections);

      await this.applyDetectionScheduleState(req, populatedChannel, detectionSetting);

      return res.status(200).json(
        Response.userSuccessResp("Detection schedule updated successfully", {
          detectionSettingId: id,
          settingType,
          ...buildSchedulePayload(populatedChannel || channel, settingType),
        }),
      );
    } catch (error) {
      logger.error("Error updating camera detection schedule:", error);
      return res
        .status(500)
        .json(
          Response.errorResp(
            "Failed to update camera detection schedule",
            error.message,
          ),
        );
    }
  }

  async resetCameraDetectionSchedule(req, res, _next) {
    try {
      if (rejectAgentGatewayBypass(req, res)) return;
      const { id, channelId } = req.params;
      const user_id = req?.verified?.userData?.user_id;

      const detectionSetting = await DetectionSetting.findOne({
        _id: id,
        userId: user_id,
      });

      if (!detectionSetting) {
        return res
          .status(404)
          .json(Response.userFailResp("Detection setting not found"));
      }

      const settingType = detectionSetting.settingType;
      const channel = await Channel.findOne({
        _id: channelId,
        userId: user_id,
        [`detections.${settingType}.id`]: id,
      });

      if (!channel) {
        return res
          .status(404)
          .json(
            Response.userFailResp(
              "Camera is not linked to this detection setting",
            ),
          );
      }

      channel.detections[settingType].schedule = undefined;
      channel.control = 1;
      channel.markModified(`detections.${settingType}.schedule`);
      await channel.save();

      const populatedChannel = await Channel.findById(channel._id)
        .populate("nvrId")
        .populate(toPopulateDetections);

      await this.applyDetectionScheduleState(
        req,
        populatedChannel,
        detectionSetting,
        false,
      );

      return res.status(200).json(
        Response.userSuccessResp("Detection schedule reset successfully", {
          detectionSettingId: id,
          settingType,
          ...buildSchedulePayload(populatedChannel || channel, settingType),
        }),
      );
    } catch (error) {
      logger.error("Error resetting camera detection schedule:", error);
      return res
        .status(500)
        .json(
          Response.errorResp(
            "Failed to reset camera detection schedule",
            error.message,
          ),
        );
    }
  }

  async applyDetectionScheduleState(
    req,
    channel,
    detectionSetting,
    targetState,
  ) {
    try {
      if (!channel || !detectionSetting) return;

      const adminId = await resolveAdminObjectId({
        adminId: req?.verified?.userData?.adminId,
        userId: req?.verified?.userData?.user_id,
        channelUserId: channel?.userId,
      });

      // DS requires admin_id and rejects the whole request without it, so an
      // unresolvable admin is a skip with a clear reason rather than a 422.
      if (!adminId) {
        logger.error(
          `[DETECTION_SCHEDULE] No admin resolved for channel=${channel?._id} ` +
            `userId=${channel?.userId} — skipping, DS would reject this without admin_id`,
        );
        return;
      }

      // A DetectionSetting document's settingType is not always the key the
      // channel stores it under: several detectors carry a DS-side alias
      // ("zoneIntrusionSettings" for unauthorizedAccessSettings, and the same
      // for desk absence / table occupancy / number plate). Looking the alias up
      // directly found nothing and returned in silence, so that detector was
      // simply never started or stopped — on a two-detection camera only one
      // ever moved. Fall back to matching the setting document itself, which
      // does not depend on names lining up at all.
      let settingType = detectionSetting.settingType;
      let link = channel?.detections?.[settingType];

      if (!link?.id) {
        const settingId = String(detectionSetting._id || detectionSetting.id || "");
        const matchedKey = Object.keys(DETECTION_TYPES).find((key) => {
          const candidate = channel?.detections?.[key]?.id;
          const candidateId = String(candidate?._id || candidate || "");
          return settingId && candidateId && candidateId === settingId;
        });

        if (matchedKey) {
          logger.info(
            `[DETECTION_SCHEDULE] settingType "${settingType}" is not a channel key; ` +
              `matched setting ${settingId} to detector "${matchedKey}" on channel ${channel?._id}`,
          );
          settingType = matchedKey;
          link = channel?.detections?.[matchedKey];
        }
      }

      if (!link?.id) {
        // Loud, not silent: this used to drop a detector with no trace at all.
        logger.error(
          `[DETECTION_SCHEDULE] No detector on channel ${channel?._id} matches setting ` +
            `${detectionSetting?._id} (settingType="${detectionSetting?.settingType}") — skipped`,
        );
        return;
      }

      // Same resolver the v1 one-minute runner uses, so an immediate save and
      // the next tick always agree: global (NVR-level) schedule takes priority,
      // falling back to this camera's own schedule.
      let shouldEnable = targetState;
      let scheduleSource = "explicit";
      let governingSchedule;
      if (typeof shouldEnable !== "boolean") {
        const desired = await resolveDesiredDetectionState(channel, settingType);
        shouldEnable = desired.active;
        scheduleSource = desired.source;
        governingSchedule = desired.schedule;
      }

      const currentStatus = link.enabled === true;

      // On the tick a window opens, re-assert even when the stored flag already
      // agrees. That flag is only our last-known DS state, and a detector marked
      // running that DS never actually started would otherwise never be retried.
      const openingTick =
        shouldEnable && scheduleSource !== "explicit" && isScheduleOpeningTick(governingSchedule);

      if (currentStatus === shouldEnable && !openingTick) {
        // Before skipping a detector that is SUPPOSED to be running, confirm DS
        // really has it. Our stored flag is only the last state we believe we
        // set; a silently failed start leaves it saying "running" forever, and
        // this idempotency check then never retries. One read, only in the case
        // we would otherwise have skipped.
        let runningInDs = true;
        if (shouldEnable && scheduleSource !== "explicit") {
          const activeLogics = await pythonService.getCameraActiveLogics(
            String(channel._id),
            adminId,
          );
          const expected = dsLogicNamesFor(settingType);
          runningInDs =
            activeLogics === null ||
            expected.length === 0 ||
            expected.some((name) => activeLogics.includes(name));

          if (!runningInDs) {
            logger.error(
              `[DETECTION_SCHEDULE] Drift — channel=${channel._id} detector=${settingType} ` +
                `stored as running but DS active_logics=[${activeLogics.join(", ")}] ` +
                `does not include [${expected.join(", ")}]; restarting it`,
            );
          }
        }
        if (runningInDs) return;
      }

      const cameraId = channel._id.toString();
      const zones = detectionSetting?.settings?.referencePoints?.[cameraId] || [];
      const obstruction_threshold_sec =
        detectionSetting?.settings?.obstruction_threshold_sec || 0;
      const videoResolution = detectionSetting?.settings?.videoResolution || [];
      const severity = detectionSetting?.settings?.levelOfImportance;
      const zone_configs = detectionSetting?.settings?.zone_configs || [];
      const zoneName = detectionSetting?.settings?.zoneName || [];
      const confidence_thresholds = detectionSetting?.settings || {};
      const line_crossing_settings = detectionSetting?.settings || {};
      const vehicle_check_in_out_settings = detectionSetting?.settings || {};

      const operation = shouldEnable ? "resume" : "stop";
      const logContext =
        `operation=${operation} adminId=${adminId} ` +
        `nvrId=${channel?.nvrId?._id || channel?.nvrId} cameraId=${cameraId} ` +
        `detector=${settingType} scheduleSource=${scheduleSource}`;

      logger.info(`[DETECTION_SCHEDULE] DS request — ${logContext}`);


      // The bulk endpoints act on the WHOLE camera, so they are only safe when
      // every detector configured on it is meant to end up in this operation's
      // state. On a camera whose detectors run to different schedules, batching
      // would stop the siblings at this detector's close time — and only this
      // detector's stored `enabled` would be written back, leaving the rest
      // marked running with dead pipelines. Fall back to the per-detector call.
      const canBulk =
        scheduleSource === SCHEDULE_SOURCE.GLOBAL
          ? cameraCanBulkToggle(await cameraDetectorTargetStates(channel), operation)
          : false;

      let backendResponse;
      const dsEndpoint =
        scheduleSource === SCHEDULE_SOURCE.GLOBAL && canBulk
          ? GLOBAL_SCHEDULE_BULK_ENDPOINTS[operation]
          : shouldEnable
            ? "POST /stream (start)"
            : "POST /stream/stop";
      try {
        if (shouldEnable && isMovementTrackingSetting(settingType)) {
          const access = await assertCanEnableDetection({ adminId, channelId: cameraId, settingType });
          if (!access.ok) throw new Error(access.message);
        }
        if (await Admin.exists({ _id: adminId, 'detectionControlLock.expiresAt': { $gt: new Date() },
          'detectionControlLock.token': { $ne: req.detectionControlToken || null } })) {
          throw new Error('Another detection action is running. The saved schedule will be applied after it finishes.');
        }
        if (scheduleSource === SCHEDULE_SOURCE.GLOBAL && canBulk) {
          backendResponse = await pythonService.toggleCamerasBulk(
            adminId,
            cameraId,
            shouldEnable,
          );
        } else {
          backendResponse = await handleDetectionStartStopWithRetry([
            channel,
            adminId,
            shouldEnable,
            settingType,
            zones,
            zone_configs,
            videoResolution,
            obstruction_threshold_sec,
            severity,
            confidence_thresholds,
            line_crossing_settings,
            vehicle_check_in_out_settings,
          ]);
        }
      } catch (error) {
        // The DS response decides success, not the fact that we sent a request.
        logger.error(
          `[DETECTION_SCHEDULE] DS request FAILED — ${logContext} ` +
          `error=${error?.message} response=${JSON.stringify(error?.response?.data ?? null)}`,
        );
        await emitDetectionScheduleState(req, channel, detectionSetting, "apply", {
          operation,
          status: "failed",
          scheduleSource,
          endpoint: dsEndpoint,
          error: error?.message,
          response: error?.response?.data ?? null,
        });
        return;
      }

      logger.info(
        `[DETECTION_SCHEDULE] DS response OK — ${logContext} ` +
        `response=${JSON.stringify(backendResponse ?? null)}`,
      );

      await updateModelThresholds(detectionSetting, backendResponse);

      link.enabled = shouldEnable;
      channel.markModified(`detections.${settingType}.enabled`);
      await channel.save();

      await emitDetectionScheduleState(req, channel, detectionSetting, "apply", {
        operation,
        // allSettled lets one service fail while the other succeeds. Calling
        // that a clean success hides exactly the case we need to see.
        status: backendResponse?.partialFailure ? "failed" : "success",
        dsPartialFailure: backendResponse?.partialFailure || undefined,
        scheduleSource,
        endpoint: dsEndpoint,
        response: backendResponse ?? null,
      });
    } catch (error) {
      logger.error(
        `Failed to apply scheduled detection state for channel ${channel?._id}:`,
        error,
      );
    }
  }

  async getDetectionSettings(req, res, _next) {
    try {
      const { id } = req.params;
      const user_id = req?.verified?.userData?.user_id;

      // 1. Find the detection setting
      const detectionSetting = await DetectionSetting.findOne({
        _id: id,
        userId: user_id,
      });

      if (!detectionSetting) {
        return res
          .status(404)
          .json(Response.userFailResp("Detection setting not found"));
      }

      // 2. Find the linked channel (camera)
      const settingType = detectionSetting.settingType;

      const linkedChannels = await Channel.find({
        [`detections.${settingType}.id`]: id,
        // [`detections.${settingType}.enabled`]: true,
      }).populate("nvrId");

      // appliedCameras/activeCameras reflect every camera on the account
      // with this detection TYPE turned on, not just the cameras sharing
      // this exact settings document (a camera can own its own document).
      const [appliedCameras, activeCameras] = await Promise.all([
        Channel.countDocuments({
          userId: user_id,
          [`detections.${settingType}.id`]: { $ne: null },
        }),
        Channel.countDocuments({
          userId: user_id,
          [`detections.${settingType}.enabled`]: true,
        }),
      ]);
      const uiData = buildFetchUiData(detectionSetting, linkedChannels || []);
      uiData.appliedCameras = appliedCameras;
      uiData.activeCameras = activeCameras;

      return res.status(200).json(
        Response.userSuccessResp("Detection settings fetched successfully", {
          detectionSetting: {
            ...buildNormalizedDetectionSettingResponse(detectionSetting),
            detectionName: DETECTION_TYPES[detectionSetting.settingType],
          },
          linkedCameras: linkedChannels || null,
          uiData,
        }),
      );
    } catch (error) {
      logger.error("Error fetching detection settings:", error);
      return res
        .status(500)
        .json(
          Response.errorResp(
            "Failed to fetch detection settings",
            error.message,
          ),
        );
    }
  }

  async getAllDetectionSettings(req, res, _next) {
    try {
      const {
        ids,
        name,
        settingType,
        nvrIds,
        channelIds,
        skip = 0,
        limit = 10,
      } = req.query;

      const toArray = (ids) =>
        ids ? ids.split(",").map((id) => id.trim()) : [];

      const user_id = req?.verified?.userData?.user_id;

      // Detection-visibility restriction: a setting whose type is not licensed
      // must not appear in the list either, otherwise a detection hidden from
      // every picker still shows up in "Saved Configurations".
      const allowedTypes = await getAllowedDetectionTypes({
        adminId: req?.verified?.userData?.adminId,
        userId: user_id,
      });

      const filter = { userId: user_id };
      if (ids) filter._id = { $in: toArray(ids) };
      if (name) filter.name = { $regex: name, $options: "i" };
      filter.settingType =
        settingType && allowedTypes.has(settingType)
          ? settingType
          : { $in: settingType ? [] : [...allowedTypes] };

      const total = await DetectionSetting.countDocuments(filter);

      const detectionSettings = await DetectionSetting.find(filter)
        .sort({ createdAt: -1 })
        .skip(Number(skip))
        .limit(Number(limit))
        .populate({
          path: "alerts",
          select: "adminId type fullName value verified",
        })
        .lean();

      const normalizedDetectionSettings = detectionSettings.map(
        buildNormalizedDetectionSettingResponse,
      );

      // --- Resolve relevant channel IDs based on nvrIds and channelIds ---
      let resolvedChannelIds = null;
      if (nvrIds || channelIds) {
        const channelFilter = {};

        const nvrObjectIds = toArray(nvrIds);
        if (nvrObjectIds?.length) channelFilter.nvrId = { $in: nvrObjectIds };

        const channelObjectIds = toArray(channelIds);
        if (channelObjectIds?.length) {
          channelFilter._id = {
            ...(channelFilter._id || {}),
            $in: channelObjectIds,
          };
        }

        const filteredChannels = await Channel.find(
          channelFilter,
          "_id",
        ).lean();
        resolvedChannelIds = filteredChannels.map((ch) => ch._id.toString());
      }

      // --- Populate linked cameras per detection setting ---
      const resultsWithCamera = [];
      // A camera can own its own independent DetectionSetting document per
      // type (rather than sharing one), so "applied/active cameras" has to be
      // tallied per settingType across every camera on the account, not just
      // the cameras pointing at this one document's _id. Cached per type
      // since multiple documents of the same settingType can appear in one
      // response page.
      const typeCameraCountCache = new Map();
      const getTypeCameraCounts = async (settingType) => {
        if (typeCameraCountCache.has(settingType)) {
          return typeCameraCountCache.get(settingType);
        }
        const countsPromise = Promise.all([
          Channel.countDocuments({
            userId: user_id,
            [`detections.${settingType}.id`]: { $ne: null },
          }),
          Channel.countDocuments({
            userId: user_id,
            [`detections.${settingType}.enabled`]: true,
          }),
        ]).then(([applied, active]) => ({ applied, active }));
        typeCameraCountCache.set(settingType, countsPromise);
        return countsPromise;
      };

      for (const setting of normalizedDetectionSettings) {
        // Fetch every camera this exact setting document is linked to (used
        // for linkedCameras / schedule — those stay scoped to this document).
        const allLinkedCameras = await Channel.find({
          [`detections.${setting.settingType}.id`]: setting._id,
          // [`detections.${setting.settingType}.enabled`]: true,
        })
          .populate("nvrId")
          .lean();

        let linkedCameras = allLinkedCameras;
        if (
          Array.isArray(resolvedChannelIds) &&
          resolvedChannelIds.length > 0
        ) {
          const resolvedChannelIdSet = new Set(resolvedChannelIds);
          linkedCameras = allLinkedCameras.filter((channel) =>
            resolvedChannelIdSet.has(channel._id.toString()),
          );

          // Skip this detection setting if resolvedChannelIds were provided and no linked cameras found
          if (linkedCameras.length === 0) continue;
        }

        const uiData = buildFetchUiData(setting, allLinkedCameras);
        const typeCounts = await getTypeCameraCounts(setting.settingType);
        uiData.appliedCameras = typeCounts.applied;
        uiData.activeCameras = typeCounts.active;

        resultsWithCamera.push({
          detectionSetting: {
            ...setting,
            detectionName: DETECTION_TYPES[setting.settingType],
          },
          linkedCameras,
          uiData,
        });
      }

      return res.status(200).json(
        Response.userSuccessResp("Detection settings fetched successfully", {
          count: total,
          detectionSettings: resultsWithCamera,
        }),
      );
    } catch (error) {
      logger.error("Error fetching detection settings:", error);
      return res
        .status(500)
        .json(
          Response.errorResp(
            "Failed to fetch detection settings",
            error.message,
          ),
        );
    }
  }
  async getDetectionExamples(_req, res, _next) {
    try {
      // Example data for detection settings
      const examples = {
        countPersonsSettings,
        genericObjectDetectionSettings,
        motionDetectionSettings,
        countVehiclesSettings,
        loiteringWithoutAuthSettings,
        loiteringWithAuthSettings,
        unauthorizedAccessSettings,
        lineCrossingSettings,
        fireSmokeDetectionSettings,
        personFallSickDetectionSettings,
        uniformDetectionSettings,
        weaponDetectionSettings,
        unattendedBaggageDetectionSettings,
        crowdDetectionSettings,
        personalProtectiveEquipmentSettings,
        doorDetectionSettings,
        lightDetectionSettings,
        vehicleDetectionSettings,
        deskAbsenceSettings,
        guardAbsenceSettings,
        guardSleepingDetectionSettings,
        conveyorDetectionSettings,
        crusherDetectionSettings,
        cylinderDetectionSettings,
        waterSpillageDetectionSettings,
        vehicleObstructionSettings,
        unauthorizedParkingDetectionSettings,
        workingAtHeightDetectionSettings,
        oilLeakageDetectionSettings,
        equipmentOilLeakageDetectionSettings,
        vehicleFuelOilLeakageDetectionSettings,
        gunnyBagsMaterialsWrongLocationDetectionSettings,
        sandDustWasteScrapDisposalDetectionSettings,
        unauthorizedAnimalEntryDetectionSettings,
        spillsDirtyMessyAreasDetectionSettings,
        loadingUnloadingStockCountingSettings,
        sackLoadingUnloadingSettings,
        blurredCameraDetectionSettings,
        deskSolarShoulderDetectionSettings,
        boxPackingDetectionSettings,
        cashMovementSettings,
        emotionDetectionSettings,
        genderAgeDetectionSettings,
        machineOpsDetectionSettings,
        hygieneSanitationFoodSafetyDetectionSettings,
        pitBarricadeDetectionSettings,
        lightingVisibilitySiteConditionsDetectionSettings,
        suspendedLoadSettings,
      };

      return res.status(200).json(
        Response.userSuccessResp("Detection examples fetched successfully", {
          examples,
        }),
      );
    } catch (error) {
      logger.error("Error fetching detection examples:", error);
      return res
        .status(500)
        .json(
          Response.errorResp(
            "Failed to fetch detection examples",
            error.message,
          ),
        );
    }
  }
  async attachDetectionSetting(req, res, _next) {
    try {
      if (rejectAgentGatewayBypass(req, res)) return;
      const { channelId, detectionSettingId } = req.body;
      const user_id = req?.verified?.userData?.user_id;

      if (!channelId || !detectionSettingId) {
        return res
          .status(400)
          .json(
            Response.userFailResp(
              "Both channelId and detectionSettingId are required",
            ),
          );
      }

      // 1. Find the detection setting and get its type
      const detectionSetting = await DetectionSetting.findOne({
        _id: detectionSettingId,
        userId: user_id,
      });

      if (!detectionSetting) {
        return res
          .status(404)
          .json(Response.userFailResp("Detection setting not found"));
      }

      const settingType = detectionSetting.settingType;

      // 2. Find the channel
      const channel = await Channel.findOne({
        _id: channelId,
        userId: user_id,
      });

      if (!channel) {
        return res.status(404).json(Response.userFailResp("Channel not found"));
      }

      // Detection-visibility restriction. Attaching links the detection to the
      // camera with enabled:false, so it spends no camera licence yet — the
      // camera-count rules are applied when it is switched on, in
      // channels.service.js toggleDetection.
      const licensed = await assertDetectionLicensed({
        adminId: req?.verified?.userData?.adminId,
        userId: user_id,
        channelUserId: channel?.userId,
        settingType,
      });
      if (!licensed.ok) {
        return res
          .status(403)
          .json(Response.accessDeniedResp(licensed.message, { code: licensed.code }));
      }

      // 3. Check if already attached
      if (channel.detections?.[settingType]) {
        return res
          .status(400)
          .json(
            Response.userFailResp(
              `${DETECTION_TYPES[settingType]} already linked to this channel`,
            ),
          );
      }

      // 4. Attach detection
      await Channel.updateOne(
        { _id: channelId },
        { $set: { [`detections.${settingType}`]: detectionSetting._id } },
      );

      return res.status(200).json(
        Response.userSuccessResp("Detection setting attached successfully", {
          channelId,
          detectionSettingId,
          settingType,
        }),
      );
    } catch (error) {
      logger.error("Error attaching detection setting:", error);
      return res
        .status(500)
        .json(
          Response.errorResp(
            "Failed to attach detection setting",
            error.message,
          ),
        );
    }
  }

  async detachDetectionSetting(req, res, _next) {
    try {
      if (rejectAgentGatewayBypass(req, res)) return;
      const { channelId, detectionSettingId } = req.body;
      const user_id = req?.verified?.userData?.user_id;

      if (!channelId || !detectionSettingId) {
        return res
          .status(400)
          .json(
            Response.userFailResp(
              "Both channelId and detectionSettingId are required",
            ),
          );
      }

      // Step 1: Find the detection setting and get its type
      const detectionSetting = await DetectionSetting.findOne({
        _id: detectionSettingId,
        userId: user_id,
      });

      if (!detectionSetting) {
        return res
          .status(404)
          .json(Response.userFailResp("Detection setting not found"));
      }

      const settingType = detectionSetting.settingType;

      // Step 2: Check if the channel exists and has this detection linked
      const channel = await Channel.findOne({
        _id: channelId,
        userId: user_id,
      });

      if (!channel) {
        return res.status(404).json(Response.userFailResp("Channel not found"));
      }

      const existingLinkedId = channel.detections?.[settingType];

      if (
        !existingLinkedId ||
        existingLinkedId?.id?.toString() !== detectionSettingId
      ) {
        return res
          .status(404)
          .json(
            Response.userFailResp(
              "Detection setting is not linked to this channel",
            ),
          );
      }

      // Step 3: Unset the field
      await Channel.updateOne(
        { _id: channelId },
        { $unset: { [`detections.${settingType}`]: "" } },
      );

      return res
        .status(200)
        .json(
          Response.userSuccessResp("Detection setting detached successfully"),
        );
    } catch (error) {
      logger.error("Error detaching detection setting:", error);
      return res
        .status(500)
        .json(
          Response.errorResp(
            "Failed to detach detection setting",
            error.message,
          ),
        );
    }
  }

  async resetDetectionThresholds(req, res, _next) {
    try {
      if (rejectAgentGatewayBypass(req, res)) return;
      const { id } = req.params;
      const user_id = req?.verified?.userData?.user_id;

      const detectionSetting = await DetectionSetting.findOne({
        _id: id,
        userId: user_id,
      });

      if (!detectionSetting) {
        return res
          .status(404)
          .json(Response.userFailResp("Detection setting not found"));
      }

      const settingType = detectionSetting.settingType;
      let thresholds = DetectionSettingsValidation.extractModelThresholds(
        settingType,
        { [settingType]: detectionSetting.modelThresholds || {} },
      );

      if (!Object.keys(thresholds).length) {
        thresholds = DetectionSettingsValidation.extractModelThresholds(
          settingType,
          { [settingType]: detectionSetting.settings || {} },
        );
      }

      if (!Object.keys(thresholds).length) {
        const failure = Response.userFailResp("No saved model thresholds available to reset");
        failure.body.errorCode = "NO_SAVED_THRESHOLDS";
        return res.status(400).json(failure);
      }

      await applyResetThresholds(detectionSetting, thresholds);

      const linkedChannels = await Channel.find({
        [`detections.${settingType}.id`]: id,
        [`detections.${settingType}.enabled`]: true,
      })
        .populate("nvrId")
        .populate(toPopulateDetections);

      const adminId = req?.verified?.userData?.adminId;
      let resetThresholds = thresholds;
      for (const channel of linkedChannels) {
        try {
          const backendResponse = await pythonService.resetDetectionConfidence({
            camera_id: channel._id.toString(),
            nvr_id: channel?.nvrId?._id?.toString(),
            admin_id: adminId,
            detectors: [getResetDetectorName(settingType)],
          });
          const backendThresholds = DetectionSettingsValidation.extractModelThresholds(
            settingType,
            backendResponse?.model_thresholds,
          );
          if (Object.keys(backendThresholds).length) {
            resetThresholds = backendThresholds;
          }
        } catch (error) {
          logger.error(
            `Failed to re-push reset thresholds for channel ${channel?._id}:`,
            error,
          );
        }
      }

      if (resetThresholds !== thresholds) {
        await applyResetThresholds(detectionSetting, resetThresholds);
      }

      return res.status(200).json(
        Response.userSuccessResp("Detection thresholds reset successfully", {
          detectionSetting,
          resetThresholds,
        }),
      );
    } catch (error) {
      logger.error("Error resetting detection thresholds:", error);
      return res
        .status(500)
        .json(
          Response.errorResp(
            "Failed to reset detection thresholds",
            error.message,
          ),
        );
    }
  }

  async resetCameraDetectionThresholds(req, res, _next) {
    try {
      if (rejectAgentGatewayBypass(req, res)) return;
      const { channelId, detectionSettingIds } = req.body || {};
      const user_id = req?.verified?.userData?.user_id;
      const adminId = req?.verified?.userData?.adminId;

      if (!channelId || !Array.isArray(detectionSettingIds) || !detectionSettingIds.length) {
        return res.status(400).json(
          Response.userFailResp("channelId and at least one detectionSettingId are required"),
        );
      }

      const uniqueIds = [...new Set(detectionSettingIds.map(String))];
      if (
        uniqueIds.length !== detectionSettingIds.length
        || !mongoose.Types.ObjectId.isValid(channelId)
        || uniqueIds.some((id) => !mongoose.Types.ObjectId.isValid(id))
      ) {
        return res.status(400).json(
          Response.userFailResp("channelId and detectionSettingIds must be unique valid IDs"),
        );
      }

      const channel = await Channel.findOne({ _id: channelId, userId: user_id }).populate("nvrId");
      if (!channel) {
        return res.status(404).json(Response.userFailResp("Channel not found"));
      }

      const settings = await DetectionSetting.find({
        _id: { $in: uniqueIds },
        userId: user_id,
      });
      if (settings.length !== uniqueIds.length) {
        return res.status(404).json(Response.userFailResp("One or more detection settings were not found"));
      }

      const settingsById = new Map(settings.map((setting) => [setting._id.toString(), setting]));
      const requested = uniqueIds.map((id) => settingsById.get(id));
      const entries = [];

      for (const detectionSetting of requested) {
        const settingType = detectionSetting.settingType;
        const link = channel.detections?.[settingType];
        const linkedSettingId = link?.id?.toString?.() || link?.toString?.();

        if (!link || linkedSettingId !== detectionSetting._id.toString() || link.enabled !== true) {
          return res.status(400).json(
            Response.userFailResp(`${DETECTION_TYPES[settingType] || settingType} must be linked and enabled on this camera`),
          );
        }

        let savedThresholds = DetectionSettingsValidation.extractModelThresholds(
          settingType,
          { [settingType]: detectionSetting.modelThresholds || {} },
        );
        if (!Object.keys(savedThresholds).length) {
          savedThresholds = DetectionSettingsValidation.extractModelThresholds(
            settingType,
            { [settingType]: detectionSetting.settings || {} },
          );
        }
        if (!Object.keys(savedThresholds).length) {
          return res.status(400).json(
            Response.userFailResp(`No saved model thresholds available for ${DETECTION_TYPES[settingType] || settingType}`),
          );
        }

        entries.push({ detectionSetting, settingType, savedThresholds });
      }

      const detectors = [...new Set(entries.map(({ settingType }) => getResetDetectorName(settingType)))];
      const backendResponse = await pythonService.resetDetectionConfidence({
        camera_id: channel._id.toString(),
        nvr_id: channel?.nvrId?._id?.toString(),
        admin_id: adminId,
        detectors,
      });

      const resetSettings = [];
      for (const { detectionSetting, settingType, savedThresholds } of entries) {
        const backendThresholds = DetectionSettingsValidation.extractModelThresholds(
          settingType,
          backendResponse?.model_thresholds,
        );
        const resetThresholds = Object.keys(backendThresholds).length
          ? backendThresholds
          : savedThresholds;
        await applyResetThresholds(detectionSetting, resetThresholds);
        resetSettings.push({
          detectionSettingId: detectionSetting._id,
          settingType,
          resetThresholds,
        });
      }

      return res.status(200).json(
        Response.userSuccessResp("Detection thresholds reset successfully for camera", {
          channelId: channel._id,
          detectors,
          resetSettings,
          dsResponse: backendResponse,
        }),
      );
    } catch (error) {
      logger.error("Error resetting multiple detection thresholds for camera:", error);
      return res.status(500).json(
        Response.errorResp("Failed to reset detection thresholds for camera", error.message),
      );
    }
  }
}

export default new DetectionSettingService();
