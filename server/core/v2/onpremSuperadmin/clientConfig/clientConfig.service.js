import mongoose from "mongoose";
import Response from "../../../../utils/response.js";
import logger from "../../../../utils/logger.js";
import adminModel from "../../admin/admin.model.js";
import channelModel from "../../channels/channels.model.js";
import NVRModel from "../../NVR/nvr.model.js";
import allocationModel from "../../clientConfig/clientDetectionAllocation.model.js";
import cameraDetectionModel from "../../clientConfig/clientCameraDetection.model.js";
import { DETECTION_TYPES } from "../../../../constants/detectionTypes.js";
import { resolveDetectionTypes } from "../detectionCatalog/detectionTypes.resolver.js";
import { redis } from "../../../../utils/database.js";

const PERSON_MOVEMENT = "personMovementSettings";
const ANONYMOUS_MOVEMENT = "personTrackingNoFaceAuthSettings";
const PERSON_INTELLIGENCE = "personTrackingIntelligenceSettings";
const MOVEMENT_MODES = [PERSON_MOVEMENT, ANONYMOUS_MOVEMENT, PERSON_INTELLIGENCE];

const MODULE_KEYS = {
  mattressMeasurement: [
    "measurementLogs",
    "raspberryPiDevices",
    "measurementCalibration",
  ],
  solarLineQc: ["solderLine", "solderAlertLogs", "operatorReports"],
  boxPackingQc: ["boxPacking", "packingAlertLogs", "boxPackingReports"],
};

const normalizeModuleConfig = (moduleConfig = {}) => Object.fromEntries(
  Object.entries(MODULE_KEYS).map(([moduleKey, pageKeys]) => [
    moduleKey,
    Object.fromEntries(pageKeys.map((pageKey) => [
      pageKey,
      moduleKey === "boxPackingQc"
        ? moduleConfig?.[moduleKey]?.[pageKey] !== false
        : moduleConfig?.[moduleKey]?.[pageKey] === true,
    ])),
  ]),
);

