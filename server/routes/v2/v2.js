import whatsappRoutes from '../../core/v2/whatsapp/whatsapp.routes.js';
import express from "express";
import onpremSuperadminRoutes from '../../core/v2/onpremSuperadmin/onpremSuperadmin.routes.js';
import verifyToken from "../../middlewares/verifyToken.js";
import v2ErrorContract from "../../middlewares/v2ErrorContract.js";
import apiKeyRoutes from '../../core/v2/apiKeys/apiKey.routes.js';
import allowCrossOriginResource from "../../middlewares/allowCrossOriginResource.js";

// ─────────────────────────────────────────────────────────────────────────────
// All modules are physically copied into core/v2/ — edit them freely without
// affecting v1. Each file is independent.
// ─────────────────────────────────────────────────────────────────────────────
import nvrRoutes from "../../core/v2/NVR/nvr.routes.js";
import channelRoutes from "../../core/v2/channels/channels.routes.js";
import authRoutes from "../../core/v2/Auth/auth.routes.js";
import agentAuthRoutes from '../../core/v2/agentChat/agentAuth.routes.js';
import raspberryPiRoutes from "../../core/v2/raspberryPi/raspberryPi.routes.js";
import incidentsRoutes from "../../core/v2/incidents/incidents.routes.js";
import alertRoutes from "../../core/v2/alerts/alerts.routes.js";
import recipientsRoutes from "../../core/v2/verifyRecipients/recipients.routes.js";
import adminRoutes from "../../core/v2/admin/admin.routes.js";
import dashboardRoutes from "../../core/v2/dashboard/dashboard.routes.js";
import authorizedUsersRoutes from "../../core/v2/authorizedUsers/authorizedUsers.routes.js";
import detectionSettingsRoutes from "../../core/v2/detectionSettings/detectionSettings.routes.js";
import globalScheduleRoutes from "../../core/v2/globalSchedule/globalSchedule.routes.js";
import uploadRoutes from "../../core/v2/Uploads/uploads.routes.js";
import rolesRoutes from "../../core/v2/roles/roles.routes.js";
import departmentRoutes from "../../core/v2/departments/departments.routes.js";
import profilesRoutes from "../../core/v2/profiles/profiles.routes.js";
import attendanceRoutes from "../../core/v2/attendance/attendance.routes.js";
import accessLogsRoutes from "../../core/v2/accesslogs/accesslogs.routes.js";
import authorizedObjectsRoutes from "../../core/v2/authorizedObjects/authorizedObjects.routes.js";
import permissionsRoutes from "../../core/v2/permission/permissions.route.js";
import usersRoutes from "../../core/v2/users/users.routes.js";
import analyticsRoutes from "../../core/v2/analytics/analytics.routes.js";
import emailMonitoringRoutes from "../../core/v2/emailMonitoring/emailMonitoring.routes.js";
import authorizedChannels from "../../core/v2/cameraRestrictions/authorizedChannels.routes.js";
import domainRoutes from "../../core/v2/domain/domain.routes.js";
import detectionObjectsRoutes from "../../core/v2/detectionObjects/objects.routes.js";
import shiftRoutes from "../../core/v2/shifts/shifts.routes.js";
import autoEmailReportRoutes from "../../core/v2/autoEmailReport/autoEmailReport.routes.js";
import attendanceAutoEmailReportRoutes from "../../core/v2/attendanceAutoEmailReport/attendanceAutoEmailReport.routes.js";
import measurementAutoEmailReportRoutes from "../../core/v2/measurementAutoEmailReport/measurementAutoEmailReport.routes.js";
import solderAutoEmailReportRoutes from "../../core/v2/solderAutoEmailReport/solderAutoEmailReport.routes.js";
import measurementLogRoutes from "../../core/v2/measurementLogs/measurementLog.routes.js";
import jobsRoutes from "../../core/v2/jobs/jobs.routes.js";
import entryRoutes from "../../core/v2/entry/entry.routes.js";
import vehicleRoutes from "../../core/v2/vehicle/vehicle.routes.js";
import locationRoutes from "../../core/v2/locations/location.routes.js";
import faceImagesRoutes from "../../core/v2/faceImages/faceImages.routes.js";
import telegramRoutes from "../../core/v2/telegram/telegram.routes.js";
import clientConfigRoutes from "../../core/v2/clientConfig/clientConfig.routes.js";
import logsConfigurationRoutes from "../../core/v2/logsConfiguration/logsConfiguration.routes.js";
import mobileScreensRoutes from "../../core/v2/mobileScreens/mobileScreens.routes.js";
import mobileAccessRoutes from "../../core/v2/mobileAccess/mobileAccess.routes.js";
import videoRecordsRoutes from "../../core/v2/videoRecords/videoRecords.routes.js";
import sessionRoutes from "../../core/v2/sessions/sessions.routes.js";
import pushTokensRoutes from "../../core/v2/pushTokens/pushTokens.routes.js";
import measurementIncidentsRoutes from "../../core/v2/measurementIncidents/measurementIncidents.routes.js";
import measurementsRoutes from "../../core/v2/measurements/measurements.routes.js";
import adminStorageRoutes from "../../core/v2/adminStorage/adminStorage.routes.js";
import measurementCalibrationRoutes from "../../core/v2/measurementCalibration/measurementCalibration.routes.js";
import verifyMeasurementAuth from "../../core/v2/measurementIncidents/measurementAuth.middleware.js";
import amemberIntegrationRoutes from "../../core/v2/integrations/amember.routes.js";
import assistantRoutes from "../../core/v2/assistant/assistant.routes.js";
import agentChatRoutes, { serveInventoryExportImage } from "../../core/v2/agentChat/agentChat.routes.js";
import personIntelligenceRoutes from "../../core/v2/movement/personIntelligence.routes.js";
import { saveTrackedVisit } from "../../core/v2/movement/personTracking.service.js";
import movementRoutes from "../../core/v2/movement/movement.routes.js";
import measurementMediaRoutes from "../../core/v2/measurementMedia/measurementMedia.routes.js";
// X-Ray mode. Both imports are side-effect-free by design: xray.config.js reads
// only env/config, and xray.routes.js defers its controller (and so its Mongoose
// model) to the first request. See the guarded mount at the bottom of this file.
import { isXrayEnabled } from "../../core/v2/xray/xray.config.js";
import xrayRoutes from "../../core/v2/xray/xray.routes.js";
import agentActionsRoutes, { auditEventsRouter, detectionStatusRouter } from "../../core/v2/agentActions/agentActions.routes.js";
import agentDataRoutes from "../../core/v2/agentData/agentData.routes.js";
import authenticateAgentData from "../../core/v2/agentData/producerAuth.js";

