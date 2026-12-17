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

const objectId = Joi.string().hex().length(24);
const isoDay = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/);
const idList = Joi.array().single().items(objectId).max(200);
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
  skip: Joi.number().integer().min(0).max(Number.MAX_SAFE_INTEGER),
  limit: Joi.number().integer().min(1).max(100),
  groupBy: Joi.string().valid("employee"),
  cameraIds: idList,
  nvrIds: idList,
  search: Joi.string().trim().max(200).allow(""),
  searchBy: Joi.string().valid("identity"),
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
      .setOptions({ includeInactive: true }).select("name customName").lean()
    : [];
  return Object.fromEntries(cameras.map(camera => [String(camera._id), camera.customName || camera.name]));
}

function visitDurationSeconds(dayStart, dayEnd) {
  const durationStart = dayStart ? { $max: ["$start", dayStart] } : "$start";
  const durationEnd = dayEnd ? { $min: ["$end", dayEnd] } : "$end";
  return {
    $floor: { $add: [{ $divide: [{ $subtract: [durationEnd, durationStart] }, 1000] }, 0.5] },
  };
}

async function readMovementPage(match, { skip, limit, dayStart, dayEnd, includeCurrent, now }) {
  const durationSec = visitDurationSeconds(dayStart, dayEnd);
  const [visits, cameraTotals, currentVisit] = await Promise.all([
    MovementVisit.find(match).sort({ start: 1, _id: 1 }).skip(skip).limit(limit).lean(),
    MovementVisit.aggregate([
      { $match: match },
      { $group: {
        _id: "$cameraId",
        cameraName: { $first: "$cameraName" },
        totalSec: { $sum: durationSec },
        visitCount: { $sum: 1 },
      } },
    ]),
    includeCurrent
      ? MovementVisit.findOne({ ...match, status: "open", updatedAt: { $gt: new Date(now - STALE_MS) } })
        .sort({ start: -1, _id: -1 }).lean()
      : null,
  ]);
  const totalCount = cameraTotals.reduce((total, camera) => total + camera.visitCount, 0);
  return {
    visits,
    cameraTotals,
    currentVisit,
    pagination: { skip, limit, totalCount, hasMore: visits.length < totalCount - skip },
  };
}

const literalSearch = value => new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");

async function readEmployeeIdentityScope(adminId, employeeId, search) {
  const patterns = search.split(/\s+/).map(literalSearch);
  const matchesIdentity = (name, id) => ({
    $and: patterns.map(regex => ({
      $regexMatch: { input: { $concat: [name, " ", { $toString: id }] }, regex },
    })),
  });
  // Resolve registered identities once. Only employees without a profile name
  // can match the name stored on individual visits.
  const employees = await AuthorizedUsers.aggregate([
    { $match: { adminId, ...(employeeId && { _id: employeeId }) } },
    { $project: {
      name: { $trim: { input: { $concat: [{ $ifNull: ["$firstName", ""] }, " ", { $ifNull: ["$lastName", ""] }] } } },
    } },
    { $project: { matches: matchesIdentity("$name", "$_id"), unnamed: { $eq: ["$name", ""] } } },
  ]);
  const matchingIds = [];
  const unnamedIds = [];
  for (const employee of employees) {
    if (employee.matches) matchingIds.push(employee._id);
    else if (employee.unnamed) unnamedIds.push(employee._id);
  }
  const registeredMatch = { userId: { $in: matchingIds } };
  const visitFilter = unnamedIds.length ? {
    $or: [registeredMatch, {
      userId: { $in: unnamedIds },
      $expr: matchesIdentity({ $ifNull: ["$personName", ""] }, "$userId"),
    }],
  } : registeredMatch;
  return { employeeIds: employees.map(employee => employee._id), visitFilter };
}

