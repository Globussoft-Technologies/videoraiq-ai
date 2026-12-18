import Joi from "joi";
import mongoose from "mongoose";
import moment from "moment-timezone";
import PersonTrackingVisit from "./personTracking.model.js";
import { getMovementHistoryAccess, movementCameraNames, MOVEMENT_READ_MAX_MS, STALE_MS, summarizeDay, watchMovementRead } from "./movement.service.js";
import Admin from "../admin/admin.model.js";
import Channel from "../channels/channels.model.js";
import NVR from "../NVR/nvr.model.js";
import Response from "../../../utils/response.js";
import { PERSON_TRACKING_WITHOUT_FACE_AUTH } from "../../../constants/detectionTypes.js";

const TIMEZONE = "Asia/Kolkata";
const objectId = Joi.string().hex().length(24);
const trackingId = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}-\d+$/);
const utcTime = Joi.date().iso();
const snapshotPath = /^\/oracle\/uploads\/(?!\.{1,2}(?:\/|$))(?!.*\/\.{1,2}(?:\/|$))[A-Za-z0-9._~/-]+$/;
const snapshotValue = Joi.string().allow("").max(1000).custom((value, helpers) => {
  if (snapshotPath.test(value)) return value;
  if (/^https?:\/\//i.test(value)) {
    try {
      new URL(value);
      return value;
    } catch { /* fall through to the same contract error */ }
  }
  return helpers.error("string.snapshotReference");
}).messages({ "string.snapshotReference": "{{#label}} must be an empty value, an /oracle/uploads path, or an HTTP(S) URL" });
const visitSchema = Joi.object({
  visitId: Joi.string().guid().required(),
  seq: Joi.number().integer().min(1).required(),
  adminId: objectId.required(),
  personId: trackingId.required(),
  personLabel: Joi.string().trim().max(100).required(),
  cameraId: objectId.required(),
  cameraName: Joi.string().trim().max(200).required(),
  nvrId: objectId.required(),
  start: utcTime.required(),
  end: utcTime.min(Joi.ref("start")).required(),
  status: Joi.string().valid("open", "closed", "cancelled").required(),
  matchType: Joi.string().valid("new", "same_camera", "other_camera", "same_spot").required(),
  cameFromCameraId: objectId.allow("").required(),
  cameFromCameraName: Joi.string().max(200).allow("").required(),
  matchScore: Joi.number().min(0).max(1).required(),
  snapshotUrl: snapshotValue.required(),
  detectionName: Joi.string().valid(PERSON_TRACKING_WITHOUT_FACE_AUTH),
});

const dateField = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).required();
const visitFilters = {
  date: dateField,
  cameraId: objectId,
  cameraIds: Joi.string().pattern(/^[a-f0-9]{24}(,[a-f0-9]{24})*$/i),
  nvrIds: Joi.string().pattern(/^[a-f0-9]{24}(,[a-f0-9]{24})*$/i),
  live: Joi.boolean().default(false),
};
const peopleQuery = Joi.object({
  ...visitFilters,
  startDate: dateField.optional(),
  search: Joi.string().trim().max(100).allow("").default(""),
  skip: Joi.number().integer().min(0).default(0),
  limit: Joi.number().integer().min(1).max(100).default(25),
});
const personQuery = Joi.object(visitFilters);

const validDate = date => moment(date, "YYYY-MM-DD", true).isValid();
const oid = id => new mongoose.Types.ObjectId(id);
const formatTime = time => moment(time).tz(TIMEZONE).format();
const dayInIst = date => moment.tz(date, "YYYY-MM-DD", TIMEZONE);
// Movement History reads go straight to the driver collection, skipping the
// Mongoose model layer that hung these reads on prod. Filters are already cast.
const trackedVisits = () => mongoose.connection.db.collection(PersonTrackingVisit.collection.collectionName);
const aggregateVisits = (pipeline, options = {}) => trackedVisits()
  .aggregate(pipeline, { ...options, maxTimeMS: MOVEMENT_READ_MAX_MS }).toArray();