class ClientConfigService {
  // GET /client/config/:adminId
  // Returns the Client Configuration screen: stat cards + Detection Assignment table.
  async getConfig(req, res) {
    try {
      const { adminId } = req.params;
      if (!mongoose.isValidObjectId(adminId)) {
        return res.status(400).send(Response.userFailResp("Invalid adminId"));
      }

      const admin = await adminModel.findById(adminId).lean();
      if (!admin) {
        return res.status(404).send(Response.notFoundResp("Client not found"));
      }

      const [existing, configuredCount, totalChannels, liveChannels] = await Promise.all([
        allocationModel.find({ adminId }).lean(),
        // A camera is "configured" once any detection is enabled on it — the
        // channel pre-save sets control=1 in that case.
        channelModel.countDocuments({ userId: admin.user_id, control: 1 }),
        channelModel.countDocuments({ userId: admin.user_id }),
        // Live per-detection usage, read straight off the client's cameras.
        // The allocation numbers below are a cap; this is what the client is
        // actually running against it, so the screen can show "3 of 5 in use"
        // and warn when an allocation is set below what is already deployed.
        channelModel.find({ userId: admin.user_id }).select("detections").lean(),
      ]);

      const byType = Object.fromEntries(existing.map((a) => [a.settingType, a]));
      const sharesMovementAllocation = !byType[ANONYMOUS_MOVEMENT] && byType[PERSON_MOVEMENT]?.enabled === true;
      const enabledMovement = [PERSON_MOVEMENT, ANONYMOUS_MOVEMENT].map(type => byType[type]).filter(row => row?.enabled);
      const movementUsage = liveChannels.filter(channel =>
        MOVEMENT_MODES.some(type => channel.detections?.[type]?.enabled === true)).length;

      // settingType -> number of cameras currently running it.
      const usageByType = {};
      let licenseInUse = 0;
      for (const channel of liveChannels) {
        let consumes = false;
        for (const [settingType, detection] of Object.entries(channel.detections || {})) {
          if (detection?.enabled !== true) continue;
          consumes = true;
          usageByType[settingType] = (usageByType[settingType] || 0) + 1;
        }
        if (consumes) licenseInUse += 1;
      }

      // The detection list comes from the shared catalog the client backend
      // publishes, NOT this service's own DETECTION_TYPES copy — that copy had
      // drifted and was silently hiding detections (Car Model Detection existed
      // in the client backend but not here, so it could never be licensed).
      const catalog = await resolveDetectionTypes();

      // One row per known detection type; default 0 / disabled if never saved.
      const detections = catalog.detections.map(({ settingType, name, dsSupported }) => {
        const isMovement = settingType === PERSON_MOVEMENT;
        const isAnonymousMovement = settingType === ANONYMOUS_MOVEMENT;
        const isIntelligence = settingType === PERSON_INTELLIGENCE;
        const inheritsAllocation = isIntelligence || (sharesMovementAllocation && isAnonymousMovement);
        const a = inheritsAllocation ? byType[PERSON_MOVEMENT] : byType[settingType];
        return {
          settingType,
          name: admin.detectionDisplayNames?.[settingType] || name,
          displayName: admin.detectionDisplayNames?.[settingType] || null,
          cameraAllocation: isMovement
            ? Math.max(0, ...enabledMovement.map(row => row.cameraAllocation || 0))
            : a?.cameraAllocation || 0,
          enabled: isMovement ? enabledMovement.length > 0 : a?.enabled || false,
          camerasInUse: isMovement ? movementUsage : usageByType[settingType] || 0,
          ...(isMovement && byType[ANONYMOUS_MOVEMENT] ? { cameraModeAllocation: a?.cameraAllocation || 0 } : {}),
          ...(isAnonymousMovement || isIntelligence ? { allocationManagedBy: PERSON_MOVEMENT } : {}),
          // false = the detection engine does not exist in DS, so licensing it
          // here would never result in anything running.
          dsSupported: dsSupported ?? null,
        };
      });

      const stats = {
        totalCameras: admin.purchasedCameras || 0,
        configured: configuredCount,
        nonConfigured: Math.max(totalChannels - configuredCount, 0),
        detectionsEnabled: detections.filter((d) => d.enabled && !d.allocationManagedBy).length,
        // Cameras holding a camera-license slot right now (any detection on).
        licenseInUse,
        // True when some or all entries came from local defaults because the
        // published catalog is missing or out of date.
        detectionsStale: catalog.stale,
      };

      return res.send(
        Response.SuccessResp("Client config fetched", {
          client: {
            name: `${admin.name_f || ""} ${admin.name_l || ""}`.trim() || admin.login,
            email: admin.email,
          },
          stats,
          detections,
          modules: normalizeModuleConfig(admin.moduleConfig),
        })
      );
    } catch (err) {
      logger.error(`clientConfig getConfig: ${err.message}`);
      return res.send(Response.userFailResp("Failed to fetch client config", err.message));
    }
  }

