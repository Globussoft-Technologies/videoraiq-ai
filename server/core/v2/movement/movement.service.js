import Joi from "joi";
import mongoose from "mongoose";
import moment from "moment-timezone";
import MovementVisit from "./movement.model.js";
import AuthorizedUsers from "../authorizedUsers/authorizedUsers.model.js";
import Channel from "../channels/channels.model.js";
import NVR from "../NVR/nvr.model.js";
import Admin from "../admin/admin.model.js";
import { hasMovementTrackingAllocation } from "../clientConfig/detectionLicense.service.js";
import Response from "../../../utils/response.js";
import logger from "../../../utils/logger.js";

// An open visit with no update for this long is over (5x the AI's ~2 min update interval).
export const STALE_MS = 10 * 60_000;
// Movement History reads stop after this long, so the page gets an error before its 20 s timeout.
export const MOVEMENT_READ_MAX_MS = 15_000;

const objectId = Joi.string().hex().length(24);
const isoDay = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/);
// Rendered as <img src>/<a href> on the dashboard, so only http(s) URLs. "" means no photo.
const imageUrl = Joi.string().trim().max(2048).uri({ scheme: ["http", "https"] }).allow("");

// Unknown fields are rejected (Joi's default), so the AI and backend must use the same names.
const visitSchema = Joi.object({
  visitId: Joi.string().guid({ version: "uuidv4" }).required(),
  seq: Joi.number().integer().min(1).required(),
  adminId: objectId.required(),
  userId: objectId.required(),
  personName: Joi.string().trim().required(),
  cameraId: objectId.required(),
  cameraName: Joi.string().trim().required(),
  nvrId: objectId.required(),
  start: Joi.date().iso().required(),
  end: Joi.date().iso().min(Joi.ref("start")).required(),
  status: Joi.string().valid("open", "closed", "cancelled").required(),
  source: Joi.string().valid("FACE", "BODY").required(),
  score: Joi.number().min(0).max(1).required(),
  images: Joi.object({ face: imageUrl, person: imageUrl, frame: imageUrl }),
});

const querySchema = Joi.object({
  userId: objectId.optional(),
  date: isoDay.when("allTime", { is: true, otherwise: Joi.required() }),
  startDate: isoDay,
  allTime: Joi.boolean().default(false),
  tz: Joi.string().required(),
});

/** API 1: POST /api/v2/movement/visits — one message for one visit, from the AI. */
export async function saveVisit(req, res, next) {
  try {
    const { value, error } = visitSchema.validate(req.body);
    if (error) return res.status(400).json({ success: false, message: error.message });

    // A user token may only write its own admin's visits. The AI's service token carries no admin.
    const tokenAdminId = req.verified?.userData?.adminId;
    if (tokenAdminId && String(tokenAdminId) !== value.adminId) {
      return res.status(403).json({ success: false, message: "adminId does not match the access token" });
    }

    const { visitId, seq, adminId, userId, cameraId, nvrId, start, images = {}, ...latest } = value;
    // A newer URL replaces a saved photo; a missing or "" one never clears it.
    const photos = Object.fromEntries(Object.entries(images).filter(([, url]) => url).map(([key, url]) => [`images.${key}`, url]));
    // Applies only to a still-open visit with an older seq; start/ids are fixed on insert.
    const filter = { visitId, adminId, status: "open", seq: { $lt: seq } };
    const update = {
      $set: { seq, ...latest, ...photos, ...(latest.status === "closed" && { closedBy: "ai" }) },
      $setOnInsert: { userId, cameraId, nvrId, start },
    };
    try {
      await MovementVisit.updateOne(filter, update, { upsert: true });
    } catch (err) {
      if (err?.code !== 11000) throw err;
      // The visit already exists (or another message for it was inserted a moment ago):
      // apply as a plain update. No match means an old/duplicate seq or a final visit.
      await MovementVisit.updateOne(filter, update);
    }
    return res.status(200).json({ success: true });
  } catch (error) {
    return next(error);
  }
}

const formatIn = (date, tz) => moment(date).tz(tz).format(); // 2026-12-01T09:03:05+05:30

/**
 * The day view for one employee: visits clipped to the local day, time per camera,
 * and (today only) the camera the person is on now. `visits` are sorted by start
 * and already exclude cancelled ones; `names` maps cameraId → current camera name.
 */
