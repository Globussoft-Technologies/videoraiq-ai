/**
 * Person Movement Tracking (core/v2/movement): the spec's test cases for
 * API 1 (POST /movement/visits), API 2 (GET /movement) and the auto-close job,
 * against an in-memory Mongo.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import mongoose from "mongoose";
import { randomUUID } from "crypto";
import { connectMongo, disconnectMongo, clearCollections } from "../dbSetup.js";
import { serviceCtx, payload } from "../../helpers/service.js";

const { saveVisit, getMovement, summarizeDay, closeStaleVisits, STALE_MS } = await import("../../../core/v2/movement/movement.service.js");
const { default: MovementVisit } = await import("../../../core/v2/movement/movement.model.js");
const { default: AuthorizedUsers } = await import("../../../core/v2/authorizedUsers/authorizedUsers.model.js");
const { default: Channel } = await import("../../../core/v2/channels/channels.model.js");
const { default: NVR } = await import("../../../core/v2/NVR/nvr.model.js");
const { default: Admin } = await import("../../../core/v2/admin/admin.model.js");
const { default: Allocation } = await import("../../../core/v2/clientConfig/clientDetectionAllocation.model.js");

const id = () => new mongoose.Types.ObjectId().toString();
const movementType = "personMovementSettings";
const adminId = id(), userId = id(), office = id(), entrance = id(), cafe = id(), nvrId = id();
const visitId = randomUUID();

beforeAll(async () => {
  await connectMongo();
  await MovementVisit.init(); // the unique visitId index drives the ignore logic
});
afterAll(disconnectMongo);
beforeEach(async () => {
  await clearCollections();
  await Admin.create({ _id: adminId, user_id: "movement-client", login: "movement-client", email: "movement@example.com" });
  await Allocation.create({ adminId, settingType: movementType, enabled: true, cameraAllocation: 2 });
  await AuthorizedUsers.create({ _id: userId, adminId, firstName: "Rahul", lastName: "K" });
});

const message = (overrides = {}) => ({
  visitId, seq: 1, adminId, userId, personName: "Rahul", cameraId: office, cameraName: "Office", nvrId,
  start: "2026-12-01T03:33:05Z", end: "2026-12-01T03:33:05Z", status: "open", source: "BODY", score: 0.91,
  ...overrides,
});
// The AI's service token carries no adminId.
async function send(body, ctx = {}) {
  const { req, res, next } = serviceCtx({ body, ...ctx });
  await saveVisit(req, res, next);
  expect(next.calls).toEqual([]); // no error escaped to the error handler
  return res;
}
const row = () => MovementVisit.findOne({ visitId }).lean();

describe("API 1: save visits", () => {
  it("creates, updates, ignores old/duplicate seq, closes, then ignores messages after close (cases 1-6, 9)", async () => {
    expect((await send(message())).statusCode).toBe(200); // 1: created
    expect((await row()).status).toBe("open");

    // 2: seq 2 updates end; start never changes even if a later message disagrees
    await send(message({ seq: 2, start: "2026-12-01T03:00:00Z", end: "2026-12-01T03:35:05Z" }));
    let r = await row();
    expect(r.seq).toBe(2);
    expect(r.start.toISOString()).toBe("2026-12-01T03:33:05.000Z");
    expect(r.end.toISOString()).toBe("2026-12-01T03:35:05.000Z");

    // 3 + 4: duplicate seq 2 and late seq 1 are ignored with 200
    expect((await send(message({ seq: 2, end: "2026-12-01T03:40:00Z" }))).statusCode).toBe(200);
    expect((await send(message({ seq: 1, end: "2026-12-01T03:41:00Z" }))).statusCode).toBe(200);
    expect((await row()).end.toISOString()).toBe("2026-12-01T03:35:05.000Z");

    // 5: closed
    await send(message({ seq: 3, status: "closed", end: "2026-12-01T07:10:03Z" }));
    r = await row();
    expect([r.status, r.closedBy]).toEqual(["closed", "ai"]);

    // 6: open after closed is ignored
    expect((await send(message({ seq: 4, status: "open", end: "2026-12-01T08:00:00Z" }))).statusCode).toBe(200);
    r = await row();
    expect([r.status, r.seq]).toEqual(["closed", 3]);
    expect(await MovementVisit.countDocuments()).toBe(1);
  });

  it("applies concurrent messages for one visit without duplicates", async () => {
    await Promise.all([send(message()), send(message({ seq: 2, end: "2026-12-01T03:35:05Z" })), send(message({ seq: 3, end: "2026-12-01T03:37:05Z" }))]);
    expect(await MovementVisit.countDocuments()).toBe(1);
    expect((await row()).seq).toBe(3); // the newest message wins whatever the arrival order
  });

  it("rejects invalid payloads with 400 and a reason (cases 7, 8)", async () => {
    for (const bad of [
      message({ start: "2026-12-01T03:33:05Z", end: "2026-12-01T03:00:00Z" }), // 7
      message({ status: "paused" }), // 8
      message({ source: "GAIT" }),
      message({ score: 1.5 }),
      message({ seq: 0 }),
      message({ visitId: "not-a-uuid" }),
      message({ extra: true }),
      message({ images: { face: "javascript:alert(1)" } }),
      message({ images: { thumb: "https://nas/x.jpg" } }),
      { ...message(), personName: undefined },
    ]) {
      const res = await send(bad);
      expect(res.statusCode).toBe(400);
      expect(res._body).toMatchObject({ success: false, message: expect.any(String) });
    }
    expect(await MovementVisit.countDocuments()).toBe(0);
  });

  it("keeps saved photos when a later message has none or an empty URL, replaces them with a newer one, and returns them", async () => {
    await send(message({ source: "FACE", start: "2026-12-01T03:33:05Z", end: "2026-12-01T03:33:05Z" })); // photos upload late
    await send(message({ seq: 2, end: "2026-12-01T03:34:00Z", images: { face: "https://nas/f1.jpg", person: "https://nas/p1.jpg", frame: "" } }));
    await send(message({ seq: 3, end: "2026-12-01T03:36:00Z", images: { face: "", person: "https://nas/p2.jpg", frame: "https://nas/fr2.jpg" } }));
    await send(message({ seq: 4, status: "closed", end: "2026-12-01T03:38:00Z" }));
    const images = { face: "https://nas/f1.jpg", person: "https://nas/p2.jpg", frame: "https://nas/fr2.jpg" };
    expect((await row()).images).toEqual(images);
    expect((await query()).body.data.visits.map((v) => v.images)).toEqual([images]);
  });

  it("accepts cancelled (case 10) and a user token only for its own admin", async () => {
    await send(message());
    expect((await send(message({ seq: 2, status: "cancelled" }))).statusCode).toBe(200);
    expect((await row()).status).toBe("cancelled");
    expect((await send(message({ visitId: randomUUID() }), { adminId: id() })).statusCode).toBe(403);
    expect((await send(message({ visitId: randomUUID() }), { adminId })).statusCode).toBe(200);
  });

  it("auto-closes open visits with no update for 10+ minutes (case 11)", async () => {
    await send(message());
    await send(message({ visitId: randomUUID() }));
    await MovementVisit.collection.updateOne({ visitId }, { $set: { updatedAt: new Date(Date.now() - STALE_MS - 60_000) } });
    expect(await closeStaleVisits()).toBe(1);
    const r = await row();
    expect([r.status, r.closedBy]).toEqual(["closed", "auto"]);
    expect(await MovementVisit.countDocuments({ status: "open" })).toBe(1);
  });
});

async function query(q, ctx = {}) {
  const { req, res, next } = serviceCtx({ adminId, query: { userId, date: "2026-12-01", tz: "Asia/Kolkata", ...q }, ...ctx });
  await getMovement(req, res, next);
  return { status: res.statusCode, body: payload(res) };
}
const stored = (cameraId, cameraName, start, end, extra = {}) => MovementVisit.create({
  visitId: randomUUID(), seq: 2, adminId, userId, personName: "Rahul", cameraId, cameraName, nvrId,
  start, end, status: "closed", source: "BODY", score: 0.9, ...extra,
});

describe("API 2: movement for one employee and day", () => {
  it("pages employees across the complete selected range with all of their matching visits", async () => {
    const secondUser = id();
    await AuthorizedUsers.create({ _id: secondUser, adminId, firstName: "Asha" });
    const older = await stored(office, "Office", "2026-12-01T04:00:00Z", "2026-12-01T05:00:00Z", { userId: secondUser });
    const spanning = await stored(cafe, "Cafe", "2026-11-30T18:00:00Z", "2026-11-30T19:00:00Z");
    const latest = await stored(office, "Office", "2026-12-02T06:00:00Z", "2026-12-02T07:00:00Z");
    const filters = { userId: undefined, groupBy: "employee", startDate: "2026-12-01", date: "2026-12-02", limit: "1" };
    const first = (await query(filters)).body.data;
    const second = (await query({ ...filters, skip: "1" })).body.data;
    expect(first.employeeIds).toEqual([userId]);
    expect(first.visits.map(row => row.visitId)).toEqual([spanning.visitId, latest.visitId]);
    expect(first.visits[0]).toMatchObject({ clippedStart: true, durationSec: 1800 });
    expect(first.pagination).toMatchObject({ totalCount: 2, totalVisits: 3, hasMore: true });
    expect(first.totalTrackedSec).toBe(9000);
    expect(second.employeeIds).toEqual([secondUser]);
    expect(second.visits.map(row => row.visitId)).toEqual([older.visitId]);
    expect(second.pagination.hasMore).toBe(false);

    const filtered = (await query({ ...filters, cameraIds: office, search: "asha" })).body.data;
    expect(filtered.employeeIds).toEqual([secondUser]);
    expect(filtered.pagination).toMatchObject({ totalCount: 1, totalVisits: 1 });
    expect(filtered.employeeCount).toBe(2);
    const identity = (await query({ ...filters, search: `${secondUser} Asha`, searchBy: "identity" })).body.data;
    expect(identity.employeeIds).toEqual([secondUser]);
    expect(filtered.cameraOptions.map(row => row.cameraId)).toEqual(expect.arrayContaining([office, cafe]));

    const member = {
      memberId: id(),
      permissionConfig: [{ permissionConfig: { logs: { movementLogs: { view: true } } } }],
      authorizedChannel: { channels: [cafe] },
    };
    const scoped = (await query({ ...filters, cameraIds: office }, member)).body.data;
    expect(scoped.pagination).toMatchObject({ totalCount: 0, totalVisits: 0 });
    expect(scoped.cameraOptions.map(row => row.cameraId)).toEqual([cafe]);
  });

  it("pages visits with stable ordering and keeps full-day totals", async () => {
    const employee = id();
    await AuthorizedUsers.create({ _id: employee, adminId, firstName: "Asha" });
    const first = await stored(office, "Office", "2026-11-30T18:00:00Z", "2026-11-30T19:00:00Z");
    const second = await stored(office, "Office", "2026-11-30T18:00:00Z", "2026-11-30T20:00:00Z", { userId: employee });
    await stored(cafe, "Cafe", "2026-12-01T04:00:00Z", "2026-12-01T05:00:00Z", { userId: id() });
    await stored(cafe, "Cafe", "2026-12-01T04:00:00Z", "2026-12-01T05:00:00Z", { status: "cancelled" });

    const firstPage = (await query({ userId: undefined, limit: "1" })).body.data;
    const secondPage = (await query({ userId: undefined, skip: "1", limit: "1" })).body.data;
    const emptyPage = (await query({ userId: undefined, skip: "2", limit: "1" })).body.data;
    expect(firstPage.visits.map(visit => visit.visitId)).toEqual([first.visitId]);
    expect(secondPage.visits.map(visit => visit.visitId)).toEqual([second.visitId]);
    expect(firstPage.pagination).toEqual({ skip: 0, limit: 1, totalCount: 2, hasMore: true });
    expect(secondPage.pagination).toEqual({ skip: 1, limit: 1, totalCount: 2, hasMore: false });
    expect(emptyPage.visits).toEqual([]);
    expect(firstPage.totalTrackedSec).toBe(7200);
    expect(emptyPage.timePerCamera).toEqual(firstPage.timePerCamera);
    expect((await query({ limit: "101" })).status).toBe(400);
  });

  it("matches identity against historical visit names only for employees without a profile name", async () => {
    const unnamedId = id();
    await AuthorizedUsers.create({ _id: unnamedId, adminId, firstName: " " });
    const matching = await stored(office, "Office", "2026-12-01T04:00:00Z", "2026-12-01T05:00:00Z", {
      userId: unnamedId, personName: "Legacy [Name]",
    });
    await stored(office, "Office", "2026-12-01T05:00:00Z", "2026-12-01T06:00:00Z", {
      userId: unnamedId, personName: "Different name",
    });
    await stored(office, "Office", "2026-12-01T06:00:00Z", "2026-12-01T07:00:00Z", { personName: "Legacy [Name]" });

    const filters = { userId: undefined, groupBy: "employee", searchBy: "identity", cameraIds: office };
    const result = (await query({ ...filters, search: "[name] Legacy" })).body.data;
    expect(result.employeeIds).toEqual([unnamedId]);
    expect(result.visits.map(row => row.visitId)).toEqual([matching.visitId]);
    expect(result.pagination).toMatchObject({ totalCount: 1, totalVisits: 1 });
    expect(result.employeeCount).toBe(2);
    expect(result.totalTrackedSec).toBe(10800);
    const byId = (await query({ ...filters, search: unnamedId.slice(0, 12) })).body.data;
    expect(byId.pagination.totalVisits).toBe(2);
  });

  it("shows visible employees by default and filters to one when selected", async () => {
    const secondUserId = id();
    await AuthorizedUsers.create({ _id: secondUserId, adminId, firstName: "Asha", lastName: "S" });
    await NVR.create({ _id: nvrId, userId: "movement-client", nvrName: "Main Recorder", brand: "hikvision", location: "Office" });
    await stored(office, "Office", "2026-12-01T04:00:00Z", "2026-12-01T05:00:00Z");
    await stored(cafe, "Cafeteria", "2026-12-01T06:00:00Z", "2026-12-01T06:30:00Z", {
      userId: secondUserId, personName: "Asha",
    });

    const all = await query({ userId: undefined });
    expect(all.status).toBe(200);
    expect(all.body.data.visits.map(visit => visit.employeeName)).toEqual(["Rahul K", "Asha S"]);
    expect(all.body.data.visits.map(visit => visit.nvrName)).toEqual(["Main Recorder", "Main Recorder"]);
    expect(all.body.data.currentLocation).toBeNull();
    expect((await query()).body.data.visits).toHaveLength(1);

    const member = {
      memberId: id(),
      permissionConfig: [{ permissionConfig: { logs: { movementLogs: { view: true } } } }],
      authorizedChannel: { channels: [office] },
    };
    expect((await query({ userId: undefined }, member)).body.data.visits.map(visit => visit.employeeName))
      .toEqual(["Rahul K"]);
    const paginated = (await query({ userId: undefined, limit: "1" }, member)).body.data;
    expect(paginated.pagination.totalCount).toBe(1);
    expect(paginated.visits.map(visit => visit.employeeName)).toEqual(["Rahul K"]);
  });
  it("follows the detection allocation even when an older module flag is present", async () => {
    await Admin.collection.updateOne({ _id: new mongoose.Types.ObjectId(adminId) },
      { $set: { "moduleConfig.movementTracking.movementHistory": false } });
    expect((await query()).status).toBe(200);
    await Allocation.updateOne({ adminId, settingType: movementType }, { $set: { enabled: false } });
    expect((await send(message())).statusCode).toBe(200);
    expect((await query()).status).toBe(403);
    await Allocation.updateOne({ adminId, settingType: movementType }, { $set: { enabled: true } });
    expect((await query()).status).toBe(200);
  });

  it("returns the spec example: visits, time per camera and total (case 1)", async () => {
    await stored(entrance, "Main Entrance", "2026-12-01T03:32:10Z", "2026-12-01T03:32:40Z", { source: "FACE" });
    await stored(cafe, "Cafeteria", "2026-12-01T07:15:10Z", "2026-12-01T07:50:30Z");
    await stored(office, "Office", "2026-12-01T03:33:05Z", "2026-12-01T07:10:03Z");

    const { status, body } = await query();
    expect(status).toBe(200);
    expect(body.data).toMatchObject({ userId, personName: "Rahul K", date: "2026-12-01", timezone: "Asia/Kolkata", totalTrackedSec: 15168, currentLocation: null });
    expect(body.data.visits.map((v) => [v.cameraName, v.start, v.end, v.durationSec, v.source])).toEqual([
      ["Main Entrance", "2026-12-01T09:02:10+05:30", "2026-12-01T09:02:40+05:30", 30, "FACE"],
      ["Office", "2026-12-01T09:03:05+05:30", "2026-12-01T12:40:03+05:30", 13018, "BODY"],
      ["Cafeteria", "2026-12-01T12:45:10+05:30", "2026-12-01T13:20:30+05:30", 2120, "BODY"],
    ]);
    expect(body.data.timePerCamera.map((c) => [c.cameraName, c.totalSec, c.visitCount])).toEqual([
      ["Office", 13018, 1], ["Cafeteria", 2120, 1], ["Main Entrance", 30, 1],
    ]);
  });

  it("clips a visit across midnight onto both days (case 2)", async () => {
    await stored(office, "Office", "2026-12-01T18:00:00Z", "2026-12-01T19:15:00Z"); // 23:30 → 00:45 IST
    const day1 = (await query()).body.data.visits[0];
    const day2 = (await query({ date: "2026-12-02" })).body.data.visits[0];
    expect([day1.durationSec, day1.clippedStart, day1.clippedEnd, day1.end]).toEqual([1800, false, true, "2026-12-01T23:59:59+05:30"]);
    expect([day2.durationSec, day2.clippedStart, day2.clippedEnd, day2.start]).toEqual([2700, true, false, "2026-12-02T00:00:00+05:30"]);
  });

  it("returns the complete duration of historical visits for a lifetime request", async () => {
    const start = new Date(Date.now() - 7 * 86400000);
    const end = new Date(start.getTime() + 75 * 60000);
    await stored(office, "Office", start, end);
    const { status, body } = await query({ date: undefined, allTime: "true" });
    expect(status).toBe(200);
    expect(body.data.visits).toHaveLength(1);
    expect(body.data.visits[0]).toMatchObject({ durationSec: 4500, clippedStart: false, clippedEnd: false });
  });

  it("excludes cancelled visits and sums repeat visits per camera (cases 3, 6)", async () => {
    await stored(office, "Office", "2026-12-01T04:00:00Z", "2026-12-01T05:00:00Z");
    await stored(office, "Office", "2026-12-01T06:00:00Z", "2026-12-01T06:30:00Z");
    await stored(cafe, "Cafeteria", "2026-12-01T05:10:00Z", "2026-12-01T05:20:00Z", { status: "cancelled" });
    const { body } = await query();
    expect(body.data.visits).toHaveLength(2);
    expect(body.data.timePerCamera).toEqual([{ cameraId: office, cameraName: "Office", totalSec: 5400, visitCount: 2 }]);
  });

  it("returns empty lists for a day with no visits (case 7)", async () => {
    const { status, body } = await query();
    expect(status).toBe(200);
    expect(body.data).toMatchObject({ visits: [], timePerCamera: [], totalTrackedSec: 0, currentLocation: null });
  });

  it("shows the camera's current name, falling back to the AI's name", async () => {
    const renamed = await Channel.create({ nvrId, userId: "movement-client", streamingPath: "/s/1", localChannelId: "1", name: "Cam 1", customName: "Front Office", isAdded: true });
    await stored(renamed._id, "Office", "2026-12-01T04:00:00Z", "2026-12-01T05:00:00Z");
    expect((await query()).body.data.visits[0].cameraName).toBe("Front Office");
  });

  it("validates params, unknown employees and member access", async () => {
    expect((await query({ tz: "Mars/Base" })).status).toBe(400);
    expect((await query({ date: "2026-13-01" })).status).toBe(400);
    expect((await query({ userId: "EMP-102" })).status).toBe(400);
    expect((await query({ userId: id() })).status).toBe(404);
    const otherAdmin = await Admin.create({ user_id: "other-movement", login: "other-movement", email: "other@example.com" });
    await Allocation.create({ adminId: otherAdmin._id, settingType: movementType, enabled: true, cameraAllocation: 1 });
    expect((await query({}, { adminId: String(otherAdmin._id) })).status).toBe(404); // another admin's employee

    await stored(office, "Office", "2026-12-01T04:00:00Z", "2026-12-01T05:00:00Z");
    await stored(cafe, "Cafeteria", "2026-12-01T06:00:00Z", "2026-12-01T06:30:00Z");
    const member = (logs, channels) => ({ memberId: id(), permissionConfig: [{ permissionConfig: { logs } }], authorizedChannel: { channels } });
    expect((await query({}, member({ movementLogs: { view: false } }, [office]))).status).toBe(403);
    const allowed = await query({}, member({ movementLogs: { view: true } }, [new mongoose.Types.ObjectId(office)]));
    expect(allowed.body.data.visits.map((v) => v.cameraName)).toEqual(["Office"]);
  });
});

describe("current location (cases 4, 5)", () => {
  const now = new Date("2026-12-01T06:00:00Z"); // 11:30 IST
  const open = (minutesAgo) => ({
    visitId: "v", cameraId: office, cameraName: "Office", status: "open", source: "BODY",
    start: new Date("2026-12-01T04:00:00Z"), end: new Date(now - minutesAgo * 60_000), updatedAt: new Date(now - minutesAgo * 60_000),
  });

  it("is set for today when the open visit was updated within 10 minutes", () => {
    expect(summarizeDay({ visits: [open(1)], date: "2026-12-01", tz: "Asia/Kolkata", now }).currentLocation)
      .toEqual({ cameraId: office, cameraName: "Office", since: "2026-12-01T09:30:00+05:30", lastSeen: "2026-12-01T11:29:00+05:30" });
  });

  it("is null when the update is 15 minutes old, or the date is not today", () => {
    expect(summarizeDay({ visits: [open(15)], date: "2026-12-01", tz: "Asia/Kolkata", now }).currentLocation).toBeNull();
    expect(summarizeDay({ visits: [open(1)], date: "2026-11-30", tz: "Asia/Kolkata", now }).currentLocation).toBeNull();
  });
});
