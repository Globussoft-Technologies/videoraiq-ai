import mongoose from "mongoose";

const { ObjectId } = mongoose.Schema.Types;
export const RETENTION_DAYS = 90;

/**
 * Person Movement Tracking: one stay of one employee on one camera, sent by
 * the AI (POST /api/v2/movement/visits). A separate feed: access logs,
 * attendance and incidents are not touched.
 */
const movementVisitSchema = new mongoose.Schema(
  {
    visitId: { type: String, required: true, unique: true },
    seq: { type: Number, required: true }, // last applied message counter
    adminId: { type: ObjectId, required: true },
    userId: { type: ObjectId, required: true }, // authorizedUsers _id, same as access logs
    personName: String,
    cameraId: { type: ObjectId, required: true },
    cameraName: String,
    nvrId: { type: ObjectId, required: true },
    start: { type: Date, required: true }, // never changes after insert
    end: { type: Date, required: true },
    status: { type: String, enum: ["open", "closed", "cancelled"], required: true },
    source: { type: String, enum: ["FACE", "BODY"], required: true },
    score: Number,
    images: { face: String, person: String, frame: String }, // photo URLs from the AI
    closedBy: { type: String, enum: ["ai", "auto"] },
  },
  { timestamps: true },
);

movementVisitSchema.index({ adminId: 1, userId: 1, start: 1 }); // day query
movementVisitSchema.index({ adminId: 1, start: 1, _id: 1 }); // tenant-wide visit pagination
movementVisitSchema.index({ adminId: 1, end: 1 }); // bound recent overlap queries by the end of each visit
movementVisitSchema.index({ status: 1, updatedAt: 1 }); // auto-close job
// Retention: MongoDB removes a visit RETENTION_DAYS after it ended, no cleanup job.
movementVisitSchema.index({ end: 1 }, { expireAfterSeconds: RETENTION_DAYS * 86400 });

export default mongoose.model("MovementVisit", movementVisitSchema, "movement_visits");
