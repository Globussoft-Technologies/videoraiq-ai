import { invalidateApiCache } from "../../../services/apiCache.service.js";
// models/incident.js

import { PIT_BARRICADE_INCIDENT } from "../../../constants/pitBarricadeDetection.js";
import mongoose from 'mongoose';
import { HYGIENE_CATEGORIES } from "../../../constants/hygieneDetection.js";
import { CASH_MOVEMENT_INCIDENT, CASH_ZONE_ROLES } from "../../../constants/cashMovement.js";
import { normalizeStockSettingMode, PPE_REQUIRED_ITEMS, STOCK_SETTING_MODES } from "../../../constants/detectionTypes.js";
import { AgentIncidentLifecycle, AgentEventGroup, AgentEvidence } from '../../v2/agentData/agentData.model.js';

const { Schema, model } = mongoose;
const options = { discriminatorKey: 'incidentType', collection: 'incidents' ,timestamps: true };

// Common Base Schema
const incidentSchema = new Schema({
  timeOfIncident: { type: Date, required: true },
  // Optional UTC timestamp to seek the NVR playback to, distinct from
  // timeOfIncident (e.g. a few seconds earlier to show the lead-up).
  playBackTime: { type: Date, default: null },
  Image:{type: String, default: null},
  videoLink: { type: String, default:null },
  description: String,
  incidentName: String,
  cameraId: String,
  // Optional for live-demo incidents (no real NVR/camera behind them);
  // required for everything else.
  nvrId:{type:mongoose.Schema.Types.ObjectId,ref:"NVR",required: function () { return !this.liveDemoData; }},
  channelId:{type:mongoose.Schema.Types.ObjectId,ref:"Channel",required: function () { return !this.liveDemoData; }},
  userId:{type:String,required:true},
  zone: String,
  // 'info' = a record, not an alert (e.g. box packing productivity).
  severity: { type: String, enum: ['info', 'low', 'moderate', 'high'] },
  // Optional model confidence (0-100) sent by the detection trigger. Lives on
  // the base schema so every incident type accepts it, and every alert channel
  // can read it, without touching 25 discriminators.
  ConfidenceScoreInPercentage:{type:Number,default:null},
  resolved:{type:Boolean,default:false},
  liveDemoData:{type:Boolean,default:false},
  // Sample incidents in the demo account (scripts/clone-incidents-by-type.js): the delete APIs and retention skip them.
  undeletable: Boolean,
  videoId:{type:mongoose.Schema.Types.ObjectId,ref:'LiveDemo',default:null},
  report:{
    status:{type:Boolean,default:false},
    description:{type:String,default:""},
    resolvedAt:{type:Date,default:null},
    reportedAt:{type:Date,default:null}
  },
  type:{type: String} // there are few types of detection like counter gauge binary
}, options);

// Tenant-scoped indexes for the common v2 incident access patterns. These
// preserve the existing document and API response shapes; they only let MongoDB
// satisfy date ranges and newest-first sorting without scanning the collection.
incidentSchema.index({ userId: 1, timeOfIncident: -1 });
incidentSchema.index({ userId: 1, incidentType: 1, timeOfIncident: -1 });
incidentSchema.index({ userId: 1, channelId: 1, timeOfIncident: -1 });
incidentSchema.index({ userId: 1, nvrId: 1, timeOfIncident: -1 });
incidentSchema.index({ userId: 1, resolved: 1, timeOfIncident: -1 });
incidentSchema.index({ userId: 1, incidentType: 1, vehicleNumber: 1, timeOfIncident: -1 });

incidentSchema.plugin(invalidateApiCache, { domains: ["incidents"] });

// Populate durable agent projections from the canonical incident write path.
// Projection errors are isolated so they can never reject an incident write.
incidentSchema.post('save', async function populateAgentProjections(doc) {
  try {
    if (!mongoose.Types.ObjectId.isValid(String(doc.userId))) return;
    const accountId = String(doc.userId);
    const channelId = mongoose.Types.ObjectId.isValid(String(doc.channelId)) ? doc.channelId : null;
    const detectorType = doc.incidentType || doc.type || null;
    const detectedAt = doc.timeOfIncident || new Date();
    await AgentIncidentLifecycle.updateOne({ accountId, incidentId: doc._id }, { $setOnInsert: { accountId, incidentId: doc._id, channelId, detectorType, detectedAt, slaStatus: 'unknown' }, ...(doc.resolved || doc.report?.resolvedAt ? { $set: { resolvedAt: doc.report?.resolvedAt || new Date() } } : {}) }, { upsert: true });
    const bucket = Math.floor(new Date(detectedAt).getTime() / 300000);
    const groupId = `${channelId || 'unknown'}:${detectorType || 'unknown'}:${bucket}`;
    const existingGroup = await AgentEventGroup.findOne({ accountId, groupId }).select('incidentIds').lean();
    if (!existingGroup) await AgentEventGroup.create({ accountId, groupId, channelId, detectorType, incidentIds: [doc._id], groupingRuleVersion: 'time-window-5m-v1', firstSeenAt: detectedAt, lastSeenAt: detectedAt, eventCount: 1, rawEventCount: 1, dedupeVersion: 'v1' });
    else if (!existingGroup.incidentIds?.some((id) => String(id) === String(doc._id))) await AgentEventGroup.updateOne({ accountId, groupId }, { $addToSet: { incidentIds: doc._id }, $max: { lastSeenAt: detectedAt }, $inc: { rawEventCount: 1, eventCount: 1 } });
    const mediaPath = doc.videoLink || doc.Image;
    if (mediaPath) await AgentEvidence.updateOne({ accountId, incidentId: doc._id, evidenceId: `${doc._id}:primary` }, { $set: { accountId, incidentId: doc._id, evidenceId: `${doc._id}:primary`, mediaPath: String(mediaPath), mediaType: doc.videoLink ? 'video' : 'image', occurrenceAt: detectedAt, available: true, machineAccess: false, authorizationScope: 'account' } }, { upsert: true });
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Agent incident projection failed:', error.message);
  }
});

