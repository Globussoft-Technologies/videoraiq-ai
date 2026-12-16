import Channel from "./channels.model.js";
import crypto from "node:crypto";
import logger from "../../../utils/logger.js";
import Response from "../../../utils/response.js";
import { refreshLogsConfiguration } from "../logsConfiguration/logsConfiguration.service.js";
import NVR from "../NVR/nvr.model.js";
import channelsValidate from "./channels.validate.js";
import mongoose from "mongoose";
import { decrypt } from "../../../utils/cryptoUtils.js";
import DigestFetch from "digest-fetch";
import { parseXml } from "../../../utils/xmlParse.js";
import {
  DETECTION_TYPES,
  toPopulateDetections,
} from "../../../constants/detectionTypes.js";
import { DetectionSetting } from "../detectionSettings/detectionSettings.model.js";
import DeleteService from "../../../services/delete.service.js";
import { logDeviceDeletion } from "../../../services/deviceDeletionLog.service.js";
import AuthorizedUsers from "../authorizedUsers/authorizedUsers.model.js";
import {
  buildRTSPUrl,
  buildStreamingUrl,
  generatePlayBackUrl,
  getStreamingUrl,
  isInstallerManaged,
  killCurrentPlayBack,
  resolvePlaybackHost,
} from "../../../utils/rtspStream.js";
import { getHoneywellPlaybackManifest, fetchHoneywellPlaybackSegment, keepHoneywellPlaybackAlive } from "../NVR/honeywellTvt.js";
import {
  parseCompactDeviceTime,
  searchSecurusRecordings,
  securusPlaybackSearchStart,
  selectSecurusPlaybackRecordings,
  toCompactDeviceTime,
  toDeviceLocalIso,
} from "../NVR/securusDvrip.js";
import {
  getSecurusPlaybackThumbnail,
  securusPreviewWindow,
  serveSecurusPlaybackFile,
  startSecurusPlaybackSession,
} from "../NVR/securusPlayback.js";
import {
  buildNvrPreviewSource,
  getAnimatedPlaybackPreview,
  PREVIEW_DURATION_SECONDS,
} from "../NVR/playbackPreview.js";
import { isapiPrefix } from "../NVR/isapiPrefix.js";
import { redis } from "../../../utils/database.js";

// proxyId -> last keepalive timestamp (ms), see getHoneywellPlaybackSegment.
const honeywellKeepaliveAt = new Map();
import adminModel from "../admin/admin.model.js";
import departmentsModel from "../departments/departments.model.js";
import pythonService from "../../../services/python.service.js";
import {
  manualOverrideFor,
  resolveDesiredDetectionState,
  buildGlobalScheduleIndex,
} from "../../../services/detectionSchedule.resolver.js";
import DetectionSettingService from "../detectionSettings/detectionSettings.service.js";
import DetectionSettingsValidation from "../detectionSettings/detectionSettings.validate.js";
import Recipient from "../verifyRecipients/recipients.model.js";
import config from "config"
import {
  assertCanEnableDetection,
  getAllowedDetectionTypes,
  getLicenseState,
  stripUnlicensedDetections,
  stripUnlicensedDetectionsFromList,
} from "../clientConfig/detectionLicense.service.js";
import { AuditEvent } from "../agentActions/agentActions.model.js";
import { rejectAgentGatewayBypass } from "../agentActions/agentGateway.js";
const APP_ENV = config.get("APP_ENV");
const isLocalAppEnv = (appEnv) => appEnv === "local" || appEnv === "onprem";

const resolveAppEnv = async (userId) => {
  if (!userId) return APP_ENV;
  const admin = await adminModel
    .findOne({ user_id: String(userId) })
    .select("appEnv")
    .lean();
  return admin?.appEnv || APP_ENV;
};

// Licensing refusal -> HTTP. 403 with the human message the UI shows verbatim,
// plus the machine-readable code and the cameras currently holding the slot so
// the client can offer "deselect one and continue" instead of a dead end.
const licenseDeniedResponse = (res, verdict) =>
  res.status(403).json(
    Response.accessDeniedResp(verdict.message, {
      code: verdict.code,
      limit: verdict.limit,
      inUse: verdict.inUse,
      cameras: verdict.cameras,
    })
  );

const isMongoObjectId = (value) => /^[a-f\d]{24}$/i.test(String(value || "").trim());

// The interactive playback URL is already a server-generated media URL. It is
// a useful preview fallback when a camera's direct NVR archive URL is missing
// or the NVR refuses a short RTSP seek. Keep this narrowly scoped to the
// configured playback host and generated /playback/ manifests so the preview
// endpoint cannot be turned into an arbitrary URL fetcher.
async function resolveTrustedPlaybackPreview({ playbackUrl, playbackStartTime, previewTime, channel, nvr }) {
  if (!playbackUrl || !playbackStartTime) return null;

  try {
    const playbackHost = await resolvePlaybackHost(channel?.userId, nvr?.domain);
    const trustedOrigin = new URL(playbackHost).origin;
    const parsed = new URL(playbackUrl, `${trustedOrigin}/`);
    const isGeneratedManifest = /\/playback\//i.test(parsed.pathname)
      && /\.(m3u8|mpd)$/i.test(parsed.pathname);

    if (parsed.origin !== trustedOrigin || !isGeneratedManifest) return null;

    const sourceStart = parseCompactDeviceTime(playbackStartTime);
    return {
      inputUrl: parsed.toString(),
      offsetSeconds: Math.max(0, (previewTime.getTime() - sourceStart.getTime()) / 1000),
    };
  } catch {
    return null;
  }
}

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

  const admin = await adminModel.findOne({ user_id: resolvedUserId }).select("_id").lean();
  return admin?._id ? String(admin._id) : (adminId ? String(adminId) : undefined);
};

