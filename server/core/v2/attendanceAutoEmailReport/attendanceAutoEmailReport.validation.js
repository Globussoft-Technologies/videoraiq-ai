import Joi from "joi";
import { ATTENDANCE_COLUMNS, BREAK_COLUMNS, VEHICLE_COLUMNS } from "./reportColumns.js";

const objectId = Joi.string().hex().length(24);
const reportTitle = Joi.string()
  .trim()
  .min(2)
  .max(120)
  .pattern(/^[A-Za-z0-9 ]+$/)
  .messages({
    "string.max": "Report title cannot exceed 120 characters.",
    "string.pattern.base": "Emojis and special characters are not allowed in the report title. Use only letters, numbers, and spaces.",
  });
const time = Joi.string().pattern(/^([01]\d|2[0-3]):[0-5]\d$/).messages({
  "string.pattern.base": "schedule.time must be HH:mm",
});
const boxPackingReportType = Joi.string().valid("comparison", "review", "hourly", "total").default("total");

const schedule = Joi.object({
  frequency: Joi.string().valid("daily", "weekly", "monthly", "custom").required(),
  time: time.default("00:00"),
  weekday: Joi.number().integer().min(0).max(6).default(1),
  dayOfMonth: Joi.number().integer().min(1).max(28).default(1).messages({
    "number.base": "Monthly day must be a number between 1 and 28.",
    "number.integer": "Monthly day must be a whole number between 1 and 28.",
    "number.min": "Monthly day must be between 1 and 28.",
    "number.max": "Monthly day must be between 1 and 28.",
  }),
  startDate: Joi.date().iso().allow(null),
  endDate: Joi.date().iso().allow(null),
}).custom((value, helpers) => {
  if (value.frequency === "custom" && (!value.startDate || !value.endDate)) {
    return helpers.error("any.custom", { message: "Custom reports require schedule.startDate and schedule.endDate" });
  }
  if (value.startDate && value.endDate && value.startDate > value.endDate) {
    return helpers.error("any.custom", { message: "schedule.endDate must be on or after schedule.startDate" });
  }
  return value;
}, "schedule validation").messages({ "any.custom": "{{#message}}" });

const target = Joi.object({
  scope: Joi.string().valid("organization", "employees", "departments", "shifts", "cameras", "location").default("organization"),
  employeeIds: Joi.array().items(objectId).default([]),
  departmentIds: Joi.array().items(objectId).default([]),
  shiftIds: Joi.array().items(objectId).default([]),
  location: Joi.string().trim().max(255),
  locations: Joi.array().items(Joi.string().trim().max(255)).unique(),
  nvrIds: Joi.array().items(objectId).unique().default([]),
  cameraIds: Joi.array().items(objectId).default([]),
}).custom((value, helpers) => {
  if (value.scope === "employees" && !value.employeeIds.length) {
    return helpers.error("any.custom", { message: "target.employeeIds is required for employees scope" });
  }
  if (value.scope === "departments" && !value.departmentIds.length) {
    return helpers.error("any.custom", { message: "target.departmentIds is required for departments scope" });
  }
  if (value.scope === "shifts" && !value.shiftIds.length) {
    return helpers.error("any.custom", { message: "target.shiftIds is required for shifts scope" });
  }
  if (value.scope === "cameras" && !value.cameraIds.length) {
    return helpers.error("any.custom", { message: "target.cameraIds is required for cameras scope" });
  }
  return value;
}, "target validation").messages({ "any.custom": "{{#message}}" });

export function vehicleConfigurationError(types, target, formats) {
  if (!types.includes("vehicles")) return target?.scope === "location" ? "Location filtering is available for vehicle reports" : null;
  if (types.length !== 1) return "Vehicle reports must be configured as a separate report";
  if (target?.scope && !["organization", "location"].includes(target.scope)) return "Choose the whole organization or a specific location";
  if (target?.scope === "location" && !target.location && !target.locations?.length) return "Select at least one vehicle report location";
  if (!formats?.length || !formats.every((format) => ["pdf", "csv", "xlsx"].includes(format))) {
    return "Vehicle reports require PDF, CSV or Excel";
  }
  return null;
}