export async function saveTrackedVisit(req, res, next) {
  try {
    if (req.verified?.userData?.service !== "python-backend") {
      return res.status(403).json({ success: false, message: "An AI service token is required" });
    }
    const { value, error } = visitSchema.validate(req.body);
    if (error) return res.status(400).json({ success: false, message: error.message });
    const { visitId, seq, adminId, personId, cameraId, nvrId, start, snapshotUrl, ...latest } = value;
    const trackingDate = personId.slice(0, 10);
    if (!validDate(trackingDate)) return res.status(400).json({ success: false, message: "personId must contain a valid day" });
    if (start > dayInIst(trackingDate).endOf("day").toDate() || latest.end < dayInIst(trackingDate).startOf("day").toDate()) {
      return res.status(400).json({ success: false, message: "Visit timestamps must overlap the personId day in IST" });
    }
    const owner = await Admin.findById(adminId).select("user_id").lean();
    if (!owner || !await Channel.exists({ _id: cameraId, nvrId, userId: String(owner.user_id) }).setOptions({ includeInactive: true })) {
      return res.status(400).json({ success: false, message: "The camera and NVR must belong to this admin" });
    }
    const filter = { adminId, visitId, personId, cameraId, nvrId, seq: { $lt: seq }, status: { $ne: "deleted" } };
    const update = {
      $set: { seq, ...latest, ...(snapshotUrl && { snapshotUrl, snapshotAt: latest.end }) },
      $setOnInsert: { trackingDate, start },
    };
    try {
      await PersonTrackingVisit.updateOne(filter, update, { upsert: true });
    } catch (error) {
      if (error?.code !== 11000) throw error;
      // The unique visit key serializes concurrent inserts and rejects stale retries.
      await PersonTrackingVisit.updateOne(filter, update);
    }
    return res.status(200).json({ success: true });
  } catch (error) {
    return next(error);
  }
}

function scopeFor(access, date, { cameraId, cameraIds: selectedCameras, nvrIds, live } = {}) {
  const requested = cameraId ? [cameraId] : selectedCameras?.split(",");
  const cameraIds = requested
    ? requested.filter(id => !access.cameraIds || access.cameraIds.includes(id))
    : access.cameraIds;
  // Plain if statements: the obfuscated prod build evaluated both sides of
  // `cameraIds && { ...cameraIds.map() }`, so an admin (cameraIds null) crashed here.
  const scope = {
    adminId: oid(access.adminId),
    trackingDate: date,
    status: { $nin: ["cancelled", "deleted"] },
  };
  if (Array.isArray(cameraIds)) scope.cameraId = { $in: cameraIds.map(oid) };
  if (nvrIds) scope.nvrId = { $in: nvrIds.split(",").map(oid) };
  if (live) {
    scope.status = "open";
    scope.updatedAt = { $gte: new Date(Date.now() - STALE_MS) };
  }
  return scope;
}

