import { incidentForEmail } from "../../../utils/detectionDisplayNames.js";
import AlertsConfig from '../alerts/alerts.model.js';
import MailResponse from '../../../mailService/mail.helper.js'
import { sendIncidentWhatsApp } from "../../../messagingService/IncidentsWhatsAppFunction/whatsapp.incidentsFunction.js";
import TelegramService from "../../../services/telegram.service.js";
import nvrModel from '../NVR/nvr.model.js';
import channelsModel from '../channels/channels.model.js';
import RecipientModel, { normalizeSeverity, selectedRecipientsQuery, subscribedRecipientsQuery } from '../verifyRecipients/recipients.model.js';
import { Incident } from '../incidents/incidents.model.js';
import adminModel from '../admin/admin.model.js';
import logger from '../../../utils/logger.js';
import {
  INDUSTRIAL_INCIDENT_TYPES,
  SUPPLEMENTAL_INCIDENT_SETTINGS,
  TYPE_MAP,
  isDoorAccessIncident,
} from '../../../constants/detectionTypes.js';
import {
  resolveTelegramZoneConfig,
  isIncidentWithinZoneWindow,
  resolvePreferredTelegramChatIds,
  resolveVehicleCheckInOutTelegramChatIds,
} from '../../../utils/telegramAlertRouting.js';

const buildAdminQuery = (adminId) => {
  if (!adminId) return null;
  const normalized = String(adminId).trim();
  if (!normalized) return null;

  return /^[a-f\d]{24}$/i.test(normalized)
    ? { _id: normalized }
    : { user_id: normalized };
};


const getAlertAdminContext = async (adminId) => {
  const query = buildAdminQuery(adminId);
  if (!query) {
    return {
      adminObjectId: null,
      timezone: "Asia/Kolkata",
      emailAlertsEnabled: true,
      telegramAlertsEnabled: true,
    };
  }

  const admin = await adminModel
    .findOne(query)
    .select("_id timezone emailAlertsEnabled telegramAlertsEnabled detectionDisplayNames")
    .lean();

  return {
    adminObjectId: admin?._id ? String(admin._id) : null,
    timezone: admin?.timezone || "Asia/Kolkata",
    emailAlertsEnabled: admin?.emailAlertsEnabled,
    detectionDisplayNames: admin?.detectionDisplayNames,
    telegramAlertsEnabled: admin?.telegramAlertsEnabled,
  };
};