async function readEmployeePage(match, { skip, limit, dayStart, dayEnd, search, identityFilter, cameraIds, nvrIds, ownerId, includeCurrent, now }) {
  const filters = {};
  if (cameraIds?.length) filters.cameraId = { $in: cameraIds.map(id => new mongoose.Types.ObjectId(id)) };
  if (nvrIds?.length) filters.nvrId = { $in: nvrIds.map(id => new mongoose.Types.ObjectId(id)) };
  const filtered = [{ $match: filters }];
  if (identityFilter) {
    filtered.push({ $match: identityFilter });
  } else if (search) {
    const text = literalSearch(search);
    filtered.push(
      { $lookup: { from: AuthorizedUsers.collection.name, localField: "userId", foreignField: "_id", as: "_employee" } },
      { $lookup: { from: Channel.collection.name, localField: "cameraId", foreignField: "_id", as: "_camera" } },
      { $lookup: { from: NVR.collection.name, localField: "nvrId", foreignField: "_id", as: "_nvr" } },
      { $set: {
        _employee: { $arrayElemAt: ["$_employee", 0] },
        _camera: { $arrayElemAt: ["$_camera", 0] },
        _nvr: { $arrayElemAt: ["$_nvr", 0] },
      } },
      { $set: {
        _employeeName: { $trim: { input: { $concat: [{ $ifNull: ["$_employee.firstName", ""] }, " ", { $ifNull: ["$_employee.lastName", ""] }] } } },
        _cameraName: { $ifNull: ["$_camera.customName", "$_camera.name", "$cameraName"] },
        _nvrName: { $cond: [{ $eq: ["$_nvr.userId", String(ownerId)] }, "$_nvr.nvrName", ""] },
      } },
      { $match: { $or: [
        { _employeeName: text },
        { _employeeName: "", personName: text },
        { _cameraName: text },
        { _nvrName: text },
        ...(text.test("Face") ? [{ source: "FACE" }] : []),
        ...(text.test("Appearance") ? [{ source: "BODY" }] : []),
      ] } },
      { $unset: ["_employee", "_camera", "_nvr", "_employeeName", "_cameraName", "_nvrName"] },
    );
  }
  const durationSec = visitDurationSeconds(dayStart, dayEnd);
  const hasFilters = Boolean(search || Object.keys(filters).length);
  const employeeStats = {
    total: { $sum: 1 },
    // Compare the negative duration first, then the employee ID for ties.
    top: { $min: { rank: { $multiply: ["$duration", -1] }, _id: "$_id", duration: "$duration", sightings: "$sightings" } },
  };
  const [[global], [result], currentVisit] = await Promise.all([
    MovementVisit.aggregate([{ $match: match }, { $facet: {
      cameras: [{ $group: {
        _id: { cameraId: "$cameraId", nvrId: "$nvrId" },
        cameraName: { $first: "$cameraName" },
        totalSec: { $sum: durationSec },
        visitCount: { $sum: 1 },
      } }],
      ...(hasFilters && { employees: [
        { $group: { _id: "$userId", duration: { $sum: durationSec }, sightings: { $sum: 1 } } },
        { $group: { _id: null, ...employeeStats } },
      ] }),
    } }]),
    MovementVisit.aggregate([{ $match: match }, ...filtered,
      { $group: {
        _id: "$userId", latest: { $max: "$start" }, first: { $min: "$start" }, end: { $max: "$end" },
        sightings: { $sum: 1 },
        ...(!hasFilters && { duration: { $sum: durationSec } }),
      } },
      { $facet: {
        employees: [{ $sort: { latest: -1, _id: 1 } }, { $skip: skip }, { $limit: limit }],
        totals: [{ $group: {
          _id: null, groups: { $sum: 1 }, visits: { $sum: "$sightings" },
          first: { $min: "$first" }, end: { $max: "$end" },
          ...(!hasFilters && employeeStats),
        } }],
      } },
    ]).allowDiskUse(true),
    includeCurrent
      ? MovementVisit.findOne({ ...match, status: "open", updatedAt: { $gt: new Date(now - STALE_MS) } })
        .sort({ start: -1, _id: -1 }).lean()
      : null,
  ]);
  const employeeIds = result.employees.map(row => row._id);
  const totals = result.totals[0];
  const visits = employeeIds.length ? await MovementVisit.aggregate([
    { $match: { ...match, userId: { $in: employeeIds } } },
    ...filtered,
    { $sort: { start: 1, _id: 1 } },
  ]).allowDiskUse(true) : [];
  const cameras = new Map();
  for (const { _id, ...camera } of global.cameras) {
    const key = String(_id.cameraId);
    const entry = cameras.get(key) || { _id: _id.cameraId, cameraName: camera.cameraName, totalSec: 0, visitCount: 0 };
    entry.totalSec += camera.totalSec;
    entry.visitCount += camera.visitCount;
    cameras.set(key, entry);
  }
  return {
    visits,
    currentVisit,
    employeeIds,
    cameraTotals: [...cameras.values()],
    cameraOptions: global.cameras.map(({ _id, cameraName }) => ({ ..._id, cameraName })),
    employeeStats: hasFilters ? global.employees[0] : totals,
    bounds: totals && {
      first: dayStart && totals.first < dayStart ? dayStart : totals.first,
      last: dayEnd && totals.end > dayEnd ? dayEnd : totals.end,
    },
    pagination: {
      skip, limit, totalCount: totals?.groups ?? 0, totalVisits: totals?.visits ?? 0,
      hasMore: skip + employeeIds.length < (totals?.groups ?? 0),
    },
  };
}

