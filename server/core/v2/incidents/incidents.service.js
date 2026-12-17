import { sackIncidentSchema } from "../../../services/sackLoading.js";
import { normalizeUniformIncident } from "../../../services/uniformDetection.js";
import { machineOpsIncidentSchema, machinePersonAbsenceIncidentSchema } from '../../../services/machineOps.js';
import { attachMachineOpsRuntime, getMachineStateTimeTotals } from '../../../services/machineOpsRuntime.js';
import { getGenderAgeSummary } from "./genderAgeSummary.js";
import { attachLateArrivalDetails } from "./lateArrivalDetails.js";
import { STOCK_INCIDENT_TYPE, stockIncidentModeFilter, stockNormalizationStages } from "../../../utils/stockNormalization.js";
import { exactIncidentWindow, incidentRecordSort } from "../../../utils/assistant-incident-query.js";
import Channel from "./../channels/channels.model.js";
import AppError from "../../../utils/appError.js";
import logger from "../../../utils/logger.js";
import { PIT_BARRICADE_INCIDENT, PIT_BARRICADE_SETTING } from "../../../constants/pitBarricadeDetection.js";
import { resolveIncidentDetectionSchedule } from "../../../services/detectionSchedule.resolver.js";
import nvrModel from "../NVR/nvr.model.js";
import incidentsValidate from "./incidents.validate.js";
import mongoose from "mongoose";
import { createHash } from "node:crypto";
import { HYGIENE_CATEGORIES } from '../../../constants/hygieneDetection.js';
import { CASH_MOVEMENT_INCIDENT, CASH_MOVEMENT_SETTING, cashZoneRoleFilter } from '../../../constants/cashMovement.js';
import axios from "axios";
import Response from "../../../utils/response.js";
import { sendPayloadToUser } from "../../../socket.js";
import momentTZ from "moment-timezone";
import path from "path";
import fs from "fs";
import { deletionQueue } from "../jobs/utils/deletionQueue.js";
import {
  attachTaggedUsers,
  findTaggedPlates,
  vehicleTagStages,
  stripNormPlateStage,
  escapeRegex,
  NORM_PLATE_FIELD,
} from "../../../utils/vehicleTagging.js";
import {
  ALERT_FEED_EXCLUDED_TYPES,
  PERSON_INTELLIGENCE,
  PERSON_INTELLIGENCE_DETECTOR,
  PERSON_TRACKING_WITHOUT_FACE_AUTH,
  isDoorAccessIncident,
  DOOR_ACCESS_UNAUTHORIZED_NAMES,
  doorAccessTypeForIncident,
  INCIDENT_TYPE_ALIASES,
  INDUSTRIAL_INCIDENT_TYPES,
  normalizeStockSettingMode,
  STEEL_STACK_STOCK_SETTING_MODE,
  SUPPLEMENTAL_INCIDENT_SETTINGS,
  TYPE_MAP,
} from "../../../constants/detectionTypes.js";
import { deleteMediaV2 as deleteMedia, mediaExistsV2 as mediaExists } from "../adminStorage/mediaStorage.v2.js";
import {
  canDeleteLinkedMovementIncidents,
  deleteLinkedIntelligenceVisits,
  linkedIntelligenceIncidents,
} from "../movement/personIntelligence.model.js";
import { deleteLinkedTrackedVisits, linkedTrackedIncidents } from "../movement/personTracking.model.js";
import { getRequestTimezone } from "../../../utils/timezone.js";
import { getPersonCountAnalytics } from "./personCountAnalytics.js";
import { solderPanelCounts } from "../../../utils/solderPanelCounts.js";

import {
  Incident,
  PersonSittingOnCanIncident,
  SuspendedLoadIncident,
  PersonPostureDetectionIncident,
  CansStackDetectionIncident,
  CountPersonIncident,
  CountVehiclesIncident,
  MotionIncident,
  GenericObjectIncident,
  LoiteringWithoutAuthIncident,
  UnauthorizedAccessIncident,
  AuthorizedAccessIncident,
  LineCrossingAuthIncident,
  FireSmokeDetectionIncident,
  PersonFallSickDetectionIncident,
  UniformDetectionIncident,
  LoiteringWithAuthIncident,
  CroudIncident,
  SafetyHelmetIncident,
  DoorStatusIncident,
  LightStatusIncident,
  BagDetectionIncident,
  VehicleDetectionIncident,
  VehicleObstructionIncident,
  UnauthorizedParkingDetectionIncident,
  DeskAbsenceIncident,
  GuardAbsenceIncident,
  GuardSleepingIncident,
  ConveyorDetectionIncident,
  CrusherDetectionIncident,
  CylinderDetectionIncident,
  VehicleTypeDetectionIncident,
  WaterSpillageDetectionIncident,
  LoiteringDetectionIncident,
  TableOccupancyDetectionIncident,
  FoodServicePPEDetectionIncident,
  MobilePhoneDetectionIncident,
  CarModelDetectionIncident,
  VehicleCheckInOutIncident,
  WorkingAtHeightDetectionIncident,
  OilLeakageDetectionIncident,
  EquipmentOilLeakageDetectionIncident,
  VehicleFuelOilLeakageDetectionIncident,
  GunnyBagsMaterialsWrongLocationDetectionIncident,
  SandDustWasteScrapDisposalDetectionIncident,
  UnauthorizedAnimalEntryDetectionIncident,
  PitBarricadeDetectionIncident,
  SpillsDirtyMessyAreasDetectionIncident,
  LoadingUnloadingStockCountingIncident,
  SackLoadingUnloadingIncident,
  BlurredCameraDetectionIncident,
  DeskSolarShoulderDetectionIncident,
  BoxPackingDetectionIncident,
  CashMovementIncident,
  HygieneSanitationFoodSafetyDetectionIncident,
  LightingVisibilitySiteConditionsDetectionIncident,
  EmotionDetectionIncident,
  GenderAgeDetectionIncident,
  MachinePersonAbsenceIncident,
  PotentialTheftIncident,
  MachineOpsDetectionIncident,
  GenderAgeCountIncident,
} from "./incidents.model.js";
import { recordSolderPanel } from "./solderLine.service.js";
import { findDoorRetry, normalizeDoorPost } from "../../v1/incidents/doorIncident.js";
const modelMap = {
  personUnderSuspendedLoad: SuspendedLoadIncident,
  personSittingOnCan: PersonSittingOnCanIncident,
  personPostureDetection: PersonPostureDetectionIncident,
  cansStackDetection: CansStackDetectionIncident,
  countPersons: CountPersonIncident,
  countVehicles: CountVehiclesIncident,
  motionDetection: MotionIncident,
  genericObjectDetection: GenericObjectIncident,
  loiteringWithAuth: LoiteringWithAuthIncident,
  loiteringWithoutAuth: LoiteringWithoutAuthIncident,
  unauthorizedAccess: UnauthorizedAccessIncident,
  authorizedAccess: AuthorizedAccessIncident,
  lineCrossing: LineCrossingAuthIncident,
  fireSmokeDetection: FireSmokeDetectionIncident,
  personFallSickDetection: PersonFallSickDetectionIncident,
  uniformDetection: UniformDetectionIncident,
  crowdDetection: CroudIncident,
  personalProtectiveEquipment: SafetyHelmetIncident,
  doorDetection: DoorStatusIncident,
  lightDetection: LightStatusIncident,
  bagDetection: BagDetectionIncident,
  vehicleDetection: VehicleDetectionIncident,
  vehicleObstruction: VehicleObstructionIncident,
  unauthorizedParkingDetection: UnauthorizedParkingDetectionIncident,
  deskAbsence: DeskAbsenceIncident,
  guardAbsence: GuardAbsenceIncident,
  guardSleepingDetection: GuardSleepingIncident,
  conveyorDetection: ConveyorDetectionIncident,
  crusherDetection: CrusherDetectionIncident,
  cylinderDetection: CylinderDetectionIncident,
  waterSpillageDetection: WaterSpillageDetectionIncident,
  vehicleTypeDetection: VehicleTypeDetectionIncident,
  loiteringDetection: LoiteringDetectionIncident,
  tableOccupancyDetection: TableOccupancyDetectionIncident,
  foodServicePPEDetection: FoodServicePPEDetectionIncident,
  mobilePhoneDetection: MobilePhoneDetectionIncident,
  carModelDetection: CarModelDetectionIncident,
  vehicleCheckInOut: VehicleCheckInOutIncident,
  workingAtHeightDetection: WorkingAtHeightDetectionIncident,
  oilLeakageDetection: OilLeakageDetectionIncident,
  equipmentOilLeakageDetection: EquipmentOilLeakageDetectionIncident,
  vehicleFuelOilLeakageDetection: VehicleFuelOilLeakageDetectionIncident,
  gunnyBagsMaterialsWrongLocationDetection: GunnyBagsMaterialsWrongLocationDetectionIncident,
  sandDustWasteScrapDisposalDetection: SandDustWasteScrapDisposalDetectionIncident,
  unauthorizedAnimalEntryDetection: UnauthorizedAnimalEntryDetectionIncident,
  [PIT_BARRICADE_INCIDENT]: PitBarricadeDetectionIncident,
  spillsDirtyMessyAreasDetection: SpillsDirtyMessyAreasDetectionIncident,
  loadingUnloadingStockCountingDetection: LoadingUnloadingStockCountingIncident,
  sackLoadingUnloadingDetection: SackLoadingUnloadingIncident,
  blurredCameraDetection: BlurredCameraDetectionIncident,
  deskSolarShoulderDetection: DeskSolarShoulderDetectionIncident,
  boxPackingDetection: BoxPackingDetectionIncident,
  [CASH_MOVEMENT_INCIDENT]: CashMovementIncident,
  hygieneSanitationFoodSafetyDetection: HygieneSanitationFoodSafetyDetectionIncident,
  lightingVisibilitySiteConditionsDetection: LightingVisibilitySiteConditionsDetectionIncident,
  emotionDetection: EmotionDetectionIncident,
  genderAgeDetection: GenderAgeDetectionIncident,
  machinePersonAbsence: MachinePersonAbsenceIncident,
  potentialTheft: PotentialTheftIncident,
  machineOpsDetection: MachineOpsDetectionIncident,
  genderAgeCount: GenderAgeCountIncident,
};
import channelsModel from "./../channels/channels.model.js";
import adminModel from "../admin/admin.model.js";
import { triggerAlertOnIncident } from "../alerts/alert.events.js";
import { sendIncidentPush } from "../../../services/push.service.js";
import config from "config";
import {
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
  DeskAbsenceDetectionSetting,
  GuardAbsenceDetectionSetting,
  GuardSleepingDetectionSetting,
} from "./../detectionSettings/detectionSettings.model.js";
const DetectionModelMap = {
  countPersons: CountPersonsDetectionSetting,
  countVehicles: CountVehiclesSetting,
  motionDetection: MotionDetectionSetting,
  genericObjectDetection: GenericObjectDetectionSetting,
  loiteringWithAuth: LoiteringWithAuthSetting,
  loiteringWithoutAuth: LoiteringWithoutAuthSetting,
  unauthorizedAccess: UnAuthorisedAccessSetting,
  lineCrossing: LineCrossingSetting,
  deskAbsence: DeskAbsenceDetectionSetting,
  guardAbsence: GuardAbsenceDetectionSetting,
  guardSleepingDetection: GuardSleepingDetectionSetting,
};
import JobsService from "../jobs/jobs.service.js";
import {
  allowedIncidentTypes,
  getAllowedDetectionTypes,
} from "../clientConfig/detectionLicense.service.js";

const industrialIncidentTypes = new Set(INDUSTRIAL_INCIDENT_TYPES);

const settingTypeForIncident = (incidentType) =>
  SUPPLEMENTAL_INCIDENT_SETTINGS[incidentType] || Object.entries(TYPE_MAP).find(([, mappedType]) => mappedType === incidentType)?.[0]
  || `${incidentType}Settings`;

const normalizeVehicleObstructionPayload = (body = {}) => {
  const vehicleNumber = body.vehicleNumber == null ? "" : String(body.vehicleNumber).trim();
  const incidentName = String(body.incidentName || "");
  const looksLikeObstruction =
    body.incidentType === "vehicleDetection" &&
    !vehicleNumber &&
    /obstruction/i.test(incidentName);

  if (looksLikeObstruction) {
    body.incidentType = "vehicleObstruction";
    body.incidentName = "Vehicle & Obstruction Detection";
  }
};

// carModelDetection ships a manufacture year that may arrive as a number or a
// string. Parse it, and drop unusable values ("unknown", "N/A") to null rather
// than letting a NaN cast fail the whole incident save.
/** NVR + camera joins shared by the two vehicle check-in/out views. */
const VEHICLE_LOG_LOOKUP_STAGES = [
  {
    $lookup: {
      from: "nvrs",
      localField: "nvrId",
      foreignField: "_id",
      pipeline: [{ $project: { _id: 1, nvrName: 1 } }],
      as: "nvrData",
    },
  },
  { $unwind: { path: "$nvrData", preserveNullAndEmptyArrays: true } },
  {
    $lookup: {
      from: "channels",
      localField: "channelId",
      foreignField: "_id",
      pipeline: [{ $project: { _id: 1, name: 1, customName: 1 } }],
      as: "channelData",
    },
  },
  { $unwind: { path: "$channelData", preserveNullAndEmptyArrays: true } },
];

/** Vehicle Check-In/Out column -> the grouped-row field(s) it sorts on. */
const VEHICLE_SORT_FIELDS = {
  vehicleNumber: ["vehicleNumber"],
  custody: ["custody"],
  inOut: ["checkInCount", "checkOutCount"],
  nvrName: ["nvrData.nvrName"],
  cameraName: ["cameraName"],
  firstCheckIn: ["timeOfIncident"],
  lastUpdated: ["lastEventAt"],
};

const toModelYear = (value) => {
  if (value === undefined || value === null || String(value).trim() === "") return null;
  const year = Number.parseInt(String(value).trim(), 10);
  return Number.isFinite(year) ? year : null;
};

const carModelCatalogBaseUrl = () => {
  try {
    if (config.has("CarModelCatalogAPI")) {
      return String(config.get("CarModelCatalogAPI") || "").replace(/\/+$/, "");
    }
  } catch (_) {}
  return "https://meet-greet-obj-det.videoraiq.com";
};

