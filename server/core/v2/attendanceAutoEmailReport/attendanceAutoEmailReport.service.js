import { applyNwTechEmailBranding } from '../../../utils/branding.js';
import { assertSubscriptionReportCanSend } from '../../../services/subscriptionReports.js';
import { reportEmailLogo, attachAllWaveEmailLogo, isAllWave, reportBrandName, withRequestedReportBrand, withScheduledReportBrand, isAllWaveRequest, hasCustomReportBrand } from '../../../utils/reportBranding.js';
import { drawEmailReportBanner, loadReportHeaderLogo } from "./pdfHeader.js";
import PDFDocument from "pdfkit";
import moment from "moment-timezone";
import mongoose from "mongoose";
// import sendGridMail from "../../../mailService/mail.transport.js";
import sendGridMail from "@sendgrid/mail";
import config from "config";
import Joi from "joi";
import Response from "../../../utils/response.js";
import logger from "../../../utils/logger.js";
import { putMediaV2 as putMedia } from "../adminStorage/mediaStorage.v2.js";
import Attendance from "../attendance/attendance.model.js";
import AttendanceSettings from "../attendance/attendanceSettings.model.js";
import AuthorizedUsers from "../authorizedUsers/authorizedUsers.model.js";
import Department from "../departments/departments.model.js";
import Channel from "../channels/channels.model.js";
import NVR from "../NVR/nvr.model.js";
import Location from "../locations/location.model.js";
import Shift from "../shifts/shifts.model.js";
import ShiftSchedule from "../shifts/shiftSchedule.model.js";
import ShiftEffectiveAssignment from "../shifts/shiftEffectiveAssignment.model.js";
import Admin from "../admin/admin.model.js";
import Report from "./attendanceAutoEmailReport.model.js";
import { createReportSchema, updateReportSchema, vehicleConfigurationError } from "./attendanceAutoEmailReport.validation.js";
import { trackFailedEmail, trackOutboundEmail } from "../emailMonitoring/emailTracker.js";
import { buildMonthlyStatusWorkbook } from "./monthlyStatusSheet.js";
import { buildAttendanceWorkbook } from "./attendanceWorkbook.js";
import { ATTENDANCE_COLUMNS, BREAK_COLUMNS, VEHICLE_COLUMNS, normalizeVehicleColumns, displayLateDurationTable, formatLateDuration, selectTableColumns } from "./reportColumns.js";
export { formatLateDuration } from "./reportColumns.js";
import { buildBreakPdf, buildBreakWorkbook } from "./breakLogReport.js";
import {
  buildIncidentGridPdf,
  buildIncidentListPdf,
  buildIncidentWorkbook,
  buildBoxPackingCsv,
  incidentRowsForReport,
} from "./incidentReport.js";

import { VEHICLE_TITLE, displayVehicleSummary, isSnapshotColumn, vehicleReportFile, vehicleRowsForReport } from "./vehicleReport.js";

const DEFAULT_TIMEZONE = "Asia/Kolkata";
// Fixed label shown in the email, subject and PDF â€” the report's own title
// (an internal name like "Email Test") is never surfaced to recipients.
const REPORT_DISPLAY_TITLE = "Attendance Report Email";
const INCIDENT_REPORT_DISPLAY_TITLE = "Incident Report Email";
const COMBINED_REPORT_DISPLAY_TITLE = "Attendance & Incident Report Email";
// SendGrid's complete message limit is about 30 MB. Keeping raw fallback
// attachments under 20 MiB leaves room for base64 expansion and the HTML body.
const MAX_FALLBACK_ATTACHMENT_BYTES = 20 * 1024 * 1024;
const V2_BLUE = "#609ff7";
let runner = null;
let runnerBusy = false;

function reportContentTypes(report = {}) {
  const selected = Array.isArray(report.contentTypes) && report.contentTypes.length
    ? report.contentTypes
    : [report.contentType || "attendance"];
  return [...new Set(selected.map(String))].filter((value) => value === "attendance" || value === "incidents" || value === "vehicles");
}

function reportIncludes(report, contentType) {
  return reportContentTypes(report).includes(contentType);
}

function reportForContent(report, contentType) {
  const value = typeof report?.toObject === "function" ? report.toObject() : report;
  return { ...value, contentType, contentTypes: [contentType] };
}

function reportKind(report) {
  const types = reportContentTypes(report);
  if (types.includes("vehicles")) return VEHICLE_TITLE;
  if (types.length > 1) return "Attendance & Incident";
  return types[0] === "incidents" ? "Incident" : "Attendance";
}

function adminIdFrom(req) {
  return req?.verified?.userData?.adminId;
}

function validTimezone(value) {
  try {
    // Intl resolves to its own canonical alias (e.g. Asia/Kolkata -> Asia/Calcutta),
    // which reads oddly to admins who picked the modern name. Keep the value they
    // selected as long as it's a recognised zone.
    Intl.DateTimeFormat("en-US", { timeZone: value }).resolvedOptions().timeZone;
    return value;
  } catch {
    return null;
  }
}

function asObjectId(id) {
  if (id instanceof mongoose.Types.ObjectId) return id;
  return new mongoose.Types.ObjectId(id);
}

function reportTimezone(report) {
  return validTimezone(report.timezone) || DEFAULT_TIMEZONE;
}

async function savedAdminTimezone(adminId) {
  const admin = await Admin.findById(adminId).select("timezone").lean();
  return validTimezone(admin?.timezone) || null;
}

/**
 * Every duration in the report, as hours and minutes ("36:06").
 *
 * Hours accumulate rather than rolling into days: a 36-hour span reads "36:06",
 * not "1d 12h 6m". A duration column is read to compare and to add up, and a
 * mixed day/hour/minute label does neither â€” 36:06 sorts and sums against the
 * rows around it, which "1d 12h 6m" cannot.
 *
 * Seconds are dropped deliberately: attendance is reported to the minute
 * everywhere else (shift windows, break totals, the monthly-status sheet), so
 * carrying seconds here only invited rounding mismatches between columns.
 */
function formatPeriodDuration(minutes) {
  if (!Number.isFinite(minutes) || minutes <= 0) return "00:00";
  const total = Math.round(minutes);
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

function formatUnitDurationFromMs(ms) {
  const totalSeconds = Math.max(0, Math.round(Number(ms) / 1000));
  if (!totalSeconds) return "0m";
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours) return `${hours}h${minutes ? ` ${minutes}m` : ""}`;
  return `${minutes}m${seconds ? ` ${seconds}s` : ""}`;
}

function eventCamera(event) {
  return event?.channel?.customName || event?.channel?.name || "-";
}

// Pair sequential checkoutâ†’checkin events into breaks for one day's events.
// Byte-for-byte the same algorithm as pairBreaks in attendance.service.js so
// the break total here always matches the Attendance Logs table and the Break
// Logs dialog: a checkout only opens a break after the first check-in
// (`hasCheckedIn`), and the last check-out is a bookend, never a break.
function pairBreaks(events) {
  const sorted = [...(events || [])].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
  const pairs = [];
  let currentCheckout = null;
  let hasCheckedIn = false;
  for (const event of sorted) {
    if (event.cameraType === "checkin") {
      if (currentCheckout) {
        pairs.push({ checkout: currentCheckout, checkin: event });
        currentCheckout = null;
      }
      hasCheckedIn = true;
    } else if (hasCheckedIn && !currentCheckout && event.cameraType === "checkout") {
      currentCheckout = event;
    }
  }
  return pairs;
}

// Total break minutes â€” each (checkin âˆ’ checkout) gap rounded to whole minutes
// and floored at 0, exactly like breakMinutesFromPairs in attendance.service.js.
function breakMinutesFromPairs(pairs) {
  return pairs.reduce((sum, pair) => {
    const ms = new Date(pair.checkin.timestamp) - new Date(pair.checkout.timestamp);
    return sum + (ms > 0 ? Math.round(ms / 60000) : 0);
  }, 0);
}

// Pair each check-in with the next check-out into a "work session". Mirrors
// pairBreaks' shape but for worked time: a check-in opens a session, the first
// check-out after it closes it. A trailing check-in with no matching check-out
// is still returned (checkout: null) so it shows as an open session.
function pairWorkSessions(events) {
  const sorted = [...(events || [])].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
  const sessions = [];
  let openCheckin = null;
  for (const event of sorted) {
    if (event.cameraType === "checkin") {
      if (!openCheckin) openCheckin = event;
    } else if (event.cameraType === "checkout" && openCheckin) {
      sessions.push({ checkin: openCheckin, checkout: event });
      openCheckin = null;
    }
  }
  if (openCheckin) sessions.push({ checkin: openCheckin, checkout: null });
  return sessions;
}

// Worked minutes for one session (checkout âˆ’ checkin), whole minutes, floored
// at 0. An open session (no checkout) contributes 0, matching how the day
// total is derived from first check-in â†’ last check-out only.
function sessionMinutes(session) {
  if (!session.checkin || !session.checkout) return 0;
  const ms = new Date(session.checkout.timestamp) - new Date(session.checkin.timestamp);
  return ms > 0 ? Math.round(ms / 60000) : 0;
}

function checkInImageUrl(event) {
  const images = event?.images;
  // Prefer the full camera frame (whole scene, highest resolution), then the
  // person bounding box, then the tight face crop as a last resort â€” the face
  // crop is tiny and low-res on its own.
  const mediaPath = images?.frame || images?.person || images?.face;
  if (!mediaPath) return "-";
  const base = config.get("ImageView");
  return `${base}${mediaPath.startsWith("/") ? "" : "/"}${mediaPath}`;
}

// Clock time only (e.g. "10:31:07 PM"), matching the per-session rows in the
// spreadsheet layout.
function formatClock(value, timezone) {
  return value ? moment(value).tz(timezone).format("hh:mm:ss A") : "-";
}

function cleanDate(value, timezone) {
  if (!value) return null;
  const dateText = value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
  return moment.tz(dateText, "YYYY-MM-DD", true, timezone).startOf("day");
}

function normalizeSchedule(schedule, timezone) {
  if (schedule.frequency !== "custom") return schedule;
  return {
    ...schedule,
    startDate: cleanDate(schedule.startDate, timezone)?.toDate(),
    endDate: cleanDate(schedule.endDate, timezone)?.toDate(),
  };
}

function rangeForReport(report, reference = moment()) {
  const timezone = reportTimezone(report);
  const now = reference.clone().tz(timezone);
  const { frequency, startDate, endDate } = report.schedule;
  let start;
  let end;

  if (frequency === "daily") {
    end = now.clone().subtract(1, "day").endOf("day");
    start = end.clone().startOf("day");
  } else if (frequency === "weekly") {
    end = now.clone().subtract(1, "day").endOf("day");
    start = end.clone().subtract(6, "days").startOf("day");
  } else if (frequency === "monthly") {
    end = now.clone().subtract(1, "month").endOf("month");
    start = end.clone().startOf("month");
  } else {
    start = moment(startDate).tz(timezone).startOf("day");
    end = moment(endDate).tz(timezone).endOf("day");
  }

  return { timezone, start, end, label: `${start.format("DD MMM YYYY")} â€“ ${end.format("DD MMM YYYY")}` };
}

// A one-day custom range is still a daily report from the recipient's point
// of view. Use the PDF-style attendance table for it instead of routing it to
// the multi-day status-matrix workbook solely because its frequency is named
// "custom".
export function usesDailyAttendanceWorkbook(report, summary) {
  // A selected-column report needs the table, rather than a calendar matrix,
  // so its Excel and PDF attachments expose the same selected fields.
  if (report?.selectedColumns?.length) return true;
  if (report?.schedule?.frequency === "daily") return true;
  if (!summary?.start || !summary?.end) return false;
  const timezone = validTimezone(summary.timezone) || reportTimezone(report);
  const startDay = moment(summary.start).tz(timezone).format("YYYY-MM-DD");
  const endDay = moment(summary.end).tz(timezone).format("YYYY-MM-DD");
  return startDay === endDay;
}

function statusForRow(row, rules) {
  if (!row.firstCheckIn) return "Absent";
  if (!row.lastCheckOut) return "Checked In";
  const minutes = Math.max(0, (new Date(row.lastCheckOut) - new Date(row.firstCheckIn)) / 60000);
  if (minutes >= rules.fullDayHours * 60) return "Present";
  if (minutes >= rules.halfDayHours * 60) return "Half Day";
  return "Absent";
}

// Employee records can carry junk instead of a real value â€” the literal
// string "null" (from a bad import/migration) or a bare country code with no
// actual subscriber number (e.g. "91"). Both are truthy so `value || "-"`
// lets them through; treat them as missing too.
function cleanField(value, { minDigits = 0 } = {}) {
  if (value === null || value === undefined) return "-";
  const text = String(value).trim();
  if (!text || text.toLowerCase() === "null" || text.toLowerCase() === "undefined") return "-";
  if (minDigits && /^\d+$/.test(text) && text.length < minDigits) return "-";
  return text;
}