/** API 2: GET /api/v2/movement. Optional skip/limit page visits; totals cover the full match. */
export async function getMovement(req, res, next) {
  const startedAt = performance.now();
  try {
    const { value, error } = querySchema.validate(req.query);
    if (error) return res.status(400).json(Response.userFailResp(error.message));
    const { userId, allTime, tz, skip, limit, groupBy, startDate = value.date } = value;
    if (!moment.tz.zone(tz)) return res.status(400).json(Response.userFailResp("tz must be an IANA time zone, e.g. Asia/Kolkata"));
    const date = allTime ? moment.tz(tz).format("YYYY-MM-DD") : value.date;
    if (!moment(date, "YYYY-MM-DD", true).isValid()) return res.status(400).json(Response.userFailResp("date must be a valid YYYY-MM-DD day"));
    if (!allTime && (!moment(startDate, "YYYY-MM-DD", true).isValid() || startDate > date)) {
      return res.status(400).json(Response.userFailResp("startDate must be a valid day on or before date"));
    }

    const access = await getMovementHistoryAccess(req);
    if (access.error) return res.status(403).json(Response.accessDeniedResp(access.error));
    const accessMs = performance.now() - startedAt;

    const employee = userId
      ? await AuthorizedUsers.findOne({ _id: userId, adminId: access.adminId }).select("firstName lastName profilePics").lean()
      : null;
    if (userId && !employee) return res.status(404).json(Response.userFailResp("Employee not found"));

    const dayStart = allTime ? null : moment.tz(startDate, "YYYY-MM-DD", tz).startOf("day").toDate();
    const dayEnd = allTime ? null : moment.tz(date, "YYYY-MM-DD", tz).endOf("day").toDate();
    // The match is also used in an aggregation, which does not cast ObjectIds.
    const match = {
      adminId: new mongoose.Types.ObjectId(access.adminId),
      ...(userId && { userId: employee._id }),
      status: { $ne: "cancelled" },
      ...(!allTime && {
        start: { $lte: dayEnd },
        end: { $gt: dayStart },
      }),
    };
    // Members only see visits on the cameras assigned to them.
    if (access.cameraIds) match.cameraId = { $in: access.cameraIds.map(id => new mongoose.Types.ObjectId(id)) };
    const paginate = groupBy === "employee" || skip !== undefined || limit !== undefined;
    const identityScope = groupBy === "employee" && value.search && value.searchBy === "identity"
      ? await readEmployeeIdentityScope(match.adminId, employee?._id, value.search)
      : null;
    if (paginate && !userId) {
      // Apply the existing registered-employee rule before pagination and totals.
      match.userId = { $in: identityScope?.employeeIds ?? await AuthorizedUsers.distinct("_id", { adminId: match.adminId }) };
    }
    const now = new Date();
    const pageOptions = {
      skip: skip ?? 0,
      limit: limit ?? 25,
      dayStart,
      dayEnd,
      includeCurrent: Boolean(userId) && moment(now).tz(tz).format("YYYY-MM-DD") === date,
      now,
    };
    const page = groupBy === "employee"
      ? await readEmployeePage(match, {
        ...pageOptions, search: value.search, identityFilter: identityScope?.visitFilter,
        cameraIds: value.cameraIds, nvrIds: value.nvrIds, ownerId: access.userId,
      })
      : paginate ? await readMovementPage(match, pageOptions) : null;
    const matchedVisits = page ? page.visits : await MovementVisit.find(match).sort({ start: 1 }).allowDiskUse(true).lean();
    const queryMs = performance.now() - startedAt - accessMs;
    const employeeIds = [...new Set(matchedVisits.map(visit => String(visit.userId)))];
    if (page?.employeeStats?.top) employeeIds.push(String(page.employeeStats.top._id));
    const employees = userId || !employeeIds.length ? [] : await AuthorizedUsers.find({
      _id: { $in: employeeIds },
      adminId: access.adminId,
    }).select("firstName lastName profilePics").lean();
    const employeeNames = new Map(employees.map(person => [String(person._id),
      [person.firstName, person.lastName].filter(Boolean).join(" ")]));
    const profilePhotos = new Map((employee ? [employee] : employees).map(person => [
      String(person._id), person.profilePics?.find(Boolean),
    ]));
    const visits = userId ? matchedVisits : matchedVisits.filter(visit => employeeNames.has(String(visit.userId)));

    // Show the camera's current name, falling back to the name the AI sent.
    const [names, nvrs] = await Promise.all([
      movementCameraNames(page ? page.cameraTotals.map(camera => camera._id) : visits.map(visit => visit.cameraId), access.userId),
      NVR.find({ _id: { $in: (page?.cameraOptions || visits).map(visit => visit.nvrId) }, userId: String(access.userId) })
        .select("nvrName").lean(),
    ]);
    const nvrNames = new Map(nvrs.map(nvr => [String(nvr._id), nvr.nvrName]));

    const personName = employee
      ? [employee.firstName, employee.lastName].filter(Boolean).join(" ") || visits.at(-1)?.personName || ""
      : "All employees";
    const summary = summarizeDay({ visits, names, date, tz, allTime, now, startDate });
    if (page) {
      summary.timePerCamera = page.cameraTotals.map(({ _id, cameraName, totalSec, visitCount }) => ({
        cameraId: String(_id),
        cameraName: names[String(_id)] || cameraName,
        totalSec,
        visitCount,
      })).sort((a, b) => b.totalSec - a.totalSec);
      summary.totalTrackedSec = summary.timePerCamera.reduce((total, camera) => total + camera.totalSec, 0);
      summary.currentLocation = page.currentVisit
        ? summarizeDay({ visits: [page.currentVisit], names, date, startDate, tz, allTime, now }).currentLocation
        : null;
    }
    const visitRows = summary.visits.map((visit, index) => ({
      ...visit,
      employeeId: String(visits[index].userId),
      employeeProfilePhoto: profilePhotos.get(String(visits[index].userId)) || null,
      ...(groupBy === "employee" && { nvrId: String(visits[index].nvrId) }),
      nvrName: nvrNames.get(String(visits[index].nvrId)) || "",
      ...(!userId && {
        employeeName: employeeNames.get(String(visits[index].userId)) || visits[index].personName || "Unnamed employee",
      }),
    }));
    const totalMs = performance.now() - startedAt;
    const timing = `movement_access;dur=${accessMs.toFixed(1)}, movement_query;dur=${queryMs.toFixed(1)}, movement_enrich;dur=${(totalMs - accessMs - queryMs).toFixed(1)}`;
    res.setHeader("Server-Timing", timing);
    if (totalMs >= 5000) logger.warn(`Slow Movement History request (${groupBy || "visits"}): ${timing}`);
    return res.status(200).json(Response.userSuccessResp("Movement history fetched", {
      userId: userId || null,
      personName,
      date,
      timezone: tz,
      ...summary,
      visits: visitRows,
      ...(page && { pagination: page.pagination }),
      ...(groupBy === "employee" && {
        employeeIds: page.employeeIds.map(String),
        bounds: page.bounds,
        employeeCount: page.employeeStats?.total ?? 0,
        topEmployee: page.employeeStats?.top ? {
          name: employeeNames.get(String(page.employeeStats.top._id)) || personName,
          duration: page.employeeStats.top.duration,
          sightings: page.employeeStats.top.sightings,
        } : null,
        cameraOptions: page.cameraOptions.map(({ cameraId, cameraName, nvrId }) => ({
          cameraId: String(cameraId), cameraName: names[String(cameraId)] || cameraName,
          nvrId: String(nvrId), nvrName: nvrNames.get(String(nvrId)) || "",
        })),
      }),
      ...(!userId && { currentLocation: null }),
    }));
  } catch (error) {
    return next(error);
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
