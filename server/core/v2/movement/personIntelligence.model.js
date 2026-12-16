import mongoose from "mongoose";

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

const deletionSchema = new mongoose.Schema({
  adminId: { type: mongoose.Schema.Types.ObjectId, required: true },
  userId: { type: String, required: true },
  at: { type: Date, required: true },
});
deletionSchema.index({ adminId: 1, userId: 1 }, { unique: true });

export const IntelligenceDeletion = mongoose.model("PersonIntelligenceDeletion", deletionSchema);
