import Joi from "joi";
import mongoose from "mongoose";
import moment from "moment-timezone";
import PersonTrackingVisit from "./personTracking.model.js";
import { getMovementHistoryAccess, movementCameraNames, STALE_MS, summarizeDay } from "./movement.service.js";
import Admin from "../admin/admin.model.js";
import Channel from "../channels/channels.model.js";
import NVR from "../NVR/nvr.model.js";
import Response from "../../../utils/response.js";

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
});

const dateField = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).required();
const visitFilters = {
  date: dateField,
  cameraId: objectId,
  live: Joi.boolean().default(false),
};
const peopleQuery = Joi.object({
  ...visitFilters,
  skip: Joi.number().integer().min(0).default(0),
  limit: Joi.number().integer().min(1).max(100).default(25),
});
const personQuery = Joi.object(visitFilters);

const validDate = date => moment(date, "YYYY-MM-DD", true).isValid();
const oid = id => new mongoose.Types.ObjectId(id);
const formatTime = time => moment(time).tz(TIMEZONE).format();
const dayInIst = date => moment.tz(date, "YYYY-MM-DD", TIMEZONE);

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
    const filter = { adminId, visitId, personId, cameraId, nvrId, seq: { $lt: seq } };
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

function scopeFor(access, date, { cameraId, live } = {}) {
  const cameraIds = cameraId
    ? (!access.cameraIds || access.cameraIds.includes(cameraId) ? [cameraId] : [])
    : access.cameraIds;
  return {
    adminId: oid(access.adminId),
    trackingDate: date,
    status: { $ne: "cancelled" },
    ...(cameraIds && { cameraId: { $in: cameraIds.map(oid) } }),
    ...(live && { status: "open", updatedAt: { $gte: new Date(Date.now() - STALE_MS) } }),
  };
}

export async function getTrackedPeople(req, res, next) {
  try {
    const { value, error } = peopleQuery.validate(req.query);
    if (error || !validDate(value.date)) return res.status(400).json(Response.userFailResp(error?.message || "Invalid tracking date"));
    const access = await getMovementHistoryAccess(req);
    if (access.error) return res.status(403).json(Response.accessDeniedResp(access.error));
    const { date, cameraId, live, skip, limit } = value;
    const scope = scopeFor(access, date);
    const dayStart = dayInIst(date).startOf("day").toDate();
    const dayEnd = dayInIst(date).endOf("day").toDate();
    const match = scopeFor(access, date, { cameraId, live });
    const [cameraRows, [grouped]] = await Promise.all([
      PersonTrackingVisit.aggregate([{ $match: scope }, { $sort: { end: -1 } }, {
        $group: { _id: "$cameraId", cameraName: { $first: "$cameraName" } },
      }]),
      PersonTrackingVisit.aggregate([
        { $match: match },
        { $sort: { snapshotAt: -1, end: -1 } },
        { $set: { start: { $max: ["$start", dayStart] }, end: { $min: ["$end", dayEnd] } } },
        { $group: {
          _id: "$personId",
          personLabel: { $first: "$personLabel" },
          snapshotUrl: { $first: "$snapshotUrl" },
          firstSeen: { $min: "$start" },
          lastSeen: { $max: "$end" },
          cameras: { $addToSet: "$cameraId" },
          durationMs: { $sum: { $subtract: ["$end", "$start"] } },
        } },
        { $sort: { lastSeen: -1, _id: 1 } },
        { $facet: { people: [{ $skip: skip }, { $limit: limit }], count: [{ $count: "total" }] } },
      ]),
    ]);
    const names = await movementCameraNames(cameraRows.map(row => row._id), access.userId);
    const cameras = cameraRows.map(row => ({ cameraId: String(row._id), cameraName: names[String(row._id)] || row.cameraName }))
      .sort((a, b) => a.cameraName.localeCompare(b.cameraName));
    const rows = grouped?.people || [];
    // The AI usually sends the photo once per person/day. It may arrive on a
    // different camera or on a visit the current filter excludes.
    const snapshots = !access.cameraIds && rows.length && (cameraId || live)
      ? await PersonTrackingVisit.aggregate([
        { $match: { ...scope, personId: { $in: rows.map(row => row._id) }, snapshotUrl: { $gt: "" } } },
        { $sort: { snapshotAt: -1, end: -1 } },
        { $group: { _id: "$personId", snapshotUrl: { $first: "$snapshotUrl" } } },
      ])
      : rows;
    const pictures = new Map(snapshots.map(row => [row._id, row.snapshotUrl]));
    return res.status(200).json(Response.userSuccessResp("Tracked people fetched", {
      date, timezone: TIMEZONE, cameras, total: grouped?.count?.[0]?.total || 0,
      people: rows.map(row => ({
        personId: row._id, personLabel: row.personLabel, snapshotUrl: access.cameraIds ? "" : pictures.get(row._id) || "",
        firstSeen: formatTime(row.firstSeen), lastSeen: formatTime(row.lastSeen),
        cameraCount: row.cameras.length, totalTrackedSec: Math.round(row.durationMs / 1000),
      })),
    }));
  } catch (error) {
    return next(error);
  }
}

export async function getTrackedPerson(req, res, next) {
  try {
    const { value, error } = personQuery.validate(req.query);
    const { date, cameraId, live } = value || {};
    const { personId } = req.params;
    if (error || !validDate(date) || trackingId.validate(personId).error || !personId?.startsWith(date + "-")) {
      return res.status(400).json(Response.userFailResp("A tracking ID for the selected day is required"));
    }
    const access = await getMovementHistoryAccess(req);
    if (access.error) return res.status(403).json(Response.accessDeniedResp(access.error));
    const visits = await PersonTrackingVisit.find({ ...scopeFor(access, date, { cameraId, live }), personId })
      .sort({ start: 1, visitId: 1 }).lean();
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
        ? NVR.find({ _id: { $in: nvrIds }, userId: String(access.userId) }).select("nvrName").lean()
        : [],
      !access.cameraIds
        ? PersonTrackingVisit.findOne({ ...scopeFor(access, date), personId, snapshotUrl: { $gt: "" } })
          .sort({ snapshotAt: -1, end: -1 }).select("snapshotUrl").lean()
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
