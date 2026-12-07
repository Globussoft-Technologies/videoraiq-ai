// models/User.js

import mongoose from 'mongoose';

const adminSchema = new mongoose.Schema({
  emp_id : {type:String, default: null},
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
  //add emp emails and their orgId in an array of object
  empData: {
    type: Array,
    default: [],
    of: {
      email: String,
      orgId: String
    }
  },
  logsSound: { type: Boolean, default: false },
  // Total cameras this client has purchased — the "Total Purchased Cameras"
  // field on the Client Configuration screen; also the "/N" limit in the
  // Clients table's cameras-used/purchased column.
  purchasedCameras: { type: Number, default: 20 },
  // Shared snapshot written by the client backend after an authenticated
  // aMember login. Status is intentionally computed from expiresAt at read
  // time so it changes to expired without requiring another database write.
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
  // True once purchasedCameras has been explicitly set — either by this
  // screen (updatePurchasedCameras, including to 0 to deliberately block a
  // client) or by server's own default-camera grant on first login. This is
  // what tells server/core/v2/clientConfig/detectionLicense.service.js's
  // grantPlanDefaultCameras the difference between "never configured yet" and
  // "the superadmin decided 0 on purpose" — both look identical as a bare
  // purchasedCameras: 0, so without this flag a deliberate 0 would be
  // silently overwritten by that default grant on the client's next login.
  planCamerasGranted: { type: Boolean, default: false },
  // Product modules granted by the super admin. Each leaf controls one page in
  // the client UI; the parent module is visible when at least one leaf is true.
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

export default mongoose.model('Admin', adminSchema);