const validateContentSelection = (value, helpers) => {
  const contentTypes = value.contentTypes?.length
    ? [...new Set(value.contentTypes)]
    : [value.contentType || "attendance"];
  value.contentTypes = contentTypes;
  // Retain the legacy scalar for older readers while contentTypes is the
  // authoritative selection for new and combined reports.
  value.contentType = contentTypes.length === 1
    ? contentTypes[0]
    : (contentTypes.includes("attendance") ? "attendance" : contentTypes[0]);
  const vehicleError = vehicleConfigurationError(contentTypes, value.target, value.formats);
  if (vehicleError) return helpers.error("any.custom", { message: vehicleError });
  if (contentTypes.includes("incidents")) {
    if (!value.incidentTypes?.length) {
      return helpers.error("any.custom", { message: "Select at least one incident type" });
    }
    const packingOnly = !contentTypes.includes("attendance") && value.incidentTypes.length === 1 && value.incidentTypes[0] === "boxPackingDetection";
    if (!(value.formats || []).some((format) => format === "pdf" || format === "xlsx" || (packingOnly && format === "csv"))) {
      return helpers.error("any.custom", { message: "Incident reports require PDF or Excel format" });
    }
    if (!contentTypes.includes("attendance") && value.target?.scope && value.target.scope !== "organization") {
      return helpers.error("any.custom", { message: "Audience filtering is only available for attendance reports" });
    }
    if (!contentTypes.includes("attendance") && (value.formats || []).some((format) => format === "breakPdf" || format === "breakXlsx")) {
      return helpers.error("any.custom", { message: "Break log formats are only available for attendance reports" });
    }
  }
  return value;
};

const report = Joi.object({
  title: reportTitle.required(),
  contentType: Joi.string().valid("attendance", "incidents", "vehicles"),
  contentTypes: Joi.array().items(Joi.string().valid("attendance", "incidents", "vehicles")).min(1).unique(),
  incidentTypes: Joi.array().items(Joi.string().trim().min(1).max(120)).unique().default([]),
  reportType: boxPackingReportType,
  pdfLayout: Joi.string().valid("list", "grid").default("list"),
  recipients: Joi.array().items(Joi.string().email()).min(1).required(),
  schedule: schedule.required(),
  target: target.default(),
  formats: Joi.array().items(Joi.string().valid("pdf", "csv", "xlsx", "breakPdf", "breakXlsx")).min(1).unique().required(),
  enabled: Joi.boolean().default(true),
  selectedColumns: Joi.array().items(Joi.string().valid(...ATTENDANCE_COLUMNS)).unique().default([]),
  selectedVehicleColumns: Joi.array().items(Joi.string().valid(...VEHICLE_COLUMNS)).min(1).unique(),
  selectedBreakColumns: Joi.array().items(Joi.string().valid(...BREAK_COLUMNS, "View Image")).unique().default([]),
  sendTestMail: Joi.boolean().default(false),
}).custom(validateContentSelection, "report content validation").messages({ "any.custom": "{{#message}}" });

export const createReportSchema = report;
export const updateReportSchema = Joi.object({
  title: reportTitle,
  contentType: Joi.string().valid("attendance", "incidents", "vehicles"),
  contentTypes: Joi.array().items(Joi.string().valid("attendance", "incidents", "vehicles")).min(1).unique(),
  incidentTypes: Joi.array().items(Joi.string().trim().min(1).max(120)).unique(),
  reportType: Joi.string().valid("comparison", "review", "hourly", "total"),
  pdfLayout: Joi.string().valid("list", "grid"),
  recipients: Joi.array().items(Joi.string().email()).min(1),
  schedule,
  target,
  formats: Joi.array().items(Joi.string().valid("pdf", "csv", "xlsx", "breakPdf", "breakXlsx")).min(1).unique(),
  enabled: Joi.boolean(),
  selectedColumns: Joi.array().items(Joi.string().valid(...ATTENDANCE_COLUMNS)).unique(),
  selectedVehicleColumns: Joi.array().items(Joi.string().valid(...VEHICLE_COLUMNS)).min(1).unique(),
  selectedBreakColumns: Joi.array().items(Joi.string().valid(...BREAK_COLUMNS, "View Image")).unique(),
  sendTestMail: Joi.boolean(),
}).min(1);