export async function getTrackedPeople(req, res, next) {
  let watch;
  try {
    const { value, error } = peopleQuery.validate(req.query);
    if (error || !validDate(value.date)) return res.status(400).json(Response.userFailResp(error?.message || "Invalid tracking date"));
    watch = watchMovementRead("people");
    const access = await getMovementHistoryAccess(req);
    if (access.error) return res.status(403).json(Response.accessDeniedResp(access.error));
    const { date, startDate = date, cameraId, live, skip, limit, search } = value;
    if (!validDate(startDate) || startDate > date || dayInIst(date).diff(dayInIst(startDate), "days") > 90) {
      return res.status(400).json(Response.userFailResp("Invalid tracking date range"));
    }
    const searchPattern = search ? new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") : null;
    const trackingDays = startDate === date ? date : { $gte: startDate, $lte: date };
    const scope = { ...scopeFor(access, date), trackingDate: trackingDays };
    const match = { ...scopeFor(access, date, value), trackingDate: trackingDays };
    const firstDay = dayInIst(startDate).startOf("day");
    const branches = [];
    for (const day = firstDay.clone(); day.format("YYYY-MM-DD") <= date; day.add(1, "day")) {
      branches.push({ case: { $eq: ["$trackingDate", day.format("YYYY-MM-DD")] }, then: day.toDate() });
    }
    const visitDayStart = branches.length === 1
      ? firstDay.toDate()
      : { $switch: { branches, default: firstDay.toDate() } };
    const clipVisit = { $set: {
      originalEnd: "$end",
      start: { $max: ["$start", visitDayStart] },
      end: { $min: ["$end", { $add: [visitDayStart, 86_399_999] }] },
    } };
    watch.setPhase("tracked people and camera totals");
    const [cameraRows, [grouped]] = await Promise.all([
      aggregateVisits([
        { $match: scope },
        { $group: {
          _id: "$cameraId",
          latest: { $max: { end: "$end", visitKey: "$_id", cameraName: "$cameraName", nvrId: "$nvrId" } },
        } },
        { $project: { cameraName: "$latest.cameraName", nvrId: "$latest.nvrId" } },
      ], { allowDiskUse: true }),
      aggregateVisits([
        { $match: match },
        clipVisit,
        // Sum visits per camera before assembling each person's camera totals.
        { $group: {
          _id: { personId: "$personId", cameraId: "$cameraId" },
          // Compare snapshot timestamp, visit end, then visit ID in that order.
          latest: { $max: {
            snapshotAt: { $ifNull: ["$snapshotAt", null] },
            originalEnd: "$originalEnd", visitKey: "$_id",
            personLabel: "$personLabel", snapshotUrl: "$snapshotUrl",
          } },
          firstSeen: { $min: "$start" },
          lastSeen: { $max: "$end" },
          firstVisit: { $min: { start: "$start", end: "$end", visitId: "$visitId", cameraId: "$cameraId", cameraName: "$cameraName" } },
          lastVisit: { $max: { end: "$end", start: "$start", visitId: "$visitId", cameraId: "$cameraId", cameraName: "$cameraName" } },
          isLive: { $max: { $cond: [{ $and: [{ $eq: ["$status", "open"] }, { $gte: ["$updatedAt", new Date(Date.now() - STALE_MS)] }] }, 1, 0] } },
          durationMs: { $sum: { $subtract: ["$end", "$start"] } },
          visitCount: { $sum: 1 },
        } },
        { $group: {
          _id: "$_id.personId",
          latest: { $max: "$latest" },
          firstSeen: { $min: "$firstSeen" },
          lastSeen: { $max: "$lastSeen" },
          firstVisit: { $min: "$firstVisit" },
          lastVisit: { $max: "$lastVisit" },
          cameraCount: { $sum: 1 },
          isLive: { $max: "$isLive" },
          durationMs: { $sum: "$durationMs" },
          visitCount: { $sum: "$visitCount" },
          cameraActivity: { $push: { id: "$_id.cameraId", durationMs: "$durationMs" } },
        } },
        { $set: { personLabel: "$latest.personLabel", snapshotUrl: "$latest.snapshotUrl" } },
        { $unset: "latest" },
        ...(searchPattern ? [{ $match: { $or: [{ _id: searchPattern }, { personLabel: searchPattern }] } }] : []),
        { $facet: {
          people: [
            { $project: { cameraActivity: 0 } },
            { $sort: { lastSeen: -1, _id: 1 } },
            { $skip: skip },
            { $limit: limit },
          ],
          metrics: [{ $group: { _id: null, total: { $sum: 1 }, visits: { $sum: "$visitCount" }, trackedMs: { $sum: "$durationMs" }, livePeople: { $sum: "$isLive" } } }],
          cameraMetrics: [
            { $unwind: "$cameraActivity" },
            { $group: { _id: "$cameraActivity.id", durationMs: { $sum: "$cameraActivity.durationMs" } } },
            { $group: {
              _id: null,
              count: { $sum: 1 },
              busiest: { $min: { rank: { $multiply: ["$durationMs", -1] }, _id: "$_id", durationMs: "$durationMs" } },
            } },
          ],
        } },
      ], { allowDiskUse: true }),
    ]);
    const rows = grouped?.people || [];
    const pagePeople = { $in: rows.map(row => row._id) };
    const nvrIds = [...new Set(cameraRows.map(row => String(row.nvrId)).filter(mongoose.isValidObjectId))];
    // Resolve per-person details only for the requested page.
    watch.setPhase("camera names, live visits and snapshots");
    const [names, nvrs, liveRows, snapshots] = await Promise.all([
      movementCameraNames(cameraRows.map(row => row._id), access.userId),
      access.userId && nvrIds.length
        ? NVR.find({ _id: { $in: nvrIds }, userId: String(access.userId) }).select("nvrName").maxTimeMS(MOVEMENT_READ_MAX_MS).lean()
        : [],
      // Keep the exact active visit beside each person so the list and card
      // views can take the user to the camera that is live right now.
      rows.length ? aggregateVisits([
        { $match: { ...scopeFor(access, date, { ...value, live: true }), personId: pagePeople } },
        { $sort: { updatedAt: -1, start: -1, end: -1 } },
        { $group: {
          _id: "$personId",
          cameraId: { $first: "$cameraId" },
          cameraName: { $first: "$cameraName" },
          start: { $first: "$start" },
        } },
      ]) : [],
      // A photo may come from a visit excluded by the active filters.
      !access.cameraIds && rows.length && (cameraId || value.cameraIds || value.nvrIds || live)
        ? aggregateVisits([
          { $match: { ...scope, personId: pagePeople, snapshotUrl: { $gt: "" } } },
          { $sort: { snapshotAt: -1, end: -1 } },
          { $group: { _id: "$personId", snapshotUrl: { $first: "$snapshotUrl" } } },
        ])
        : rows,
    ]);
    const nvrNames = new Map(nvrs.map(nvr => [String(nvr._id), nvr.nvrName]));
    const cameras = cameraRows.map(row => ({
      cameraId: String(row._id),
      cameraName: names[String(row._id)] || row.cameraName || String(row._id),
      nvrId: row.nvrId ? String(row.nvrId) : "",
      nvrName: nvrNames.get(String(row.nvrId)) || "",
    }))
      .sort((a, b) => a.cameraName.localeCompare(b.cameraName));
    const pictures = new Map(snapshots.map(row => [row._id, row.snapshotUrl]));
    const liveByPerson = new Map(liveRows.map(row => [String(row._id), row]));
    const metrics = grouped?.metrics?.[0];
    const cameraMetrics = grouped?.cameraMetrics?.[0];
    const busiest = cameraMetrics?.busiest;
    return res.status(200).json(Response.userSuccessResp("Tracked people fetched", {
      date, timezone: TIMEZONE, cameras, total: metrics?.total || 0,
      metrics: {
        visits: metrics?.visits || 0,
        trackedSec: Math.round((metrics?.trackedMs || 0) / 1000),
        livePeople: metrics?.livePeople || 0,
        camerasVisited: cameraMetrics?.count || 0,
        busiestCamera: busiest ? {
          name: cameras.find(camera => camera.cameraId === String(busiest._id))?.cameraName || "Camera unavailable",
          durationSec: Math.round(busiest.durationMs / 1000),
        } : null,
      },
      people: rows.map(row => {
        const liveVisit = liveByPerson.get(String(row._id));
        return {
          personId: row._id,
          trackingDate: row._id.slice(0, 10),
          personLabel: row.personLabel,
          snapshotUrl: access.cameraIds ? "" : pictures.get(row._id) || "",
          firstSeen: formatTime(row.firstSeen),
          lastSeen: formatTime(row.lastSeen),
          firstSeenCameraName: names[String(row.firstVisit?.cameraId)] || row.firstVisit?.cameraName || "",
          lastSeenCameraName: names[String(row.lastVisit?.cameraId)] || row.lastVisit?.cameraName || "",
          cameraCount: row.cameraCount,
          totalTrackedSec: Math.round(row.durationMs / 1000),
          isLive: Boolean(row.isLive) || Boolean(liveVisit),
          liveCameraId: liveVisit ? String(liveVisit.cameraId) : "",
          liveCameraName: liveVisit?.cameraName || "",
          liveStartedAt: liveVisit ? formatTime(liveVisit.start) : "",
        };
      }),
    }));
  } catch (error) {
    return next(error);
  } finally {
    watch?.stop();
  }
}

