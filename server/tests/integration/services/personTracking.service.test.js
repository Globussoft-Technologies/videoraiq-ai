import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { connectMongo, disconnectMongo, clearCollections } from "../dbSetup.js";
import { payload, serviceCtx } from "../../helpers/service.js";
import Admin from "../../../core/v2/admin/admin.model.js";
import Allocation from "../../../core/v2/clientConfig/clientDetectionAllocation.model.js";
import Channel from "../../../core/v2/channels/channels.model.js";
import NVR from "../../../core/v2/NVR/nvr.model.js";
import Visit from "../../../core/v2/movement/personTracking.model.js";
import { getTrackedPeople, getTrackedPerson, saveTrackedVisit } from "../../../core/v2/movement/personTracking.service.js";
import detectionSettingsValidation from "../../../core/v2/detectionSettings/detectionSettings.validate.js";

const id = () => String(new mongoose.Types.ObjectId());
const adminId = id(), otherAdmin = id(), nvrId = id(), cameraId = id(), secondCamera = id();
const date = "2026-12-07", personId = date + "-0017";
const snapshotUrl = "https://nas.example.test/person-17.jpg";
const movementType = "personMovementSettings";

beforeAll(async () => { await connectMongo(); await Visit.init(); });
afterAll(disconnectMongo);
beforeEach(async () => {
  await clearCollections();
  await Admin.create({ _id: adminId, user_id: "tracking-admin", login: "tracking-admin", email: "tracking@example.test" });
  await Allocation.create({ adminId, settingType: movementType, enabled: true, cameraAllocation: 2 });
  await NVR.create({ _id: nvrId, userId: "tracking-admin", nvrName: "Main Recorder", brand: "hikvision", location: "Office" });
  await Channel.create([cameraId, secondCamera].map((_id, index) => ({
    _id, nvrId, userId: "tracking-admin", isAdded: true, name: index ? "Office" : "Entrance",
  })));
});

const event = (overrides = {}) => ({
  visitId: randomUUID(), seq: 1, adminId, personId, personLabel: "Person 17",
  cameraId, cameraName: "Old camera name", nvrId,
  start: date + "T04:32:10Z", end: date + "T04:35:42Z",
  status: "open", matchType: "new", cameFromCameraId: "", cameFromCameraName: "",
  matchScore: 0, snapshotUrl: "", ...overrides,
});

async function ingest(body, service = true) {
  const { req, res, next } = serviceCtx({ body, adminId: service ? undefined : adminId });
  if (service) req.verified.userData.service = "python-backend";
  await saveTrackedVisit(req, res, next);
  expect(next.calls).toEqual([]);
  return res.statusCode;
}

async function read(handler, ctx = {}) {
  const { req, res, next } = serviceCtx({ adminId, query: { date }, params: { personId }, ...ctx });
  await handler(req, res, next);
  expect(next.calls).toEqual([]);
  return { status: res.statusCode, data: payload(res)?.data };
}