  // PUT /client/config/:adminId/purchased-cameras   body: { purchasedCameras }
  async updatePurchasedCameras(req, res) {
    try {
      const { adminId } = req.params;
      const count = Number(req.body?.purchasedCameras);
      if (!mongoose.isValidObjectId(adminId)) {
        return res.status(400).send(Response.userFailResp("Invalid adminId"));
      }
      if (!Number.isInteger(count) || count < 0) {
        return res.status(400).send(Response.userFailResp("purchasedCameras must be a non-negative integer"));
      }

      const admin = await adminModel.findById(adminId).lean();
      if (!admin) {
        return res.status(404).send(Response.notFoundResp("Client not found"));
      }

      // Can't purchase more than the client's available cameras — cameras that
      // belong to an NVR the client STILL has. Channels from deleted NVRs are
      // not cleaned up (Camera.deleteMany on NVR delete is disabled), so a plain
      // per-user channel count would include orphans and over-report. Scope the
      // count to the admin's current NVR ids. includeInactive counts un-added
      // channels too (they're still available to allot).
      const nvrs = await NVRModel.find({ userId: admin.user_id }).select("_id").lean();
      const nvrIds = nvrs.map((n) => n._id);
      const availableCameras = nvrIds.length
        ? await channelModel
          .countDocuments({ userId: admin.user_id, nvrId: { $in: nvrIds } })
          .setOptions({ includeInactive: true })
        : 0;
      // if (count > availableCameras) {
      //   return res
      //     .status(400)
      //     .send(Response.userFailResp(`purchasedCameras exceeds available cameras (${availableCameras})`));
      // }

      // planCamerasGranted: true marks this as an EXPLICIT superadmin decision
      // — including count === 0 to deliberately block a client. Without it, a
      // client this screen has never touched before looks identical to one
      // just set to 0 on purpose (both are bare purchasedCameras: 0), and
      // server's own default-camera grant would silently overwrite the block
      // on that client's next login. See detectionLicense.service.js
      // grantPlanDefaultCameras.
      await adminModel.updateOne(
        { _id: adminId },
        { purchasedCameras: count, planCamerasGranted: true },
      );

      // Notify the client app (separate process) so connected users see the new
      // limit live. Fire-and-forget over Redis pub/sub — never blocks/fails the
      // response if Redis is unavailable.
      redis
        .publish(
          "purchasedCameras:update",
          JSON.stringify({ adminId, userId: admin.user_id, purchasedCameras: count }),
        )
        .catch((e) => logger.error(`purchasedCameras publish failed: ${e.message}`));

      return res.send(
        Response.SuccessResp("Purchased cameras updated", { purchasedCameras: count, availableCameras })
      );
    } catch (err) {
      logger.error(`clientConfig updatePurchasedCameras: ${err.message}`);
      return res.send(Response.userFailResp("Failed to update purchased cameras", err.message));
    }
  }

  // PUT /client/config/:adminId/detections/:settingType   body: { cameraAllocation, enabled }
  async updateDetectionAllocation(req, res) {
    try {
      const { adminId, settingType } = req.params;
      if (settingType === PERSON_INTELLIGENCE) {
        return res.status(400).send(Response.userFailResp("Person Intelligence uses the Person Movement Detection allocation"));
      }
      if (!mongoose.isValidObjectId(adminId)) {
        return res.status(400).send(Response.userFailResp("Invalid adminId"));
      }
      // Validate against the shared catalog for the same reason: a detection the
      // client backend supports must be settable here even if this service's
      // local constants have not caught up.
      const catalog = await resolveDetectionTypes();
      const catalogEntry = catalog.detections.find((d) => d.settingType === settingType);
      if (!catalogEntry && !DETECTION_TYPES[settingType]) {
        return res.status(400).send(Response.userFailResp(`Unknown detection type: ${settingType}`));
      }

      const admin = await adminModel.findById(adminId).lean();
      if (!admin) {
        return res.status(404).send(Response.notFoundResp("Client not found"));
      }

      const update = {};
      if (req.body?.cameraAllocation !== undefined) {
        const alloc = Number(req.body.cameraAllocation);
        if (!Number.isInteger(alloc) || alloc < 0) {
          return res.status(400).send(Response.userFailResp("cameraAllocation must be a non-negative integer"));
        }
        // Can't allocate more cameras than the client purchased.
        if (alloc > (admin.purchasedCameras || 0)) {
          return res
            .status(400)
            .send(Response.userFailResp(`cameraAllocation exceeds purchased cameras (${admin.purchasedCameras || 0})`));
        }
        update.cameraAllocation = alloc;
      }
      if (req.body?.enabled !== undefined) {
        update.enabled = Boolean(req.body.enabled);
      }
      // Zero cameras means the detection has no usable entitlement. Treat it
      // as a full revoke so the Redis subscriber stops it through DS on every
      // camera instead of leaving existing engines running indefinitely.
      if (update.cameraAllocation === 0) {
        update.enabled = false;
      }
      if (Object.keys(update).length === 0) {
        return res.status(400).send(Response.userFailResp("Provide cameraAllocation and/or enabled"));
      }

      const doc = await allocationModel.findOneAndUpdate(
        { adminId, settingType },
        { $set: update },
        { new: true, upsert: true, setDefaultsOnInsert: true }
      ).lean();

      const allocations = [doc];
      // New clients inherit the primary grant. Sync an existing separate grant
      // so upgrades continue to honour each mode's saved camera selections.
      if (settingType === PERSON_MOVEMENT) {
        const legacy = await allocationModel.findOneAndUpdate(
          { adminId, settingType: ANONYMOUS_MOVEMENT },
          { $set: { cameraAllocation: doc.cameraAllocation, enabled: doc.enabled } },
          { new: true },
        ).lean();
        if (legacy) allocations.push(legacy);
      }

      const removedCameraIds = [];
      for (const allocation of allocations) {
        removedCameraIds.push(...await this.applyAllocationToCameras({
          admin, allocation, allocationChanged: update.cameraAllocation !== undefined,
        }));
      }

      return res.send(
        Response.SuccessResp("Detection allocation updated", {
          settingType,
          name: admin.detectionDisplayNames?.[settingType] || catalogEntry?.name || DETECTION_TYPES[settingType],
          cameraAllocation: doc.cameraAllocation,
          enabled: doc.enabled,
          removedCameraIds: [...new Set(removedCameraIds)],
        })
      );
    } catch (err) {
      logger.error(`clientConfig updateDetectionAllocation: ${err.message}`);
      return res.send(Response.userFailResp("Failed to update detection allocation", err.message));
    }
  }

