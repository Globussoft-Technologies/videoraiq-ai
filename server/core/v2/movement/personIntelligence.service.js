import axios from "axios";
import { PERSON_INTELLIGENCE } from "../../../constants/detectionTypes.js";
import Joi from "joi";
import moment from "moment-timezone";
import Admin from "../admin/admin.model.js";
import AuthorizedUsers from "../authorizedUsers/authorizedUsers.model.js";
import Channel from "../channels/channels.model.js";
import NVR from "../NVR/nvr.model.js";
import { resolveAdminEndpoints } from "../../../utils/adminEndpoints.js";
import { aiAuthHeaders } from "../../../utils/aiAuthHeaders.js";
import { getMovementHistoryAccess, movementCameraNames, summarizeDay } from "./movement.service.js";
import { IntelligenceDeletion, IntelligenceMerge, IntelligenceVisit } from "./personIntelligence.model.js";
import { PersonIntelligenceIncident } from "../../v1/incidents/incidents.model.js";

const id = Joi.string().hex().length(24).lowercase();
const personId = Joi.alternatives().try(id, Joi.string().pattern(/^P-\d{4,}$/).max(64));
const personType = Joi.string().valid("registered", "unknown");
const name = Joi.string().trim().max(200);
const uuid = Joi.string().guid().lowercase();
const imageUrl = Joi.string().uri({ scheme: ["http", "https"] }).max(4096).allow("");
const day = Joi.string().custom((value, helpers) => moment(value, "YYYY-MM-DD", true).isValid()
  ? value : helpers.error("any.invalid"));
const maxPhotoBytes = 8 * 1024 * 1024;
const visitSchema = Joi.object({
  adminId: id.required(), visitId: uuid.required(), seq: Joi.number().integer().positive().required(),
  userId: personId.required(), personName: name.required(), personType: personType.required(),
  cameraId: id.required(), cameraName: name.required(), nvrId: id.required(),
  start: Joi.date().iso().required(), end: Joi.date().iso().min(Joi.ref("start")).required(),
  status: Joi.string().valid("open", "closed", "cancelled").required(),
  source: Joi.string().valid("FACE", "BODY").required(), score: Joi.number().min(0).max(1).required(),
  images: Joi.object({ face: imageUrl, person: imageUrl, frame: imageUrl }),
  // DS tags every visit with its detector (always "personTrackingIntelligence"); optional for older workers.
  detectionName: Joi.string().trim().max(100),
}).required();
const mergeSchema = Joi.object({
  adminId: id.required(), mergeId: uuid.required(), fromUserId: personId.required(),
  toUserId: personId.invalid(Joi.ref("fromUserId")).required(),
  toPersonName: name.required(), toPersonType: personType.required(),
  reason: Joi.string().valid("same_person", "registered").required(), at: Joi.date().iso().required(),
}).required();
const searchSchema = Joi.object({
  image: Joi.string().required(), box: Joi.array().items(Joi.number().integer().min(0)).length(4),
  from: day, to: day,
}).required();
const listSchema = Joi.object({ tz: Joi.string().required(), from: day, to: day, userId: personId });
const fail = (res, status, message) => res.status(status).json({ success: false, message });

function workerAllowed(req, adminId) {
  const token = req.verified?.userData;
  return token?.service === "python-backend"
    ? !token.adminId || String(token.adminId) === adminId
    : canDelete(req) && String(token.adminId) === adminId;
}

async function aliasesFor(adminId) {
  const merges = await IntelligenceMerge.find({ adminId }).lean();
  return new Map(merges.map(merge => [merge.fromUserId, merge]));
}

function identityFor(userId, aliases) {
  let identity = { userId };
  const seen = new Set();
  while (aliases.has(identity.userId) && !seen.has(identity.userId)) {
    seen.add(identity.userId);
    const { toUserId, toPersonName, toPersonType } = aliases.get(identity.userId);
    identity = { userId: toUserId, personName: toPersonName, personType: toPersonType };
  }
  // Simultaneous contradictory events can form a cycle. Use a common ID for every entry into it.
  if (seen.has(identity.userId)) {
    const cycle = [...seen].slice([...seen].indexOf(identity.userId)).sort();
    const root = cycle[0];
    const edge = cycle.map(key => aliases.get(key)).find(merge => merge.toUserId === root);
    return { userId: root, personName: edge.toPersonName, personType: edge.toPersonType };
  }
  return identity;
}