export function summarizeDay({ visits, names = {}, date, startDate = date, tz, now = new Date(), allTime = false }) {
  const dayStart = moment.tz(startDate, "YYYY-MM-DD", tz).startOf("day").toDate();
  const dayEnd = moment.tz(date, "YYYY-MM-DD", tz).endOf("day").toDate();
  const nameOf = (visit) => names[String(visit.cameraId)] || visit.cameraName;

  const rows = visits.map((visit) => {
    const clippedStart = !allTime && visit.start < dayStart;
    const clippedEnd = !allTime && visit.end > dayEnd;
    const start = clippedStart ? dayStart : visit.start;
    const end = clippedEnd ? dayEnd : visit.end;
    return {
      visitId: visit.visitId,
      cameraId: String(visit.cameraId),
      cameraName: nameOf(visit),
      start: formatIn(start, tz),
      end: formatIn(end, tz),
      durationSec: Math.round((end - start) / 1000),
      status: visit.status,
      source: visit.source,
      images: visit.images || {}, // face / person / frame URLs; old visits have none
      clippedStart,
      clippedEnd,
    };
  });

  const perCamera = new Map();
  for (const row of rows) {
    const total = perCamera.get(row.cameraId) || { cameraId: row.cameraId, cameraName: row.cameraName, totalSec: 0, visitCount: 0 };
    total.totalSec += row.durationSec;
    total.visitCount += 1;
    perCamera.set(row.cameraId, total);
  }

  const isToday = moment(now).tz(tz).format("YYYY-MM-DD") === date;
  const current = isToday
    ? visits.filter((v) => v.status === "open" && now - v.updatedAt < STALE_MS).sort((a, b) => b.start - a.start)[0]
    : null;

  return {
    visits: rows,
    timePerCamera: [...perCamera.values()].sort((a, b) => b.totalSec - a.totalSec),
    totalTrackedSec: rows.reduce((sum, row) => sum + row.durationSec, 0),
    currentLocation: current
      ? { cameraId: String(current.cameraId), cameraName: nameOf(current), since: formatIn(current.start, tz), lastSeen: formatIn(current.end, tz) }
      : null,
  };
}

export async function getMovementHistoryAccess(req, settingType) {
  const user = req.verified?.userData;
  if (!mongoose.isValidObjectId(user?.adminId)) return { error: "A user login is required" };
  const admin = await Admin.findById(user.adminId).select("user_id").lean();
  if (!admin || !await hasMovementTrackingAllocation(user.adminId, settingType)) {
    return { error: "Person Movement Detection is disabled for this account" };
  }
  const logs = req.verified.permissionConfig?.[0]?.permissionConfig?.logs;
  if (user.memberId && !(logs?.movementLogs?.view ?? logs?.global?.view ?? logs?.view ?? false)) {
    return { error: "You do not have permission to view Movement History" };
  }
  return {
    adminId: user.adminId,
    userId: admin.user_id,
    cameraIds: user.memberId
      ? (req.verified.authorizedChannel?.channels || []).map(String).filter(mongoose.isValidObjectId)
      : null,
  };
}

export async function movementCameraNames(ids, userId) {
  const cameraIds = [...new Set(ids.map(String).filter(mongoose.isValidObjectId))];
  const cameras = cameraIds.length
    // The movement rows have already been scoped to the requesting account
    // (and to authorized channel IDs for members) by getMovement/person
    // tracking. Resolve the display name by camera ID directly so a legacy
    // owner value mismatch cannot force the UI to show an ObjectId instead of
    // the camera's configured name.
    ? await Channel.find({ _id: { $in: cameraIds } })
      .setOptions({ includeInactive: true }).select("name customName").maxTimeMS(MOVEMENT_READ_MAX_MS).lean()
    : [];
  return Object.fromEntries(cameras.map(camera => [String(camera._id), camera.customName || camera.name]));
}

export function watchMovementRead(route) {
  const startedAt = performance.now();
  let phase = "movement access";
  const timer = setTimeout(() => {
    logger.warn(`Slow Movement History request (${route}): waiting on ${phase} after ${Math.round(performance.now() - startedAt)} ms`);
  }, 5000);
  timer.unref();
  return {
    setPhase: name => { phase = name; },
    stop: () => clearTimeout(timer),
  };
}