const Incident = model('Incident', incidentSchema);

const CashMovementIncident = Incident.discriminator(CASH_MOVEMENT_INCIDENT, new Schema({
  zoneName: String,
  zoneRole: { type: String, enum: CASH_ZONE_ROLES },
  activityType: String,
  verification: String,
  personCount: { type: Number, min: 0 },
  durationSec: { type: Number, min: 0 },
  playbackStart: Date,
  playbackEnd: Date,
  triggerNotification: Boolean,
}));

const MachineOpsDetectionIncident = Incident.discriminator('machineOpsDetection', new Schema({
  eventId: { type: String, required: true, index: true },
  machineId: { type: String, required: true },
  machineName: { type: String, required: true },
  machineState: { type: String, enum: ['ON', 'OFF'], required: true },
}));

const MachinePersonAbsenceIncident = Incident.discriminator('machinePersonAbsence', new Schema({
  eventId: { type: String, required: true, index: true },
  machineId: { type: String, required: true },
  machineName: { type: String, required: true },
  machineState: { type: String, enum: ['ON'], required: true },
  personCount: { type: Number, enum: [0], required: true },
  triggerNotification: Boolean,
}));

const potentialTheftSchema = new Schema({
  adminId: { type: Schema.Types.ObjectId, required: true },
  detectionName: String,
  zoneName: String,
  personId: { type: String, required: true },
  personLabel: String,
  pickupTime: Date,
  exitTime: Date,
  lastSeenCameraId: Schema.Types.ObjectId,
  verification: { type: String, enum: ['confirmed'] },
  playbackStart: Date,
  playbackEnd: Date,
  triggerNotification: Boolean,
});
potentialTheftSchema.index({ adminId: 1, personId: 1 }, { unique: true });
const PotentialTheftIncident = Incident.discriminator('potentialTheft', potentialTheftSchema);

const GenderAgeDetectionIncident = Incident.discriminator('genderAgeDetection', new Schema({
  incidentName: { type: String, required: true },
  Image: { type: String, required: true },
  zoneIdx: { type: Number, min: 0 },
  targetGender: { type: String, enum: ['Male', 'Female'], required: true },
  violatorCount: { type: Number, min: 0, default: 0 },
  violatingTrackIds: [Number],
  triggerNotification: { type: Boolean, default: true },
  details: [{
    _id: false,
    track_id: Number,
    bbox: [Number],
    gender: { type: String, enum: ['Male', 'Female'] },
    confidence: { type: Number, min: 0, max: 1 },
    age: { type: Number, min: 0 },
  }],
}));
const GenderAgeCountIncident = Incident.discriminator('genderAgeCount', new Schema({
  femaleCount: { type: Number, min: 0, required: true },
  maleCount: { type: Number, min: 0, required: true },
  triggerNotification: { type: Boolean, default: false, immutable: true },
  zones: [{
    _id: false,
    zone_idx: { type: Number, min: 0, required: true },
    zone: { type: String, required: true },
    female_count: { type: Number, min: 0, required: true },
    male_count: { type: Number, min: 0, required: true },
  }],
}));

const EmotionDetectionIncident = Incident.discriminator('emotionDetection', new Schema({
  timeOfIncident: { type: Date, required: true },
  incidentName: { type: String, required: true, trim: true },
  Image: { type: String, required: true, trim: true },
  emotionGroup: String,
  emotion: { type: String, required: true },
  confidence: { type: Number, min: 0, max: 1 },
  durationSec: { type: Number, min: 0 },
  trackId: String,
  identity: String,
  employeeId: String,
  model: String,
  zoneName: String,
  count: { type: Number, default: 1, min: 0 },
  alertThreshold: Number,
  triggerNotification: { type: Boolean, default: true },
}));

// Cashier Theft Detection
const CountPersonDetectionSchema = new Schema({
  count: {type:Number},
  triggerNotification: { type: Boolean, default: true },
  timeSeries: [
    {
      timestamp: {
        type: Date,
        default: Date.now,
      },
      count: Number,
    }
  ]
});
const CountPersonIncident = Incident.discriminator('countPersons', CountPersonDetectionSchema);

// Cylinder Stack Height Detection
const CountVehiclesDetectionSchema = new Schema({
  count: {type:Number},
  triggerNotification: { type: Boolean, default: true },
  timeSeries: [
    {
      timestamp: {
        type: Date,
        default: Date.now,
      },
      count: Number,
    }
  ]
});
const CountVehiclesIncident = Incident.discriminator('countVehicles', CountVehiclesDetectionSchema);

// Door Open/Close Detection
const MotionDetectionSchema = new Schema({
});
const MotionIncident = Incident.discriminator('motionDetection', MotionDetectionSchema);

// Uniform incidents use the shared time, snapshot, camera and severity fields.
const UniformDetectionIncident = Incident.discriminator('uniformDetection', new Schema({
  triggerNotification: { type: Boolean, default: true },
}));