const carModelCatalogImageUrl = (pathValue) => {
  const pathText = String(pathValue || "").trim();
  if (!pathText) return "";
  if (/^https?:\/\//i.test(pathText)) return pathText;

  let baseUrl = "";
  try {
    if (config.has("backendDomain")) {
      baseUrl = `${String(config.get("backendDomain") || "").replace(/\/+$/, "")}/api/v2/uploads`;
    }
  } catch (_) {}
  if (!baseUrl) {
    try {
      if (config.has("ImageView")) baseUrl = String(config.get("ImageView") || "");
    } catch (_) {}
  }

  return `${baseUrl.replace(/\/+$/, "")}/${pathText.replace(/^\/+/, "")}`;
};

const HONDA_MODEL_OPTIONS = [
  "Amaze",
  "Amaze 2nd Gen",
  "City",
  "City Hybrid",
  "Elevate",
  "ZR-V",
  "Brio",
  "Jazz",
  "WR-V",
  "Mobilio",
  "BR-V",
  "Civic",
  "Accord",
  "CR-V",
];

const modelOptionKey = (value) => String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const normalizeHondaModel = (value) =>
  HONDA_MODEL_OPTIONS.find((model) => modelOptionKey(model) === modelOptionKey(value)) || null;

// Attribute values arrive from the DS under several spellings and sometimes
// as explicit placeholders. Take the first usable one and treat placeholder
// text as absent, so the logs UI shows a real value or "--", never "unknown".
/**
 * Normalise however DS spells the crossing direction into the boolean the
 * schema stores. Returns undefined for anything unrecognised so a malformed
 * payload fails validation rather than defaulting to "arrived".
 */
const toCheckInFlag = (value) => {
  if (typeof value === "boolean") return value;

  const text = String(value ?? "").trim().toLowerCase();
  if (["checkin", "check_in", "check-in", "in", "entry", "true"].includes(text)) {
    return true;
  }
  if (["checkout", "check_out", "check-out", "out", "exit", "false"].includes(text)) {
    return false;
  }
  return undefined;
};

// A crossing can only be paired when OCR produced a stable vehicle key. Keep
// this in step with VEHICLE_GROUP_KEY below: placeholder plates deliberately
// remain independent events because treating all unreadable plates as one car
// would corrupt custody for unrelated vehicles.
const normalizedReadablePlate = (value) => {
  const plate = String(value ?? "").trim();
  return !plate || ["--", "n/a"].includes(plate.toLowerCase())
    ? null
    : plate.toUpperCase();
};

const firstFilled = (...values) => {
  for (const value of values) {
    if (value === undefined || value === null) continue;
    const text = String(value).trim();
    if (text && !/^(unknown|undefined|null|none|n\/?a)$/i.test(text)) return text;
  }
  return null;
};

// Sortable log columns: the id the client sends -> the real document path.
// A whitelist rather than the raw query value, so a caller can't push an
// arbitrary path into $sort, and so UI column ids (modelName, nvrName) map
// onto the fields those columns actually render.
const LOG_SORT_FIELDS = {
  machineState: 'machineState',
  machineName: 'machineName',
  targetGender: "targetGender",
  description: "description",
  emotion: "emotion",
  timeOfIncident: "timeOfIncident",
  severity: "_severitySortRank",
  incidentName: "incidentName",
  description: "description",
  zone: "zone",
  posture: "posture",
  seat_target: "seat_target",
  resolved: "resolved",
  vehicleNumber: "vehicleNumber",
  vehicleLogCount: "_vehicleLogCountSort",
  modelName: "model_name",
  model_name: "model_name",
  company: "company",
  color: "color",
  colour: "color",
  year: "year",
  currentStatus: "currentStatus",
  count: "count",
  fireCount: "fireCount",
  smokeCount: "smokeCount",
  isFallDetected: "isFallDetected",
  evidenceScore: "evidenceScore",
  doorStatus: "doorStatus",
  violationCount: "violationCount",
  violationDetails: "violations.0.categoryName",
  cylinderCount: "cylinderCount",
  stackHeight: "stackHeight",
  durationSec: "durationSec",
  nvrName: "nvrData.nvrName",
  "nvrData.nvrName": "nvrData.nvrName",
  channelName: "channelData.name",
  "channelData.name": "channelData.name",
  boxId: "boxId",
  completedBy: "completedBy",
  packingZone: "zones.zone",
  boxNumber: "zones.boxNumber",
  timeTakenSec: "zones.timeTakenSec",
  endTimeSource: "endTimeSource",
  detectedVia: "detectedVia",
  confirmationReason: "confirmationReason",
  date: "timeOfIncident",
  startTime: "startTime",
  endTime: "timeOfIncident",
};

const cacheDir = path.join("/tmp", "media-cache"); // You can change this to './cache' or any path
if (!fs.existsSync(cacheDir)) {
  fs.mkdirSync(cacheDir, {
    recursive: true,
  });
}

class IncidentsService {
  async createIncidents(req, res, next) {
    try {
      normalizeVehicleObstructionPayload(req.body);
      try { normalizeUniformIncident(req.body); }
      catch (error) { return res.status(400).json(Response.validationFailResp(error.message, "Validation Failed!")); }

      // A type DS renamed is stored under our existing one (e.g. camera tampering).
      const aliasedType = INCIDENT_TYPE_ALIASES[req.body?.incidentType];
      if (aliasedType) req.body.incidentType = aliasedType;
      if (req.body.incidentType === 'personUnderSuspendedLoad') {
        const { error, value } = incidentsValidate.validateSuspendedLoadIncident(req.body);
        if (error) return res.status(422).json(Response.userFailResp(error.message));
        req.body = value;
      }
      if (req.body.incidentType === 'sackLoadingUnloadingDetection') {
        const validation = sackIncidentSchema.validate(req.body, { convert: false });
        if (validation.error) return res.status(400).json(Response.validationFailResp(validation.error.message, 'Validation Failed!'));
        req.body.channelId ??= req.body.cameraId;
      }
      if (['machineOpsDetection', 'machinePersonAbsence'].includes(req.body.incidentType)) {
        const schema = req.body.incidentType === 'machinePersonAbsence' ? machinePersonAbsenceIncidentSchema : machineOpsIncidentSchema;
        const validation = schema.validate(req.body, { convert: false });
        if (validation.error) return res.status(400).json(Response.validationFailResp(validation.error.message, 'Validation Failed!'));
        req.body.channelId ??= req.body.cameraId;
      }
      if (req.body.incidentType === CASH_MOVEMENT_INCIDENT) {
        req.body.channelId ??= req.body.cameraId;
        req.body.zoneRole ??= req.body.zone_role;
        const { error } = incidentsValidate.validateCashMovementIncident(req.body);
        if (error) return res.status(400).json(Response.validationFailResp(error.message, 'Validation Failed!'));
      }
      const emotionValidation = incidentsValidate.validateEmotionIncident(req.body);
      const genderAgeValidation = incidentsValidate.validateGenderAgeIncident(req.body);
      if (genderAgeValidation.error) return res.status(400).json(Response.validationFailResp(genderAgeValidation.error.message, "Validation Failed!"));
      if (["genderAgeDetection", "genderAgeCount"].includes(req.body.incidentType)) {
        req.body.channelId ??= req.body.cameraId;
        if (req.body.incidentType === "genderAgeCount") req.body.triggerNotification = false;
      }
      if (emotionValidation.error) {
        return res.status(400).json(Response.validationFailResp(emotionValidation.error.message, "Validation Failed!"));
      }
      const postureStackValidation = incidentsValidate.validatePostureOrStackIncident(req.body);
      if (postureStackValidation.error) {
        return res.status(400).json(Response.validationFailResp(postureStackValidation.error.message, 'Validation Failed!'));
      }
      const sittingOnCanValidation = incidentsValidate.validatePersonSittingOnCanIncident(req.body);
      if (sittingOnCanValidation.error) {
        return res.status(400).json(Response.validationFailResp(sittingOnCanValidation.error.message, 'Validation Failed!'));
      }
      const isPitBarricade = req.body.incidentType === PIT_BARRICADE_INCIDENT;
      if (isPitBarricade) {
        req.body.channelId ??= req.body.cameraId;
        const { error } = incidentsValidate.validatePitBarricadeIncident(req.body);
        if (error) return res.status(400).json(Response.validationFailResp(error.message, "Validation Failed!"));
        if (req.body.severity === "medium") req.body.severity = "moderate";
      }
      const hygieneValidation = incidentsValidate.validateHygieneIncident(req.body);
      if (hygieneValidation.error) {
        return res.status(400).json(Response.validationFailResp(hygieneValidation.error.message, "Validation Failed!"));
      }
      const { incidentType, nvrId, channelId, liveDemoData } =
        req.body;
      const isPotentialTheft = incidentType === 'potentialTheft';
      const doorAccess = isDoorAccessIncident(req.body);
      const authorizedDoorAccess = incidentType === "authorizedAccess";
      if (doorAccess) {
        req.body.accessType = doorAccessTypeForIncident(req.body);
        req.body.zoneName ||= req.body.zone;
        req.body.triggerNotification = !authorizedDoorAccess && req.body.triggerNotification !== false;
        req.body.severity = authorizedDoorAccess ? "low" : req.body.severity ?? "high";
        req.body.playBackTime ??= req.body.playbackStart;
        if (!req.body.timeOfIncident || !Number.isFinite(Date.parse(req.body.timeOfIncident))) {
          return res.status(422).json(Response.userFailResp("Door access requires a valid incident time"));
        }
      }
      if (isPotentialTheft) {
        const { error } = incidentsValidate.validatePotentialTheftIncident(req.body);
        if (error) return res.status(400).json(Response.validationFailResp(error.message, 'Validation Failed!'));
      }
      const isSteelStackOverload = incidentType === "loadingUnloadingStockCountingDetection" &&
        normalizeStockSettingMode(req.body.incidentMode) === STEEL_STACK_STOCK_SETTING_MODE;
      if (isSteelStackOverload) {
        const { error } = incidentsValidate.validateSteelStackOverloadIncident(req.body);
        if (error) return res.status(400).json(Response.validationFailResp(error.message, "Validation Failed!"));
      }
      // const userId = req?.verified?.userData?.user_id;

      if (liveDemoData !== undefined && typeof liveDemoData !== "boolean") {
        return res.send(
          Response.validationFailResp("liveDemoData must be a boolean", "Validation Failed!"),
        );
      }

      // DS sometimes posts adminId "" (CastError → 500, incident lost). When
      // the given admin can't be found, the camera's owner is the admin.
      let isAdminExist = mongoose.isValidObjectId(req.body.adminId)
        ? await adminModel.findById(req.body.adminId) : null;
      if (!isAdminExist && !isPotentialTheft && mongoose.isValidObjectId(channelId)) {
        const camera = await Channel.findById(channelId).select("userId").lean();
        if (camera?.userId) isAdminExist = await adminModel.findOne({ user_id: String(camera.userId) });
      }
      if (!isAdminExist) {
        if (isPotentialTheft) return res.status(400).json(Response.userFailResp("Admin not found"));
        return res.send(
          Response.validationFailResp("Admin not found!", "Validation Failed!"),
        );
      }
      const adminId = String(isAdminExist._id);
      req.body.adminId = adminId; // ...req.body saves it on the incident

      const userId = isAdminExist.user_id?.toString();
      // nvrId/channelId are optional for live-demo incidents (no real
      // NVR/camera behind them); required otherwise.
      let channel = null;
      if (channelId) {
        channel = await Channel.findOne({ _id: channelId })
          .populate("profile")
          .lean();
        if (!channel) {
          return res.status(400).json({ error: "Invalid Channel or NVR ID" });
        }
      } else if (!liveDemoData) {
        return res.status(400).json({ error: "channelId is required" });
      }

      const Model = modelMap[incidentType];
      if (!Model) {
        return res
          .status(400)
          .json({ error: `Unknown incident type: ${incidentType}` });
      }

      if ((doorAccess || isPotentialTheft || isSteelStackOverload || [CASH_MOVEMENT_INCIDENT, "genderAgeDetection", "genderAgeCount", "machineOpsDetection", "machinePersonAbsence", "sackLoadingUnloadingDetection", "personSittingOnCan", "personUnderSuspendedLoad"].includes(incidentType)) &&
        (!channel || String(channel.userId) !== userId || String(channel.nvrId) !== String(nvrId))) {
        return res.status(400).json(Response.userFailResp("Camera does not belong to this client and NVR"));
      }
      if (isPitBarricade) {
        if (!channel || String(channel.userId) !== userId || String(channel.nvrId) !== String(nvrId)) {
          return res.status(400).json(Response.userFailResp("Camera does not belong to this client and NVR"));
        }
        const actor = req.verified?.userData;
        const authorizedChannels = req.verified?.authorizedChannel?.channels;
        const isPythonService = actor?.system && actor.service === "python-backend";
        const canWrite = isPythonService ||
          (actor?.user_id != null && String(actor.user_id) === userId && (
            !actor.memberId || authorizedChannels?.some(id => String(id) === channelId)
          ));
        if (!canWrite) {
          return res.status(403).json(Response.accessDeniedResp("You do not have access to this camera"));
        }
        const settingId = channel.detections?.[PIT_BARRICADE_SETTING]?.id;
        const setting = settingId && await DetectionSetting.findOne({ _id: settingId, userId, settingType: PIT_BARRICADE_SETTING })
          .select("settings.trigger_notification settings.zone_configs").lean();
        if (!setting) return res.status(400).json(Response.userFailResp("Pit Barricade Detection is not configured on this camera"));
        const zone = setting.settings?.zone_configs?.find(config => config.name === req.body.zone);
        if ((zone?.trigger_notification ?? setting.settings?.trigger_notification) === false) {
          req.body.triggerNotification = false;
        }
      }
      if (isPotentialTheft && !channel.detections?.[settingTypeForIncident(incidentType)]?.id) {
        return res.status(400).json(Response.userFailResp("Person tracking is not configured on this camera"));
      }
      if (doorAccess) {
        const doorSettingId = channel.detections?.doorAccessSettings?.id;
        const doorSetting = doorSettingId && await DetectionSetting.findOne({ _id: doorSettingId, userId, settingType: "doorAccessSettings" })
          .select("settings.trigger_notification").lean();
        if (!doorSetting) return res.status(400).json(Response.userFailResp("Door Access is not configured on this camera"));
        if (doorSetting.settings?.trigger_notification === false) req.body.triggerNotification = false;
      }
      const { triggerNotification } = req.body;
      if (incidentType === 'machinePersonAbsence') {
        const rollerSettingId = channel?.detections?.machineOpsDetectionSettings?.id;
        const rollerSetting = rollerSettingId && await DetectionSetting.findById(rollerSettingId)
          .select('settings.machine_type').lean();
        if (rollerSetting?.settings?.machine_type !== 'roller') {
          return res.status(200).json(Response.userSuccessResp(
            'Person Absent incidents are disabled for this camera', { accepted: false, ignored: true },
          ));
        }
      }
      const incidentSchedule = await resolveIncidentDetectionSchedule(channel, req.body);
      if (incidentSchedule?.active === false) {
        return res.status(200).json(Response.userSuccessResp(
          "Detection is inactive for this incident", { accepted: false, ignored: true },
        ));
      }
      if (incidentType === 'personSittingOnCan') {
        const allowed = await getAllowedDetectionTypes({ adminId, userId });
        const configured = channel?.detections?.personSittingOnCanDetectionSettings;
        if (!allowed.has('personSittingOnCanDetectionSettings') || configured?.enabled !== true || !configured?.id) {
          return res.status(403).json(Response.accessDeniedResp('Person Sitting On Can is not active on this camera'));
        }
      }
      if (incidentType === 'personUnderSuspendedLoad' && !channel?.detections?.suspendedLoadSettings?.id) return res.status(422).json(Response.userFailResp('Suspended load detection is not configured for this camera'));
      // Count posts are snapshots, never alerts. They may omit channelId and
      // timeOfIncident; cameraId identifies the channel and receipt time is used.
      if (incidentType === "genderAgeCount") {
        const snapshot = await Model.create({
          ...req.body, userId, timeOfIncident: req.body.timeOfIncident || new Date(),
          triggerNotification: false,
        });
        // Notify every session to reload through the permission-checked API.
        // The socket event carries no counts or camera data.
        void sendPayloadToUser(null, `genderAgeCounts_${adminId}`, {
          updatedAt: snapshot.createdAt,
        }).catch(error => logger.error(`Gender count refresh notification failed: ${error.message}`));
        return res.status(200).json(Response.userSuccessResp("Gender counts recorded", { Incident: snapshot.toObject() }));
      }

      // Door open/close: every alert and the resolved post is its own
      // incident, created below (doorIncident.js). A retried post is not.
      if (incidentType === "doorDetection") {
        normalizeDoorPost(req.body);
        const retried = channelId && await findDoorRetry(Model, { userId, channelId, body: req.body });
        if (retried) {
          return res.status(200).json(
            Response.userSuccessResp("Incident already processed", { Incident: retried.toObject(), duplicate: true }),
          );
        }
      }

      // Retry deliveries keep their eventId so stock counts and machine
      // state events do not create duplicate incidents or notifications.
      if (
        ["loadingUnloadingStockCountingDetection", "sackLoadingUnloadingDetection", "machineOpsDetection", "machinePersonAbsence"].includes(incidentType) &&
        req.body.eventId
      ) {
        const existingIncident = await Model.findOne({
          userId: userId?.toString(),
          incidentType, eventId: String(req.body.eventId).trim(),
        });
        if (existingIncident) {
          return res.status(200).json(
            Response.userSuccessResp("Incident already processed", {
              Incident: existingIncident.toObject(),
              duplicate: true,
            }),
          );
        }
      }

      // A desk absence is one incident from "desk empty" to "operator back".
      // DS re-posts the same eventId when the operator returns; that closes
      // the open incident instead of raising a second alert.
      if (incidentType === "deskSolarShoulderDetection" && req.body.eventId) {
        const filter = {
          userId: userId?.toString(),
          eventId: String(req.body.eventId).trim(),
        };
        const closing = {};
        if (req.body.returnedAt) closing.returnedAt = req.body.returnedAt;
        if (req.body.durationSec != null) closing.durationSec = req.body.durationSec;
        const existingIncident = Object.keys(closing).length
          ? await Model.findOneAndUpdate(filter, { $set: closing }, { new: true, runValidators: true })
          : await Model.findOne(filter);
        if (existingIncident) {
          return res.status(200).json(
            Response.userSuccessResp("Incident updated", {
              Incident: existingIncident.toObject(),
              duplicate: true,
            }),
          );
        }
      }

      // DS's per-panel payload ("Solar panel processing", with `zones`). Every
      // panel feeds the Solder Line throughput; only a panel that left joints
      // undone becomes an incident (and so an alert). A complete panel is not
      // an incident at all, so it never floods Incident Center or email.
      let solderPanel = null;
      if (incidentType === "deskSolarShoulderDetection" && req.body.zones && typeof req.body.zones === "object") {
        if (!channelId) return res.status(400).json({ error: "channelId is required" });
        solderPanel = await recordSolderPanel({ userId, channelId, body: req.body });
        delete req.body.zones; // stored normalized below, not as DS's object
        if (!solderPanel.missedJoints) {
          return res.status(200).json(
            Response.userSuccessResp("Panel recorded", { panelId: solderPanel.panelId, zones: solderPanel.zones, requiredJoints: solderPanel.requiredJoints, completedJoints: solderPanel.completedJoints, missedJoints: 0 }),
          );
        }
        const retried = await Model.findOne({
          userId: userId?.toString(),
          channelId,
          eventType: "panel",
          panelId: solderPanel.panelId,
          timeOfIncident: solderPanel.time,
        });
        if (retried) {
          return res.status(200).json(
            Response.userSuccessResp("Incident already processed", { Incident: retried.toObject(), duplicate: true }),
          );
        }
      }

      const usesCaptureTime = doorAccess || isPotentialTheft || ['machinePersonAbsence', 'genderAgeDetection', 'personPostureDetection', 'cansStackDetection', 'personSittingOnCan'].includes(incidentType);
      let currentTime = new Date();
      if (incidentType === "personUnderSuspendedLoad") currentTime = new Date(req.body.timeOfIncident);
      else if (incidentSchedule?.schedule?.mode === "custom") {
        currentTime = incidentSchedule.scheduleTime;
      } else if (usesCaptureTime && req.body.timeOfIncident) {
        currentTime = new Date(req.body.timeOfIncident);
      }

      // Check if the incidentType needs special update logic. Requires a
      // real channelId — live-demo incidents without one skip straight to
      // the generic single-document creation path below.
      if (
        channelId &&
        [
          "countPersons",
          "countVehicles",
          "genericObjectDetection",
          "lineCrossing",
        ].includes(incidentType)
      ) {
        // update the same document in a day
        const startOfDay = new Date(currentTime);
        startOfDay.setHours(0, 0, 0, 0);

        const recentIncident = await Model.findOne({
          nvrId,
          channelId,
          userId: userId?.toString(),
          incidentType,
          timeOfIncident: { $gte: startOfDay },
        }).sort({ timeOfIncident: -1 });

        const channelData = await channelsModel
          .findOne({ _id: channelId })
          .populate("profile")
          .lean();
        let detectionType = channelData.detections[settingTypeForIncident(incidentType)];

        if (!detectionType) {
          return res.send(
            Response.validationFailResp(
              "Detection setting not found!",
              "Validation Failed!",
            ),
          );
        }

        let detectionSetting = await DetectionSetting.findOne({
          _id: detectionType.id,
        });

        if (recentIncident) {
          // Update logic depending on incidentType
          if (
            incidentType === "countPersons" ||
            incidentType === "countVehicles"
          ) {
            recentIncident.timeOfIncident = req?.body?.timeOfIncident;
            recentIncident.count = req.body.count;
            recentIncident.timeSeries.push({
              count: req.body.count ?? 0, // or appropriate value
            });
          } else if (incidentType === "genericObjectDetection") {
            recentIncident.timeOfIncident = req?.body?.timeOfIncident;
            recentIncident.objectsDetected = req.body.objectsDetected;
            recentIncident.timeSeries.push({
              objectsDetected: req.body.objectsDetected,
            });
          } else if (incidentType === "lineCrossing") {
            recentIncident.timeOfIncident = req?.body?.timeOfIncident;
            const type = req.body.type || "all";
            const entry = Number(req.body.entry ?? 0);
            const exit = Number(req.body.exit ?? 0);
            recentIncident.type = type;
            recentIncident.totalEntry = (recentIncident.totalEntry || 0) + entry;
            recentIncident.totalExit = (recentIncident.totalExit || 0) + exit;
            recentIncident.timeSeries.push({
              timestamp: req?.body?.timeOfIncident || new Date(),
              type,
              entry,
              exit,
            });
          } else if (incidentType === "crowdDetection") {
            recentIncident.timeOfIncident = req?.body?.timeOfIncident;
            recentIncident.croudCount = req.body.count;
            recentIncident.timeSeries.push({
              croudCount: req.body.count ?? 0, // or appropriate value
            });
          } else if (incidentType === "personalProtectiveEquipment") {
            recentIncident.timeOfIncident = req?.body?.timeOfIncident;
            recentIncident.helmetCount = req.body.count;
            recentIncident.timeSeries.push({
              croudCount: req.body.count ?? 0, // or appropriate value
              ppe: {
                ...req.body.ppe,
                helmet: {
                  yes: req.body.ppe?.helmet?.yes ?? 0,
                  no: req.body.ppe?.helmet?.no ?? 0,
                },
                safety_jacket: {
                  yes: req.body.ppe?.safety_jacket?.yes ?? 0,
                  no: req.body.ppe?.safety_jacket?.no ?? 0,
                },
              },
            });
          } else if (incidentType === "lightDetection") {
            recentIncident.timeOfIncident = req?.body?.timeOfIncident;
            ((recentIncident.currentStatus = req.body?.lightDetection?.status),
              (recentIncident.currentImage = req.body?.lightDetection?.Image));
            recentIncident.timeSeries.push({
              status: req.body?.lightDetection?.status,
              Image: req.body?.lightDetection?.Image,
            });
          } else if(incidentType === "deskAbsence") {
            recentIncident.timeOfIncident = req?.body?.timeOfIncident;
            recentIncident.personPresent = req?.body?.personPresent;
            recentIncident.timeSeries.push({
              personCount: req.body.personCount ?? 0,
              zoneName: req.body.zoneName,
              personPresent: req.body.personPresent,
            });
          }

          // New payloads may carry a fresh confidence for the same-day doc.
          if (req.body.ConfidenceScoreInPercentage != null) {
            recentIncident.ConfidenceScoreInPercentage =
              req.body.ConfidenceScoreInPercentage;
          }

          await recentIncident.save();

          delete recentIncident.timeSeries;

          let incidentObj = recentIncident.toObject();
          incidentObj.push = channelData?.profile?.notification?.channels?.push;

          if (detectionSetting && recentIncident) {
            incidentObj.detectionSetting = detectionSetting;
            incidentObj.channelName = channel.name;
          }

          // await sendPayloadToUser(userId, `cameradetection_${recentIncident.nvrId}_${recentIncident.channelId}`, incidentObj);
          void sendPayloadToUser(
            userId,
            `cameradetection_${isAdminExist?._id}`,
            incidentObj,
          );

          // ! alert trigger
          // if (channelData?.profile?.notification?.channels?.email===true) {
          // if (
          //   channelData?.profile &&
          //   (await JobsService.handleProfileNotification(
          //     channelData?.profile,
          //     channelId,
          //   ))
          // ) {
            const shouldTriggerAlert =
              triggerNotification !== false &&
              incidentType !== "countPersons" &&
              incidentType !== "countVehicles";

            if (shouldTriggerAlert) {
              void triggerAlertOnIncident({
                detectionType: incidentType,
                nvrId,
                channelId,
                saved: recentIncident,
                adminId
              }).catch((err) => logger.error(err));
              void sendIncidentPush({ admin: isAdminExist, incident: incidentObj });
            }
          // }
          delete incidentObj.timeSeries;
          return res
            .status(200)
            .json(
              Response.userSuccessResp("Incident updated successfully", {
                Incident: incidentObj,
              }),
            );
        }
      }

      if (incidentType === "uniformDetection" && req.body.severity === undefined) {
        const linkedId = channel?.detections?.uniformDetectionSettings?.id;
        const configured = linkedId ? await DetectionSetting.findById(linkedId).select("settings.levelOfImportance").lean() : null;
        req.body.severity = configured?.settings?.levelOfImportance ?? "moderate";
      }

      if (incidentType === CASH_MOVEMENT_INCIDENT) {
        const id = channel?.detections?.[CASH_MOVEMENT_SETTING]?.id;
        const setting = id ? await DetectionSetting.findOne({ _id: id, userId }).select('settings.zone_configs').lean() : null;
        const allowed = await getAllowedDetectionTypes({ adminId, userId });
        if (!setting || !allowed.has(CASH_MOVEMENT_SETTING)) {
          return res.status(403).json(Response.accessDeniedResp('Cash Movement Detection is not configured for this camera'));
        }
        const zoneName = req.body.zoneName || req.body.zone;
        const zone = setting?.settings?.zone_configs?.find(config => config.name?.trim().toLowerCase() === zoneName.toLowerCase());
        req.body.zoneRole ??= zone?.zone_role;
        req.body.zoneName = req.body.zone = zoneName;
        req.body.playBackTime ??= req.body.playbackStart;
      }

      // Else: Create new incident
      const newIncident = new Model({
        ...req.body,
        userId,
        timeOfIncident: currentTime,
        ...(isPotentialTheft && {
          playBackTime: req.body.playbackStart ?? req.body.pickupTime,
          detectionName: PERSON_TRACKING_WITHOUT_FACE_AUTH,
        }),
      });

      if (incidentType === "countPersons" || incidentType === "countVehicles") {
        newIncident.timeOfIncident = req?.body?.timeOfIncident;
        newIncident.timeSeries.push({
          count: req.body.count ?? 0, // or appropriate value
        });
      } else if (incidentType === "genericObjectDetection") {
        newIncident.timeOfIncident = req?.body?.timeOfIncident;
        newIncident.timeSeries.push({
          objectsDetected: req.body.objectsDetected,
        });
      } else if (incidentType === "lineCrossing") {
        newIncident.timeOfIncident = req?.body?.timeOfIncident;
        const type = req.body.type || "all";
        const entry = Number(req.body.entry ?? 0);
        const exit = Number(req.body.exit ?? 0);
        newIncident.type = type;
        newIncident.totalEntry = entry;
        newIncident.totalExit = exit;
        newIncident.timeSeries.push({
          timestamp: req?.body?.timeOfIncident || new Date(),
          type,
          entry,
          exit,
        });
      } else if (incidentType === "crowdDetection") {
        newIncident.timeOfIncident = req?.body?.timeOfIncident;
        newIncident.croudCount = req.body.count;
        newIncident.timeSeries.push({
          croudCount: req.body.count ?? 0, // or appropriate value
        });
      } else if (incidentType === "personalProtectiveEquipment") {
        newIncident.timeOfIncident = req?.body?.timeOfIncident;
        newIncident.croudCount = req.body.count;
        newIncident.timeSeries.push({
          croudCount: req.body.count ?? 0, // or appropriate value
          ppe: {
            ...req.body.ppe,
            helmet: {
              yes: req.body.ppe?.helmet?.yes ?? 0,
              no: req.body.ppe?.helmet?.no ?? 0,
            },
            safety_jacket: {
              yes: req.body.ppe?.safety_jacket?.yes ?? 0,
              no: req.body.ppe?.safety_jacket?.no ?? 0,
            },
          },
        });
      } else if (incidentType === "lightDetection") {
        newIncident.timeOfIncident = req?.body?.timeOfIncident;
        newIncident.currentStatus = req.body?.lightDetection?.status;
        newIncident.currentImage = req.body?.lightDetection?.image;
        newIncident.timeSeries.push({
          status: req.body?.lightDetection?.status,
          Image: req.body?.lightDetection?.Image,
        });
      } else if (incidentType === "doorDetection") {
        // First post of an episode (the flat fields come in with ...req.body).
        newIncident.timeOfIncident = req?.body?.timeOfIncident || currentTime;
        if (req.body.isResolved) newIncident.stateEndedAt = newIncident.timeOfIncident;
        else newIncident.lastAlertAt = newIncident.timeOfIncident;
      } else if (incidentType === "bagDetection") {
        newIncident.timeOfIncident = req?.body?.timeOfIncident;
        ((newIncident.count = req?.body?.count),
          (newIncident.Image = req?.body?.Image));
      } else if (incidentType === "vehicleDetection") {
        newIncident.timeOfIncident = req?.body?.timeOfIncident;
        ((newIncident.count = req?.body?.count),
          (newIncident.Image = req?.body?.Image));
      } else if (incidentType === "deskAbsence") {
        newIncident.timeOfIncident = req?.body?.timeOfIncident;
        newIncident.personPresent = req?.body?.personPresent;
        newIncident.Image = req?.body?.Image;
        newIncident.timeSeries.push({
          personCount: req.body.personCount ?? 0,
          zoneName: req.body.zoneName,
          personPresent: req.body.personPresent,
        });
      } else if (incidentType === "guardAbsence") {
        newIncident.timeOfIncident = req?.body?.timeOfIncident;
        newIncident.personPresent = req?.body?.personPresent;
        newIncident.Image = req?.body?.Image;
      } else if (incidentType === "guardSleepingDetection") {
        newIncident.timeOfIncident = req?.body?.timeOfIncident;
        newIncident.isSleeping = req?.body?.isSleeping;
        newIncident.Image = req?.body?.Image;
      } else if (incidentType === "cylinderDetection") {
        newIncident.timeOfIncident = req?.body?.timeOfIncident ?? currentTime;
        newIncident.Image = req?.body?.Image;
      } else if (incidentType === "vehicleObstruction") {
        newIncident.timeOfIncident = req?.body?.timeOfIncident;
        ((newIncident.count = req?.body?.count),
          (newIncident.Image = req?.body?.Image));
      } else if (incidentType === "unauthorizedParkingDetection") {
        newIncident.timeOfIncident = req?.body?.timeOfIncident;
        newIncident.count = req?.body?.count ?? 1;
        newIncident.alertThreshold = req?.body?.alertThreshold;
        newIncident.triggerNotification = req?.body?.triggerNotification;
        newIncident.Image = req?.body?.Image;
      } else if (incidentType === "vehicleTypeDetection") {
        newIncident.timeOfIncident = req?.body?.timeOfIncident;
        ((newIncident.vehicleType = req?.body?.vehicleType),
          (newIncident.Image = req?.body?.Image));
      } else if (incidentType === "loiteringDetection") {
        newIncident.timeOfIncident = req?.body?.timeOfIncident;
        newIncident.Image = req?.body?.Image;
        // outTime = timeOfIncident; inTime = timeOfIncident - loiteringSeconds.
        const loiteringSeconds = Number(req?.body?.loiteringSeconds);
        if (newIncident.timeOfIncident && Number.isFinite(loiteringSeconds)) {
          newIncident.loiteringSeconds = loiteringSeconds;
          newIncident.outTime = new Date(newIncident.timeOfIncident);
          newIncident.inTime = new Date(newIncident.outTime.getTime() - loiteringSeconds * 1000);
        }
      } else if (incidentType === "tableOccupancyDetection") {
        newIncident.timeOfIncident = req?.body?.timeOfIncident;
        newIncident.Image = req?.body?.Image;
      } else if (incidentType === "mobilePhoneDetection") {
        newIncident.timeOfIncident = req?.body?.timeOfIncident;
        newIncident.Image = req?.body?.Image;
      } else if (incidentType === "fireSmokeDetection") {
        newIncident.timeOfIncident = req?.body?.timeOfIncident;
        newIncident.Image = req?.body?.Image;
        newIncident.count = req?.body?.count;
        newIncident.fireCount = req?.body?.fireCount;
        newIncident.smokeCount = req?.body?.smokeCount;
        newIncident.triggerNotification = req?.body?.triggerNotification;
      } else if (incidentType === "personFallSickDetection") {
        newIncident.timeOfIncident = req?.body?.timeOfIncident;
        newIncident.Image = req?.body?.Image;
        newIncident.count = req?.body?.count;
        newIncident.isFallDetected = req?.body?.isFallDetected;
        newIncident.evidenceScore = req?.body?.evidenceScore;
        newIncident.triggerNotification = req?.body?.triggerNotification;
      } else if (incidentType === "blurredCameraDetection") {
        newIncident.timeOfIncident = req?.body?.timeOfIncident ?? currentTime;
        newIncident.Image = req?.body?.Image;
        newIncident.tamperType = req?.body?.tamperType;
        newIncident.isBlurred = req?.body?.isBlurred;
        newIncident.count = req?.body?.count ?? 1;
        newIncident.alertThreshold = req?.body?.alertThreshold ?? 80;
        newIncident.triggerNotification = req?.body?.triggerNotification;
      } else if (incidentType === "deskSolarShoulderDetection") {
        if (solderPanel) {
          // A panel with missed joints (see the routing above).
          newIncident.eventType = "panel";
          newIncident.timeOfIncident = solderPanel.time;
          newIncident.panelId = solderPanel.panelId;
          newIncident.zones = solderPanel.zones;
          newIncident.missedJoints = solderPanel.missedJoints;
          newIncident.requiredJoints = solderPanel.requiredJoints;
          newIncident.completedJoints = solderPanel.completedJoints;
        } else {
          // An absence: eventId, personCount, capacity, thresholdSec,
          // durationSec and returnedAt arrive under their own names via
          // ...req.body above.
          newIncident.timeOfIncident = req?.body?.timeOfIncident ?? currentTime;
          newIncident.zone = firstFilled(req.body.zone, req.body.zoneName, req.body.zone_name);
        }
      } else if (industrialIncidentTypes.has(incidentType)) {
        newIncident.timeOfIncident = incidentType === "emotionDetection"
          ? req.body.timeOfIncident
          : req?.body?.timeOfIncident ?? currentTime;
        newIncident.Image = req?.body?.Image;
        newIncident.count = req?.body?.count;
        newIncident.alertThreshold = req?.body?.alertThreshold;
        newIncident.triggerNotification = req?.body?.triggerNotification;
      } else if (incidentType === "foodServicePPEDetection") {
        newIncident.timeOfIncident = req?.body?.timeOfIncident;
        newIncident.Image = req?.body?.Image;
        newIncident.timeSeries.push({
          croudCount: req.body.count ?? 0, // or appropriate value
          ppe: {
            gloves: {
              yes: req.body.ppe?.gloves?.yes ?? 0,
              no: req.body.ppe?.gloves?.no ?? 0,
            },
            apron: {
              yes: req.body.ppe?.apron?.yes ?? 0,
              no: req.body.ppe?.apron?.no ?? 0,
            }, 
            vest: {
              yes: req.body.ppe?.vest?.yes ?? 0,
              no: req.body.ppe?.vest?.no ?? 0,
            },
            mask: {
              yes: req.body.ppe?.mask?.yes ?? 0,
              no: req.body.ppe?.mask?.no ?? 0,
            }, 

          },
        });
      }else if(incidentType === "carModelDetection"){
        newIncident.timeOfIncident = req?.body?.timeOfIncident;
        newIncident.Image = req?.body?.Image;
        newIncident.model_name = req?.body?.model_name;
        newIncident.vehicleNumber = req?.body?.vehicleNumber;
        // The DS has shipped these three under different keys across pipeline
        // versions (`colour`, `make`/`brand`, `model_year`). Accept every
        // spelling we have seen: the schema keeps one canonical field each,
        // and an unrecognised key would otherwise be stored as null and render
        // as "--" in Car Logs even though the DS did send a value.
        newIncident.color = firstFilled(req?.body?.color, req?.body?.colour);
        newIncident.company = firstFilled(
          req?.body?.company,
          req?.body?.make,
          req?.body?.brand,
          req?.body?.manufacturer,
        );
        newIncident.year = toModelYear(
          req?.body?.year ?? req?.body?.model_year ?? req?.body?.manufacture_year,
        );
      } else if (incidentType === "vehicleCheckInOut") {
        newIncident.timeOfIncident = req?.body?.timeOfIncident;
        newIncident.zone = firstFilled(req.body.zone, req.body.zoneName, req.body.zone_name);
        newIncident.Image = req?.body?.Image;
        newIncident.vehicleNumber = req?.body?.vehicleNumber;
        // Direction is the required field, and DS has no settled spelling for
        // it: accept the boolean, the "checkin"/"checkout" string, and the
        // in/out shorthand. Anything unrecognised stays undefined so the
        // schema rejects the incident instead of silently recording an
        // arrival as a departure.
        newIncident.checkin = toCheckInFlag(
          req?.body?.checkin ?? req?.body?.direction ?? req?.body?.event_type,
        );
        // Same multi-spelling tolerance the car-model branch needs, since the
        // same DS pipeline supplies these when it reads the vehicle.
        newIncident.model_name = req?.body?.model_name;
        newIncident.color = firstFilled(req?.body?.color, req?.body?.colour);
        newIncident.company = firstFilled(
          req?.body?.company,
          req?.body?.make,
          req?.body?.brand,
          req?.body?.manufacturer,
        );
        newIncident.year = toModelYear(
          req?.body?.year ?? req?.body?.model_year ?? req?.body?.manufacture_year,
        );

        const vehiclePlate = normalizedReadablePlate(newIncident.vehicleNumber);
        if (vehiclePlate && typeof newIncident.checkin === "boolean") {
          const platePattern = `^\\s*${escapeRegex(vehiclePlate)}\\s*$`;
          const previousCrossing = await VehicleCheckInOutIncident.findOne({
            userId: userId?.toString(),
            incidentType: "vehicleCheckInOut",
            vehicleNumber: { $regex: platePattern, $options: "i" },
          })
            // Creation order is intentional. The rule describes the order in
            // which detector events are accepted, even if a payload contains
            // a stale timeOfIncident value.
            .sort({ createdAt: -1, _id: -1 })
            .select({ checkin: 1 })
            .lean();

          // A vehicle visit must always start with check-in. Never persist an
          // orphan checkout, since it cannot close a valid open visit.
          if (!previousCrossing && newIncident.checkin === false) {
            const reason = `Ignored check-out without a preceding check-in for ${vehiclePlate}`;

            logger.warn(reason);
            return res.status(200).json(
              Response.userSuccessResp(reason, {
                accepted: false,
                ignored: true,
                vehicleNumber: vehiclePlate,
                receivedDirection: "check-out",
                expectedDirection: "check-in",
              }),
            );
          }

          if (
            previousCrossing &&
            previousCrossing.checkin === newIncident.checkin
          ) {
            const receivedDirection = newIncident.checkin ? "check-in" : "check-out";
            const expectedDirection = newIncident.checkin ? "check-out" : "check-in";
            const reason = `Ignored repeated ${receivedDirection}; expected ${expectedDirection} for ${vehiclePlate}`;

            logger.warn(reason);
            return res.status(200).json(
              Response.userSuccessResp(reason, {
                accepted: false,
                ignored: true,
                vehicleNumber: vehiclePlate,
                receivedDirection,
                expectedDirection,
              }),
            );
          }
        }
      }



      let incidentObj;
      try {
        if (isPotentialTheft) await Model.init();
        incidentObj = await newIncident.save();
      } catch (error) {
        if (!isPotentialTheft || error.code !== 11000 || !error.keyPattern?.personId) throw error;
        const existing = await Model.findOne({ adminId, personId: req.body.personId }).lean();
        if (!existing) throw error;
        return res.status(200).json(Response.userSuccessResp("Incident already processed", {
          Incident: existing, duplicate: true,
        }));
      }
      let saved = incidentObj.toObject();
      if (authorizedDoorAccess) {
        return res.status(200).json(Response.userSuccessResp("Door access recorded", { Incident: saved }));
      }

      // No real channel to enrich from / route alerts through — live-demo
      // incidents without a channelId stop here.
      if (!channelId) {
        delete saved.timeSeries;
        if (liveDemoData === true && saved.videoId) {
          void sendPayloadToUser(userId, `liveDemoIncident_${adminId}`, saved);
        }
        return res
          .status(200)
          .json(
            Response.userSuccessResp("Incident created successfully", {
              Incident: saved,
            }),
          );
      }

      const channelData = await channelsModel
        .findOne({ _id: channelId })
        .populate("profile")
        .lean();

      const detectionType = channelData.detections[doorAccess ? "doorAccessSettings" : settingTypeForIncident(incidentType)];
      if (!detectionType) {
        return res.send(
          Response.validationFailResp(
            "Detection setting not found!",
            "Validation Failed!",
          ),
        );
      }

      let detectionSetting = await DetectionSetting.findOne({
        _id: detectionType.id,
      });

      saved.channelName = channel?.name;
      if (detectionSetting) {
        saved.detectionSetting = doorAccess
          ? { _id: detectionSetting._id, name: detectionSetting.name, settingType: detectionSetting.settingType }
          : detectionSetting;
      }
      saved.push = channelData?.profile?.notification?.channels?.push;
      // await sendPayloadToUser(userId, `cameradetection_${saved.nvrId}_${saved.channelId}`, saved);
      void sendPayloadToUser(
        userId,
        `cameradetection_${isAdminExist?._id}`,
        saved,
      );

      // ! alert trigger
      // if (channelData?.profile?.notification?.channels?.email===true) {

      // if (
      //   channelData?.profile &&
      //   (await JobsService.handleProfileNotification(
      //     channelData?.profile,
      //     channelId,
      //   ))
      // ) {
        const shouldTriggerAlert =
          triggerNotification !== false &&
          incidentType !== "countPersons" &&
          incidentType !== "countVehicles";

        if (shouldTriggerAlert) {
          void triggerAlertOnIncident({
            detectionType: incidentType,
            nvrId,
            channelId,
            saved,
            adminId
          }).catch((err) => logger.error(err));
          void sendIncidentPush({ admin: isAdminExist, incident: saved });
        }
      // }

      delete saved.timeSeries;
      return res
        .status(200)
        .json(
          Response.userSuccessResp("Incident created successfully", {
            Incident: saved,
          }),
        );
    } catch (error) {
      logger.error(`[INCIDENT_CREATE_ERROR] Failed to create incident`, {
        incidentType: req.body?.incidentType,
        channelId: req.body?.channelId,
        nvrId: req.body?.nvrId,
        adminId: req.body?.adminId,
        errorMessage: error.message,
        errorStack: error.stack,
        timestamp: new Date().toISOString(),
      });
      next(new AppError("Failed to create Incident", 500));
    }
  }

  async getAllIncidentsById(req, res, next) {
    try {
      const { channelId, incidentId, skip = 0, limit = 10, liveDemoData } = req.query;
      let user_id = req?.verified?.userData?.user_id;
      // Validate presence of at least one
      if (!channelId && !incidentId) {
        return res
          .status(400)
          .json({ error: "Either channelId or incidentId must be provided." });
      }

      let filter = {
        Image: { $exists: true, $nin: [null, "", undefined, "https://"] },
        userId: user_id.toString(),
        // liveDemoData: true -> demo incidents only | false/omitted -> real incidents only
        liveDemoData: liveDemoData ? true : { $ne: true },
      };

      // If channelId is provided, validate and check existence
      if (channelId) {
        const { error, value } = incidentsValidate.getChannel({ channelId });
        if (error) return res.status(400).json({ error });

        const isChannelExist = await channelsModel.findOne({
          _id: value.channelId,
        }).setOptions({ includeInactive: true });
        if (!isChannelExist)
          return res.status(400).json({ error: "No channel found." });

        filter.channelId = new mongoose.Types.ObjectId(value.channelId);
        filter.incidentType = { $nin: ["authorizedAccess", "doorAccessImport"] };
      }

      // If incidentId is provided instead
      if (!channelId && incidentId) {
        if (!mongoose.Types.ObjectId.isValid(incidentId)) {
          return res.status(400).json({ error: "Invalid incidentId format" });
        }
        filter._id = new mongoose.Types.ObjectId(incidentId);
      }

      // Get paginated data using aggregation
      const data = await Incident.aggregate([
        { $match: filter },
        // Lookup NVR info
        {
          $lookup: {
            from: "nvrs", // Collection name for NVRs
            localField: "nvrId",
            foreignField: "_id",
            as: "nvrData",
          },
        },
        {
          $unwind: {
            path: "$nvrData",
            preserveNullAndEmptyArrays: true,
          },
        },

        // Lookup Channel info
        {
          $lookup: {
            from: "channels", // Collection name for Channels
            localField: "channelId",
            foreignField: "_id",
            as: "channelData",
          },
        },
        {
          $unwind: {
            path: "$channelData",
            preserveNullAndEmptyArrays: true,
          },
        },
        { $skip: Number(skip) },
        { $limit: Number(limit) },
      ]);

      // Name the registered user each detected plate belongs to, so a
      // deep-linked Vehicle Detection incident reads the same as the list.
      const adminId = req?.verified?.userData?.adminId;
      await Promise.all([attachTaggedUsers(data, adminId), attachLateArrivalDetails(data, adminId), attachMachineOpsRuntime(Incident, data)]);
      for (const incident of data) if (incident.incidentType === 'deskSolarShoulderDetection' && incident.eventType === 'panel') Object.assign(incident, solderPanelCounts(incident));

      // Get total count
      const totalCount = await Incident.countDocuments(filter);

      res.status(200).json({
        message: "Incidents fetched successfully",
        totalCount,
        data,
      });
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch incidents", 500));
    }
  }

  async getAllIncidents(req, res, next) {
    try {
      let user_id = req?.verified?.userData?.user_id;
      let memberId = req?.verified?.userData?.memberId;
      const adminId = req?.verified?.userData?.adminId;

      let authorizedNvrs = req?.verified?.authorizedNvr?.nvrIds || [];
      let authorizedChannels = req?.verified?.authorizedChannel?.channels || [];
      let authorizedDepartments =
        req?.verified?.authorizedChannel?.departmentIds || [];
      let authorizedLocations = req?.verified?.authorizedNvr?.locations || [];
      if (!user_id) {
        logger.error("User ID not provided in request");
        return res
          .status(400)
          .json(Response.userFailResp("Please provide user_id"));
      }
      const { skip = 0, limit = 10 } = req.query;
      let {
        startDate,
        endDate,
        // Time-of-day window, "HH:mm" in UTC (24-hour) — the frontend
        // converts whatever the admin picked in the org's local 12-hour time
        // to UTC before sending, so this endpoint only ever compares UTC
        // strings and never needs to know the org's timezone.
        fromTime,
        toTime,
        nvrId,
        channelId,
        location,
        department,
        reportStatus,
        checkInOrCheckOutCamera,
        incidentTypeFilter,
        incidentMode,
        zoneRole,
        severity,
        statusFilter,
        // Vehicle Detection: free-text over plate + tagged user's name, and
        // an all/tagged/untagged filter. Both are no-ops for other types,
        // whose incidents carry no vehicleNumber.
        search,
        tagStatus,
        liveDemoData,
        videoId,
      } = req.body;

      const stockModeFilter = stockIncidentModeFilter(incidentMode);
      if (!stockModeFilter) {
        return res.status(400).json(Response.userFailResp("Invalid stock incident mode."));
      }
      const cashRoleFilter = cashZoneRoleFilter(zoneRole);
      if (!cashRoleFilter) return res.status(400).json(Response.userFailResp('Invalid Cash Movement zone role.'));

      // Shared with the Analytics overview breakdown so the "why is this in the
      // total but not in Alerts?" explanation can never drift from what this
      // list actually filters on.
      const matchStage = {
        Image: { $exists: true, $nin: [null, "", undefined, "https://"] },
        incidentType: { $nin: ALERT_FEED_EXCLUDED_TYPES },
        userId: user_id.toString(),
        incidentName: { $not: /Guard Present/i },
        // liveDemoData: true -> demo incidents only | false/omitted -> real incidents only
        liveDemoData: liveDemoData ? true : { $ne: true },
      };
      // Detection-history questions include events without snapshots. Keep
      // all ownership and member channel restrictions below unchanged.
      if (req.body?.eventSource === "detection_history") {
        delete matchStage.Image;
        delete matchStage.incidentType;
        delete matchStage.incidentName;
      }
      // Live Demo's Event Log includes count snapshots and events without an
      // image. Keep the normal Incident Center alert filters unchanged.
      if (liveDemoData === true && (req.body?.eventSource === "live_demo" || videoId)) {
        delete matchStage.Image;
        delete matchStage.incidentType;
        delete matchStage.incidentName;
        if (videoId) {
          if (!mongoose.Types.ObjectId.isValid(videoId)) {
            return res.status(400).json(Response.userFailResp("Invalid Live Demo videoId"));
          }
          matchStage.videoId = new mongoose.Types.ObjectId(videoId);
        }
      }

      // Filter: status (new / resolved). Defaults to
      // unresolved-only (previous hardcoded behavior) when nothing is selected.
      const statusFilters = Array.isArray(statusFilter)
        ? statusFilter
        : statusFilter
        ? [statusFilter]
        : [];
      const STATUS_CONDITIONS = {
        new: { resolved: false, $or: [{ "report.status": { $exists: false } }, { "report.status": { $ne: true } }] },
        resolved: { resolved: true },
        reported: { "report.status": true, resolved: { $ne: true } },
      };
      if (statusFilters.length) {
        const statusOr = statusFilters
          .map((s) => STATUS_CONDITIONS[s])
          .filter(Boolean);
        if (statusOr.length) {
          matchStage.$and = [...(matchStage.$and || []), { $or: statusOr }];
        }
      } else {
        matchStage.resolved = false;
      }

      // Collect every channel/nvr scoping filter as a candidate set of string ids.
      // These are intersected (AND) at the end so multiple filters narrow together
      // instead of overwriting each other. An empty set => no matches (not "all").
      const channelIdFilterSets = [];
      const nvrIdFilterSets = [];
      const toIdArray = (val) =>
        (Array.isArray(val)
          ? val
          : String(val).split(",").map((s) => s.trim())
        ).filter(Boolean);
      const toIdStr = (id) => id?.toString?.() ?? String(id);
      // True only when a filter actually has values (ignores [] and "").
      const hasFilter = (val) => toIdArray(val ?? "").length > 0;

      if (checkInOrCheckOutCamera === "checkin") {
        let checkInCameraIds = [];
        if (memberId === undefined) {
          let channels = await channelsModel.find({
            checkType: "checkin",
          });
          checkInCameraIds.push(...channels);
        } else {
          let channels = await channelsModel.find(
            { checkType: "checkin" },
            null,
            { memberId },
          );
          checkInCameraIds.push(...channels);
        }

        channelIdFilterSets.push(
          checkInCameraIds.map((camera) => toIdStr(camera._id)),
        );
      } else if (checkInOrCheckOutCamera === "checkout") {
        let checkoutCameraIds = [];
        if (memberId === undefined) {
          let channels = await channelsModel.find({
            checkType: "checkout",
          });
          checkoutCameraIds.push(...channels);
        } else {
          let channels = await channelsModel.find(
            { checkType: "checkout" },
            null,
            { memberId },
          );
          checkoutCameraIds.push(...channels);
        }

        channelIdFilterSets.push(
          checkoutCameraIds.map((camera) => toIdStr(camera._id)),
        );
      } else if (checkInOrCheckOutCamera === "both") {
        let checkoutCameraIds = [];
        if (memberId === undefined) {
          let channels = await channelsModel.find({
            checkType: ["checkin", "checkout"],
          });
          checkoutCameraIds.push(...channels);
        } else {
          let channels = await channelsModel.find(
            { checkType: ["checkin", "checkout"] },
            null,
            { memberId },
          );
          checkoutCameraIds.push(...channels);
        }

        channelIdFilterSets.push(
          checkoutCameraIds.map((camera) => toIdStr(camera._id)),
        );
      }

      const exactWindow = exactIncidentWindow(req.body);
      if (exactWindow) {
        matchStage.timeOfIncident = exactWindow;
      } else if (startDate && endDate) {
        const timezone = getRequestTimezone(req);

        matchStage.timeOfIncident = {
          $gte: momentTZ.tz(startDate, timezone).startOf("day").toDate(),
          $lte: momentTZ.tz(endDate, timezone).endOf("day").toDate(),
        };
      }

      // Time-of-day filter: "on every day in the selected range, only
      // incidents whose time falls between fromTime and toTime" — not one
      // continuous window spanning the whole range. $dateToString with no
      // timezone option formats in UTC, matching fromTime/toTime (already
      // UTC "HH:mm" strings from the frontend), so this is a plain string
      // comparison with no per-org timezone lookup needed here.
      //
      // The frontend converts a LOCAL 12-hour pick to UTC before sending, and
      // that conversion can flip which of fromTime/toTime is numerically
      // larger even though the local window didn't wrap — e.g. 2:00 AM IST
      // -> 20:30 UTC (previous day) and 7:01 PM IST -> 13:31 UTC, so
      // fromTime (20:30) > toTime (13:31) despite "2 AM to 7 PM" being a
      // perfectly normal same-day local window. Once in UTC terms this IS a
      // window that wraps midnight, so it has to be matched with OR
      // ("time >= fromTime OR time <= toTime"), not AND — AND would require a
      // time simultaneously >= 20:30 and <= 13:31, which no timestamp
      // satisfies, silently returning zero rows for any local window that
      // happens to straddle the UTC/IST day boundary after conversion.
      const validHHmm = (value) => typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
      if (validHHmm(fromTime) || validHHmm(toTime)) {
        const timeOfDay = { $dateToString: { format: "%H:%M", date: "$timeOfIncident" } };
        if (validHHmm(fromTime) && validHHmm(toTime)) {
          matchStage.$expr = fromTime <= toTime
            ? { $and: [{ $gte: [timeOfDay, fromTime] }, { $lte: [timeOfDay, toTime] }] }
            : { $or: [{ $gte: [timeOfDay, fromTime] }, { $lte: [timeOfDay, toTime] }] };
        } else if (validHHmm(fromTime)) {
          matchStage.$expr = { $gte: [timeOfDay, fromTime] };
        } else {
          matchStage.$expr = { $lte: [timeOfDay, toTime] };
        }
      }

      // Reported incidents are an active bucket; resolved reports should not leak back into it.
      if (reportStatus !== undefined && reportStatus) {
        matchStage["report.status"] = reportStatus;
        matchStage.resolved = { $ne: true };
      }

      // Filter: severity (single value or array). Accept both legacy title-case
      // values and the v2 chip keys; Medium and Moderate are the same bucket.
      if (severity !== undefined && severity !== null && severity !== "") {
        const severities = (Array.isArray(severity) ? severity : [severity])
          .filter((item) => item !== undefined && item !== null && item !== "")
          .map((item) => String(item));
        const expandedSeverities = new Set();
        severities.forEach((item) => {
          const lower = item.toLowerCase();
          const variants = lower === "moderate" || lower === "medium"
            ? ["moderate", "medium"]
            : [lower];
          variants.forEach((variant) => {
            expandedSeverities.add(variant);
            expandedSeverities.add(variant.toUpperCase());
            expandedSeverities.add(variant.charAt(0).toUpperCase() + variant.slice(1));
          });
        });
        if (expandedSeverities.size) {
          matchStage.severity = { $in: Array.from(expandedSeverities) };
        }
      }

      const orConditions = [];

      /* ---------------------------------------------------
          Crowd Detection Filter
        --------------------------------------------------- */
      const crowdFilters = req.body?.incidentCrowdDetectionFilters;

      if (crowdFilters?.incidentType === "crowdDetection") {
        const crowdMatch = {
          incidentType: "crowdDetection",
        };

        if (
          crowdFilters?.count?.min !== undefined &&
          crowdFilters?.count?.max !== undefined
        ) {
          crowdMatch.croudCount = {
            $gte: crowdFilters.count.min,
            $lte: crowdFilters.count.max,
          };
        }

        orConditions.push(crowdMatch);
      }

      /* ---------------------------------------------------
          Personal Protective Equipment Filter
        --------------------------------------------------- */
      const ppeFilters = req.body?.incidentpersonalProtectiveEquipmentFilters;

      if (["personalProtectiveEquipment", "personProtectiveEquipment"].includes(ppeFilters?.incidentType)) {
        const ppeMatch = {
          incidentType: "personalProtectiveEquipment",
        };

        // Helmet - YES
        if (
          ppeFilters?.helmet?.yes?.min !== undefined &&
          ppeFilters?.helmet?.yes?.max !== undefined
        ) {
          ppeMatch["ppe.helmet.yes"] = {
            $gte: ppeFilters.helmet.yes.min,
            $lte: ppeFilters.helmet.yes.max,
          };
        }

        // Helmet - NO
        if (
          ppeFilters?.helmet?.no?.min !== undefined &&
          ppeFilters?.helmet?.no?.max !== undefined
        ) {
          ppeMatch["ppe.helmet.no"] = {
            $gte: ppeFilters.helmet.no.min,
            $lte: ppeFilters.helmet.no.max,
          };
        }

        // Safety Jacket - YES
        if (
          ppeFilters?.safety_jacket?.yes?.min !== undefined &&
          ppeFilters?.safety_jacket?.yes?.max !== undefined
        ) {
          ppeMatch["ppe.safety_jacket.yes"] = {
            $gte: ppeFilters.safety_jacket.yes.min,
            $lte: ppeFilters.safety_jacket.yes.max,
          };
        }

        // Safety Jacket - NO
        if (
          ppeFilters?.safety_jacket?.no?.min !== undefined &&
          ppeFilters?.safety_jacket?.no?.max !== undefined
        ) {
          ppeMatch["ppe.safety_jacket.no"] = {
            $gte: ppeFilters.safety_jacket.no.min,
            $lte: ppeFilters.safety_jacket.no.max,
          };
        }

        orConditions.push(ppeMatch);
      }

      //Default Incident Type Filter
      if (Array.isArray(incidentTypeFilter) && incidentTypeFilter.length > 0) {
        // Older movement incidents have no detector tag. Keep matching them
        // by incident type, while excluding explicitly tagged mismatches.
        const movementDetectorFilters = [
          ["potentialTheft", PERSON_TRACKING_WITHOUT_FACE_AUTH],
          [PERSON_INTELLIGENCE, PERSON_INTELLIGENCE_DETECTOR],
        ].filter(([type]) => incidentTypeFilter.includes(type)).map(([type, detector]) => ({
          incidentType: type,
          detectionName: { $exists: true, $nin: [null, "", detector] },
        }));
        if (movementDetectorFilters.length) matchStage.$nor = movementDetectorFilters;
        const wantsAuthorizedAccess = incidentTypeFilter.includes("authorizedAccess");
        const wantsUnauthorizedDoorAccess = incidentTypeFilter.includes("doorAccessUnauthorized");
        const wantsIntrusion = incidentTypeFilter.includes("incidentCenterIntrusion");
        if (wantsAuthorizedAccess || wantsUnauthorizedDoorAccess || wantsIntrusion) {
          const otherTypes = incidentTypeFilter.filter(type => !["authorizedAccess", "doorAccessUnauthorized", "incidentCenterIntrusion"].includes(type));
          const typeConditions = [];
          if (otherTypes.length) {
            typeConditions.push({ incidentType: { ...matchStage.incidentType, $in: otherTypes } });
          }
          if (wantsIntrusion) {
            typeConditions.push({ incidentType: "unauthorizedAccess", $nor: this.doorAccessUnauthorizedMatch().$or });
          }
          if (wantsAuthorizedAccess || wantsUnauthorizedDoorAccess) {
            const allowedTypes = await getAllowedDetectionTypes({ adminId, userId: user_id });
            if (this.canAccessDoorAccessLogs(req, allowedTypes)) {
              if (wantsAuthorizedAccess) typeConditions.push({ incidentType: "authorizedAccess" });
              if (wantsUnauthorizedDoorAccess) {
                typeConditions.push({ ...this.doorAccessUnauthorizedMatch(), incidentType: "unauthorizedAccess" });
              }
            }
          }
          if (typeConditions.length) {
            delete matchStage.incidentType;
            matchStage.$and = [...(matchStage.$and || []), { $or: typeConditions }];
          } else {
            matchStage.incidentType = { $in: [] };
          }
        } else {
          matchStage.incidentType = { ...matchStage.incidentType, $in: incidentTypeFilter };
        }
      }
      const detectorFilters = [incidentMode && stockModeFilter, zoneRole && cashRoleFilter].filter(Boolean);
      if (detectorFilters.length) {
        matchStage.$and = [...(matchStage.$and || []), { $or: detectorFilters }];
      }

      // Box-packing confirmations can originate from the line sensor, where
      // there is no camera snapshot to store. They are still valid incidents
      // and must appear in Incident Center. Keep the visual-evidence rule for
      // every other detection type, while allowing these sensor-only records.
      const includesBoxPacking = req.body?.eventSource !== "detection_history"
        && (!Array.isArray(incidentTypeFilter)
          || incidentTypeFilter.length === 0
          || incidentTypeFilter.includes("boxPackingDetection"));
      if (includesBoxPacking && matchStage.Image) {
        const imageMatch = matchStage.Image;
        delete matchStage.Image;
        matchStage.$and = [
          ...(matchStage.$and || []),
          {
            $or: [
              { incidentType: "boxPackingDetection" },
              { Image: imageMatch },
            ],
          },
        ];
      }

      /* ---------------------------------------------------
          Apply OR conditions safely
        --------------------------------------------------- */
      if (orConditions.length > 0) {
        matchStage.$or = orConditions;
      }

      // Filter: specific NVR (id, comma-separated string, or array)
      if (hasFilter(nvrId)) {
        nvrIdFilterSets.push(toIdArray(nvrId));
      }

      // Filter: specific channel/camera (id, comma-separated string, or array)
      if (hasFilter(channelId)) {
        channelIdFilterSets.push(toIdArray(channelId));
      }

      // Filter: by location â†’ constrain to NVRs in those locations
      if (hasFilter(location)) {
        const locations = toIdArray(location);
        const nvrs = await nvrModel
          .find({ userId: user_id.toString(), location: { $in: locations } })
          .select("_id");
        nvrIdFilterSets.push(nvrs.map((nvr) => toIdStr(nvr._id)));
      }

      // Filter: by department â†’ constrain to channels in those departments
      if (hasFilter(department)) {
        const deptIds = toIdArray(department);
        const channels = await channelsModel
          .find({ userId: user_id.toString(), department: { $in: deptIds } })
          .select("_id");
        channelIdFilterSets.push(channels.map((ch) => toIdStr(ch._id)));
      }

      // Member restriction: limit to the member's authorized channels.
      if (memberId) {
        channelIdFilterSets.push((authorizedChannels || []).map(toIdStr));
      }

      // Intersect all collected sets (AND). Empty intersection => no results.
      const intersectIds = (sets) =>
        sets.reduce((acc, set) => {
          const cur = new Set(set);
          return acc.filter((id) => cur.has(id));
        });

      if (channelIdFilterSets.length > 0) {
        const ids = intersectIds(channelIdFilterSets);
        matchStage.channelId = {
          $in: ids.map((id) => new mongoose.Types.ObjectId(id)),
        };
      }

      if (nvrIdFilterSets.length > 0) {
        const ids = intersectIds(nvrIdFilterSets);
        matchStage.nvrId = {
          $in: ids.map((id) => new mongoose.Types.ObjectId(id)),
        };
      }

      // Vehicle tagging (Vehicle Detection incidents): filter by
      // tagged/untagged and search by plate or by the tagged user's name.
      // Built once and reused by the count aggregation below so the severity /
      // status chips can never disagree with the grid they sit above.
      const wantsTagFilter = tagStatus === "tagged" || tagStatus === "untagged";
      const searchTerm = typeof search === "string" ? search.trim() : "";
      const vehicleStages = [];

      if (wantsTagFilter || searchTerm) {
        const taggedPlates = wantsTagFilter ? await findTaggedPlates(adminId) : [];
        vehicleStages.push(...vehicleTagStages(tagStatus, taggedPlates));

        if (searchTerm) {
          // The owner's name lives on the user record, so searching by name
          // has to resolve to the plates those users hold first.
          const ownerPlates = await findTaggedPlates(adminId, { search: searchTerm });
          const rx = { $regex: escapeRegex(searchTerm), $options: "i" };
          vehicleStages.push({
            $match: {
              $or: [
                { vehicleNumber: rx },
                ...(ownerPlates.length
                  ? [{ [NORM_PLATE_FIELD]: { $in: ownerPlates } }]
                  : []),
              ],
            },
          });
        }

        vehicleStages.push(stripNormPlateStage);
      }

      // Bulk resolution deliberately reuses the exact match and aggregation
      // filters above. This keeps the operation scoped to the same authorized
      // incident set shown by Incident Center, without fetching every record
      // into the browser or issuing one request per incident.
      if (req.body?._bulkResolve) {
        const mode = req.body.bulkResolveMode;
        const incidentIds = Array.isArray(req.body.incidentIds)
          ? req.body.incidentIds
          : [];
        const unresolvedClause = { resolved: { $ne: true } };
        const resolveFilter = {
          ...matchStage,
          $and: [...(matchStage.$and || []), unresolvedClause],
        };

        if (mode === "selected" || mode === "page") {
          resolveFilter._id = {
            $in: incidentIds.map((id) => new mongoose.Types.ObjectId(id)),
          };
        }

        const resolveUpdate = {
          $set: {
            resolved: true,
            "report.status": false,
            "report.description": "",
            "report.resolvedAt": new Date(),
          },
          $unset: { "report.reportedAt": "" },
        };

        let updateResult;
        if (vehicleStages.length) {
          // Vehicle tagging/name search is expressed as aggregation stages.
          // Resolve the matching ids inside Mongo, then still perform one
          // updateMany rather than making a request per incident.
          const matching = await Incident.aggregate([
            { $match: resolveFilter },
            ...vehicleStages,
            { $project: { _id: 1 } },
          ]);
          const matchingIds = matching.map(({ _id }) => _id);
          updateResult = matchingIds.length
            ? await Incident.updateMany(
                { _id: { $in: matchingIds }, resolved: { $ne: true } },
                resolveUpdate,
              )
            : { modifiedCount: 0, nModified: 0 };
        } else {
          updateResult = await Incident.updateMany(resolveFilter, resolveUpdate);
        }

        const resolvedCount = Number(
          updateResult.modifiedCount ?? updateResult.nModified ?? 0,
        );
        return res.status(200).json({
          status: "success",
          message: "Incidents resolved successfully",
          resolvedCount,
          data: { resolvedCount },
        });
      }

      // Use the same authorized match and optional vehicle search stages as
      // the Incident Center grid. Grouping in Mongo avoids silently counting
      // only the first page of incidents in an AI breakdown.
      if (req.body?.groupBy === "severity") {
        const groups = await Incident.aggregate([
          { $match: { ...matchStage } },
          ...vehicleStages,
          { $group: { _id: { $let: { vars: { severity: { $toLower: { $ifNull: ["$severity", "unknown"] } } }, in: { $cond: [{ $eq: ["$$severity", "medium"] }, "moderate", "$$severity"] } } }, count: { $sum: 1 } } },
          { $project: { _id: 0, severity: "$_id", count: 1 } },
          { $sort: { count: -1, severity: 1 } },
        ]);
        return res.status(200).json({ totalCount: groups.reduce((sum, group) => sum + group.count, 0), groups });
      }
      if (req.body?.groupBy === "channelId" || req.body?.groupBy === "location") {
        const cameraGrouping = req.body.groupBy === "channelId";
        const groups = await Incident.aggregate([
          { $match: { ...matchStage } }, ...vehicleStages,
          ...(cameraGrouping ? [
            { $group: { _id: "$channelId", count: { $sum: 1 } } },
            { $lookup: { from: "channels", localField: "_id", foreignField: "_id", as: "camera" } },
            { $project: { _id: 0, channelId: "$_id", cameraName: { $arrayElemAt: ["$camera.name", 0] }, count: 1 } },
          ] : [
            { $lookup: { from: "nvrs", localField: "nvrId", foreignField: "_id", as: "nvr" } },
            { $group: { _id: { $ifNull: [{ $arrayElemAt: ["$nvr.location", 0] }, "Unknown location"] }, count: { $sum: 1 } } },
            { $project: { _id: 0, location: "$_id", count: 1 } },
          ]),
          { $sort: { count: -1 } },
        ]);
        return res.status(200).json({ totalCount: groups.reduce((sum, group) => sum + group.count, 0), groups });
      }
      if (req.body?.groupBy === "incidentType") {
        const groups = await Incident.aggregate([
          { $match: { ...matchStage } },
          ...vehicleStages,
          { $group: { _id: "$incidentType", count: { $sum: 1 } } },
          { $sort: { count: -1, _id: 1 } },
          { $project: { _id: 0, detectionType: "$_id", count: 1 } },
        ]);
        return res.status(200).json({
          message: "Incident breakdown fetched successfully",
          totalCount: groups.reduce((sum, group) => sum + group.count, 0),
          groups,
        });
      }

      if (req.body?.groupBy === "camera_nvr") {
        const groups = await Incident.aggregate([
          { $match: { ...matchStage } }, ...vehicleStages,
          { $group: { _id: { channelId: "$channelId", nvrId: "$nvrId" }, count: { $sum: 1 } } },
          { $lookup: { from: "channels", localField: "_id.channelId", foreignField: "_id", as: "camera" } },
          { $lookup: { from: "nvrs", localField: "_id.nvrId", foreignField: "_id", as: "nvr" } },
          { $project: { _id: 0, count: 1, cameraName: { $arrayElemAt: ["$camera.name", 0] }, nvrName: { $arrayElemAt: ["$nvr.nvrName", 0] } } },
          { $sort: { count: -1, cameraName: 1 } },
        ]);
        return res.status(200).json({ totalCount: groups.reduce((total, group) => total + group.count, 0), groups });
      }
      // Aggregated paginated data
      const data = await Incident.aggregate([
        // 1ï¸âƒ£ Match early (uses index)
        {
          $match: {
            ...matchStage,
          },
        },
        ...vehicleStages,

        // 2) Sort by the most relevant action time for the current bucket.
        // Resolved uses resolution time, Reported uses reported time, Active uses incident/created time.
        {
          $addFields: {
            sortAt: {
              $cond: [
                { $eq: ["$resolved", true] },
                { $ifNull: ["$report.resolvedAt", "$updatedAt"] },
                {
                  $cond: [
                    { $eq: ["$report.status", true] },
                    { $ifNull: ["$report.reportedAt", "$updatedAt"] },
                    { $ifNull: ["$timeOfIncident", "$createdAt"] },
                  ],
                },
              ],
            },
          },
        },
        {
          $sort: incidentRecordSort(req.body),
        },

        // 3ï¸âƒ£ Pagination BEFORE lookups
        {
          $skip: Number(skip),
        },
        {
          $limit: Number(limit),
        },

        // 4ï¸âƒ£ Lookup NVR (small dataset now)
        {
          $lookup: {
            from: "nvrs",
            localField: "nvrId",
            foreignField: "_id",
            as: "nvrData",
          },
        },
        {
          $unwind: {
            path: "$nvrData",
            preserveNullAndEmptyArrays: true,
          },
        },

        // 5ï¸âƒ£ Lookup Channel
        {
          $lookup: {
            from: "channels",
            localField: "channelId",
            foreignField: "_id",
            as: "channelData",
          },
        },
        {
          $unwind: {
            path: "$channelData",
            preserveNullAndEmptyArrays: true,
          },
        },
      ]);

      // Vehicle Detection incidents carry only a plate; resolve who it
      // belongs to so the Incident Center can show plate + tagged user.
      await Promise.all([attachTaggedUsers(data, adminId), attachLateArrivalDetails(data, adminId), attachMachineOpsRuntime(Incident, data)]);
      for (const incident of data) if (incident.incidentType === 'deskSolarShoulderDetection' && incident.eventType === 'panel') Object.assign(incident, solderPanelCounts(incident));

      const [countStats = {}] = await Incident.aggregate([
        { $match: { ...matchStage } },
        ...vehicleStages,
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            high: {
              $sum: {
                $cond: [{ $eq: [{ $toLower: { $ifNull: ["$severity", ""] } }, "high"] }, 1, 0],
              },
            },
            moderate: {
              $sum: {
                $cond: [{ $in: [{ $toLower: { $ifNull: ["$severity", ""] } }, ["moderate", "medium"]] }, 1, 0],
              },
            },
            low: {
              $sum: {
                $cond: [{ $eq: [{ $toLower: { $ifNull: ["$severity", ""] } }, "low"] }, 1, 0],
              },
            },
            new: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $ne: ["$resolved", true] },
                      { $ne: ["$report.status", true] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            resolved: {
              $sum: { $cond: [{ $eq: ["$resolved", true] }, 1, 0] },
            },
            reported: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ["$report.status", true] },
                      { $ne: ["$resolved", true] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
          },
        },
      ]);

      const totalCount = countStats.total || 0;

      res.status(200).json({
        message: "Incidents fetched successfully",
        totalCount,
        counts: {
          severity: {
            all: totalCount,
            high: countStats.high || 0,
            moderate: countStats.moderate || 0,
            low: countStats.low || 0,
          },
          status: {
            all: totalCount,
            new: countStats.new || 0,
            resolved: countStats.resolved || 0,
            reported: countStats.reported || 0,
          },
        },
        data,
      });
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to update camera", 500));
    }
  }

  async updateIncident(req, res, next) {
    try {
      // Reuse the existing update endpoint for bulk resolution. The client
      // sends incidentIds as an array; getAllIncidents then applies the same
      // authorization/filter builder and performs one updateMany operation.
      if (Array.isArray(req.body?.incidentIds) || req.body?.mode) {
        const { mode: requestedMode, incidentIds = [], filters = {} } = req.body || {};
        const mode = requestedMode === 'currentPage' || requestedMode === 'current_page'
          ? 'page'
          : requestedMode;
        if (!['selected', 'page', 'filtered'].includes(mode)) {
          return res.status(400).json({ status: 'failed', message: 'Invalid bulk resolve mode' });
        }
        if ((mode === 'selected' || mode === 'page') && (
          !Array.isArray(incidentIds) ||
          incidentIds.length === 0 ||
          incidentIds.some((id) => !mongoose.isValidObjectId(id))
        )) {
          return res.status(400).json({ status: 'failed', message: 'Invalid incident IDs' });
        }
        if (!filters || typeof filters !== 'object' || Array.isArray(filters)) {
          return res.status(400).json({ status: 'failed', message: 'Invalid incident filters' });
        }

        req.body = {
          ...filters,
          _bulkResolve: true,
          bulkResolveMode: mode,
          incidentIds,
        };
        return this.getAllIncidents(req, res, next);
      }

      const incidentId = req.params.id;
      const updates = { ...req.body };

      if (updates.resolved === true) {
        updates["report.status"] = false;
        updates["report.description"] = "";
        updates["report.resolvedAt"] = new Date();
        updates.$unset = {
          ...(updates.$unset || {}),
          "report.reportedAt": "",
        };
      }

      const updatedIncident = await Incident.findByIdAndUpdate(
        incidentId,
        updates,
        {
          new: true,
          runValidators: true,
        },
      );

      if (!updatedIncident) {
        return res
          .status(404)
          .json(Response.notFoundResp("Incident not found"));
      }

      return res.status(200).json(
        Response.userSuccessResp("Incident updated successfully", {
          Incident: updatedIncident,
        }),
      );
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to update Incident", 500));
    }
  }

  async editIncidentDetails(req, res, next) {
    try {

    const { error, value } = incidentsValidate.editIncidentDetails(req.body);
    if (error) {
      return res.status(400).json({
        error: error.details.map((d) => d.message).join(", "),
      });
    }


      const incidentId = req.params.id;
      const userId = req?.verified?.userData?.user_id;
      const updates = req.body;

      // Exclude Image field from updates
      delete updates.Image;

      // Validate NVR and Channel if being updated
      if (updates.nvrId || updates.channelId) {
        if (updates.nvrId) {
          const nvr = await nvrModel.findOne({
            _id: updates.nvrId,
            userId,
          });
          if (!nvr) {
            return res.status(400).json({
              error: "Invalid NVR ID or NVR does not belong to this user",
            });
          }
        }

        if (updates.channelId) {
          const channel = await Channel.findOne({
            _id: updates.channelId,
            userId,
          });
          if (!channel) {
            return res.status(400).json({
              error: "Invalid Channel ID or Channel does not belong to this user",
            });
          }
        }
      }

      // Find the incident first to determine its discriminator type
      const incidentDoc = await Incident.findById(incidentId);
      if (!incidentDoc) {
        return res
          .status(404)
          .json(Response.notFoundResp("Incident not found"));
      }

      // Fields like vehicleNumber, licensePlate, etc. live on the discriminator
      // schema (e.g. VehicleDetectionSchema), NOT on the base Incident schema.
      // Updating through the base Incident model causes Mongoose to strip those
      // paths (strict mode). Use the discriminator model that matches the
      // incident's incidentType so all child-schema fields are updatable.
      const UpdateModel = modelMap[incidentDoc.incidentType] || Incident;

      const updatedIncident = await UpdateModel.findByIdAndUpdate(
        incidentId,
        { $set: updates },
        { new: true, runValidators: true }
      );

      if (!updatedIncident) {
        return res
          .status(404)
          .json(Response.notFoundResp("Incident not found"));
      }

      return res.status(200).json(
        Response.userSuccessResp("Incident details updated successfully", {
          Incident: updatedIncident,
        }),
      );
    } catch (error) {
      logger.error(`[EDIT_INCIDENT_DETAILS_ERROR] Failed to edit incident ${req.params.id}:`, {
        errorMessage: error.message,
        errorStack: error.stack,
        userId: req?.verified?.userData?.user_id,
      });
      next(new AppError("Failed to edit Incident details", 500));
    }
  }

  async deleteIncident(req, res, next) {
    try {
      const { id: incidentId } = req.params;

      const incident = await Incident.findById(incidentId);
      if (!incident) {
        return res
          .status(404)
          .json(Response.notFoundResp("Incident not found"));
      }
      if (incident.undeletable) {
        return res.status(403).json(Response.accessDeniedResp("Sample incidents can't be deleted"));
      }
      const linked = linkedIntelligenceIncidents([incident]);
      const tracked = linkedTrackedIncidents([incident]);
      if (!canDeleteLinkedMovementIncidents(req, [...linked, ...tracked])) {
        return res.status(403).json(Response.accessDeniedResp("You cannot delete this movement incident"));
      }

      if (incident.Image?.trim()) {
        if (incident.Image.includes("..")) {
          return res.status(400).json({
            status: "failed",
            message: "Invalid image path",
          });
        }

        const fileName = path.basename(incident.Image);
        const cachedFilePath = path.join(cacheDir, fileName);

        // delete cached file (non-blocking)
        if (fs.existsSync(cachedFilePath)) {
          await fs.promises.unlink(cachedFilePath);
          console.log(`Deleted from cache: ${cachedFilePath}`);
        }

        try {
          const exists = await mediaExists(incident.Image);
          if (exists) await deleteMedia(incident.Image);
        } catch (err) {
          console.error("SFTP delete failed:", err.message);
        }
      }

      await deleteLinkedIntelligenceVisits(linked);
      await deleteLinkedTrackedVisits(tracked, req.verified?.userData?.memberId ? req.verified.authorizedChannel?.channels || [] : null);
      await Incident.findByIdAndDelete(incidentId);

      return res
        .status(200)
        .json(Response.userSuccessResp("Incident deleted successfully"));
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to delete Incident", 500));
    }
  }

  async deleteIncidentsByIds(req, res, next) {
    try {
      const { incidentIds } = req.body;

      if (!incidentIds || incidentIds.length === 0) {
        return res.status(400).json({
          status: "failed",
          message: "Invalid incident IDs",
        });
      }
      const incidents = await Incident.find({ _id: { $in: incidentIds } })
        .select("_id Image undeletable incidentType adminId visitId channelId personId pickupTime exitTime").lean();
      if (!incidents || incidents.length !== incidentIds.length) {
        return res.status(404).json({
          status: "failed",
          message: "Incidents not found",
        });
      }
      // Sample incidents are kept, so "delete all" still removes everything else.
      const deletable = incidents.filter((incident) => !incident.undeletable);
      const kept = incidents.length - deletable.length;
      if (!deletable.length) {
        return res.status(403).json(Response.accessDeniedResp("Sample incidents can't be deleted"));
      }
      const linked = linkedIntelligenceIncidents(deletable);
      const tracked = linkedTrackedIncidents(deletable);
      if (!canDeleteLinkedMovementIncidents(req, [...linked, ...tracked])) {
        return res.status(403).json(Response.accessDeniedResp("You cannot delete these movement incidents"));
      }
      const images = [...new Set(deletable.map(incident => incident.Image).filter(image => image?.trim()))];
      if (images.some(image => image.includes(".."))) {
        return res.status(400).json({
          status: "failed",
          message: "Invalid image path",
        });
      }

      await deleteLinkedIntelligenceVisits(linked);
      await deleteLinkedTrackedVisits(tracked, req.verified?.userData?.memberId ? req.verified.authorizedChannel?.channels || [] : null);
      await Incident.deleteMany({ _id: { $in: deletable.map((incident) => incident._id) } });
      if (images.length) {
        // Storage may be slow or unavailable. The database deletion has already
        // succeeded, so cache and snapshot cleanup can run after the response.
        setImmediate(async () => {
          for (const image of images) {
            try {
              await fs.promises.unlink(path.join(cacheDir, path.basename(image)));
            } catch (error) {
              if (error.code !== "ENOENT") logger.warn(`Incident snapshot cache cleanup failed: ${error.message}`);
            }
            try {
              await deleteMedia(image);
            } catch (error) {
              if (!/no such file/i.test(error.message)) logger.warn(`Incident snapshot cleanup failed: ${error.message}`);
            }
          }
        });
      }
      return res.status(200).json({
        status: "success",
        message: kept
          ? `Incidents deleted successfully; ${kept} sample incident${kept === 1 ? "" : "s"} can't be deleted and ${kept === 1 ? "was" : "were"} kept`
          : "Incidents deleted successfully",
      });
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to delete incidents", 500));
    }
  }

  async getIncidentsDetails(req, res, next) {
    try {
      const { skip = 0, limit = 10, search = "", channelId, nvrId } = req.query;
      const {
        criticalIncidents,
        resolvedIncidents,
        ActiveChannels,
        totalIncidents,
        startDate,
        endDate,
      } = req.body;

      let memberId = req?.verified?.userData?.memberId;
      let authorizedNvrs = req?.verified?.authorizedNvr?.nvrIds || [];
      let authorizedChannels = req?.verified?.authorizedChannel?.channels || [];
      let authorizedDepartments =
        req?.verified?.authorizedChannel?.departmentIds || [];
      let authorizedLocations = req?.verified?.authorizedNvr?.locations || [];

      const data = req?.verified?.userData;
      if (!data?.user_id) {
        return res.send(
          Response.userFailResp("User authentication failed.", "Unauthorized"),
        );
      }

      // âœ… Allow only one filter at a time
      const trueFlags = [
        criticalIncidents,
        resolvedIncidents,
        ActiveChannels,
        totalIncidents,
      ].filter(Boolean);
      if (trueFlags.length > 1) {
        return res.send(
          Response.validationFailResp(
            "Only one filter should be true at a time.",
            "Validation failed!",
          ),
        );
      }

      const dateFilter = {};
      if (startDate && endDate) {
        dateFilter.timeOfIncident = {
          $gte: new Date(`${startDate}T00:00:00.000Z`),
          $lte: new Date(`${endDate}T23:59:59.999Z`),
        };
      }

      const userMatch = { userId: data.user_id.toString(), ...dateFilter };

      const notificationExclusion = {
        $or: [{ triggerNotification: { $ne: true } }],
      };

      // âœ… Active Channels
      if (ActiveChannels) {
        let searchMatchStage = {};

        if (search) {
          if (
            typeof search === "string" &&
            isNaN(search) &&
            search.trim() !== ""
          ) {
            // Escape special regex characters like (), [], ., *, +, etc.
            const escapedSearch = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

            const fields = [
              "name",
              "customName",
              "ipAddress",
              "model",
              "serialNumber",
              "firmwareVersion",
              "streamEndpoint",
              "severity",
              "type",
              "nvrData.nvrName",
            ];

            searchMatchStage.$or = fields.map((field) => ({
              [field]: { $regex: escapedSearch, $options: "i" },
            }));
          } else if (!isNaN(search) && search !== null) {
            const numericQuery = parseFloat(search);
            searchMatchStage.$or = [{ Unit: numericQuery }];
          }
        }

        const matchStage = {
          userId: data.user_id.toString(),
          $or: [
            // Case 1: detections exist and have valid ObjectIds
            {
              $or: [
                { "detections.countPersonsSettings.enabled": true },
                { "detections.motionDetectionSettings.enabled": true },
                { "detections.genericObjectDetectionSettings.enabled": true },
                { "detections.countVehiclesSettings.enabled": true },
                { "detections.loiteringWithoutAuthSettings.enabled": true },
                { "detections.loiteringWithAuthSettings.enabled": true },
                { "detections.unauthorizedAccessSettings.enabled": true },
                { "detections.lineCrossingSettings.enabled": true },
                { "detections.fireSmokeDetectionSettings.enabled": true },
                { "detections.personFallSickDetectionSettings.enabled": true },
                { "detections.weaponDetectionSettings.enabled": true },
                { "detections.unattendedBaggageDetectionSettings.enabled": true },
                { "detections.personalProtectiveEquipmentSettings.enabled": true },
                { "detections.crowdDetectionSettings.enabled": true },
                { "detections.doorDetectionSettings.enabled": true },
                { "detections.lightDetectionSettings.enabled": true },
                { "detections.vehicleDetectionSettings.enabled": true },
                { "detections.vehicleObstructionSettings.enabled": true },
                { "detections.unauthorizedParkingDetectionSettings.enabled": true },
                { "detections.conveyorDetectionSettings.enabled": true },
                { "detections.crusherDetectionSettings.enabled": true },
                { "detections.cylinderDetectionSettings.enabled": true },
                { "detections.waterSpillageDetectionSettings.enabled": true },
                { "detections.guardPresentSettings.enabled": true },
                { "detections.deskAbsenceSettings.enabled": true },
                { "detections.vehicleTypeDetectionSettings.enabled": true }
              ]
            },
            // Case 2: detections field does not exist or is empty
            // { detections: { $exists: false } },
            // { detections: {} },
            // { detections: null }
          ],
        };

        if (nvrId) {
          matchStage.nvrId = new mongoose.Types.ObjectId(nvrId);
        }
        if (channelId) {
          matchStage._id = new mongoose.Types.ObjectId(channelId);
        }
        if (!matchStage._id && memberId) {
          if (authorizedChannels.length > 0) {
            matchStage._id = { $in: authorizedChannels };
          } else {
            // No authorized channels for member
            matchStage._id = { $in: [] };
          }
        }
        const basePipeline = [
          { $match: matchStage },
          {
            $lookup: {
              from: "nvrs",
              localField: "nvrId",
              foreignField: "_id",
              as: "nvrData",
            },
          },
          { $unwind: { path: "$nvrData", preserveNullAndEmptyArrays: true } },
        ];

        if (Object.keys(searchMatchStage).length > 0) {
          basePipeline.push({ $match: searchMatchStage });
        }
        
        const [countResult, channels] = await Promise.all([
          channelsModel.aggregate([...basePipeline, { $count: "totalCount" }]),
          channelsModel.aggregate([
            ...basePipeline,
            { $sort: { createdAt: -1 } },
            { $skip: parseInt(skip) },
            { $limit: parseInt(limit) },
          ]),
        ]);
        let filtereddata = {};
        if (memberId) {
          if (authorizedChannels.length > 0) {
            filtereddata._id = { $in: authorizedChannels };
            filtereddata.userId = data.user_id.toString();
          } else {
            // No authorized channels for member
            matchStage._id = { $in: [] };
            filtereddata.userId = data.user_id.toString();
          }
        } else {
          filtereddata.userId = data.user_id.toString();
        }
        let overAllCameraCount =
          await channelsModel.countDocuments(filtereddata);
        const totalCount = countResult[0]?.totalCount || 0;

        return res.send(
          Response.userSuccessResp("Successfully fetched Active Channels", {
            totalCount,
            overAllCameraCount,
            data: channels,
          }),
        );
      }

      // âœ… Critical Incidents
      if (criticalIncidents) {
        let searchMatchStage = {};

        const query = {
          ...userMatch,
          severity: "high",
          Image: {'$exists': true, '$nin': [null, '', undefined, 'https://']},
          userId: data.user_id.toString(),
          incidentType: { '$nin': ['countPersons', 'lineCrossing', 'countVehicles'] },
          resolved: false,
          incidentName: { '$not': /Guard Present/i }
        };
        if (nvrId) {
          query.nvrId = new mongoose.Types.ObjectId(nvrId);
        }
        if (channelId) {
          query.channelId = new mongoose.Types.ObjectId(channelId);
        }
        if (search) {
          if (
            typeof search === "string" &&
            isNaN(search) &&
            search.trim() !== ""
          ) {
            const fields = [
              "timeOfIncident",
              "DOS",
              "description",
              "incidentName",
              "cameraId",
              "userId",
              "zone",
              "severity",
              "type",
            ];
            searchMatchStage.$or = fields.map((field) => ({
              [field]: { $regex: search, $options: "i" },
            }));
          } else if (!isNaN(search) && search !== null) {
            const numericQuery = parseFloat(search);
            searchMatchStage.$or = [{ Unit: numericQuery }];
          }
        }
        if (!query.channelId && memberId) {
          if (authorizedChannels.length > 0) {
            query.channelId = { $in: authorizedChannels };
          } else {
            // No authorized channels for member
            query.channelId = { $in: [] };
          }
        }
        const basePipeline = [
          { $match: query },
          {
            $lookup: {
              from: "nvrs",
              localField: "nvrId",
              foreignField: "_id",
              as: "nvrData",
            },
          },
          {
            $lookup: {
              from: "channels",
              localField: "channelId",
              foreignField: "_id",
              as: "channelData",
            },
          },
          { $unwind: { path: "$nvrData", preserveNullAndEmptyArrays: true } },
          {
            $unwind: { path: "$channelData", preserveNullAndEmptyArrays: true },
          },
          { $match: searchMatchStage },
        ];

        const [countResult, incidents] = await Promise.all([
          Incident.aggregate([...basePipeline, { $count: "totalCount" }]),
          Incident.aggregate([
            ...basePipeline,
            { $sort: { createdAt: -1 } },
            { $skip: parseInt(skip) },
            { $limit: parseInt(limit) },
          ]),
        ]);

        const totalCount = countResult[0]?.totalCount || 0;

        return res.send(
          Response.userSuccessResp("Successfully fetched Critical incidents.", {
            totalCount,
            data: incidents,
          }),
        );
      }

      // âœ… Resolved Incidents
      if (resolvedIncidents) {
        let searchMatchStage = {};

        const query = {
          ...userMatch,
          resolved: true,
          Image: { $exists: true, $nin: [null, "", undefined, "https://"] },
          incidentType: { $nin: ["countPersons", "lineCrossing"] },
        };
        if (nvrId) {
          query.nvrId = new mongoose.Types.ObjectId(nvrId);
        }
        if (channelId) {
          query.channelId = new mongoose.Types.ObjectId(channelId);
        }
        if (search) {
          if (
            typeof search === "string" &&
            isNaN(search) &&
            search.trim() !== ""
          ) {
            const fields = [
              "timeOfIncident",
              "DOS",
              "description",
              "incidentName",
              "cameraId",
              "userId",
              "zone",
              "severity",
              "type",
            ];
            searchMatchStage.$or = fields.map((field) => ({
              [field]: { $regex: search, $options: "i" },
            }));
          } else if (!isNaN(search) && search !== null) {
            const numericQuery = parseFloat(search);
            searchMatchStage.$or = [{ Unit: numericQuery }];
          }
        }
        if (!query.channelId && memberId) {
          if (authorizedChannels.length > 0) {
            query.channelId = { $in: authorizedChannels };
          } else {
            // No authorized channels for member
            query.channelId = { $in: [] };
          }
        }
        const basePipeline = [
          { $match: query },
          {
            $lookup: {
              from: "nvrs",
              localField: "nvrId",
              foreignField: "_id",
              as: "nvrData",
            },
          },
          {
            $lookup: {
              from: "channels",
              localField: "channelId",
              foreignField: "_id",
              as: "channelData",
            },
          },
          { $unwind: { path: "$nvrData", preserveNullAndEmptyArrays: true } },
          {
            $unwind: { path: "$channelData", preserveNullAndEmptyArrays: true },
          },
          { $match: searchMatchStage },
        ];

        const [countResult, incidents] = await Promise.all([
          Incident.aggregate([...basePipeline, { $count: "totalCount" }]),
          Incident.aggregate([
            ...basePipeline,
            { $sort: { createdAt: -1 } },
            { $skip: parseInt(skip) },
            { $limit: parseInt(limit) },
          ]),
        ]);

        const totalCount = countResult[0]?.totalCount || 0;
        return res.send(
          Response.userSuccessResp("Successfully fetched resolved incidents.", {
            totalCount,
            data: incidents,
          }),
        );
      }

      // âœ… Total Incidents
      if (totalIncidents) {
        let searchMatchStage = {};
        const query = {
          ...userMatch,
          incidentType: { $nin:  ['countPersons', 'lineCrossing', 'countVehicles']},
          Image: {'$exists': true, '$nin': [null, '', undefined, 'https://'] },
          resolved: false,
          incidentName: { '$not': /Guard Present/i }
        };
        if (nvrId) {
          query.nvrId = new mongoose.Types.ObjectId(nvrId);
        }
        if (channelId) {
          query.channelId = new mongoose.Types.ObjectId(channelId);
        }

        if (search) {
          if (
            typeof search === "string" &&
            isNaN(search) &&
            search.trim() !== ""
          ) {
            const fields = [
              "timeOfIncident",
              "DOS",
              "description",
              "incidentName",
              "cameraId",
              "userId",
              "zone",
              "severity",
              "type",
            ];
            searchMatchStage.$or = fields.map((field) => ({
              [field]: { $regex: search, $options: "i" },
            }));
          } else if (!isNaN(search) && search !== null) {
            const numericQuery = parseFloat(search);
            searchMatchStage.$or = [{ Unit: numericQuery }];
          }
        }
        if (!query.channelId && memberId) {
          if (authorizedChannels.length > 0) {
            query.channelId = { $in: authorizedChannels };
          } else {
            // No authorized channels for member
            query.channelId = { $in: [] };
          }
        }

        const basePipeline = [
          { $match: query },
          {
            $lookup: {
              from: "nvrs",
              localField: "nvrId",
              foreignField: "_id",
              as: "nvrData",
            },
          },
          {
            $lookup: {
              from: "channels",
              localField: "channelId",
              foreignField: "_id",
              as: "channelData",
            },
          },
          { $unwind: { path: "$nvrData", preserveNullAndEmptyArrays: true } },
          {
            $unwind: { path: "$channelData", preserveNullAndEmptyArrays: true },
          },
          { $match: searchMatchStage },
        ];

        const [countResult, incidents] = await Promise.all([
          Incident.aggregate([...basePipeline, { $count: "totalCount" }]),
          Incident.aggregate([
            ...basePipeline,
            { $sort: { createdAt: -1 } },
            { $skip: parseInt(skip) },
            { $limit: parseInt(limit) },
          ]),
        ]);

        const totalCount = countResult[0]?.totalCount || 0;

        return res.send(
          Response.userSuccessResp("Successfully fetched incidents.", {
            totalCount,
            data: incidents,
          }),
        );
      }

      // âŒ None selected
      return res.send(
        Response.userFailResp(
          "Invalid Filters provided.",
          "Validation failed.",
        ),
      );
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch incident details", 500));
    }
  }

  async updateReportStatus(req, res, next) {
    try {
      const { incidentId, status, description } = req.body;
      const incident = await Incident.findById(incidentId);
      if (!incident) {
        return res.status(404).json({ error: "Incident not found" });
      }
      if (incident.resolved && status === true) {
        return res
          .status(400)
          .json(Response.userFailResp("Resolved incidents cannot be reported again."));
      }

      incident.report.status = status;
      incident.report.description = description || "";

      if (status === false) {
        incident.report.resolvedAt = new Date();
      } else {
        incident.report.reportedAt = new Date();
      }
      await incident.save();
      return res
        .status(200)
        .json(
          Response.userSuccessResp("Report status updated successfully", {
            incident,
          }),
        );
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to update report status", 500));
    }
  }

  async getIncidentLists(req, res, next) {
    try {
      const { skip = 0, limit = 10, includeDoorAccess } = req.query;

      const data = req?.verified?.userData;
      if (!data?.user_id) {
        return res.send(
          Response.userFailResp("User authentication failed.", "Unauthorized"),
        );
      }

      let isAdminExist = await adminModel.findOne({ _id: data.adminId });
      if (!isAdminExist) {
        return res.send(
          Response.userFailResp("Admin not found.", "Validation failed."),
        );
      }
      // Detection-visibility restriction. This endpoint drives the incident /
      // alert type filter, so an unlicensed detection must not be offered as a
      // filter option even when historical incidents for it still exist.
      // Incidents are keyed by the SHORT type name, so the licensed setting
      // types are translated through TYPE_MAP first.
      const allowedTypes = await getAllowedDetectionTypes({
        adminId: data.adminId,
        userId: data.user_id,
      });
      const licensedIncidentTypes = [...allowedIncidentTypes(allowedTypes)];

      const typeMatch = {
        userId: isAdminExist.user_id.toString(),
        incidentType: {
          $nin: ALERT_FEED_EXCLUDED_TYPES,
          $in: licensedIncidentTypes,
        },
      };
      if (includeDoorAccess === "true") {
        typeMatch.$nor = [{ ...this.doorAccessUnauthorizedMatch(), incidentType: "unauthorizedAccess" }];
      }

      //Fetch all unique incident types, incidentName and _id and group by incidentType and add skip and limit
      const pipeline = [
        {
          $match: typeMatch,
        },
        {
          $sort: { timeOfIncident: -1 },
        },
        {
          $group: {
            _id: "$incidentType",
            incidentType: { $first: "$incidentType" },
            incidentName: { $first: "$incidentName" },
            incidentId: { $first: "$_id" },
          },
        },
        {
          $skip: parseInt(skip),
        },
        {
          $limit: parseInt(limit),
        },
      ];
      const result = await Incident.aggregate(pipeline);

      //Total count of incidents after grouping
      const totalCount = await Incident.aggregate([
        {
          $match: typeMatch,
        },
        {
          $group: {
            _id: "$incidentType",
            incidentType: { $first: "$incidentType" },
            incidentName: { $first: "$incidentName" },
            incidentId: { $first: "$_id" },
          },
        },
        { $count: "totalCount" },
      ]);

      const formattedResult = result.map((incident) => {
        // Ensure incidentType is a string before formatting
        if (typeof incident.incidentType === "string") {
          return {
            ...incident,
            formattedIncidentType: incident.incidentType
              .replace(/([A-Z])/g, " $1")
              .replace(/^./, (str) => str.toUpperCase()),
          };
        }
        return incident;
      });
      if (includeDoorAccess === "true" && Number(skip) === 0 && this.canAccessDoorAccessLogs(req, allowedTypes)) {
        formattedResult.push({ incidentType: "doorAccess", formattedIncidentType: "Door Access" });
      }

      return res.status(200).json(
        Response.userSuccessResp("Incident fetched successfully", {
          totalCount: totalCount.length,
          result: formattedResult,
        }),
      );
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch incident lists", 500));
    }
  }

  async deskAbsenceData(req, res, next) {
    try {
      let { date } = req.body;
      const { skip = 0, limit = 10 , search, isExport} = req.query;
      const exportMode = isExport === "true";
      const data = req?.verified?.userData;
      if (!data?.user_id) {
        return res.send(
          Response.userFailResp("User authentication failed.", "Unauthorized"),
        );
      }

      const allTime = req.body.allTime === true && !date;
      const timezone = getRequestTimezone(req);
      const day = momentTZ.tz(date ?? "", timezone);
      const groupId = allTime ? {
        camera: "$channelId",
        date: { $dateToString: { format: "%Y-%m-%d", date: "$timeOfIncident", timezone } },
      } : "$channelId";
      const dateFilter = allTime ? {} : {
        timeOfIncident: { $gte: day.clone().startOf("day").toDate(), $lte: day.endOf("day").toDate() },
      };

      let isAdminExist = await adminModel.findOne({ _id: data.adminId });
      if (!isAdminExist) {
        return res.send(
          Response.userFailResp("Admin not found.", "Validation failed."),
        );
      }

      //Add search for cahnnel name and departmentName
      let searchCondition = {};
      if (search) {
        searchCondition = {
          $or: [
            { "channel.name": { $regex: search, $options: "i" } },
            { "channel.departmentName": { $regex: search, $options: "i" } },
          ],
        };
      }
      //Fetch all unique incident types, incidentName and _id and group by incidentType and add skip and limit
    const pipeline = [
      {
        $match: {
          userId: isAdminExist.user_id.toString(),
          incidentType: "deskAbsence",
          ...dateFilter,
        },
      },
      // lookup nvr with limited details
      {
        $lookup: {
          from: "nvrs",
          localField: "nvrId",
          foreignField: "_id",
          pipeline: [
            {
              $project: {
                _id: 1,
                nvrName: 1,
                username: 1,
                cameraCount: 1,
                deviceName: 1,
                model: 1
              }
            }
          ],
          as: "nvr",
        },
      },
      { $unwind: { path: "$nvr", preserveNullAndEmptyArrays: true } },

      // lookup channel with limited details and lookup department which is in channel
      {
        $lookup: {
          from: "channels",
          localField: "channelId",
          foreignField: "_id",
          pipeline: [
            {
              $project: {
                _id: 1,
                name: 1,
                model: 1,
                customName: 1,
                firmwareVersion: 1,
                department:1
              }
            }
          ],
          as: "channel",
        },
      },
      { $unwind: { path: "$channel", preserveNullAndEmptyArrays: true } },

      // lookup departmentwhich is an array of ids
      {
        $lookup: {
          from: "departments",
          let: { deptIds: "$channel.department" },
          pipeline: [
            {
              $match: {
                $expr: { $in: ["$_id", "$$deptIds"] }
              }
            },
            {
              $project: {
                _id: 1,
                departmentName: 1
              }
            }
          ],
          as: "department"
        }
      },
      { $unwind: { path: "$department", preserveNullAndEmptyArrays: true } },
      { $match: searchCondition },
      // latest incident first
      {
        $sort: { timeOfIncident: -1 },
      },

      // group by only cameraId and give other data
      {
        $group: {
          _id: groupId,
          incidents: { $push: "$$ROOT" },

        },
      },
      // {
      //   $project: {
      //     _id: "$_id",
      //     channel: 1,
      //     nvr: 1,
      //     incidents: 1,
      //   },
      // },
      ...(allTime ? [{ $sort: { "_id.date": -1, "_id.camera": 1 } }] : []),
      ...(!exportMode ? [{ $skip: parseInt(skip) }, { $limit: parseInt(limit) }] : []),
    ];

    //Loop each incident and based on timeOfIncident and personPresent calculate total presence and absence time


const result = await Incident.aggregate(pipeline);

    // Calculate total presence and absence time based on actual incidents
    result.forEach((camera) => {
      let totalPresenceTime = 0;
      let totalAbsenceTime = 0;
      let incidents = camera.incidents;

      if (incidents && incidents.length > 0) {
        // Filter incidents to retain only boundary values for consecutive presence/absence blocks
        const filteredIncidents = [];
        let currentBlockState = incidents[0].personPresent;
        let currentBlock = [incidents[0]];

        for (let i = 1; i < incidents.length; i++) {
          if (incidents[i].personPresent === currentBlockState) {
            currentBlock.push(incidents[i]);
          } else {
            if (currentBlock.length === 1) {
              filteredIncidents.push(currentBlock[0]);
            } else {
              filteredIncidents.push(currentBlock[0]);
              filteredIncidents.push(currentBlock[currentBlock.length - 1]);
            }
            currentBlockState = incidents[i].personPresent;
            currentBlock = [incidents[i]];
          }
        }

        if (currentBlock.length === 1) {
          filteredIncidents.push(currentBlock[0]);
        } else {
          filteredIncidents.push(currentBlock[0]);
          filteredIncidents.push(currentBlock[currentBlock.length - 1]);
        }

        camera.incidents = filteredIncidents;
        incidents = filteredIncidents;

        // Calculate total presence and absence time only between actual incidents
        for (let i = incidents.length - 1; i > 0; i--) {
          const currentIncident = incidents[i]; // earlier incident
          const nextIncident = incidents[i - 1]; // later incident

          const timeDifference =
            new Date(nextIncident.timeOfIncident).getTime() -
            new Date(currentIncident.timeOfIncident).getTime();

          if (currentIncident.personPresent === true) {
            totalPresenceTime += timeDifference; // Were present during this interval
          } else {
            totalAbsenceTime += timeDifference; // Were absent during this interval
          }
        }
      }

      const formatTime = (ms) => {
        const totalMinutes = Math.floor(ms / (1000 * 60));
        const hours = Math.floor(totalMinutes / 60);
        const minutes = totalMinutes % 60;
        return `${hours}h ${minutes}m`;
      };

      camera.totalPresenceTime = formatTime(totalPresenceTime);
      camera.totalAbsenceTime = formatTime(totalAbsenceTime);
    });
    
      //Total count of incidents after grouping
      const totalCount = await Incident.aggregate([
        {
          $match: {
            userId: isAdminExist.user_id.toString(),
            incidentType: "deskAbsence",
            ...dateFilter,
          },
        },
        // lookup nvr with limited details and lookup department which is in channel
        {
          $lookup: {
            from: "channels",
            localField: "channelId",
            foreignField: "_id",
            pipeline: [
              {
                $project: {
                  _id: 1,
                  name: 1,
                  model: 1,
                  customName: 1,
                  firmwareVersion: 1,
                  department:1
                }
              }
            ],
            as: "channel",
          },
        },
        { $unwind: { path: "$channel", preserveNullAndEmptyArrays: true } },

        // lookup departmentwhich is an array of ids
        {
          $lookup: {
            from: "departments",
            let: { deptIds: "$channel.department" },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $in: ["$_id", "$$deptIds"],
                  },
                },
              },
              {
                $project: {
                  _id: 1,
                  departmentName: 1,
                },
              },
            ],
            as: "department",
          },
        },
        { $unwind: { path: "$department", preserveNullAndEmptyArrays: true } },
        { $match: searchCondition },
        {
          $group: {
            _id: groupId,
          },
        },
        { $count: "totalCount" },
      ]);

      return res.status(200).json(
        Response.userSuccessResp("Incident fetched successfully", {
          totalCount: totalCount[0]?.totalCount || 0,
          result: result,
        }),
      );
    } catch (error) {      
      logger.error(error);
      next(new AppError("Failed to fetch incident lists", 500));
    }
  }
    async guardAbsenceData(req, res, next) {
    try {
      let { date, nvrIds, channelIds } = req.body;
      const { skip = 0, limit = 10 , search, isExport} = req.query;
      const exportMode = isExport === "true";
      const data = req?.verified?.userData;
      if (!data?.user_id) {
        return res.send(
          Response.userFailResp("User authentication failed.", "Unauthorized"),
        );
      }

      const allTime = req.body.allTime === true && !date;
      const timezone = getRequestTimezone(req);
      const day = momentTZ.tz(date ?? "", timezone);
      const groupId = allTime ? {
        camera: "$channelId",
        date: { $dateToString: { format: "%Y-%m-%d", date: "$timeOfIncident", timezone } },
      } : "$channelId";
      const dateFilter = allTime ? {} : {
        timeOfIncident: { $gte: day.clone().startOf("day").toDate(), $lte: day.endOf("day").toDate() },
      };

      let isAdminExist = await adminModel.findOne({ _id: data.adminId });
      if (!isAdminExist) {
        return res.send(
          Response.userFailResp("Admin not found.", "Validation failed."),
        );
      }

      //Add search for cahnnel name and departmentName
      let searchCondition = {};
      if (search) {
        searchCondition = {
          $or: [
            { "channel.name": { $regex: search, $options: "i" } },
            { "channel.departmentName": { $regex: search, $options: "i" } },
          ],
        };
      }
      //Fetch all unique incident types, incidentName and _id and group by incidentType and add skip and limit
    const matchStage = {
          userId: isAdminExist.user_id.toString(),
          incidentType: "guardAbsence",
          ...dateFilter,
        };

      // Filter by nvrIds
      if (nvrIds && nvrIds.length > 0) {
        const nvrIdList = Array.isArray(nvrIds)
          ? nvrIds
          : nvrIds.split(",").map((id) => id.trim());
        matchStage.nvrId = {
          $in: nvrIdList.map((id) => new mongoose.Types.ObjectId(id)),
        };
      }

      // Filter by channelIds
      if (channelIds && channelIds.length > 0) {
        const channelIdList = Array.isArray(channelIds)
          ? channelIds
          : channelIds.split(",").map((id) => id.trim());
        matchStage.channelId = {
          $in: channelIdList.map((id) => new mongoose.Types.ObjectId(id)),
        };
      }

    const pipeline = [
      {
        $match: matchStage,
      },
      // lookup nvr with limited details
      {
        $lookup: {
          from: "nvrs",
          localField: "nvrId",
          foreignField: "_id",
          pipeline: [
            {
              $project: {
                _id: 1,
                nvrName: 1,
                username: 1,
                cameraCount: 1,
                deviceName: 1,
                model: 1
              }
            }
          ],
          as: "nvr",
        },
      },
      { $unwind: { path: "$nvr", preserveNullAndEmptyArrays: true } },

      // lookup channel with limited details and lookup department which is in channel
      {
        $lookup: {
          from: "channels",
          localField: "channelId",
          foreignField: "_id",
          pipeline: [
            {
              $project: {
                _id: 1,
                name: 1,
                model: 1,
                customName: 1,
                firmwareVersion: 1,
                department:1
              }
            }
          ],
          as: "channel",
        },
      },
      { $unwind: { path: "$channel", preserveNullAndEmptyArrays: true } },

      // lookup departmentwhich is an array of ids
      {
        $lookup: {
          from: "departments",
          let: { deptIds: "$channel.department" },
          pipeline: [
            {
              $match: {
                $expr: { $in: ["$_id", "$$deptIds"] }
              }
            },
            {
              $project: {
                _id: 1,
                departmentName: 1
              }
            }
          ],
          as: "department"
        }
      },
      { $unwind: { path: "$department", preserveNullAndEmptyArrays: true } },
      { $match: searchCondition },
      // latest incident first
      {
        $sort: { timeOfIncident: -1 },
      },

      // group by only cameraId and give other data
      {
        $group: {
          _id: groupId,
          incidents: { $push: "$$ROOT" },

        },
      },
      // {
      //   $project: {
      //     _id: "$_id",
      //     channel: 1,
      //     nvr: 1,
      //     incidents: 1,
      //   },
      // },
      ...(allTime ? [{ $sort: { "_id.date": -1, "_id.camera": 1 } }] : []),
      ...(!exportMode ? [{ $skip: parseInt(skip) }, { $limit: parseInt(limit) }] : []),
    ];

    //Loop each incident and based on timeOfIncident and personPresent calculate total presence and absence time


const result = await Incident.aggregate(pipeline);




    // Calculate total presence and absence time based on actual incidents
    result.forEach((camera) => {
      let totalPresenceTime = 0;
      let totalAbsenceTime = 0;
      let incidents = camera.incidents;

      if (incidents && incidents.length > 0) {
        // Filter incidents to retain only boundary values for consecutive presence/absence blocks
        const filteredIncidents = [];
        let currentBlockState = incidents[0].personPresent;
        let currentBlock = [incidents[0]];

        for (let i = 1; i < incidents.length; i++) {
          if (incidents[i].personPresent === currentBlockState) {
            currentBlock.push(incidents[i]);
          } else {
            if (currentBlock.length === 1) {
              filteredIncidents.push(currentBlock[0]);
            } else {
              filteredIncidents.push(currentBlock[0]);
              filteredIncidents.push(currentBlock[currentBlock.length - 1]);
            }
            currentBlockState = incidents[i].personPresent;
            currentBlock = [incidents[i]];
          }
        }

        if (currentBlock.length === 1) {
          filteredIncidents.push(currentBlock[0]);
        } else {
          filteredIncidents.push(currentBlock[0]);
          filteredIncidents.push(currentBlock[currentBlock.length - 1]);
        }

        camera.incidents = filteredIncidents;
        incidents = filteredIncidents;

        // Calculate total presence and absence time only between actual incidents
        for (let i = incidents.length - 1; i > 0; i--) {
          const currentIncident = incidents[i]; // earlier incident
          const nextIncident = incidents[i - 1]; // later incident

          const timeDifference =
            new Date(nextIncident.timeOfIncident).getTime() -
            new Date(currentIncident.timeOfIncident).getTime();

          if (currentIncident.personPresent === true) {
            totalPresenceTime += timeDifference; // Were present during this interval
          } else {
            totalAbsenceTime += timeDifference; // Were absent during this interval
          }
        }
      }

      const formatTime = (ms) => {
        const totalMinutes = Math.floor(ms / (1000 * 60));
        const hours = Math.floor(totalMinutes / 60);
        const minutes = totalMinutes % 60;
        return `${hours}h ${minutes}m`;
      };

      camera.totalPresenceTime = formatTime(totalPresenceTime);
      camera.totalAbsenceTime = formatTime(totalAbsenceTime);
    });
    
      //Total count of incidents after grouping
      const totalCount = await Incident.aggregate([
        {
          $match: matchStage,
        },
        // lookup nvr with limited details and lookup department which is in channel
        {
          $lookup: {
            from: "channels",
            localField: "channelId",
            foreignField: "_id",
            pipeline: [
              {
                $project: {
                  _id: 1,
                  name: 1,
                  model: 1,
                  customName: 1,
                  firmwareVersion: 1,
                  department:1
                }
              }
            ],
            as: "channel",
          },
        },
        { $unwind: { path: "$channel", preserveNullAndEmptyArrays: true } },

        // lookup departmentwhich is an array of ids
        {
          $lookup: {
            from: "departments",
            let: { deptIds: "$channel.department" },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $in: ["$_id", "$$deptIds"],
                  },
                },
              },
              {
                $project: {
                  _id: 1,
                  departmentName: 1,
                },
              },
            ],
            as: "department",
          },
        },
        { $unwind: { path: "$department", preserveNullAndEmptyArrays: true } },
        { $match: searchCondition },
        {
          $group: {
            _id: groupId,
          },
        },
        { $count: "totalCount" },
      ]);

      return res.status(200).json(
        Response.userSuccessResp("Incident fetched successfully", {
          totalCount: totalCount[0]?.totalCount || 0,
          result: result,
        }),
      );
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch incident lists", 500));
    }
  }

  async _attachVehicleLogCounts(logs, userId, incidentType) {
    if (!Array.isArray(logs) || logs.length === 0) return;
    const distinctPlates = [
      ...new Set(
        logs
          .map((l) => l.vehicleNumber)
          .filter((v) => typeof v === "string" && v.trim()),
      ),
    ];
    if (distinctPlates.length === 0) return;

    try {
      const counts = await Incident.aggregate([
        {
          $match: {
            userId: userId.toString(),
            incidentType: incidentType,
            vehicleNumber: { $in: distinctPlates },
          },
        },
        {
          $group: {
            _id: "$vehicleNumber",
            count: { $sum: 1 },
          },
        },
      ]);

      const countMap = {};
      counts.forEach((c) => {
        if (c._id) countMap[c._id] = c.count;
      });

      logs.forEach((log) => {
        if (log.vehicleNumber) {
          const cnt = countMap[log.vehicleNumber] || 1;
          log.vehicleLogCount = cnt;
          log.sameVehicleLogCount = cnt;
          log.sameVehicleCount = cnt;
        } else {
          log.vehicleLogCount = 0;
          log.sameVehicleLogCount = 0;
          log.sameVehicleCount = 0;
        }
      });
    } catch (err) {
      logger.error("Failed to attach vehicle log counts", err);
    }
  }

  async _fetchIncidentLogs({
    req,
    res,
    incidentType,
    extraMatch = {},
    searchFields = ["incidentName", "description", "zone"],
    // Opt-in: run the free-text search AFTER the nvr/channel $lookups so it can
    // also match joined fields (NVR name, camera name) and a stringified
    // timeOfIncident. Off by default so all other callers are unaffected.
    postLookupSearch = false,
    // Numeric columns to include in the free-text search. Mongo cannot regex a
    // number in place, so these are stringified into helper fields first.
    // Only consulted on the postLookupSearch path.
    searchNumberFields = [],
    // Opt-in: resolve the registered user behind each row's vehicleNumber
    // and attach it as `taggedUser`. Only the plate-bearing log pages need
    // it, so it costs the others nothing. Also enables the `tagStatus`
    // (all/tagged/untagged) filter and lets free-text `search` match the
    // tagged user's name, not just the plate.
    attachVehicleOwners = false,
    includeBoxStatusCounts = false,
    doorAccessSummary,
    includeGenderAgeSummary = false,
    includeSummary = true,
    queryTimeoutMs,
    normalizeRows,
  }) {
    const data = req?.verified?.userData;
    if (!data?.user_id) {
      return res.send(
        Response.userFailResp("User authentication failed.", "Unauthorized"),
      );
    }

    const {
      skip = 0,
      limit = 10,
      startDate,
      endDate,
      fromTime,
      toTime,
      nvrId,
      nvrIds,
      channelId,
      channelIds,
      severity,
      machineState,
      status,
      resolved,
      reportStatus,
      posture,
      seatTarget,
      search,
      sortField,
      sortOrder,
      tagStatus,
      observedLayers,
      peopleCount,
    } = req.query;

    // Plates already claimed by a registered user, needed by the
    // tagged/untagged filter. Only fetched for the pages that opted in, and
    // only when the filter is actually set.
    const wantsTagFilter =
      attachVehicleOwners && (tagStatus === "tagged" || tagStatus === "untagged");
    const taggedPlates = wantsTagFilter
      ? await findTaggedPlates(data?.adminId)
      : [];

    const toArray = (v) =>
      v ? v.split(",").map((x) => x.trim()).filter(Boolean) : [];

    const matchStage = {
      userId: data.user_id.toString(),
      incidentType,
      ...extraMatch,
    };

    if (incidentType === 'personPostureDetection' && posture) {
      const postureValues = String(posture).split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
      if (postureValues.some(value => !['sitting', 'standing'].includes(value))) {
        return res.status(400).json({ error: 'Invalid posture filter.' });
      }
      if (postureValues.length) matchStage.posture = { $in: postureValues };
    }

    if (incidentType === 'personPostureDetection' && seatTarget) {
      const seatValues = String(seatTarget).split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
      if (seatValues.length) matchStage.seat_target = { $in: seatValues };
    }

    if (incidentType === 'cansStackDetection' && observedLayers !== undefined && observedLayers !== '') {
      const layerValues = String(observedLayers)
        .split(',')
        .map(value => Number(value.trim()))
        .filter(value => Number.isInteger(value) && value >= 0);
      if (!layerValues.length) {
        return res.status(400).json({ error: 'Invalid observed layers filter.' });
      }
      matchStage.observedLayers = { $in: layerValues };
    }

    if (incidentType === 'personSittingOnCan' && peopleCount !== undefined && peopleCount !== '') {
      const countValues = String(peopleCount)
        .split(',')
        .map(value => Number(value.trim()))
        .filter(value => Number.isInteger(value) && value >= 1 && value <= 3);
      if (!countValues.length) {
        return res.status(400).json({ error: 'Invalid people count filter.' });
      }
      matchStage.count = { $in: countValues };
    }

    if (['genderAgeDetection', 'personSittingOnCan'].includes(incidentType) && typeof req.query.zone === 'string' && req.query.zone.trim()) {
      const selectedZone = req.query.zone.trim();
      const indexedZone = /^Zone\s+(\d+)$/i.exec(selectedZone);
      if (incidentType === 'genderAgeDetection' && indexedZone) {
        matchStage.$and = [...(matchStage.$and || []), {
          $or: [
            { zone: selectedZone },
            { zoneIdx: Number(indexedZone[1]) - 1 },
          ],
        }];
      } else {
        matchStage.zone = selectedZone;
      }
    }
    let suspendedLoadAreas;
    if (incidentType === 'personUnderSuspendedLoad') {
      const area = req.query.zone;
      if (area !== undefined && typeof area !== 'string') return res.status(400).json(Response.userFailResp('Area must be a string.'));
      suspendedLoadAreas = (await Incident.distinct('zoneName', matchStage)).filter(value => typeof value === 'string' && value.trim()).sort();
      if (area?.trim()) matchStage.zoneName = area.trim();
      if (status === 'reviewed') matchStage.resolved = true;
      if (status === 'open') matchStage.resolved = { $ne: true };
    }

    if (startDate && endDate) {
      matchStage.timeOfIncident = {
        $gte: momentTZ.tz(startDate, getRequestTimezone(req)).startOf("day").toDate(),
        $lte: momentTZ.tz(endDate, getRequestTimezone(req)).endOf("day").toDate(),
      };
    }

    // Apply the same time-of-day window on the server so pagination and every
    // export path receive the exact filtered dataset. The UI sends either
    // "HH:MM" or a 12-hour value such as "03:00 PM" in the admin's local
    // timezone; dateToString evaluates each incident in that same timezone.
    const parseTimeOfDay = (value) => {
      if (value == null || String(value).trim() === "") return null;
      const parsed = momentTZ(String(value).trim(), ["HH:mm", "H:mm", "hh:mm A", "h:mm A"], true);
      return parsed.isValid() ? parsed.format("HH:mm") : null;
    };
    const fromClock = parseTimeOfDay(fromTime);
    const toClock = parseTimeOfDay(toTime);
    if ((fromTime && !fromClock) || (toTime && !toClock)) {
      return res.status(400).json({ error: "fromTime and toTime must be valid times." });
    }
    if (fromClock || toClock) {
      const timeOfDay = {
        $dateToString: {
          format: "%H:%M",
          date: "$timeOfIncident",
          timezone: getRequestTimezone(req),
        },
      };
      if (fromClock && toClock) {
        matchStage.$expr = fromClock <= toClock
          ? { $and: [{ $gte: [timeOfDay, fromClock] }, { $lte: [timeOfDay, toClock] }] }
          : { $or: [{ $gte: [timeOfDay, fromClock] }, { $lte: [timeOfDay, toClock] }] };
      } else if (fromClock) {
        matchStage.$expr = { $gte: [timeOfDay, fromClock] };
      } else {
        matchStage.$expr = { $lte: [timeOfDay, toClock] };
      }
    }

    const nvrFilter = nvrId ? [nvrId] : toArray(nvrIds);
    if (nvrFilter.length) {
      matchStage.nvrId = {
        $in: nvrFilter.map((id) => new mongoose.Types.ObjectId(id)),
      };
    }

    const channelFilter = channelId ? [channelId] : toArray(channelIds);
    const cameraAssignments = req?.verified?.authorizedChannel?.channels;
    const authorizedChannels = incidentType === PIT_BARRICADE_INCIDENT && data.memberId
      ? cameraAssignments ?? []
      : cameraAssignments;
    let effectiveChannelIds = null;
    if (channelFilter.length && Array.isArray(authorizedChannels)) {
      const authSet = new Set(authorizedChannels.map((c) => c.toString()));
      effectiveChannelIds = channelFilter.filter((c) => authSet.has(c));
    } else if (channelFilter.length) {
      effectiveChannelIds = channelFilter;
    } else if (Array.isArray(authorizedChannels)) {
      effectiveChannelIds = authorizedChannels.map((c) => c.toString());
    }
    if (Array.isArray(effectiveChannelIds)) {
      matchStage.channelId = {
        $in: effectiveChannelIds.map((id) => new mongoose.Types.ObjectId(id)),
      };
    }

    if (incidentType === 'genderAgeDetection' && req.query.gender !== undefined &&
      !['', 'Male', 'Female'].includes(req.query.gender)) {
      return res.status(400).json(Response.userFailResp('Gender must be Male or Female.'));
    }
    if (['genderAgeDetection', 'personSittingOnCan'].includes(incidentType) && req.query.zone !== undefined && typeof req.query.zone !== 'string') {
      return res.status(400).json(Response.userFailResp('Zone must be a string.'));
    }
    const genderAgeSummary = includeGenderAgeSummary ? await getGenderAgeSummary(matchStage) : null;
    if (incidentType === 'genderAgeDetection' && req.query.gender) {
      matchStage.targetGender = req.query.gender;
    }

    // Options use the tenant/date/camera scope before applying the selected
    // emotions, so selecting one option does not hide the other choices.
    let emotionOptions;
    let emotionCounts;
    if (incidentType === 'emotionDetection') {
      if (req.query.emotions !== undefined && typeof req.query.emotions !== 'string') {
        return res.status(400).json({ error: 'emotions must be a comma-separated string.' });
      }
      emotionOptions = (await Incident.distinct('emotion', matchStage))
        .filter(value => typeof value === 'string' && value.trim()).sort();
      emotionCounts = (await Incident.aggregate([
        { $match: matchStage },
        { $group: { _id: '$emotion', count: { $sum: 1 } } },
      ])).filter(({ _id }) => typeof _id === 'string' && _id.trim())
        .map(({ _id, count }) => ({ emotion: _id, count }));
      const emotions = toArray(req.query.emotions);
      if (emotions.length) matchStage.emotion = { $in: emotions };
    }

    if (severity) matchStage.severity = severity;
    const isMachineOpsLog = incidentType === 'machineOpsDetection';
    const machineEventFilter = isMachineOpsLog ? String(machineState || status || '').toUpperCase() : '';
    const machineLogTypes = { $in: ['machineOpsDetection', 'machinePersonAbsence'] };
    if (isMachineOpsLog) {
      if (['ON', 'OFF'].includes(machineEventFilter)) {
        matchStage.machineState = machineEventFilter;
      } else {
        matchStage.incidentType = machineEventFilter === 'PERSON_ABSENT' ? 'machinePersonAbsence' : machineLogTypes;
      }
    }
    if (resolved !== undefined) matchStage.resolved = resolved === "true";
    if (reportStatus !== undefined) {
      const isReported = reportStatus === "true";
      matchStage["report.status"] = isReported;
      if (isReported) matchStage.resolved = { $ne: true };
    }

    // Escape the free-text term once; reused for every $or branch below.
    let escapedSearch = null;
    if (search && typeof search === "string" && search.trim()) {
      escapedSearch = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }

    // Searching by a tagged user's name has to resolve to plates first — the
    // owner's name lives on the user record, not on the incident.
    const searchOwnerPlates =
      attachVehicleOwners && escapedSearch
        ? await findTaggedPlates(data?.adminId, { search })
        : [];

    // Default path (all callers except the opt-in one): search the incident-doc
    // fields inside matchStage, before the $lookups â€” unchanged behavior.
    if (escapedSearch && !postLookupSearch) {
      matchStage.$or = searchFields.map((field) => ({
        [field]: { $regex: escapedSearch, $options: "i" },
      }));
    }

    if (incidentType === "countPersons" && req.query.analytics === "true") {
      const analytics = await getPersonCountAnalytics({
        Incident, Channel, match: matchStage, timezone: getRequestTimezone(req),
        requestedInterval: req.query.interval,
        profile: req.query.trendProfile === "true",
      });
      return res.send(Response.userSuccessResp("Person count analytics fetched successfully", analytics));
    }

    const lookupStages = [
      {
        $lookup: {
          from: "nvrs",
          localField: "nvrId",
          foreignField: "_id",
          pipeline: [{ $project: { _id: 1, nvrName: 1 } }],
          as: "nvrData",
        },
      },
      { $unwind: { path: "$nvrData", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: "channels",
          localField: "channelId",
          foreignField: "_id",
          pipeline: [
            { $project: { _id: 1, name: 1, customName: 1, ...(incidentType === 'personUnderSuspendedLoad' && { channelId: 1, 'rtspChannels.id': 1 }) } },
          ],
          as: "channelData",
        },
      },
      { $unwind: { path: "$channelData", preserveNullAndEmptyArrays: true } },
    ];
    const basePipeline = [{ $match: matchStage }, ...lookupStages];

    // Tagged/untagged filtering runs inside basePipeline so the $count and the
    // $skip/$limit aggregations narrow identically and totalCount stays exact.
    // Added before the search block below, which reads the same helper field.
    if (attachVehicleOwners) {
      basePipeline.push(...vehicleTagStages(tagStatus, taggedPlates));
    }

    // Opt-in path: search across incident-doc fields, joined NVR/camera names,
    // and a stringified timeOfIncident. Must run after the $lookups (those
    // joined fields don't exist before). Runs inside basePipeline so the $count
    // and $skip/$limit aggregations filter identically (totalCount stays exact).
    if (escapedSearch && postLookupSearch) {
      const rx = { $regex: escapedSearch, $options: "i" };
      const searchTextPaths = [
        ...new Set([
          "severity",
          "vehicleNumber",
          "incidentName",
          "nvrData.nvrName",
          "channelData.name",
          "channelData.customName",
          ...searchFields,
        ]),
      ];
      basePipeline.push(
        {
          $addFields: {
            // timeOfIncident is a BSON Date â€” regex can't hit it directly, so
            // render it to a string first (admin timezone, matching the date
            // filter above and the UI). Nulls yield null and safely don't match.
            _searchTime: {
              $dateToString: {
                date: "$timeOfIncident",
                format: "%Y-%m-%d %H:%M",
                timezone: getRequestTimezone(req),
              },
            },
            ...Object.fromEntries(
              searchNumberFields.map((field) => [
                `_searchNum_${field}`,
                { $toString: { $ifNull: [`$${field}`, ""] } },
              ]),
            ),
          },
        },
        {
          $match: {
            $or: [
              { _searchTime: rx }, // Time of Incident
              // Tagged user's name — matched through the plates those owners
              // hold, since the name itself isn't on the incident document.
              ...(searchOwnerPlates.length
                ? [{ [NORM_PLATE_FIELD]: { $in: searchOwnerPlates } }]
                : []),
              // Severity, Vehicle Number, Incident Name, NVR Name and Camera
              // Name (the last three joined), plus the caller's own
              // searchFields. Those used to apply only on the pre-lookup path,
              // so opting into postLookupSearch dropped them from the search
              // entirely -- car logs list model_name/company/color there.
              ...searchTextPaths.map((field) => ({ [field]: rx })),
              ...searchNumberFields.map((field) => ({
                [`_searchNum_${field}`]: rx,
              })),
            ],
          },
        },
        {
          $project: {
            _searchTime: 0,
            ...Object.fromEntries(
              searchNumberFields.map((field) => [`_searchNum_${field}`, 0]),
            ),
          },
        }, // strip helper â€” response shape unchanged
      );
    }

    // Drop the tagging helper field once every stage that reads it has run.
    if (attachVehicleOwners) basePipeline.push(stripNormPlateStage);

    // $sort must remain the last stage of basePipeline. Every log page sends
    // sortField/sortOrder when a column header is clicked; without a
    // recognised field this keeps the previous behaviour (newest first).
    const sortRequest = String(sortField ?? "").trim();
    if (sortRequest === "severity") {
      basePipeline.push({
        $set: {
          _severitySortRank: {
            $switch: {
              branches: [
                { case: { $eq: ["$severity", "low"] }, then: 1 },
                { case: { $in: ["$severity", ["medium", "moderate"]] }, then: 2 },
                { case: { $in: ["$severity", ["high", "critical"]] }, then: 3 },
              ],
              default: 0,
            },
          },
        },
      });
    }
    if (sortRequest === "vehicleLogCount" && incidentType === "carModelDetection") {
      basePipeline.push(
        {
          $lookup: {
            from: Incident.collection.name,
            let: { plate: "$vehicleNumber" },
            pipeline: [
              { $match: {
                userId: data.user_id.toString(),
                incidentType,
                $expr: { $eq: ["$vehicleNumber", "$$plate"] },
              } },
              { $count: "count" },
            ],
            as: "_vehicleSortCounts",
          },
        },
        {
          $set: {
            _vehicleLogCountSort: {
              $cond: [
                { $in: ["$vehicleNumber", [null, ""]] },
                0,
                { $ifNull: [{ $arrayElemAt: ["$_vehicleSortCounts.count", 0] }, 0] },
              ],
            },
          },
        },
        { $unset: "_vehicleSortCounts" },
      );
    }
    let sortPath = LOG_SORT_FIELDS[sortRequest];
    if (doorAccessSummary) {
      const doorAccessSortValues = {
        personName: "$personName",
        doorName: { $ifNull: ["$zoneName", "$zone"] },
        cameraName: { $ifNull: ["$channelData.customName", "$channelData.name", "$cameraId"] },
        source: { $eq: ["$incidentType", "doorAccessImport"] },
        accessType: { $ifNull: ["$accessType", { $switch: {
          branches: Object.entries(DOOR_ACCESS_UNAUTHORIZED_NAMES).map(([type, name]) => ({
            case: { $eq: ["$incidentName", name] },
            then: type,
          })),
          default: "",
        } }] },
      };
      if (Object.hasOwn(doorAccessSortValues, sortRequest)) {
        sortPath = "_doorAccessSort";
        basePipeline.push({ $set: { [sortPath]: doorAccessSortValues[sortRequest] } });
      }
    }
    let sortStage;
    if (sortPath) {
      sortStage = { [sortPath]: sortOrder === "asc" ? 1 : -1 };
      if (sortRequest === "violationDetails") {
        sortStage["violations.0.description"] = sortOrder === "asc" ? 1 : -1;
      }
      // Tiebreaker: a low-cardinality column (colour, year, company) leaves
      // most rows tied, and an unstable order between the $count and the
      // $skip/$limit aggregation lets a row repeat or vanish across pages.
      if (sortPath !== "timeOfIncident") sortStage.timeOfIncident = -1;
      sortStage._id = -1;
    } else {
      sortStage = { timeOfIncident: -1 };
    }

    const parsedSkip = parseInt(skip);
    const parsedLimit = parseInt(limit);
    const sortsOnJoinedField = sortPath === "nvrData.nvrName" || sortPath === "channelData.name";
    const canPageBeforeLookups = !postLookupSearch && !attachVehicleOwners && !sortsOnJoinedField && sortRequest !== "severity" && sortRequest !== "vehicleLogCount";

    const summaryStage = {
      $group: {
        _id: null,
        totalCount: { $sum: 1 },
        high: { $sum: { $cond: [{ $eq: [{ $toLower: { $ifNull: ["$severity", ""] } }, "high"] }, 1, 0] } },
        moderate: { $sum: { $cond: [{ $eq: [{ $toLower: { $ifNull: ["$severity", ""] } }, "moderate"] }, 1, 0] } },
        low: { $sum: { $cond: [{ $eq: [{ $toLower: { $ifNull: ["$severity", ""] } }, "low"] }, 1, 0] } },
        sitting: { $sum: { $cond: [{ $eq: [{ $toLower: { $ifNull: ["$posture", ""] } }, "sitting"] }, 1, 0] } },
        standing: { $sum: { $cond: [{ $eq: [{ $toLower: { $ifNull: ["$posture", ""] } }, "standing"] }, 1, 0] } },
        ...(incidentType === 'personUnderSuspendedLoad' && {
          reviewed: { $sum: { $cond: [{ $eq: ["$resolved", true] }, 1, 0] } },
          people: { $sum: "$count" },
        }),
        machineOn: { $sum: { $cond: [{ $and: [{ $eq: ["$incidentType", "machineOpsDetection"] }, { $eq: ["$machineState", "ON"] }] }, 1, 0] } },
        machineOff: { $sum: { $cond: [{ $and: [{ $eq: ["$incidentType", "machineOpsDetection"] }, { $eq: ["$machineState", "OFF"] }] }, 1, 0] } },
      },
    };
    const doorAccessCountsQuery = doorAccessSummary && (() => {
      const { authorized, unauthorized, tabMatch } = doorAccessSummary;
      const scope = {
        ...matchStage,
        incidentType: { $in: ["authorizedAccess", "unauthorizedAccess", "doorAccessImport"] },
        $and: (matchStage.$and || []).filter(clause => clause !== tabMatch),
      };
      if (!scope.$and.length) delete scope.$and;
      return Incident.aggregate([
        { $match: scope },
        ...basePipeline.slice(1).filter(stage => !stage.$set?._doorAccessSort),
        { $facet: {
          authorized: [{ $match: authorized }, { $count: "total" }],
          unauthorized: [{ $match: unauthorized }, { $count: "total" }],
        } },
      ]);
    })();
    let countResult;
    let logs;
    const queryOptions = queryTimeoutMs ? { maxTimeMS: queryTimeoutMs } : undefined;
    if (canPageBeforeLookups) {
      // The normal log-list path filters and sorts entirely on incident fields.
      // Count from the indexed match alone, and only join NVR/camera details for
      // the requested page instead of every matching incident.
      [countResult, logs] = await Promise.all([
        includeSummary ? Incident.aggregate([{ $match: matchStage }, summaryStage], queryOptions) : [],
        Incident.aggregate([
          { $match: matchStage },
          { $sort: sortStage },
          { $skip: parsedSkip },
          { $limit: parsedLimit },
          ...lookupStages,
        ], queryOptions),
      ]);
    } else {
      // Joined-field search/sort and vehicle-owner filtering must retain the
      // original stage order. The count still does not need the final sort.
      [countResult, logs] = await Promise.all([
        includeSummary ? Incident.aggregate([...basePipeline, summaryStage], queryOptions) : [],
        Incident.aggregate([
          ...basePipeline,
          { $sort: sortStage },
          { $skip: parsedSkip },
          { $limit: parsedLimit },
          ...(sortPath === "_doorAccessSort" ? [{ $unset: sortPath }] : []),
        ], queryOptions),
      ]);
    }

    let machineTimeTotals;
    if (incidentType === 'machineOpsDetection') {
      const now = new Date();
      const rangeStart = matchStage.timeOfIncident?.$gte || momentTZ.tz(now, getRequestTimezone(req)).startOf('day').toDate();
      const rangeEnd = new Date(Math.min(now.getTime(), matchStage.timeOfIncident?.$lte ? +matchStage.timeOfIncident.$lte + 1 : +now));
      // State/severity/search filters select event rows, not operating intervals.
      // Keep the time KPIs scoped to the selected dates and authorized cameras.
      const scope = { userId: matchStage.userId, incidentType };
      if (matchStage.nvrId) scope.nvrId = matchStage.nvrId;
      if (matchStage.channelId) scope.channelId = matchStage.channelId;
      [, machineTimeTotals] = await Promise.all([
        attachMachineOpsRuntime(Incident, logs),
        getMachineStateTimeTotals(Incident, scope, rangeStart, rangeEnd),
      ]);
    }

    // The list count follows machineState; KPI counts follow the other filters.
    // Reuse the list summary when no state is selected.
    let machineSummary = countResult[0];
    if (isMachineOpsLog && matchStage.incidentType !== machineLogTypes) {
      const summaryMatch = { ...matchStage, incidentType: machineLogTypes };
      delete summaryMatch.machineState;
      const summaryPipeline = canPageBeforeLookups
        ? [{ $match: summaryMatch }, summaryStage]
        : [{ $match: summaryMatch }, ...basePipeline.slice(1), summaryStage];
      [machineSummary] = await Incident.aggregate(summaryPipeline);
    }

    if (attachVehicleOwners) {
      await attachTaggedUsers(logs, data?.adminId);
    }

    let boxStatusCounts;
    if (includeBoxStatusCounts) {
      const statusMatch = { ...matchStage };
      delete statusMatch.resolved;
      const statusPipeline = [{ $match: statusMatch }, ...basePipeline.slice(1), {
        $group: {
          _id: null,
          all: { $sum: 1 },
          completed: { $sum: { $cond: [{ $eq: ["$resolved", true] }, 1, 0] } },
          review: { $sum: { $cond: [{ $ne: ["$resolved", true] }, 1, 0] } },
        },
      }];
      const [counts] = await Incident.aggregate(statusPipeline);
      boxStatusCounts = {
        all: counts?.all || 0,
        completed: counts?.completed || 0,
        review: counts?.review || 0,
      };
    }

    const [, doorAccessCountsResult] = await Promise.all([
      this._attachVehicleLogCounts(logs, data?.user_id, incidentType),
      doorAccessCountsQuery,
    ]);
    const doorAccessCounts = doorAccessCountsResult?.[0];

    return res.status(200).json(
      Response.userSuccessResp(`${incidentType} logs fetched successfully`, {
        ...(includeSummary && {
          totalCount: countResult[0]?.totalCount || 0,
          severityCounts: {
            high: countResult[0]?.high || 0,
            moderate: countResult[0]?.moderate || 0,
            low: countResult[0]?.low || 0,
          },
        }),
        ...(incidentType === 'personPostureDetection' && { postureCounts: {
          sitting: countResult[0]?.sitting || 0,
          standing: countResult[0]?.standing || 0,
        } }),
        ...(incidentType === 'machineOpsDetection' && { machineStateCounts: {
          on: machineSummary?.machineOn || 0,
          off: machineSummary?.machineOff || 0,
        }, machineTotalCount: machineSummary?.totalCount || 0, machineTimeTotals }),
        ...(boxStatusCounts && { boxStatusCounts }),
        ...(doorAccessSummary && { doorAccessCounts: {
          authorized: doorAccessCounts?.authorized[0]?.total || 0,
          unauthorized: doorAccessCounts?.unauthorized[0]?.total || 0,
        } }),
        ...(emotionOptions && { emotionOptions }),
        ...(suspendedLoadAreas && { suspendedLoadAreas, suspendedLoadSummary: { reviewed: countResult[0]?.reviewed || 0, people: countResult[0]?.people || 0 } }),
        ...(emotionCounts && { emotionCounts }),
        ...(genderAgeSummary && { genderAgeSummary }),
        data: normalizeRows ? logs.map(normalizeRows) : logs,
      }),
    );
  }

  async getVehicleDetectionLogs(req, res, next) {
    try {
      const { vehicleNumber } = req.query;
      const extraMatch = {};
      if (vehicleNumber) {
        const escaped = vehicleNumber.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        extraMatch.vehicleNumber = { $regex: `^${escaped}$`, $options: "i" };
      }
      return await this._fetchIncidentLogs({
        req,
        res,
        incidentType: "vehicleDetection",
        extraMatch,
        // ANPR Logs shows "Vehicle Number + Tagged User", and offers
        // Tag User for any plate that has no owner yet.
        attachVehicleOwners: true,
        // Free-text `search` matches Time of Incident, Severity, Vehicle
        // Number, Incident Name, NVR Name and Camera Name, plus the default
        // searchFields (description, zone) -- see _fetchIncidentLogs.
        postLookupSearch: true,
      });
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch vehicle detection logs", 500));
    }
  }

  async getCarModelDetectionLogs(req, res, next) {
    try {
      const { model_name, vehicleNumber } = req.query;
      const extraMatch = {};
      if (model_name) {
        const escaped = model_name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        extraMatch.$or = [
          { model_name: { $regex: escaped, $options: "i" } },
          { incidentName: { $regex: escaped, $options: "i" } },
        ];
      }
      if (vehicleNumber) {
        const escaped = vehicleNumber.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        extraMatch.vehicleNumber = { $regex: `^${escaped}$`, $options: "i" };
      }
      return await this._fetchIncidentLogs({
        req,
        res,
        incidentType: "carModelDetection",
        extraMatch,
        // The columns Car Logs renders, so free-text search matches what the
        // user can actually see in the table.
        searchFields: [
          "incidentName",
          "description",
          "zone",
          "model_name",
          "company",
          "color",
        ],
        searchNumberFields: ["year"],
        postLookupSearch: true,
      });
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch car model detection logs", 500));
    }
  }

  async getCylinderDetectionLogs(req, res, next) {
    try {
      const { status, minCount, maxCount, minStackHeight, maxStackHeight } = req.query;
      const extraMatch = {};

      if (status) extraMatch.currentStatus = String(status).toUpperCase();
      if (minCount !== undefined || maxCount !== undefined) {
        extraMatch.cylinderCount = {};
        if (minCount !== undefined) extraMatch.cylinderCount.$gte = Number(minCount);
        if (maxCount !== undefined) extraMatch.cylinderCount.$lte = Number(maxCount);
      }
      if (minStackHeight !== undefined || maxStackHeight !== undefined) {
        extraMatch.stackHeight = {};
        if (minStackHeight !== undefined) extraMatch.stackHeight.$gte = Number(minStackHeight);
        if (maxStackHeight !== undefined) extraMatch.stackHeight.$lte = Number(maxStackHeight);
      }

      return await this._fetchIncidentLogs({
        req,
        res,
        incidentType: "cylinderDetection",
        extraMatch,
        searchFields: ["incidentName", "description", "zone", "currentStatus"],
        searchNumberFields: ["count", "cylinderCount", "stackHeight"],
        postLookupSearch: true,
      });
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch cylinder detection logs", 500));
    }
  }

  /**
   * Shared filter for both check-in/out views.
   *
   * Deliberately not routed through _fetchIncidentLogs: that helper returns one
   * row per incident, and this page returns one row per vehicle. Only the match
   * is shared, and the channel-authorisation part of it is security-relevant,
   * so it is built once here rather than twice at the two call sites.
   */
  _vehicleCheckInOutMatch(req) {
    const data = req?.verified?.userData;
    const { startDate, endDate, nvrId, nvrIds, channelId, channelIds, severity } =
      req.query || {};

    const toArray = (v) =>
      v ? String(v).split(",").map((x) => x.trim()).filter(Boolean) : [];

    const match = {
      userId: data.user_id.toString(),
      incidentType: "vehicleCheckInOut",
    };

    if (startDate && endDate) {
      match.timeOfIncident = {
        $gte: momentTZ.tz(startDate, getRequestTimezone(req)).startOf("day").toDate(),
        $lte: momentTZ.tz(endDate, getRequestTimezone(req)).endOf("day").toDate(),
      };
    }

    const nvrFilter = nvrId ? [nvrId] : toArray(nvrIds);
    if (nvrFilter.length) {
      match.nvrId = { $in: nvrFilter.map((id) => new mongoose.Types.ObjectId(id)) };
    }

    // Same channel-authorisation rule the other log pages apply: an explicit
    // filter is intersected with what the member may see, and with no filter
    // the member is still limited to their own channels.
    const channelFilter = channelId ? [channelId] : toArray(channelIds);
    const authorizedChannels = req?.verified?.authorizedChannel?.channels;
    let effectiveChannelIds = null;
    if (channelFilter.length && Array.isArray(authorizedChannels)) {
      const authSet = new Set(authorizedChannels.map((c) => c.toString()));
      effectiveChannelIds = channelFilter.filter((c) => authSet.has(c));
    } else if (channelFilter.length) {
      effectiveChannelIds = channelFilter;
    } else if (Array.isArray(authorizedChannels)) {
      effectiveChannelIds = authorizedChannels.map((c) => c.toString());
    }
    if (Array.isArray(effectiveChannelIds)) {
      match.channelId = {
        $in: effectiveChannelIds.map((id) => new mongoose.Types.ObjectId(id)),
      };
    }

    if (severity) match.severity = severity;

    return match;
  }

  /**
   * The grouping key for "the same car".
   *
   * A readable plate groups every crossing of that vehicle together. An
   * unreadable one cannot be correlated at all -- two cars the OCR failed on
   * are not the same car -- so those rows fall back to their own incident id
   * and each stands alone rather than being merged into one phantom vehicle.
   */
  static get VEHICLE_GROUP_KEY() {
    return { $ifNull: ["$manualVehicleKey", this.VEHICLE_PLATE_GROUP_KEY] };
  }

  static get VEHICLE_PLATE_GROUP_KEY() {
    return {
      $let: {
        vars: { plate: { $trim: { input: { $ifNull: ["$vehicleNumber", ""] } } } },
        in: {
          $cond: [
            { $in: ["$$plate", ["", "--", "N/A", "n/a"]] },
            { $concat: ["__unknown__:", { $toString: "$_id" }] },
            { $toUpper: "$$plate" },
          ],
        },
      },
    };
  }

  async _getCurrentVehicleGroups(req, vehicleKeys) {
    const match = this._vehicleCheckInOutMatch({ ...req, query: {} });
    const groups = await VehicleCheckInOutIncident.aggregate([
      { $match: { ...match, $expr: { $in: [IncidentsService.VEHICLE_GROUP_KEY, vehicleKeys] } } },
      { $sort: { timeOfIncident: 1, _id: 1 } },
      { $group: {
        _id: IncidentsService.VEHICLE_GROUP_KEY,
        latest: { $last: "$$ROOT" },
        lastCheckInAt: { $max: { $cond: ["$checkin", "$timeOfIncident", null] } },
        lastCheckOutAt: { $max: { $cond: ["$checkin", null, "$timeOfIncident"] } },
      } },
    ]);
    return new Map(groups.map(group => [group._id, group]));
  }

  static isVehicleInCustody(group) {
    return Boolean(group?.lastCheckInAt && (!group.lastCheckOutAt || group.lastCheckInAt > group.lastCheckOutAt));
  }

  /**
   * One row per vehicle: its first check-in, plus whether it is still here.
   *
   * `custody` = checked in and not since checked out. The screen calls that
   * "in custody" because the car has been handed over and not yet returned.
   */
  async getVehicleCheckInOutLogs(req, res, next) {
    try {
      const data = req?.verified?.userData;
      if (!data?.user_id) {
        return res.send(
          Response.userFailResp("User authentication failed.", "Unauthorized"),
        );
      }

      const { skip = 0, limit = 10, custody, search, sortField, sortOrder } = req.query || {};
      // Export path: return each vehicle's crossings alongside the row.
      const includeHistory = String(req.query?.includeHistory) === "true";
      const arrivalsOnly = req.query?.viewMode === "arrivals";
      const returnsOnly = req.query?.viewMode === "returns";
      const match = this._vehicleCheckInOutMatch(req);
      let activeWindow = null;

      if (req.query?.startDate && req.query?.endDate) {
        const windowStart = momentTZ
          .tz(req.query.startDate, getRequestTimezone(req))
          .startOf("day")
          .toDate();
        const windowEnd = momentTZ
          .tz(req.query.endDate, getRequestTimezone(req))
          .endOf("day")
          .toDate();

        // Include earlier crossings to carry open visits forward. Stop at the
        // selected day's end so later checkouts cannot change historical custody.
        match.timeOfIncident = { $lte: windowEnd };
        activeWindow = { windowStart, windowEnd };
      }
      const limitCrossingsToRange = activeWindow && (arrivalsOnly || returnsOnly);

      const basePipeline = [
        { $match: match },
        // See the note on includeHistory: the joins have to precede the $group
        // when the crossings are being returned, so each one keeps its own
        // camera. Everywhere else they run after, over far fewer documents.
        ...(includeHistory ? VEHICLE_LOG_LOOKUP_STAGES : []),
        { $sort: { timeOfIncident: 1 } },
        {
          $group: {
            _id: IncidentsService.VEHICLE_GROUP_KEY,
            // Sorted oldest -> newest before grouping. Keep every check-in in
            // order, then pick index 0 below. `$first` with a condition only
            // inspects the first event; if that event is a check-out it falls
            // through to firstEvent even when a later check-in exists.
            checkIns: {
              $push: { $cond: ["$checkin", "$$ROOT", "$$REMOVE"] },
            },
            firstEvent: { $first: "$$ROOT" },
            lastEvent: { $last: "$$ROOT" },
            lastCheckInAt: {
              $max: { $cond: ["$checkin", "$timeOfIncident", null] },
            },
            lastCheckOutAt: {
              $max: { $cond: ["$checkin", null, "$timeOfIncident"] },
            },
            checkInCount: { $sum: { $cond: ["$checkin", 1, 0] } },
            checkOutCount: { $sum: { $cond: ["$checkin", 0, 1] } },
            totalEvents: { $sum: 1 },
             ...(limitCrossingsToRange ? {
              periodIn: { $sum: { $cond: [{ $and: ["$checkin", { $gte: ["$timeOfIncident", activeWindow.windowStart] }] }, 1, 0] } },
              periodOut: { $sum: { $cond: [{ $and: [{ $eq: ["$checkin", false] }, { $gte: ["$timeOfIncident", activeWindow.windowStart] }] }, 1, 0] } },
            } : {}),
            ...(includeHistory
              ? {
                  crossings: {
                    $push: {
                      _id: "$_id",
                      checkin: "$checkin",
                      timeOfIncident: "$timeOfIncident",
                      zone: "$zone",
                      severity: "$severity",
                      manualCheckout: "$manualCheckout",
                      Image: "$Image",
                      nvrData: "$nvrData",
                      channelData: "$channelData",
                    },
                  },
                }
              : {}),
          },
        },
        {
          $addFields: {
            row: { $ifNull: [{ $arrayElemAt: [arrivalsOnly && activeWindow ? {
              $filter: { input: "$checkIns", as: "event", cond: { $gte: ["$$event.timeOfIncident", activeWindow.windowStart] } },
            } : "$checkIns", 0] }, "$firstEvent"] },
            // Still here if it has checked in and either never checked out, or
            // its latest check-in is more recent than its latest check-out --
            // which is what a return visit looks like.
            custody: {
              $and: [
                { $gt: ["$checkInCount", 0] },
                {
                  $or: [
                    { $eq: [{ $ifNull: ["$lastCheckOutAt", null] }, null] },
                    { $gt: ["$lastCheckInAt", "$lastCheckOutAt"] },
                  ],
                },
              ],
            },
          },
        },
        {
          $replaceRoot: {
            newRoot: {
              $mergeObjects: [
                "$row",
                {
                  vehicleKey: "$_id",
                  custody: "$custody",
                   checkInCount: limitCrossingsToRange ? "$periodIn" : "$checkInCount",
                   checkOutCount: limitCrossingsToRange ? "$periodOut" : "$checkOutCount",
                   totalEvents: limitCrossingsToRange ? { $add: ["$periodIn", "$periodOut"] } : "$totalEvents",
                  lastCheckInAt: "$lastCheckInAt",
                  lastCheckOutAt: "$lastCheckOutAt",
                  lastEventAt: "$lastEvent.timeOfIncident",
                   ...(includeHistory ? { crossings: limitCrossingsToRange ? {
                    $filter: { input: "$crossings", as: "event", cond: { $gte: ["$$event.timeOfIncident", activeWindow.windowStart] } },
                  } : "$crossings" } : {}),
                },
              ],
            },
          },
        },
        ...(includeHistory ? [] : VEHICLE_LOG_LOOKUP_STAGES),
      ];

      if (activeWindow) {
        // Show vehicles still on site plus vehicles with activity in range.
        // Completed visits from before the range do not belong in this view.
        const crossingDate = { $gte: activeWindow.windowStart, $lte: activeWindow.windowEnd };
        if (arrivalsOnly || returnsOnly) {
          const crossingField = returnsOnly ? "lastCheckOutAt" : "lastCheckInAt";
          basePipeline.push({ $match: { [crossingField]: crossingDate } });
        } else {
          basePipeline.push({ $match: {
            $or: [
              { custody: true },
              { lastEventAt: crossingDate },
            ],
          } });
        }
      }

      // Custody is derived, so it can only be filtered after the $group.
      if (returnsOnly && !activeWindow) {
        basePipeline.push({ $match: { custody: false, lastCheckOutAt: { $ne: null } } });
      } else if (custody === "true" || custody === "false") {
        basePipeline.push({ $match: { custody: custody === "true" } });
      }

      if (search && String(search).trim()) {
        const rx = {
          $regex: String(search).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
          $options: "i",
        };
        basePipeline.push({
          $match: {
            $or: [
              { vehicleNumber: rx },
              { model_name: rx },
              { company: rx },
              { color: rx },
              { incidentName: rx },
              { zone: rx },
              { "nvrData.nvrName": rx },
              { "channelData.name": rx },
              { "channelData.customName": rx },
            ],
          },
        });
      }

      // The Camera column shows customName, falling back to name; sort on
      // exactly that. `$gt ""` also skips a null or empty customName.
      basePipeline.push({
        $addFields: {
          cameraName: {
            $cond: [
              { $gt: ["$channelData.customName", ""] },
              "$channelData.customName",
              "$channelData.name",
            ],
          },
        },
      });

      // Newest arrival first by default, matching every other log page. The
      // trailing timeOfIncident/_id keep ties (custody, counts, one NVR) in a
      // stable order so a row can't repeat or vanish between pages.
      // ponytail: binary string sort, so "Zeta" sorts before "alpha" -- same as
      // the other log pages; sort on $toLower'd keys if mixed case shows up.
      const dir = sortOrder === "asc" ? 1 : -1;
      const key = String(sortField ?? "");
      const sortPaths = Object.hasOwn(VEHICLE_SORT_FIELDS, key)
        ? VEHICLE_SORT_FIELDS[key]
        : ["timeOfIncident"];
      const sortStage = Object.fromEntries(sortPaths.map((p) => [p, dir]));
      if (!("timeOfIncident" in sortStage)) sortStage.timeOfIncident = -1;
      sortStage._id = -1;

      // Calculate both totals over the complete filtered vehicle set. This
      // aggregation intentionally runs before $skip/$limit so the custody
      // count remains the same on every page.
      const [summaryResult, logs] = await Promise.all([
        Incident.aggregate([
          ...basePipeline,
          {
            $group: {
              _id: null,
              totalCount: { $sum: 1 },
              inCustodyCount: { $sum: { $cond: ["$custody", 1, 0] } },
            },
          },
        ]),
        Incident.aggregate([
          ...basePipeline,
          { $sort: sortStage },
          { $skip: parseInt(skip) },
          { $limit: parseInt(limit) },
        ]),
      ]);

      // The checkout action validates against all authorized crossings, even
      // when the report itself is limited to a date, NVR, or camera.
      if (String(req.query?.includeCurrentCustody) === "true" && logs.length) {
        const hasCrossingFilters = activeWindow || match.nvrId || req.query?.channelId || req.query?.channelIds || match.severity;
        const currentGroups = hasCrossingFilters
          ? await this._getCurrentVehicleGroups(req, logs.map(row => row.vehicleKey))
          : null;
        const now = new Date();
        for (const row of logs) {
          const current = currentGroups ? currentGroups.get(row.vehicleKey) : row;
          row.currentCustody = IncidentsService.isVehicleInCustody(current);
          row.canCheckout = row.currentCustody
            && +current.lastCheckInAt === +row.lastCheckInAt
            && (current.latest?.timeOfIncident ?? row.lastEventAt) <= now;
        }
      }

      return res.status(200).json(
        Response.userSuccessResp("vehicleCheckInOut logs fetched successfully", {
          totalCount: summaryResult[0]?.totalCount || 0,
          inCustodyCount: summaryResult[0]?.inCustodyCount || 0,
          data: logs,
        }),
      );
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch vehicle check-in/out logs", 500));
    }
  }

  /**
   * Every crossing for one vehicle -- the sub-rows behind an expanded row.
   *
   * Takes the same `vehicleKey` the list returns rather than a raw plate, so an
   * unreadable-plate row expands to exactly its own single event instead of
   * matching every other unreadable plate on the page.
   */
  async manualVehicleCheckout(req, res, next) {
    try {
      const user = req.verified?.userData;
      if (!user?.user_id) return res.status(401).json(Response.userFailResp("Authentication required", "Unauthorized"));
      if (user.memberId) {
        const logs = req.verified?.permissionConfig?.[0]?.permissionConfig?.logs;
        const canEdit = logs?.vehicleCheckInOutLogs?.edit ?? logs?.carLogs?.edit ?? logs?.global?.edit ?? logs?.edit ?? false;
        if (!canEdit || !Array.isArray(req.verified?.authorizedChannel?.channels)) {
          return res.status(403).json(Response.accessDeniedResp("You do not have permission to manually check out vehicles"));
        }
      }
      const { vehicles, reason = "" } = req.body || {};
      if (!Array.isArray(vehicles) || !vehicles.length || vehicles.length > 100
        || typeof reason !== "string" || reason.trim().length > 500
        || vehicles.some(item => !item || typeof item.vehicleKey !== "string" || !item.vehicleKey.trim()
          || item.vehicleKey.length > 120 || !item.lastCheckInAt || !Number.isFinite(Date.parse(item.lastCheckInAt)))
        || new Set(vehicles.map(item => item.vehicleKey)).size !== vehicles.length) {
        return res.status(400).json(Response.validationFailResp("Provide 1–100 distinct vehicles with their latest check-in time and a reason of up to 500 characters", "Validation failed"));
      }
      // Ignore UI date/search filters: custody must be checked against all history.
      const now = new Date();
      const byKey = await this._getCurrentVehicleGroups(req, vehicles.map(item => item.vehicleKey));
      const results = [];
      for (const item of vehicles) {
        const group = byKey.get(item.vehicleKey);
        const arrival = group?.lastCheckInAt;
        if (!IncidentsService.isVehicleInCustody(group)) {
          results.push({ vehicleKey: item.vehicleKey, status: "skipped", message: "No longer in custody or unavailable" });
          continue;
        }
        if (+arrival !== Date.parse(item.lastCheckInAt) || +group.latest.timeOfIncident > +now) {
          results.push({ vehicleKey: item.vehicleKey, status: "skipped", message: "Vehicle history changed; refresh and try again" });
          continue;
        }
        const source = group.latest;
        // The same arrival always produces the same ID. Concurrent clicks and
        // retries cannot append duplicate manual departures (uses Mongo's _id index).
        const id = new mongoose.Types.ObjectId(createHash("sha256").update(`manual-checkout:${user.user_id}:${source._id}`).digest("hex").slice(0, 24));
        const event = {
          userId: String(user.user_id), nvrId: source.nvrId, channelId: source.channelId,
          cameraId: source.cameraId, liveDemoData: source.liveDemoData,
          incidentName: "Manual Vehicle Check-Out", description: reason.trim() || "Vehicle manually marked as checked out",
          timeOfIncident: now, checkin: false, severity: "info", triggerNotification: false,
          vehicleNumber: source.vehicleNumber, model_name: source.model_name,
          color: source.color, company: source.company, year: source.year, zone: source.zone,
          manualVehicleKey: item.vehicleKey, manualCheckoutOf: source._id,
          manualCheckout: { by: String(user.memberId || user.user_id), email: user.user_email || "", reason: reason.trim(), at: now },
        };
        try {
          await VehicleCheckInOutIncident.updateOne({ _id: id }, { $setOnInsert: event }, { upsert: true, runValidators: true });
          results.push({ vehicleKey: item.vehicleKey, status: "checked-out" });
        } catch (error) {
          if (error.code !== 11000) throw error;
          results.push({ vehicleKey: item.vehicleKey, status: "skipped", message: "Already manually checked out" });
        }
      }
      return res.status(200).json(Response.userSuccessResp("Manual check-out processed", { results }));
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to manually check out vehicles. Refresh before retrying.", 500));
    }
  }

  async getVehicleCheckInOutHistory(req, res, next) {
    try {
      const data = req?.verified?.userData;
      if (!data?.user_id) {
        return res.send(
          Response.userFailResp("User authentication failed.", "Unauthorized"),
        );
      }

      const vehicleKey = String(req.query?.vehicleKey ?? req.body?.vehicleKey ?? "").trim();
      if (!vehicleKey) {
        return res
          .status(400)
          .json(Response.validationFailResp("vehicleKey is required", "Validation failed"));
      }

      const match = this._vehicleCheckInOutMatch(req);

      // An unknown-plate key addresses one incident directly; a real plate
      // addresses every crossing that read the same plate.
      if (vehicleKey.startsWith("__unknown__:")) {
        const id = vehicleKey.slice("__unknown__:".length);
        if (!mongoose.Types.ObjectId.isValid(id)) {
          return res
            .status(400)
            .json(Response.validationFailResp("Invalid vehicleKey", "Validation failed"));
        }
        match.$or = [{ _id: new mongoose.Types.ObjectId(id) }, { manualVehicleKey: vehicleKey }];
      } else {
        const escaped = vehicleKey.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        match.vehicleNumber = { $regex: `^${escaped}$`, $options: "i" };
      }

      const pipeline = [
        { $match: match },
        ...VEHICLE_LOG_LOOKUP_STAGES,
        { $sort: { timeOfIncident: -1, _id: -1 } },
      ];

      const [countResult, logs] = await Promise.all([
        Incident.aggregate([...pipeline, { $count: "totalCount" }]),
        Incident.aggregate(pipeline),
      ]);

      return res.status(200).json(
        Response.userSuccessResp("vehicleCheckInOut history fetched successfully", {
          totalCount: countResult[0]?.totalCount || 0,
          vehicleKey,
          data: logs,
        }),
      );
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch vehicle check-in/out history", 500));
    }
  }

  /**
   * The distinct set of vehicle numbers seen in the Vehicle Check-In / Check-Out
   * incidents -- the option list behind the plate filter on that page.
   *
   * Deliberately separate from the Car Model Detection numbers endpoint: this
   * page is driven by `vehicleCheckInOut` incidents, so a plate that only ever
   * appeared in a car-model detection must not show here, and vice versa.
   *
   * Scoped to the user's own incidents (same as the other numbers endpoints),
   * with optional date / NVR / channel narrowing from the query. Unreadable
   * plates ("", "--", "N/A") are dropped -- not a vehicle number anyone can pick.
   */
  async getVehicleCheckInOutNumbers(req, res, next) {
    try {
      const data = req?.verified?.userData;
      if (!data?.user_id) {
        return res.send(
          Response.userFailResp("User authentication failed.", "Unauthorized"),
        );
      }

      const { search, startDate, endDate, nvrId, nvrIds, channelId, channelIds } =
        req.query || {};

      const toObjectIds = (value) =>
        (value ? String(value).split(",") : [])
          .map((x) => x.trim())
          .filter((x) => mongoose.Types.ObjectId.isValid(x))
          .map((x) => new mongoose.Types.ObjectId(x));

      const match = {
        userId: data.user_id.toString(),
        incidentType: "vehicleCheckInOut",
        vehicleNumber: { $nin: [null, "", "--", "N/A"] },
      };

      if (startDate && endDate) {
        match.timeOfIncident = {
          $gte: momentTZ.tz(startDate, getRequestTimezone(req)).startOf("day").toDate(),
          $lte: momentTZ.tz(endDate, getRequestTimezone(req)).endOf("day").toDate(),
        };
      }

      const nvrFilter = toObjectIds(nvrId || nvrIds);
      if (nvrFilter.length) match.nvrId = { $in: nvrFilter };

      const channelFilter = toObjectIds(channelId || channelIds);
      if (channelFilter.length) match.channelId = { $in: channelFilter };

      const pipeline = [
        { $match: match },
        {
          $group: {
            _id: {
              $toUpper: { $trim: { input: { $ifNull: ["$vehicleNumber", ""] } } },
            },
            count: { $sum: 1 },
          },
        },
        // _id is already upper-cased by the $group above.
        { $match: { _id: { $nin: ["", "--", "N/A"] } } },
      ];

      if (search && String(search).trim()) {
        pipeline.push({
          $match: {
            _id: {
              $regex: String(search).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
              $options: "i",
            },
          },
        });
      }

      pipeline.push({ $sort: { _id: 1 } });

      const rows = await Incident.aggregate(pipeline);

      const vehicleNumbers = rows.map((r) => r._id);
      const vehicleNumberCounts = {};
      rows.forEach((r) => {
        vehicleNumberCounts[r._id] = r.count;
      });

      return res.status(200).json(
        Response.userSuccessResp(
          "vehicleCheckInOut vehicle numbers fetched successfully",
          {
            totalCount: vehicleNumbers.length,
            vehicleNumbers,
            vehicleNumberCounts,
            vehicleNumbersWithCounts: rows.map((r) => ({
              vehicleNumber: r._id,
              count: r.count,
            })),
          },
        ),
      );
    } catch (error) {
      logger.error(error);
      next(
        new AppError("Failed to fetch vehicle check-in/out vehicle numbers", 500),
      );
    }
  }

  async updateCarModelDetectionDetails(req, res, next) {
    try {
      const data = req?.verified?.userData;
      if (!data?.user_id) {
        return res
          .status(401)
          .json(Response.accessDeniedResp("User authentication failed.", "Unauthorized"));
      }

      const { id: incidentId } = req.params;
      if (!mongoose.Types.ObjectId.isValid(incidentId)) {
        return res
          .status(400)
          .json(Response.validationFailResp("Invalid incident id", "Validation failed"));
      }

      const { model_name, company, year } = req.body || {};
      const updates = {};

      if (model_name !== undefined) {
        const normalizedModel = normalizeHondaModel(model_name);
        if (!normalizedModel) {
          return res
            .status(400)
            .json(Response.validationFailResp("Invalid model name", "Validation failed"));
        }
        updates.model_name = normalizedModel;
      }

      if (company !== undefined) {
        const normalizedMake = String(company || "").trim();
        updates.company = normalizedMake || null;
      }

      if (year !== undefined) {
        const normalizedYear = toModelYear(year);
        if (!normalizedYear || normalizedYear < 1900 || normalizedYear > 2100) {
          return res
            .status(400)
            .json(Response.validationFailResp("Invalid year", "Validation failed"));
        }
        updates.year = normalizedYear;
      }

      if (Object.keys(updates).length === 0) {
        return res
          .status(400)
          .json(Response.validationFailResp("No editable fields provided", "Validation failed"));
      }

      let adminId = data.adminId;
      if (!adminId) {
        const admin = await adminModel
          .findOne({ user_id: data.user_id.toString() })
          .select("_id")
          .lean();
        adminId = admin?._id?.toString();
      }

      if (!adminId) {
        return res
          .status(400)
          .json(Response.validationFailResp("Missing admin id", "Validation failed"));
      }

      const existingIncident = await CarModelDetectionIncident.findOne(
        {
          _id: incidentId,
          userId: data.user_id.toString(),
          incidentType: "carModelDetection",
        },
      );

      if (!existingIncident) {
        return res
          .status(404)
          .json(Response.notFoundResp("Car model detection incident not found"));
      }

      const imageUrl = carModelCatalogImageUrl(existingIncident.Image);
      if (!imageUrl) {
        return res
          .status(400)
          .json(Response.validationFailResp("Missing image url", "Validation failed"));
      }

      const catalogModelName =
        updates.model_name ||
        normalizeHondaModel(existingIncident.model_name) ||
        String(existingIncident.model_name || "").trim();

      if (!catalogModelName) {
        return res
          .status(400)
          .json(Response.validationFailResp("Missing catalog model name", "Validation failed"));
      }

      const catalogUrl = `${carModelCatalogBaseUrl()}/car-model-catalog/references`;
      let catalogSync = { success: true, response: null, error: null };
      try {
        const imageResponse = await axios.get(imageUrl, {
          responseType: "arraybuffer",
          timeout: 15000,
        });
        const contentType = imageResponse.headers?.["content-type"] || "image/jpeg";
        const imagePath = new URL(imageUrl).pathname;
        const imageName = path.basename(imagePath) || `${incidentId}.jpg`;

        const catalogFormData = new FormData();
        catalogFormData.append("admin_id", adminId.toString());
        catalogFormData.append("catalog_id", "honda_car_models");
        catalogFormData.append("model_name", catalogModelName);
        catalogFormData.append(
          "image",
          new Blob([Buffer.from(imageResponse.data)], { type: contentType }),
          imageName,
        );

        const catalogResponse = await axios.post(
          catalogUrl,
          catalogFormData,
          {
            headers: { accept: "application/json" },
            timeout: 15000,
          },
        );
        catalogSync.response = catalogResponse.data;
      } catch (syncError) {
        const syncMessage =
          syncError?.response?.data?.message ||
          syncError?.response?.data?.detail ||
          syncError?.message ||
          "Catalog sync failed";
        const syncStatus = syncError?.response?.status || null;
        const syncData = syncError?.response?.data || null;
        logger.error("[CAR_MODEL_CATALOG_SYNC_ERROR]", {
          incidentId,
          catalogUrl,
          status: syncStatus,
          payload: {
            admin_id: adminId.toString(),
            catalog_id: "honda_car_models",
            image_url: imageUrl,
            model_name: catalogModelName,
          },
          response: syncData,
          error: syncMessage,
        });
        const responseStatus = syncStatus || 502;
        return res.status(responseStatus).json({
          statusCode: responseStatus,
          body: {
            status: "failed",
            message: syncData?.detail?.message || syncData?.message || syncMessage,
            error: syncData || { detail: syncMessage },
          },
        });
      }

      const updatedIncident = await CarModelDetectionIncident.findOneAndUpdate(
        {
          _id: incidentId,
          userId: data.user_id.toString(),
          incidentType: "carModelDetection",
        },
        { $set: updates },
        { new: true, runValidators: true },
      );

      if (!updatedIncident) {
        return res
          .status(404)
          .json(Response.notFoundResp("Car model detection incident not found"));
      }

      return res.status(200).json(
        Response.userSuccessResp("Car model details updated successfully", {
          Incident: updatedIncident,
          catalogPayload: {
            admin_id: adminId.toString(),
            catalog_id: "honda_car_models",
            image_url: imageUrl,
            model_name: catalogModelName,
          },
          catalogSync,
        }),
      );
    } catch (error) {
      logger.error("[UPDATE_CAR_MODEL_DETAILS_ERROR]", {
        incidentId: req.params?.id,
        errorMessage: error.message,
        errorStack: error.stack,
      });
      next(new AppError("Failed to update car model details", 500));
    }
  }

  async getCarModelVehicleNumbers(req, res, next) {
    try {
      const data = req?.verified?.userData;
      if (!data?.user_id) {
        return res.send(
          Response.userFailResp("User authentication failed.", "Unauthorized"),
        );
      }

      const distinctValues = await CarModelDetectionIncident.distinct(
        "vehicleNumber",
        {
          userId: data.user_id.toString(),
          incidentType: "carModelDetection",
          vehicleNumber: { $type: "string", $nin: [""] },
        },
      );

      // Treat formatting-only differences as the same vehicle number and
      // return a deterministic representation regardless of distinct order.
      const seen = new Set();
      const vehicleNumbers = distinctValues
        .map((value) => value.trim().toUpperCase())
        .filter((value) => {
          if (!value) return false;
          if (seen.has(value)) return false;
          seen.add(value);
          return true;
        })
        .sort((left, right) => left.localeCompare(right));

      const countAgg = await CarModelDetectionIncident.aggregate([
        {
          $match: {
            userId: data.user_id.toString(),
            incidentType: "carModelDetection",
            vehicleNumber: { $type: "string", $nin: [""] },
          },
        },
        {
          $group: {
            _id: "$vehicleNumber",
            count: { $sum: 1 },
          },
        },
      ]);
      const vehicleNumberCounts = {};
      countAgg.forEach((item) => {
        if (item._id) {
          const key = item._id.trim().toUpperCase();
          vehicleNumberCounts[key] = (vehicleNumberCounts[key] || 0) + item.count;
        }
      });

      return res.status(200).json(
        Response.userSuccessResp(
          "Car model vehicle numbers fetched successfully",
          {
            totalCount: vehicleNumbers.length,
            vehicleNumbers,
            vehicleNumberCounts,
            vehicleNumbersWithCounts: vehicleNumbers.map((vn) => ({
              vehicleNumber: vn,
              count: vehicleNumberCounts[vn] || 0,
            })),
          },
        ),
      );
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch car model vehicle numbers", 500));
    }
  }

  async getVehicleNumbers(req, res, next) {
    try {
      const data = req?.verified?.userData;
      if (!data?.user_id) {
        return res.send(
          Response.userFailResp("User authentication failed.", "Unauthorized"),
        );
      }

      const vehicleNumbers = await CarModelDetectionIncident.distinct(
        "vehicleNumber",
        {
          userId: data.user_id.toString(),
          incidentType: "carModelDetection",
          vehicleNumber: { $nin: [null, ""] },
        },
      );

      const countAgg = await CarModelDetectionIncident.aggregate([
        {
          $match: {
            userId: data.user_id.toString(),
            incidentType: "carModelDetection",
            vehicleNumber: { $nin: [null, ""] },
          },
        },
        {
          $group: {
            _id: "$vehicleNumber",
            count: { $sum: 1 },
          },
        },
      ]);
      const vehicleNumberCounts = {};
      countAgg.forEach((item) => {
        if (item._id) {
          const key = item._id.trim().toUpperCase();
          vehicleNumberCounts[key] = (vehicleNumberCounts[key] || 0) + item.count;
        }
      });

      return res.status(200).json(
        Response.userSuccessResp("Vehicle numbers fetched successfully", {
          totalCount: vehicleNumbers.length,
          vehicleNumbers,
          vehicleNumberCounts,
          vehicleNumbersWithCounts: vehicleNumbers.map((vn) => ({
            vehicleNumber: String(vn).trim().toUpperCase(),
            count: vehicleNumberCounts[String(vn).trim().toUpperCase()] || 0,
          })),
        }),
      );
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch vehicle numbers", 500));
    }
  }

  async getConveyorDetectionLogs(req, res, next) {
    try {
      const { status } = req.query;
      const extraMatch = {};
      if (status && ["ON", "OFF"].includes(status.toUpperCase())) {
        extraMatch.currentStatus = status.toUpperCase();
      }
      return await this._fetchIncidentLogs({
        req,
        res,
        incidentType: "conveyorDetection",
        extraMatch,
      });
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch conveyor detection logs", 500));
    }
  }

  async getCrusherDetectionLogs(req, res, next) {
    try {
      const { status } = req.query;
      const extraMatch = {};
      if (status && ["ON", "OFF"].includes(status.toUpperCase())) {
        extraMatch.currentStatus = status.toUpperCase();
      }
      return await this._fetchIncidentLogs({
        req,
        res,
        incidentType: "crusherDetection",
        extraMatch,
      });
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch crusher detection logs", 500));
    }
  }

  async getWaterSpillageDetectionLogs(req, res, next) {
    try {
      const { status } = req.query;
      const extraMatch = {};
      if (status && ["DETECTED", "CLEAR"].includes(status.toUpperCase())) {
        extraMatch.currentStatus = status.toUpperCase();
      }
      return await this._fetchIncidentLogs({
        req,
        res,
        incidentType: "waterSpillageDetection",
        extraMatch,
      });
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch water spillage detection logs", 500));
    }
  }

  async getFireSmokeDetectionLogs(req, res, next) {
    try {
      return await this._fetchIncidentLogs({
        req,
        res,
        incidentType: "fireSmokeDetection",
      });
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch fire and smoke detection logs", 500));
    }
  }

  async getPersonFallSickDetectionLogs(req, res, next) {
    try {
      return await this._fetchIncidentLogs({
        req,
        res,
        incidentType: "personFallSickDetection",
      });
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch person fall/sick detection logs", 500));
    }
  }

  async _getIndustrialDetectionLogs(req, res, next, incidentType) {
    try {
      return await this._fetchIncidentLogs({
        req,
        res,
        incidentType,
        searchNumberFields: ["count", "alertThreshold"],
        postLookupSearch: true,
      });
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch industrial detection logs", 500));
    }
  }

  async getPitBarricadeDetectionLogs(req, res, next) {
    try {
      const user = req.verified?.userData;
      const allowed = await getAllowedDetectionTypes({ adminId: user?.adminId, userId: user?.user_id });
      if (!allowed.has(PIT_BARRICADE_SETTING)) {
        return res.status(403).json(Response.accessDeniedResp("Pit Barricade Detection is not enabled for your account"));
      }
      const logs = req.verified?.permissionConfig?.[0]?.permissionConfig?.logs;
      if (user?.memberId && !(logs?.pitBarricadeLogs?.view ?? logs?.global?.view ?? logs?.view ?? false)) {
        return res.status(403).json(Response.accessDeniedResp("You do not have permission to view Pit Barricade Detection logs"));
      }
      return this._getIndustrialDetectionLogs(req, res, next, PIT_BARRICADE_INCIDENT);
    } catch (error) {
      next(error);
    }
  }

  async getWorkingAtHeightDetectionLogs(req, res, next) {
    return this._getIndustrialDetectionLogs(req, res, next, "workingAtHeightDetection");
  }

  async getOilLeakageDetectionLogs(req, res, next) {
    return this._getIndustrialDetectionLogs(req, res, next, "oilLeakageDetection");
  }

  async getEquipmentOilLeakageDetectionLogs(req, res, next) {
    return this._getIndustrialDetectionLogs(req, res, next, "equipmentOilLeakageDetection");
  }

  async getVehicleFuelOilLeakageDetectionLogs(req, res, next) {
    return this._getIndustrialDetectionLogs(req, res, next, "vehicleFuelOilLeakageDetection");
  }

  async getUnauthorizedParkingDetectionLogs(req, res, next) {
    return this._getIndustrialDetectionLogs(req, res, next, "unauthorizedParkingDetection");
  }

  async getGunnyBagsMaterialsWrongLocationDetectionLogs(req, res, next) {
    return this._getIndustrialDetectionLogs(
      req,
      res,
      next,
      "gunnyBagsMaterialsWrongLocationDetection",
    );
  }

  async getSandDustWasteScrapDisposalDetectionLogs(req, res, next) {
    return this._getIndustrialDetectionLogs(
      req,
      res,
      next,
      "sandDustWasteScrapDisposalDetection",
    );
  }

  async getUnauthorizedAnimalEntryDetectionLogs(req, res, next) {
    return this._getIndustrialDetectionLogs(
      req,
      res,
      next,
      "unauthorizedAnimalEntryDetection",
    );
  }

  async getSpillsDirtyMessyAreasDetectionLogs(req, res, next) {
    return this._getIndustrialDetectionLogs(
      req,
      res,
      next,
      "spillsDirtyMessyAreasDetection",
    );
  }

  async getHygieneSanitationFoodSafetyDetectionLogs(req, res, next) {
    try {
      const category = req.query?.hygieneCategory;
      const categories = typeof category === 'string' ? [...new Set(category.split(',').map(value => value.trim()).filter(Boolean))] : [];
      const severity = req.query?.severity;
      const levels = typeof severity === 'string' ? severity.split(',').map(value => value.trim()).filter(Boolean) : [];
      if ((severity && typeof severity !== 'string') || levels.some(value => !['low', 'moderate', 'high'].includes(value))) return res.status(400).send(Response.validationFailResp('Invalid severity', 'Validation Failed!'));
      if ((category && typeof category !== 'string') || categories.some(value => !HYGIENE_CATEGORIES.includes(value))) {
        return res.status(400).send(Response.validationFailResp('Invalid hygiene category', 'Validation Failed!'));
      }
      return await this._fetchIncidentLogs({
        req: { ...req, query: { ...req.query, severity: undefined } }, res, incidentType: 'hygieneSanitationFoodSafetyDetection',
        extraMatch: { ...(categories.length ? { 'violations.category': { $in: categories } } : {}), ...(levels.length ? { severity: { $in: levels } } : {}) },
        searchNumberFields: ['violationCount'], postLookupSearch: true,
      });
    } catch (error) { next(error); }
  }

  async getLightingVisibilitySiteConditionsDetectionLogs(req, res, next) {
    try {
      const category = req.query?.lightingCategory;
      const categories = typeof category === 'string' ? [...new Set(category.split(',').map(value => value.trim()).filter(Boolean))] : [];
      if ((category !== undefined && typeof category !== 'string') || categories.some(value => !['lowVisibility', 'roadSurfaceDamage', 'weatherSiteHazard'].includes(value))) {
        return res.status(400).send(Response.validationFailResp('Invalid lighting category', 'Validation Failed!'));
      }
      return await this._fetchIncidentLogs({
        req,
        res,
        incidentType: "lightingVisibilitySiteConditionsDetection",
        extraMatch: categories.length ? { "violations.category": { $in: categories } } : {},
        searchFields: ["conceptGroup", "zone", "selectedCategories", "violations.category", "violations.categoryName", "violations.description"],
        searchNumberFields: ["violationCount", "alertThreshold", "violations.confidence"],
        postLookupSearch: true,
      });
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch lighting / visibility / site conditions logs", 500));
    }
  }

  async getBoxPackingDetectionLogs(req, res, next) {
    try {
      const user = req.verified?.userData;
      const allowed = await getAllowedDetectionTypes({ adminId: user?.adminId, userId: user?.user_id });
      if (!allowed.has('boxPackingDetectionSettings')) return res.status(403).json(Response.accessDeniedResp('Box Packing Detection is not enabled for your account'));
      if (user?.memberId) {
        const logs = req.verified?.permissionConfig?.[0]?.permissionConfig?.logs;
        if (!(logs?.boxPackingLogs?.view || logs?.global?.view || logs?.view)) return res.status(403).json(Response.accessDeniedResp('You do not have permission to view Box Packing Logs'));
      }
      const status = String(req.query.status || '').toLowerCase();
      const extraMatch = {};
      if (status === 'completed') extraMatch.resolved = true;
      if (status === 'review') extraMatch.resolved = { $ne: true };
      // An admin may have an empty authorised-camera array. The shared query
      // interprets that as "$in: []", which incorrectly removes every row.
      // Keep restrictions in place for members, while admins see their tenant.
      const request = !user?.memberId && Array.isArray(req.verified?.authorizedChannel?.channels) && !req.verified.authorizedChannel.channels.length
        ? { ...req, verified: { ...req.verified, authorizedChannel: undefined } }
        : req;
      return await this._fetchIncidentLogs({
        req: request, res, incidentType: 'boxPackingDetection', extraMatch, postLookupSearch: true, includeBoxStatusCounts: true,
        searchFields: ['boxId', 'completedBy', 'zones.zone', 'endTimeSource', 'detectedVia', 'confirmationReason'],
      });
    } catch (error) {
      logger.error(error);
      next(new AppError('Failed to fetch box packing logs', 500));
    }
  }

  async getLoadingUnloadingStockCountingLogs(req, res, next) {
    try {
      const data = req?.verified?.userData;
      if (!data?.user_id) {
        return res.send(
          Response.userFailResp("User authentication failed.", "Unauthorized"),
        );
      }

      const {
        skip = 0,
        limit = 10,
        startDate,
        endDate,
        nvrId,
        nvrIds,
        channelId,
        channelIds,
        severity,
        vehicleNumber,
        boxType,
        direction,
        incidentMode,
        search,
        sortField,
        sortOrder,
      } = req.query || {};
      const toArray = (value) =>
        value ? String(value).split(",").map((item) => item.trim()).filter(Boolean) : [];

      const stockDirection = String(direction || '').trim().toLowerCase();
      if (stockDirection && !['all', 'loading', 'unloading'].includes(stockDirection)) {
        return res.status(400).json({ error: 'direction must be all, loading or unloading' });
      }
      const stockModeFilter = stockIncidentModeFilter(incidentMode);
      if (!stockModeFilter) {
        return res.status(400).json(Response.userFailResp("Invalid stock incident mode."));
      }

      const match = {
        userId: data.user_id.toString(),
        incidentType: STOCK_INCIDENT_TYPE,
        ...stockModeFilter,
      };
      if (startDate && endDate) {
        match.timeOfIncident = {
          $gte: momentTZ.tz(startDate, getRequestTimezone(req)).startOf("day").toDate(),
          $lte: momentTZ.tz(endDate, getRequestTimezone(req)).endOf("day").toDate(),
        };
      }

      const nvrFilter = nvrId ? [nvrId] : toArray(nvrIds);
      if (nvrFilter.length) {
        match.nvrId = {
          $in: nvrFilter.map((id) => new mongoose.Types.ObjectId(id)),
        };
      }

      const requestedChannels = channelId ? [channelId] : toArray(channelIds);
      const authorizedChannels = req?.verified?.authorizedChannel?.channels;
      let effectiveChannelIds = null;
      if (requestedChannels.length && Array.isArray(authorizedChannels)) {
        const authorizedSet = new Set(authorizedChannels.map((id) => id.toString()));
        effectiveChannelIds = requestedChannels.filter((id) => authorizedSet.has(id));
      } else if (requestedChannels.length) {
        effectiveChannelIds = requestedChannels;
      } else if (Array.isArray(authorizedChannels)) {
        effectiveChannelIds = authorizedChannels.map((id) => id.toString());
      }
      if (Array.isArray(effectiveChannelIds)) {
        match.channelId = {
          $in: effectiveChannelIds.map((id) => new mongoose.Types.ObjectId(id)),
        };
      }
      if (severity) match.severity = severity;
      if (boxType && String(boxType).trim()) {
        match.boxType = {
          $regex: `^\\s*${escapeRegex(String(boxType).trim())}\\s*$`,
          $options: "i",
        };
      }
      if (vehicleNumber && String(vehicleNumber).trim()) {
        const escapedVehicle = escapeRegex(String(vehicleNumber).trim());
        match.vehicleNumber = {
          $regex: `^\\s*${escapedVehicle}\\s*$`,
          $options: "i",
        };
      }

      // One result row represents one vehicle across the selected filters/date
      // range. Events with no readable plate deliberately remain separate so
      // unrelated unknown vehicles are never merged into one stock total.
      const pipeline = [
        { $match: match },
        ...VEHICLE_LOG_LOOKUP_STAGES,
        ...stockNormalizationStages(getRequestTimezone(req)),
        { $set: {
          _stockVehicleNumber: { $cond: [{ $eq: ["$_vehicle", "UNKNOWN"] }, "", "$_vehicle"] },
          _stockDirection: "$_direction",
          _stockBoxCount: "$_boxCount",
        } },
        ...(stockDirection && stockDirection !== 'all' ? [{ $match: { _stockDirection: stockDirection } }] : []),
        {
          $addFields: {
            _stockGroupKey: {
              $cond: [
                { $gt: [{ $strLenCP: "$_stockVehicleNumber" }, 0] },
                "$_stockVehicleNumber",
                { $concat: ["UNREADABLE:", { $toString: "$_id" }] },
              ],
            },
          },
        },
        { $sort: { timeOfIncident: -1, _id: -1 } },
        {
          $group: {
            _id: "$_stockGroupKey",
            latestIncidentId: { $first: "$_id" },
            schemaVersion: { $first: "$schemaVersion" },
            eventId: { $first: "$eventId" },
            eventIds: { $addToSet: "$eventId" },
            vehicleSessionId: { $first: "$vehicleSessionId" },
            vehicleSessionIds: { $addToSet: "$vehicleSessionId" },
            vehicleNumber: { $first: "$_stockVehicleNumber" },
            incidentType: { $first: "$incidentType" },
            incidentName: { $first: "$incidentName" },
            incidentMode: { $first: "$incidentMode" },
            stackLimit: { $first: "$stackLimit" },
            overloadStatus: { $first: "$overloadStatus" },
            description: { $first: "$description" },
            zone: { $first: "$zone" },
            severity: { $first: "$severity" },
            videoLink: { $first: "$videoLink" },
            images: { $push: "$Image" },
            cameraId: { $first: "$cameraId" },
            nvrId: { $first: "$nvrId" },
            channelId: { $first: "$channelId" },
            userId: { $first: "$userId" },
            adminId: { $first: "$adminId" },
            nvrData: { $first: "$nvrData" },
            channelData: { $first: "$channelData" },
            nvrNames: { $addToSet: "$nvrData.nvrName" },
            channelNames: { $addToSet: "$channelData.name" },
            timeOfIncident: { $first: "$timeOfIncident" },
            directions: { $addToSet: "$_stockDirection" },
            lineCrossingDirections: { $addToSet: "$lineCrossingDirection" },
            boxTypes: { $addToSet: "$boxType" },
            events: {
              $push: {
                _id: "$_id",
                eventId: "$eventId",
                incidentMode: "$incidentMode",
                stackLimit: "$stackLimit",
                overloadStatus: "$overloadStatus",
                direction: "$_stockDirection",
                lineCrossingDirection: "$lineCrossingDirection",
                boxType: "$boxType",
                boxCount: "$_stockBoxCount",
                brownCount: "$brownCount",
                whiteCount: "$whiteCount",
                otherCount: "$otherCount",
                Image: "$Image",
                timeOfIncident: "$timeOfIncident",
                zone: "$zone",
                description: "$description",
                nvrName: "$nvrData.nvrName",
                channelName: {
                  $ifNull: ["$channelData.customName", "$channelData.name"],
                },
              },
            },
            boxCount: { $sum: "$_stockBoxCount" },
            loadedBoxCount: {
              $sum: { $cond: [{ $eq: ["$_stockDirection", "loading"] }, "$_stockBoxCount", 0] },
            },
            unloadedBoxCount: {
              $sum: { $cond: [{ $eq: ["$_stockDirection", "unloading"] }, "$_stockBoxCount", 0] },
            },
            eventCount: { $sum: 1 },
            brownCount: { $sum: "$brownCount" },
            whiteCount: { $sum: "$whiteCount" },
            otherCount: { $sum: "$otherCount" },
            // 1 only when every event carries the colour split; otherwise the
            // sums would not add up to boxCount, so the row shows boxTypes.
            colourCounted: { $min: { $cond: [{ $isNumber: "$brownCount" }, 1, 0] } },
            countMethod: { $first: "$countMethod" },
            defaultCountApplied: {
              $max: { $cond: [{ $eq: ["$defaultCountApplied", true] }, 1, 0] },
            },
            truckPresent: {
              $max: { $cond: [{ $eq: ["$truckPresent", true] }, 1, 0] },
            },
            triggerNotification: {
              $max: { $cond: [{ $eq: ["$triggerNotification", true] }, 1, 0] },
            },
            resolved: { $min: { $cond: [{ $eq: ["$resolved", true] }, 1, 0] } },
          },
        },
        {
          $set: {
            Image: {
              $arrayElemAt: [
                {
                  $filter: {
                    input: "$images",
                    as: "image",
                    cond: {
                      $and: [
                        { $ne: ["$$image", null] },
                        { $ne: ["$$image", ""] },
                      ],
                    },
                  },
                },
                0,
              ],
            },
            directions: {
              $filter: {
                input: "$directions",
                as: "direction",
                cond: { $in: ["$$direction", ["loading", "unloading"]] },
              },
            },
            boxTypes: {
              $filter: {
                input: "$boxTypes",
                as: "boxType",
                cond: {
                  $and: [
                    { $ne: ["$$boxType", null] },
                    { $ne: ["$$boxType", ""] },
                  ],
                },
              },
            },
            vehicleSessionIds: {
              $filter: {
                input: "$vehicleSessionIds",
                as: "sessionId",
                cond: {
                  $and: [
                    { $ne: ["$$sessionId", null] },
                    { $ne: ["$$sessionId", ""] },
                  ],
                },
              },
            },
          },
        },
        {
          $set: {
            direction: {
              $cond: [
                { $gt: [{ $size: "$directions" }, 1] },
                "both",
                { $arrayElemAt: ["$directions", 0] },
              ],
            },
            sessionCount: { $size: "$vehicleSessionIds" },
            defaultCountApplied: { $eq: ["$defaultCountApplied", 1] },
            truckPresent: { $eq: ["$truckPresent", 1] },
            colourCounted: { $eq: ["$colourCounted", 1] },
            triggerNotification: { $eq: ["$triggerNotification", 1] },
            resolved: { $eq: ["$resolved", 1] },
          },
        },
        {
          $set: {
            aggregationKey: "$_id",
            _id: "$latestIncidentId",
            count: "$boxCount",
            stockMovement: "$direction",
            createdAt: "$timeOfIncident",
          },
        },
        { $unset: ["images", "latestIncidentId"] },
      ];

      if (search && typeof search === "string" && search.trim()) {
        const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const rx = { $regex: escaped, $options: "i" };
        pipeline.push(
          {
            $set: {
              _searchTime: {
                $dateToString: {
                  date: "$timeOfIncident",
                  format: "%Y-%m-%d %H:%M",
                  timezone: getRequestTimezone(req),
                },
              },
              _searchBoxCount: { $toString: "$boxCount" },
              _searchEventCount: { $toString: "$eventCount" },
            },
          },
          {
            $match: {
              $or: [
                { vehicleNumber: rx },
                { incidentName: rx },
                { description: rx },
                { zone: rx },
                { direction: rx },
                { boxTypes: rx },
                { countMethod: rx },
                { eventIds: rx },
                { vehicleSessionIds: rx },
                { nvrNames: rx },
                { channelNames: rx },
                { _searchTime: rx },
                { _searchBoxCount: rx },
                { _searchEventCount: rx },
              ],
            },
          },
          { $unset: ["_searchTime", "_searchBoxCount", "_searchEventCount"] },
        );
      }

      const stockSortFields = {
        createdAt: "timeOfIncident",
        timeOfIncident: "timeOfIncident",
        vehicleNumber: "vehicleNumber",
        direction: "direction",
        loadedBoxCount: "loadedBoxCount",
        unloadedBoxCount: "unloadedBoxCount",
        boxCount: "boxCount",
        count: "boxCount",
        eventCount: "eventCount",
        severity: "severity",
        incidentName: "incidentName",
        nvrName: "nvrData.nvrName",
        "nvrData.nvrName": "nvrData.nvrName",
        channelName: "channelData.name",
        "channelData.name": "channelData.name",
      };
      const sortPath = stockSortFields[String(sortField || "").trim()] || "timeOfIncident";
      pipeline.push({ $sort: { [sortPath]: sortOrder === "asc" ? 1 : -1, _id: -1 } });

      const parsedSkip = Math.max(0, Number.parseInt(skip, 10) || 0);
      const parsedLimit = Math.min(10000, Math.max(1, Number.parseInt(limit, 10) || 10));
      const [totalsFacet, logs] = await Promise.all([
        Incident.aggregate([
          ...pipeline,
          {
            $facet: {
              count: [{ $count: "totalCount" }],
              summary: [
                {
                  $group: {
                    _id: null,
                    vehicles: { $sum: 1 },
                    loadedBoxes: { $sum: "$loadedBoxCount" },
                    unloadedBoxes: { $sum: "$unloadedBoxCount" },
                    totalBoxes: { $sum: "$boxCount" },
                    events: { $sum: "$eventCount" },
                  },
                },
                { $project: { _id: 0 } },
              ],
            },
          },
        ]),
        Incident.aggregate([...pipeline, { $skip: parsedSkip }, { $limit: parsedLimit }]),
      ]);
      const countResult = totalsFacet[0]?.count || [];
      const summaryResult = totalsFacet[0]?.summary || [];

      return res.status(200).json(
        Response.userSuccessResp(
          "Loading/unloading stock counting logs fetched successfully",
          {
            totalCount: countResult[0]?.totalCount || 0,
            summary: summaryResult[0] || {
              vehicles: 0,
              loadedBoxes: 0,
              unloadedBoxes: 0,
              totalBoxes: 0,
              events: 0,
            },
            data: logs,
          },
        ),
      );
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch loading/unloading stock counting logs", 500));
    }
  }

  async getLoadingUnloadingStockCountingVehicleNumbers(req, res, next) {
    try {
      const data = req?.verified?.userData;
      if (!data?.user_id) {
        return res.send(
          Response.userFailResp("User authentication failed.", "Unauthorized"),
        );
      }

      const { search, startDate, endDate, nvrId, nvrIds, channelId, channelIds } =
        req.query || {};
      const toArray = (value) =>
        value ? String(value).split(",").map((item) => item.trim()).filter(Boolean) : [];
      const toObjectIds = (values) =>
        values
          .filter((id) => mongoose.Types.ObjectId.isValid(id))
          .map((id) => new mongoose.Types.ObjectId(id));

      const match = {
        userId: data.user_id.toString(),
        incidentType: "loadingUnloadingStockCountingDetection",
        vehicleNumber: { $type: "string", $nin: ["", "--", "N/A"] },
      };
      if (startDate && endDate) {
        match.timeOfIncident = {
          $gte: momentTZ.tz(startDate, getRequestTimezone(req)).startOf("day").toDate(),
          $lte: momentTZ.tz(endDate, getRequestTimezone(req)).endOf("day").toDate(),
        };
      }

      const requestedNvrs = toArray(nvrId || nvrIds);
      if (requestedNvrs.length) match.nvrId = { $in: toObjectIds(requestedNvrs) };

      const requestedChannels = toArray(channelId || channelIds);
      const authorizedChannels = req?.verified?.authorizedChannel?.channels;
      let effectiveChannelIds = requestedChannels;
      if (Array.isArray(authorizedChannels)) {
        const authorizedSet = new Set(authorizedChannels.map((id) => id.toString()));
        effectiveChannelIds = requestedChannels.length
          ? requestedChannels.filter((id) => authorizedSet.has(id))
          : [...authorizedSet];
      }
      if (requestedChannels.length || Array.isArray(authorizedChannels)) {
        match.channelId = { $in: toObjectIds(effectiveChannelIds) };
      }

      const pipeline = [
        { $match: match },
        {
          $group: {
            _id: {
              $toUpper: { $trim: { input: { $ifNull: ["$vehicleNumber", ""] } } },
            },
            count: { $sum: 1 },
          },
        },
        { $match: { _id: { $nin: ["", "--", "N/A"] } } },
      ];
      if (search && String(search).trim()) {
        pipeline.push({
          $match: {
            _id: {
              $regex: escapeRegex(String(search).trim()),
              $options: "i",
            },
          },
        });
      }
      pipeline.push({ $sort: { _id: 1 } });

      const rows = await Incident.aggregate(pipeline);
      const vehicleNumbers = rows.map((row) => row._id);
      return res.status(200).json(
        Response.userSuccessResp(
          "Loading/unloading stock vehicle numbers fetched successfully",
          {
            totalCount: vehicleNumbers.length,
            vehicleNumbers,
            vehicleNumberCounts: Object.fromEntries(
              rows.map((row) => [row._id, row.count]),
            ),
          },
        ),
      );
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch loading/unloading stock vehicle numbers", 500));
    }
  }

  async getLoadingUnloadingStockCountingBoxTypes(req, res, next) {
    try {
      const data = req?.verified?.userData;
      if (!data?.user_id) {
        return res.send(
          Response.userFailResp("User authentication failed.", "Unauthorized"),
        );
      }
      const timezone = getRequestTimezone(req);

      const { search, startDate, endDate, nvrId, nvrIds, channelId, channelIds, vehicleNumber } =
        req.query || {};
      const toArray = (value) =>
        value ? String(value).split(",").map((item) => item.trim()).filter(Boolean) : [];
      const toObjectIds = (values) =>
        values
          .filter((id) => mongoose.Types.ObjectId.isValid(id))
          .map((id) => new mongoose.Types.ObjectId(id));
      const match = {
        userId: data.user_id.toString(),
        incidentType: "loadingUnloadingStockCountingDetection",
        boxType: { $type: "string", $nin: [""] },
      };
      if (startDate && endDate) {
        match.timeOfIncident = {
          $gte: momentTZ.tz(startDate, timezone).startOf("day").toDate(),
          $lte: momentTZ.tz(endDate, timezone).endOf("day").toDate(),
        };
      }
      const requestedNvrs = toArray(nvrId || nvrIds);
      if (requestedNvrs.length) match.nvrId = { $in: toObjectIds(requestedNvrs) };
      const requestedChannels = toArray(channelId || channelIds);
      const authorizedChannels = req?.verified?.authorizedChannel?.channels;
      let effectiveChannelIds = requestedChannels;
      if (Array.isArray(authorizedChannels)) {
        const authorizedSet = new Set(authorizedChannels.map((id) => id.toString()));
        effectiveChannelIds = requestedChannels.length
          ? requestedChannels.filter((id) => authorizedSet.has(id))
          : [...authorizedSet];
      }
      if (requestedChannels.length || Array.isArray(authorizedChannels)) {
        match.channelId = { $in: toObjectIds(effectiveChannelIds) };
      }
      if (vehicleNumber && String(vehicleNumber).trim()) {
        match.vehicleNumber = {
          $regex: `^\\s*${escapeRegex(String(vehicleNumber).trim())}\\s*$`,
          $options: "i",
        };
      }

      const pipeline = [
        { $match: match },
        {
          $group: {
            _id: { $toLower: { $trim: { input: "$boxType" } } },
            count: { $sum: 1 },
          },
        },
        { $match: { _id: { $ne: "" } } },
      ];
      if (search && String(search).trim()) {
        pipeline.push({
          $match: { _id: { $regex: escapeRegex(String(search).trim()), $options: "i" } },
        });
      }
      pipeline.push({ $sort: { _id: 1 } });
      const rows = await Incident.aggregate(pipeline);
      return res.status(200).json(
        Response.userSuccessResp("Stock box types fetched successfully", {
          totalCount: rows.length,
          boxTypes: rows.map((row) => row._id),
          boxTypeCounts: Object.fromEntries(rows.map((row) => [row._id, row.count])),
        }),
      );
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch stock box types", 500));
    }
  }

  async getLoadingUnloadingStockCountingAnalytics(req, res, next) {
    try {
      const data = req?.verified?.userData;
      if (!data?.user_id) {
        return res.send(
          Response.userFailResp("User authentication failed.", "Unauthorized"),
        );
      }
      const timezone = getRequestTimezone(req);
      const {
        startDate, endDate, nvrId, nvrIds, channelId, channelIds,
        vehicleNumber, boxType, search,
      } = req.query || {};
      if (Boolean(startDate) !== Boolean(endDate) || (startDate && (
        !momentTZ(startDate, "YYYY-MM-DD", true).isValid() || !momentTZ(endDate, "YYYY-MM-DD", true).isValid() ||
        momentTZ(endDate).isBefore(momentTZ(startDate)) || momentTZ(endDate).diff(momentTZ(startDate), "days") > 3660
      ))) return res.status(400).json({ error: "Select a valid date range of at most 10 years." });
      const toArray = (value) =>
        value ? String(value).split(",").map((item) => item.trim()).filter(Boolean) : [];
      const toObjectIds = (values) =>
        values
          .filter((id) => mongoose.Types.ObjectId.isValid(id))
          .map((id) => new mongoose.Types.ObjectId(id));
      const match = {
        userId: data.user_id.toString(),
        incidentType: "loadingUnloadingStockCountingDetection",
      };
      if (startDate && endDate) {
        match.timeOfIncident = {
          $gte: momentTZ.tz(startDate, timezone).startOf("day").toDate(),
          $lte: momentTZ.tz(endDate, timezone).endOf("day").toDate(),
        };
      }
      const requestedNvrs = toArray(nvrId || nvrIds);
      if (requestedNvrs.length) match.nvrId = { $in: toObjectIds(requestedNvrs) };
      const requestedChannels = toArray(channelId || channelIds);
      const authorizedChannels = req?.verified?.authorizedChannel?.channels;
      let effectiveChannelIds = requestedChannels;
      if (Array.isArray(authorizedChannels)) {
        const authorizedSet = new Set(authorizedChannels.map((id) => id.toString()));
        effectiveChannelIds = requestedChannels.length
          ? requestedChannels.filter((id) => authorizedSet.has(id))
          : [...authorizedSet];
      }
      if (requestedChannels.length || Array.isArray(authorizedChannels)) {
        match.channelId = { $in: toObjectIds(effectiveChannelIds) };
      }
      if (vehicleNumber && String(vehicleNumber).trim()) {
        match.vehicleNumber = {
          $regex: `^\\s*${escapeRegex(String(vehicleNumber).trim())}\\s*$`,
          $options: "i",
        };
      }
      if (boxType && String(boxType).trim()) {
        match.boxType = {
          $regex: `^\\s*${escapeRegex(String(boxType).trim())}\\s*$`,
          $options: "i",
        };
      }
      if (search && String(search).trim()) {
        const rx = { $regex: escapeRegex(String(search).trim()), $options: "i" };
        match.$or = [
          { vehicleNumber: rx }, { boxType: rx }, { direction: rx },
          { incidentName: rx }, { description: rx }, { zone: rx },
        ];
      }

      const normalization = [{ $match: match }, ...stockNormalizationStages(timezone)];
      if (req.query.mode === "events") {
        const skip = Math.max(0, parseInt(req.query.skip, 10) || 0);
        const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 25));
        const [page] = await Incident.aggregate([...normalization, { $facet: {
          count: [{ $count: "total" }],
          rows: [{ $sort: { timeOfIncident: -1, _id: -1 } }, { $skip: skip }, { $limit: limit }, ...VEHICLE_LOG_LOOKUP_STAGES,
            { $project: { _id: 1, eventId: 1, Image: 1, timeOfIncident: 1, description: 1,
              vehicleNumber: "$_vehicle", direction: "$_direction", boxCount: "$_boxCount", invalidCount: "$_invalidCount",
              boxType: "$_boxType", nvrName: "$nvrData.nvrName",
              channelName: { $ifNull: ["$channelData.customName", "$channelData.name"] } } }],
        } }]);
        return res.status(200).json(Response.userSuccessResp("Stock movements fetched successfully", {
          rows: page?.rows || [], total: page?.count?.[0]?.total || 0, skip, limit, timezone,
        }));
      }
      const result = await Incident.aggregate([...normalization, {
          $facet: {
            summary: [
              {
                $group: {
                  _id: null,
                  totalEvents: { $sum: 1 },
                  invalidCountEvents: { $sum: { $cond: ["$_invalidCount", 1, 0] } },
                  unidentifiedEvents: { $sum: { $cond: [{ $eq: ["$_vehicle", "UNKNOWN"] }, 1, 0] } },
                  unknownDirectionBoxes: { $sum: { $cond: [{ $in: ["$_direction", ["loading", "unloading"]] }, 0, "$_boxCount"] } },
                  unknownDirectionEvents: { $sum: { $cond: [{ $in: ["$_direction", ["loading", "unloading"]] }, 0, 1] } },
                  colourSplitEvents: { $sum: { $cond: ["$_validColourSplit", 1, 0] } },
                  vehicles: { $addToSet: "$_vehicle" },
                  loadedBoxes: { $sum: { $cond: [{ $eq: ["$_direction", "loading"] }, "$_boxCount", 0] } },
                  unloadedBoxes: { $sum: { $cond: [{ $eq: ["$_direction", "unloading"] }, "$_boxCount", 0] } },
                  totalBoxes: { $sum: "$_boxCount" },
                  loadingEvents: { $sum: { $cond: [{ $eq: ["$_direction", "loading"] }, 1, 0] } },
                  unloadingEvents: { $sum: { $cond: [{ $eq: ["$_direction", "unloading"] }, 1, 0] } },
                },
              },
              {
                $project: {
                  _id: 0, totalEvents: 1, loadedBoxes: 1, unloadedBoxes: 1, invalidCountEvents: 1, unidentifiedEvents: 1, unknownDirectionBoxes: 1, unknownDirectionEvents: 1, colourSplitEvents: 1,
                  totalBoxes: 1, loadingEvents: 1, unloadingEvents: 1,
                  totalVehicles: {
                    $size: { $filter: { input: "$vehicles", as: "vehicle", cond: { $ne: ["$$vehicle", "UNKNOWN"] } } },
                  },
                  netFlow: { $subtract: ["$loadedBoxes", "$unloadedBoxes"] },
                },
              },
            ],
            trends: [
              {
                $group: {
                  _id: "$_date",
                  loaded: { $sum: { $cond: [{ $eq: ["$_direction", "loading"] }, "$_boxCount", 0] } },
                  unloaded: { $sum: { $cond: [{ $eq: ["$_direction", "unloading"] }, "$_boxCount", 0] } },
                  total: { $sum: "$_boxCount" },
                  events: { $sum: 1 },
                },
              },
              { $sort: { _id: 1 } },
              { $project: { _id: 0, date: "$_id", loaded: 1, unloaded: 1, total: 1, events: 1 } },
            ],
            composition: [
              { $set: { _split: { $cond: ["$_validColourSplit",
                [{ type: "brown", count: "$brownCount" }, { type: "white", count: "$whiteCount" }, { type: "other", count: "$otherCount" }],
                [{ type: "classification only", count: "$_boxCount" }] ] } } },
              { $unwind: "$_split" }, { $group: { _id: "$_split.type", total: { $sum: "$_split.count" } } },
              { $match: { total: { $gt: 0 } } }, { $sort: { total: -1, _id: 1 } },
              { $project: { _id: 0, boxType: "$_id", total: 1 } },
            ],
            boxTypes: [
              {
                $group: {
                  _id: "$_boxType",
                  loaded: { $sum: { $cond: [{ $eq: ["$_direction", "loading"] }, "$_boxCount", 0] } },
                  unloaded: { $sum: { $cond: [{ $eq: ["$_direction", "unloading"] }, "$_boxCount", 0] } },
                  total: { $sum: "$_boxCount" },
                  events: { $sum: 1 },
                },
              },
              { $sort: { total: -1, _id: 1 } },
              { $project: { _id: 0, boxType: "$_id", loaded: 1, unloaded: 1, total: 1, events: 1 } },
            ],
            topVehicles: [
              { $match: { _vehicle: { $ne: "UNKNOWN" } } },
              {
                $group: {
                  _id: "$_vehicle",
                  loaded: { $sum: { $cond: [{ $eq: ["$_direction", "loading"] }, "$_boxCount", 0] } },
                  unloaded: { $sum: { $cond: [{ $eq: ["$_direction", "unloading"] }, "$_boxCount", 0] } },
                  total: { $sum: "$_boxCount" },
                  events: { $sum: 1 },
                },
              },
              { $sort: { total: -1, events: -1, _id: 1 } },
              { $project: { _id: 0, vehicleNumber: "$_id", loaded: 1, unloaded: 1, total: 1, events: 1 } },
            ],
            hourlyActivity: [
              {
                $group: {
                  _id: "$_hour",
                  loaded: { $sum: { $cond: [{ $eq: ["$_direction", "loading"] }, "$_boxCount", 0] } },
                  unloaded: { $sum: { $cond: [{ $eq: ["$_direction", "unloading"] }, "$_boxCount", 0] } },
                  total: { $sum: "$_boxCount" },
                  events: { $sum: 1 },
                },
              },
              { $sort: { _id: 1 } },
              { $project: { _id: 0, hour: "$_id", loaded: 1, unloaded: 1, total: 1, events: 1 } },
            ],
          },
        },
      ]);

      const analytics = result[0] || {};
      if (startDate && endDate) {
        const byDate = new Map((analytics.trends || []).map((item) => [item.date, item]));
        const days = [];
        const cursor = momentTZ.tz(startDate, timezone).startOf("day");
        const last = momentTZ.tz(endDate, timezone).startOf("day");
        if (!cursor.isValid() || !last.isValid() || last.diff(cursor, "days") > 3660 || last.isBefore(cursor)) {
          return res.status(400).json({ error: "Select a valid date range of at most 10 years." });
        }
        while (cursor.isSameOrBefore(last)) {
          const date = cursor.format("YYYY-MM-DD");
          days.push(byDate.get(date) || { date, loaded: 0, unloaded: 0, total: 0, events: 0 }); cursor.add(1, "day");
        }
        analytics.trends = days;
      }
      const byHour = new Map((analytics.hourlyActivity || []).map((item) => [item.hour, item]));
      analytics.hourlyActivity = Array.from({ length: 24 }, (_, hour) => byHour.get(hour) || { hour, loaded: 0, unloaded: 0, total: 0, events: 0 });
      // Choose activity buckets from the inclusive selected date range.
      // Reuse timezone-aware daily/hourly aggregates so all totals reconcile.
      const selectedDays = startDate && endDate
        ? momentTZ.tz(endDate, timezone).startOf("day").diff(momentTZ.tz(startDate, timezone).startOf("day"), "days") + 1
        : Infinity;
      const activityInterval = selectedDays === 1 ? "hour" : selectedDays <= 31 ? "day" : "month";
      let activity;
      if (activityInterval === "hour") {
        activity = analytics.hourlyActivity.map((item) => ({ ...item, bucket: String(item.hour).padStart(2, "0") }));
      } else if (activityInterval === "day") {
        activity = analytics.trends.map((item) => ({ ...item, bucket: item.date }));
      } else {
        const months = new Map();
        // trends includes empty days within the selection, including partial months.
        for (const day of analytics.trends || []) {
          const bucket = day.date.slice(0, 7);
          const item = months.get(bucket) || { bucket, loaded: 0, unloaded: 0, total: 0, events: 0 };
          for (const key of ["loaded", "unloaded", "total", "events"]) item[key] += day[key];
          months.set(bucket, item);
        }
        activity = [...months.values()];
      }
      const summary = analytics.summary?.[0] || {
        totalEvents: 0, totalVehicles: 0, loadedBoxes: 0, unloadedBoxes: 0,
        totalBoxes: 0, loadingEvents: 0, unloadingEvents: 0, netFlow: 0,
        invalidCountEvents: 0, unidentifiedEvents: 0, unknownDirectionBoxes: 0, unknownDirectionEvents: 0, colourSplitEvents: 0,
      };
      const topType = analytics.boxTypes?.[0];
      const peakHour = [...(analytics.hourlyActivity || [])]
        .sort((a, b) => b.events - a.events)[0];
      const movement = summary.loadedBoxes === summary.unloadedBoxes
        ? "balanced"
        : summary.loadedBoxes > summary.unloadedBoxes ? "inbound" : "outbound";
      const insights = summary.totalEvents
        ? [
            {
              type: "flow",
              title: "Loading balance",
              message: movement === "balanced"
                ? "The same number of boxes were loaded and unloaded."
                : `${Math.abs(summary.netFlow)} more ${Math.abs(summary.netFlow) === 1 ? "box" : "boxes"} ${movement === "inbound" ? "were loaded than unloaded" : "were unloaded than loaded"}.`,
            },
            ...(topType ? [{
              type: "boxType",
              title: "Most moved box type",
              message: `${topType.boxType} was moved the most (${topType.total} ${topType.total === 1 ? "box" : "boxes"}).`,
            }] : []),
            ...(peakHour ? [{
              type: "peak",
              title: "Most movement events",
              message: `${momentTZ().hour(peakHour.hour).minute(0).format("hh:mm A")} to ${momentTZ().hour((peakHour.hour + 1) % 24).minute(0).format("hh:mm A")} had the most activity (${peakHour.events} ${peakHour.events === 1 ? "movement" : "movements"}).`,
            }] : []),
          ]
        : [];

      return res.status(200).json(
        Response.userSuccessResp("Stock analytics fetched successfully", {
          summary,
          trends: analytics.trends || [],
          boxTypes: analytics.boxTypes || [],
          composition: analytics.composition || [],
          topVehicles: analytics.topVehicles || [],
          hourlyActivity: analytics.hourlyActivity || [],
          activityInterval,
          activity,
          insights,
          timezone,
        }),
      );
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch stock analytics", 500));
    }
  }

  async getCashMovementLogs(req, res, next) {
    try {
      const user = req.verified?.userData;
      const allowed = await getAllowedDetectionTypes({ adminId: user?.adminId, userId: user?.user_id });
      if (!allowed.has(CASH_MOVEMENT_SETTING)) return res.status(403).json(Response.accessDeniedResp('Cash Movement Detection is not enabled for your account'));
      const logs = req.verified.permissionConfig?.[0]?.permissionConfig?.logs;
      if (user?.memberId && !(logs?.cashMovementLogs?.view ?? logs?.global?.view ?? logs?.view ?? false)) {
        return res.status(403).json(Response.accessDeniedResp('You do not have permission to view Cash Movement Logs'));
      }
      const extraMatch = cashZoneRoleFilter(req.query?.zoneRole);
      if (!extraMatch) return res.status(400).json(Response.userFailResp('Invalid Cash Movement zone role.'));
      return await this._fetchIncidentLogs({ req, res, incidentType: CASH_MOVEMENT_INCIDENT, extraMatch,
        searchFields: ['zone', 'activityType', 'verification', 'description', 'incidentName'], postLookupSearch: true });
    } catch (error) {
      logger.error(error);
      next(new AppError('Failed to fetch Cash Movement Logs', 500));
    }
  }

  async getTheftDetectionLogs(req, res, next) {
    try {
      const user = req.verified?.userData;
      const allowed = await getAllowedDetectionTypes({ adminId: user?.adminId, userId: user?.user_id });
      if (!allowed.has("personTrackingNoFaceAuthSettings")) {
        return res.status(403).json(Response.accessDeniedResp("Theft Detection is not enabled for your account"));
      }
      const incidents = req.verified?.permissionConfig?.[0]?.permissionConfig?.incidents;
      if (user?.memberId && incidents?.view !== true) {
        return res.status(403).json(Response.accessDeniedResp("You do not have permission to view Theft Detection Logs"));
      }
      return await this._fetchIncidentLogs({
        req, res, incidentType: "potentialTheft",
        searchFields: ["personLabel", "personId", "description", "incidentName"],
        postLookupSearch: true,
      });
    } catch (error) {
      next(new AppError("Failed to fetch Theft Detection Logs", 500));
    }
  }

  async getMachineOpsDetectionLogs(req, res, next) {
    try {
      const user = req.verified?.userData;
      const allowed = await getAllowedDetectionTypes({ adminId: user?.adminId, userId: user?.user_id });
      if (!allowed.has('machineOpsDetectionSettings')) return res.status(403).json(Response.accessDeniedResp('Machine Operations Detection is not enabled for your account'));
      if (user?.memberId) {
        const logs = req.verified.permissionConfig?.[0]?.permissionConfig?.logs;
        if (!(logs?.machineOpsLogs?.view ?? logs?.global?.view ?? logs?.view ?? false)) return res.status(403).json(Response.accessDeniedResp('You do not have permission to view Machine Operations Logs'));
      }
      return await this._fetchIncidentLogs({ req, res, incidentType: 'machineOpsDetection',
        searchFields: ['machineName', 'machineState', 'description', 'incidentName'], postLookupSearch: true });
    } catch (error) { next(new AppError('Failed to fetch machine operations logs', 500)); }
  }

  async getGenderAgeDetectionLogs(req, res, next) {
    try {
      const user = req.verified?.userData;
      const allowed = await getAllowedDetectionTypes({ adminId: user?.adminId, userId: user?.user_id });
      if (!allowed.has('genderAgeDetectionSettings')) return res.status(403).json(Response.accessDeniedResp('Gender & Age Detection is not enabled for your account'));
      if (user?.memberId) {
        const logs = req.verified.permissionConfig?.[0]?.permissionConfig?.logs;
        if (!(logs?.genderAgeLogs?.view ?? logs?.global?.view ?? logs?.view ?? false)) {
          return res.status(403).json(Response.accessDeniedResp('You do not have permission to view Gender & Age Logs'));
        }
      }
      return await this._fetchIncidentLogs({
        req, res, incidentType: 'genderAgeDetection', includeGenderAgeSummary: true,
        searchFields: ['incidentName', 'description', 'targetGender', 'zone'], postLookupSearch: true,
      });
    } catch (error) { next(new AppError('Failed to fetch gender and age logs', 500)); }
  }

  async getEmotionDetectionLogs(req, res, next) {
    try {
      const user = req.verified?.userData;
      const allowed = await getAllowedDetectionTypes({ adminId: user?.adminId, userId: user?.user_id });
      if (!allowed.has('emotionDetectionSettings')) return res.status(403).json(Response.accessDeniedResp('Emotion Detection is not enabled for your account'));
      if (user?.memberId) {
        const logs = req.verified.permissionConfig?.[0]?.permissionConfig?.logs;
        const canView = logs?.emotionLogs?.view ?? logs?.global?.view ?? logs?.view ?? false;
        if (!canView) return res.status(403).json(Response.accessDeniedResp('You do not have permission to view Emotion Logs'));
      }
      return await this._fetchIncidentLogs({ req, res, incidentType: 'emotionDetection', searchFields: ['incidentName', 'emotion'], postLookupSearch: true });
    } catch (error) {
      logger.error(error);
      next(new AppError('Failed to fetch emotion logs', 500));
    }
  }

  async getUniformDetectionLogs(req, res, next) {
    try {
      return await this._fetchIncidentLogs({ req, res, incidentType: "uniformDetection" });
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch uniform detection logs", 500));
    }
  }

  async getPersonPostureDetectionLogs(req, res, next) {
    try {
      const user = req.verified?.userData;
      const allowed = await getAllowedDetectionTypes({ adminId: user?.adminId, userId: user?.user_id });
      if (!allowed.has('personPostureDetectionSettings')) return res.status(403).json(Response.accessDeniedResp('Person Posture Detection is not enabled for your account'));
      if (user?.memberId) {
        const logs = req.verified.permissionConfig?.[0]?.permissionConfig?.logs;
        if (!(logs?.personPostureLogs?.view ?? logs?.global?.view ?? logs?.view ?? false)) return res.status(403).json(Response.accessDeniedResp('You do not have permission to view Person Posture Logs'));
      }
      return await this._fetchIncidentLogs({
        req, res, incidentType: 'personPostureDetection',
        searchFields: ['incidentName', 'description', 'posture', 'seat_target', 'zone'],
        postLookupSearch: true,
      });
    } catch (error) {
      logger.error(error);
      next(new AppError('Failed to fetch person posture logs', 500));
    }
  }

  async getPersonSittingOnCanLogs(req, res, next) {
    try {
      const user = req.verified?.userData;
      const allowed = await getAllowedDetectionTypes({ adminId: user?.adminId, userId: user?.user_id });
      if (!allowed.has('personSittingOnCanDetectionSettings')) return res.status(403).json(Response.accessDeniedResp('Person Sitting On Can is not enabled for your account'));
      if (user?.memberId) {
        const logs = req.verified.permissionConfig?.[0]?.permissionConfig?.logs;
        if (!(logs?.personSittingOnCanLogs?.view ?? logs?.global?.view ?? logs?.view ?? false)) return res.status(403).json(Response.accessDeniedResp('You do not have permission to view Person Sitting On Can Logs'));
      }
      return await this._fetchIncidentLogs({
        req, res, incidentType: 'personSittingOnCan',
        searchFields: ['incidentName', 'description', 'zone', 'currentStatus'],
        postLookupSearch: true,
        searchNumberFields: ['count'],
      });
    } catch (error) {
      logger.error(error);
      next(new AppError('Failed to fetch Person Sitting On Can logs', 500));
    }
  }

  async getSuspendedLoadLogs(req, res, next) {
    try {
      const user = req.verified?.userData;
      const allowed = await getAllowedDetectionTypes({ adminId: user?.adminId, userId: user?.user_id });
      if (!allowed.has('suspendedLoadSettings')) return res.status(403).json(Response.accessDeniedResp('Person Under Suspended Load is not enabled for your account'));
      const logs = req.verified.permissionConfig?.[0]?.permissionConfig?.logs;
      if (user?.memberId && !(logs?.suspendedLoadLogs?.view ?? logs?.global?.view ?? logs?.view ?? false)) return res.status(403).json(Response.accessDeniedResp('You do not have permission to view Suspended Load Logs'));
      return await this._fetchIncidentLogs({ req, res, incidentType: 'personUnderSuspendedLoad', searchFields: ['incidentName', 'description', 'zoneName'], postLookupSearch: true, normalizeRows: row => ({ ...row, zone: row.zoneName || row.zone, currentStatus: row.resolved ? 'Reviewed' : 'Open' }) });
    } catch (error) { logger.error(error); next(new AppError('Failed to fetch Suspended Load logs', 500)); }
  }

  async getCansStackDetectionLogs(req, res, next) {
    try {
      const user = req.verified?.userData;
      const allowed = await getAllowedDetectionTypes({ adminId: user?.adminId, userId: user?.user_id });
      if (!allowed.has('cansStackDetectionSettings')) return res.status(403).json(Response.accessDeniedResp('Cans Stack Detection is not enabled for your account'));
      if (user?.memberId) {
        const logs = req.verified.permissionConfig?.[0]?.permissionConfig?.logs;
        if (!(logs?.cansStackLogs?.view ?? logs?.global?.view ?? logs?.view ?? false)) return res.status(403).json(Response.accessDeniedResp('You do not have permission to view Cans Stack Logs'));
      }
      return await this._fetchIncidentLogs({
        req, res, incidentType: 'cansStackDetection',
        searchFields: ['incidentName', 'description', 'currentStatus', 'zone'],
        postLookupSearch: true,
        searchNumberFields: ['layers', 'observedLayers'],
      });
    } catch (error) {
      logger.error(error);
      next(new AppError('Failed to fetch can stack logs', 500));
    }
  }

  async getBlurredCameraDetectionLogs(req, res, next) {
    return this._getIndustrialDetectionLogs(req, res, next, "blurredCameraDetection");
  }

  async authorizeDoorAccessLogs(req, res, action) {
    const user = req.verified?.userData;
    const allowed = user?.user_id ? await getAllowedDetectionTypes({ adminId: user.adminId, userId: user.user_id }) : null;
    if (this.canAccessDoorAccessLogs(req, allowed, action)) return user;
    res.status(403).json(Response.accessDeniedResp("You do not have permission to access Door Access Logs."));
    return null;
  }

  canAccessDoorAccessLogs(req, allowedTypes, action = "view") {
    const permissions = req.verified?.permissionConfig?.[0]?.permissionConfig?.logs;
    const permitted = !req.verified?.userData?.memberId
      || (permissions?.doorAccessLogs?.[action] ?? permissions?.global?.[action] ?? permissions?.[action]);
    return permitted && allowedTypes?.has("doorAccessSettings");
  }

  doorAccessUnauthorizedMatch(accessType) {
    const types = accessType ? [accessType] : Object.keys(DOOR_ACCESS_UNAUTHORIZED_NAMES);
    return {
      $or: [
        { accessType: { $in: types } },
        { incidentType: "unauthorizedAccess", incidentName: { $in: types.map(type => DOOR_ACCESS_UNAUTHORIZED_NAMES[type]) } },
      ],
    };
  }

  async getDoorAccessLogs(req, res, next) {
    try {
      if (!(await this.authorizeDoorAccessLogs(req, res, "view"))) return;
      const { tab = "authorized", zone, person, accessType, status, channelId, channelIds, nvrId, nvrIds, startDate, endDate } = req.query;
      const unauthorizedTypes = Object.keys(DOOR_ACCESS_UNAUTHORIZED_NAMES);
      if (!["authorized", "unauthorized"].includes(tab)
        || [zone, person].some(value => value !== undefined && (typeof value !== "string" || value.length > 150))
        || (accessType && (tab !== "unauthorized" || !unauthorizedTypes.includes(accessType)))
        || (status && (tab !== "unauthorized" || !["open", "reviewed"].includes(status)))
        || [channelId, channelIds, nvrId, nvrIds].some(value => value !== undefined
          && (typeof value !== "string" || value.split(",").some(id => !mongoose.isValidObjectId(id.trim()))))
        || [startDate, endDate].some(date => date && !momentTZ(date, "YYYY-MM-DD", true).isValid())) {
        return res.status(400).json(Response.userFailResp("Invalid Door Access log filter."));
      }
      const unauthorized = tab === "unauthorized";
      const incidentType = unauthorized ? "unauthorizedAccess" : "authorizedAccess";
      const authorizedMatch = { $or: [{ incidentType: "authorizedAccess" }, { accessType: "authorized" }] };
      const tabMatch = {
        ...(unauthorized ? this.doorAccessUnauthorizedMatch(accessType) : authorizedMatch),
        ...(status ? { resolved: status === "reviewed" ? true : { $ne: true } } : {}),
      };
      const literal = text => new RegExp(text.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      return await this._fetchIncidentLogs({
        req, res, incidentType,
        extraMatch: {
          incidentType: { $in: [incidentType, "doorAccessImport"] },
          $and: [
            tabMatch,
            ...(zone?.trim() ? [{ $or: [{ zoneName: literal(zone) }, { zone: literal(zone) }] }] : []),
          ],
          ...(person?.trim() ? { personName: literal(person) } : {}),
          liveDemoData: { $ne: true },
        },
        doorAccessSummary: {
          tabMatch,
          authorized: { ...authorizedMatch, incidentType: { $in: ["authorizedAccess", "doorAccessImport"] } },
          unauthorized: { ...this.doorAccessUnauthorizedMatch(), incidentType: { $in: ["unauthorizedAccess", "doorAccessImport"] } },
        },
        searchFields: ["zone", "zoneName", "personName", "letInByName", "description", "accessType"],
        postLookupSearch: true,
        normalizeRows: row => ({
          ...row,
          accessType: row.accessType || doorAccessTypeForIncident(row),
          zoneName: row.zoneName || row.zone,
        }),
      });
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch Door Access Logs", 500));
    }
  }

  async reviewDoorAccessLog(req, res, next) {
    try {
      const user = await this.authorizeDoorAccessLogs(req, res, "edit");
      if (!user) return;
      if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json(Response.userFailResp("Invalid log ID."));
      const channels = req.verified?.authorizedChannel?.channels;
      const result = await Incident.updateOne({
        _id: req.params.id, userId: String(user.user_id),
        incidentType: { $in: ["unauthorizedAccess", "doorAccessImport"] },
        ...this.doorAccessUnauthorizedMatch(),
        ...(Array.isArray(channels) ? { channelId: { $in: channels } } : {}),
      }, { $set: { resolved: true, "report.resolvedAt": new Date() } });
      if (!result.matchedCount) return res.status(404).json(Response.notFoundResp("Door Access record not found."));
      return res.status(200).json(Response.userSuccessResp("Door Access record reviewed."));
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to review Door Access record", 500));
    }
  }

  async getUnauthorizedAccessLogs(req, res, next) {
    try {
      return await this._fetchIncidentLogs({
        req,
        res,
        incidentType: "unauthorizedAccess",
        extraMatch: { $nor: this.doorAccessUnauthorizedMatch().$or },
      });
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch unauthorized access logs", 500));
    }
  }

  async getDoorDetectionLogs(req, res, next) {
    try {
      const doorStatus = String(req.query?.doorStatus || '').trim().toLowerCase();
      if (doorStatus && !['open', 'closed', 'resolved'].includes(doorStatus)) {
        return res.status(400).json({ error: 'doorStatus must be open, closed, or resolved.' });
      }
      const legacyResolved = { isResolved: null, incidentName: /resolved\s*$/i };
      const resolved = { $or: [{ isResolved: true }, legacyResolved] };
      const extraMatch = doorStatus === 'resolved' ? resolved : doorStatus ? {
        doorStatus: { $regex: `^\\s*${doorStatus}\\s*$`, $options: 'i' },
        $nor: resolved.$or,
      } : {};
      return await this._fetchIncidentLogs({
        req,
        res,
        incidentType: "doorDetection",
        extraMatch,
        searchFields: ["incidentName", "description", "zone", "zoneName", "doorStatus", "eventId"],
        postLookupSearch: true,
        searchNumberFields: ["thresholdSec", "durationSec", "alertCount"],
      });
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch door detection logs", 500));
    }
  }

  async getVehicleCountLogs(req, res, next) {
    try {
      const { minCount, maxCount } = req.query;
      const extraMatch = {};
      if (minCount !== undefined || maxCount !== undefined) {
        extraMatch.count = {};
        if (minCount !== undefined) extraMatch.count.$gte = Number(minCount);
        if (maxCount !== undefined) extraMatch.count.$lte = Number(maxCount);
      }
      return await this._fetchIncidentLogs({
        req,
        res,
        incidentType: "countVehicles",
        extraMatch,
      });
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch vehicle count logs", 500));
    }
  }

  async getPersonCountLogs(req, res, next) {
    try {
      const { minCount, maxCount } = req.query;
      if (req.query.analytics === "true" && (req.query.startDate !== undefined || req.query.endDate !== undefined)) {
        const { startDate, endDate } = req.query;
        const timezone = getRequestTimezone(req);
        const start = momentTZ.tz(startDate, "YYYY-MM-DD", true, timezone);
        const end = momentTZ.tz(endDate, "YYYY-MM-DD", true, timezone);
        if (!startDate || !endDate || !start.isValid() || !end.isValid() || end.isBefore(start)) {
          return res.status(400).json(Response.userFailResp("Choose a valid date range."));
        }
      }
      const extraMatch = {};
      if (minCount !== undefined || maxCount !== undefined) {
        extraMatch.count = {};
        if (minCount !== undefined) extraMatch.count.$gte = Number(minCount);
        if (maxCount !== undefined) extraMatch.count.$lte = Number(maxCount);
      }
      return await this._fetchIncidentLogs({
        req,
        res,
        incidentType: "countPersons",
        extraMatch,
      });
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch person count logs", 500));
    }
  }

  async getLineCrossingLogs(req, res, next) {
    try {
      const {
        type,
        minEntry,
        maxEntry,
        minExit,
        maxExit,
        minAtoB,
        maxAtoB,
        minBtoA,
        maxBtoA,
      } = req.query;
      const extraMatch = {};
      const entryMin = minEntry ?? minAtoB;
      const entryMax = maxEntry ?? maxAtoB;
      const exitMin = minExit ?? minBtoA;
      const exitMax = maxExit ?? maxBtoA;

      if (entryMin !== undefined || entryMax !== undefined) {
        extraMatch.totalEntry = {};
        if (entryMin !== undefined) extraMatch.totalEntry.$gte = Number(entryMin);
        if (entryMax !== undefined) extraMatch.totalEntry.$lte = Number(entryMax);
      }
      if (exitMin !== undefined || exitMax !== undefined) {
        extraMatch.totalExit = {};
        if (exitMin !== undefined) extraMatch.totalExit.$gte = Number(exitMin);
        if (exitMax !== undefined) extraMatch.totalExit.$lte = Number(exitMax);
      }
      if (type) {
        extraMatch.type = type;
      }
      return await this._fetchIncidentLogs({
        req,
        res,
        incidentType: "lineCrossing",
        extraMatch,
        includeSummary: req.query.includeSummary !== "false",
        queryTimeoutMs: 20000,
      });
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch line crossing logs", 500));
    }
  }

  async deleteLineCrossingLogs(req, res, next) {
    try {
      const deleteAll = ["true", "1", "yes"].includes(
        String(req.query.all ?? req.query.deleteAll ?? "").toLowerCase(),
      );
      const {
        type,
        startDate,
        endDate,
        nvrId,
        nvrIds,
        channelId,
        channelIds,
        minEntry,
        maxEntry,
        minExit,
        maxExit,
        minAtoB,
        maxAtoB,
        minBtoA,
        maxBtoA,
      } = req.query;
      const extraMatch = {};
      const entryMin = minEntry ?? minAtoB;
      const entryMax = maxEntry ?? maxAtoB;
      const exitMin = minExit ?? minBtoA;
      const exitMax = maxExit ?? maxBtoA;

      if (entryMin !== undefined || entryMax !== undefined) {
        extraMatch.totalEntry = {};
        if (entryMin !== undefined) extraMatch.totalEntry.$gte = Number(entryMin);
        if (entryMax !== undefined) extraMatch.totalEntry.$lte = Number(entryMax);
      }
      if (exitMin !== undefined || exitMax !== undefined) {
        extraMatch.totalExit = {};
        if (exitMin !== undefined) extraMatch.totalExit.$gte = Number(exitMin);
        if (exitMax !== undefined) extraMatch.totalExit.$lte = Number(exitMax);
      }
      if (type) {
        extraMatch.type = type;
      }

      const data = req?.verified?.userData;
      if (!data?.user_id) {
        return res.send(
          Response.userFailResp("User authentication failed.", "Unauthorized"),
        );
      }

      const match = {
        userId: data.user_id.toString(),
        incidentType: "lineCrossing",
        undeletable: { $ne: true }, // sample incidents are kept
      };
      if (!deleteAll && startDate && endDate) {
        match.timeOfIncident = {
          $gte: momentTZ.tz(startDate, getRequestTimezone(req)).startOf("day").toDate(),
          $lte: momentTZ.tz(endDate, getRequestTimezone(req)).endOf("day").toDate(),
        };
      }
      const toArray = (v) =>
        v ? String(v).split(",").map((x) => x.trim()).filter(Boolean) : [];
      const nvrFilter = nvrId ? [nvrId] : toArray(nvrIds);
      if (!deleteAll && nvrFilter.length) {
        match.nvrId = {
          $in: nvrFilter.map((id) => new mongoose.Types.ObjectId(id)),
        };
      }
      const channelFilter = channelId ? [channelId] : toArray(channelIds);
      if (!deleteAll && channelFilter.length) {
        match.channelId = {
          $in: channelFilter.map((id) => new mongoose.Types.ObjectId(id)),
        };
      }
      if (!deleteAll) {
        Object.assign(match, extraMatch);
      }

      const result = await Incident.deleteMany(match);

      return res.status(200).json(
        Response.userSuccessResp("Line crossing logs deleted successfully", {
          deletedCount: result.deletedCount || 0,
          deletedAll: deleteAll,
        }),
      );
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to delete line crossing logs", 500));
    }
  }

  async getDeskAbsenceLogs(req, res, next) {
    try {
      const data = req?.verified?.userData;
      if (!data?.user_id) {
        return res.send(
          Response.userFailResp("User authentication failed.", "Unauthorized"),
        );
      }

      const {
        skip = 0,
        limit = 10,
        startDate,
        endDate,
        nvrId,
        nvrIds,
        channelId,
        channelIds,
        zoneNames,
        granularity = "time",
        mode,
        sortField,
        sortOrder,
        personPresent,
        search,
      } = req.body;
      const timezone = getRequestTimezone(req);
      const requestedGranularity = ["time", "day", "month"].includes(granularity)
        ? granularity
        : "time";

      const toArray = (v) =>
        v ? v.split(",").map((x) => x.trim()).filter(Boolean) : [];

      // Every desk-absence detection is stored as its own document. The client
      // requests raw time points, daily totals, or monthly totals depending on
      // the selected range and current drill-down level.
      const matchStage = {
        userId: data.user_id.toString(),
        incidentType: "deskAbsence",
      };

      if (startDate && endDate) {
        matchStage.timeOfIncident = {
          $gte: momentTZ.tz(startDate, timezone).startOf("day").toDate(),
          $lte: momentTZ.tz(endDate, timezone).endOf("day").toDate(),
        };
      }

      const nvrFilter = nvrId ? [nvrId] : toArray(nvrIds);
      if (nvrFilter.length) {
        matchStage.nvrId = {
          $in: nvrFilter.map((id) => new mongoose.Types.ObjectId(id)),
        };
      }

      const channelFilter = channelId ? [channelId] : toArray(channelIds);
      const authorizedChannels = req?.verified?.authorizedChannel?.channels;
      let effectiveChannelIds = null;
      if (channelFilter.length && Array.isArray(authorizedChannels)) {
        const authSet = new Set(authorizedChannels.map((c) => c.toString()));
        effectiveChannelIds = channelFilter.filter((c) => authSet.has(c));
      } else if (channelFilter.length) {
        effectiveChannelIds = channelFilter;
      } else if (Array.isArray(authorizedChannels)) {
        effectiveChannelIds = authorizedChannels.map((c) => c.toString());
      }
      if (Array.isArray(effectiveChannelIds)) {
        matchStage.channelId = {
          $in: effectiveChannelIds.map((id) => new mongoose.Types.ObjectId(id)),
        };
      }

      // Optional zoneNames filter applied per time-series point.
      const pointMatch = {};
      const zoneFilter = Array.isArray(zoneNames) ? zoneNames.filter(Boolean) : [];
      if (zoneFilter.length) {
        pointMatch["point.zoneName"] = { $in: zoneFilter };
      }

      const cameraDetailsStages = [
        {
          $lookup: {
            from: "nvrs",
            localField: "nvrId",
            foreignField: "_id",
            pipeline: [{ $project: { _id: 1, nvrName: 1 } }],
            as: "nvrData",
          },
        },
        { $unwind: { path: "$nvrData", preserveNullAndEmptyArrays: true } },
        {
          $lookup: {
            from: "channels",
            localField: "channelId",
            foreignField: "_id",
            pipeline: [{ $project: { _id: 1, name: 1, customName: 1 } }],
            as: "channelData",
          },
        },
        { $unwind: { path: "$channelData", preserveNullAndEmptyArrays: true } },
      ];

      if (mode === "images") {
        const imageMatch = {
          ...matchStage,
          Image: { $type: "string", $regex: /\S/ },
          ...(zoneFilter.length && { "timeSeries.zoneName": { $in: zoneFilter } }),
        };
        const searchTerm = typeof search === "string" ? search.trim() : "";
        const searchRegex = searchTerm ? new RegExp(escapeRegex(searchTerm), "i") : null;
        const searchStages = searchRegex ? [
          ...cameraDetailsStages,
          {
            $match: {
              $or: [
                { description: searchRegex },
                { severity: searchRegex },
                ...(searchTerm.toLowerCase() === "medium" ? [{ severity: /^moderate$/i }] : []),
                { "nvrData.nvrName": searchRegex },
                { "channelData.name": searchRegex },
                { "channelData.customName": searchRegex },
                {
                  "timeSeries.zoneName": zoneFilter.length
                    ? { $in: zoneFilter.filter((name) => searchRegex.test(name)) }
                    : searchRegex,
                },
              ],
            },
          },
        ] : [];
        const [summary] = await Incident.aggregate([
          { $match: imageMatch },
          ...searchStages,
          {
            $group: {
              _id: null,
              totalCount: { $sum: 1 },
              presentCount: { $sum: { $cond: [{ $eq: ["$personPresent", true] }, 1, 0] } },
              absentCount: { $sum: { $cond: [{ $eq: ["$personPresent", false] }, 1, 0] } },
            },
          },
        ]);
        const { totalCount: allCount = 0, presentCount = 0, absentCount = 0 } = summary || {};
        const filterPresence = typeof personPresent === "boolean";
        const totalCount = filterPresence ? (personPresent ? presentCount : absentCount) : allCount;
        const pageMatch = filterPresence ? { ...imageMatch, personPresent } : imageMatch;

        const direction = sortOrder === "asc" ? 1 : -1;
        const labelSort = new Map([
          ["nvrName", { $ifNull: ["$nvrData.nvrName", "--"] }],
          ["channelName", {
            $cond: [
              { $gt: [{ $strLenCP: { $ifNull: ["$channelData.customName", ""] } }, 0] },
              "$channelData.customName",
              { $ifNull: ["$channelData.name", "--"] },
            ],
          }],
          ["zoneName", {
            $reduce: {
              input: "$zoneNames",
              initialValue: "",
              in: {
                $concat: ["$$value", { $cond: [{ $eq: ["$$value", ""] }, "", ", "] }, "$$this"],
              },
            },
          }],
        ]).get(sortField);
        const sort = {
          ...(sortField === "status" && { personPresent: direction }),
          ...(sortField === "severity" && { severityRank: direction }),
          timeOfIncident: sortField === "incidentTime" ? direction : -1,
          _id: -1,
        };
        const paginationStages = [
          { $skip: Math.max(0, Number.parseInt(skip, 10) || 0) },
          { $limit: Math.max(1, Math.min(100, Number.parseInt(limit, 10) || 10)) },
        ];

        const logs = totalCount ? await Incident.aggregate([
          { $match: pageMatch },
          ...searchStages,
          ...(sortField === "severity" ? [{
            $set: {
              severityRank: { $indexOfArray: [["info", "low", "moderate", "high"], { $toLower: "$severity" }] },
            },
          }] : []),
          ...(!labelSort ? [{ $sort: sort }, ...paginationStages] : []),
          {
            $project: {
              Image: 1,
              timeOfIncident: 1,
              personPresent: 1,
              severity: 1,
              description: 1,
              nvrId: 1,
              channelId: 1,
              ...(searchRegex && { nvrData: 1, channelData: 1 }),
              zoneNames: {
                $setUnion: [{
                  $filter: {
                    input: { $ifNull: ["$timeSeries.zoneName", []] },
                    cond: zoneFilter.length
                      ? { $in: ["$$this", { $literal: zoneFilter }] }
                      : { $ne: ["$$this", ""] },
                  },
                }, []],
              },
            },
          },
          ...(searchRegex ? [] : cameraDetailsStages),
          ...(labelSort ? [
            { $set: { sortLabel: { $toLower: labelSort } } },
            { $sort: { sortLabel: direction, timeOfIncident: -1, _id: -1 } },
            ...paginationStages,
            { $unset: "sortLabel" },
          ] : []),
        ]) : [];

        return res.status(200).json(
          Response.userSuccessResp("deskAbsence logs fetched successfully", {
            totalCount,
            summary: { totalCount: allCount, presentCount, absentCount },
            data: logs,
            mode: "images",
          }),
        );
      }

      const groupedSeriesStages = requestedGranularity === "time"
        ? [
            { $sort: { "point.timestamp": 1 } },
            {
              $group: {
                _id: "$channelId",
                channelId: { $first: "$channelId" },
                nvrId: { $first: "$nvrId" },
                timeSeries: { $push: "$point" },
              },
            },
          ]
        : [
            {
              $set: {
                period: {
                  $dateToString: {
                    date: "$point.timestamp",
                    format: requestedGranularity === "month" ? "%Y-%m" : "%Y-%m-%d",
                    timezone,
                  },
                },
              },
            },
            {
              $group: {
                _id: { channelId: "$channelId", period: "$period" },
                channelId: { $first: "$channelId" },
                nvrId: { $first: "$nvrId" },
                totalCount: { $sum: { $ifNull: ["$point.personCount", 0] } },
              },
            },
            { $sort: { "_id.period": 1 } },
            {
              $group: {
                _id: "$channelId",
                channelId: { $first: "$channelId" },
                nvrId: { $first: "$nvrId" },
                timeSeries: {
                  $push: {
                    period: "$_id.period",
                    personCount: "$totalCount",
                  },
                },
              },
            },
          ];

      const basePipeline = [
        { $match: matchStage },
        // Each document carries its own timeSeries entries; flatten them so
        // points from every document of a camera can be regrouped together.
        { $unwind: { path: "$timeSeries", preserveNullAndEmptyArrays: true } },
        {
          $project: {
            channelId: 1,
            nvrId: 1,
            point: {
              timestamp: {
                $ifNull: ["$timeSeries.timestamp", "$timeOfIncident"],
              },
              personCount: "$timeSeries.personCount",
              zoneName: "$timeSeries.zoneName",
              personPresent: {
                $ifNull: ["$timeSeries.personPresent", "$personPresent"],
              },
            },
          },
        },
        ...(Object.keys(pointMatch).length ? [{ $match: pointMatch }] : []),
        ...groupedSeriesStages,
        ...cameraDetailsStages,
        { $sort: { "channelData.name": 1 } },
      ];

      const [countResult, logs] = await Promise.all([
        Incident.aggregate([...basePipeline, { $count: "totalCount" }]),
        Incident.aggregate([
          ...basePipeline,
          { $skip: parseInt(skip) },
          { $limit: parseInt(limit) },
        ]),
      ]);

      return res.status(200).json(
        Response.userSuccessResp("deskAbsence logs fetched successfully", {
          totalCount: countResult[0]?.totalCount || 0,
          data: logs,
          granularity: requestedGranularity,
        }),
      );
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch desk absence logs", 500));
    }
  }

  async getGuardSleepingLogs(req, res, next) {
    try {
      const data = req?.verified?.userData;
      if (!data?.user_id) {
        return res.send(
          Response.userFailResp("User authentication failed.", "Unauthorized"),
        );
      }

      const {
        skip = 0,
        limit = 10,
        startDate,
        endDate,
        nvrId,
        nvrIds,
        channelId,
        channelIds,
        isSleeping,
      } = req.body;

      const toArray = (v) =>
        v ? v.split(",").map((x) => x.trim()).filter(Boolean) : [];

      // Each guard-sleeping detection is its own document (no timeSeries),
      // so this is a straight paginated list, unlike the desk-absence graph.
      const matchStage = {
        userId: data.user_id.toString(),
        incidentType: "guardSleepingDetection",
      };

      if (isSleeping !== undefined) {
        matchStage.isSleeping = isSleeping === true || isSleeping === "true";
      }

      if (startDate && endDate) {
        matchStage.timeOfIncident = {
          $gte: momentTZ.tz(startDate, getRequestTimezone(req)).startOf("day").toDate(),
          $lte: momentTZ.tz(endDate, getRequestTimezone(req)).endOf("day").toDate(),
        };
      }

      const nvrFilter = nvrId ? [nvrId] : toArray(nvrIds);
      if (nvrFilter.length) {
        matchStage.nvrId = {
          $in: nvrFilter.map((id) => new mongoose.Types.ObjectId(id)),
        };
      }

      const channelFilter = channelId ? [channelId] : toArray(channelIds);
      const authorizedChannels = req?.verified?.authorizedChannel?.channels;
      let effectiveChannelIds = null;
      if (channelFilter.length && Array.isArray(authorizedChannels)) {
        const authSet = new Set(authorizedChannels.map((c) => c.toString()));
        effectiveChannelIds = channelFilter.filter((c) => authSet.has(c));
      } else if (channelFilter.length) {
        effectiveChannelIds = channelFilter;
      } else if (Array.isArray(authorizedChannels)) {
        effectiveChannelIds = authorizedChannels.map((c) => c.toString());
      }
      if (Array.isArray(effectiveChannelIds)) {
        matchStage.channelId = {
          $in: effectiveChannelIds.map((id) => new mongoose.Types.ObjectId(id)),
        };
      }

      const basePipeline = [
        { $match: matchStage },
        { $sort: { timeOfIncident: -1 } },
        {
          $lookup: {
            from: "nvrs",
            localField: "nvrId",
            foreignField: "_id",
            pipeline: [{ $project: { _id: 1, nvrName: 1 } }],
            as: "nvrData",
          },
        },
        { $unwind: { path: "$nvrData", preserveNullAndEmptyArrays: true } },
        {
          $lookup: {
            from: "channels",
            localField: "channelId",
            foreignField: "_id",
            pipeline: [{ $project: { _id: 1, name: 1, customName: 1 } }],
            as: "channelData",
          },
        },
        { $unwind: { path: "$channelData", preserveNullAndEmptyArrays: true } },
      ];

      // Counting does not need newest-first ordering or the incident payload.
      // Keep both joins/unwinds: legacy array references can expand rows, and
      // replacing this with countDocuments would change the existing total.
      const countPipeline = [
        { $match: matchStage },
        { $project: { nvrId: 1, channelId: 1 } },
        ...basePipeline.slice(2),
        { $count: "totalCount" },
      ];
      const [countResult, logs] = await Promise.all([
        Incident.aggregate(countPipeline),
        Incident.aggregate([
          ...basePipeline,
          { $skip: parseInt(skip) },
          { $limit: parseInt(limit) },
        ]),
      ]);

      return res.status(200).json(
        Response.userSuccessResp("guardSleeping logs fetched successfully", {
          totalCount: countResult[0]?.totalCount || 0,
          data: logs,
        }),
      );
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch guard sleeping logs", 500));
    }
  }

  async getDeskAbsenceZoneNames(req, res, next) {
    try {
      const data = req?.verified?.userData;
      if (!data?.user_id) {
        return res.send(
          Response.userFailResp("User authentication failed.", "Unauthorized"),
        );
      }

      const {
        startDate,
        endDate,
        nvrId,
        nvrIds,
        channelId,
        channelIds,
      } = req.query;

      const toArray = (v) =>
        v ? v.split(",").map((x) => x.trim()).filter(Boolean) : [];

      const matchStage = {
        userId: data.user_id.toString(),
        incidentType: "deskAbsence",
      };

      if (startDate && endDate) {
        matchStage.timeOfIncident = {
          $gte: momentTZ.tz(startDate, getRequestTimezone(req)).startOf("day").toDate(),
          $lte: momentTZ.tz(endDate, getRequestTimezone(req)).endOf("day").toDate(),
        };
      }

      const nvrFilter = nvrId ? [nvrId] : toArray(nvrIds);
      if (nvrFilter.length) {
        matchStage.nvrId = {
          $in: nvrFilter.map((id) => new mongoose.Types.ObjectId(id)),
        };
      }

      const channelFilter = channelId ? [channelId] : toArray(channelIds);
      const authorizedChannels = req?.verified?.authorizedChannel?.channels;
      let effectiveChannelIds = null;
      if (channelFilter.length && Array.isArray(authorizedChannels)) {
        const authSet = new Set(authorizedChannels.map((c) => c.toString()));
        effectiveChannelIds = channelFilter.filter((c) => authSet.has(c));
      } else if (channelFilter.length) {
        effectiveChannelIds = channelFilter;
      } else if (Array.isArray(authorizedChannels)) {
        effectiveChannelIds = authorizedChannels.map((c) => c.toString());
      }
      if (Array.isArray(effectiveChannelIds)) {
        matchStage.channelId = {
          $in: effectiveChannelIds.map((id) => new mongoose.Types.ObjectId(id)),
        };
      }

      const zoneNames = await Incident.aggregate([
        { $match: matchStage },
        { $unwind: { path: "$timeSeries", preserveNullAndEmptyArrays: true } },
        {
          $group: {
            _id: "$timeSeries.zoneName",
          },
        },
        { $match: { _id: { $ne: null } } },
        { $sort: { _id: 1 } },
      ]);

      return res.status(200).json(
        Response.userSuccessResp("Zone names fetched successfully", {
          zoneNames: zoneNames.map((z) => z._id),
        }),
      );
    } catch (error) {
      logger.error(error);
      next(new AppError("Failed to fetch zone names", 500));
    }
  }

  async deleteIncidentsByAdminAndDateRange(req, res, next) {
    try {
      const { error, value } = incidentsValidate.deleteIncidentsByAdminAndDateRange(req.body);
      if (error) {
        return res.status(400).json(
          Response.validationFailResp("Validation failed", error.message)
        );
      }

      const { startDate, endDate } = value;
      const userId = req?.verified?.userData?.user_id;

      if (!userId) {
        return res.status(401).json(
          Response.validationFailResp(
            "User not authenticated",
            "Authentication required"
          )
        );
      }

      // Validate date range if provided
      if (startDate && endDate) {
        const start = new Date(startDate);
        const end = new Date(endDate);

        if (start > end) {
          return res.status(400).json(
            Response.validationFailResp(
              "Invalid date range",
              "startDate must be before endDate"
            )
          );
        }
      }

      // Get count of incidents that will be deleted (for user awareness)
      const query = { userId };
      if (startDate || endDate) {
        query.timeOfIncident = {};
        if (startDate) {
          query.timeOfIncident.$gte = new Date(startDate);
        }
        if (endDate) {
          const end = new Date(endDate);
          end.setHours(23, 59, 59, 999);
          query.timeOfIncident.$lte = end;
        }
      }

      const incidentCount = await Incident.countDocuments(query);

      if (incidentCount === 0) {
        return res.status(400).json(
          Response.validationFailResp(
            "No incidents found",
            "No incidents match the specified criteria"
          )
        );
      }

      // Queue the deletion job
      const job = await deletionQueue.add(
        "delete-incidents",
        {
          adminId: userId,
          startDate,
          endDate,
        },
        {
          removeOnComplete: { age: 3600 }, // Keep completed job for 1 hour
          removeOnFail: { age: 86400 }, // Keep failed job for 24 hours
          attempts: 3,
          backoff: {
            type: "exponential",
            delay: 2000,
          },
        }
      );

      logger.info(
        `Deletion job ${job.id} queued for admin ${userId}. Will delete ${incidentCount} incidents.`
      );

      return res.status(202).json(
        Response.userSuccessResp(
          "Deletion job queued successfully",
          {
            jobId: job.id,
            incidentCount,
            startDate: startDate || null,
            endDate: endDate || null,
            message: `${incidentCount} incident(s) will be deleted. You will receive a confirmation email when the deletion is complete.`,
          }
        )
      );
    } catch (error) {
      logger.error("Error queuing deletion job:", error);
      next(new AppError("Failed to queue deletion job", 500));
    }
  }

  async getDeletionJobStatus(req, res, next) {
    try {
      const { jobId } = req.params;
      const userId = req?.verified?.userData?.user_id;

      if (!userId || !jobId) {
        return res.status(400).json(
          Response.validationFailResp(
            "Missing required parameters",
            "jobId and authentication required"
          )
        );
      }

      const job = await deletionQueue.getJob(jobId);

      if (!job) {
        return res.status(404).json(
          Response.notFoundResp("Deletion job not found")
        );
      }

      const progress = job.progress();
      const state = await job.getState();
      const attempts = job.attemptsMade;
      const failedReason = job.failedReason;

      let status = "unknown";
      if (state === "completed") {
        status = "completed";
      } else if (state === "failed") {
        status = "failed";
      } else if (state === "active") {
        status = "processing";
      } else if (state === "waiting" || state === "delayed") {
        status = "queued";
      }

      const jobData = job.data;
      const jobResult =
        state === "completed" ? await job.returnvalue : null;

      return res.status(200).json(
        Response.userSuccessResp("Job status retrieved successfully", {
          jobId,
          status,
          progress: typeof progress === "number" ? progress : 0,
          incidentCount: jobData.incidentCount,
          startDate: jobData.startDate || null,
          endDate: jobData.endDate || null,
          attempts,
          failedReason: failedReason || null,
          result: jobResult || null,
        })
      );
    } catch (error) {
      logger.error("Error retrieving job status:", error);
      next(new AppError("Failed to retrieve job status", 500));
    }
  }
}

export default new IncidentsService();