function idsFor(userId, aliases) {
  const root = identityFor(userId, aliases).userId;
  return [root, ...[...aliases.keys()].filter(key => key !== root && identityFor(key, aliases).userId === root)];
}

async function deletedVisit(adminId, userId, start) {
  return IntelligenceDeletion.exists({ adminId, userId, at: { $gte: start } });
}

// Mirror a stored visit into the Incident Center so it has its own Person Intelligence filter.
// Built from the saved visit, so it always carries the newest photos. Written straight to the
// model rather than through incident creation, so it is a record and never sends alerts.
async function syncVisitIncident(adminId, visitId, ownerUserId) {
  const visit = await IntelligenceVisit.findOne({ adminId, visitId }).lean();
  if (!visit || ["cancelled", "deleted"].includes(visit.status)) {
    await PersonIntelligenceIncident.deleteOne({ adminId, visitId });
    return;
  }
  const images = visit.images || {};
  const update = { $set: {
    timeOfIncident: visit.start, playBackTime: visit.start, visitEnd: visit.end,
    Image: images.frame || images.person || images.face || null, images,
    cameraId: String(visit.cameraId), channelId: visit.cameraId, nvrId: visit.nvrId, userId: String(ownerUserId),
    severity: "info", incidentName: "Person Intelligence", description: `${visit.personName} seen`,
    personId: visit.userId, personName: visit.personName, personType: visit.personType,
    source: visit.source, detectionName: visit.detectionName,
  } };
  try {
    await PersonIntelligenceIncident.updateOne({ adminId, visitId }, update, { upsert: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
    await PersonIntelligenceIncident.updateOne({ adminId, visitId }, update);
  }
  // Deletion may have raced with the incident upsert after the visit was read.
  if (await IntelligenceVisit.exists({ adminId, visitId, status: "deleted" })) {
    await PersonIntelligenceIncident.deleteOne({ adminId, visitId });
  }
}

// Visits retain the identity received at their highest sequence. Resolving the alias
// when reading makes the move atomic across history and applies it to late deliveries.
export async function saveIntelligenceVisit(req, res, next) {
  try {
    const { value, error } = visitSchema.validate(req.body);
    if (error) return fail(res, 400, error.message);
    const { adminId, visitId, seq, cameraId, nvrId, images = {}, ...latest } = value;
    if (!workerAllowed(req, adminId)) return fail(res, 403, "An AI service token is required");
    const owner = await Admin.findById(adminId).select("user_id").lean();
    if (!owner || !await Channel.exists({ _id: cameraId, nvrId, userId: String(owner.user_id) }).setOptions({ includeInactive: true })) {
      return fail(res, 400, "The camera and NVR must belong to this admin");
    }

    if (await deletedVisit(adminId, latest.userId, latest.start)) return res.json({ success: true });
    const filter = { adminId, visitId, seq: { $lt: seq }, status: { $ne: "deleted" } };
    // Photos arrive in a later message (higher seq) than the first one. Only non-empty URLs are written,
    // so a newer message's photos replace older ones while an empty "" (e.g. no face seen) never erases one.
    const photos = Object.fromEntries(Object.entries(images).filter(([, url]) => url).map(([key, url]) => [`images.${key}`, url]));
    const update = { $set: { seq, cameraId, nvrId, ...latest, ...photos } };
    try {
      await IntelligenceVisit.updateOne(filter, update, { upsert: true });
    } catch (error) {
      if (error.code !== 11000) throw error;
      await IntelligenceVisit.updateOne(filter, update);
    }
    if (await deletedVisit(adminId, latest.userId, latest.start)) {
      await IntelligenceVisit.deleteOne({ adminId, visitId, seq, userId: latest.userId });
    }
    await syncVisitIncident(adminId, visitId, owner.user_id);
    return res.json({ success: true });
  } catch (error) {
    return next(error);
  }
}

export async function saveIntelligenceMerge(req, res, next) {
  try {
    const { value, error } = mergeSchema.validate(req.body);
    if (error) return fail(res, 400, error.message);
    if (!workerAllowed(req, value.adminId)) return fail(res, 403, "An AI service token is required");
    if (await IntelligenceMerge.exists({ adminId: value.adminId, mergeId: value.mergeId })) {
      return res.json({ success: true });
    }
    const aliases = await aliasesFor(value.adminId);
    if (identityFor(value.toUserId, aliases).userId === value.fromUserId) {
      return fail(res, 409, "Merge would create an identity cycle");
    }
    try {
      await IntelligenceMerge.create(value);
    } catch (error) {
      if (error.code !== 11000) throw error;
      const previous = await IntelligenceMerge.findOne({
        adminId: value.adminId,
        $or: [{ mergeId: value.mergeId }, { fromUserId: value.fromUserId }],
      }).lean();
      if (previous?.mergeId !== value.mergeId &&
          identityFor(previous?.toUserId, aliases).userId !== identityFor(value.toUserId, aliases).userId) {
        return fail(res, 409, "This identity has already been merged");
      }
    }
    return res.json({ success: true });
  } catch (error) {
    return next(error);
  }
}

function visitScope(access) {
  return {
    adminId: access.adminId, status: { $nin: ["cancelled", "deleted"] },
    ...(access.cameraIds && { cameraId: { $in: access.cameraIds } }),
  };
}

export async function listIntelligenceVisits(req, res, next) {
  try {
    const { value, error } = listSchema.validate(req.query);
    if (error || !moment.tz.zone(value?.tz) || (value.from && value.to && value.from > value.to)) {
      return fail(res, 400, error?.message || "Invalid timezone or date range");
    }
    const access = await getMovementHistoryAccess(req, PERSON_INTELLIGENCE);
    if (access.error) return fail(res, 403, access.error);

    const { from, to, tz, userId } = value;
    const aliases = await aliasesFor(access.adminId);
    const match = visitScope(access);
    if (userId) match.userId = { $in: idsFor(userId, aliases) };
    if (from) match.end = { $gte: moment.tz(from, "YYYY-MM-DD", tz).startOf("day").toDate() };
    if (to) match.start = { $lt: moment.tz(to, "YYYY-MM-DD", tz).add(1, "day").startOf("day").toDate() };
    const rawVisits = await IntelligenceVisit.find(match).sort({ start: 1, visitId: 1 }).lean();
    const visits = rawVisits.map(visit => ({ ...visit, ...identityFor(visit.userId, aliases) }));
    const registered = [...new Set(visits.filter(visit => visit.personType === "registered" && /^[a-f\d]{24}$/i.test(visit.userId)).map(visit => visit.userId))];
    const [names, profiles, nvrs] = await Promise.all([
      movementCameraNames(visits.map(visit => visit.cameraId), access.userId),
      AuthorizedUsers.find({ adminId: access.adminId, _id: { $in: registered } }).select("firstName lastName profilePics").lean(),
      NVR.find({ userId: String(access.userId), _id: { $in: [...new Set(visits.map(visit => String(visit.nvrId)))] } }).select("nvrName").lean(),
    ]);
    const profileById = new Map(profiles.map(profile => [String(profile._id), profile]));
    const nvrNames = new Map(nvrs.map(nvr => [String(nvr._id), nvr.nvrName]));
    const summary = summarizeDay({ visits, names, tz, date: moment.tz(tz).format("YYYY-MM-DD"), allTime: true });
    summary.visits = summary.visits.map((row, index) => {
      const visit = visits[index];
      const profile = profileById.get(visit.userId);
      const profileName = [profile?.firstName, profile?.lastName].filter(Boolean).join(" ");
      return {
        ...row, employeeId: visit.userId, personType: visit.personType,
        employeeName: visit.personType === "unknown" ? visit.userId : profileName || visit.personName,
        employeeProfilePhoto: profile?.profilePics?.find(Boolean),
        nvrId: String(visit.nvrId), nvrName: nvrNames.get(String(visit.nvrId)),
      };
    });
    return res.json({ ...summary, canDelete: canDelete(req) });
  } catch (error) {
    return next(error);
  }
}

async function callObjectApi(adminId, action, body) {
  const { detectionUrl } = await resolveAdminEndpoints(adminId);
  return axios.post(`${detectionUrl}/person-intelligence/${action}`, { admin_id: adminId, ...body }, {
    headers: aiAuthHeaders(), timeout: 15000, validateStatus: () => true,
  });
}

export async function searchIntelligence(req, res, next) {
  try {
    const access = await getMovementHistoryAccess(req, PERSON_INTELLIGENCE);
    if (access.error) return fail(res, 403, access.error);
    const { value, error } = searchSchema.validate(req.body);
    if (error || (value.from && value.to && value.from > value.to) ||
        (value.box && (value.box[0] >= value.box[2] || value.box[1] >= value.box[3]))) {
      return fail(res, 400, error?.message || "Invalid photo search bounds");
    }
    const base64 = value.image.replace(/^data:image\/(?:jpeg|png);base64,/i, "");
    if (Buffer.byteLength(base64, "base64") > maxPhotoBytes) return fail(res, 413, "Photo exceeds 8 MB");
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length % 4 === 1) return fail(res, 400, "Image is not readable");

    const { data, status } = await callObjectApi(access.adminId, "search", value);
    if ([400, 413, 503].includes(status)) return fail(res, status, "Photo search could not be completed");
    if (status !== 200 || !["found", "not_found", "no_person_in_image", "choose_person"].includes(data?.status)) {
      return fail(res, 502, "Photo search returned an invalid response");
    }
    if (data.status === "choose_person") {
      const boxes = data.people;
      if (!Array.isArray(boxes) || !boxes.length || boxes.some(person => searchSchema.extract("box").required().validate(person?.box).error)) {
        return fail(res, 502, "Photo search returned invalid person boxes");
      }
    }
    if (data.status !== "found") return res.json(data);
    if (personId.validate(data.person?.userId).error || !data.person?.userId ||
        !["face", "appearance"].includes(data.person.matchedBy) || !Array.isArray(data.visits)) {
      return fail(res, 502, "Photo search returned an invalid match");
    }
    const aliases = await aliasesFor(access.adminId);
    const person = { ...data.person, ...identityFor(data.person.userId, aliases) };
    const match = { ...visitScope(access), userId: { $in: idsFor(person.userId, aliases) } };
    const matchedIds = data.visits.map(visit => visit?.visitId).filter(id => id && !uuid.validate(id).error);
    const matchingRows = await IntelligenceVisit.find({ ...match, visitId: { $in: matchedIds } })
      .select("visitId").lean();
    const visibleIds = new Set(matchingRows.map(visit => visit.visitId));
    if (access.cameraIds && (person.matchedBy === "appearance" ? !visibleIds.size : !await IntelligenceVisit.exists(match))) {
      return res.json({ status: "not_found" });
    }
    return res.json({ status: "found", person, visits: data.visits.filter(visit => visibleIds.has(visit?.visitId)) });
  } catch (error) {
    if (axios.isAxiosError(error)) return fail(res, 503, "Photo search is temporarily unavailable");
    return next(error);
  }
}

function canDelete(req) {
  const token = req.verified?.userData;
  return Boolean(token?.adminId && !token.memberId && !token.registrationLinkId && (!token.tokenType || token.tokenType === "browser-access") && !req.verified.apiKey);
}

export async function deleteIntelligencePerson(req, res, next) {
  try {
    if (!canDelete(req)) return fail(res, 403, "Only an admin can delete a person");
    const { value, error } = personId.required().validate(req.body?.userId);
    if (error) return fail(res, 400, error.message);
    const adminId = req.verified.userData.adminId;
    const aliases = await aliasesFor(adminId);
    const { userId } = identityFor(value, aliases);
    const at = new Date();
    const { data, status } = await callObjectApi(adminId, "delete", { user_id: userId });
    if (status !== 200 || data?.status !== "deleted") return fail(res, 502, "Could not delete the person from the detection service");
    const ids = idsFor(userId, await aliasesFor(adminId));
    // Remember the cutoff before removing the rows so queued visit events cannot restore them.
    await IntelligenceDeletion.bulkWrite(ids.map(id => ({
      updateOne: { filter: { adminId, userId: id }, update: { $max: { at } }, upsert: true },
    })));
    await IntelligenceVisit.deleteMany({ adminId, userId: { $in: ids }, start: { $lte: at } });
    await PersonIntelligenceIncident.deleteMany({ adminId, personId: { $in: ids }, timeOfIncident: { $lte: at } });
    return res.json(data);
  } catch (error) {
    if (axios.isAxiosError(error)) return fail(res, 503, "Deletion is temporarily unavailable");
    return next(error);
  }
}