// Generic Object Detection
const GenericObjectDetectionDetectionSchema = new Schema({
  objectsDetected: {
    type: [Schema.Types.Mixed], // Accepts any object like { bag: 3 }
    validate: {
      validator: function(arr) {
        return arr.every(obj =>
          typeof obj === 'object' &&
          Object.values(obj).every(v => typeof v === 'number')
        );
      },
      message: 'Each object in objectsDetected must have numeric values.'
    }
  },
  triggerNotification: { type: Boolean, default: true },
  timeSeries: [
    {
      timestamp: {
        type: Date,
        default: Date.now,
      },
      objectsDetected: {
        type: [Schema.Types.Mixed], // Accepts any object like { bag: 3 }
        validate: {
          validator: function(arr) {
            return arr.every(obj =>
              typeof obj === 'object' &&
              Object.values(obj).every(v => typeof v === 'number')
            );
          },
          message: 'Each object in objectsDetected must have numeric values.'
        }
      }
    }
  ]
});
const GenericObjectIncident = Incident.discriminator('genericObjectDetection', GenericObjectDetectionDetectionSchema);

const LoiteringWithAuthAuthSchema = new Schema({
  personDetected: [
    {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'authorizedUsers', // Assuming your user model is named "User"
    }
  ],
  triggerNotification: { type: Boolean, default: true },
  loiteringThreshold:{type:Number}
});

const LoiteringWithAuthIncident = Incident.discriminator('loiteringWithAuth', LoiteringWithAuthAuthSchema);

const LoiteringWithoutAuthAuthSchema = new Schema({
  triggerNotification: { type: Boolean, default: true },
  loiteringThreshold:{type:Number}
});

const LoiteringWithoutAuthIncident = Incident.discriminator('loiteringWithoutAuth', LoiteringWithoutAuthAuthSchema);

const doorAccessFields = {
  adminId: String,
  zoneName: String,
  count: Number,
  accessType: { type: String, enum: ["authorized", "unknown_person", "tailgating", "not_allowed"] },
  personId: String,
  personName: String,
  matchScore: Number,
  verification: {
    embedding: { type: String, enum: ["yes", "no", "not_asked"] },
    jev: { type: String, enum: ["yes", "no", "not_asked"] },
    gemma: { type: String, enum: ["yes", "no", "not_asked"] },
  },
  checksPassed: Number,
  letInByPersonId: String,
  letInByName: String,
  playbackStart: Date,
  playbackEnd: Date,
};

const AuthorizedAccessIncident = Incident.discriminator('authorizedAccess', new Schema({
  ...doorAccessFields,
  triggerNotification: { type: Boolean, default: false },
}));

const DoorAccessImport = Incident.discriminator('doorAccessImport', new Schema({
  ...doorAccessFields,
  triggerNotification: { type: Boolean, default: false },
}));

const UnauthorizedAccessSchema = new Schema({
  ...doorAccessFields,
  personDetected: [
    {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'authorizedUsers', // Assuming your user model is named "User"
    }
  ],
  triggerNotification: { type: Boolean, default: true },
  unknownCount: { type: Number },
  alertThreshold: { type: Number },
});

const UnauthorizedAccessIncident = Incident.discriminator('unauthorizedAccess', UnauthorizedAccessSchema);

const LineCrossingAuthAuthSchema = new Schema({
  type: {
    type: String,
    default: "all",
  },
  totalEntry: { type: Number, default: 0, min: 0 },
  totalExit: { type: Number, default: 0, min: 0 },
  timeSeries: [
    {
      timestamp: {
        type: Date,
        default: Date.now,
      },
      type: {
        type: String,
        default: "all",
      },
      entry: {
        type: Number,
        min: 0,
        validate: {
          validator: Number.isInteger,
          message: "entry must be an integer",
        },
        default: 0,
      },
      exit: {
        type: Number,
        min: 0,
        validate: {
          validator: Number.isInteger,
          message: "exit must be an integer",
        },
        default: 0,
      },
    }
  ],
  triggerNotification: { type: Boolean, default: false },
  personDetected: [
    {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'authorizedUsers', // Assuming your user model is named "User"
    }
  ],
  alertThreshold:{type:Number},
});

const LineCrossingAuthIncident = Incident.discriminator('lineCrossing', LineCrossingAuthAuthSchema);

const FireSmokeDetectionSchema = new Schema({
  triggerNotification: { type: Boolean, default: true },
  count: { type: Number, default: 0, min: 0 },
  fireCount: { type: Number, default: 0, min: 0 },
  smokeCount: { type: Number, default: 0, min: 0 },
});
const FireSmokeDetectionIncident = Incident.discriminator(
  'fireSmokeDetection',
  FireSmokeDetectionSchema,
);

const PersonFallSickDetectionSchema = new Schema({
  triggerNotification: { type: Boolean, default: true },
  count: { type: Number, default: 0, min: 0 },
  isFallDetected: { type: Boolean, default: false },
  evidenceScore: { type: Number, default: null, min: 0, max: 1 },
});
const PersonFallSickDetectionIncident = Incident.discriminator(
  'personFallSickDetection',
  PersonFallSickDetectionSchema,
);

// Cashier Theft Detection
const croudIncidentSchema = new Schema({
  croudCount: {type:Number},
  triggerNotification: { type: Boolean, default: true },
  timeSeries: [
    {
      timestamp: {
        type: Date,
        default: Date.now,
      },
      count: Number,
    }
  ]
});
const CroudIncident = Incident.discriminator('crowdDetection', croudIncidentSchema);

