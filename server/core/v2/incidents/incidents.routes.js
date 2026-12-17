import { getSackLoadingLogs, getSackVehicleNumbers } from "./sackLoadingLogs.js";
import express from "express";
import incidentsController from "./incidents.controller.js";
import incidentsService from "./incidents.service.js";
import {
  viewAccessCheck,
  editAccessCheck,
  createAccessCheck,
  deleteAccessCheck,
} from "../../../middlewares/permissionMiddleware.js";
import multer from "multer";
import solderLineService from "./solderLine.service.js";
import { getHygieneAnalytics, getHygieneLogFilters } from "./hygieneAnalytics.service.js";
const upload = multer();

const router = express.Router();
router.get("/logs/door-access", viewAccessCheck, (req, res, next) => incidentsService.getDoorAccessLogs(req, res, next));
router.patch("/logs/door-access/:id/review", (req, res, next) => incidentsService.reviewDoorAccessLog(req, res, next));
router.get("/logs/sack-loading-unloading/numbers", viewAccessCheck, getSackVehicleNumbers);
router.get("/logs/sack-loading-unloading", viewAccessCheck, getSackLoadingLogs);
router.get("/logs/machine-ops-detection", viewAccessCheck, incidentsController.getMachineOpsDetectionLogs);
router.get("/logs/theft", viewAccessCheck, incidentsController.getTheftDetectionLogs);
router.get("/logs/cash-movement", viewAccessCheck, incidentsController.getCashMovementLogs);
router.get("/logs/gender-age-detection", viewAccessCheck, incidentsController.getGenderAgeDetectionLogs);
router.get("/logs/emotion-detection", viewAccessCheck, incidentsController.getEmotionDetectionLogs);
router.get("/logs/person-posture-detection", viewAccessCheck, incidentsController.getPersonPostureDetectionLogs);
router.get("/logs/person-sitting-on-can", viewAccessCheck, incidentsController.getPersonSittingOnCanLogs);
router.get("/logs/suspended-load", viewAccessCheck, incidentsController.getSuspendedLoadLogs);
router.get("/logs/cans-stack-detection", viewAccessCheck, incidentsController.getCansStackDetectionLogs);
router.get('/hygiene-analytics', viewAccessCheck, getHygieneAnalytics);
router.get('/logs/hygiene-sanitation-food-safety-detection/filters', viewAccessCheck, getHygieneLogFilters);

router.get('/logs/box-packing-detection', viewAccessCheck, incidentsController.getBoxPackingDetectionLogs);

router.post("/create", createAccessCheck, incidentsController.createIncidents);
// Solder Line (deskSolarShoulderDetection) pages: alerts + hourly throughput in
// one call. DS posts panels through /create (see recordSolderPanel).
router.get("/solder-line", viewAccessCheck, (req, res, next) => solderLineService.getSolderLine(req, res, next));
router.post("/", viewAccessCheck, incidentsController.getAllIncidents);
router.get(
  "/getIncident",
  viewAccessCheck,
  incidentsController.getAllIncidentsById,
);
router.put("/:id", editAccessCheck, incidentsController.updateIncident);
router.patch(
  "/:id/details",
  editAccessCheck,
  incidentsController.editIncidentDetails,
);
router.delete(
  "/delete-by-incidentIds",
  deleteAccessCheck,
  upload.single("file"),
  incidentsController.deleteIncidentsByIds,
);
router.delete(
  "/:id",
  deleteAccessCheck,
  upload.single("file"),
  incidentsController.deleteIncident,
);

router.post(
  "/getIncidentsDetails",
  viewAccessCheck,
  incidentsController.getIncidentsDetails,
);
router.post(
  "/update-report-status",
  editAccessCheck,
  incidentsController.updateReportStatus,
);

router.get(
  "/getIncidentLists",
  viewAccessCheck,
  incidentsController.getIncidentLists,
);

router.post("/deskAbsenceData",viewAccessCheck,incidentsController.deskAbsenceData);

router.post("/guardAbsenceData",viewAccessCheck,incidentsController.guardAbsenceData);