export async function getTrackedPerson(req, res, next) {
  try {
    const { value, error } = personQuery.validate(req.query);
    const { date } = value || {};
    const { personId } = req.params;
    if (error || !validDate(date) || trackingId.validate(personId).error || !personId?.startsWith(date + "-")) {
      return res.status(400).json(Response.userFailResp("A tracking ID for the selected day is required"));
    }
    const access = await getMovementHistoryAccess(req);
    if (access.error) return res.status(403).json(Response.accessDeniedResp(access.error));
    const visits = await trackedVisits().find({ ...scopeFor(access, date, value), personId })
      .sort({ start: 1, visitId: 1 }).maxTimeMS(MOVEMENT_READ_MAX_MS).toArray();
    if (!visits.length) return res.status(404).json(Response.userFailResp("Tracked person not found"));
    const maySeeCamera = id => !access.cameraIds || access.cameraIds.includes(String(id));
    const cameraIds = visits.flatMap(visit => [
      visit.cameraId,
      ...(visit.cameFromCameraId && maySeeCamera(visit.cameFromCameraId) ? [visit.cameFromCameraId] : []),
    ]);
    const nvrIds = [...new Set(visits.map(visit => String(visit.nvrId)).filter(mongoose.isValidObjectId))];
    const [names, nvrs, latestSnapshot] = await Promise.all([
      movementCameraNames(cameraIds, access.userId),
      access.userId && nvrIds.length
        ? NVR.find({ _id: { $in: nvrIds }, userId: String(access.userId) }).select("nvrName").maxTimeMS(MOVEMENT_READ_MAX_MS).lean()
        : [],
      !access.cameraIds
        ? trackedVisits().findOne({ ...scopeFor(access, date), personId, snapshotUrl: { $gt: "" } },
          { sort: { snapshotAt: -1, end: -1 }, projection: { snapshotUrl: 1 }, maxTimeMS: MOVEMENT_READ_MAX_MS })
        : null,
    ]);
    const nvrNames = new Map(nvrs.map(nvr => [String(nvr._id), nvr.nvrName]));
    const now = new Date();
    const visibleVisits = visits.map(visit => visit.status === "open" && now - visit.updatedAt >= STALE_MS
      ? { ...visit, status: "closed" } : visit);
    const summary = summarizeDay({ visits: visibleVisits, names, date, tz: TIMEZONE, now });
    return res.status(200).json(Response.userSuccessResp("Tracked person fetched", {
      personId, personLabel: visits.at(-1).personLabel, date, timezone: TIMEZONE,
      snapshotUrl: latestSnapshot?.snapshotUrl || "",
      ...summary,
      visits: summary.visits.map((row, index) => {
        const visit = visits[index];
        const cameFrom = visit.matchType === "other_camera" && visit.cameFromCameraId && maySeeCamera(visit.cameFromCameraId);
        return {
          ...row,
          snapshotUrl: access.cameraIds ? "" : visit.snapshotUrl || "",
          personLabel: visit.personLabel,
          nvrName: nvrNames.get(String(visit.nvrId)) || "",
          matchType: visit.matchType, matchScore: visit.matchScore,
          cameFromCameraId: cameFrom ? visit.cameFromCameraId : "",
          cameFromCameraName: cameFrom ? names[visit.cameFromCameraId] || visit.cameFromCameraName : "",
        };
      }),
    }));
  } catch (error) {
    return next(error);
  }
}