  async applyAllocationToCameras({ admin, allocation, allocationChanged }) {
    const { adminId, settingType, enabled, cameraAllocation, cameraSelectionConfigured } = allocation;

    // If an exact camera selection already exists and its allowance is
    // reduced, remove the most recently assigned camera(s) first. updatedAt
    // represents assignment order because enabling a row updates it. Each
    // removal is published as a camera-scoped revoke below so DS stops only
    // that detector on that camera.
    let removedCameraIds = [];
    if (
      allocationChanged &&
      enabled &&
      cameraSelectionConfigured
    ) {
      const activeCameraIds = await channelModel.distinct("_id", {
        userId: admin.user_id,
        isAdded: true,
      });
      const selected = await cameraDetectionModel
        .find({
          adminId,
          settingType,
          enabled: true,
          cameraId: { $in: activeCameraIds },
        })
        .sort({ updatedAt: -1, _id: -1 })
        .select("_id cameraId")
        .lean();
      const excess = Math.max(selected.length - cameraAllocation, 0);
      const removed = selected.slice(0, excess);

      if (removed.length) {
        await cameraDetectionModel.updateMany(
          { _id: { $in: removed.map((row) => row._id) } },
          { $set: { enabled: false } },
        );
        removedCameraIds = removed.map((row) => String(row.cameraId));

        for (const cameraId of removedCameraIds) {
          redis
            .publish(
              "detectionAllocation:update",
              JSON.stringify({
                scope: "camera",
                adminId,
                userId: admin.user_id,
                cameraId,
                settingType,
                enabled: false,
                // Unlike manually removing a camera reservation, reducing
                // the allocation removes an actual usable slot. The newest
                // assignment therefore has to stop if it is running.
                revokeRunningDetection: true,
              }),
            )
            .catch((error) =>
              logger.error(`automatic camera detection revoke publish failed: ${error.message}`),
            );
        }
      }
    }

    // Notify the client app (separate process) so connected users see the new
    // allocation live, exactly as purchased-cameras changes already do.
    // Without this a detection granted or revoked here stays invisible until
    // the user reloads. Fire-and-forget over Redis pub/sub — never blocks or
    // fails the response if Redis is unavailable.
    redis
      .publish(
        "detectionAllocation:update",
        JSON.stringify({
          adminId,
          userId: admin.user_id,
          settingType,
          cameraAllocation,
          enabled,
        }),
      )
      .catch((e) => logger.error(`detectionAllocation publish failed: ${e.message}`));

    return removedCameraIds;
  }

