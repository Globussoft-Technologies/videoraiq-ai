import { invalidateApiCache } from "../../../services/apiCache.service.js";
// models/User.js

import mongoose from 'mongoose';

const adminSchema = new mongoose.Schema({
  emp_id: { type: String, default: null },
  orgId: { type: String, default: null },
  user_id: {
    type: String,
    required: true,
    unique: true,
  },
  login: {
    type: String,
    required: true,
    unique: true,
  },
  name_f: {
    type: String,
    default: '',
  },
  name_l: {
    type: String,
    default: '',
  },
  email: {
    type: String,
    required: true,
    unique: true,
  },
  //add emp emails and their orgId in an array of objects
  empData: {
    type: Array,
    default: [],
    of: {
      email: String,
      orgId: String
    }
  },
  logsSound: { type: Boolean, default: false },
  // Email verification is required for new or changed user addresses unless
  // this admin explicitly opts out.
  requireUserEmailVerification: { type: Boolean, default: true },
  // Guided-tour state. `false` means the global onboarding tour still runs on
  // login; it flips to true only when the admin finishes the whole flow or
  // uses the global "Skip entire tour" action — skipping a single module
  // deliberately leaves it false. Admin rows created before this field
  // existed are backfilled to true on login (auth.service.js), so existing
  // customers are never shown the tour retroactively.
  onboarded: { type: Boolean, default: false },
  // True while this admin's detection/face-auth streams have been stopped due to
  // plan expiry. Renewal restores account access; camera pause flags continue
  // to protect individual detectors until their saved recovery completes.
  streamsStopped: { type: Boolean, default: false },
  detectionResetApproval: { hash: String, expiresAt: Date },
  detectionControlLock: { token: String, kind: String, expiresAt: Date },
  detectionBulkJob: { type: mongoose.Schema.Types.Mixed, default: null },
  // Per-admin IANA timezone. Existing null values are resolved to the same
  // fallback by verifyToken; new admins persist the default explicitly.
  timezone: { type: String, default: "Asia/Kolkata" },
  // A renewed login supersedes expiry carried in older browser JWTs.
  subscriptionVerifiedUntil: { type: Date, default: null },
  // Written before expiry pauses cameras. Only these links may auto-resume.
  subscriptionRecovery: {
    type: new mongoose.Schema({
      capturedAt: Date,
      expiresAt: Date,
      pending: [{ cameraId: String, settingType: String, settingId: String, cameraType: String,
        cameraName: String, lastError: String, errorAt: Date, _id: false }],
    }, { _id: false }),
    default: undefined,
  },
  subscriptionRecoveryLock: { type: String, default: null },
  subscriptionRecoveryLockUntil: { type: Date, default: null },
  // Camera purchase limit set by the super-admin app. Admins may add at most
  // this many cameras (channels) across all their NVRs. New clients start with
  // 20 cameras; an explicit 0 still means no cameras are allowed.
  purchasedCameras: { type: Number, default: 20 },
  // Last subscription state returned by aMember's authenticated login API.
  // Super Admin reads this shared snapshot instead of relying on a separate
  // /access lookup, which can lag behind the login response.
  subscriptionSnapshot: {
    subscriptions: { type: Map, of: String, default: {} },
    planId: { type: String, default: null },
    planName: { type: String, default: null },
    expiresAt: { type: Date, default: null },
    syncedAt: { type: Date, default: null },
    source: {
      type: String,
      enum: ["amember_login", "bypass_login"],
      default: null,
    },
  },
  // The currently active employee self-registration invite. Generating a new
  // invite replaces this value, which immediately invalidates the old JWT.
  registrationLink: {
    token: { type: String, default: null },
    linkId: { type: String, default: null },
    expiresAt: { type: Date, default: null },
    checkInCameraId: { type: String },
    checkOutCameraId: { type: String },
    checkinCameraIds: { type: [String], default: undefined },
    checkoutCameraIds: { type: [String], default: undefined },
  },
  // Set once when a plan's default camera allowance is granted (see
  // defaultCamerasForPlan). Without it, a superadmin who deliberately drops a
  // trial client to 0 would have the grant handed straight back on their next
  // login — the flag makes the grant a one-time starting value, not a floor.
  planCamerasGranted: { type: Boolean, default: false },
  detectionDisplayNames: { type: Map, of: String },
  moduleConfig: {
    movementTracking: {
      movementHistory: { type: Boolean, default: undefined },
    },
    mattressMeasurement: {
      measurementLogs: { type: Boolean, default: false },
      raspberryPiDevices: { type: Boolean, default: false },
      measurementCalibration: { type: Boolean, default: false },
    },
    solarLineQc: {
      solderLine: { type: Boolean, default: false },
      solderAlertLogs: { type: Boolean, default: false },
      operatorReports: { type: Boolean, default: false },
    },
    boxPackingQc: {
      boxPacking: { type: Boolean, default: true },
      packingAlertLogs: { type: Boolean, default: true },
      boxPackingReports: { type: Boolean, default: true },
    },
  },
  // Optional per-admin service endpoint overrides. null = use the global
  // value from config (default for all admins).
  // - streamHost / streamToken  -> RTSPStream.host / RTSPStream.token
  // - dsAuthUsersAPI            -> DSAuthUsersAPI
  // - attendanceUrl             -> PythonService.attendanceUrl
  // - detectionUrl             -> PythonService.detectionUrl
  streamHost: { type: String, default: null },
  streamToken: { type: String, default: null },
  dsAuthUsersAPI: { type: String, default: null },
  attendanceUrl: { type: String, default: null },
  detectionUrl: { type: String, default: null },
  appEnv: {
    type: String,
    enum: ["cloud", "local", "onprem", null],
    default: null,
  },
  // Per-admin incident Telegram bot + channel. Incidents post to Telegram ONLY
  // if BOTH are set (no global fallback); otherwise this admin gets no Telegram.
  telegramBotToken: { type: String, default: null },
  telegramChatId: { type: String, default: null },
  telegramChatTitle: { type: String, default: null },
  telegramChatUsername: { type: String, default: null },
  telegramChatType: { type: String, default: null },
  telegramChannels: {
    type: [
      {
        chatId: { type: String, default: null },
        title: { type: String, default: null },
        username: { type: String, default: null },
        chatType: { type: String, default: null },
        active: { type: Boolean, default: true },
        linkedAt: { type: Date, default: Date.now },
        disconnectedAt: { type: Date, default: null },
      }
    ],
    default: [],
  },
  // Global per-admin alert kill-switches. When false, the sender skips the
  // channel entirely even if a detection has recipients configured.
  emailAlertsEnabled: { type: Boolean, default: true },
  telegramAlertsEnabled: { type: Boolean, default: true },
  // Incident push notifications (web, Android, iOS) — see services/push.service.js.
  pushAlertsEnabled: { type: Boolean, default: true },
  // One-bot linking (Option A): a unique verification code shown to the client.
  // The client adds the shared platform bot to their channel and posts this code
  // there; the bot's webhook matches the code -> this admin and saves the
  // channel's chat_id into telegramChatId. Cleared/rotated on unlink.
  telegramLinkCode: { type: String, default: null, index: true },
  // Per-admin data retention overrides — same shape as the global DataRetention
  // config block. Every key is null by default, meaning "use the global value".
  //   enabled: false        -> never sweep this admin's data
  //   incidents/attendance/accessLogs: "1m" | "3m" | "6m" | "never"
  //     (the API caps these at 6 months; older/longer values may still exist)
  //   batchSize/maxRunMinutes: this admin's own pass sizing / time slice
  //   intervalHours: sweep this admin at most this often (lastSweepAt is the
  //                  sweeper's bookkeeping for it — not settable by the API)
  retention: {
    enabled: { type: Boolean, default: null },
    incidents: { type: String, default: null },
    attendance: { type: String, default: null },
    accessLogs: { type: String, default: null },
    batchSize: { type: Number, default: null },
    maxRunMinutes: { type: Number, default: null },
    intervalHours: { type: Number, default: null },
    lastSweepAt: { type: Date, default: null },
  },
  // How much footage an incident preview shows around the moment it happened.
  // Both null means "use the defaults" (see INCIDENT_PREVIEW_DEFAULTS), so an
  // admin who never opens the setting still gets a sensible clip.
  //   beforeSeconds: seconds of lead-in before timeOfIncident
  //   afterSeconds:  seconds to keep playing after it
  incidentPreview: {
    beforeSeconds: { type: Number, default: null },
    afterSeconds: { type: Number, default: null },
  },
  // Per-admin detection config. Key = settingType, value = custom display name.
  // If a key is present, that detection is allowed for this admin.
  // Empty object = all detections allowed with default names.
  detectionConfig: {
    type: Map,
    of: String,
    default: {},
  }
}, {
  timestamps: true,
});

adminSchema.plugin(invalidateApiCache, { domains: ["admin"] });

export default mongoose.model('Admin', adminSchema);