// Cashier Theft Detection

const ppeItemSchema = new Schema(
  {
    yes: { type: Number, default: 0 },
    no: { type: Number, default: 0 }
  },
  { _id: false }
);
const ppeCounts = {
  ...Object.fromEntries(PPE_REQUIRED_ITEMS.map(item => [item, { type: ppeItemSchema }])),
  helmet: { type: ppeItemSchema, default: () => ({}) },
  safety_jacket: { type: ppeItemSchema, default: () => ({}) },
};
const safetyHelmetSchema = new Schema({
  ppe: ppeCounts,
  croudCount: {type:Number},
  triggerNotification: { type: Boolean, default: true },
  timeSeries: [
    {
      timestamp: {
        type: Date,
        default: Date.now,
      },
      croudCount: {type:Number},
      ppe: ppeCounts,
    }
  ]
});
const SafetyHelmetIncident = Incident.discriminator('personalProtectiveEquipment', safetyHelmetSchema);


// A door left open (or closed) too long, per DS's door contract. One incident
// per DS post: each alert (every threshold) and the resolved post. Posts of one
// episode share stateSince; eventId names the post (see doorIncident.js).
const DoorStatusSchema = new Schema({
  eventId: { type: String, default: null },
  zoneName: { type: String, default: null },
  // The state that lasted too long; on a resolved episode, the state that ended.
  doorStatus: { type: String, enum: ['open', 'closed'] },
  isResolved: { type: Boolean, default: false },
  stateSince: { type: Date, default: null },
  // Last alert / when the door changed back (the resolved post's timeOfIncident).
  lastAlertAt: { type: Date, default: null },
  stateEndedAt: { type: Date, default: null },
  thresholdSec: { type: Number, default: null },
  durationSec: { type: Number, default: null },
  alertCount: { type: Number, default: 1 },
  count: { type: Number, default: 1 },
  triggerNotification: {
    type: Boolean,
    default: false
  },
});
const DoorStatusIncident = Incident.discriminator('doorDetection',DoorStatusSchema);


const LightStatusSchema = new Schema({
  currentStatus: {
    type: String,
    enum: ['ON', 'OFF'],
    required: true
  },
  currentImage:{
    type:String,
    default:null
  },

  timeSeries: [
    {
      timestamp: {
        type: Date,
        default: Date.now
      },
      status: {
        type: String,
        enum: ['ON', 'OFF'],
        required: true
      },
      Image:{type:String,default:null}
    }
  ],

  triggerNotification: {
    type: Boolean,
    default: false
  },

  alertAfterDuration: {
    type: Number, // minutes / seconds
    min: 0
  }
});

const LightStatusIncident = Incident.discriminator('lightDetection',LightStatusSchema);


const BagAccessSchema = new Schema({
  triggerNotification: { type: Boolean, default: true },
  count: { type: Number },
  alertThreshold: { type: Number },
});

const BagDetectionIncident = Incident.discriminator('bagDetection', BagAccessSchema);


// Cylinder Stack Height Detection
const VehicleDetectionSchema = new Schema({
  count: {type:Number,default:0},
  triggerNotification: { type: Boolean, default: true },
  vehicleNumber:{type:String,default:null},
  vehicleType: {type:String,default:null},
  licensePlate: {type:String,default:null},
  vehicleColor: {type:String,default:null},
  confidence: {type:Number,default:null},
  detectTime: {type:Date,default:null}
});
const VehicleDetectionIncident = Incident.discriminator('vehicleDetection', VehicleDetectionSchema);

// Cylinder Stack Height Detection
const vehicleObstructionSchema = new Schema({
  count: {type:Number,default:0},
  triggerNotification: { type: Boolean, default: true },
  vehicleNumber:{type:String,default:null},
  vehicleType: {type:String,default:null},
  // When the vehicle entered the dispatch area (sent in the trigger payload).
  // timeOfIncident doubles as the dispatch exit time for this type.
  dispatchEntryTime: {type:Date,default:null}
});
const VehicleObstructionIncident = Incident.discriminator('vehicleObstruction', vehicleObstructionSchema);

const UnauthorizedParkingDetectionIncident = Incident.discriminator(
  'unauthorizedParkingDetection',
  new Schema({
    count: { type: Number, default: 1, min: 0 },
    alertThreshold: { type: Number, default: null },
    triggerNotification: { type: Boolean, default: true },
    vehicleNumber: { type: String, default: null },
    vehicleType: { type: String, default: null },
  }),
);

const DeskAbsenceSchema = new Schema({
  personPresent: { type: Boolean },
  triggerNotification: { type: Boolean, default: true },
  timeSeries: [
    {
      timestamp: {
        type: Date,
        default: Date.now,
      },
      personCount: { type: Number },
      zoneName: { type: String },
      personPresent: { type: Boolean },
    }
  ],
});
const DeskAbsenceIncident = Incident.discriminator(
  "deskAbsence",
  DeskAbsenceSchema,
);

const GuardAbsenceSchema = new Schema({
  personPresent: { type: Boolean },
  triggerNotification: { type: Boolean, default: true },
});
const GuardAbsenceIncident = Incident.discriminator(
  "guardAbsence",
  GuardAbsenceSchema,
);