  // PUT /client/config/:adminId/modules/:moduleKey
  // Body contains the complete boolean leaf map for that module. Requiring the
  // complete map prevents an old/stale UI from accidentally leaving hidden
  // grants behind when the parent switch is turned off.
  async updateDetectionDisplayName(req, res) {
    try {
      const { adminId, settingType } = req.params;
      if (!mongoose.isValidObjectId(adminId)) {
        return res.status(400).send(Response.userFailResp("Invalid adminId"));
      }
      if (!/^[a-zA-Z][a-zA-Z0-9]*$/.test(settingType)) {
        return res.status(400).send(Response.userFailResp("Unknown detection type"));
      }
      const input = req.body?.displayName;
      const displayName = typeof input === "string" ? input.trim() : input;
      if (displayName !== null && (typeof displayName !== "string" || !displayName ||
          displayName.length > 80 || /[\x00-\x1f\x7f]/.test(displayName))) {
        return res.status(400).send(Response.userFailResp("Enter a display name between 1 and 80 characters"));
      }
      const catalog = await resolveDetectionTypes();
      const entry = catalog.detections.find((detection) => detection.settingType === settingType);
      if (!entry) return res.status(400).send(Response.userFailResp("Unknown detection type"));

      const key = `detectionDisplayNames.${settingType}`;
      const update = displayName === null ? { $unset: { [key]: 1 } } : { $set: { [key]: displayName } };
      const result = await adminModel.updateOne({ _id: adminId }, update, { runValidators: true });
      if (!result.matchedCount) return res.status(404).send(Response.notFoundResp("Client not found"));

      void redis.publish("detectionDisplayNames:update", JSON.stringify({ adminId }))
        .catch((error) => logger.error(`Detection display names publish failed: ${error.message}`));
      return res.send(Response.SuccessResp("Detection display name updated", {
        settingType,
        displayName,
        name: displayName || entry.name,
      }));
    } catch (error) {
      logger.error(`clientConfig updateDetectionDisplayName: ${error.message}`);
      return res.status(500).send(Response.userFailResp("Could not save the detection display name"));
    }
  }

  async updateModuleConfig(req, res) {
    try {
      const { adminId, moduleKey } = req.params;
      if (!mongoose.isValidObjectId(adminId)) {
        return res.status(400).send(Response.userFailResp("Invalid adminId"));
      }
      const pageKeys = MODULE_KEYS[moduleKey];
      if (!pageKeys) {
        return res.status(400).send(Response.userFailResp(`Unknown module: ${moduleKey}`));
      }

      const supplied = req.body?.permissions;
      if (!supplied || typeof supplied !== "object" || Array.isArray(supplied)) {
        return res.status(400).send(Response.userFailResp("permissions must be an object"));
      }
      const unknown = Object.keys(supplied).filter((key) => !pageKeys.includes(key));
      if (unknown.length) {
        return res.status(400).send(Response.userFailResp(`Unknown module permission: ${unknown[0]}`));
      }
      if (pageKeys.some((key) => typeof supplied[key] !== "boolean")) {
        return res.status(400).send(Response.userFailResp("Every module permission must be a boolean"));
      }

      const permissions = Object.fromEntries(pageKeys.map((key) => [key, supplied[key]]));
      const admin = await adminModel.findByIdAndUpdate(
        adminId,
        { $set: { [`moduleConfig.${moduleKey}`]: permissions } },
        { new: true },
      ).lean();
      if (!admin) {
        return res.status(404).send(Response.notFoundResp("Client not found"));
      }

      redis
        .publish(
          "moduleConfig:update",
          JSON.stringify({ adminId, userId: admin.user_id, moduleKey, permissions }),
        )
        .catch((error) => logger.error(`moduleConfig publish failed: ${error.message}`));

      return res.send(Response.SuccessResp("Module configuration updated", {
        moduleKey,
        permissions,
      }));
    } catch (err) {
      logger.error(`clientConfig updateModuleConfig: ${err.message}`);
      return res.send(Response.userFailResp("Failed to update module configuration", err.message));
    }
  }
}

export default new ClientConfigService();