/** API 2: GET /api/v2/movement for the selected date or camera journey range. */
export async function getMovement(req, res, next) {
  const startedAt = performance.now();
  let watch;
  try {
    const { value, error } = querySchema.validate(req.query);
    if (error) return res.status(400).json(Response.userFailResp(error.message));
    const { userId, allTime, tz, startDate = value.date } = value;
    if (!moment.tz.zone(tz)) return res.status(400).json(Response.userFailResp("tz must be an IANA time zone, e.g. Asia/Kolkata"));
    const date = allTime ? moment.tz(tz).format("YYYY-MM-DD") : value.date;
    if (!moment(date, "YYYY-MM-DD", true).isValid()) return res.status(400).json(Response.userFailResp("date must be a valid YYYY-MM-DD day"));
    if (!allTime && (!moment(startDate, "YYYY-MM-DD", true).isValid() || startDate > date)) {
      return res.status(400).json(Response.userFailResp("startDate must be a valid day on or before date"));
    }

    watch = watchMovementRead("visits");
    const access = await getMovementHistoryAccess(req);
    if (access.error) return res.status(403).json(Response.accessDeniedResp(access.error));
    const accessMs = performance.now() - startedAt;

    watch.setPhase("employee profile");
    const employee = userId
      ? await AuthorizedUsers.findOne({ _id: userId, adminId: access.adminId }).select("firstName lastName profilePics").lean()
      : null;
    if (userId && !employee) return res.status(404).json(Response.userFailResp("Employee not found"));

    // All employees: query by the admin's employee IDs, the same shape as the one-employee query.
    // Visits of anyone else were dropped below anyway, so the result is unchanged.
    watch.setPhase("employee roster");
    const roster = userId ? null : await AuthorizedUsers.find({ adminId: access.adminId })
      .select("_id").maxTimeMS(MOVEMENT_READ_MAX_MS).lean();

    const match = {
      adminId: access.adminId,
      userId: userId ? employee._id : { $in: roster.map(person => person._id) },
      status: { $ne: "cancelled" },
      ...(!allTime && {
        start: { $lte: moment.tz(date, "YYYY-MM-DD", tz).endOf("day").toDate() },
        end: { $gt: moment.tz(startDate, "YYYY-MM-DD", tz).startOf("day").toDate() },
      }),
    };
    if (access.cameraIds) match.cameraId = { $in: access.cameraIds };
    watch.setPhase("movement visits");
    const matchedVisits = await MovementVisit.find(match).sort({ start: 1 }).allowDiskUse(true)
      .maxTimeMS(MOVEMENT_READ_MAX_MS).lean();
    const queryMs = performance.now() - startedAt - accessMs;

    watch.setPhase("employee profiles");
    const employees = userId || !matchedVisits.length ? [] : await AuthorizedUsers.find({
      _id: { $in: [...new Set(matchedVisits.map(visit => String(visit.userId)))] },
      adminId: access.adminId,
    }).select("firstName lastName profilePics").maxTimeMS(MOVEMENT_READ_MAX_MS).lean();
    const employeeNames = new Map(employees.map(person => [String(person._id),
      [person.firstName, person.lastName].filter(Boolean).join(" ")]));
    const profilePhotos = new Map((employee ? [employee] : employees).map(person => [
      String(person._id), person.profilePics?.find(Boolean),
    ]));
    const visits = userId ? matchedVisits : matchedVisits.filter(visit => employeeNames.has(String(visit.userId)));

    watch.setPhase("camera and NVR names");
    const [names, nvrs] = await Promise.all([
      movementCameraNames(visits.map(visit => visit.cameraId), access.userId),
      NVR.find({ _id: { $in: visits.map(visit => visit.nvrId) }, userId: String(access.userId) })
        .select("nvrName").maxTimeMS(MOVEMENT_READ_MAX_MS).lean(),
    ]);
    const nvrNames = new Map(nvrs.map(nvr => [String(nvr._id), nvr.nvrName]));

    const personName = employee
      ? [employee.firstName, employee.lastName].filter(Boolean).join(" ") || visits.at(-1)?.personName || ""
      : "All employees";
    const summary = summarizeDay({ visits, names, date, tz, allTime, startDate });
    const visitRows = summary.visits.map((visit, index) => ({
      ...visit,
      employeeId: String(visits[index].userId),
      employeeProfilePhoto: profilePhotos.get(String(visits[index].userId)) || null,
      nvrId: visits[index].nvrId ? String(visits[index].nvrId) : undefined,
      nvrName: nvrNames.get(String(visits[index].nvrId)) || "",
      ...(!userId && {
        employeeName: employeeNames.get(String(visits[index].userId)) || visits[index].personName || "Unnamed employee",
      }),
    }));
    const totalMs = performance.now() - startedAt;
    const timing = `movement_access;dur=${accessMs.toFixed(1)}, movement_query;dur=${queryMs.toFixed(1)}, movement_enrich;dur=${(totalMs - accessMs - queryMs).toFixed(1)}`;
    res.setHeader("Server-Timing", timing);
    if (totalMs >= 5000) logger.warn(`Slow Movement History request (visits): ${timing}`);
    return res.status(200).json(Response.userSuccessResp("Movement history fetched", {
      userId: userId || null,
      personName,
      date,
      timezone: tz,
      ...summary,
      visits: visitRows,
      ...(!userId && { currentLocation: null }),
    }));
  } catch (error) {
    return next(error);
  } finally {
    watch?.stop();
  }
}

/** Close open visits the AI stopped updating (AI server or network down mid-visit). */
export async function closeStaleVisits(now = new Date()) {
  const { modifiedCount } = await MovementVisit.updateMany(
    { status: "open", updatedAt: { $lt: new Date(now - STALE_MS) } },
    { $set: { status: "closed", closedBy: "auto" } },
    { timestamps: false }, // keep updatedAt as the last AI update
  );
  return modifiedCount;
}

export function scheduleMovementAutoClose() {
  const run = () => closeStaleVisits()
    .then((count) => count && logger.info(`[MOVEMENT] auto-closed ${count} stale visits`))
    .catch((error) => logger.error(`[MOVEMENT] auto-close failed: ${error?.message || error}`));
  setInterval(run, 2 * 60_000).unref();
}