const GuardSleepingSchema = new Schema({
  isSleeping: { type: Boolean, default: true },
  triggerNotification: { type: Boolean, default: true },
});
const GuardSleepingIncident = Incident.discriminator(
  "guardSleepingDetection",
  GuardSleepingSchema,
);

const ConveyorDetectionSchema = new Schema({
  currentStatus: {
    type: String,
    enum: ["ON", "OFF"],
    required: true,
  },
  triggerNotification: { type: Boolean, default: true },
});
const ConveyorDetectionIncident = Incident.discriminator(
  "conveyorDetection",
  ConveyorDetectionSchema,
);

const CrusherDetectionSchema = new Schema({
  currentStatus: {
    type: String,
    enum: ["ON", "OFF"],
    required: true,
  },
  triggerNotification: { type: Boolean, default: true },
});
const CrusherDetectionIncident = Incident.discriminator(
  "crusherDetection",
  CrusherDetectionSchema,
);

const CylinderDetectionSchema = new Schema({
  currentStatus: { type: String, default: null },
  count: { type: Number, default: 0 },
  cylinderCount: { type: Number, default: 0 },
  stackHeight: { type: Number, default: null },
  triggerNotification: { type: Boolean, default: true },
});
const CylinderDetectionIncident = Incident.discriminator(
  "cylinderDetection",
  CylinderDetectionSchema,
);

// Cylinder Stack Height Detection
const VehicleTypeDetectionSchema = new Schema({
  count: {type:Number,default:0},
  triggerNotification: { type: Boolean, default: true },
  vehicleType:{type:String,default:null}
});
const VehicleTypeDetectionIncident = Incident.discriminator('vehicleTypeDetection', VehicleTypeDetectionSchema);
const WaterSpillageDetectionSchema = new Schema({
  currentStatus: {
    type: String,
    enum: ["DETECTED", "CLEAR"],
    required: true,
  },
  triggerNotification: { type: Boolean, default: true },
});
const WaterSpillageDetectionIncident = Incident.discriminator(
  "waterSpillageDetection",
  WaterSpillageDetectionSchema,
);

const WorkingAtHeightDetectionSchema = new Schema({
  count: { type: Number, default: 1, min: 0 },
  alertThreshold: { type: Number, default: 400 },
  triggerNotification: { type: Boolean, default: true },
});
const WorkingAtHeightDetectionIncident = Incident.discriminator(
  "workingAtHeightDetection",
  WorkingAtHeightDetectionSchema,
);

const OilLeakageDetectionSchema = new Schema({
  count: { type: Number, default: 1, min: 0 },
  alertThreshold: { type: Number, default: 400 },
  triggerNotification: { type: Boolean, default: true },
});
const OilLeakageDetectionIncident = Incident.discriminator(
  "oilLeakageDetection",
  OilLeakageDetectionSchema,
);
const EquipmentOilLeakageDetectionIncident = Incident.discriminator(
  "equipmentOilLeakageDetection",
  OilLeakageDetectionSchema.clone(),
);
const VehicleFuelOilLeakageDetectionIncident = Incident.discriminator(
  "vehicleFuelOilLeakageDetection",
  OilLeakageDetectionSchema.clone(),
);

const GunnyBagsMaterialsWrongLocationDetectionSchema = new Schema({
  count: { type: Number, default: 1, min: 0 },
  alertThreshold: { type: Number, default: 400 },
  triggerNotification: { type: Boolean, default: true },
});
const GunnyBagsMaterialsWrongLocationDetectionIncident = Incident.discriminator(
  "gunnyBagsMaterialsWrongLocationDetection",
  GunnyBagsMaterialsWrongLocationDetectionSchema,
);

const SandDustWasteScrapDisposalDetectionSchema = new Schema({
  count: { type: Number, default: 1, min: 0 },
  alertThreshold: { type: Number, default: 400 },
  triggerNotification: { type: Boolean, default: true },
});
const SandDustWasteScrapDisposalDetectionIncident = Incident.discriminator(
  "sandDustWasteScrapDisposalDetection",
  SandDustWasteScrapDisposalDetectionSchema,
);

const UnauthorizedAnimalEntryDetectionSchema = new Schema({
  count: { type: Number, default: 1, min: 0 },
  alertThreshold: { type: Number, default: 400 },
  triggerNotification: { type: Boolean, default: true },
});
const UnauthorizedAnimalEntryDetectionIncident = Incident.discriminator(
  "unauthorizedAnimalEntryDetection",
  UnauthorizedAnimalEntryDetectionSchema,
);

const SpillsDirtyMessyAreasDetectionSchema = new Schema({
  count: { type: Number, default: 1, min: 0 },
  alertThreshold: { type: Number, default: 400 },
  triggerNotification: { type: Boolean, default: true },
});
const SpillsDirtyMessyAreasDetectionIncident = Incident.discriminator(
  "spillsDirtyMessyAreasDetection",
  SpillsDirtyMessyAreasDetectionSchema,
);

const PitBarricadeDetectionIncident = Incident.discriminator(
  PIT_BARRICADE_INCIDENT,
  new Schema({
    adminId: { type: Schema.Types.ObjectId, ref: "Admin" },
    count: { type: Number, min: 0, validate: Number.isInteger },
    alertThreshold: { type: Number, min: 0 },
    triggerNotification: { type: Boolean, default: true },
  }),
);