export const triggerAlertOnIncident = async ({ detectionType, nvrId, channelId, saved, adminId }) => {
  try {
    let channelData = await channelsModel.findOne({ _id: channelId }).populate("profile").lean();
    let nvrData = await nvrModel.findOne({ _id: nvrId });
    let incidentData = await Incident.findOne({ _id: saved?._id }).populate('personDetected', 'firstName lastName email') // Select only necessary fields
      .lean();

    const populatePaths = Object.entries(channelData?.detections || {})
      .filter(([key, value]) => value && channelsModel.schema.path(`detections.${key}.id`)) // non-null refs the schema knows: one stray key (e.g. attendanceSettings) made populate throw and dropped every alert of the camera
      .map(([key]) => ({ path: `detections.${key}.id` }));


    const channel = await channelsModel
      .findOne({ _id: channelId })
      .populate(populatePaths).lean();



    if (!channel || !channel.detections) {
      console.warn('Channel or detections not found for alert trigger', { channelId });
      return;
    }
    // Step 3: Find matching detection config based on detectionType
    const doorAccess = isDoorAccessIncident(saved);
    const settingType = doorAccess ? "doorAccessSettings" : SUPPLEMENTAL_INCIDENT_SETTINGS[detectionType] || Object.entries(TYPE_MAP).find(
      ([, incidentType]) => incidentType === detectionType,
    )?.[0] || `${detectionType}Settings`;
    const matchedDetection = channel.detections[settingType];


    if (!matchedDetection) {
      console.warn(`No detection config found for type: ${detectionType}`, { detectionType, channelId });
      return;
    }
    const detectionSettings = matchedDetection?.id?.settings || {};
    const isRoller = ['machineOpsDetection', 'machinePersonAbsence'].includes(detectionType) && detectionSettings.machine_type === 'roller';
    if (isRoller && detectionSettings.trigger_notification !== true) return;

    // Alerts (mail / WhatsApp / Telegram) should show the detection setting's
    // name — what the user configured in the frontend — not the raw
    // incidentName. Override incidentName on the objects passed to the builders.
    const detectionSettingName = matchedDetection?.id?.name;
    if (detectionSettingName && !doorAccess && !['machinePersonAbsence', 'potentialTheft'].includes(detectionType)) {
      if (incidentData) incidentData.incidentName = detectionSettingName;
      if (saved) saved.incidentName = detectionSettingName;
    }
    const alertAdminContext = await getAlertAdminContext(adminId);
    const resolvedAdminId = alertAdminContext.adminObjectId || adminId;
    const adminTz = alertAdminContext.timezone;
    const resolveZoneThreshold = (zoneConfigs = [], incidentZone) => {
      const zoneName = String(incidentZone || "").trim().toLowerCase();
      if (!zoneName) return null;

      const matchedZone = (Array.isArray(zoneConfigs) ? zoneConfigs : []).find(
        (zoneConfig) => String(zoneConfig?.name || "").trim().toLowerCase() === zoneName,
      );

      const threshold = matchedZone?.threshold_sec;
      return Number.isFinite(Number(threshold)) ? Number(threshold) : null;
    };
    const detectionZoneConfigs = isRoller ? [] : (detectionSettings.zone_configs || []);
    const incidentZoneName = incidentData?.zone || incidentData?.zoneName || saved?.zone || saved?.zoneName;
    const loiteringThreshold = resolveZoneThreshold(detectionZoneConfigs, incidentZoneName);
    // Step 4: Group alerts by recipientModel
    const groupedAlerts = matchedDetection?.id?.alerts
    // The incident's own severity, else its detection's level of importance.
    const alertSeverity = normalizeSeverity(incidentData?.severity ?? saved?.severity)
      || normalizeSeverity(matchedDetection?.id?.settings?.levelOfImportance);


    // Step 5: Fetch recipient data from respective models
    // ponytail: every channel below is guarded on its own — one provider being
    // down (e.g. SendGrid 401) must never block the others. Log and carry on.
    // No retry/queue; add one only if losing a failed alert becomes a problem.

    // Send Email
    try {
      // Selected on this detection, or subscribed to its type: see
      // selectedRecipientsQuery / subscribedRecipientsQuery.
      const [selectedRecipients, subscribedRecipients] = await Promise.all([
        RecipientModel.find(selectedRecipientsQuery({ ids: groupedAlerts, detectionType, severity: alertSeverity }))
          .select('value -_id')
          .lean(),
        RecipientModel.find(subscribedRecipientsQuery({ adminId: resolvedAdminId, detectionType, severity: alertSeverity }))
          .select('value -_id')
          .lean(),
      ]);
      const emailAddresses = [...new Set([...selectedRecipients, ...subscribedRecipients].map(r => r.value))];

      // if (emailAddresses?.length && channelData?.profile?.notification?.channels?.email===true) {
      if (emailAddresses?.length && alertAdminContext?.emailAlertsEnabled !== false) {
        const mailIncident = incidentForEmail(incidentData, alertAdminContext.detectionDisplayNames, detectionType);
        if (detectionType === "loiteringWithoutAuth") {
          let mailResponse = await MailResponse.loiteringWithoutAuth(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz);
        } else if (detectionType === "loiteringWithAuth") {
          let mailResponse = await MailResponse.LoiteringWithAuth(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz);
        } else if (doorAccess) {
          await MailResponse.industrialDetection(emailAddresses, incidentData, detectionType, nvrData, channelData, adminTz);
        } else if (detectionType === "unauthorizedAccess") {
          let mailResponse = await MailResponse.unauthorizedAccess(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz);
        } else if (detectionType === "lineCrossing") {
          let mailResponse = await MailResponse.LineCrossingAuth(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz);
        } else if (detectionType === "motionDetection") {
          let mailResponse = await MailResponse.motionDetectionAuth(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz);
        } else if (detectionType === "genericObjectDetection") {
          let mailResponse = await MailResponse.genericObjectDetection(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz);
        } else if (detectionType === "countPersons") {
          let mailResponse = await MailResponse.countPersons(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz);
        } else if (detectionType === "countVehicles") {
          let mailResponse = await MailResponse.countVehicles(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz);
        } else if (detectionType === "crowdDetection") {
          let mailResponse = await MailResponse.crowdDetection(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz);
        } else if (detectionType === "personalProtectiveEquipment") {
          let mailResponse = await MailResponse.personalProtectiveEquipment(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz);
        } else if (detectionType === "lightDetection") {
          let mailResponse = await MailResponse.lightDetection(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz)
        } else if (detectionType === "doorDetection") {
          let mailResponse = await MailResponse.doorDetection(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz)
        } else if (detectionType === "bagDetection") {
          let mailResponse = await MailResponse.bagDetection(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz)
        } else if (detectionType === "vehicleDetection") {
          let mailResponse = await MailResponse.vehicleDetection(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz)
        } else if (detectionType === "carModelDetection") {
          let mailResponse = await MailResponse.carModelDetection(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz)
        } else if (detectionType === "vehicleCheckInOut") {
          let mailResponse = await MailResponse.vehicleCheckInOut(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz)
        } else if (detectionType === "deskAbsence") {
          let mailResponse = await MailResponse.deskAbsence(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz)
        } else if (detectionType === "guardAbsence") {
          let mailResponse = await MailResponse.guardAbsence(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz)
        } else if (detectionType === "guardSleepingDetection") {
          let mailResponse = await MailResponse.guardSleepingDetection(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz)
        } else if (detectionType === "conveyorDetection") {
          let mailResponse = await MailResponse.conveyorDetection(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz)
        } else if (detectionType === "crusherDetection") {
          let mailResponse = await MailResponse.crusherDetection(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz)
        } else if (detectionType === "cylinderDetection") {
          let mailResponse = await MailResponse.cylinderDetection(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz)
        } else if (detectionType === "waterSpillageDetection") {
          let mailResponse = await MailResponse.waterSpillageDetection(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz)
        } else if (detectionType === "fireSmokeDetection") {
          let mailResponse = await MailResponse.fireSmokeDetection(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz)
        } else if (detectionType === "personFallSickDetection") {
          let mailResponse = await MailResponse.personFallSickDetection(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz)
        // Camera tampering (stored as blurredCameraDetection) had no email; it uses the generic one.
        } else if (INDUSTRIAL_INCIDENT_TYPES.includes(detectionType) || ["machinePersonAbsence", "potentialTheft", "blurredCameraDetection"].includes(detectionType)) {
          let mailResponse = await MailResponse.industrialDetection(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz)
        } else if (detectionType === "vehicleObstruction") {
          let mailResponse = await MailResponse.vehicleObstruction(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz)
        } else if (detectionType === "unauthorizedParkingDetection") {
          let mailResponse = await MailResponse.vehicleObstruction(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz)
        } else if (detectionType === "vehicleTypeDetection") {
          let mailResponse = await MailResponse.vehicleTypeDetection(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz)
        } else if (detectionType === "loiteringDetection") {
          if (incidentData) incidentData.loiteringThreshold = loiteringThreshold;
          if (saved) saved.loiteringThreshold = loiteringThreshold;
          let mailResponse = await MailResponse.loiteringDetection(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz)
        } else if (detectionType === "tableOccupancyDetection") {
          let mailResponse = await MailResponse.tableOccupancyDetection(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz)
        } else if (detectionType === "foodServicePPEDetection") {
          let mailResponse = await MailResponse.foodServicePPEDetection(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz)
        } else if (detectionType === "mobilePhoneDetection") {
          let mailResponse = await MailResponse.mobilePhoneDetection(emailAddresses, mailIncident, detectionType, nvrData, channelData, adminTz)
        }
      }
    } catch (err) {
      logger.error(`[ALERT_EMAIL_ERROR] Email alert failed`, {
        detectionType, channelId, nvrId, adminId, errorMessage: err.message,
      });
    }

    // Send WhatsApp alert (replaces SMS) to the same phone recipients.
    try {
      const smsRecipients = await RecipientModel.find(selectedRecipientsQuery({ ids: groupedAlerts, type: 'phone', detectionType, severity: alertSeverity }))
        .select('value -_id')
        .lean();

      const phoneNumbers = smsRecipients.map(recipient => recipient.value);
      if (phoneNumbers?.length || resolvedAdminId) {
        const zoneName = String(incidentZoneName || '').trim().toLowerCase();
        const zone = detectionZoneConfigs.find(item => String(item.name || '').trim().toLowerCase() === zoneName);
        const recipientIds = Array.isArray(zone?.whatsappRecipientIds)
          ? zone.whatsappRecipientIds.map(String)
          : (!zone && Array.isArray(detectionSettings.whatsappRecipientIds)
            ? detectionSettings.whatsappRecipientIds.map(String)
            : (!zone && detectionZoneConfigs.some(item => Array.isArray(item.whatsappRecipientIds)) ? [] : undefined));
        await sendIncidentWhatsApp(incidentData || saved, phoneNumbers, nvrData, channelData, adminTz, resolvedAdminId, recipientIds);
      }
    } catch (err) {
      logger.error(`[ALERT_WHATSAPP_ERROR] WhatsApp alert failed`, {
        detectionType, channelId, nvrId, adminId, errorMessage: err.message,
      });
    }

    // Telegram: send to the admin's channel ONLY if the incident's zone has a
    // preferred Telegram channel configured. Keep per-zone window support when
    // it can be evaluated, but do not silently drop alerts when the incident
    // arrives without a reliable zone/time payload. In those cases, fall back
    // to the saved detection/zone channel so Telegram keeps behaving like the
    // earlier default-channel flow.
    try {
      const telegramIncident = incidentData || saved;
      const matchingZoneConfig = resolveTelegramZoneConfig({
        incidentZone: telegramIncident?.zone || telegramIncident?.zoneName,
        zoneConfigs: detectionZoneConfigs,
        timeOfIncidentUTC: telegramIncident?.timeOfIncident,
        adminTimezone: adminTz,
      });
      const vehicleChatIds = detectionType === "vehicleCheckInOut"
        ? resolveVehicleCheckInOutTelegramChatIds({
            incidentZone: telegramIncident?.zone || telegramIncident?.zoneName,
            detectionSettings,
            timeOfIncidentUTC: telegramIncident?.timeOfIncident,
            adminTimezone: adminTz,
          })
        : null;
      const preferredChatIds = vehicleChatIds ?? resolvePreferredTelegramChatIds({
        matchingZoneConfig,
        detectionSettings,
      });
      // Full-frame detectors use the schedule saved on the detector.
      const telegramWindowConfig = matchingZoneConfig || detectionSettings?.schedule;
      const hasEvaluableWindow =
        Boolean(telegramWindowConfig?.startTime) &&
        Boolean(telegramWindowConfig?.endTime) &&
        Boolean(telegramIncident?.timeOfIncident) &&
        Boolean(adminTz);
      const hasRollerWindow = isRoller && Boolean(telegramWindowConfig?.startTime || telegramWindowConfig?.endTime);
      const windowOpen = vehicleChatIds !== null ? vehicleChatIds.length > 0 : hasEvaluableWindow || hasRollerWindow
        ? isIncidentWithinZoneWindow(
          telegramWindowConfig,
          telegramIncident?.timeOfIncident,
          adminTz,
        )
        : true;

      // logger.info(`[ALERT_TELEGRAM_TRACE] Evaluated telegram alert routing`, {
      //   detectionType,
      //   channelId,
      //   nvrId,
      //   adminId,
      //   resolvedAdminId,
      //   incidentId: telegramIncident?._id,
      //   incidentZone: telegramIncident?.zone || telegramIncident?.zoneName || null,
      //   adminTimezone: adminTz,
      //   telegramAlertsEnabled: alertAdminContext?.telegramAlertsEnabled,
      //   detectionTelegramChatIds: Array.isArray(detectionSettings?.telegramChatIds)
      //     ? detectionSettings.telegramChatIds
      //     : [],
      //   detectionTelegramChatId: detectionSettings?.telegramChatId || null,
      //   matchingZoneName: matchingZoneConfig?.name || null,
      //   matchingZoneTelegramChatIds: Array.isArray(matchingZoneConfig?.telegramChatIds)
      //     ? matchingZoneConfig.telegramChatIds
      //     : [],
      //   matchingZoneTelegramChatId: matchingZoneConfig?.telegramChatId || null,
      //   preferredChatIds,
      //   hasEvaluableWindow,
      //   windowOpen,
      //   timeOfIncidentUTC: telegramIncident?.timeOfIncident || null,
      // });

      if (alertAdminContext?.telegramAlertsEnabled !== false && windowOpen) {
        // logger.info(`[ALERT_TELEGRAM_TRACE] Calling TelegramService.sendIncident`, {
        //   detectionType,
        //   channelId,
        //   nvrId,
        //   adminId,
        //   resolvedAdminId,
        //   incidentId: telegramIncident?._id,
        //   preferredChatIds,
        // });

        await TelegramService.sendIncident(
          telegramIncident,
          nvrData,
          channelData,
          resolvedAdminId,
          adminTz,
          {
            preferredChatIds,
          },
        );

        // logger.info(`[ALERT_TELEGRAM_TRACE] TelegramService.sendIncident completed`, {
        //   detectionType,
        //   channelId,
        //   nvrId,
        //   adminId,
        //   resolvedAdminId,
        //   incidentId: telegramIncident?._id,
        //   preferredChatIds,
        // });
      } else {
        // logger.warn(`[ALERT_TELEGRAM_TRACE] Skipped telegram alert`, {
        //   detectionType,
        //   channelId,
        //   nvrId,
        //   adminId,
        //   resolvedAdminId,
        //   incidentId: telegramIncident?._id,
        //   telegramAlertsEnabled: alertAdminContext?.telegramAlertsEnabled,
        //   windowOpen,
        //   preferredChatIds,
        // });
      }
    } catch (err) {
      logger.error(`[ALERT_TELEGRAM_ERROR] Telegram alert failed`, {
        detectionType, channelId, nvrId, adminId, errorMessage: err.message,
      });
    }
  } catch (err) {
    logger.error(`[ALERT_TRIGGER_ERROR] Failed to trigger alert`, {
      detectionType,
      channelId,
      nvrId,
      adminId,
      errorMessage: err.message,
      errorStack: err.stack,
      timestamp: new Date().toISOString(),
    });
  }
};
