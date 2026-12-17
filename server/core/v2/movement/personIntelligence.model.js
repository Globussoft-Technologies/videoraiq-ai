import mongoose from "mongoose";
import { PERSON_INTELLIGENCE } from "../../../constants/detectionTypes.js";

const visitSchema = new mongoose.Schema({
  adminId: { type: mongoose.Schema.Types.ObjectId, required: true },
  visitId: { type: String, required: true },
  seq: Number,
  userId: String,
  personName: String,
  personType: String,
  cameraId: mongoose.Schema.Types.ObjectId,
  cameraName: String,
  nvrId: mongoose.Schema.Types.ObjectId,
  start: Date,
  end: Date,
  status: String,
  source: String,
  score: Number,
  images: { face: String, person: String, frame: String },
  detectionName: String,
}, { timestamps: true });

visitSchema.index({ adminId: 1, visitId: 1 }, { unique: true });
visitSchema.index({ adminId: 1, start: 1 });
visitSchema.index({ adminId: 1, userId: 1 });

const mergeSchema = new mongoose.Schema({
  adminId: { type: mongoose.Schema.Types.ObjectId, required: true },
  mergeId: String,
  fromUserId: String,
  toUserId: String,
  toPersonName: String,
  toPersonType: String,
  reason: String,
  at: Date,
});

mergeSchema.index({ adminId: 1, mergeId: 1 }, { unique: true });
mergeSchema.index({ adminId: 1, fromUserId: 1 }, { unique: true });

export const IntelligenceVisit = mongoose.model("PersonIntelligenceVisit", visitSchema);
export const IntelligenceMerge = mongoose.model("PersonIntelligenceMerge", mergeSchema);

export function linkedIntelligenceIncidents(incidents) {
  return incidents.filter(incident =>
    incident.incidentType === PERSON_INTELLIGENCE && incident.adminId && incident.visitId
  );
}

export function canDeleteLinkedMovementIncidents(req, incidents) {
  const user = req.verified?.userData;
  const channels = user?.memberId ? new Set((req.verified.authorizedChannel?.channels || []).map(String)) : null;
  return incidents.every(incident =>
    String(user?.adminId) === String(incident.adminId) && (!channels || channels.has(String(incident.channelId)))
  );
}

// Keep only the visit key so later deliveries cannot recreate a deleted sighting.
export async function deleteLinkedIntelligenceVisits(incidents) {
  if (!incidents.length) return;
  await IntelligenceVisit.bulkWrite(incidents.map(({ adminId, visitId }) => ({
    replaceOne: {
      filter: { adminId, visitId },
      replacement: { adminId, visitId, status: "deleted" },
      upsert: true,
    },
  })));
}

const deletionSchema = new mongoose.Schema({
  adminId: { type: mongoose.Schema.Types.ObjectId, required: true },
  userId: { type: String, required: true },
  at: { type: Date, required: true },
});
deletionSchema.index({ adminId: 1, userId: 1 }, { unique: true });

export const IntelligenceDeletion = mongoose.model("PersonIntelligenceDeletion", deletionSchema);