const HygieneSanitationFoodSafetyDetectionIncident = Incident.discriminator(
  "hygieneSanitationFoodSafetyDetection",
  new Schema({
    conceptGroup: String,
    cameraId: { type: Schema.Types.ObjectId, ref: "Channel" },
    adminId: { type: Schema.Types.ObjectId, ref: "Admin" },
    alertThreshold: { type: Number, default: 400 },
    triggerNotification: { type: Boolean, default: true },
    selectedCategories: [{ type: String, enum: HYGIENE_CATEGORIES }],
    violationCount: { type: Number, min: 0 },
    violations: [{
      _id: false,
      category: { type: String, enum: HYGIENE_CATEGORIES },
      categoryName: String,
      description: String,
      confidence: { type: Number, min: 0, max: 1 },
      severity: { type: String, enum: ["low", "medium", "moderate", "high"] },
    }],
  }),
);

const LightingVisibilitySiteConditionsDetectionIncident = Incident.discriminator(
  "lightingVisibilitySiteConditionsDetection",
  new Schema({
    severity: {
      type: String,
      enum: ["info", "low", "moderate", "high"],
      set: value => value === "medium" ? "moderate" : value,
    },
    conceptGroup: String,
    cameraId: { type: Schema.Types.ObjectId, ref: "Channel" },
    adminId: { type: Schema.Types.ObjectId, ref: "Admin", default: null },
    alertThreshold: { type: Number, default: 400 },
    triggerNotification: { type: Boolean, default: true },
    selectedCategories: [String],
    violationCount: { type: Number, min: 0 },
    violations: [{
      _id: false,
      category: String,
      categoryName: String,
      description: String,
      confidence: { type: Number, min: 0, max: 1 },
      severity: { type: String, enum: ["low", "medium", "moderate", "high"] },
    }],
  }),
);

const LoadingUnloadingStockCountingDetectionSchema = new Schema({
  // DS event identity. eventId is unique per detection event, while
  // vehicleSessionId ties all stock movements from the same vehicle visit
  // together. Both remain optional so older detector versions can still post.
  schemaVersion: { type: String, default: "1.0" },
  eventId: { type: String, default: null, index: true },
  vehicleSessionId: { type: String, default: null, index: true },
  vehicleNumber: { type: String, default: null, index: true },
  direction: {
    type: String,
    enum: ["loading", "unloading"],
    default: undefined,
  },
  lineCrossingDirection: {
    type: String,
    enum: ["entry", "exit"],
    default: undefined,
  },
  boxType: { type: String, default: undefined },
  // Leave missing values undefined so the logs aggregation can distinguish a
  // legacy `count` payload from a real zero-box event.
  boxCount: { type: Number, default: undefined, min: 0 },
  // Colour split of boxCount. session* are DS's running totals for the
  // vehicle visit; stored for cross-checking, the logs sum the per-event ones.
  brownCount: { type: Number, default: undefined, min: 0 },
  whiteCount: { type: Number, default: undefined, min: 0 },
  otherCount: { type: Number, default: undefined, min: 0 },
  sessionBrownCount: { type: Number, default: undefined, min: 0 },
  sessionWhiteCount: { type: Number, default: undefined, min: 0 },
  sessionOtherCount: { type: Number, default: undefined, min: 0 },
  sessionTotalCount: { type: Number, default: undefined, min: 0 },
  countMethod: { type: String, default: null },
  classificationStatus: { type: String, default: null },
  classificationConfidence: { type: Number, default: null, min: 0 },
  defaultCountApplied: { type: Boolean, default: undefined },
  truckPresent: { type: Boolean, default: undefined },
  adminId: { type: mongoose.Schema.Types.ObjectId, ref: "Admin", default: null },

  // Legacy fields are retained for payload compatibility. New DS builds use
  // direction + boxCount, and the logs service falls back to these fields for
  // historical records created before schemaVersion 1.0.
  count: { type: Number, default: 0, min: 0 },
  stockMovement: {
    type: String,
    enum: ["loading", "unloading"],
    default: undefined,
  },
  stockCountBefore: { type: Number, default: null, min: 0 },
  stockCountAfter: { type: Number, default: null, min: 0 },
  alertThreshold: { type: Number, default: 1 },
  triggerNotification: { type: Boolean, default: true },
});
const LoadingUnloadingStockCountingIncident = Incident.discriminator(
  "loadingUnloadingStockCountingDetection",
  LoadingUnloadingStockCountingDetectionSchema.clone().add({
    incidentMode: { type: String, enum: STOCK_SETTING_MODES, set: normalizeStockSettingMode },
    stackLimit: { type: Number, min: 0, validate: Number.isSafeInteger },
    overloadStatus: String,
  }),
);

const SackLoadingUnloadingSchema = LoadingUnloadingStockCountingDetectionSchema.clone();
SackLoadingUnloadingSchema.add(Object.fromEntries(
  ["sackCount", "whiteSackCount", "brownSackCount", "otherSackCount", "cottonBoxCount", "totalCount"]
    .map(key => [key, { type: Number, min: 0, required: true }]),
));
const SackLoadingUnloadingIncident = Incident.discriminator("sackLoadingUnloadingDetection", SackLoadingUnloadingSchema);

const BlurredCameraDetectionSchema = new Schema({
  // Camera tampering kind from DS, e.g. "covered".
  tamperType: { type: String, default: undefined },
  isBlurred: { type: Boolean, default: undefined },
  count: { type: Number, default: 1, min: 0 },
  alertThreshold: { type: Number, default: 80 },
  triggerNotification: { type: Boolean, default: true },
});
const BlurredCameraDetectionIncident = Incident.discriminator(
  "blurredCameraDetection",
  BlurredCameraDetectionSchema,
);

