import logsConfigModel from "./logsConfiguration.model.js";
import adminModel from "../admin/admin.model.js";
import channelsModel from "../channels/channels.model.js";
import Response from "../../../utils/response.js";
import logger from "../../../utils/logger.js";
import { sendPayloadToUser } from "../../../socket.js";
import { getAllowedDetectionTypes, hasMovementTrackingAllocation } from "../clientConfig/detectionLicense.service.js";
import { DETECTION_LOG_METADATA } from "../../../constants/detectionTypes.js";

// Map detection field names to log types
const DETECTION_TO_LOGS_MAP = {
  ...Object.fromEntries(
    Object.entries(DETECTION_LOG_METADATA).map(
      ([settingType, { logsConfigKey }]) => [settingType, logsConfigKey],
    ),
  ),
  genericObjectDetectionSettings: "detectedUsers",
  // Keep the existing auto-enable behavior; ANPR licensing is still derived
  // from DETECTION_LOG_METADATA below.
  vehicleDetectionSettings: "detectedUsers",
};

/**
 * Which detections each log page is built from. A page stays visible while ANY
 * of its detections is licensed.
 *
 * Derived from the same detection-log registry as DETECTION_TO_LOGS_MAP above.
 * The inverse stays many-to-many because multiple detections may feed one page:
 *   - ANPR Logs has no auto-enable entry at all but is plainly ANPR.
 *
 * Log types absent from this map are NOT detection outputs. They are always
 * available (subject to role permission and the admin's own logs preference)
 * and are never hidden by licensing:
 *   attendanceLogs / accessLogs  face recognition & check-in
 *   taggedUsers                  manual tagging over access logs
 *   detectedUsers                review/tag detected face folders — a face
 *                                library view, not a detection's output. It
 *                                still AUTO-ENABLES from Generic Object / ANPR
 *                                via DETECTION_TO_LOGS_MAP, which is a
 *                                different question from being hidden.
 *   trackLogs                    user + vehicle activity, only half of which
 *                                is detection-derived
 *   visibilityLogs               a presence/absence timeline. It is built from
 *                                /incidents/deskAbsenceData, but is treated as
 *                                a general availability view and kept on by
 *                                default rather than following Desk Absence.
 */
const LOG_REQUIRED_DETECTIONS = Object.entries(DETECTION_LOG_METADATA).reduce(
  (logs, [settingType, { logsConfigKey }]) => {
    (logs[logsConfigKey] ||= []).push(settingType);
    return logs;
  },
  {},
);

/**
 * Detection-visibility restriction, applied to the log pages.
 *
 * Every log type defaults to true, and the auto-enable loop only ever turns one
 * ON — so without this a client sees ANPR Logs, Person Count Logs, Crusher Logs
 * and the rest even with no detections licensed at all. A log page IS a place a
 * detection is viewed, so an unlicensed detection's log is forced off here
 * regardless of the stored preference.
 */
const applyLicenseToLogs = (logs, allowedTypes) => {
  for (const [logType, requiredDetections] of Object.entries(LOG_REQUIRED_DETECTIONS)) {
    if (!requiredDetections.some((settingType) => allowedTypes.has(settingType))) {
      logs[logType] = false;
    }
  }
  return logs;
};

const THEFT_DETECTOR = "personTrackingNoFaceAuthSettings";
function applyTheftLogsVisibility(logs, allowedTypes) {
  // Keep historical incidents accessible when cameras are paused.
  logs.theftLogs = allowedTypes.has(THEFT_DETECTOR);
}

class LogsConfigurationService {
  // Check if any camera has a specific detection enabled
  async isDetectionEnabled(adminId, detectionField) {
    const channel = await channelsModel.findOne(
      { userId: adminId.toString() },
      { [`detections.${detectionField}.enabled`]: 1 }
    );
    return channel?.detections?.[detectionField]?.enabled === true;
  }

