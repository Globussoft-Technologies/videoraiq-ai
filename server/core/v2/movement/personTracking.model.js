import mongoose from "mongoose";
import { RETENTION_DAYS } from "./movement.model.js";

const { ObjectId } = mongoose.Schema.Types;
const visitSchema = new mongoose.Schema({
  adminId: { type: ObjectId, required: true },
  visitId: { type: String, required: true },
  seq: { type: Number, required: true },
  trackingDate: { type: String, required: true },
  personId: { type: String, required: true },
  personLabel: { type: String, required: true },
  cameraId: { type: ObjectId, required: true },
  cameraName: { type: String, required: true },
  nvrId: { type: ObjectId, required: true },
  start: { type: Date, required: true },
  end: { type: Date, required: true },
  status: { type: String, enum: ["open", "closed", "cancelled"], required: true },
  matchType: { type: String, enum: ["new", "same_camera", "other_camera", "same_spot"], required: true },
  cameFromCameraId: String,
  cameFromCameraName: String,
  matchScore: Number,
  snapshotUrl: String,
  snapshotAt: Date,
}, { timestamps: true });

visitSchema.index({ adminId: 1, visitId: 1 }, { unique: true });
visitSchema.index({ adminId: 1, trackingDate: 1, personId: 1, start: 1 });
visitSchema.index({ end: 1 }, { expireAfterSeconds: RETENTION_DAYS * 86400 });

export default mongoose.model("PersonTrackingVisit", visitSchema, "person_tracking_visits");