router.get(
  "/logs/vehicle-detection",
  viewAccessCheck,
  incidentsController.getVehicleDetectionLogs,
);
router.get(
  "/logs/vehicle-detection/numbers",
  viewAccessCheck,
  incidentsController.getVehicleNumbers,
);
router.get(
  "/logs/conveyor-detection",
  viewAccessCheck,
  incidentsController.getConveyorDetectionLogs,
);
router.get(
  "/logs/crusher-detection",
  viewAccessCheck,
  incidentsController.getCrusherDetectionLogs,
);
router.get(
  "/logs/water-spillage-detection",
  viewAccessCheck,
  incidentsController.getWaterSpillageDetectionLogs,
);
router.get(
  "/logs/fire-smoke-detection",
  viewAccessCheck,
  incidentsController.getFireSmokeDetectionLogs,
);
router.get(
  "/logs/person-fall-sick-detection",
  viewAccessCheck,
  incidentsController.getPersonFallSickDetectionLogs,
);
router.get(
  "/logs/pit-barricade-detection",
  viewAccessCheck,
  incidentsController.getPitBarricadeDetectionLogs,
);
router.get(
  "/logs/working-at-height-detection",
  viewAccessCheck,
  incidentsController.getWorkingAtHeightDetectionLogs,
);
router.get(
  "/logs/oil-leakage-detection",
  viewAccessCheck,
  incidentsController.getOilLeakageDetectionLogs,
);
router.get(
  "/logs/equipment-oil-leakage-detection",
  viewAccessCheck,
  incidentsController.getEquipmentOilLeakageDetectionLogs,
);
router.get(
  "/logs/vehicle-fuel-oil-leakage-detection",
  viewAccessCheck,
  incidentsController.getVehicleFuelOilLeakageDetectionLogs,
);
router.get(
  "/logs/unauthorized-parking-detection",
  viewAccessCheck,
  incidentsController.getUnauthorizedParkingDetectionLogs,
);
router.get(
  "/logs/gunny-bags-materials-wrong-location-detection",
  viewAccessCheck,
  incidentsController.getGunnyBagsMaterialsWrongLocationDetectionLogs,
);
router.get(
  "/logs/sand-dust-waste-scrap-disposal-detection",
  viewAccessCheck,
  incidentsController.getSandDustWasteScrapDisposalDetectionLogs,
);
router.get(
  "/logs/unauthorized-animal-entry-detection",
  viewAccessCheck,
  incidentsController.getUnauthorizedAnimalEntryDetectionLogs,
);
router.get(
  "/logs/spills-dirty-messy-areas-detection",
  viewAccessCheck,
  incidentsController.getSpillsDirtyMessyAreasDetectionLogs,
);
router.get(
  "/logs/hygiene-sanitation-food-safety-detection",
  viewAccessCheck,
  incidentsController.getHygieneSanitationFoodSafetyDetectionLogs,
);
router.get(
  "/logs/lighting-visibility-site-conditions-detection",
  viewAccessCheck,
  incidentsController.getLightingVisibilitySiteConditionsDetectionLogs,
);
router.get(
  "/logs/loading-unloading-stock-counting-detection/numbers",
  viewAccessCheck,
  incidentsController.getLoadingUnloadingStockCountingVehicleNumbers,
);
router.get(
  "/logs/loading-unloading-stock-counting-detection/box-types",
  viewAccessCheck,
  incidentsController.getLoadingUnloadingStockCountingBoxTypes,
);
router.get(
  "/logs/loading-unloading-stock-counting-detection/analytics",
  viewAccessCheck,
  incidentsController.getLoadingUnloadingStockCountingAnalytics,
);
router.get(
  "/logs/loading-unloading-stock-counting-detection",
  viewAccessCheck,
  incidentsController.getLoadingUnloadingStockCountingLogs,
);
router.get("/logs/uniform-detection", viewAccessCheck, incidentsController.getUniformDetectionLogs);

router.get(
  "/logs/blurred-camera-detection",
  viewAccessCheck,
  incidentsController.getBlurredCameraDetectionLogs,
);
router.get(
  "/logs/unauthorized-access",
  viewAccessCheck,
  incidentsController.getUnauthorizedAccessLogs,
);
router.get(
  "/logs/door-detection",
  viewAccessCheck,
  incidentsController.getDoorDetectionLogs,
);
router.get(
  "/logs/vehicle-count",
  viewAccessCheck,
  incidentsController.getVehicleCountLogs,
);
router.get(
  "/logs/person-count",
  viewAccessCheck,
  incidentsController.getPersonCountLogs,
);
router.get(
  "/logs/line-crossing",
  viewAccessCheck,
  incidentsController.getLineCrossingLogs,
);
router.delete(
  "/logs/line-crossing",
  deleteAccessCheck,
  incidentsController.deleteLineCrossingLogs,
);
router.post(
  "/logs/desk-absence",
  viewAccessCheck,
  incidentsController.getDeskAbsenceLogs,
);
router.post(
  "/logs/guard-sleeping",
  viewAccessCheck,
  incidentsController.getGuardSleepingLogs,
);
router.post(
  "/logs/car-model-detection",
  viewAccessCheck,
  incidentsController.getCarModelDetectionLogs,
);
router.post(
  "/logs/cylinder-detection",
  viewAccessCheck,
  incidentsController.getCylinderDetectionLogs,
);
router.post(
  "/logs/vehicle-check-in-out",
  viewAccessCheck,
  incidentsController.getVehicleCheckInOutLogs,
);
// The sub-rows behind one expanded vehicle.
router.post(
  "/logs/vehicle-check-in-out/manual-checkout",
  (req, res, next) => incidentsController.manualVehicleCheckout(req, res, next),
);
router.post(
  "/logs/vehicle-check-in-out/history",
  viewAccessCheck,
  incidentsController.getVehicleCheckInOutHistory,
);
// Distinct plates for the check-in/out plate filter -- driven by
// vehicleCheckInOut incidents, not car-model detection.
router.get(
  "/logs/vehicle-check-in-out/numbers",
  viewAccessCheck,
  incidentsController.getVehicleCheckInOutNumbers,
);
router.patch(
  "/logs/car-model-detection/:id",
  editAccessCheck,
  incidentsController.updateCarModelDetectionDetails,
);
router.get(
  "/logs/car-model-detection/numbers",
  viewAccessCheck,
  incidentsController.getCarModelVehicleNumbers,
);

router.get(
  "/logs/desk-absence/filter/zone-names",
  viewAccessCheck,
  incidentsController.getDeskAbsenceZoneNames,
);

router.post(
  "/delete-by-admin-and-date",
  deleteAccessCheck,
  incidentsController.deleteIncidentsByAdminAndDateRange,
);

router.get(
  "/deletion-status/:jobId",
  viewAccessCheck,
  incidentsController.getDeletionJobStatus,
);

export default router;