// Solder-line alerts. The zone name (e.g. "Workstation 1") is the base `zone`
// field (the operator's desk).
// - absence: DS opens the incident when the desk has been empty for
//   threshold_sec, then posts again with the same eventId when the operator
//   returns, which fills returnedAt/durationSec. returnedAt null = still absent.
// - panel: DS's per-panel "Solar panel processing" payload, kept as an
//   incident only when the panel total is incomplete (missedJoints > 0); complete
//   panels are just throughput samples (SolderPanel). zones: per operator zone,
//   seconds present and joints done (DS: presence_time, shoulderings_done).
const DeskSolarShoulderDetectionSchema = new Schema({
  eventType: { type: String, enum: ["absence", "panel"], default: "absence" },
  eventId: { type: String, default: null, index: true },
  panelId: { type: String, default: null },
  zones: {
    type: [{ _id: false, zone: String, presenceSec: Number, done: Number }],
    default: undefined,
  },
  missedJoints: { type: Number, default: undefined, min: 0 },
  requiredJoints: { type: Number, default: undefined, min: 1 },
  completedJoints: { type: Number, default: undefined, min: 0 },
  personCount: { type: Number, default: null, min: 0 },
  capacity: { type: Number, default: null, min: 0 },
  thresholdSec: { type: Number, default: null, min: 0 },
  durationSec: { type: Number, default: null, min: 0 },
  returnedAt: { type: Date, default: null },
  triggerNotification: { type: Boolean, default: true },
});
const DeskSolarShoulderDetectionIncident = Incident.discriminator(
  "deskSolarShoulderDetection",
  DeskSolarShoulderDetectionSchema,
);

// Box packing: one incident per completed box, on top of the generic industrial
// fields (count / alertThreshold / triggerNotification). DS sends zones keyed by
// zone name — { "W1 bottom-left": { box_number, time_taken } } — stored as an
// array like the solder zones so it can be queried and aggregated.
const BoxPackingDetectionSchema = OilLeakageDetectionSchema.clone();
BoxPackingDetectionSchema.add({
  adminId: { type: mongoose.Schema.Types.ObjectId, ref: "Admin", default: null },
  boxId: { type: String, default: null },
  completedBy: { type: String, default: null },
  startTime: { type: Date, default: null },
  endTime: { type: Date, default: null },
  zones: {
    type: [{ _id: false, zone: String, boxNumber: Number, timeTakenSec: Number }],
    default: undefined,
    set: (v) =>
      v && typeof v === "object" && !Array.isArray(v)
        ? Object.entries(v).map(([zone, z]) => ({ zone, boxNumber: z?.box_number, timeTakenSec: z?.time_taken }))
        : v,
  },
  endTimeSource: { type: String, default: null },
  detectedVia: { type: String, default: null },
  confirmationReason: { type: String, default: null },
});
const BoxPackingDetectionIncident = Incident.discriminator(
  "boxPackingDetection",
  BoxPackingDetectionSchema,
);

// Cylinder Stack Height Detection
const loiteringDetectionSchema = new Schema({
  count: {type:Number,default:0},
  triggerNotification: { type: Boolean, default: true },
  // How long the person loitered, in seconds (as sent by the detector).
  loiteringSeconds: { type: Number, default: null },
  // outTime is timeOfIncident; inTime = timeOfIncident - loiteringSeconds.
  // Stored as Dates so the frontend can format hours/minutes/seconds itself.
  inTime: { type: Date, default: null },
  outTime: { type: Date, default: null },
});
const LoiteringDetectionIncident = Incident.discriminator('loiteringDetection', loiteringDetectionSchema);


const TableOccupancyDetectionSchema = new Schema({
  count: {type:Number,default:0},
  triggerNotification: { type: Boolean, default: true },
});
const TableOccupancyDetectionIncident = Incident.discriminator('tableOccupancyDetection', TableOccupancyDetectionSchema);


const FoodServicePPEItemSchema = new Schema(
  {
    yes: { type: Number, default: 0 },
    no: { type: Number, default: 0 }
  },
  { _id: false }
);
const FoodServicePPESchema = new Schema({
  ppe: {
        gloves: {
          type: FoodServicePPEItemSchema,
          default: () => ({})
        },
        apron: {
          type: FoodServicePPEItemSchema,
          default: () => ({})
        },
        vest: {
          type: FoodServicePPEItemSchema,
          default: () => ({})
        },
        hairnet: {
          type: FoodServicePPEItemSchema,
          default: () => ({})
        },
        mask: {
          type: FoodServicePPEItemSchema,
          default: () => ({})
        },
  },
  croudCount: {type:Number},
  triggerNotification: { type: Boolean, default: true },
  timeSeries: [
    {
      timestamp: {
        type: Date,
        default: Date.now,
      },
      croudCount: {type:Number},
      ppe: {
        gloves: {
          type: FoodServicePPEItemSchema,
          default: () => ({})
        },
        apron: {
          type: FoodServicePPEItemSchema,
          default: () => ({})
        },
        vest: {
          type: FoodServicePPEItemSchema,
          default: () => ({})
        },
        hairnet: {
          type: FoodServicePPEItemSchema,
          default: () => ({})
        },
        mask: {
          type: FoodServicePPEItemSchema,
          default: () => ({})
        },
      }
    }
  ]
});
const FoodServicePPEDetectionIncident = Incident.discriminator('foodServicePPEDetection', FoodServicePPESchema);