export function csvCell(value) {
  const string = String(value ?? "");
  return /[",\r\n]/.test(string) ? `"${string.replaceAll('"', '""')}"` : string;
}

export function rowFromAttendance(item, timezone, rules) {
  const events = [...(item.events || [])].sort((left, right) => new Date(left.timestamp) - new Date(right.timestamp));
  const checkins = events.filter((event) => event.cameraType === "checkin");
  const checkouts = events.filter((event) => event.cameraType === "checkout");
  const firstCheckIn = checkins[0] || null;
  const lastCheckOut = checkouts.at(-1) || null;
  const employee = item.employee || {};

  //   - Total Break Hrs (Day)    = Î£ (checkin âˆ’ checkout) gaps  (pairBreaks +
  //     breakMinutesFromPairs), per-pair rounding. Shown alongside only â€” never
  //     added into any working figure.
  const breakPairs = pairBreaks(events);
  const breakMinutes = breakMinutesFromPairs(breakPairs);

  // Each break gap keyed by the check-in that ENDED it, so a session can look
  // up how long the employee was away immediately before it started. Keying by
  // the timestamp (rather than by position) keeps the two pairings â€” which
  // walk the same events but pair them differently â€” from drifting apart.
  const breakBeforeCheckin = new Map(
    breakPairs.map((pair) => {
      const ms = new Date(pair.checkin.timestamp) - new Date(pair.checkout.timestamp);
      return [String(pair.checkin.timestamp), ms > 0 ? Math.round(ms / 60000) : 0];
    }),
  );

  // Every check-in/check-out pairing for the day, each with its own worked
  // duration and snapshot links.
  const workSessions = pairWorkSessions(events);
  const sessionCells = workSessions.map((session) => ({
    checkIn: session.checkin ? formatClock(session.checkin.timestamp, timezone) : "-",
    checkOut: session.checkout ? formatClock(session.checkout.timestamp, timezone) : "-",
    // Hours and minutes ("02:30"), hours accumulating past 24.
    duration: formatPeriodDuration(sessionMinutes(session)),
    checkInCamera: eventCamera(session.checkin),
    checkOutCamera: eventCamera(session.checkout),
    checkInImage: session.checkin ? checkInImageUrl(session.checkin) : "-",
    checkOutImage: session.checkout ? checkInImageUrl(session.checkout) : "-",
    // How long the employee was away just before this session began. The very
    // first session of the day has nothing before it, so it reads "-" rather
    // than a misleading 00:00:00.
    breakBefore: breakBeforeCheckin.has(String(session.checkin?.timestamp))
      ? formatPeriodDuration(breakBeforeCheckin.get(String(session.checkin.timestamp)))
      : "-",
  }));

  // The first session's clock times / worked duration go on the day line
  // itself; the remaining sessions become the sub-rows. This avoids repeating
  // the first check-in/check-out (once on the day line as "first in / last out",
  // once as session 1).
  const firstSessionCells = sessionCells[0] || null;
  const sessions = sessionCells.slice(1);
  const pairedEvents = new Set(workSessions.flatMap((session) => [session.checkin, session.checkout].filter(Boolean)));
  const allSessions = [
    ...workSessions.map((session, index) => ({ ...sessionCells[index], sortAt: new Date(session.checkin.timestamp).getTime() })),
    ...events.filter((event) => !pairedEvents.has(event)).map((event) => ({
      checkIn: event.cameraType === "checkin" ? formatClock(event.timestamp, timezone) : "-",
      checkOut: event.cameraType === "checkout" ? formatClock(event.timestamp, timezone) : "-",
      duration: "-",
      checkInCamera: event.cameraType === "checkin" ? eventCamera(event) : "-",
      checkOutCamera: event.cameraType === "checkout" ? eventCamera(event) : "-",
      checkInImage: event.cameraType === "checkin" ? checkInImageUrl(event) : "-",
      checkOutImage: event.cameraType === "checkout" ? checkInImageUrl(event) : "-",
      sortAt: new Date(event.timestamp).getTime(),
    })),
  ].sort((left, right) => left.sortAt - right.sortAt);

  // Total Working Hrs (Day) = Î£ of every work-session's worked minutes (actual
  // time on the clock between a check-in and its check-out). Breaks are NOT
  // included. This is exactly the sum of the Duration column for the day.
  const workingMinutesDay = workSessions.reduce((sum, session) => sum + sessionMinutes(session), 0);

  const row = {
    date: moment(item.createdAt).tz(timezone).format("DD MMM YYYY"),
    employeeKey: String(employee._id || employee.emp_id || ""),
    employeeId: cleanField(employee.emp_id),
    employee: `${employee.firstName || ""} ${employee.lastName || ""}`.trim() || "Unknown employee",
    email: cleanField(employee.email),
    // A phone number under 8 digits is just a stray country code (e.g.
    // "91") left over with no actual subscriber number attached.
    phone: cleanField(employee.phoneNumber, { minDigits: 8 }),
    designation: cleanField(employee.designation),
    branch: cleanField(employee.branch),
    department: cleanField(employee.departmentId?.departmentName),
    departmentKey: String(employee.departmentId?._id || ""),
    location: cleanField(employee.location),
    // Day line carries the FIRST work session's check-in / check-out / worked
    // duration. Remaining sessions are the sub-rows (`sessions` below).
    checkIn: firstSessionCells ? firstSessionCells.checkIn : (firstCheckIn ? formatClock(firstCheckIn.timestamp, timezone) : "-"),
    checkOut: firstSessionCells ? firstSessionCells.checkOut : (lastCheckOut ? formatClock(lastCheckOut.timestamp, timezone) : "-"),
    duration: firstSessionCells ? firstSessionCells.duration : "-",
    // Hours and minutes ("36:06") â€” see formatPeriodDuration.
    workingHoursDay: formatPeriodDuration(workingMinutesDay),
    // The day line shows the first work session, and nothing precedes it.
    breakBefore: firstSessionCells ? firstSessionCells.breakBefore : "-",
    breakHoursDay: formatPeriodDuration(breakMinutes),
    // Filled in by applyPeriodTotals once every day for this employee has been read.
    workingHoursPeriod: "00:00",
    breakHoursPeriod: "00:00",
    // Per-employee period total sums this (the summed session working minutes).
    workingMinutesDay: workingMinutesDay,
    breakMinutesDay: breakMinutes,
    // Attendance Logs shows the first check-in, last checkout, and their
    // elapsed span as Hours; keep these separate from session-work totals.
    firstCheckInTime: firstCheckIn ? formatClock(firstCheckIn.timestamp, timezone) : "--",
    lastCheckOutTime: lastCheckOut ? formatClock(lastCheckOut.timestamp, timezone) : "--",
    lastCheckOutCamera: eventCamera(lastCheckOut),
    lastCheckOutImage: lastCheckOut ? checkInImageUrl(lastCheckOut) : "-",
    attendanceHoursMinutes: firstCheckIn && lastCheckOut
      ? Math.max(0, Math.round((new Date(lastCheckOut.timestamp) - new Date(firstCheckIn.timestamp)) / 60000))
      : null,
    attendanceActive: Boolean(firstCheckIn && !lastCheckOut),
    breakCount: breakPairs.length,
    checkInCount: checkins.length,
    checkOutCount: checkouts.length,
    // Day line = first session, so its cameras / snapshot are the first
    // session's too (fall back to first-in / last-out when there are no paired
    // sessions at all).
    checkInCamera: firstSessionCells ? firstSessionCells.checkInCamera : eventCamera(firstCheckIn),
    checkOutCamera: firstSessionCells ? firstSessionCells.checkOutCamera : eventCamera(lastCheckOut),
    checkInImage: firstSessionCells ? firstSessionCells.checkInImage : (firstCheckIn ? checkInImageUrl(firstCheckIn) : "-"),
    checkOutImage: firstSessionCells ? firstSessionCells.checkOutImage : (lastCheckOut ? checkInImageUrl(lastCheckOut) : "-"),
    sessions,
    allSessions,
    // One entry per break the employee took that day, in order. The break log
    // report renders one row from each; the attendance report only ever needs
    // their sum, which `breakMinutesDay` above already carries.
    breaks: breakPairs.map((pair, index) => {
      const minutes = breakBeforeCheckin.get(String(pair.checkin.timestamp)) ?? 0;
      return {
        index: index + 1,
        outAt: formatClock(pair.checkout.timestamp, timezone),
        inAt: formatClock(pair.checkin.timestamp, timezone),
        duration: formatUnitDurationFromMs(
          new Date(pair.checkin.timestamp) - new Date(pair.checkout.timestamp),
        ),
        minutes,
        outCamera: eventCamera(pair.checkout),
        inCamera: eventCamera(pair.checkin),
        outImage: checkInImageUrl(pair.checkout),
        inImage: checkInImageUrl(pair.checkin),
        image: checkInImageUrl(pair.checkout),
      };
    }),
    status: "",
    // Unknown for legacy raw records: never claim on-time without an assessment.
    isLate: typeof item.arrivalAssessment?.isLate === "boolean"
      ? item.arrivalAssessment.isLate : null,
    lateMinutes: typeof item.arrivalAssessment?.isLate === "boolean"
      ? Math.max(0, Number(item.arrivalAssessment.lateMinutes) || 0) : null,
    // Raw values the monthly-status sheet needs. The display columns above are
    // already formatted for the PDF/CSV grid; the sheet needs the underlying
    // date, clock times and shift to place each day in its own column.
    dateKey: moment(item.createdAt).tz(timezone).format("YYYY-MM-DD"),
    inTime: firstCheckIn ? moment(firstCheckIn.timestamp).tz(timezone).format("HH:mm") : "",
    outTime: lastCheckOut ? moment(lastCheckOut.timestamp).tz(timezone).format("HH:mm") : "",
    shift: employee.shiftId || null,
  };
  row.status = statusForRow({ firstCheckIn: firstCheckIn?.timestamp, lastCheckOut: lastCheckOut?.timestamp }, rules);
  return row;
}

function attendanceQuery(report, start, end) {
  const query = {
    user: asObjectId(report.adminId),
    createdAt: { $gte: start.toDate(), $lte: end.toDate() },
  };
  return query;
}

async function applyTargetScope(query, target) {
  if (target.scope === "employees") {
    query.employee = { $in: target.employeeIds.map(asObjectId) };
  } else if (target.scope === "departments") {
    const employees = await AuthorizedUsers.find({
      adminId: query.user,
      departmentId: { $in: target.departmentIds.map(asObjectId) },
    }).distinct("_id");
    query.employee = { $in: employees };
  } else if (target.scope === "cameras") {
    query["events.channel"] = { $in: target.cameraIds.map(asObjectId) };
  }
  return query;
}

// A year of attendance for a large org can be hundreds of thousands of
// documents. Loading them into one array with .find().lean() holds every
// document (plus its populated employee/channel subdocs) in memory at once,
// which is what made large custom-range reports slow/OOM-prone. A cursor
// processes one document at a time â€” memory stays flat regardless of range.
const CURSOR_BATCH_SIZE = 500;

/**
 * Streams attendance rows for a report, converting each raw document to a
 * report row via `onRow` as it's read rather than materializing the whole
 * result set. Returns summary info ({ timezone, start, end, label, rowCount }).
 */
async function streamReportRows(report, reference, onRow) {
  const { timezone, start, end, label } = rangeForReport(report, reference);
  const target = report.target || {};
  const query = await applyTargetScope(attendanceQuery(report, start, end), target);
  const selectedCameras = target.scope === "cameras"
    ? new Set((target.cameraIds || []).map(String))
    : null;
  let selectedShifts = null;
  let schedulesByEmployee = null;
  let assignmentsByEmployee = null;
  let shiftsById = null;
  if (target.scope === "shifts") {
    selectedShifts = new Set((target.shiftIds || []).map(String));
    const shiftIds = [...selectedShifts].map(asObjectId);
    const startDay = start.format("YYYY-MM-DD");
    const endDay = end.format("YYYY-MM-DD");
    const [standing, effective, scheduled] = await Promise.all([
      AuthorizedUsers.find({ adminId: report.adminId, shiftId: { $in: shiftIds } }).distinct("_id"),
      ShiftEffectiveAssignment.find({ adminId: report.adminId, shiftId: { $in: shiftIds }, from: { $lte: endDay } }).distinct("employee"),
      ShiftSchedule.find({ adminId: report.adminId, shiftId: { $in: shiftIds }, date: { $gte: startDay, $lte: endDay } }).distinct("employee"),
    ]);
    const employeeIds = [...new Set([...standing, ...effective, ...scheduled].map(String))].map(asObjectId);
    query.employee = { $in: employeeIds };
    const [schedules, assignments, shifts] = await Promise.all([
      ShiftSchedule.find({ adminId: report.adminId, employee: { $in: employeeIds }, date: { $gte: startDay, $lte: endDay } }).select("employee date shiftId isOff").lean(),
      ShiftEffectiveAssignment.find({ adminId: report.adminId, employee: { $in: employeeIds }, from: { $lte: endDay } }).select("employee from shiftId").sort({ from: -1 }).lean(),
      Shift.find({ adminId: report.adminId, _id: { $in: shiftIds } }).lean(),
    ]);
    schedulesByEmployee = new Map();
    for (const schedule of schedules) schedulesByEmployee.set(`${schedule.employee}:${schedule.date}`, schedule);
    assignmentsByEmployee = new Map();
    for (const assignment of assignments) {
      const employeeId = String(assignment.employee);
      if (!assignmentsByEmployee.has(employeeId)) assignmentsByEmployee.set(employeeId, []);
      assignmentsByEmployee.get(employeeId).push(assignment);
    }
    shiftsById = new Map(shifts.map((shift) => [String(shift._id), shift]));
  }

  const settings = await AttendanceSettings.findOne({ adminId: report.adminId }).lean();
  const rules = { fullDayHours: settings?.fullDayHours || 8, halfDayHours: settings?.halfDayHours || 4 };

  const cursor = Attendance.find(query)
    .populate({
      path: "employee",
      populate: [
        { path: "departmentId", select: "departmentName" },
        // The monthly-status sheet grades every day of the month, including
        // the ones with no attendance record at all, against the employee's
        // shift â€” see monthlyStatusSheet.js.
        { path: "shiftId" },
      ],
    })
    .populate({ path: "events.channel", select: "name customName" })
    .sort({ createdAt: 1 })
    .batchSize(CURSOR_BATCH_SIZE)
    .lean()
    .cursor();

  let rowCount = 0;
  for await (const item of cursor) {
    // The Attendance Logs UI joins employee via an aggregation $lookup +
    // $unwind (no preserveNullAndEmptyArrays), which drops any record whose
    // employee reference doesn't resolve â€” e.g. a deleted employee, or an
    // unauthorized/unrecognised detection with no linked employee. .populate()
    // instead leaves `employee` null for those, so without this filter the
    // exported report includes "Unknown employee" rows the UI never shows.
    if (!item.employee) continue;
    if (selectedCameras) {
      const eventsByCamera = new Map();
      for (const event of item.events) {
        const cameraId = String(event.channel?._id || event.channel || "");
        if (!selectedCameras.has(cameraId)) continue;
        if (!eventsByCamera.has(cameraId)) eventsByCamera.set(cameraId, []);
        eventsByCamera.get(cameraId).push(event);
      }
      for (const [cameraId, events] of eventsByCamera) {
        onRow(rowFromAttendance({ ...item, events }, timezone, rules), cameraId);
        rowCount += 1;
      }
    } else if (selectedShifts) {
      const employeeId = String(item.employee._id);
      const day = moment(item.createdAt).tz(timezone).format("YYYY-MM-DD");
      const schedule = schedulesByEmployee.get(`${employeeId}:${day}`);
      const assignment = (assignmentsByEmployee.get(employeeId) || []).find((entry) => entry.from <= day);
      const shiftId = schedule
        ? (schedule.isOff ? null : schedule.shiftId)
        : assignment ? assignment.shiftId : item.employee.shiftId?._id || item.employee.shiftId;
      const selectionId = String(shiftId || "");
      if (!selectedShifts.has(selectionId)) continue;
      const employee = { ...item.employee, shiftId: shiftsById.get(selectionId) };
      onRow(rowFromAttendance({ ...item, employee }, timezone, rules), selectionId);
      rowCount += 1;
    } else {
      onRow(rowFromAttendance(item, timezone, rules), String(item.employee.shiftId?._id || ""));
      rowCount += 1;
    }
  }

  return { timezone, start, end, label, rowCount, rules };
}

// Selected-period totals are per-employee sums of daily working and break time
// across every day in the report range. They can only be filled after every
// row has been collected. Mutates rows in place.
export function applyPeriodTotals(rows) {
  const totals = new Map();
  for (const row of rows) {
    const current = totals.get(row.employeeKey) || { workingMinutes: 0, breakMinutes: 0 };
    current.workingMinutes += row.workingMinutesDay || 0;
    current.breakMinutes += row.breakMinutesDay || 0;
    totals.set(row.employeeKey, current);
  }
  for (const row of rows) {
    const periodTotals = totals.get(row.employeeKey) || { workingMinutes: 0, breakMinutes: 0 };
    row.workingMinutesPeriod = periodTotals.workingMinutes;
    row.breakMinutesPeriod = periodTotals.breakMinutes;
    // Hours and minutes ("223:51"), hours accumulating rather than rolling
    // into days, so the column stays comparable and summable.
    row.workingHoursPeriod = formatPeriodDuration(periodTotals.workingMinutes);
    row.breakHoursPeriod = formatPeriodDuration(periodTotals.breakMinutes);
  }
  return rows;
}

async function reportRows(report, reference) {
  const rows = [];
  const { timezone, label } = await streamReportRows(report, reference, (row) => rows.push(row));
  applyPeriodTotals(rows);
  // Drop the internal per-employee grouping key before the rows go out over the
  // preview API.
  const cleanRows = rows.map(({ employeeKey, ...rest }) => rest);
  // Same expanded day / session / (per-employee-day) total line list the PDF and
  // CSV render, so the preview modal shows the exact layout recipients receive
  // (multi-row check-in/check-out sessions + a per-day total row) instead of a
  // flattened one-row-per-day view. `headers` pairs with each line's `cells`.
  const table = displayLateDurationTable(selectTableColumns(REPORT_HEADERS, reportTableRows(rows), report.selectedColumns));
  return {
    rows: cleanRows,
    headers: table.headers,
    tableRows: table.lines,
    timezone,
    label,
  };
}

export function imageCell(url, text = "View Image") {
  return url && url !== "-" ? { text, link: url } : "-";
}

// Single source of truth for the report grid. Each column declares its header
// and a value function per line kind:
//   day     â€” one per employee-day: identity + the FIRST work session's
//             check-in / check-out / worked duration.
//   session â€” one per remaining check-in/check-out pair (sessions 2..N): that
//             pair's clock times, its own worked duration, cameras, snapshot.
//   total   â€” one per employee-day: Î£ session working hrs, the break total and
//             the period total.
/** A shift's display name, or "-" when the employee holds no shift. */
export function shiftNameFor(shift) {
  return shift?.name || "-";
}

/**
 * A shift's window as "09:00 - 18:00". Night shifts are flagged, since the
 * end time being earlier than the start would otherwise read as a typo.
 */
export function shiftTimingsFor(shift) {
  if (!shift?.startTime || !shift?.endTime) return "-";
  const window = `${shift.startTime} - ${shift.endTime}`;
  return shift.isNightShift ? `${window} (night)` : window;
}

// A column with no function for a kind renders blank there automatically â€” no
// hand-placed "" padding, and adding/reordering a column can't misalign rows.
const REPORT_COLUMNS = [
  { header: "S No", day: (ctx) => String(ctx.index + 1) },
  { header: "Employee ID", day: (ctx) => ctx.row.employeeId },
  {
    header: "Employee Name",
    day: (ctx) => ctx.row.employee,
  },
  { header: "Department", day: (ctx) => ctx.row.department },
  // The shift an employee holds is what their check-in/check-out is judged
  // against, so the report shows it beside the times rather than leaving the
  // reader to look it up. Unassigned employees render "-", never a default
  // shift they were never actually on.
  { header: "Shift Name", day: (ctx) => shiftNameFor(ctx.row.shift) },
  { header: "Shift Timings", day: (ctx) => shiftTimingsFor(ctx.row.shift) },
  { header: "Date", day: (ctx) => ctx.row.date },
  { header: "Location/Unit Number", day: (ctx) => ctx.row.location },
  {
    header: "Check in",
    day: (ctx) => ctx.row.checkIn,
    session: (ctx) => ctx.session.checkIn,
  },
  {
    header: "Check out",
    day: (ctx) => ctx.row.checkOut,
    session: (ctx) => ctx.session.checkOut,
  },
  {
    header: "Duration",
    day: (ctx) => ctx.row.duration,
    session: (ctx) => ctx.session.duration,
  },
  {
    header: "Total Working Hours for the Day",
    total: (ctx) => ctx.row.workingHoursDay,
  },
  {
    // Per-session break: the gap between the previous check-out and this
    // session's check-in. Blank on the total line, where the day's summed
    // break is reported by the column beside it instead.
    header: "Break Time",
    day: (ctx) => ctx.row.breakBefore,
    session: (ctx) => ctx.session.breakBefore,
  },
  {
    header: "Total Break Hours for the Day",
    total: (ctx) => ctx.row.breakHoursDay,
  },
  {
    header: "Total Break Hours for the Selected Period",
    total: (ctx) => ctx.row.breakHoursPeriod,
  },
  {
    header: "Total Working Hours for the Selected Period",
    total: (ctx) => ctx.row.workingHoursPeriod,
  },
  {
    header: "Checkin Camera",
    day: (ctx) => ctx.row.checkInCamera,
    session: (ctx) => ctx.session.checkInCamera,
  },
  {
    header: "Checkout Camera",
    day: (ctx) => ctx.row.checkOutCamera,
    session: (ctx) => ctx.session.checkOutCamera,
  },
  {
    header: "Checkin Image",
    day: (ctx) => imageCell(ctx.row.checkInImage, "Checkin Image"),
    session: (ctx) => imageCell(ctx.session.checkInImage, "Checkin Image"),
  },
  {
    header: "Checkout Image",
    day: (ctx) => imageCell(ctx.row.checkOutImage, "Checkout Image"),
    session: (ctx) => imageCell(ctx.session.checkOutImage, "Checkout Image"),
  },
  { header: "Late Check-in", day: ({ row }) => row.isLate == null ? "-" : row.isLate ? "Yes" : "No" },
  { header: "Late By (minutes)", day: ({ row }) => row.lateMinutes ?? "-" },
];

// Exported so tests can locate a column by name rather than by a hard-coded
// index â€” adding or reordering a column then can't silently break them.
export const REPORT_HEADERS = REPORT_COLUMNS.map((column) => column.header);

// Build one line's cells straight from the column schema for the given kind and
// context. Columns that don't define the kind produce "".
function lineFor(kind, ctx) {
  return {
    kind,
    cells: REPORT_COLUMNS.map((column) => {
      const value = column[kind] ? column[kind](ctx) : "";
      return value == null ? "" : value;
    }),
  };
}

// `row.sessions` already excludes the first work session (it lives on the day
// line). An empty array means the day had one session or none â€” nothing extra
// to expand.
function sessionsFor(row) {
  return row.sessions || [];
}

// Expand every employee-day into: a day line (first work session), one session
// line per remaining check-in/check-out pair, then a day total line. Returns
// `{ kind, cells }` objects so the PDF/CSV can style each line kind.
export function reportTableRows(rows) {
  const out = [];
  rows.forEach((row, index) => {
    out.push(lineFor("day", { row, index }));
    for (const session of sessionsFor(row)) out.push(lineFor("session", { row, session }));
    out.push(lineFor("total", { row, index }));
  });
  return out;
}

function referenceReportDate(value) {
  if (!value || value === "-") return value;
  const date = moment(value, "DD MMM YYYY", true);
  return date.isValid() ? date.format("MM-DD-YY") : value;
}

function referenceReportClock(value) {
  if (!value || value === "-" || value === "--") return value;
  const time = moment(value, ["hh:mm:ss A", "hh:mm A", "HH:mm"], true);
  return time.isValid() ? time.format("HH:mm") : value;
}

function referenceShiftTimings(shift) {
  if (!shift?.startTime || !shift?.endTime) return shiftTimingsFor(shift);
  const start = moment(shift?.startTime, "HH:mm", true);
  const end = moment(shift?.endTime, "HH:mm", true);
  return start.isValid() && end.isValid()
    ? `${start.format("h:mm A")} to ${end.format("h:mm A")}`
    : shiftTimingsFor(shift);
}

// The emailed and manually downloaded attendance lists share this table.
const EMAIL_ATTENDANCE_COLUMNS = [
  { head: "S No", width: 28, value: (_row, index) => String(index + 1) },
  { head: "Employee ID", width: 66, value: (row) => row.employeeId },
  { head: "Employee Name", width: 90, wrap: true, value: (row) => row.employee, total: (row) => `Total: ${row.employee}` },
  { head: "Department", width: 76, wrap: true, value: (row) => row.department },
  { head: "Shift ID", key: "Shift Name", width: 60, wrap: true, value: (row) => shiftNameFor(row.shift) },
  { head: "Shift Timings", width: 72, value: (row) => referenceShiftTimings(row.shift) },
  { head: "Date", width: 62, value: (row) => referenceReportDate(row.date) },
  { head: "Location", key: "Location/Unit Number", width: 70, wrap: true, value: (row) => row.location },
  { head: "Check In", key: "Check in", width: 68, emphasis: true, value: (row) => referenceReportClock(row.firstCheckInTime) },
  { head: "Check Out", key: "Check out", width: 68, emphasis: true, value: (row) => referenceReportClock(row.lastCheckOutTime) },
  { head: "Duration", width: 52, value: () => "", total: (row) => row.workingHoursDay },
  { head: "Total Working Hours (Day)", key: "Total Working Hours", width: 66, value: () => "", total: (row) => row.workingHoursDay },
  { head: "Break Time", width: 52, value: () => "" },
  { head: "Total Break Hours (Day)", key: "Total Break Hours", width: 66, value: () => "", total: (row) => row.breakHoursDay },
  { head: "Total Working Hours (Period)", key: "Total Working Hours (Period)", width: 72, value: () => "", total: (row, lastDay) => lastDay ? row.workingHoursPeriod : "" },
  { head: "Check In Camera", key: "Checkin Camera", width: 70, wrap: true, value: (row) => row.checkInCamera },
  { head: "Check Out Camera", key: "Checkout Camera", width: 70, wrap: true, value: (row) => row.lastCheckOutCamera },
  { head: "Checkin Image", width: 52, value: (row) => imageCell(row.checkInImage, "Checkin Image") },
  { head: "Checkout Image", width: 52, value: (row) => imageCell(row.lastCheckOutImage, "Checkout Image") },
  { head: "Late Check-in", width: 48, value: (row) => row.isLate == null ? "-" : row.isLate ? "Yes" : "No" },
  { head: "Late By (HH:mm:ss)", width: 62, value: (row) => row.lateMinutes == null ? "-" : formatLateDuration(row.lateMinutes) },
];

export async function hideLateAttendanceColumnsFor(adminId, rule = config.has("attendanceReport.hideLateColumnsFor")
  ? config.get("attendanceReport.hideLateColumnsFor") : null) {
  if (!rule?.adminId || !rule?.login || String(adminId || "").toLowerCase() !== String(rule.adminId).toLowerCase()) return false;
  const admin = await Admin.findById(adminId).select("login").lean();
  return String(admin?.login || "").trim().toLowerCase() === String(rule.login).trim().toLowerCase();
}

export function emailAttendanceTable(rows, selectedColumns = [], { hideLateColumns = false } = {}) {
  const aliases = {
    "Total Working Hours for the Day": "Total Working Hours",
    "Total Working Hours for the Selected Period": "Total Working Hours (Period)",
    "Total Break Hours for the Day": "Total Break Hours",
    "Total Break Hours for the Selected Period": "Total Break Hours",
    "Late By (minutes)": "Late By (HH:mm:ss)",
  };
  const selected = new Set(selectedColumns.map((name) => aliases[name] || name));
  const baseColumns = rows.some((row) => row.status === "Not Checked In")
    ? [...EMAIL_ATTENDANCE_COLUMNS, { head: "Status", width: 65, value: (row) => row.status }]
    : EMAIL_ATTENDANCE_COLUMNS;
  const visibleColumns = hideLateColumns
    ? baseColumns.filter((column) => column.head !== "Late Check-in" && column.head !== "Late By (HH:mm:ss)")
    : baseColumns;
  const columns = selected.size
    ? visibleColumns.filter((column) => selected.has(column.key || column.head))
    : visibleColumns;
  if (!columns.length) throw new Error("No valid report columns selected");
  applyPeriodTotals(rows);
  // Keep every employee's selected days together, oldest first within the group.
  const nameOrder = new Intl.Collator("en", { sensitivity: "base", numeric: true });
  const orderedRows = rows.map((row, index) => ({
    row,
    index,
    date: moment(row.date, "DD MMM YYYY", true).valueOf(),
  })).sort((left, right) =>
    nameOrder.compare(String(left.row.employee || ""), String(right.row.employee || "")) ||
    nameOrder.compare(String(left.row.employeeKey || left.row.employeeId || ""), String(right.row.employeeKey || right.row.employeeId || "")) ||
    (left.date - right.date || left.index - right.index)
  ).map(({ row }) => row);
  const employeeKey = (row) => String(row.employeeKey || row.employeeId || row.employee || "");
  // The period sum belongs only on the final daily total line for that employee.
  const lastDayByEmployee = new Map(orderedRows.map((row, index) => [employeeKey(row), index]));
  const hasCalculatedColumns = columns.some((column) =>
    ["Duration", "Total Working Hours", "Total Break Hours", "Total Working Hours (Period)"].includes(column.key));
  return {
    columns,
    headers: columns.map((column) => column.head),
    lines: orderedRows.flatMap((row, index) => [
      { kind: "day", cells: columns.map((column) => column.value(row, index)) },
      ...(row.allSessions || []).map((session) => ({
        kind: "session",
        cells: columns.map((column) => {
          switch (column.key || column.head) {
            case "Check in": return referenceReportClock(session.checkIn);
            case "Check out": return referenceReportClock(session.checkOut);
            case "Duration": return session.duration;
            case "Break Time": return session.breakBefore || "-";
            case "Checkin Camera": return session.checkInCamera;
            case "Checkout Camera": return session.checkOutCamera;
            case "Checkin Image": return imageCell(session.checkInImage, "Checkin Image");
            case "Checkout Image": return imageCell(session.checkOutImage, "Checkout Image");
            default: return "";
          }
        }),
      })),
      ...(hasCalculatedColumns
        ? [{ kind: "total", cells: columns.map((column) => column.total?.(row, index === lastDayByEmployee.get(employeeKey(row))) ?? "") }]
        : []),
    ]),
  };
}

// Renders one CSV field. An image cell arrives as { text, link } and is written
// as an Excel/Sheets/LibreOffice HYPERLINK formula so the supplied image label
// shows instead of the raw path and stays clickable. The formula itself
// contains a comma and quotes, so it must be CSV-quoted here (inner quotes
// doubled) \u2014 spreadsheets un-double and evaluate it on import. Because the
// quoting is done here, this field is returned already-escaped and buildCsv
// must NOT pass it through csvCell() a second time.
export function csvField(value) {
  if (value && typeof value === "object") {
    if (value.link) {
      // Strip characters that would break out of the formula string.
      const url = String(value.link).replace(/["\r\n]/g, "");
      const text = String(value.text || "View Image").replace(/["\r\n]/g, "");
      const formula = `=HYPERLINK("${url}","${text}")`;
      return `"${formula.replaceAll('"', '""')}"`;
    }
    return csvCell(value.text || "");
  }
  return csvCell(value);
}

export function buildCsv({ report, rows, label, timezone, allWave = isAllWave() }) {
  const table = rows.some((row) => row.status === "Not Checked In")
    ? emailAttendanceTable(rows)
    : selectTableColumns(REPORT_HEADERS, reportTableRows(rows), report?.selectedColumns);
  const meta = [
    [`${reportBrandName(allWave)} Attendance Report`],
    ["Report", REPORT_DISPLAY_TITLE],
    ["Period", label],
    ["Timezone", timezone],
    [],
    table.headers,
  ].map((line) => line.map(csvCell).join(","));
  const body = table.lines.map(({ cells }) => cells.map(csvField).join(","));
  return Buffer.from(`\uFEFF${[...meta, ...body].join("\r\n")}`, "utf8");
}

export async function buildPdf({ report, rows, label, timezone, columns: columnSpec, lines: lineSpec, title, emptyText, allWave = isAllWave(), selectedColumns = report?.selectedColumns }) {
  const logo = await loadReportHeaderLogo(allWave);
  return new Promise((resolve, reject) => {
    const document = new PDFDocument({ size: "A3", layout: "landscape", margin: 32 });
    const chunks = [];
    document.on("data", (chunk) => chunks.push(chunk));
    document.on("error", reject);
    document.on("end", () => resolve(Buffer.concat(chunks)));

    // document.image() only dedupes by its internal registry when given a
    // string path â€” a raw Buffer is re-decoded and re-embedded as a brand new
    // XObject on every call (PDFKit's images mixin only populates
    // _imageRegistry for string sources). drawHeader() below runs once per
    // page, so passing the raw `logo` buffer there embedded this ~230KB PNG
    // separately on every page â€” a 1716-row/86-page report reached ~19.7MB
    // from the logo alone. Opening it once via openImage() and reusing that
    // PDFImage object (which document.image() accepts as an already-embedded
    // image, skipping openImage entirely) embeds the logo exactly once.
    const logoImage = logo ? document.openImage(logo) : null;

    const pageWidth = document.page.width - 64;
    // Preferred widths are fitted to the A3-landscape usable width below.
    // Headings and order line up with REPORT_COLUMNS / reportTableRows.
    // `wrap: true` columns hold free text (name, department, camera, location)
    // and are rendered on multiple lines instead of being truncated â€” the
    // camera and department columns are given enough width to show the full
    // name rather than an ellipsis. The rest are fixed-format:
    //   - time columns fit "09:45:40 AM"
    //   - Date fits "01 Jun 2026"
    let preferredColumns = columnSpec || [
      { head: "S\u00A0No", width: 26, noWrap: true },
      { head: "Employee ID", width: 68, noWrap: true },
      { head: "Employee Name", width: 72, wrap: true },
      { head: "Department", width: 62, wrap: true },
      { head: "Shift Name", width: 52, wrap: true },
      { head: "Shift Timings", width: 64 },
      { head: "Date", width: 54 },
      { head: "Location/Unit Number", width: 52, wrap: true },
      { head: "Check in", width: 58 },
      { head: "Check out", width: 58 },
      { head: "Duration", width: 44 },
      { head: "Total Working Hrs (Day)", width: 54 },
      { head: "Break Time", width: 48 },
      { head: "Total Break Hrs (Day)", width: 54 },
      { head: "Total Break Hrs (Period)", width: 58 },
      { head: "Total Working Hrs (Period)", width: 58 },
      { head: "Checkin Camera", width: 64, wrap: true },
      { head: "Checkout Camera", width: 64, wrap: true },
      { head: "Checkin Image", width: 48 },
      { head: "Checkout Image", width: 48 },
      { head: "Late Check-in", width: 48 },
      { head: "Late By (HH:mm:ss)", width: 60 },
    ];
    const sourceHeaders = preferredColumns.map((column, index) => columnSpec ? column.head : REPORT_HEADERS[index]);
    const table = selectTableColumns(sourceHeaders, lineSpec || reportTableRows(rows), selectedColumns);
    if (selectedColumns?.length) {
      preferredColumns = preferredColumns.filter((column, index) => table.headers.includes(sourceHeaders[index]));
    }
    // Keep every column inside the header and row backgrounds, including
    // additional report fields. Preserve smaller custom tables at their size.
    const preferredWidth = preferredColumns.reduce((sum, column) => sum + column.width, 0);
    const widthScale = Math.min(1, pageWidth / preferredWidth);
    const columns = preferredColumns.map(column => ({ ...column, width: column.width * widthScale }));
    // Stored values and selection keys remain in minutes. Format the PDF's
    // duration after projection so it also works when only Late By is selected.
    const lateColumn = columnSpec ? -1 : table.headers.indexOf("Late By (minutes)");
    const tableLines = lateColumn < 0 ? table.lines : table.lines.map((line) => ({
      ...line,
      cells: line.cells.map((value, index) => index === lateColumn && Number.isFinite(value)
        ? formatLateDuration(value) : value),
    }));
    const heading = title || "Attendance Report";
    const drawHeader = () => {
      drawEmailReportBanner(document, { logo: logoImage, title: heading, subtitle: REPORT_DISPLAY_TITLE, allWave });
      document.fillColor("#273657").font("Helvetica-Bold").fontSize(13).text(label, 32, 122);
      document.font("Helvetica").fontSize(9).fillColor("#61708f").text(`Timezone: ${timezone}  â€¢  ${rows.length} attendance record${rows.length === 1 ? "" : "s"}`, 32, 142);
    };
    const drawTableHeader = (y) => {
      let x = 32;
      document.font("Helvetica-Bold").fontSize(7.5);
      const headerHeight = Math.max(34, ...columns.map(({ head, width, noWrap }) => noWrap
        ? 0 : Math.ceil(document.heightOfString(head, { width: width - 8 })) + 14));
      // Solid dark blue bar with white text â€” deliberately unlike any data row
      // (white / pale-blue zebra), so the header never blends into the first row.
      document.fillColor("#173b83").rect(x, y, pageWidth, headerHeight).fill();
      document.fillColor("#ffffff");
      for (const { head, width, noWrap } of columns) {
        document.text(head, x + 4, y + 7, { width: width - 8, height: headerHeight - 14, lineBreak: !noWrap });
        x += width;
      }
      return y + headerHeight;
    };

    const PAD_X = 4;
    const LINE_H = 9;
    const V_PAD = 6;

    const lineHeight = (line) => {
      let maxLines = 1;
      line.forEach((value, columnIndex) => {
        const col = columns[columnIndex];
        if (!col.wrap) return;
        const text = value && typeof value === "object" ? value.text : String(value ?? "");
        if (!text || text === "-") return;
        maxLines = Math.max(maxLines, document.heightOfString(text, { width: col.width - PAD_X * 2 }) / LINE_H);
      });
      return Math.ceil(maxLines) * LINE_H + V_PAD * 2;
    };
    // Line kinds: "day" (identity + span, shaded, bold identity), "session"
    // (one check-in/out pair, plain), "total" (day working/break totals, shaded).
    const drawLine = (line, kind) => {
      const emphasise = kind === "day" || kind === "total";
      document.font(emphasise ? "Helvetica-Bold" : "Helvetica").fontSize(8);
      const height = lineHeight(line);
      const rowFill = kind === "day" ? "#eef2fb" : kind === "total" ? "#e6edfa" : null;
      if (rowFill) document.fillColor(rowFill).rect(32, y, pageWidth, height).fill();
      let x = 32;
      line.forEach((value, columnIndex) => {
        const col = columns[columnIndex];
        const opts = { width: col.width - PAD_X * 2, lineBreak: Boolean(col.wrap) };
        if (!col.wrap) opts.ellipsis = true;
        if (value && typeof value === "object") {
          document.fillColor(V2_BLUE).text(value.text, x + PAD_X, y + V_PAD, { ...opts, underline: true });
          if (value.link) {
            pdfExternalLinkNewWindow(document, x + PAD_X, y + V_PAD, opts.width, height - V_PAD * 2, value.link);
          }
        } else if (value !== "" && value != null) {
          document.fillColor(col.emphasis && value !== "--" ? "#2763bf" : emphasise ? "#173b83" : "#2e3b55")
            .text(String(value), x + PAD_X, y + V_PAD, opts);
        }
        x += col.width;
      });
      // A heavier rule under the total line closes each employee-day block.
      const heavyRule = kind === "total";
      document.strokeColor(heavyRule ? "#9db6e8" : "#e6ecf7").lineWidth(heavyRule ? 0.8 : 0.4)
        .moveTo(32, y + height).lineTo(32 + pageWidth, y + height).stroke();
      y += height;
    };

    drawHeader();
    let y = drawTableHeader(165);
    tableLines.forEach(({ kind, cells }) => {
      const pageBottom = document.page.height - 40;
      if (y + lineHeight(cells) > pageBottom) {
        document.addPage({ size: "A3", layout: "landscape", margin: 32 });
        drawHeader();
        y = drawTableHeader(165);
      }
      drawLine(cells, kind);
    });
    if (!tableLines.length) document.font("Helvetica").fontSize(12).fillColor("#61708f").text(emptyText || "No attendance records were found for this period.", 32, y + 24);
    document.end();
  });
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]
  ));
}

// Email palette â€” deep navy header + clean white card, blue primary / green
// secondary actions.
const MAIL = {
  navy: "#123a8f",       // header + primary button
  navyDark: "#0f2f73",   // header gradient end / accent bar
  green: "#1e9e63",      // secondary (CSV) button
  greenDark: "#17864f",
  teal: "#0f766e",       // monthly-status workbook (XLSX) button
  tealDark: "#0c5d56",
  plum: "#7c3aed",       // break logs button
  plumDark: "#6425d0",
  paper: "#eef2f9",      // page ground
  card: "#ffffff",
  panel: "#f4f6fb",      // stat card fill
  rule: "#e4e8f1",
  tx: "#1f2a44",         // headings
  tx2: "#5b6784",        // body text
  tx3: "#8a94ab",        // captions
};

const SANS = "font-family:'Segoe UI',Roboto,'Helvetica Neue',Helvetica,Arial,sans-serif;";

// Small inline SVG icons as data URIs (CSP-safe, render as <img> in email).
const ICON = {
  // white shield, for the header logo lockup
  shield: (color = "%23ffffff") =>
    `data:image/svg+xml;utf8,${encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="${color.replace("%23", "#")}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><circle cx="12" cy="11" r="2.6"/></svg>`
    )}`,
  calendarWhite: `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>`
  )}`,
  calendarBlue: `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#123a8f" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>`
  )}`,
  pin: `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#123a8f" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/></svg>`
  )}`,
  users: `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>`
  )}`,
  fileWhite: `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>`
  )}`,
  shieldBadge: `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#123a8f" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/></svg>`
  )}`,
  // decorative "letter with checkmark" illustration for the header-right
  envelope: `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="150" height="120" viewBox="0 0 150 120" fill="none">
      <rect x="30" y="18" width="70" height="52" rx="4" fill="#ffffff" stroke="#c9d6f2" stroke-width="2"/>
      <circle cx="46" cy="34" r="6" fill="#8fb0ee"/>
      <rect x="58" y="30" width="34" height="4" rx="2" fill="#cddaf5"/>
      <rect x="58" y="40" width="28" height="4" rx="2" fill="#dbe4f8"/>
      <rect x="58" y="50" width="32" height="4" rx="2" fill="#dbe4f8"/>
      <path d="M18 52h114l-12 46a6 6 0 0 1-5.8 4.4H35.8A6 6 0 0 1 30 98z" fill="#5b8def"/>
      <path d="M18 52l57 34 57-34" fill="#93b4f4"/>
      <path d="M18 52l57 34 57-34" stroke="#3f6fd6" stroke-width="2" fill="none"/>
      <circle cx="120" cy="86" r="15" fill="#1e9e63"/>
      <path d="M113 86l5 5 9-10" stroke="#ffffff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`
  )}`,
};

// A pill download button â€” solid fill, file glyph, bulletproof for Outlook.
export function downloadButton(file) {
  const format = String(file.format).toLowerCase();
  // The workbook is a different report, not another rendering of the same
  // table, so it says so rather than just naming its file extension.
  const LABELS = {
    xlsx: "Download Excel",
    breakPdf: "Download Break Log PDF",
    breakXlsx: "Download Break Log Excel",
  };
  const contentLabel = file.contentType === "vehicles" ? "Vehicle " : file.contentType === "incidents" ? "Incident " : file.contentType === "attendance" ? "Attendance " : "";
  const label = file.reportName
    ? `Download ${escapeHtml(file.reportName)} ${format === "breakPdf" ? "Break Log PDF" : "PDF"}`
    : LABELS[format] || `Download ${contentLabel}${file.format.toUpperCase()}`;
  const buttonLabel = file.departmentName ? `${label} (${escapeHtml(file.departmentName)})` : label;
  const buttonHeight = file.departmentName ? 86 : 52;
  const url = escapeHtml(file.url);
  const PALETTES = {
    pdf: [MAIL.navy, MAIL.navyDark],
    xlsx: [MAIL.teal, MAIL.tealDark],
    breakPdf: [MAIL.plum, MAIL.plumDark],
    breakXlsx: [MAIL.plum, MAIL.plumDark],
  };
  const [fill, stroke] = PALETTES[format] || [MAIL.green, MAIL.greenDark];
  return `
    <td align="center" style="padding:0 8px 12px;">
      <!--[if mso]>
      <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${url}" style="height:${buttonHeight}px;v-text-anchor:middle;width:230px;" arcsize="14%" strokecolor="${stroke}" fillcolor="${fill}">
        <w:anchorlock/>
        <center style="color:#ffffff;font-family:Arial,sans-serif;font-size:15px;font-weight:bold;">${buttonLabel}</center>
      </v:roundrect>
      <![endif]-->
      <!--[if !mso]><!-- -->
      <a href="${url}" target="_blank" rel="noopener"
         style="display:block;width:230px;padding:15px 0;border-radius:10px;
                background:${fill};border:1px solid ${stroke};
                 color:#ffffff;${SANS}font-size:15px;font-weight:700;line-height:20px;overflow-wrap:break-word;
                text-decoration:none;text-align:center;">
        <img src="${ICON.fileWhite}" width="16" height="16" alt="" style="vertical-align:-3px;margin-right:8px;border:0;"> ${buttonLabel}
      </a>
      <!--<![endif]-->
    </td>`;
}

// PDF links normally reuse the current viewer tab. Mark report image links as
// new-window URI actions so the report stays open while the image is viewed.
function pdfExternalLinkNewWindow(document, x, y, width, height, url) {
  const action = document.ref({
    S: "URI",
    URI: new String(url),
    NewWindow: true,
  });
  action.end();
  // Keep the flag on the annotation as well as the URI action. PDF viewers
  // differ on which location they inspect when deciding whether to reuse the
  // current tab.
  document.annotate(x, y, width, height, { Subtype: "Link", A: action, NewWindow: true });
}

function emailHtml(report, details) {
  const count = details.rowCount || 0;
  const incidentReport = reportIncludes(report, "incidents");
  const attendanceReport = reportIncludes(report, "attendance");
  const combinedReport = incidentReport && attendanceReport;
  const vehicle = reportIncludes(report, "vehicles");
  const displayTitle = vehicle ? VEHICLE_TITLE : combinedReport ? COMBINED_REPORT_DISPLAY_TITLE : incidentReport
    ? (details.detectionName ? `${details.detectionName} Incident Report` : INCIDENT_REPORT_DISPLAY_TITLE)
    : REPORT_DISPLAY_TITLE;
  const reportHeading = vehicle ? VEHICLE_TITLE : details.packingReport && !combinedReport ? "Box Packing Report" : combinedReport ? "Attendance & Incident Report" : incidentReport ? "Incident Report" : "Attendance Report";
  const recordLabel = vehicle ? "vehicle visit" : combinedReport ? "report record" : incidentReport ? "incident" : "employee attendance record";
  const preheader = `${displayTitle} â€” ${count} ${recordLabel}${count === 1 ? "" : "s"} Â· ${details.label}`;
  const buttonRows = details.files.map((file) => `<tr>${downloadButton(file)}</tr>`).join("");
  const attachmentFallback = Array.isArray(details.attachments) && details.attachments.length > 0;
  const deliveryLabel = details.files.length ? "Download Report" : "Attached Report";
  const attachmentRow = `<tr><td align="center" style="${SANS}font-size:14px;line-height:1.6;color:${MAIL.tx2};padding:2px 8px 10px;">The ${details.files.length ? "remaining" : "requested"} report file${details.attachments.length === 1 ? " is" : "s are"} attached to this email.</td></tr>`;
  const deliveryRow = `${buttonRows}${attachmentFallback ? attachmentRow : ""}`;
  const tz = details.timezone || DEFAULT_TIMEZONE;
  const nowTz = moment().tz(tz);
  const startStr = details.start ? moment(details.start).tz(tz).format("DD MMM YYYY") : "";
  const endStr = details.end ? moment(details.end).tz(tz).format("DD MMM YYYY") : "";
  const rangeLine = startStr && endStr && endStr !== startStr
    ? `${startStr} â€“ ${endStr}`
    : (startStr || details.label);

  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="x-apple-disable-message-reformatting">
  <meta name="color-scheme" content="light">
  <meta name="supported-color-schemes" content="light">
  <title>${escapeHtml(displayTitle)}</title>
  <!--[if mso]><style>table,td,div,p,a{font-family:Arial,sans-serif !important;}</style><![endif]-->
</head>
<body style="margin:0;padding:0;background:${MAIL.paper};">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${MAIL.paper};">
    <tr>
      <td align="center" style="padding:28px 14px;">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"
               style="width:600px;max-width:100%;background:${MAIL.card};border-radius:16px;overflow:hidden;
                      border:1px solid ${MAIL.rule};box-shadow:0 10px 30px rgba(18,58,143,.10);">

          <!-- Header -->
          <tr>
            <td bgcolor="${MAIL.navy}" style="background:${MAIL.navy};background:linear-gradient(120deg,${isAllWave() ? "#172554,#b84604" : `${MAIL.navy},${MAIL.navyDark}`});padding:26px 30px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
                <td valign="middle">
                  ${hasCustomReportBrand() ? reportEmailLogo() : `<img src="${ICON.shield()}" width="24" height="24" alt="" style="vertical-align:-5px;border:0;">
                  <span style="${SANS}font-size:21px;font-weight:800;color:#ffffff;letter-spacing:.2px;margin-left:8px;">Videora<span style="font-weight:800;">IQ</span></span>`}
                </td>
                <td valign="middle" align="right">
                  <span style="${SANS}font-size:19px;font-weight:800;color:#ffffff;letter-spacing:.2px;">${escapeHtml(reportHeading)}</span>
                  &nbsp;&nbsp;
                  <span style="display:inline-block;width:42px;height:42px;background:rgba(255,255,255,.16);border-radius:11px;vertical-align:middle;text-align:center;line-height:42px;">
                    <img src="${ICON.calendarWhite}" width="19" height="19" alt="" style="vertical-align:-4px;border:0;">
                  </span>
                </td>
              </tr></table>
            </td>
          </tr>

          <!-- Body -->
          <tr>
            <td style="padding:30px 30px 8px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
                <td valign="top">

                  <div style="${SANS}font-size:28px;font-weight:800;color:${MAIL.tx};line-height:1.15;">
                    ${escapeHtml(displayTitle)}
                  </div>

                  <!-- meta line -->
                  <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:16px;">
                    <tr>
                      <td valign="middle" style="${SANS}font-size:14px;color:${MAIL.tx2};">
                        <img src="${ICON.calendarBlue}" width="15" height="15" alt="" style="vertical-align:-2px;margin-right:6px;border:0;">${escapeHtml(rangeLine)}
                      </td>
                      <td valign="middle" style="padding:0 14px;color:${MAIL.rule};">|</td>
                      <td valign="middle" style="${SANS}font-size:14px;color:${MAIL.tx2};">
                        <img src="${ICON.pin}" width="15" height="15" alt="" style="vertical-align:-2px;margin-right:6px;border:0;">${escapeHtml(tz)}
                      </td>
                    </tr>
                  </table>

                  ${vehicle && details.locationNames?.length ? `<div style="${SANS}margin-top:10px;font-size:14px;color:${MAIL.tx2};"><strong>Locations</strong> ${escapeHtml(details.locationNames.join(", "))}</div>` : ""}

                  <!-- stat card -->
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${MAIL.panel}"
                         style="background:${MAIL.panel};border:1px solid ${MAIL.rule};border-radius:14px;margin-top:22px;">
                    <tr>
                      <td style="padding:20px 22px;">
                        <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
                          <td valign="middle" width="52">
                            <span style="display:inline-block;width:46px;height:46px;background:${MAIL.navy};border-radius:12px;text-align:center;line-height:46px;">
                              <img src="${ICON.users}" width="22" height="22" alt="" style="vertical-align:-5px;border:0;">
                            </span>
                          </td>
                          <td valign="middle" style="padding-left:16px;">
                            <span style="${SANS}font-size:24px;font-weight:800;color:${MAIL.navy};">${escapeHtml(String(count))}</span>
                            <span style="${SANS}font-size:15px;color:${MAIL.tx2};">&nbsp; ${escapeHtml(recordLabel)}${count === 1 ? "" : "s"} included.</span>
                          </td>
                        </tr></table>
                      </td>
                    </tr>
                  </table>

                </td>
                <td valign="top" width="150" align="right" style="padding-left:14px;" class="mail-illus">
                  <img src="${ICON.envelope}" width="150" height="120" alt="" style="border:0;display:block;max-width:150px;">
                </td>
              </tr></table>

              <!-- divider -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 20px;">
                <tr>
                  <td style="border-top:1px dashed ${MAIL.rule};font-size:0;line-height:0;">&nbsp;</td>
                  <td width="150" align="center" style="${SANS}font-size:12px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:${MAIL.tx3};white-space:nowrap;">${deliveryLabel}</td>
                  <td style="border-top:1px dashed ${MAIL.rule};font-size:0;line-height:0;">&nbsp;</td>
                </tr>
              </table>

              <!-- buttons -->
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:0 auto 6px;">
                ${deliveryRow}
              </table>

            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td bgcolor="${MAIL.panel}" style="background:${MAIL.panel};padding:20px 30px;border-top:1px solid ${MAIL.rule};">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
                <td valign="top" width="46">
                  <span style="display:inline-block;width:36px;height:36px;background:#ffffff;border:1px solid ${MAIL.rule};border-radius:50%;text-align:center;line-height:36px;">
                    <img src="${ICON.shieldBadge}" width="18" height="18" alt="" style="vertical-align:-4px;border:0;">
                  </span>
                </td>
                <td valign="middle" style="padding-left:12px;${SANS}font-size:12.5px;line-height:1.6;color:${MAIL.tx3};">
                  This is an automated email. Please do not reply to this email.<br>
                  Generated automatically by <span style="color:${MAIL.navy};font-weight:700;">${reportBrandName()}</span> &#183; ${escapeHtml(nowTz.format("YYYY"))}.
                </td>
              </tr></table>
            </td>
          </tr>

          <!-- accent bar -->
          <tr><td style="height:4px;font-size:0;line-height:0;background:${MAIL.navy};background:linear-gradient(90deg,${MAIL.navy},${MAIL.green});">&nbsp;</td></tr>

        </table>

        <div style="${SANS}font-size:11px;color:${MAIL.tx3};margin-top:14px;">
          ${reportBrandName()} &#183; Smart Surveillance Powered by AI
        </div>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

// Use a fixed module name rather than the user-supplied report title.
function safeReportName(report) {
  if (report?.contentType === "vehicles") return "vehicle-check-in-out-report";
  if (report?.contentType === "incidents" && (report?.incidentTypes || []).length === 1 && report.incidentTypes[0] === "boxPackingDetection") return isAllWave() ? "waveIQ-box-packing-report" : "box-packing-report";
  return report?.contentType === "incidents" ? "incident-report" : "attendance-report";
}

function safeDepartmentFileName(name) {
  const safeName = String(name || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7e]/g, "_").replace(/[<>:"/\\|?*;\x00-\x1f\x7f]/g, "_")
    .replace(/\.\.+/g, "_").replace(/^[. ]+|[. ]+$/g, "").trim().slice(0, 100).replace(/[. ]+$/g, "");
  return /[A-Za-z0-9]/.test(safeName) ? safeName : "";
}

async function reportFileNames(report) {
  const defaultName = safeReportName(report);
  const defaultNames = { main: defaultName, breaks: "break-logs", departmentScoped: false };
  if (report?.contentType !== "attendance" || report?.target?.scope !== "departments") {
    return defaultNames;
  }
  const ids = [...new Set((report.target.departmentIds || []).map(String))];
  if (!ids.length) return defaultNames;
  let main = "departments-report";
  if (ids.length === 1) {
    try {
      const department = await Department.findOne({ _id: ids[0], adminId: report.adminId })
        .select("departmentName").lean();
      main = safeDepartmentFileName(department?.departmentName);
    } catch (error) {
      logger.warn(`[ATTENDANCE_AUTO_EMAIL_REPORT] Department filename lookup failed: ${error.message}`);
    }
    if (!main) return defaultNames;
  }
  return { main, breaks: `${main}-break-logs`, departmentScoped: true };
}

// Stored media paths are relative (see toRelativeMediaPath in mediaStorage.js)
// â€” every other stored file in this codebase is resolved to a full URL by
// prepending this same config key at link/display time, never baked in.
export function publicUrlFor(mediaPath) {
  // Per-admin/environment storage keys use the V2 resolver regardless of
  // whether the selected provider is NAS, AWS, GCP or Oracle. ImageView is a
  // legacy V1 media base, so sending a `v2/...` key through it reaches the old
  // reader and is rejected as "Invalid media path".
  const isV2StoragePath = /^\/?v2\//i.test(String(mediaPath || ""));
  const base = isV2StoragePath
    ? `${String(config.get("backendDomain")).replace(/\/+$/, "")}/api/v2/uploads`
    : config.get("ImageView");
  return `${base}${mediaPath.startsWith("/") ? "" : "/"}${mediaPath}`;
}

function reportDownloadUrl(mediaPath, extension, baseName, departmentScoped = false) {
  const url = new URL(publicUrlFor(mediaPath));
  url.searchParams.set("download", `${baseName}.${extension}`);
  if (departmentScoped) url.searchParams.set("reportName", "department");
  return url.toString();
}

/**
 * Uploads the report's generated files (PDF/CSV buffers) to whichever media
 * backend this deployment runs (NAS over SFTP, or Oracle Object Storage â€”
 * see mediaStorage.js; switched by a single config flag, transparent here),
 * and returns each file's relative storage path plus a public download URL.
 * One file per format, no size limit to juggle: the email links to the file
 * instead of attaching it, so SendGrid's ~30MB message cap never applies.
 */
export async function uploadReportFiles(report, csvBuffer, pdfBuffer, xlsxBuffer, breakPdfBuffer, breakXlsxBuffer, names = null) {
  names ??= await reportFileNames(report);
  const candidates = [
    { format: "pdf", extension: "pdf", buffer: pdfBuffer, name: names.main, contentType: report.contentType },
    { format: "csv", extension: "csv", buffer: csvBuffer, name: names.main, contentType: report.contentType },
    { format: "xlsx", extension: "xlsx", buffer: xlsxBuffer, name: names.main, contentType: report.contentType },
    { format: "breakPdf", extension: "pdf", buffer: breakPdfBuffer, name: names.breaks, contentType: "attendance" },
    { format: "breakXlsx", extension: "xlsx", buffer: breakXlsxBuffer, name: names.breaks, contentType: "attendance" },
  ].filter(({ buffer }) => buffer);
  const upload = async ({ format, extension, buffer, name, contentType }) => {
    const path = await putMedia({
      adminId: report.adminId, buffer, mediaType: "report", folderName: String(report.adminId),
      originalName: name + "." + extension, fallbackToEnv: true,
    });
    const downloadName = names.departmentScoped ? name : names.main;
    return { format, contentType, path, url: reportDownloadUrl(path, extension, downloadName, names.departmentScoped) };
  };
  if (report.contentType === "vehicles") {
    const results = await Promise.allSettled(candidates.map(upload));
    const failure = results.find((result) => result.status === "rejected");
    if (failure) throw failure.reason;
    return results.map((result) => result.value);
  }
  const files = [];
  for (const file of candidates) files.push(await upload(file));
  return files;
}

function attachmentFor(format, buffer, names) {
  const extension = format === "breakPdf" ? "pdf" : format === "breakXlsx" ? "xlsx" : format;
  const baseName = format.startsWith("break") ? names.breaks : names.main;
  const type = extension === "pdf"
    ? "application/pdf"
    : extension === "csv"
      ? "text/csv"
      : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  return {
    content: buffer.toString("base64"),
    filename: `${baseName}.${extension}`,
    type,
    disposition: "attachment",
  };
}

export async function prepareReportDelivery(report, csvBuffer, pdfBuffer, xlsxBuffer, breakPdfBuffer, breakXlsxBuffer, namesOverride = null) {
  const names = namesOverride || await reportFileNames(report);
  try {
    const files = await uploadReportFiles(report, csvBuffer, pdfBuffer, xlsxBuffer, breakPdfBuffer, breakXlsxBuffer, names);
    return { files, attachments: [], deliveryMode: "links" };
  } catch (storageError) {
    const generated = [
      ["pdf", pdfBuffer],
      ["csv", csvBuffer],
      ["xlsx", xlsxBuffer],
      ["breakPdf", breakPdfBuffer],
      ["breakXlsx", breakXlsxBuffer],
    ].filter(([, buffer]) => Buffer.isBuffer(buffer));
    const totalBytes = generated.reduce((sum, [, buffer]) => sum + buffer.length, 0);
    if (!generated.length || totalBytes > MAX_FALLBACK_ATTACHMENT_BYTES) {
      const reason = totalBytes > MAX_FALLBACK_ATTACHMENT_BYTES
        ? `generated files are ${(totalBytes / 1024 / 1024).toFixed(1)} MiB (attachment fallback limit is 20 MiB)`
        : "no generated files are available for attachment fallback";
      throw new Error(`Report storage is unavailable and ${reason}: ${storageError.message}`);
    }
    logger.warn(
      `[ATTENDANCE_AUTO_EMAIL_REPORT] Storage unavailable; sending ${generated.length} generated file(s) as email attachments: ${storageError.message}`,
    );
    return {
      files: [],
      attachments: generated.map(([format, buffer]) => attachmentFor(format, buffer, names)),
      deliveryMode: "attachments",
    };
  }
}

// Delivery history is capped per report so the document doesn't grow
// unbounded across years of scheduled sends â€” recent history is what's
// actually useful; older entries are dropped oldest-first.
const HISTORY_LIMIT = 50;

async function recordDelivery(report, { period, rowCount, recipients, files }) {
  await Report.updateOne(
    { _id: report._id },
    {
      $push: {
        history: {
          $each: [{ sentAt: new Date(), period, rowCount, recipients, files: files.map(({ format, contentType, path }) => ({ format, contentType, path })) }],
          $position: 0,
          $slice: HISTORY_LIMIT,
        },
      },
    }
  );
}

async function sendReportEmail(report, details, recipients) {
  const kind = reportKind(report);
  const category = `${kind} report`;
  const displayTitle = kind === VEHICLE_TITLE ? VEHICLE_TITLE : kind === "Attendance & Incident"
    ? COMBINED_REPORT_DISPLAY_TITLE
    : kind === "Incident"
      ? (details.detectionName ? `${details.detectionName} Incident Report` : INCIDENT_REPORT_DISPLAY_TITLE)
      : REPORT_DISPLAY_TITLE;
  const email = {
    from: { name: hasCustomReportBrand() ? reportBrandName() : config.get("sendgrid.name"), email: config.get("sendgrid.email") },
    to: recipients,
    subject: `[${category}] ${displayTitle} | ${details.label}`,
    html: emailHtml(report, details),
    ...(details.attachments?.length ? { attachments: details.attachments } : {}),
  };
  sendGridMail.setApiKey(config.get("sendgrid.key"));
  try {
    attachAllWaveEmailLogo(email);
    applyNwTechEmailBranding(email);
    await assertSubscriptionReportCanSend(Report, report);
    const sendStatus = await sendGridMail.send(email);
    await trackOutboundEmail(email, sendStatus, { adminId: report.adminId, category });
    await recordDelivery(report, { period: details.label, rowCount: details.rowCount, recipients, files: details.files });
    return details;
  } catch (error) {
    const sendGridDetail = error?.response?.body?.errors?.map((item) => item.message).filter(Boolean).join("; ");
    if (sendGridDetail) error.message = `${error.message}: ${sendGridDetail}`;
    logger.error(
      `[ATTENDANCE_AUTO_EMAIL_REPORT] SendGrid rejected the send (report=${report._id}): ` +
      `status=${error?.code || error?.response?.statusCode || "n/a"} body=${JSON.stringify(error?.response?.body || {})}`
    );
    await trackFailedEmail(email, error, { adminId: report.adminId, category });
    throw error;
  }
}

async function prepareIncidentReport(report, options = {}) {
  const incidentReport = reportForContent(report, "incidents");
  const summary = rangeForReport(incidentReport, options.reference);
  const details = await incidentRowsForReport(incidentReport, summary);
  const wantsPdf = incidentReport.formats.includes("pdf");
  const wantsXlsx = incidentReport.formats.includes("xlsx");
  const pdfBuffer = wantsPdf
    ? incidentReport.pdfLayout === "grid"
      ? await buildIncidentGridPdf(details)
      : await buildIncidentListPdf(details)
    : null;
  const xlsxBuffer = wantsXlsx ? await buildIncidentWorkbook(details) : null;
  const csvBuffer = details.packingReport && incidentReport.formats.includes("csv") ? buildBoxPackingCsv(details) : null;
  const delivery = await prepareReportDelivery(incidentReport, csvBuffer, pdfBuffer, xlsxBuffer, null, null);
  const { files } = delivery;
  logger.info(
    `[INCIDENT_AUTO_EMAIL_REPORT] report=${incidentReport._id} rows=${details.rowCount} ` +
    `layout=${incidentReport.pdfLayout || "list"} files=${files.length}${details.limited ? " limited=true" : ""}`
  );
  return { ...details, ...delivery };
}

async function prepareAttendanceFiles(attendanceReport, rows, summary, namesOverride = null) {
  applyPeriodTotals(rows);
  const attendanceTable = emailAttendanceTable(rows, attendanceReport.selectedColumns, {
    hideLateColumns: attendanceReport.hideLateColumns,
  });
  const wantsPdf = attendanceReport.formats.includes("pdf");
  // CSV is no longer offered in the report email; keep the legacy format
  // accepted by validation so existing schedules can still be edited safely.
  const wantsCsv = false;
  const wantsXlsx = attendanceReport.formats.includes("xlsx");
  const wantsBreakPdf = attendanceReport.formats.includes("breakPdf");
  const wantsBreakXlsx = attendanceReport.formats.includes("breakXlsx");

  const csvT0 = Date.now();
  const csvBuffer = wantsCsv ? buildCsv({ report: attendanceReport, rows, label: summary.label, timezone: summary.timezone }) : null;
  const csvMs = Date.now() - csvT0;
  const pdfT0 = Date.now();
  const pdfBuffer = wantsPdf ? await buildPdf({
    report: attendanceReport, rows, label: summary.label, timezone: summary.timezone,
    columns: attendanceTable.columns, lines: attendanceTable.lines, selectedColumns: [],
  }) : null;
  const pdfMs = Date.now() - pdfT0;

  // Email Excel uses the same one-row-per-employee-day values as email PDF.
  const xlsxT0 = Date.now();
  const xlsxBuffer = wantsXlsx ? await buildAttendanceWorkbook({
    headers: attendanceTable.headers,
    lines: attendanceTable.lines,
    label: summary.label,
    timezone: summary.timezone,
    rowCount: summary.rowCount,
    highlightCheckTimes: true,
  }) : null;
  const xlsxMs = Date.now() - xlsxT0;

  // Break logs: one row per break rather than per work session â€” see
  // breakLogReport.js.
  const breakT0 = Date.now();
  const breakPdfBuffer = wantsBreakPdf
    ? await buildBreakPdf({ report: attendanceReport, rows, label: summary.label, timezone: summary.timezone })
    : null;
  const breakXlsxBuffer = wantsBreakXlsx
    ? await buildBreakWorkbook({ rows, label: summary.label, timezone: summary.timezone, selectedColumns: attendanceReport.selectedBreakColumns })
    : null;
  const breakMs = Date.now() - breakT0;

  const uploadT0 = Date.now();
  const delivery = await prepareReportDelivery(attendanceReport, csvBuffer, pdfBuffer, xlsxBuffer, breakPdfBuffer, breakXlsxBuffer, namesOverride);
  const { files } = delivery;
  const uploadMs = Date.now() - uploadT0;

  // Diagnostics: pins down exactly what a run looked like (row count,
  // per-format build time, upload time) instead of guessing from a generic
  // failure message if delivery ever fails downstream.
  logger.info(
    `[ATTENDANCE_AUTO_EMAIL_REPORT] deliver diagnostics: report=${attendanceReport._id} rows=${summary.rowCount} ` +
    `csvRawKB=${csvBuffer ? (csvBuffer.length / 1024).toFixed(1) : "n/a"} csvBuildMs=${csvMs} ` +
    `pdfRawKB=${pdfBuffer ? (pdfBuffer.length / 1024).toFixed(1) : "n/a"} pdfBuildMs=${pdfMs} ` +
    `xlsxRawKB=${xlsxBuffer ? (xlsxBuffer.length / 1024).toFixed(1) : "n/a"} xlsxBuildMs=${xlsxMs} ` +
    `breakPdfKB=${breakPdfBuffer ? (breakPdfBuffer.length / 1024).toFixed(1) : "n/a"} ` +
    `breakXlsxKB=${breakXlsxBuffer ? (breakXlsxBuffer.length / 1024).toFixed(1) : "n/a"} breakBuildMs=${breakMs} ` +
    `uploadMs=${uploadMs} files=${files.length}`
  );

  return { ...summary, ...delivery };
}

export function departmentAttendanceGroups(rows, departments = []) {
  const groups = new Map();
  for (const department of departments) {
    groups.set(String(department._id), { name: department.departmentName, rows: [] });
  }
  for (const row of rows) {
    const key = row.departmentKey || "unassigned";
    if (!groups.has(key)) groups.set(key, { name: row.departmentKey ? row.department : "Unassigned", rows: [] });
    groups.get(key).rows.push(row);
  }
  const usedNames = new Set();
  const result = [];
  for (const [key, group] of [...groups].sort((a, b) => a[1].name.localeCompare(b[1].name) || a[0].localeCompare(b[0]))) {
    let name = safeDepartmentFileName(group.name) || `Department-${key.slice(-6)}`;
    if (usedNames.has(name.toLowerCase())) name = `${name.slice(0, 92)}-${key.slice(-6)}`;
    usedNames.add(name.toLowerCase());
    result.push({ rows: group.rows, departmentName: group.name, names: { main: name, breaks: `${name}-break-logs`, departmentScoped: true } });
  }
  return result;
}

export function splitAttendanceByDepartment(target = {}) {
  return target.scope === "departments" &&
    new Set((target.departmentIds || []).map(String)).size > 1;
}

async function prepareAttendanceReport(report, options = {}) {
  const attendanceReport = {
    ...reportForContent(report, "attendance"),
    hideLateColumns: await hideLateAttendanceColumnsFor(report.adminId),
  };
  const rows = [];
  const target = attendanceReport.target || {};
  const rowsBySelection = new Map();
  const summary = await streamReportRows(attendanceReport, options.reference, (row, selectionId) => {
    rows.push(row);
    if (target.scope === "shifts" || target.scope === "cameras") {
      if (!rowsBySelection.has(selectionId)) rowsBySelection.set(selectionId, []);
      rowsBySelection.get(selectionId).push(row);
    }
  });
  if (target.scope === "shifts" || target.scope === "cameras") {
    const ids = [...new Set(((target.scope === "shifts" ? target.shiftIds : target.cameraIds) || []).map(String))];
    const admin = target.scope === "cameras"
      ? await Admin.findById(attendanceReport.adminId).select("user_id").lean()
      : null;
    const items = target.scope === "shifts"
      ? await Shift.find({ adminId: attendanceReport.adminId, _id: { $in: ids.map(asObjectId) } }).select("name").lean()
      : await Channel.find({ userId: String(admin?.user_id || ""), _id: { $in: ids.map(asObjectId) } }).select("name customName").lean();
    const namesById = new Map(items.map((item) => [String(item._id), target.scope === "shifts" ? item.name : item.customName || item.name]));
    const usedNames = new Set();
    const pdfFormats = attendanceReport.formats.filter((format) => format === "pdf" || format === "breakPdf");
    const otherFormats = attendanceReport.formats.filter((format) => format !== "pdf" && format !== "breakPdf");
    const prepared = [];
    for (const id of ids) {
      if (!pdfFormats.length) break;
      const groupRows = rowsBySelection.get(id) || [];
      let name = safeDepartmentFileName(namesById.get(id)) || `${target.scope === "shifts" ? "Shift" : "Camera"}-${id.slice(-6)}`;
      if (usedNames.has(name.toLowerCase())) name = `${name.slice(0, 92)}-${id.slice(-6)}`;
      usedNames.add(name.toLowerCase());
      const selectionReport = await prepareAttendanceFiles(
        { ...attendanceReport, formats: pdfFormats }, groupRows,
        { ...summary, rowCount: groupRows.length },
        { main: name, breaks: `${name}-break-logs`, departmentScoped: true },
      );
      selectionReport.files.forEach((file) => { file.reportName = name; });
      prepared.push(selectionReport);
    }
    if (otherFormats.length) prepared.push(await prepareAttendanceFiles(
      { ...attendanceReport, formats: otherFormats }, rows, summary,
    ));
    return {
      ...summary,
      files: prepared.flatMap((item) => item.files),
      attachments: prepared.flatMap((item) => item.attachments),
      deliveryMode: prepared.some((item) => item.deliveryMode === "attachments") ? "attachments" : "links",
    };
  }
  const departmentFormats = attendanceReport.formats.filter((format) => format === "pdf" || format === "xlsx");
  const splitByDepartment = splitAttendanceByDepartment(target);
  if (!splitByDepartment || !departmentFormats.length) return prepareAttendanceFiles(attendanceReport, rows, summary);

  const departmentQuery = { adminId: attendanceReport.adminId };
  if (target.scope === "departments") departmentQuery._id = { $in: target.departmentIds.map(asObjectId) };
  const departments = await Department.find(departmentQuery).select("_id departmentName").lean();
  const groups = departmentAttendanceGroups(rows, departments);
  if (!groups.length) return prepareAttendanceFiles(attendanceReport, rows, summary);
  const prepared = [];
  for (const group of groups) {
    const departmentReport = await prepareAttendanceFiles({ ...attendanceReport, formats: departmentFormats }, group.rows, { ...summary, rowCount: group.rows.length }, group.names);
    departmentReport.files.forEach((file) => { file.departmentName = group.departmentName; });
    prepared.push(departmentReport);
  }
  const breakFormats = attendanceReport.formats.filter((format) => format === "breakPdf" || format === "breakXlsx");
  if (breakFormats.length) prepared.push(await prepareAttendanceFiles({ ...attendanceReport, formats: breakFormats }, rows, summary));
  return {
    ...summary,
    files: prepared.flatMap((item) => item.files),
    attachments: prepared.flatMap((item) => item.attachments),
    deliveryMode: prepared.some((item) => item.deliveryMode === "attachments") ? "attachments" : "links",
  };
}

async function deliver(report, options = {}) {
  const types = reportContentTypes(report);
  const prepared = [];
  if (types.includes("vehicles")) {
    const vehicleReport = reportForContent(report, "vehicles");
    const startedAt = Date.now();
    const details = await vehicleRowsForReport(vehicleReport, rangeForReport(vehicleReport, options.reference), options.verified);
    const dataReadyAt = Date.now();
    const buffers = Object.fromEntries(await Promise.all(vehicleReport.formats.map(async (format) =>
      [format, await vehicleReportFile(details, format)])));
    const exportsReadyAt = Date.now();
    const delivery = await prepareReportDelivery(vehicleReport, buffers.csv, buffers.pdf, buffers.xlsx, null, null);
    logger.info(
      "[VEHICLE_AUTO_EMAIL_REPORT] " + vehicleReport._id + " rows=" + details.rowCount
      + " queryMs=" + (dataReadyAt - startedAt) + " exportMs=" + (exportsReadyAt - dataReadyAt)
      + " storageMs=" + (Date.now() - exportsReadyAt),
    );
    return sendReportEmail(report, { ...details, ...delivery }, options.recipients?.length ? options.recipients : report.recipients);
  }
  if (types.includes("attendance")) prepared.push(await prepareAttendanceReport(report, options));
  if (types.includes("incidents")) prepared.push(await prepareIncidentReport(report, options));
  if (!prepared.length) throw new Error("Select at least one report content type");

  const details = prepared.length === 1 ? prepared[0] : {
    ...prepared[0],
    rowCount: prepared.reduce((sum, item) => sum + (item.rowCount || 0), 0),
    files: prepared.flatMap((item) => item.files || []),
    attachments: prepared.flatMap((item) => item.attachments || []),
    deliveryMode: prepared.some((item) => item.deliveryMode === "attachments") ? "attachments" : "links",
    contentCounts: {
      attendance: prepared[0]?.rowCount || 0,
      incidents: prepared[1]?.rowCount || 0,
    },
  };
  const recipients = options.recipients?.length ? options.recipients : report.recipients;
  return sendReportEmail(report, details, recipients);
}

function dueKey(report, now = moment()) {
  const timezone = reportTimezone(report);
  const local = now.clone().tz(timezone);
  const [hour, minute] = (report.schedule.time || "00:00").split(":").map(Number);
  if (local.hour() < hour || (local.hour() === hour && local.minute() < minute)) return null;
  const dateKey = local.format("YYYY-MM-DD");
  if (report.schedule.frequency === "daily") return `daily:${dateKey}`;
  if (report.schedule.frequency === "weekly") return local.day() === report.schedule.weekday ? `weekly:${dateKey}` : null;
  if (report.schedule.frequency === "monthly") return local.date() === report.schedule.dayOfMonth ? `monthly:${dateKey}` : null;
  const sendDate = moment(report.schedule.endDate).tz(timezone).add(1, "day").format("YYYY-MM-DD");
  return dateKey >= sendDate ? `custom:${report._id}` : null;
}

class AttendanceAutoEmailReportService {
  async create(req, res) {
    try {
      const adminId = adminIdFrom(req);
      if (!adminId) return res.status(401).json(Response.userFailResp("Authentication context is missing"));
      const { value, error } = createReportSchema.validate(req.body, { abortEarly: false, stripUnknown: true });
      if (error) return res.status(400).json(Response.validationFailResp("Validation failed", error.details.map((item) => item.message).join(", ")));
      const timezone = await savedAdminTimezone(adminId);
      if (!timezone) return res.status(400).json(Response.validationFailResp("Timezone setup required", "Select and save the organisation timezone through PUT /api/v2/admin/timezone before saving an attendance auto email report."));
      const { sendTestMail, ...data } = value;
      data.timezone = timezone;
      data.schedule = normalizeSchedule(data.schedule, timezone);
      const report = await Report.create({ ...data, adminId, allWaveBrand: isAllWaveRequest(req), createdBy: req.verified?.userData?.memberId || null });
      let testMailError = null;
      if (sendTestMail) {
        try {
          await withRequestedReportBrand(req, () => deliver(report, { verified: req.verified }));
        } catch (deliverError) {
          logger.error(`[ATTENDANCE_AUTO_EMAIL_REPORT] Test mail failed after create: ${deliverError.message}`);
          testMailError = deliverError.message;
        }
      }
      const createdReportKind = reportKind(data);
      const message = testMailError
        ? `${createdReportKind} auto email report created, but the test mail failed to send`
        : `${createdReportKind} auto email report created`;
      return res.status(201).json(Response.userSuccessResp(message, { ...report.toObject(), testMailError }));
    } catch (error) {
      if (error?.code === 11000) return res.status(409).json(Response.validationFailResp("A report with this title already exists"));
      logger.error(`[ATTENDANCE_AUTO_EMAIL_REPORT] Create failed: ${error.message}`);
      return res.status(500).json(Response.errorResp("Failed to create attendance auto email report", error.message));
    }
  }

  async list(req, res) {
    try {
      const adminId = adminIdFrom(req);
      const page = Math.max(parseInt(req.query.page || "1", 10), 1);
      const limit = Math.min(Math.max(parseInt(req.query.limit || "10", 10), 1), 100);
      const search = String(req.query.search || "").trim();
      const query = { adminId };
      if (search) query.$or = [{ title: { $regex: search, $options: "i" } }, { recipients: { $regex: search, $options: "i" } }];
      const [reports, total] = await Promise.all([
        Report.find(query).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
        Report.countDocuments(query),
      ]);
      return res.json(Response.userSuccessResp("Attendance auto email reports fetched", { reports, total, page, limit }));
    } catch (error) {
      return res.status(500).json(Response.errorResp("Failed to fetch attendance auto email reports", error.message));
    }
  }

  async getById(req, res) {
    try {
      const report = await Report.findOne({ _id: req.params.id, adminId: adminIdFrom(req) }).lean();
      if (!report) return res.status(404).json(Response.notFoundResp("Attendance auto email report not found"));
      if (reportIncludes(report, "vehicles")) {
        report.selectedVehicleColumns = normalizeVehicleColumns(report.selectedVehicleColumns);
      }
      return res.json(Response.userSuccessResp("Attendance auto email report fetched", report));
    } catch (error) {
      return res.status(400).json(Response.validationFailResp("Invalid report id", error.message));
    }
  }

  async audienceOptions(req, res) {
    try {
      const adminId = adminIdFrom(req);
      const search = String(req.query.search || "").trim();
      const employeeQuery = { adminId };
      if (search) {
        const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        employeeQuery.$or = [
          { firstName: { $regex: escaped, $options: "i" } },
          { lastName: { $regex: escaped, $options: "i" } },
          { email: { $regex: escaped, $options: "i" } },
          { emp_id: { $regex: escaped, $options: "i" } },
        ];
      }
      const channelQuery = { userId: String(req.verified?.userData?.user_id || "") };
      if (req.verified?.userData?.memberId) {
        channelQuery._id = { $in: req.verified?.authorizedChannel?.channels || [] };
      }
      const [employees, departments, shifts, cameras, locationNames] = await Promise.all([
        // Whole roster â€” the picker loads once and filters client-side, so a
        // low cap here silently hid most employees on any org over ~100. The
        // 5000 cap is a sanity ceiling far above any real employee count.
        AuthorizedUsers.find(employeeQuery)
          .select("firstName lastName email emp_id departmentId designation location")
          .sort({ firstName: 1, lastName: 1 })
          .limit(5000)
          .lean(),
        Department.find({ adminId }).select("departmentName").sort({ departmentName: 1 }).lean(),
        Shift.find({ adminId }).select("name").sort({ name: 1 }).lean(),
        Channel.find(channelQuery).select("name customName nvrId").sort({ customName: 1, name: 1 }).lean(),
        Location.distinct("locationName", { adminId }),
      ]);
      const nvrQuery = { userId: channelQuery.userId };
      if (req.verified?.userData?.memberId) {
        nvrQuery._id = { $in: cameras.map((camera) => camera.nvrId).filter(Boolean) };
      }
      const nvrs = await NVR.find(nvrQuery).select("nvrName location").sort({ nvrName: 1 }).lean();
      const assigned = new Set(nvrs.map(({ location }) => location?.trim().toLowerCase()).filter(Boolean));
      const vehicleLocations = locationNames.filter((name) => name && assigned.has(name.trim().toLowerCase()))
        .sort((a, b) => a.localeCompare(b));
      return res.json(Response.userSuccessResp("Attendance report audience options fetched", {
        employees, departments, shifts, cameras, attendanceColumns: ATTENDANCE_COLUMNS, breakColumns: BREAK_COLUMNS, vehicleColumns: VEHICLE_COLUMNS, vehicleLocations, nvrs,
      }));
    } catch (error) {
      return res.status(500).json(Response.errorResp("Failed to fetch attendance report audience options", error.message));
    }
  }

  async update(req, res) {
    try {
      const { value, error } = updateReportSchema.validate(req.body, { abortEarly: false, stripUnknown: true });
      if (error) return res.status(400).json(Response.validationFailResp("Validation failed", error.details.map((item) => item.message).join(", ")));
      const { sendTestMail, ...data } = value;
      const current = await Report.findOne({ _id: req.params.id, adminId: adminIdFrom(req) });
      if (!current) return res.status(404).json(Response.notFoundResp("Attendance auto email report not found"));
      const effectiveContentTypes = data.contentTypes?.length
        ? data.contentTypes
        : data.contentType
          ? [data.contentType]
          : reportContentTypes(current);
      const effectiveIncidentTypes = data.incidentTypes ?? current.incidentTypes ?? [];
      const effectiveTarget = data.target ?? current.target ?? { scope: "organization" };
      const effectiveFormats = data.formats ?? current.formats ?? [];
      const vehicleError = vehicleConfigurationError(effectiveContentTypes, effectiveTarget, effectiveFormats);
      if (vehicleError) return res.status(400).json(Response.validationFailResp("Validation failed", vehicleError));
      const memberId = req.verified?.userData?.memberId;
      if (effectiveContentTypes.includes("vehicles") && memberId) {
        if (String(current.createdBy) !== String(memberId) && reportIncludes(current, "vehicles")) {
          return res.status(403).json(Response.userFailResp("Only the report creator or an organization admin can edit this vehicle schedule"));
        }
        data.createdBy = memberId;
      }
      const includesAttendance = effectiveContentTypes.includes("attendance");
      const includesIncidents = effectiveContentTypes.includes("incidents");
      if (includesIncidents && !effectiveIncidentTypes.length) {
        return res.status(400).json(Response.validationFailResp("Validation failed", "Select at least one incident type"));
      }
      const packingOnly = !includesAttendance && effectiveIncidentTypes.length === 1 && effectiveIncidentTypes[0] === "boxPackingDetection";
      if (includesIncidents && !effectiveFormats.some((format) => format === "pdf" || format === "xlsx" || (packingOnly && format === "csv"))) {
        return res.status(400).json(Response.validationFailResp("Validation failed", "Incident reports require PDF or Excel format"));
      }
      if (includesIncidents && !includesAttendance && effectiveTarget.scope !== "organization") {
        return res.status(400).json(Response.validationFailResp("Validation failed", "Audience filtering is only available for attendance reports"));
      }
      if (!includesAttendance && effectiveFormats.some((format) => format === "breakPdf" || format === "breakXlsx")) {
        return res.status(400).json(Response.validationFailResp("Validation failed", "Break log formats are only available for attendance reports"));
      }
      if (data.contentTypes?.length) {
        data.contentType = data.contentTypes.length === 1
          ? data.contentTypes[0]
          : (data.contentTypes.includes("attendance") ? "attendance" : data.contentTypes[0]);
      } else if (data.contentType) {
        data.contentTypes = [data.contentType];
      }
      const timezone = await savedAdminTimezone(adminIdFrom(req));
      if (!timezone) return res.status(400).json(Response.validationFailResp("Timezone setup required", "Select and save the organisation timezone through PUT /api/v2/admin/timezone before saving an attendance auto email report."));
      if (data.schedule) data.schedule = normalizeSchedule(data.schedule, timezone);
      if (current.selectedVehicleColumns?.length && !data.selectedVehicleColumns) {
        data.selectedVehicleColumns = normalizeVehicleColumns(current.selectedVehicleColumns);
      }
      Object.assign(current, data, { timezone, lastRunKey: null, allWaveBrand: isAllWaveRequest(req) });
      await current.save();
      let testMailError = null;
      if (sendTestMail) {
        try {
          await withRequestedReportBrand(req, () => deliver(current, { verified: req.verified }));
        } catch (deliverError) {
          logger.error(`[ATTENDANCE_AUTO_EMAIL_REPORT] Test mail failed after update: ${deliverError.message}`);
          testMailError = deliverError.message;
        }
      }
      const updatedReportKind = reportKind(current);
      const message = testMailError
        ? `${updatedReportKind} auto email report updated, but the test mail failed to send`
        : `${updatedReportKind} auto email report updated`;
      return res.json(Response.userSuccessResp(message, { ...current.toObject(), testMailError }));
    } catch (error) {
      if (error?.code === 11000) return res.status(409).json(Response.validationFailResp("A report with this title already exists"));
      return res.status(400).json(Response.validationFailResp("Failed to update attendance auto email report", error.message));
    }
  }

  async remove(req, res) {
    try {
      const report = await Report.findOneAndDelete({ _id: req.params.id, adminId: adminIdFrom(req) });
      if (!report) return res.status(404).json(Response.notFoundResp("Attendance auto email report not found"));
      return res.json(Response.userSuccessResp("Attendance auto email report deleted", report));
    } catch (error) {
      return res.status(400).json(Response.validationFailResp("Invalid report id", error.message));
    }
  }

  async preview(req, res) {
    try {
      const report = await Report.findOne({ _id: req.params.id, adminId: adminIdFrom(req) }).lean();
      if (!report) return res.status(404).json(Response.notFoundResp("Attendance auto email report not found"));
      const types = reportContentTypes(report);
      if (types.includes("vehicles")) {
        const details = await vehicleRowsForReport(report, rangeForReport(report), req.verified);
        const sections = [...displayVehicleSummary(details.summary), ...details.sections.filter((section) => section.vehicle)]
          .map(({ title, headers, rows, vehicle }) => ({
          title, headers, rowCount: rows.length,
          tableRows: rows.map((cells) => ({
            kind: "session",
            cells: cells.map((value, index) => vehicle && value && isSnapshotColumn(headers[index])
              ? { link: value, text: "View snapshot", thumbnail: true } : value),
          })),
        }));
        return res.json(Response.userSuccessResp("Vehicle report preview", {
          contentType: "vehicles", label: details.label, timezone: details.timezone,
          rowCount: details.rowCount, sections, locationNames: details.locationNames,
            }));
      }
      const sections = [];
      if (types.includes("attendance")) {
        const details = await reportRows(reportForContent(report, "attendance"));
        sections.push({ ...details, contentType: "attendance", title: "Attendance logs" });
      }
      if (types.includes("incidents")) {
        const incidentReport = reportForContent(report, "incidents");
        const details = await incidentRowsForReport(incidentReport, rangeForReport(incidentReport));
        const headers = details.packingReport ? details.packingColumns : [
          "Sl No", "Incident", "NVR", "Camera", "Department", "Location", "Severity", "Status", "Time",
          ...(details.showVehicleNumber ? ["Vehicle Number"] : []),
          "Image",
        ];
        const tableRows = details.packingReport ? details.packingRecords.map((record) => ({
          kind: "session",
          cells: headers.map((column) => column === "Snapshot" ? imageCell(record[column]) : record[column]),
        })) : details.rows.map((row, index) => ({
          kind: "session",
          cells: [
            index + 1, row.incident, row.nvr, row.camera, row.department, row.location, row.severity, row.status, row.time,
            ...(details.showVehicleNumber ? [row.vehicleNumber] : []),
            imageCell(row.image),
          ],
        }));
        sections.push({ ...details, headers, tableRows, contentType: "incidents", title: "Incident logs" });
      }
      if (sections.length === 1) {
        return res.json(Response.userSuccessResp(`${reportKind(report)} report preview`, sections[0]));
      }
      return res.json(Response.userSuccessResp("Attendance & Incident report preview", {
        contentType: "combined",
        contentTypes: types,
        label: sections[0]?.label || "Preview",
        timezone: report.timezone,
        rowCount: sections.reduce((sum, section) => sum + (section.rowCount ?? section.rows?.length ?? 0), 0),
        sections,
      }));
    } catch (error) {
      return res.status(500).json(Response.errorResp("Failed to preview attendance report", error.message));
    }
  }

  async download(req, res) {
    try {
      const report = await Report.findOne({ _id: req.params.id, adminId: adminIdFrom(req) }).lean();
      if (!report || !reportIncludes(report, "vehicles")) {
        return res.status(404).json(Response.notFoundResp("Vehicle report not found"));
      }
      const { format } = req.params;
      if (!["pdf", "xlsx", "csv"].includes(format)) {
        return res.status(400).json(Response.validationFailResp("Choose PDF, Excel or CSV"));
      }
      const rows = await vehicleRowsForReport(report, rangeForReport(report), req.verified);
      const buffer = await withRequestedReportBrand(req, () => vehicleReportFile(rows, format));
      const file = attachmentFor(format, buffer, { main: safeReportName(report) });
      return res.attachment(file.filename).type(file.type).send(buffer);
    } catch (error) {
      return res.status(500).json(Response.errorResp("Failed to download vehicle report", error.message));
    }
  }

  async sendNow(req, res) {
    try {
      const report = await Report.findOne({ _id: req.params.id, adminId: adminIdFrom(req) });
      if (!report) return res.status(404).json(Response.notFoundResp("Attendance auto email report not found"));
      const recipients = req.body?.recipients;
      if (recipients) {
        const { error } = Joi.array().items(Joi.string().email()).min(1).validate(recipients);
        if (error) return res.status(400).json(Response.validationFailResp("Validation failed", error.message));
      }
      const details = await withRequestedReportBrand(req, () => deliver(report, { recipients, verified: req.verified }));
      return res.json(Response.userSuccessResp(`${reportKind(report)} report sent`, { recipients: recipients?.length ? recipients : report.recipients, recordCount: details.rowCount, period: details.label, deliveryMode: details.deliveryMode || "links", files: details.files?.map((file) => ({ format: file.format, contentType: file.contentType, url: file.url })) }));
    } catch (error) {
      logger.error(`[ATTENDANCE_AUTO_EMAIL_REPORT] Send failed: ${error.message}`);
      if (/unauthorized|not authorized to send mail/i.test(error.message)) return res.status(500).json({ ...Response.errorResp("Mail service authorization failed", "Mail service authorization failed"), code: "MAIL_AUTHORIZATION_FAILED" });
      return res.status(500).json(Response.errorResp("Failed to send auto email report", error.message));
    }
  }

  async runDueReports() {
    if (runnerBusy) return;
    runnerBusy = true;
    try {
      const reports = await Report.find({ subscriptionPaused: { $ne: true }, enabled: true }).select("_id timezone schedule lastRunKey").lean();
      for (const candidate of reports) {
        const key = dueKey(candidate);
        if (!key || candidate.lastRunKey === key) continue;
        const report = await Report.findOneAndUpdate({ _id: candidate._id, subscriptionPaused: { $ne: true }, enabled: true, lastRunKey: { $ne: key } }, { $set: { lastRunKey: key } }, { new: true });
        if (!report) continue;
        try {
          await withScheduledReportBrand(report, () => deliver(report));
          const update = { lastSentAt: new Date(), lastError: null };
          if (report.schedule.frequency === "custom") update.enabled = false;
          await Report.updateOne({ _id: report._id }, { $set: update });
        } catch (error) {
          await Report.updateOne({ _id: report._id }, { $set: { lastRunKey: null, lastError: error.message } });
          logger.error(`[ATTENDANCE_AUTO_EMAIL_REPORT] Scheduled send failed for ${report._id}: ${error.message}`);
        }
      }
    } finally {
      runnerBusy = false;
    }
  }

  startRunner() {
    if (runner) return;
    const execute = () => this.runDueReports().catch((error) => logger.error(`[ATTENDANCE_AUTO_EMAIL_REPORT] Scheduler failed: ${error.message}`));
    execute();
    runner = setInterval(execute, 60 * 1000);
    runner.unref?.();
    logger.info("Attendance auto email report scheduler started");
  }
}

export default new AttendanceAutoEmailReportService();