describe("anonymous Person Movement visits", () => {
  it("supports the 16-key contract and applies only increasing sequence numbers", async () => {
    const first = event({ snapshotUrl });
    expect(Object.keys(first)).toHaveLength(16);
    expect(await ingest(first)).toBe(200);
    expect(await ingest({ ...first, seq: 3, status: "closed", snapshotUrl: "" })).toBe(200);
    expect(await ingest({ ...first, seq: 2, status: "open" })).toBe(200);
    await ingest(event({
      cameraId: secondCamera, matchType: "other_camera", cameFromCameraId: cameraId,
      cameFromCameraName: "Old entrance name", matchScore: 0.91,
      start: date + "T04:36:00Z", end: date + "T04:37:00Z",
    }));
    await ingest(event({ status: "cancelled" }));
    const { data } = await read(getTrackedPerson);
    expect(data).toMatchObject({ snapshotUrl, personLabel: "Person 17", totalTrackedSec: 272 });
    expect(data.visits.map(({ cameraName, status }) => [cameraName, status])).toEqual([["Entrance", "closed"], ["Office", "open"]]);
    expect(data.visits[1]).toMatchObject({ matchType: "other_camera", cameFromCameraName: "Entrance", matchScore: 0.91 });
    const people = await read(getTrackedPeople);
    expect(people.data.people).toMatchObject([{ personId, cameraCount: 2, totalTrackedSec: 272, snapshotUrl }]);
    const filtered = await read(getTrackedPeople, { query: { date, cameraId: secondCamera } });
    expect(filtered.data.people).toMatchObject([{ personId, cameraCount: 1, totalTrackedSec: 60, snapshotUrl }]);
    const filteredVisits = await read(getTrackedPerson, { query: { date, cameraId: secondCamera, live: true } });
    expect(filteredVisits.data.snapshotUrl).toBe(snapshotUrl);
    expect(filteredVisits.data.visits).toMatchObject([{
      nvrName: "Main Recorder", cameraName: "Office", cameFromCameraName: "Entrance",
      start: date + "T10:06:00+05:30", end: date + "T10:07:00+05:30",
    }]);
  });

  it("checks the service identity, account, camera and schema before accepting visits", async () => {
    expect(await ingest(event(), false)).toBe(403);
    expect(await ingest(event({ userId: id() }))).toBe(400);
    expect(await ingest(event({ personId: "2026-02-31-0017" }))).toBe(400);
    expect(await ingest(event({ cameraId: id() }))).toBe(400);
    expect(await ingest(event({ adminId: otherAdmin }))).toBe(400);
  });

  it("accepts an initially empty snapshot and a later NAS path on the same visit", async () => {
    const first = event();
    const nasPath = "/oracle/uploads/images/_person_tracking_2026-12-07_/admin_2026-12-07-0017.jpg";
    expect(await ingest(first)).toBe(200);
    expect(await ingest({ ...first, seq: 2, snapshotUrl: nasPath })).toBe(200);
    expect(await ingest({ ...first, seq: 1, snapshotUrl: snapshotUrl })).toBe(200);
    expect((await read(getTrackedPeople)).data.people[0].snapshotUrl).toBe(nasPath);
    expect((await read(getTrackedPerson)).data.snapshotUrl).toBe(nasPath);
    expect((await Visit.findOne({ visitId: first.visitId })).seq).toBe(2);
  });

  it("rejects snapshot paths outside the NAS uploads directory", async () => {
    for (const path of ["/other/photo.jpg", "/oracle/uploads/../secret.jpg", "javascript:alert(1)"]) {
      expect(await ingest(event({ snapshotUrl: path })), path).toBe(400);
    }
  });

  it("keeps dates and tenants isolated and respects camera and detection access", async () => {
    await ingest(event({ status: "closed", snapshotUrl }));
    await ingest(event({ cameraId: secondCamera, status: "closed", matchType: "other_camera", cameFromCameraId: cameraId, cameFromCameraName: "Entrance" }));
    await ingest(event({ personId: "2026-12-08-0017", start: "2026-12-08T04:32:10Z", end: "2026-12-08T04:35:42Z" }));
    expect((await read(getTrackedPeople, { adminId: otherAdmin })).status).toBe(403);
    expect((await read(getTrackedPeople, { query: { date, cameraId, live: true } })).data.people).toEqual([]);
    const member = {
      memberId: id(), authorizedChannel: { channels: [secondCamera] },
      permissionConfig: [{ permissionConfig: { logs: { movementLogs: { view: true } } } }],
    };
    expect((await read(getTrackedPeople, member)).data.cameras).toEqual([
      { cameraId: secondCamera, cameraName: "Office", nvrId, nvrName: "Main Recorder" },
    ]);
    const { data } = await read(getTrackedPerson, member);
    expect(data.visits).toHaveLength(1);
    expect(data.snapshotUrl).toBe("");
    expect(data.visits[0].nvrName).toBe("Main Recorder");
    expect(data.visits[0].cameFromCameraName).toBe("");
    expect((await read(getTrackedPerson, { ...member, query: { date, cameraId } })).status).toBe(404);
    await Allocation.updateOne({ adminId, settingType: movementType }, { $set: { cameraAllocation: 0 } });
    expect((await read(getTrackedPeople)).status).toBe(403);
    expect((await read(getTrackedPerson)).status).toBe(403);
  });

  it("clips a visit spanning IST midnight consistently in the list and path", async () => {
    const visit = event({ start: date + "T18:25:00Z", end: date + "T18:32:00Z", status: "closed" });
    expect(await ingest(visit)).toBe(200);
    expect((await read(getTrackedPeople)).data.people[0].totalTrackedSec).toBe(300);
    await NVR.deleteOne({ _id: nvrId });
    expect((await read(getTrackedPerson)).data.visits[0]).toMatchObject({ clippedEnd: true, durationSec: 300, nvrName: "" });
  });

  it("keeps range metrics across pages and counts repeated visits on the same camera", async () => {
    const nextDay = "2026-12-08";
    const nextPerson = nextDay + "-0017";
    await ingest(event({
      start: date + "T18:25:00Z", end: date + "T18:32:00Z", status: "closed", snapshotUrl,
    }));
    await ingest(event({ status: "closed" }));
    await ingest(event({ cameraId: secondCamera, status: "closed" }));
    await ingest(event({
      personId: nextPerson, personLabel: "Person 18", start: nextDay + "T04:32:00Z",
      end: nextDay + "T04:33:00Z", status: "closed",
    }));
    const query = { startDate: date, date: nextDay, limit: 1 };
    const first = (await read(getTrackedPeople, { query })).data;
    expect(first.people.map(person => person.personId)).toEqual([nextPerson]);
    expect(first).toMatchObject({
      total: 2,
      metrics: { visits: 4, trackedSec: 784, camerasVisited: 2, busiestCamera: { name: "Entrance", durationSec: 572 } },
    });
    const second = (await read(getTrackedPeople, { query: { ...query, skip: 1 } })).data;
    expect(second.metrics).toEqual(first.metrics);
    expect(second.people).toMatchObject([{
      personId, snapshotUrl, cameraCount: 2, totalTrackedSec: 724, lastSeen: date + "T23:59:59+05:30",
    }]);
    const filtered = (await read(getTrackedPeople, { query: { ...query, search: "Person 17" } })).data;
    expect(filtered).toMatchObject({
      total: 1,
      metrics: { visits: 3, trackedSec: 724, camerasVisited: 2, busiestCamera: { name: "Entrance", durationSec: 512 } },
    });
  });

  it("allows full-frame and multiple pixel-coordinate zones and rejects malformed polygons", () => {
    const validate = coordinates => detectionSettingsValidation.validateNewDetectorSettings(
      "personTrackingNoFaceAuthSettings", { referencePoints: { [cameraId]: coordinates } },
    );
    expect(validate([]).error).toBeUndefined();
    expect(validate([[[0, 0], [12, 0], [12, 12]], [[2, 2], [6, 2], [6, 7]]]).error).toBeUndefined();
    expect(validate([[[0, 0], [12, 0]]]).error).toBeDefined();
    expect(validate([[["not-a-coordinate", 0], [12, 0], [12, 12]]]).error).toBeDefined();
  });
});
