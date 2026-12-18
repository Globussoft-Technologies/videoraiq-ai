import mongoose from "mongoose";
import { ATTENDANCE_COLUMNS, BREAK_COLUMNS, VEHICLE_COLUMNS } from "./reportColumns.js";

const scheduleSchema = new mongoose.Schema(
  {
    frequency: {
      type: String,
      enum: ["daily", "weekly", "monthly", "custom"],
      required: true,
    },
    time: { type: String, default: "00:00" },
    weekday: { type: Number, min: 0, max: 6, default: 1 }, // Monday
    dayOfMonth: { type: Number, min: 1, max: 28, default: 1 },
    startDate: { type: Date, default: null },
    endDate: { type: Date, default: null },
  },
  { _id: false },
);

const targetSchema = new mongoose.Schema(
  {
    scope: {
      type: String,
      enum: ["organization", "employees", "departments", "shifts", "cameras", "location"],
      default: "organization",
    },
    employeeIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "authorizedUsers" }],
    departmentIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Department" }],
    shiftIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Shift" }],
    location: { type: String, trim: true },
    locations: [{ type: String, trim: true }],
    nvrIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "NVR" }],
    cameraIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Channel" }],
  },
  { _id: false },
);

// One past delivery — kept so admins can see what was sent, when, to whom,
// and revisit the files later without waiting for another scheduled run.
const deliveryHistorySchema = new mongoose.Schema(
  {
    sentAt: { type: Date, default: Date.now },
    period: { type: String, default: "" },
    rowCount: { type: Number, default: 0 },
    recipients: [{ type: String }],
    files: [
      {
        format: { type: String, enum: ["pdf", "csv", "xlsx", "breakPdf", "breakXlsx"] },
        contentType: { type: String, enum: ["attendance", "incidents", "vehicles"], default: undefined },
        // Relative storage path (as returned by putMedia) — resolved to a
        // full public URL with config.ImageView at read/link-build time, same
        // as every other stored media path in this codebase.
        path: { type: String },
      },
    ],
  },
  { _id: false },
);

const attendanceAutoEmailReportSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    // Kept in this collection so existing schedules and the scheduler remain
    // backward compatible. Records created before this field are attendance.
    contentType: { type: String, enum: ["attendance", "incidents", "vehicles"], default: "attendance" },
    contentTypes: [{ type: String, enum: ["attendance", "incidents", "vehicles"] }],
    incidentTypes: [{ type: String, trim: true }],
    // Box Packing schedules retain the selected report tab for previews,
    // test mails and scheduled attachments.
    reportType: { type: String, enum: ["comparison", "review", "hourly", "total"], default: "total" },
    pdfLayout: { type: String, enum: ["list", "grid"], default: "list" },
    adminId: { type: mongoose.Schema.Types.ObjectId, ref: "Admin", required: true, index: true },
    allWaveBrand: { type: Boolean, default: false },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "users", default: null },
    recipients: [{ type: String, required: true, lowercase: true, trim: true }],
    // Snapshot of Admin.timezone. It is assigned server-side, never selected
    // per report, so every scheduled report follows the organisation timezone.
    timezone: { type: String, required: true },
    schedule: { type: scheduleSchema, required: true },
    target: { type: targetSchema, default: () => ({}) },
    formats: [{ type: String, enum: ["pdf", "csv", "xlsx", "breakPdf", "breakXlsx"] }],
    selectedColumns: [{ type: String, enum: ATTENDANCE_COLUMNS }],
    selectedVehicleColumns: { type: [{ type: String, enum: VEHICLE_COLUMNS }], default: undefined },
    selectedBreakColumns: [{ type: String, enum: BREAK_COLUMNS }],
    enabled: { type: Boolean, default: true },
    subscriptionPaused: { type: Boolean, default: false },
    lastRunKey: { type: String, default: null },
    lastSentAt: { type: Date, default: null },
    lastError: { type: String, default: null },
    // Most-recent-first; capped in the service layer rather than here so the
    // cap can change without a migration.
    history: { type: [deliveryHistorySchema], default: [] },
  },
  { timestamps: true },
);

attendanceAutoEmailReportSchema.index({ adminId: 1, title: 1 }, { unique: true });
attendanceAutoEmailReportSchema.index({ enabled: 1, "schedule.frequency": 1 });

export default mongoose.model("AttendanceAutoEmailReport", attendanceAutoEmailReportSchema);