const router = express.Router();
router.use(v2ErrorContract);
router.use('/onprem-superadmin', onpremSuperadminRoutes);

// Health-check — confirms v2 prefix is alive
router.get("/health", allowCrossOriginResource, (_req, res) => {
  res.status(200).json({
    status: "ok",
    version: "v2",
    timestamp: new Date().toISOString(),
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Routes — identical to v1 by default.
// Swap any import above to a core/v2/<module> file when that module needs
// v2-specific behaviour.
// ─────────────────────────────────────────────────────────────────────────────
router.use('/whatsapp', whatsappRoutes);
router.use("/auth", authRoutes);
router.use('/api-keys', apiKeyRoutes);
router.use("/integrations/amember", amemberIntegrationRoutes);
router.use("/auth/raspberry-pi", raspberryPiRoutes);
router.use("/uploads", uploadRoutes);
router.use("/admin", adminRoutes);
router.use("/authorizedUsers", authorizedUsersRoutes);
router.use("/authorizedChannels", authorizedChannels);
router.use("/users", usersRoutes);
router.use("/nvr", verifyToken, nvrRoutes);
// This must be mounted before /channel because the channel router's /:id
// handler would otherwise treat "detection-status" as a channel identifier.
router.use("/channel/detection-status", verifyToken, detectionStatusRouter);
router.use("/channel", verifyToken, channelRoutes);
router.use("/incidents", verifyToken, incidentsRoutes);
router.use("/alert", verifyToken, alertRoutes);
router.use("/recipients", recipientsRoutes);
router.use("/dashboard", verifyToken, dashboardRoutes);
router.use("/authorizedUsers", verifyToken, authorizedUsersRoutes);
router.use("/authorizedObjects", verifyToken, authorizedObjectsRoutes);
router.use("/detection-settings", verifyToken, detectionSettingsRoutes);
router.use("/global-schedules", verifyToken, globalScheduleRoutes);
router.use("/profiles", verifyToken, profilesRoutes);
router.use("/attendance", verifyToken, attendanceRoutes);
router.use("/roles", verifyToken, rolesRoutes);
router.use("/departments", verifyToken, departmentRoutes);
router.use("/accessLogs", verifyToken, accessLogsRoutes);
router.use("/permissions", verifyToken, permissionsRoutes);
router.use("/auto-email-report", verifyToken, autoEmailReportRoutes);
router.use("/attendance-auto-email-reports", verifyToken, attendanceAutoEmailReportRoutes);
router.use("/measurement-auto-email-reports", verifyToken, measurementAutoEmailReportRoutes);
router.use("/solder-auto-email-reports", verifyToken, solderAutoEmailReportRoutes);
router.use("/measurement-logs", verifyToken, measurementLogRoutes);
router.use("/domain", domainRoutes);
router.use("/detection-objects", verifyToken, detectionObjectsRoutes);
router.use("/shifts", verifyToken, shiftRoutes);
router.use("/jobs", verifyToken, jobsRoutes);
router.use("/entry", verifyToken, entryRoutes);
router.use("/vehicle", verifyToken, vehicleRoutes);
router.use("/locations", verifyToken, locationRoutes);
router.use("/analytics", verifyToken, analyticsRoutes);
router.use("/assistant", verifyToken, assistantRoutes);
router.use("/person-intelligence", verifyToken, personIntelligenceRoutes);
router.post("/person-tracking/visits", verifyToken, saveTrackedVisit);
router.use("/movement", verifyToken, movementRoutes);
router.get("/agent-chat/export-image/:grant/:key", serveInventoryExportImage);
router.use("/agent-chat", verifyToken, agentChatRoutes);
router.use('/agent-auth', verifyToken, agentAuthRoutes);
router.use("/agent-actions", verifyToken, agentActionsRoutes);
router.use("/agent-data", authenticateAgentData, agentDataRoutes);
router.use("/audit-events", verifyToken, auditEventsRouter);
// faceImages.routes.js applies verifyToken per-route, so mount plain (like v1).
router.use("/faceImages", faceImagesRoutes);
// Telegram: /link-code + /unlink are authed inside the router; /webhook is
// public (Telegram calls it), so mount WITHOUT a router-level verifyToken.
router.use("/telegram", telegramRoutes);
// clientConfig.routes.js applies verifyToken per-route, so mount plain.
router.use("/client-config", clientConfigRoutes);
router.use("/sessions", verifyToken, sessionRoutes);
router.use("/push-tokens", verifyToken, pushTokensRoutes);
// Email Monitoring dashboard has its own config-credential login and its own
// secret — mount WITHOUT verifyToken, the router guards itself.
router.use("/email-monitoring", emailMonitoringRoutes);
router.use("/logs-configuration", verifyToken, logsConfigurationRoutes);
router.use("/mobile-screens", verifyToken, mobileScreensRoutes);
router.use("/mobile-access", mobileAccessRoutes);
router.use("/video-records", verifyToken, videoRecordsRoutes);
// Supports the normal web token and the approved station Bearer token.
router.use("/measurement-incidents", verifyMeasurementAuth, measurementIncidentsRoutes);
router.use("/measurements", measurementsRoutes);
router.use("/admin-storage", adminStorageRoutes);
router.use("/measurement-calibration", measurementCalibrationRoutes);
// Measurement-only upload path with local MinIO fallback. The shared uploads
// API remains unchanged for every other product flow.
router.use("/measurement-media", measurementMediaRoutes);

// X-Ray mode — mounted ONLY when XRAY_ENABLED is true. With the flag off (the
// default) /api/v2/xray/* 404s exactly as it did before this feature existed,
// and nothing under core/v2/xray/ beyond the two inert modules is ever loaded.
// Authority: docs/xray/00_CONTRACT.md §3. Switch it on with the XRAY_ENABLED
// env var, or `xray.enabled` in the config file.
if (isXrayEnabled()) router.use("/xray", verifyToken, xrayRoutes);

export default router;

