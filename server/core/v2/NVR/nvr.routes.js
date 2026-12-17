import { cacheReads } from "../../../services/apiCache.service.js";
import express from "express";
import NVRController from "./nvr.controller.js";
import {
  viewAccessCheck,
  editAccessCheck,
  createAccessCheck,
  deleteAccessCheck,
} from "../../../middlewares/permissionMiddleware.js";

const router = express.Router();

router.get("/locations", viewAccessCheck, cacheReads.nvrs, NVRController.getNVRLocations);
router.get("/", viewAccessCheck, cacheReads.nvrs, NVRController.getAllNvrs);
router.get("/all-nvrs", viewAccessCheck, NVRController.allNvrs);
router.post("/register", createAccessCheck, NVRController.registerNvr);
router.post("/register-and-fetch", createAccessCheck, NVRController.registerAndFetchCameras);
router.post("/direct", createAccessCheck, NVRController.createDirectNvr);
router.patch("/direct/:id", editAccessCheck, NVRController.updateDirectNvr);
router.post("/add-cameras", createAccessCheck, NVRController.addSelectedCameras);
router.post("/add-nvr", createAccessCheck, NVRController.addNvr);
router.get("/edit/:nvrId", editAccessCheck, NVRController.editNvrCameras);
router.delete("/camera/:cameraId", deleteAccessCheck, NVRController.removeCamera);
router.delete("/:nvrId/cameras/:localChannelId", deleteAccessCheck, NVRController.removeInstallerCamera);
router.get(
  "/with-channels",
  viewAccessCheck,
  NVRController.getNVRsWithChannels
);
router.patch("/refetch/:id", editAccessCheck, NVRController.updateNvrChannels);
router.get("/delete-all", deleteAccessCheck, NVRController.deleteAllNvrs);
router.patch("/:id", editAccessCheck, NVRController.updateNvr);
router.delete("/:id", deleteAccessCheck, NVRController.deleteNvr);
router.get("/:id", viewAccessCheck, NVRController.getNvrById);

export default router;