  // Recalculate and broadcast updated logs config when detections/checkType change
  async refreshAndBroadcastLogsConfig(adminId) {
    try {
      const adminIdStr = adminId.toString();
      let config = await logsConfigModel.findOne({ adminId });
      if (!config) {
        config = await logsConfigModel.create({ adminId });
      }

      // Start with stored config
      const logs = { ...config.logs };

      // Check if admin has any cameras with checkin/checkout
      const hasCheckInCheckOut = await channelsModel.exists({
        userId: adminIdStr,
        checkType: { $in: ["checkin", "checkout"] },
      });

      if (hasCheckInCheckOut) {
        logs.attendanceLogs = true;
        logs.accessLogs = true;
      }
      // Auto-enable logs based on enabled detections
      for (const [detectionField, logType] of Object.entries(DETECTION_TO_LOGS_MAP)) {
        const isEnabled = await this.isDetectionEnabled(adminId, detectionField);
        if (isEnabled) {
          logs[logType] = true;
        }
      }

      // Licensing wins over both the stored preference and the auto-enable above.
      const allowedTypes = await getAllowedDetectionTypes({ adminId });
      applyLicenseToLogs(logs, allowedTypes);
      applyTheftLogsVisibility(logs, allowedTypes);
      logs.movementLogs = await hasMovementTrackingAllocation(adminId);

      // Broadcast to frontend via socket
      await sendPayloadToUser(adminIdStr, `logsConfiguration_${adminId}`, {
        logs,
        timestamp: new Date().toISOString(),
      }).catch((err) => logger.error("Socket emit error:", err));

      logger.info(`Logs configuration refreshed and broadcast for admin ${adminId}`);
    } catch (error) {
      logger.error(`Error refreshing logs configuration for admin ${adminId}:`, error);
    }
  }
  /**
   * Resolve the effective logs configuration for an admin.
   *
   * Extracted from getLogsConfiguration so other endpoints (the guided tour's
   * module list) can reuse the exact same rules — stored preference, then
   * auto-enable from cameras and running detections, then licensing on top —
   * rather than carrying a second, drifting copy of them.
   *
   * Returns null when the admin does not exist, so callers can distinguish
   * "not found" from "no logs enabled".
   */
  async resolveLogsForAdmin({ adminId, userId } = {}) {
    if (!adminId) return null;

    const admin = await adminModel.findById(adminId);
    if (!admin) return null;

    // Get or create default config
    let config = await logsConfigModel.findOne({ adminId });
    if (!config) {
      config = await logsConfigModel.create({ adminId });
    }

    // Check if admin has any cameras with checkin/checkout checkType
    const hasCheckInCheckOut = await channelsModel.exists({
      userId: adminId.toString(),
      checkType: { $in: ["checkin", "checkout"] },
    });

    // Auto-enable attendance/access logs if cameras have checkin/checkout
    const logs = { ...config.logs };
    if (hasCheckInCheckOut) {
      logs.attendanceLogs = true;
      logs.accessLogs = true;
    }
    // Auto-enable logs based on enabled detections for each camera
    const detectionEntries = Object.entries(DETECTION_TO_LOGS_MAP);
    const enabledDetections = await Promise.all(detectionEntries.map(([detectionField]) => this.isDetectionEnabled(adminId, detectionField)));
    for (const [index, [, logType]] of detectionEntries.entries()) {
      const isEnabled = enabledDetections[index];
      if (isEnabled) {
        logs[logType] = true;
      }
    }

    // Licensing wins over both the stored preference and the auto-enable above.
    const allowedTypes = await getAllowedDetectionTypes({ adminId, userId });
    applyLicenseToLogs(logs, allowedTypes);
    applyTheftLogsVisibility(logs, allowedTypes);
    logs.movementLogs = await hasMovementTrackingAllocation(adminId);

    return logs;
  }

  async getLogsConfiguration(req, res, _next) {
    try {
      const data = req?.verified?.userData;
      if (!data?.adminId) {
        return res.status(400).json(Response.userFailResp("Missing adminId"));
      }

      const logs = await this.resolveLogsForAdmin({
        adminId: data.adminId,
        userId: data.user_id,
      });
      if (!logs) {
        return res.status(404).json(Response.userFailResp("Admin not found"));
      }

      return res.status(200).json(
        Response.userSuccessResp("Logs configuration fetched", logs)
      );
    } catch (error) {
      logger.error("Error fetching logs configuration:", error);
      return res.status(500).json(Response.errorResp("Internal server error"));
    }
  }

  async updateLogsConfiguration(req, res, _next) {
    try {
      const data = req?.verified?.userData;
      if (!data?.adminId) {
        return res.status(400).json(Response.userFailResp("Missing adminId"));
      }

      const { logs } = req.body;
      if (!logs || typeof logs !== "object") {
        return res
          .status(400)
          .json(Response.userFailResp("Invalid logs object in request body"));
      }

      // Verify admin exists
      const admin = await adminModel.findById(data.adminId);
      if (!admin) {
        return res.status(404).json(Response.userFailResp("Admin not found"));
      }

      // Get or create config
      let config = await logsConfigModel.findOne({ adminId: data.adminId });
      if (!config) {
        config = new logsConfigModel({ adminId: data.adminId });
      }

      // Update only provided fields, preserve defaults for missing ones
      config.logs = { ...config.logs, ...logs };
      await config.save();

      // Movement History is allocation-backed in every deployment. On-prem
      // applies the effective licence to the other log preferences as well.
      const effectiveLogs = process.env.NODE_ENV === 'onprem'
        ? await this.resolveLogsForAdmin({ adminId: data.adminId, userId: data.user_id })
        : { ...config.logs, movementLogs: await hasMovementTrackingAllocation(data.adminId) };
      if (process.env.NODE_ENV !== 'onprem') {
        applyTheftLogsVisibility(effectiveLogs, await getAllowedDetectionTypes({ adminId: data.adminId }));
      }

      // Emit socket event for real-time update
      await sendPayloadToUser(
        data.adminId.toString(),
        `logsConfiguration_${data.adminId}`,
        {
          logs: effectiveLogs,
          timestamp: new Date().toISOString(),
        }
      ).catch((err) => logger.error("Socket emit error:", err));

      return res.status(200).json(
        Response.userSuccessResp("Logs configuration updated", effectiveLogs)
      );
    } catch (error) {
      logger.error("Error updating logs configuration:", error);
      return res.status(500).json(Response.errorResp("Internal server error"));
    }
  }
}

const logsConfigService = new LogsConfigurationService();

export default logsConfigService;
export const refreshLogsConfiguration = (adminId) =>
  logsConfigService.refreshAndBroadcastLogsConfig(adminId);