// Cylinder Stack Height Detection
const mobilePhoneDetectionSchema = new Schema({
  count: {type:Number,default:0},
  numberOfMobileDetected: {type:Number,default:0},
  triggerNotification: { type: Boolean, default: true },
});
const MobilePhoneDetectionIncident = Incident.discriminator('mobilePhoneDetection', mobilePhoneDetectionSchema);

// Cylinder Stack Height Detection
const carModelDetectionSchema = new Schema({
  count: {type:Number,default:0},
  model_name: { type: String, default: null },
  vehicleNumber: { type: String, default: null },
  // Vehicle attributes sent alongside the model read. All optional — a payload
  // that omits them keeps the null defaults.
  color: { type: String, default: null },
  company: { type: String, default: null },
  year: { type: Number, default: null },
  triggerNotification: { type: Boolean, default: true }
});
const CarModelDetectionIncident = Incident.discriminator('carModelDetection', carModelDetectionSchema);

// Vehicle Check-In / Check-Out
const vehicleCheckInOutSchema = new Schema({
  manualVehicleKey: String,
  manualCheckoutOf: { type: Schema.Types.ObjectId },
  manualCheckout: {
    by: String,
    email: String,
    reason: String,
    at: Date,
  },
  count: { type: Number, default: 0 },
  vehicleNumber: { type: String, default: null },
  // Which way the vehicle crossed the configured line: true is an arrival,
  // false a departure. This is the whole point of the detection, so it is
  // required rather than defaulted -- a crossing whose direction the engine
  // could not resolve is not a check-in/out event at all.
  checkin: { type: Boolean, required: true },
  // Attributes carried over when the plate/model engines also read the vehicle.
  // All optional; a payload that omits them keeps the null defaults.
  model_name: { type: String, default: null },
  color: { type: String, default: null },
  company: { type: String, default: null },
  year: { type: Number, default: null },
  triggerNotification: { type: Boolean, default: true },
});
const VehicleCheckInOutIncident = Incident.discriminator('vehicleCheckInOut', vehicleCheckInOutSchema);


const PersonPostureDetectionIncident = Incident.discriminator('personPostureDetection', new Schema({
  triggerNotification: { type: Boolean, default: true },
  count: { type: Number, default: 1, min: 0 },
  posture: { type: String, enum: ['sitting', 'standing'] },
  // Object the person was sitting on (machine, coil, ...), from the detector.
  seat_target: { type: String, lowercase: true, trim: true },
  confidence: { type: Number, min: 0, max: 1 },
}));

const CansStackDetectionIncident = Incident.discriminator('cansStackDetection', new Schema({
  triggerNotification: { type: Boolean, default: true },
  count: { type: Number, default: 1, min: 0 },
  currentStatus: String,
  layers: { type: Number, min: 1 },
  observedLayers: { type: Number, min: 0 },
}));

const PersonSittingOnCanIncident = Incident.discriminator('personSittingOnCan', new Schema({
  adminId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin' },
  triggerNotification: { type: Boolean, default: true },
  currentStatus: { type: String, enum: ['DETECTED'], default: 'DETECTED' },
  count: { type: Number, required: true, min: 1, max: 3 },
}));
// Person Intelligence visits mirrored into the Incident Center as records (severity "info"), one per visit.
// The incident type is the setting type, so licensing and log filters already recognise it.
const personIntelligenceSchema = new Schema({
  adminId: { type: Schema.Types.ObjectId, ref: 'Admin', required: true },
  visitId: { type: String, required: true },
  personId: String,
  personName: String,
  personType: { type: String, enum: ['registered', 'unknown'] },
  source: { type: String, enum: ['FACE', 'BODY'] },
  detectionName: String,
  images: { face: String, person: String, frame: String },
  visitEnd: Date,
});
personIntelligenceSchema.index({ adminId: 1, visitId: 1 }, {
  unique: true, partialFilterExpression: { incidentType: 'personTrackingIntelligenceSettings' },
});
// Model name differs from the stored type: a detection-settings model already owns that name.
const PersonIntelligenceIncident = Incident.discriminator('PersonIntelligenceIncident', personIntelligenceSchema, 'personTrackingIntelligenceSettings');

const SuspendedLoadIncident = Incident.discriminator('personUnderSuspendedLoad', new Schema({
  adminId: { type: Schema.Types.ObjectId, ref: 'Admin' },
  zoneName: String,
  count: { type: Number, min: 1 },
  triggerNotification: { type: Boolean, default: true },
  playbackStart: Date,
  playbackEnd: Date,
}));

export  {
  PersonSittingOnCanIncident,
  SuspendedLoadIncident,
  PersonPostureDetectionIncident,
  CansStackDetectionIncident,
  GenderAgeDetectionIncident,
  MachinePersonAbsenceIncident,
  PotentialTheftIncident,
  PersonIntelligenceIncident,
  MachineOpsDetectionIncident,
  GenderAgeCountIncident,
  EmotionDetectionIncident,
  Incident,
  CountPersonIncident,
  CountVehiclesIncident,
  MotionIncident,
  GenericObjectIncident,
  LoiteringWithAuthIncident,
  LoiteringWithoutAuthIncident,
  AuthorizedAccessIncident,
  DoorAccessImport,
  UnauthorizedAccessIncident,
  LineCrossingAuthIncident,
  FireSmokeDetectionIncident,
  PersonFallSickDetectionIncident,
  UniformDetectionIncident,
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
};