function escapeRegex(value = "") {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildCaseInsensitiveLocationMatch(values = []) {
  const normalized = [...new Set(
    (Array.isArray(values) ? values : [])
      .map((value) => String(value || "").trim())
      .filter(Boolean)
  )];

  if (!normalized.length) return { $in: [] };
  return {
    $in: normalized.map((value) => new RegExp(`^${escapeRegex(value)}$`, "i")),
  };
}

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

class ChannelService {
  async updateChannel(req, res, _next) {
    try {
      if (rejectAgentGatewayBypass(req, res)) return;
      const cameraId = req.params.id;
      const updates = { ...req.body };
      delete updates.detectionBulkPaused;
      delete updates.detectionBulkPauseExceptions;
      delete updates.subscriptionPaused;
      delete updates.detectionResumeTypes;

      let existingChannel = await Channel.findById(cameraId);
      if (!existingChannel) {
        return res.status(404).json(Response.notFoundResp("Channel not found"));
      }
      const beforeAudit = {
        control: existingChannel.control,
        detections: existingChannel.detections,
        configurationVersion: String(existingChannel.configurationVersion ?? 0),
      };

      const detectionFields = Object.keys(DETECTION_TYPES);

      // One snapshot for the whole request: every enable below is checked
      // against the same licensing state, so a single call cannot walk past the
      // cap by enabling several detections at once. Resolved lazily — most
      // updateChannel calls only rename a camera or set a department and never
      // reach an enable, and this costs two queries.
      let licenseStatePromise;
      const licenseState = () => {
        licenseStatePromise ||= getLicenseState({
          adminId: req?.verified?.userData?.adminId,
          userId: req?.verified?.userData?.user_id,
          channelUserId: existingChannel?.userId,
        });
        return licenseStatePromise;
      };

      if (updates?.detections) {
        const detectionFields = Object.keys(DETECTION_TYPES);

        for (const field of detectionFields) {
          const updateValue = updates.detections[field];

          if (
            updateValue !== undefined &&
            typeof updateValue.enabled === "boolean"
          ) {
            const linkedSettingId = existingChannel.detections?.[field]?.id;

            // ✅ 1. If enabling but no linked setting, throw error
            if (updateValue.enabled === true && !linkedSettingId) {
              return res
                .status(400)
                .json(
                  Response.userFailResp(
                    `Cannot enable ${DETECTION_TYPES[field]}: No Detection Setting is linked to this channel.`
                  )
                );
            }

            // ✅ 1b. Licensing gate — same rules as the toggle endpoint.
            if (updateValue.enabled === true) {
              const verdict = await assertCanEnableDetection({
                channelId: String(existingChannel._id),
                settingType: field,
                state: await licenseState(),
              });
              if (!verdict.ok) return licenseDeniedResponse(res, verdict);
            }

            // ✅ 2. Update the enabled flag in DetectionSetting
            if (linkedSettingId) {
              existingChannel.detections[field].enabled = updateValue?.enabled;
            }
          }
        }

        delete updates.detections; // prevent overwrite
      }

      if (
        typeof updates?.control === "number" &&
        (updates.control === 0 || updates.control === 1)
      ) {
        const newEnabledState = updates.control === 1;

        for (const field of detectionFields) {
          if (existingChannel.detections?.[field]?.id) {
            // Starting a camera turns every linked detector on at once — each
            // one still has to fit inside its own allocation.
            if (newEnabledState) {
              const verdict = await assertCanEnableDetection({
                channelId: String(existingChannel._id),
                settingType: field,
                state: await licenseState(),
              });
              if (!verdict.ok) return licenseDeniedResponse(res, verdict);
            }
            existingChannel.detections[field].enabled = newEnabledState;
          }
        }
      }

      if ("profile" in updates) {
        if (updates.profile === null || updates.profile === "") {
          // User wants to remove profile
          existingChannel.profile = undefined; // or null, based on schema
        } else {
          // User provided a new profile value
          existingChannel.profile = updates.profile;
        }
        delete updates.profile;
      }

      if ("customName" in updates) {
        if (updates.customName === null || updates.customName === "") {
          existingChannel.customName = undefined; // or null, depending on your schema default
        } else {
          existingChannel.customName = updates.customName;
        }
        delete updates.customName;
      }

      if (Array.isArray(updates?.department) && updates.department.length > 0) {
        existingChannel.department = updates.department;
        delete updates.department;
      }

      if (updates?.checkType) {
        const allowedTypes = ["checkin", "checkout", "none"];
        if (!allowedTypes.includes(updates.checkType)) {
          return res
            .status(400)
            .json(Response.userFailResp("Invalid checkType value"));
        }

        if (String(existingChannel.userId) === "32") {
          return res
            .status(403)
            .json(Response.userFailResp("This operation is not allowed."));
        }

        const attendanceAdminId = await resolveAdminObjectId({
          adminId: req?.verified?.userData?.adminId,
          userId: req?.verified?.userData?.user_id,
          channelUserId: existingChannel?.userId,
        });

        existingChannel.checkType = updates.checkType;

        // if (updates.checkType !== "none") {
        if (
          updates.checkType === "checkin" ||
          updates.checkType === "checkout"
        ) {
          await pythonService.registerChannel(
            existingChannel,
            updates.checkType,
            attendanceAdminId
          );
        }

        if (updates.checkType === "none") {
          await pythonService.stopDetection(cameraId, attendanceAdminId);
        }

        delete updates.checkType;
      }

      if (Object.hasOwn(updates, "attendanceEmailRecipients")) {
        const ids = updates.attendanceEmailRecipients;
        if (!['checkin', 'checkout'].includes(existingChannel.checkType) ||
            !Array.isArray(ids) || ids.some(id => !mongoose.isValidObjectId(id))) {
          return res.status(400).json(Response.userFailResp("Invalid attendance email recipients"));
        }
        const uniqueIds = [...new Set(ids.map(String))];
        const recipients = await Recipient.find({
          _id: { $in: uniqueIds },
          adminId: req?.verified?.userData?.adminId,
          type: "email",
          verified: true,
        }).select("_id");
        if (recipients.length !== uniqueIds.length) {
          return res.status(400).json(Response.userFailResp("Invalid attendance email recipients"));
        }
        existingChannel.attendanceEmailRecipients = uniqueIds;
        delete updates.attendanceEmailRecipients;
      }

      if (updates?.alerts?.length) {
        
        const validRecipients = await Recipient.find({
          _id: { $in: updates.alerts.map(id => new mongoose.Types.ObjectId(id)) },
          verified: true
        }).select("_id");
        
        if (validRecipients.length !== updates.alerts.length) {
          return res
            .status(400)
            .json(Response.userFailResp("Invalid alert IDs provided"));
        }

        const alerts = validRecipients.map(r => r._id);
        existingChannel.alerts = alerts;
        delete updates.alerts;
      }
      // ✅ Calculate final control state
      // const anyEnabled = detectionFields.some(
      //   (field) => existingChannel.detections?.[field]?.enabled === true
      // );
      // existingChannel.control = anyEnabled ? 1 : 0;

      // ✅ Apply other updates
      Object.assign(existingChannel, updates);

      const updatedCamera = await existingChannel.save();

      try {
        const auditAccountId = await resolveAdminObjectId({
          adminId: req?.verified?.userData?.adminId,
          userId: req?.verified?.userData?.user_id,
          channelUserId: updatedCamera?.userId,
        });
        if (isMongoObjectId(auditAccountId)) await AuditEvent.create({
          accountId: auditAccountId,
          source: req?.verified?.agentActionId ? "agent" : "product",
          actionId: req?.verified?.agentActionId && isMongoObjectId(req.verified.agentActionId) ? req.verified.agentActionId : null,
          actor: { subject: String(req?.verified?.userData?.memberId || req?.verified?.userData?.userId || req?.verified?.userData?.user_id || auditAccountId), source: req?.verified?.agentActionId ? "agent" : "product" },
          action: "product_channel_update",
          target: { channelId: String(cameraId) },
          before: beforeAudit,
          after: { control: updatedCamera.control, detections: updatedCamera.detections, configurationVersion: String(updatedCamera.configurationVersion ?? 0) },
          outcome: { status: "succeeded" },
          correlationId: String(req.header?.("x-correlation-id") || req.header?.("x-request-id") || crypto.randomUUID()),
          requestId: String(req.header?.("x-request-id") || crypto.randomUUID()),
        });
      } catch (auditError) {
        logger.error(`Channel audit write failed after successful update: ${auditError.message}`);
      }

      // Refresh logs configuration and broadcast to frontend if detections/checkType changed
      const adminId = req?.verified?.userData?.adminId || existingChannel?.userId;
      if (adminId) {
        refreshLogsConfiguration(adminId).catch((err) =>
          logger.error("Error refreshing logs configuration:", err)
        );
      }

      return res.status(200).json(
        Response.userSuccessResp("Channel updated successfully", {
          channel: updatedCamera,
        })
      );
    } catch (error) {
      // The DS attendance service refused the camera start/stop (checkType): show its own message.
      const ai = error?.response;
      if (ai) {
        const detail = ai.data?.detail ?? ai.data?.message;
        logger.error(`Update channel: AI service ${error.config?.url} returned ${ai.status}: ${String(JSON.stringify(ai.data ?? null)).slice(0, 500)}`);
        const status = ai.status === 503 ? 503 : 502;
        return res.status(status).json({
          statusCode: status,
          body: {
            status: "failed",
            message: typeof detail === "string" && detail.trim()
              ? `AI service: ${detail}`
              : `AI service did not respond (HTTP ${ai.status}). Try again shortly.`,
          },
        });
      }
      logger.error(error);
      return res
        .status(500)
        .json(Response.errorResp("Failed to update channel", error.message));
    }
  }

  async getAllChannels(req, res, _next) {
    try {
      let { user_id, adminId, memberId } = req?.verified?.userData;
      let authorizedChannel = req?.verified?.authorizedChannel?.channels || [];
      const {
        nvrId,
        _id,
        search,
        skip = 0,
        limit = 6,
        location = "",
        department = "",
        camType = "",
        engines = "",
        view,
      } = req.query;

      let adminData = await adminModel.findOne({ _id: adminId });
      user_id = adminData?.user_id;

      if (!user_id) {
        return res
          .status(400)
          .json(Response.errorResp("Missing required userId"));
      }
      // let nvrData = {};

      const filter = { userId: user_id };

      if (camType) {
        const types = camType.split(",").map((t) => t.trim());

        filter.checkType = types.length === 1 ? types[0] : { $in: types };
      }

      if (engines) {
        const selectedEngines = (Array.isArray(engines) ? engines : engines.split(","))
          .map((engine) => String(engine || "").trim())
          .filter(Boolean)
          .filter((engine) => Object.prototype.hasOwnProperty.call(DETECTION_TYPES, engine));

        if (selectedEngines.length > 0) {
          filter.$and = [
            ...(Array.isArray(filter.$and) ? filter.$and : []),
            {
              $or: selectedEngines.map((engine) => ({
                [`detections.${engine}.enabled`]: true,
              })),
            },
          ];
        }
      }

      if (_id) {
        const ids = Array.isArray(_id) ? _id : _id.split(",");
        filter._id = { $in: ids };
      }

      if (nvrId) {
        const nvrIds = Array.isArray(nvrId) ? nvrId : nvrId.split(",");
        filter.nvrId = { $in: nvrIds };
        // const nvr = await NVR.findById(nvrId).lean();
        // nvrData = nvr || {};
      }

      // if (search) {
      //   const searchRegex = new RegExp(search, "i");
      //   filter.$or = [{ name: searchRegex }, { customName: searchRegex }];
      // }

      if (search) {
        const searchRegex = new RegExp(search, "i");

        // 1️⃣ Match NVRs by name or location
        const matchedNvrs = await NVR.find({
          userId: user_id,
          $or: [{ nvrName: searchRegex }, { location: searchRegex }],
        })
          .select("_id")
          .lean();

        const matchedNvrIds = matchedNvrs.map((n) => n._id.toString());

        // 2️⃣ Match Departments by name
        const matchedDepartments = await departmentsModel
          .find({
            departmentName: searchRegex,
          })
          .select("_id")
          .lean();

        const matchedDeptIds = matchedDepartments.map((d) => d._id.toString());

        // 3️⃣ Combine all searchable fields
        filter.$or = [
          { name: searchRegex }, // Channel name
          { customName: searchRegex }, // Custom channel name
          ...(matchedNvrIds.length > 0
            ? [{ nvrId: { $in: matchedNvrIds } }]
            : []), // NVR name or location
          ...(matchedDeptIds.length > 0
            ? [{ department: { $in: matchedDeptIds } }]
            : []), // Department name
        ];
      }

      if (location && location !== "") {
        const locations = Array.isArray(location)
          ? location
          : location.split(",");

        const nvrs = await NVR.find({
          location: buildCaseInsensitiveLocationMatch(locations),
          userId: user_id,
        })
          .select("_id")
          .lean();

        if (nvrs.length === 0) {
          return res.status(200).json(
            Response.userSuccessResp("No channels found for this location", {
              total: 0,
              channels: [],
            })
          );
        }

        const locationNvrIds = nvrs.map((n) => n._id.toString());

        // ✅ if nvrId also provided, intersect both
        if (nvrId) {
          const inputNvrIds = (
            Array.isArray(nvrId) ? nvrId : nvrId.split(",")
          ).map(String);
          const validNvrIds = inputNvrIds.filter((id) =>
            locationNvrIds.includes(id)
          );

          if (validNvrIds.length === 0) {
            // No overlap between provided nvrId and location
            return res.status(200).json(
              Response.userSuccessResp(
                "No channels found for given NVR and location",
                {
                  total: 0,
                  channels: [],
                }
              )
            );
          }

          filter.nvrId = { $in: validNvrIds };
        } else {
          filter.nvrId = { $in: locationNvrIds };
        }
      }

      if (department && department !== "") {
        const deptIds = Array.isArray(department)
          ? department
          : department.split(",");
        filter.department = { $in: deptIds };
      }

      // A member with no authorized channels must see none, not every camera.
      if (memberId) {
        if (filter._id) {
          // Convert filter IDs to ObjectId
          const filterIds = filter._id.$in.map(
            (id) => new mongoose.Types.ObjectId(id)
          );

          // Intersect
          const finalIds = authorizedChannel.filter((id) =>
            filterIds.some((fId) => fId.equals(id))
          );

          filter._id = { $in: finalIds };
        } else {
          filter._id = { $in: authorizedChannel };
        }
      }

      const page = Channel.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip(parseInt(skip))
        .limit(parseInt(limit));

      if (view === "attendance-camera-options") {
        const [channels, total] = await Promise.all([
          page.select("_id name customName checkType department nvrId").populate("nvrId", "nvrName").lean(),
          Channel.countDocuments(filter),
        ]);
        return res.status(200).json(Response.userSuccessResp("Channels retrieved successfully", { total, channels }));
      }

      // Step 1: Fetch channels with top-level populate and lean
      const channels = await page
        .populate("nvrId")
        .populate("profile")
        .populate(toPopulateDetections)
        .populate("department")
        .lean();

      // Step 2: Collect all authorisedUser IDs
      const userIdsSet = new Set();

      channels.forEach((channel) => {
        const settingsList = [
          channel?.detections?.loiteringWithAuthSettings,
          channel?.detections?.unauthorizedAccessSettings,
          channel?.detections?.lineCrossingSettings,
        ];

        for (const settings of settingsList) {
          const authorisedUsers = settings?.settings?.authorisedUsers || [];
          authorisedUsers.forEach((id) => userIdsSet.add(id.toString()));
        }
      });

      const userIds = Array.from(userIdsSet);
      const authorisedUsersMap = {};

      // Step 3: Fetch all authorisedUsers in one query
      if (userIds.length > 0) {
        const authorisedUsers = await AuthorizedUsers.find({
          _id: { $in: userIds },
        }).lean();
        authorisedUsers.forEach((user) => {
          authorisedUsersMap[user._id.toString()] = user;
        });
      }

      // Step 4: Replace IDs with full user objects
      channels.forEach((channel) => {
        const settingsList = [
          channel?.detections?.loiteringWithAuthSettings,
          channel?.detections?.unauthorizedAccessSettings,
          channel?.detections?.lineCrossingSettings,
        ];

        for (const settings of settingsList) {
          if (settings?.settings?.authorisedUsers) {
            settings.settings.authorisedUsers =
              settings.settings.authorisedUsers.map(
                (id) => authorisedUsersMap[id.toString()] || id
              );
          }
        }
      });

      const total = await Channel.countDocuments(filter);

      // Zone status for the camera list's Engines chips: does a schedule (this
      // camera's own, or a matching NVR-level global one) govern each detector
      // that has been set up? Same "has a schedule at all" test the one-minute
      // runner uses in applyAllDetectionSchedules, so a chip's colour can never
      // disagree with what actually governs the detector.
      const globalScheduleIndex = await buildGlobalScheduleIndex({ userId: user_id });

      // Append streamingUrl
      const enrichedChannels = await Promise.all(
        channels.map(async (channel) => {
          const detections = channel.detections || {};
          for (const settingType of Object.keys(DETECTION_TYPES)) {
            const entry = detections[settingType];
            if (!entry?.id) continue; // no zone configured -> nothing to flag
            const hasCameraSchedule = Boolean(entry?.schedule);
            const hasGlobalSchedule = Boolean(globalScheduleIndex.find(channel, settingType));
            entry.isScheduled = hasCameraSchedule || hasGlobalSchedule;
          }

          const streamingUrl = await buildStreamingUrl(channel.nvrId, channel);
          // const nvr = channel.nvrId;

          // const uid = `${nvr?._id}-${channel?._id}`;
          // const streamEndpoint = channel?.streamEndpoint;
          // const mainStream =
          //   channel?.rtspChannels?.length > 0 ? channel.rtspChannels[0].id : "";

          // const rtspUrl = `rtsp://${nvr.username}:${decrypt(
          //   nvr.password
          // )}@${decrypt(nvr.ip)}:${nvr.rtspPort}${streamEndpoint}${mainStream}`;

          // !old
          // const rtspUrl = buildRTSPUrl(nvr, channel, "main");
          // const streamingUrl = await getStreamingUrl(uid, rtspUrl);

          // !new
          // const streamingUrl = `${nvr?.domain}/${channel?.streamingPath}`;

          return {
            ...channel,
            streamingUrl,
          };
        })
      );

      // Detection-visibility restriction: drop every detection this client is
      // not licensed for before the camera list leaves the server, so the
      // engine chips / filters built from camera.detections never surface one.
      const allowedTypes = await getAllowedDetectionTypes({
        adminId: req?.verified?.userData?.adminId,
        userId: user_id,
      });

      return res.status(200).json(
        Response.userSuccessResp("Channels retrieved successfully", {
          total,
          channels: stripUnlicensedDetectionsFromList(enrichedChannels, allowedTypes),
          // nvr: nvrData,
        })
      );
    } catch (err) {
      logger.error(err);
      return res
        .status(500)
        .json(
          Response.notFoundResp("Failed to retrieve channels", err.message)
        );
    }
  }

  async getChannelById(req, res, _next) {
    try {
      let { user_id, adminId } = req?.verified?.userData;
      const { id } = req.params;
      if (!id) {
        return res.status(400).json(Response.errorResp("Missing required id"));
      }

      let adminData = await adminModel.findOne({ _id: adminId });
      user_id = adminData?.user_id;

      const channel = await Channel.findOne({ _id: id })
        .populate("nvrId")
        .populate({
          path: "profile",
          populate: [
            { path: "createdBy" },
            { path: "defaultDetectionSettings.authorisedUsers" },
          ],
        })
        .populate(toPopulateDetections)
        .populate("department")
        .lean();
      if (!channel) {
        return res.status(404).json(Response.errorResp("Channel not found"));
      }
      const allowedTypes = await getAllowedDetectionTypes({
        adminId,
        userId: user_id,
        channelUserId: channel?.userId,
      });
      return res.status(200).json(
        Response.userSuccessResp("Channel retrieved successfully", {
          channel: stripUnlicensedDetections(channel, allowedTypes),
        })
      );
    } catch (err) {
      logger.error(err);
      return res
        .status(500)
        .json(Response.notFoundResp("Failed to retrieve channel", err.message));
    }
  }

  async getChannelsByNvr(req, res, _next) {
    try {
      const isSystem = req?.verified?.userData?.system || false;
      let authorizedChannel = req?.verified?.authorizedChannel?.channels || [];
      let memberId = req?.verified?.userData?.memberId;

      const { nvrId } = req.params;
      if (!nvrId) {
        return res
          .status(400)
          .json(Response.errorResp("Missing required nvrId"));
      }
      // Build query dynamically
      const query = { nvrId };
      if (memberId && !isSystem) {
        query._id = { $in: authorizedChannel };
      }

      const channels = await Channel.find(query)
        .populate(toPopulateDetections)
        .lean();
      const nvr = await NVR.findById(nvrId);

      // const nvrUsername = nvr?.username;
      // const nvrPassword = decrypt(nvr?.password);
      // const nvrIp = decrypt(nvr?.ip);
      // const rtspPort = nvr?.rtspPort;

      const enrichedChannels = await Promise.all(
        channels.map(async (channel) => {
          // const uid = `${nvr?._id}-${channel?._id}`;
          // const streamEndpoint = channel?.streamEndpoint;
          // const mainStream =
          //   channel?.rtspChannels.length > 0
          //     ? channel?.rtspChannels[0]?.id
          //     : "";

          // !old
          // const rtspUrl = buildRTSPUrl(nvr, channel, "main");
          // const streamingUrl = await getStreamingUrl(uid, rtspUrl);

          // !new
          // const streamingUrl = `${nvr?.domain}/${channel?.streamingPath}`;

          const streamingUrl = await buildStreamingUrl(nvr, channel);
          return {
            ...channel,
            streamingUrl,
          };
        })
      );

      let modifiedChannels = enrichedChannels;
      if (isSystem) {
        modifiedChannels = enrichedChannels.map((channel) => {
          let detections = channel?.detections
            ? Object.values(channel?.detections)
            : [];
          if (detections.length > 0) {
            detections = detections.map((detection) => {
              if (detection?.id) {
                return {
                  ...detection.id,
                  settings: {
                    ...detection?.id?.settings,
                    referencePoints:
                      detection?.id?.settings?.referencePoints?.[
                        channel?._id
                      ] || {},
                  },
                  enabled: detection?.enabled || false,
                };
              }
              return detection;
            });
          }
          return {
            cameraId: channel?._id,
            name: channel?.name,
            streamingUrl: channel?.streamingUrl,
            nvrId: channel?.nvrId,
            detections,
            userId: channel?.userId,
          };
        });
      }

      // Only the client UI is restricted. A `system` caller is the CV backend
      // reading the detectors it must actually run — filtering that would stop
      // engines that are already enabled, which is a licensing question the
      // superadmin settles by disabling them, not something a read should do.
      if (!isSystem) {
        const allowedTypes = await getAllowedDetectionTypes({
          adminId: req?.verified?.userData?.adminId,
          userId: req?.verified?.userData?.user_id,
          channelUserId: channels[0]?.userId,
        });
        modifiedChannels = stripUnlicensedDetectionsFromList(modifiedChannels, allowedTypes);
      }

      const finalPayload = {
        channels: modifiedChannels,
      };

      if (!isSystem) {
        finalPayload.nvr = nvr;
      }

      return res
        .status(200)
        .json(
          Response.userSuccessResp(
            "Channels retrieved successfully",
            finalPayload
          )
        );
    } catch (err) {
      console.log(err);
      logger.error(err);
      return res
        .status(500)
        .json(Response.errorResp("Failed to retrieve channels", err.message));
    }
  }

  async deleteChannel(req, res, _next) {
    try {
      const cameraId = req.params.id;

      const deletedCamera = await Channel.findByIdAndDelete(cameraId);
      // const deletedCamera = await DeleteService.deleteChannel(cameraId);

      if (!deletedCamera) {
        return res.status(404).json(Response.notFoundResp("Channel not found"));
      }
      await logDeviceDeletion("Camera", deletedCamera);
      return res
        .status(200)
        .json(Response.userSuccessResp("Channels deleted successfully"));
    } catch (error) {
      logger.error(error);
      return res
        .status(500)
        .json(Response.notFoundResp("Failed to delete channel", error.message));
    }
  }

  async bulkUpdateChannels(req, res, _next) {
    try {
      if (rejectAgentGatewayBypass(req, res)) return;
      const { ids, inReview, control, profile } = req.body;

      if (!Array.isArray(ids) || ids.length === 0) {
        return res
          .status(400)
          .json(Response.userFailResp("Channel IDs are required in an array."));
      }

      const updateFields = {};
      // if (typeof inReview === "boolean") updateFields["inReview"] = inReview;
      if ([0, 1].includes(control)) updateFields["control"] = control;

      if (profile) updateFields["profile"] = profile;

      if (Object.keys(updateFields).length === 0) {
        return res
          .status(400)
          .json(Response.userFailResp("No valid fields provided to update."));
      }

      const bulkOps = [];

      const principal = req.verified?.userData || {};
      const requestedOwnerId = principal.user_id || principal.userId;
      const allowed = new Set((req.verified?.authorizedChannel?.channels || []).map(String));
      if (principal.memberId && ids.some((id) => !allowed.has(String(id)))) {
        return res.status(403).json(Response.userFailResp("A requested camera is outside your scope."));
      }
      const channels = await Channel.find({ _id: { $in: ids }, ...(requestedOwnerId ? { userId: String(requestedOwnerId) } : {}) });
      if (channels.length !== new Set(ids.map(String)).size) {
        return res.status(403).json(Response.userFailResp("A requested camera is outside your scope."));
      }
      const ownerId = String(requestedOwnerId || channels[0]?.userId || "");
      if (!ownerId || channels.some((channel) => String(channel.userId) !== ownerId)) {
        return res.status(403).json(Response.userFailResp("Camera owner scope is required."));
      }
      const auditAccountId = await resolveAdminObjectId({ adminId: principal.adminId, userId: ownerId });

      // Starting cameras in bulk enables every linked detector on each of them.
      // Check against one snapshot, then account for each camera this request
      // newly licenses so a single bulk call cannot overshoot the limit.
      const licenseState =
        control === 1
          ? await getLicenseState({
              adminId: req?.verified?.userData?.adminId,
              userId: req?.verified?.userData?.user_id,
              channelUserId: channels[0]?.userId,
            })
          : null;

      for (const channel of channels) {
        const update = { $set: { ...updateFields }, $inc: { configurationVersion: 1 } };

        if ([0, 1].includes(control)) {
          const updatedDetections = {};
          const detections = channel.detections || {};

          for (const key of Object.keys(detections)) {
            const detection = detections[key];
            if (detection?.id) {
              if (control === 1) {
                const verdict = await assertCanEnableDetection({
                  channelId: String(channel._id),
                  settingType: key,
                  state: licenseState,
                });
                if (!verdict.ok) return licenseDeniedResponse(res, verdict);

                // Reserve the slots this camera is about to take so the next
                // camera in the loop sees them as spent.
                const entry = {
                  cameraId: String(channel._id),
                  name: channel.customName || channel.name || String(channel._id),
                };
                if (!licenseState.licenseCameras.some((c) => c.cameraId === entry.cameraId)) {
                  licenseState.licenseCameras.push(entry);
                }
                const forType = licenseState.byType.get(key) || [];
                if (!forType.some((c) => c.cameraId === entry.cameraId)) {
                  forType.push(entry);
                  licenseState.byType.set(key, forType);
                }
              }

              updatedDetections[key] = {
                ...detection,
                enabled: control === 1,
              };
            }
          }

          update.$set["detections"] = updatedDetections;
        }

        bulkOps.push({
          updateOne: {
            filter: { _id: channel._id },
            update,
          },
        });
      }

      if (bulkOps.length === 0) {
        return res
          .status(404)
          .json(Response.userFailResp("No matching channels found."));
      }

      const correlationId = crypto.randomUUID();
      const requestId = String(req.header?.("x-request-id") || correlationId);
      let modifiedCount = 0;
      for (let index = 0; index < bulkOps.length; index++) {
        const before = channels[index];
        const operation = bulkOps[index].updateOne;
        const version = Number(before.configurationVersion ?? 0);
        const updated = await Channel.findOneAndUpdate({
          ...operation.filter,
          ...(version === 0 ? { $or: [{ configurationVersion: 0 }, { configurationVersion: { $exists: false } }] } : { configurationVersion: version }),
        }, operation.update, { new: true });
        if (!updated) return res.status(409).json({ statusCode: 409, body: {
          status: "failed", errorCode: "STALE_CONFIGURATION", message: "A camera changed during the bulk update.", data: { modifiedCount, correlationId },
        } });
        modifiedCount++;
        if (isMongoObjectId(auditAccountId)) await AuditEvent.create({
          accountId: auditAccountId, source: req.verified?.agentActionId ? "agent" : "product",
          actionId: req.verified?.agentActionId || null,
          actor: { subject: String(principal.memberId || ownerId), adminId: String(auditAccountId) },
          action: "camera_bulk_update", target: { channelId: String(before._id) },
          before: { control: before.control, profile: before.profile, detections: before.detections, configurationVersion: String(version) },
          after: { control: updated.control, profile: updated.profile, detections: updated.detections, configurationVersion: String(updated.configurationVersion) },
          outcome: { status: "completed" }, correlationId, requestId,
        });
      }
      const result = { modifiedCount, matchedCount: modifiedCount, correlationId };

      return res.status(200).json(
        Response.userSuccessResp("Channels updated successfully", {
          modifiedCount: result.modifiedCount,
          channels: result,
        })
      );
    } catch (error) {
      logger.error(error);
      return res
        .status(500)
        .json(
          Response.notFoundResp("Failed to update channels", error.message)
        );
    }
  }
  async updateChannelConfiguration(req, res, _next) {
    try {
      if (rejectAgentGatewayBypass(req, res)) return;
      const { id: cameraId, detectionKey } = req.query;
      const updates = req.body;

      let { value, error } = channelsValidate.validateUpdateChannelConfig(
        updates.settings
      );
      if (error)
        return res.status(400).json(Response.userFailResp("Invalid detector settings", error.message));

      // Validate ObjectId
      if (!mongoose.Types.ObjectId.isValid(cameraId)) {
        return res.send(
          Response.userFailResp("Validation Failed", "Invalid camera ID")
        );
      }

      const beforeChannel = await Channel.findById(cameraId)
        .select("userId configurationVersion detections")
        .lean();
      if (!beforeChannel) return res.send(Response.userFailResp("Validation Failed", "Channel not found"));
      const beforeDetection = beforeChannel.detections?.[detectionKey] || null;

      // Licensing gate — this endpoint can flip `enabled` alongside the zone /
      // threshold settings, so it is an enable path like any other.
      if (updates.enabled === true) {
        const target = await Channel.findById(cameraId).select("userId").lean();
        const verdict = await assertCanEnableDetection({
          adminId: req?.verified?.userData?.adminId,
          userId: req?.verified?.userData?.user_id,
          channelUserId: target?.userId,
          channelId: String(cameraId),
          settingType: detectionKey,
        });
        if (!verdict.ok) return licenseDeniedResponse(res, verdict);
      }

      const updatePath = `detections.${detectionKey}`;

      const settingId = beforeDetection?.id;
      const detectionSetting = settingId ? await DetectionSetting.findById(settingId) : null;
      if (!detectionSetting) return res.send(Response.userFailResp("Validation Failed", "Detection setting not found"));
      const settingValues = detectionSetting.settings || (detectionSetting.settings = {});
      const settingAliases = {
        videoLinkRequirement: ["videoLinkRequirement"],
        video_min_length: ["video_min_length", "videoMinLength"],
        video_max_length: ["video_max_length", "videoMaxLength"],
        level_of_importance: ["level_of_importance", "levelOfImportance"],
        alertThreshold: ["alertThreshold"],
        faceAuth: ["faceAuth"],
        videoResolution: ["videoResolution"],
        referencePoints: ["referencePoints"],
      };
      for (const [field, aliases] of Object.entries(settingAliases)) {
        if (updates.settings[field] === undefined) continue;
        const destination = aliases.find((alias) => Object.prototype.hasOwnProperty.call(settingValues, alias)) || aliases[0];
        settingValues[destination] = updates.settings[field];
      }
      detectionSetting.markModified("settings");
      await detectionSetting.save();
      const updateFields = { [`${updatePath}.enabled`]: updates.enabled };

      // Update and return the updated detection config only
      const updatedChannel = await Channel.findOneAndUpdate(
        { _id: new mongoose.Types.ObjectId(cameraId) },
        { $set: updateFields, $inc: { configurationVersion: 1 } },
        {
          new: true,
          projection: { [`detections.${detectionKey}`]: 1, userId: 1, configurationVersion: 1, _id: 0 },
        }
      );

      if (!updatedChannel) {
        return res.send(
          Response.userFailResp("Validation Failed", "Channel not found")
        );
      }

      // Refresh logs configuration and broadcast to frontend
      const adminId = req?.verified?.userData?.adminId || updatedChannel?.userId;
      if (adminId) {
        refreshLogsConfiguration(adminId).catch((err) =>
          logger.error("Error refreshing logs configuration:", err)
        );
      }

      try {
        const auditAccountId = await resolveAdminObjectId({
          adminId: req?.verified?.userData?.adminId,
          userId: req?.verified?.userData?.user_id,
          channelUserId: updatedChannel?.userId || beforeChannel.userId,
        });
        if (isMongoObjectId(auditAccountId)) await AuditEvent.create({
          accountId: auditAccountId,
          source: req?.verified?.agentActionId ? "agent" : "product",
          actionId: req?.verified?.agentActionId && isMongoObjectId(req.verified.agentActionId) ? req.verified.agentActionId : null,
          actor: {
            subject: String(req?.verified?.userData?.memberId || req?.verified?.userData?.userId || req?.verified?.userData?.user_id || auditAccountId),
            memberId: req?.verified?.userData?.memberId ? String(req.verified.userData.memberId) : undefined,
            adminId: String(auditAccountId),
            source: req?.verified?.agentActionId ? "agent" : "product",
          },
          action: "product_detection_configuration_update",
          target: { channelId: String(cameraId), detectionType: String(detectionKey), settingId: beforeDetection?.id ? String(beforeDetection.id) : null },
          before: { enabled: beforeDetection?.enabled, settings: beforeDetection?.settings || null, configurationVersion: String(beforeChannel.configurationVersion ?? 0) },
          after: { enabled: updates.enabled, settings: updates.settings, configurationVersion: String(updatedChannel.configurationVersion ?? Number(beforeChannel.configurationVersion ?? 0) + 1) },
          outcome: { status: "succeeded" },
          correlationId: String(req.header?.("x-correlation-id") || req.header?.("x-request-id") || crypto.randomUUID()),
          requestId: String(req.header?.("x-request-id") || crypto.randomUUID()),
        });
      } catch (auditError) {
        logger.error(`Detection configuration audit write failed after successful update: ${auditError.message}`);
      }

      return res.status(200).json(
        Response.userSuccessResp("Channel updated successfully", {
          updatedDetection: updatedChannel.detections?.[detectionKey] || null,
        })
      );
    } catch (error) {
      logger.error(error);
      return res
        .status(500)
        .json(Response.errorResp("Failed to update channel", error.message));
    }
  }

  async getPlaybackUrl(req, res, _next) {
    try {
      const { channelId, startTime, endTime, sessionId } = req.body;

      if (!channelId || !startTime || !sessionId) {
        return res
          .status(400)
          .json(Response.userFailResp("Missing required parameters"));
      }

      if (!mongoose.Types.ObjectId.isValid(channelId)) {
        return res
          .status(400)
          .json(Response.userFailResp("Invalid channel ID"));
      }

      const channel = await Channel.findById(channelId);
      if (!channel || !channel.nvrId) {
        return res
          .status(404)
          .json(Response.notFoundResp("Channel or NVR not found"));
      }

      const nvr = await NVR.findById(channel.nvrId);
      if (!nvr) {
        return res.status(404).json(Response.notFoundResp("NVR not found"));
      }

      const brand = (nvr.brand || "").toLowerCase();

      // Tiandy: build RTSP playback URL directly from NVR — no external media server needed
      if (brand === "tiandy" && !isInstallerManaged(nvr)) {
        const ip = decrypt(nvr.ip);
        const username = nvr.username || "admin";
        const password = decrypt(nvr.password);
        const rtspPort = nvr.rtspPort || 554;
        const chId = channel.channelId;
        // normalise compact format 20260611T000000Z → 2026-06-11T00:00:00Z
        const normalise = (t) => /^\d{8}T\d{6}Z$/.test(t)
          ? `${t.slice(0,4)}-${t.slice(4,6)}-${t.slice(6,8)}T${t.slice(9,11)}:${t.slice(11,13)}:${t.slice(13,15)}Z`
          : t;
        const start = new Date(normalise(startTime)).toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
        const end   = new Date(normalise(endTime)).toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
        const playbackUrl = `rtsp://${encodeURIComponent(username)}:${encodeURIComponent(password)}@${ip}:${rtspPort}/${chId}/1?starttime=${start}&endtime=${end}`;
        return res.status(200).json(
          Response.userSuccessResp("Playback URL retrieved successfully", { playbackUrl })
        );
      }

      // Honeywell (TVT OEM): no RTSP playback exists on these NVRs — recordings
      // are only servable as HTTP DASH (.mpd manifest + .m4s segments), which
      // needs the NVR's own session cookie/csrf token on every segment fetch.
      // A browser <video>/dash.js can't attach those headers to a raw NVR URL,
      // so route it through our own proxy instead of handing back a bare link.
      if (brand === "honeywell" && !isInstallerManaged(nvr)) {
        const normalise = (t) => /^\d{8}T\d{6}Z$/.test(t)
          ? `${t.slice(0,4)}-${t.slice(4,6)}-${t.slice(6,8)}T${t.slice(9,11)}:${t.slice(11,13)}:${t.slice(13,15)}`
          : t;
        const start = new Date(normalise(startTime));
        const end = new Date(normalise(endTime));
        if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
          return res.status(400).json(Response.userFailResp("Invalid playback time"));
        }

        const honeywellIp = decrypt(nvr.ip);
        const honeywellUsername = nvr.username || "admin";
        const honeywellPassword = decrypt(nvr.password);
        const honeywellPort = nvr.port || 8000;

        let manifest;
        try {
          manifest = await getHoneywellPlaybackManifest({
            ip: honeywellIp,
            port: honeywellPort,
            username: honeywellUsername,
            password: honeywellPassword,
            channelId: channel.channelId,
            start,
            end,
          });
        } catch (playbackError) {
          logger.error(`Honeywell playback manifest failed for channel ${channel._id}:`, playbackError.message);
          if (playbackError.code === "HONEYWELL_PLAYBACK_MUTEX") {
            return res.status(409).json(
              Response.errorResp(
                "This Honeywell NVR can only play one recording at a time. Please wait a moment and try again.",
                playbackError.message,
              ),
            );
          }
          return res
            .status(502)
            .json(Response.errorResp("Failed to retrieve playback URL", playbackError.message));
        }

        // The NVR session (token/cookie/ip/port) is only good for THIS
        // playback id — every init.mp4/seg.m4s the browser requests must
        // reuse it (a fresh login per segment would each count as a new
        // playback attempt and trip the NVR's one-session "playback_mutex").
        // Cache it under our own proxy id so the segment route can look it
        // up without re-authenticating.
        const proxyId = `${channel._id}-${manifest.sessionId}`;
        await redis.set(
          `honeywell-playback:${proxyId}`,
          JSON.stringify({
            ip: honeywellIp,
            port: honeywellPort,
            sessionId: manifest.sessionId,
            token: manifest.token,
            cookie: manifest.cookie,
            // The manifest is type="static" (a fixed time range) — cache the
            // XML itself rather than re-deriving it. Re-fetching it later
            // with only ?id=&keepalive=1 (no chn/s/e/rec_type_arr) 400s;
            // those params were only known at creation time, right here.
            manifestXml: manifest.xml,
            manifestUrl: manifest.manifestUrl, // needed to build the keepalive ping
          }),
          "EX",
          3600, // matches the 1-hour manifest window TVT returns
        );

        // req.baseUrl carries the real mount path (e.g. "/api/v2/channel") —
        // hardcoding "/channel" here 404s in every deployment that prefixes
        // routes (confirmed live: the app mounts this router under /api/v2).
        const playbackUrl =
          `${req.protocol}://${req.get("host")}${req.baseUrl}/honeywell-playback/${proxyId}/stream.mpd` +
          `?token=${req.header("x-access-token")}`;
        return res.status(200).json(
          Response.userSuccessResp("Playback URL retrieved successfully", { playbackUrl })
        );
      }

      // Securus/XiongMai recordings are native DVRIP streams, not RTSP URLs.
      // Read them in this backend and expose an authenticated HLS session to
      // the existing browser player.
      if (brand === "securus" && !isInstallerManaged(nvr)) {
        const requestedStart = parseCompactDeviceTime(startTime);
        const requestedEnd = endTime
          ? parseCompactDeviceTime(endTime)
          : new Date(requestedStart.getTime() + 30 * 60 * 1000);
        if (requestedEnd <= requestedStart) {
          return res.status(400).json(Response.userFailResp("Invalid Securus playback range"));
        }
        // Securus recording files have variable lengths. Searching only a few
        // minutes backwards misses a file that began earlier but still covers
        // the requested cursor (for example a 09:32 file clicked at 09:41).
        // Query from the device-local day boundary, then select and clip only
        // the file(s) that actually cover the requested playback range.
        const searchStart = securusPlaybackSearchStart(requestedStart);
        const searchEnd = new Date(Math.min(
          requestedEnd.getTime(),
          requestedStart.getTime() + 30 * 60 * 1000,
        ));
        const recordings = await searchSecurusRecordings({
          ip: decrypt(nvr.ip),
          username: nvr.username || "admin",
          password: decrypt(nvr.password),
          channelId: channel.channelId,
          start: searchStart,
          end: searchEnd,
        });
        // Include the following files from the same query so continuous play
        // can cross the NVR's short physical recording-file boundaries. The
        // first descriptor is clipped to the requested time so the camera OSD
        // and the playback timeline begin at the same wall-clock timestamp.
        const selectedRecordings = selectSecurusPlaybackRecordings(
          recordings,
          requestedStart,
          requestedEnd,
        );
        if (selectedRecordings.length === 0) {
          return res.status(404).json(Response.notFoundResp("No Securus recording found for this range"));
        }

        const playback = await startSecurusPlaybackSession({
          ip: decrypt(nvr.ip),
          username: nvr.username || "admin",
          password: decrypt(nvr.password),
          recordings: selectedRecordings,
          key: `${channel._id}:${sessionId}`,
        });
        const playbackUrl =
          `${req.protocol}://${req.get("host")}${req.baseUrl}/securus-playback/${playback.id}/playlist.m3u8` +
          `?token=${encodeURIComponent(req.header("x-access-token") || "")}`;
        return res.status(200).json(
          Response.userSuccessResp("Playback URL retrieved successfully", { playbackUrl }),
        );
      }

      const effectiveAppEnv = await resolveAppEnv(channel?.userId);
      const camera_id = (isInstallerManaged(nvr) || isLocalAppEnv(effectiveAppEnv)) ? channel?.localChannelId :`${channel.nvrId}-${channel._id}`;

      // const nvrId = channel.nvrId;
      // const allChannels = await Channel.find({ nvrId });
      // await Promise.all(
      //   allChannels.map((ch) => killCurrentPlayBack(`${ch.nvrId}-${ch._id}`))
      // );
      // An admin can own NVRs across several sites, each fronted by its own
      // stream server, so target the host this NVR actually lives on rather
      // than the single account-level streamHost.
      const streamHost = await resolvePlaybackHost(channel?.userId, nvr?.domain);

      const rtspUrl = await generatePlayBackUrl(
        sessionId,
        camera_id,
        startTime,
        endTime,
        channel?.userId,
        streamHost,
      );

      if (!rtspUrl) {
        return res
          .status(502)
          .json(
            Response.errorResp(
              "Failed to retrieve playback URL",
              `Stream server ${streamHost} returned no playback url for camera ${camera_id}`
            )
          );
      }

      return res.status(200).json(
        Response.userSuccessResp("Playback URL retrieved successfully", {
          playbackUrl: /^https?:\/\//i.test(rtspUrl) ? rtspUrl : `${streamHost.replace(/\/+$/, "")}/${rtspUrl.replace(/^\/+/, "")}`,
        })
      );
    } catch (error) {
      logger.error(error);
      return res
        .status(500)
        .json(
          Response.errorResp("Failed to retrieve playback URL", error.message)
        );
    }
  }

  async getSecurusPlaybackFile(req, res, _next) {
    try {
      return await serveSecurusPlaybackFile(req, res);
    } catch (error) {
      logger.error("Securus playback proxy error:", error);
      return res.status(500).send("Failed to serve Securus playback");
    }
  }

  async getPlaybackPreview(req, res, _next) {
    try {
      const { channelId, time, playbackUrl, playbackStartTime } = req.body || {};
      if (!channelId || !time) {
        return res.status(400).json(Response.userFailResp("Missing channelId or preview time"));
      }
      if (!mongoose.Types.ObjectId.isValid(channelId)) {
        return res.status(400).json(Response.userFailResp("Invalid channel ID"));
      }

      const channel = await Channel.findById(channelId);
      if (!channel?.nvrId) {
        return res.status(404).json(Response.notFoundResp("Channel or NVR not found"));
      }
      const nvr = await NVR.findById(channel.nvrId);
      if (!nvr) return res.status(404).json(Response.notFoundResp("NVR not found"));
      const brand = String(nvr.brand || "").toLowerCase();

      // Five-second buckets match the moving preview duration and coalesce
      // nearby pointer positions into one device request.
      const requestedTime = parseCompactDeviceTime(time);
      const previewTime = new Date(
        Math.floor(requestedTime.getTime() / (PREVIEW_DURATION_SECONDS * 1000)) *
          PREVIEW_DURATION_SECONDS * 1000,
      );
      const previewEnd = new Date(previewTime.getTime() + PREVIEW_DURATION_SECONDS * 1000);
      let preview;

      if (brand === "securus") {
        const recordings = await searchSecurusRecordings({
          ip: decrypt(nvr.ip),
          username: nvr.username || "admin",
          password: decrypt(nvr.password),
          channelId: channel.channelId,
          start: new Date(previewTime.getTime() - 5 * 60 * 1000),
          end: new Date(previewTime.getTime() + 5 * 60 * 1000),
        });
        const recordingIndex = recordings.findIndex((item) =>
          item.start <= previewTime && item.end > previewTime,
        );
        if (recordingIndex < 0) {
          return res.status(404).json(Response.notFoundResp("No recording found for this preview time"));
        }

        const recording = recordings[recordingIndex];
        const previewWindow = securusPreviewWindow(recording, previewTime);
        const previewRecordings = recordings
          .slice(recordingIndex)
          .filter((item) => item.start < previewEnd && item.end > previewWindow.start)
          .map((item, index) => ({
            path: item.path,
            index_start_time: toCompactDeviceTime(item.start),
            index_end_time: toCompactDeviceTime(item.end),
            start_time: toCompactDeviceTime(index === 0 ? previewWindow.start : item.start),
            end_time: toCompactDeviceTime(new Date(Math.min(item.end.getTime(), previewEnd.getTime()))),
          }));
        preview = await getSecurusPlaybackThumbnail({
          cacheKey: `${channel._id}:${previewTime.getTime()}`,
          ip: decrypt(nvr.ip),
          username: nvr.username || "admin",
          password: decrypt(nvr.password),
          recordings: previewRecordings,
          offsetSeconds: previewWindow.offsetSeconds,
        });
      } else if (brand === "honeywell") {
        // Honeywell permits one playback session device-wide. Reuse the DASH
        // session already displayed by the browser; opening another one here
        // would lock or interrupt normal playback.
        if (!playbackUrl || !playbackStartTime) {
          return res.status(409).json(Response.userFailResp("Start playback before requesting a Honeywell preview"));
        }
        const requestOrigin = `${req.protocol}://${req.get("host")}`;
        const parsed = new URL(playbackUrl, requestOrigin);
        const expectedPrefix = `${req.baseUrl}/honeywell-playback/${channel._id}-`;
        if (parsed.origin !== requestOrigin || !parsed.pathname.startsWith(expectedPrefix) || !parsed.pathname.endsWith("/stream.mpd")) {
          return res.status(400).json(Response.userFailResp("Invalid Honeywell playback preview source"));
        }
        const sourceStart = parseCompactDeviceTime(playbackStartTime);
        const offsetSeconds = Math.max(0, (previewTime.getTime() - sourceStart.getTime()) / 1000);
        parsed.search = `?token=${encodeURIComponent(req.header("x-access-token") || "")}`;
        preview = await getAnimatedPlaybackPreview({
          cacheKey: `${channel._id}:${previewTime.getTime()}`,
          inputUrl: parsed.toString(),
          offsetSeconds,
        });
      } else {
        let playbackFallbackPromise;
        const getPlaybackFallback = () => {
          playbackFallbackPromise ||= resolveTrustedPlaybackPreview({
            playbackUrl,
            playbackStartTime,
            previewTime,
            channel,
            nvr,
          });
          return playbackFallbackPromise;
        };
        const inputUrl = buildNvrPreviewSource({
          nvr,
          channel,
          start: previewTime,
          end: previewEnd,
          ip: decrypt(nvr.ip),
          password: decrypt(nvr.password),
        });
        if (inputUrl) {
          try {
            preview = await getAnimatedPlaybackPreview({
              cacheKey: `${channel._id}:${previewTime.getTime()}`,
              inputUrl,
            });
          } catch (directPreviewError) {
            const playbackFallback = await getPlaybackFallback();
            if (!playbackFallback) throw directPreviewError;
            preview = await getAnimatedPlaybackPreview({
              cacheKey: `${channel._id}:${previewTime.getTime()}:media`,
              inputUrl: playbackFallback.inputUrl,
              offsetSeconds: playbackFallback.offsetSeconds,
            });
          }
        } else {
          const playbackFallback = await getPlaybackFallback();
          if (!playbackFallback) {
            return res.status(422).json(Response.userFailResp(`Playback preview is not available for ${brand || "this device"}`));
          }
          preview = await getAnimatedPlaybackPreview({
            cacheKey: `${channel._id}:${previewTime.getTime()}:media`,
            inputUrl: playbackFallback.inputUrl,
            offsetSeconds: playbackFallback.offsetSeconds,
          });
        }
      }

      res.set({
        "Content-Type": "image/webp",
        "Cache-Control": "private, max-age=300",
      });
      return res.status(200).send(preview);
    } catch (error) {
      logger.error("Playback preview error:", error);
      return res.status(500).json(
        Response.errorResp("Failed to generate playback preview", error.message),
      );
    }
  }

  /**
   * Serves the DASH manifest for a Honeywell playback session, rewritten to
   * point at this same proxy's segment route instead of the NVR's own
   * (unauthenticated-from-the-browser) URLs. The session itself was already
   * started and cached in getPlaybackUrl's honeywell branch.
   */
  async getHoneywellPlaybackManifest(req, res, _next) {
    try {
      const { proxyId } = req.params;
      const cached = await redis.get(`honeywell-playback:${proxyId}`);
      if (!cached) {
        return res.status(404).json(Response.notFoundResp("Playback session not found or expired"));
      }
      const { sessionId, manifestXml } = JSON.parse(cached);
      if (!manifestXml) {
        return res.status(502).json(Response.errorResp("Failed to refresh playback manifest", "No cached manifest for this session"));
      }
      const xml = manifestXml;

      // dash.js resolves the manifest's relative segment URLs on its own and
      // has no equivalent of hls.js's per-fragment loader hook (the one
      // useHlsPlayer.js uses to append ?token=), so the token has to be
      // baked into every segment URL here instead — otherwise each
      // init.mp4/seg.m4s request arrives at our own verifyToken-guarded
      // route with no token and 400s.
      const token = req.query?.token || "";

      // TVT's manifest paths are "$RepresentationID$/init.mp4?id=..&seg=.."
      // — dash.js substitutes $RepresentationID$ with the Representation's
      // own id ("video" or "audio") when it resolves each request, so that
      // placeholder has to stay intact; only the id=/token= querystring
      // needs rewriting here. (id= is already correct — it's our own
      // sessionId — token= is what's missing, since dash.js has no
      // per-fragment loader hook to append it the way hls.js's does.)
      const rewritten = xml.replace(
        /(init\.mp4|seg\.m4s)\?id=(\d+)(&amp;seg=[^"]*)?/g,
        (_match, file, id, segPart = "") => `${file}?id=${id}${segPart}&amp;token=${encodeURIComponent(token)}`,
      );

      res.set("Content-Type", "application/dash+xml");
      return res.status(200).send(rewritten);
    } catch (error) {
      logger.error("Honeywell playback manifest proxy error:", error);
      return res.status(500).json(Response.errorResp("Failed to serve playback manifest", error.message));
    }
  }

  /** Passthrough for one init.mp4/seg.m4s, reusing the cached NVR session. */
  async getHoneywellPlaybackSegment(req, res, _next) {
    try {
      const { proxyId, track, file } = req.params;
      const { seg = "0" } = req.query;
      const cached = await redis.get(`honeywell-playback:${proxyId}`);
      if (!cached) {
        return res.status(404).json(Response.notFoundResp("Playback session not found or expired"));
      }
      const { ip, port, sessionId, token, cookie, manifestUrl } = JSON.parse(cached);

      // Segments stream every ~5s while playing, so piggyback the NVR's
      // heartbeat + keepalive on them (every 10s, like the Honeywell web UI)
      // — without the heartbeat the NVR kills the session at ~60s.
      // ponytail: in-process throttle map; move to redis if the API runs multi-instance.
      const now = Date.now();
      if (manifestUrl && now - (honeywellKeepaliveAt.get(proxyId) || 0) > 10000) {
        honeywellKeepaliveAt.set(proxyId, now);
        keepHoneywellPlaybackAlive({ manifestUrl, sessionId, token, cookie }).catch((err) =>
          logger.warn(`Honeywell keepalive failed for ${proxyId}: ${err.message}`),
        );
      }

      const response = await fetchHoneywellPlaybackSegment({
        ip,
        port,
        sessionId,
        track,
        file,
        seg,
        token,
        cookie,
        client: { fetch: (url, opts) => fetch(url, opts) }, // plain fetch — session is cookie/token-based, no further Digest challenge needed
      });

      res.set("Content-Type", "application/octet-stream");
      const buffer = Buffer.from(await response.arrayBuffer());
      return res.status(200).send(buffer);
    } catch (error) {
      logger.error("Honeywell playback segment proxy error:", error);
      return res.status(502).json(Response.errorResp("Failed to fetch playback segment", error.message));
    }
  }

  async getPlaybackTimeline(req, res, _next) {
    try {
      const { nvrId, cameraId, channel, startTime, endTime, deviceStartTime, deviceEndTime } = req.body;
      if (!nvrId || !cameraId || !channel || !startTime || !endTime) {
        return res
          .status(400)
          .json(Response.userFailResp("Missing required fields"));
      }

      const nvr = await NVR.findById(nvrId);
      const camera = await Channel.findById(cameraId);

      if (!nvr || !camera) {
        return res
          .status(404)
          .json(Response.notFoundResp("NVR or Camera not found"));
      }

      const username = nvr.username || "admin";
      const password = decrypt(nvr.password);
      const ip = decrypt(nvr.ip);
      const brand = (nvr.brand || "").toLowerCase(); // hikvision, dahua, prama
      const port = nvr?.port || 80;

      if (brand === "securus") {
        const rangeStart = parseCompactDeviceTime(deviceStartTime || startTime);
        const rangeEnd = parseCompactDeviceTime(deviceEndTime || endTime);
        const recordings = await searchSecurusRecordings({
          ip,
          username,
          password,
          channelId: channel,
          start: rangeStart,
          end: rangeEnd,
        });
        return res.status(200).json(
          Response.userSuccessResp("Playback timeline fetched successfully", {
            timeline: {
              segments: recordings.map((recording) => ({
                startTime: toDeviceLocalIso(recording.start),
                endTime: toDeviceLocalIso(recording.end),
                path: recording.path,
              })),
            },
          }),
        );
      }

      const client = new DigestFetch(username, password);

      // Format start and end time
      const formattedStart = new Date(startTime).toISOString();
      const formattedEnd = new Date(endTime).toISOString();

      // Build XML for Hikvision
      const hikvisionXml = `<?xml version="1.0" encoding="utf-8"?>
        <CMSearchDescription>
          <searchID>${crypto.randomUUID()}</searchID>
          <trackList><trackID>${channel}</trackID></trackList>
          <timeSpanList>
            <timeSpan>
              <startTime>${formattedStart}</startTime>
              <endTime>${formattedEnd}</endTime>
            </timeSpan>
          </timeSpanList>
          <maxResults>100</maxResults>
          <searchResultPostion>0</searchResultPostion>
          <metadataList>
            <metadataDescriptor>//recordType.meta.std-cgi.com</metadataDescriptor>
          </metadataList>
        </CMSearchDescription>`;

      let url = "";
      let headers = {};
      let body = "";

      if (brand === "hikvision" || brand === "prama" || brand === "tiandy") {
        url = `http://${ip}:${port}/${await isapiPrefix(client, `http://${ip}:${port}`, brand)}/ContentMgmt/search`;
        headers = { "Content-Type": "application/xml" };
        body = hikvisionXml;
      } else if (brand === "dahua") {
        // Dahua uses the mediaFileFind CGI instead of Hikvision's ISAPI XML.
        const dahuaUrl = `http://${ip}:${port}/cgi-bin/mediaFileFind.cgi`;
        const toDahuaTime = (value) => {
          const date = new Date(value);
          if (Number.isNaN(date.getTime())) throw new Error("Invalid playback time");
          return date.toISOString().slice(0, 19).replace("T", " ");
        };
        const query = new URLSearchParams({
          action: "findFile",
          "condition.Channel": String(channel),
          "condition.StartTime": toDahuaTime(startTime),
          "condition.EndTime": toDahuaTime(endTime),
          "condition.Types[0]": "dav",
          "condition.DB.Records[0]": "All",
        });

        const create = await client.fetch(`${dahuaUrl}?action=factory.create`);
        const createText = await create.text();
        const object = createText.match(/result=([^\r\n]+)/)?.[1]?.trim();
        if (!object) throw new Error(`Dahua recording search initialization failed: ${createText}`);

        try {
          const search = await client.fetch(`${dahuaUrl}?${query.toString()}&object=${encodeURIComponent(object)}`);
          const searchText = await search.text();
          const timeline = searchText
            .split(/\r?\n/)
            .filter((line) => line.startsWith("items["))
            .map((line) => line.trim());
          return res.status(200).json(
            Response.userSuccessResp("Playback timeline fetched successfully", { timeline })
          );
        } finally {
          await client.fetch(`${dahuaUrl}?action=close&object=${encodeURIComponent(object)}`)
            .catch(() => undefined);
        }
      } else {
        return res.status(400).json(Response.userFailResp("Unsupported brand"));
      }

      const response = await client.fetch(url, {
        method: "POST",
        headers,
        body,
      });

      const responseText = await response.text();
      const parsedXml = await parseXml(responseText);

      return res.status(200).json(
        Response.userSuccessResp("Playback timeline fetched successfully", {
          timeline: parsedXml,
        })
      );
    } catch (error) {
      logger.error("Error in getPlaybackTimeline", error);
      return res
        .status(500)
        .json(
          Response.errorResp(
            "Failed to retrieve playback timeline",
            error.message
          )
        );
    }
  }
  async getPlaybackWithFilters(req, res, _next) {
    try {
      const { filter } = req.query;
      let memberId = req?.verified?.userData?.memberId;

      let { user_id, adminId } = req?.verified?.userData;
      let authorizedChannel = req?.verified?.authorizedChannel?.channels || [];
      let authorizedNVRs = req?.verified?.authorizedChannel?.nvrIds || [];
      let authorizedDepartments =
        req?.verified?.authorizedChannel?.departmentIds || [];

      if (!filter) {
        return res
          .status(400)
          .json(Response.userFailResp("Missing required filter parameters"));
      }
      if (!memberId) {
        if (filter === "locations") {
          let Locations = await NVR.find({ userId: user_id }).select(
            "_id location"
          );
          return res.send(
            Response.SuccessResp("Locations fetched successfully", Locations)
          );
        }
        if (filter === "departments") {
          let Departments = await departmentsModel
            .find({ adminId })
            .select("_id departmentName");
          return res.send(
            Response.SuccessResp(
              "Departments fetched successfully",
              Departments
            )
          );
        }
        if (filter === "nvrs") {
          let NVRs = await NVR.find({ userId: user_id }).select(
            "_id nvrName location model departmentIds"
          );
          return res.send(
            Response.SuccessResp("NVRs fetched successfully", NVRs)
          );
        }
        if (filter === "channels") {
          let Channels = await Channel.find({ userId: user_id }).select(
            "_id name nvrId"
          );
          return res.send(
            Response.SuccessResp("Channels fetched successfully", Channels)
          );
        }
      } else {
        if (filter === "locations") {
          let Locations = await NVR.find({
            _id: { $in: authorizedNVRs },
          }).select("_id location");
          return res.send(
            Response.SuccessResp("Locations fetched successfully", Locations)
          );
        }
        if (filter === "departments") {
          let Departments = await departmentsModel
            .find({ _id: { $in: authorizedDepartments } })
            .select("_id departmentName");
          return res.send(
            Response.SuccessResp(
              "Departments fetched successfully",
              Departments
            )
          );
        }
        if (filter === "nvrs") {
          let NVRs = await NVR.find({ _id: { $in: authorizedNVRs } }).select(
            "_id nvrName location model departmentIds"
          );
          return res.send(
            Response.SuccessResp("NVRs fetched successfully", NVRs)
          );
        }
        if (filter === "channels") {
          let Channels = await Channel.find({
            _id: { $in: authorizedChannel },
          }).select("_id name nvrId");
          return res.send(
            Response.SuccessResp("Channels fetched successfully", Channels)
          );
        }
      }
    } catch (error) {
      logger.error("Error in getPlaybackWithFilters", error);
      return res
        .status(500)
        .json(
          Response.errorResp(
            "Failed to retrieve playback with filters",
            error.message
          )
        );
    }
  }

  async getFilterAllChannels(req, res, _next) {
    try {
      let { user_id, adminId, memberId } = req?.verified?.userData;
      let authorizedChannel = req?.verified?.authorizedChannel?.channels || [];
      const {
        nvrId,
        _id,
        search,
        location = "",
        department = "",
        camType = "",
      } = req.query;

      let adminData = await adminModel.findOne({ _id: adminId });
      user_id = adminData?.user_id;

      if (!user_id) {
        return res
          .status(400)
          .json(Response.errorResp("Missing required userId"));
      }
      // let nvrData = {};

      const filter = { userId: user_id };

      if (camType) {
        const types = camType.split(",").map((t) => t.trim());

        filter.checkType = types.length === 1 ? types[0] : { $in: types };
      }

      if (_id) {
        const ids = Array.isArray(_id) ? _id : _id.split(",");
        filter._id = { $in: ids };
      }

      if (nvrId) {
        const nvrIds = Array.isArray(nvrId) ? nvrId : nvrId.split(",");
        filter.nvrId = { $in: nvrIds };
        // const nvr = await NVR.findById(nvrId).lean();
        // nvrData = nvr || {};
      }

      if (search) {
        const searchRegex = new RegExp(search, "i");

        // 1️⃣ Match NVRs by name or location
        const matchedNvrs = await NVR.find({
          userId: user_id,
          $or: [{ nvrName: searchRegex }, { location: searchRegex }],
        })
          .select("_id")
          .lean();

        const matchedNvrIds = matchedNvrs.map((n) => n._id.toString());

        // 2️⃣ Match Departments by name
        const matchedDepartments = await departmentsModel
          .find({
            departmentName: searchRegex,
          })
          .select("_id")
          .lean();

        const matchedDeptIds = matchedDepartments.map((d) => d._id.toString());

        // 3️⃣ Combine all searchable fields
        filter.$or = [
          { name: searchRegex }, // Channel name
          { customName: searchRegex }, // Custom channel name
          ...(matchedNvrIds.length > 0
            ? [{ nvrId: { $in: matchedNvrIds } }]
            : []), // NVR name or location
          ...(matchedDeptIds.length > 0
            ? [{ department: { $in: matchedDeptIds } }]
            : []), // Department name
        ];
      }

      if (location && location !== "") {
        const locations = Array.isArray(location)
          ? location
          : location.split(",");

        const nvrs = await NVR.find({
          location: buildCaseInsensitiveLocationMatch(locations),
          userId: user_id,
        })
          .select("_id")
          .lean();

        if (nvrs.length === 0) {
          return res.status(200).json(
            Response.userSuccessResp("No channels found for this location", {
              total: 0,
              channels: [],
            })
          );
        }

        const locationNvrIds = nvrs.map((n) => n._id.toString());

        // ✅ if nvrId also provided, intersect both
        if (nvrId) {
          const inputNvrIds = (
            Array.isArray(nvrId) ? nvrId : nvrId.split(",")
          ).map(String);
          const validNvrIds = inputNvrIds.filter((id) =>
            locationNvrIds.includes(id)
          );

          if (validNvrIds.length === 0) {
            // No overlap between provided nvrId and location
            return res.status(200).json(
              Response.userSuccessResp(
                "No channels found for given NVR and location",
                {
                  total: 0,
                  channels: [],
                }
              )
            );
          }

          filter.nvrId = { $in: validNvrIds };
        } else {
          filter.nvrId = { $in: locationNvrIds };
        }
      }

      if (department && department !== "") {
        const deptIds = Array.isArray(department)
          ? department
          : department.split(",");
        filter.department = { $in: deptIds };
      }
      if (authorizedChannel.length > 0 && memberId) {
        filter._id = filter._id
          ? {
              $in: authorizedChannel.filter((id) =>
                filter._id.$in.includes(id)
              ),
            }
          : { $in: authorizedChannel };
      }

      // Step 1: Fetch channels with top-level populate and lean
      const channels = await Channel.find(filter)
        .setOptions({ includeInactive: true })
        .sort({ createdAt: -1 })
        .populate("nvrId")
        .lean();

      // Append streamingUrl
      const enrichedChannels = await Promise.all(
        channels.map(async (channel) => {
          // const nvr = channel.nvrId;

          // const uid = `${nvr?._id}-${channel?._id}`;
          // !old
          // const rtspUrl = buildRTSPUrl(nvr, channel, "main");
          // const streamingUrl = await getStreamingUrl(uid, rtspUrl);

          // !new
          // const streamingUrl = `${nvr?.domain}/${channel?.streamingPath}`;

          const streamingUrl = await buildStreamingUrl(channel.nvrId, channel)
          return {
            _id: channel?._id,
            name: channel?.name,
            nvrId: channel?.nvrId?._id,
            customName: channel?.customName,
            channelId: channel?.channelId,
            rtspChannels: channel?.rtspChannels,
            streamingUrl,
          };
        })
      );

      return res.status(200).json(
        Response.userSuccessResp("Channels retrieved successfully", {
          total: enrichedChannels.length,
          channels: enrichedChannels,
          // nvr: nvrData,
        })
      );
    } catch (err) {
      logger.error(err);
      return res
        .status(500)
        .json(
          Response.notFoundResp("Failed to retrieve channels", err.message)
        );
    }
  }

  async getNvrCameraDetections(req, res, _next) {
    try {
      const requestedAdminId = req?.params?.adminId || req?.query?.adminId;
      let { memberId } = req?.verified?.userData || {};
      const authorizedChannel = req?.verified?.authorizedChannel?.channels || [];

      if (!requestedAdminId) {
        return res
          .status(400)
          .json(Response.errorResp("Missing required adminId"));
      }

      const adminData = await adminModel.findOne({ _id: requestedAdminId });
      const userId = adminData?.user_id;

      if (!userId) {
        return res
          .status(404)
          .json(Response.notFoundResp("Admin not found"));
      }

      const filter = { userId };

      if (authorizedChannel.length > 0 && memberId) {
        filter._id = { $in: authorizedChannel };
      }

      const channels = await Channel.find(filter)
        .sort({ createdAt: 1, _id: 1 })
        .populate("nvrId", "_id nvrName")
        .lean();

      const groupedByNvr = new Map();
      const allowedTypes = await getAllowedDetectionTypes({ adminId: requestedAdminId, userId });

      for (const channel of channels) {
        const detections = Object.entries(channel?.detections || {})
          .filter(([detectionKey, detectionConfig]) =>
            detectionConfig?.enabled === true && allowedTypes.has(detectionKey))
          .map(([detectionKey]) => DETECTION_TYPES[detectionKey] || detectionKey);

        if (channel?.control !== 1 || detections.length === 0) {
          continue;
        }

        const nvrId = channel?.nvrId?._id?.toString() || "unassigned";

        if (!groupedByNvr.has(nvrId)) {
          groupedByNvr.set(nvrId, {
            nvrId: channel?.nvrId?._id || null,
            nvrName: channel?.nvrId?.nvrName || "Unknown NVR",
            cameras: [],
          });
        }

        groupedByNvr.get(nvrId).cameras.push({
          cameraId: channel?._id,
          cameraName: channel?.customName || channel?.name || "Unnamed Camera",
          detections,
        });
      }

      return res.status(200).json(
        Response.userSuccessResp("NVR camera detections retrieved successfully", {
          totalNvrs: groupedByNvr.size,
          nvrs: Array.from(groupedByNvr.values()),
        })
      );
    } catch (error) {
      logger.error(error);
      return res
        .status(500)
        .json(
          Response.errorResp(
            "Failed to retrieve NVR camera detections",
            error.message
          )
        );
    }
  }
  async toggleDetection(req, res, _next) {
    try {
      if (rejectAgentGatewayBypass(req, res)) return;
      const { channelId, detectionType, enable } = req.body;
      const isPersonMovement = detectionType === "personMovementSettings";
      const isAnonymousTracking = detectionType === "personTrackingNoFaceAuthSettings";
      const isIntelligence = detectionType === "personTrackingIntelligenceSettings";
      const isMovementTracking = isPersonMovement || isAnonymousTracking || isIntelligence;
      const adminId = await resolveAdminObjectId({
        adminId: req?.verified?.userData?.adminId,
        userId: req?.verified?.userData?.user_id,
      });
      const userId = req?.verified?.userData?.user_id;
      if (!channelId || !detectionType || typeof enable !== "boolean") {
        return res
          .status(400)
          .json(Response.userFailResp("Missing required parameters"));
      }
      const channel = await Channel.findById(channelId)
        .populate("nvrId")
        .populate(toPopulateDetections);
      if (!channel) {
        return res.status(404).json(Response.notFoundResp("Channel not found"));
      }
      const channelAdmin = await adminModel
        .findOne({ user_id: String(channel.userId) })
        .select("_id")
        .lean();
      if (adminId && (!channelAdmin || String(channelAdmin._id) !== String(adminId))) {
        return res.status(403).json(Response.accessDeniedResp(
          "You don’t have permission to change detections for this camera. Please sign out and sign in again. If the issue continues, contact your administrator."
        ));
      }
      if (isMovementTracking && !adminId) {
        return res.status(403).json(Response.accessDeniedResp("A client account is required"));
      }
      if (enable && isAnonymousTracking) {
        const zones = channel.detections?.[detectionType]?.id?.settings?.referencePoints?.[String(channel._id)];
        const polygons = Array.isArray(zones?.[0]?.[0]) ? zones : [zones];
        if (!polygons.some(polygon => Array.isArray(polygon) && polygon.length >= 3 && Array.isArray(polygon[0]))) {
          return res.status(400).json(Response.userFailResp("Draw and save a zone before enabling Person Movement Without Face Auth."));
        }
      }
      // Licensing gate. Only turning a detection ON can consume a slot, so a
      // disable never reaches this — that is what lets a user free capacity
      // after being refused. Re-enabling on a camera that already holds the
      // slot is allowed too; assertCanEnableDetection treats it as no-change.
      if (enable) {
        const verdict = await assertCanEnableDetection({
          adminId,
          userId,
          channelUserId: channel?.userId,
          channelId: String(channel._id),
          settingType: detectionType,
        });
        if (!verdict.ok) {
          logger.info(
            `[LICENSE] toggleDetection refused channel=${channelId} ` +
              `detector=${detectionType} code=${verdict.code} ` +
              `inUse=${verdict.inUse}/${verdict.limit}`
          );
          return licenseDeniedResponse(res, verdict);
        }
      }

      // Check if detection setting exists and is linked
      if (isMovementTracking && !channel.detections?.[detectionType]?.id) {
        if (!enable) {
          return res.status(200).json(Response.userSuccessResp("Detection is already disabled", {
            channelId, detectionType, enabled: false, linked: false,
          }));
        }

        // There is one full-frame setting per camera. Reuse its ID when
        // retrying a failed start without creating another unlinked setting.
        const settingId = isAnonymousTracking || isIntelligence
          ? crypto.createHash("sha256").update(`${detectionType}:${channel._id}`).digest("hex").slice(0, 24)
          : channel._id;
        const setting = await DetectionSetting.discriminators[detectionType].findOneAndUpdate(
          { _id: settingId, userId: String(channel.userId) },
          { $setOnInsert: { name: DETECTION_TYPES[detectionType], enabled: true, settings: {} } },
          { upsert: true, new: true },
        );
        channel.set(`detections.${detectionType}`, { id: setting._id, enabled: false });
      }
      const existingLink = channel?.detections?.[detectionType];
      logger.debug(
        `toggleDetection - channelId: ${channelId}, detectionType: ${detectionType}, existingLink: ${JSON.stringify(existingLink)}`
      );

      if (existingLink && existingLink?.id) {
        // Check if already in desired state
        const currentStatus = channel?.detections?.[detectionType]?.enabled;
        const hasBulkPauseException = channel.detectionBulkPauseExceptions.includes(detectionType);
        const needsBulkPauseException = enable && channel.detectionBulkPaused &&
          !channel.subscriptionPaused && detectionType !== 'faceAuthenticationSettings';
        if (currentStatus === enable && hasBulkPauseException === needsBulkPauseException) {
          return res.status(200).json(
            Response.userSuccessResp(
              `Detection is already ${enable ? "enabled" : "disabled"}`,
              {
                channelId,
                detectionType,
                enabled: currentStatus,
                linked: true,
              }
            )
          );
        }

        // Linked: Update enabled status
        channel.detections[detectionType].enabled = enable;
        if (needsBulkPauseException) {
          channel.detectionBulkPauseExceptions.addToSet(detectionType);
        } else if (hasBulkPauseException) {
          channel.detectionBulkPauseExceptions.pull(detectionType);
        }

        // Record WHY this changed. A schedule-governed detector is force-synced
        // by the one-minute runner, which cannot tell a deliberate toggle from
        // the drift it exists to correct — so without this the toggle is
        // reverted within the minute. The override holds until the schedule
        // would next have changed the state anyway, then lapses on its own.
        // Detectors no schedule governs get no override: nothing reverts them.
        const governing = await resolveDesiredDetectionState(channel, detectionType);
        const override = manualOverrideFor(governing.schedule, enable);
        channel.detections[detectionType].overrideState = override.overrideState;
        channel.detections[detectionType].overrideUntil = override.overrideUntil;
        if (override.overrideUntil) {
          logger.info(
            `[DETECTION_SCHEDULE] Manual override channel=${channelId} ` +
              `detector=${detectionType} enabled=${enable} ` +
              `until=${override.overrideUntil.toISOString()}`,
          );
        }
        // Send data to python backend
        const detectionSetting = channel?.detections?.[detectionType]?.id;
        const detectionSettingDoc = await DetectionSetting.findById(detectionSetting);
        const zones =
          detectionSettingDoc?.settings?.referencePoints?.[channelId] || [];
        const zone_configs = detectionSettingDoc?.settings?.zone_configs || [];
        const obstruction_threshold_sec = detectionSettingDoc?.settings?.obstruction_threshold_sec || 0;
        const videoResolution = detectionSettingDoc?.settings?.videoResolution || [];
        const severity = detectionSettingDoc?.settings?.levelOfImportance;
        const confidence_thresholds = detectionSettingDoc?.settings || {};
        const line_crossing_settings = detectionSettingDoc?.settings || {};
        // Same document, passed under its own name: each picker takes only
        // the fields its own detector understands.
        const vehicle_check_in_out_settings = detectionSettingDoc?.settings || {};
        if (String(channel.userId) === "32") {
          return res
            .status(403)
            .json(Response.userFailResp("This operation is not allowed."));
        }

        const beResponse = await pythonService.handleDetectionStartStop(
          channel,
          await resolveAdminObjectId({
            adminId,
            userId: req?.verified?.userData?.user_id,
            channelUserId: channel?.userId,
          }),
          enable,
          detectionType,
          zones,
          zone_configs,
          videoResolution,
          obstruction_threshold_sec,
          severity,
          confidence_thresholds,
          line_crossing_settings,
          vehicle_check_in_out_settings,
          );
        await updateModelThresholds(detectionSettingDoc, beResponse);

        await channel.save();
        // Record legacy/UI configuration changes as well as agent actions so
        // audit queries can answer who changed a detector and what changed.
        const auditAccountId = await resolveAdminObjectId({
          adminId,
          userId: req?.verified?.userData?.user_id,
          channelUserId: channel?.userId,
        });
        if (isMongoObjectId(auditAccountId)) {
          try { await AuditEvent.create({
            accountId: auditAccountId,
            source: req?.verified?.agentActionId ? "agent" : "product",
            actionId: req?.verified?.agentActionId && isMongoObjectId(req.verified.agentActionId) ? req.verified.agentActionId : null,
            actor: {
              subject: String(req?.verified?.userData?.memberId || req?.verified?.userData?.userId || req?.verified?.userData?.user_id || auditAccountId),
              memberId: req?.verified?.userData?.memberId ? String(req.verified.userData.memberId) : undefined,
              adminId: String(auditAccountId),
              source: req?.verified?.agentActionId ? "agent" : "product",
            },
            action: "product_detection_toggle",
            target: { channelId: String(channelId), detectionType },
            before: { enabled: currentStatus },
            after: { enabled: enable, configurationVersion: String(channel.configurationVersion ?? 0) },
            outcome: { status: "succeeded", backendResponse: beResponse?.status || beResponse?.message || null },
            correlationId: String(req.header?.("x-correlation-id") || req.header?.("x-request-id") || crypto.randomUUID()),
            requestId: String(req.header?.("x-request-id") || crypto.randomUUID()),
          }); } catch (auditError) { logger.error(`Detection audit write failed after successful toggle: ${auditError.message}`); }
        }
        return res.status(200).json(
          Response.userSuccessResp("Detection updated successfully", {
            channelId,
            detectionType,
            enabled: enable,
            linked: true,
            backendResponse: beResponse,
          })
        );
      } else {
        // if (
        //   detectionType === "lineCrossingSettings" ||
        //   detectionType === "doorDetectionSettings"
        // ) {
        //   return res
        //     .status(400)
        //     .json(
        //       Response.userFailResp(
        //         "Cannot enable detection without detection setting. Please create a detection setting first."
        //       )
        //     );
        // }
        // // Not linked: Create default setting and link
        // if (enable) {
        //   // Create default setting
        //   const defaultPayload = {
        //     name: `Default ${
        //       DETECTION_TYPES[detectionType] || detectionType
        //     } for ${channel.name}`,
        //     settingType: detectionType,
        //     settings: {}, // Empty settings or default values?
        //     channelId: [channelId],
        //     NVRId: channel.nvrId._id,
        //     userId: userId,
        //     enabled: true,
        //     alerts: [],
        //   };
        //   // Use DetectionSettingService to save and link
        //   const result =
        //     await DetectionSettingService.constructor.saveDetectionSettings(
        //       defaultPayload
        //     );

        //   // Send data to python backend
        //   const beResponse = await pythonService.handleDetectionStartStop(
        //     channel,
        //     adminId,
        //     enable,
        //     detectionType,
        //     [], // No zones for default
        //     [] // No video resolution for default
        //   );
        //   return res.status(200).json(
        //     Response.userSuccessResp("Default detection created and enabled", {
        //       channelId,
        //       detectionType,
        //       enabled: enable,
        //       created: true,
        //       result,
        //       backendResponse: beResponse,
        //     })
        //   );
        // } else {
        //   // If enable is false and not linked, nothing to do really, or just return success.
        //   return res.status(200).json(
        //     Response.userSuccessResp("Detection is already disabled", {
        //       channelId,
        //       detectionType,
        //       enabled: enable,
        //       linked: false,
        //     })
        //   );
        // }
        return res
          .status(404)
          .json(
            Response.notFoundResp(
              "Detection setting not found. Please create a detection setting first."
            )
          );
      }
    } catch (error) {
      logger.error(error);
      if (req.body?.detectionType === "suspendedLoadSettings" && [422, 503].includes(error.response?.status)) {
        return res.status(error.response.status).json(Response.userFailResp(error.message));
      }
      if (req.body?.detectionType === "doorAccessSettings" && error.response?.status === 422) {
        return res.status(422).json(Response.userFailResp("AI rejected Door Access settings", error.message));
      }
      if (req.body?.detectionType === "personMovementSettings") {
        const status = error?.response?.status;
        const detail = error?.response?.data?.detail ?? error?.response?.data?.message ?? error.message ?? "";
        if (status === 503 && /MOVEMENT_TRACKING_ENABLED/i.test(String(detail))) {
          return res.status(503).json(Response.userFailResp("Person Movement Detection is not available on this AI server yet."));
        }
        if (status === 422) {
          return res.status(422).json(Response.userFailResp("The AI server rejected Person Movement Detection. Verify that it supports the detection and can access this camera."));
        }
      }
      if (error?.response?.status === 503) {
        const dsMessage = error.response.data?.detail ?? error.response.data?.message;
        const atCapacity = /\binsufficient free VRAM\b/i.test(dsMessage ?? error.message);
        return res.status(503).json({
          statusCode: 503,
          body: {
            status: "failed",
            errorCode: atCapacity ? "DETECTION_GPU_CAPACITY" : "DETECTION_SERVICE_UNAVAILABLE",
            message: atCapacity
              ? "The detection server has insufficient GPU memory to start this camera. Try again when GPU capacity is available."
              : typeof dsMessage === "string" && dsMessage.trim()
                ? `AI service: ${dsMessage.trim()}` // e.g. "System at capacity"
                : "Detection service is temporarily unavailable. Try again shortly.",
          },
        });
      }
      return res
        .status(500)
        .json(Response.errorResp("Failed to start detection", error.message));
    }
  }
}

export default new ChannelService();
