/**
 * Integration test for AttendanceService.logAttendance — validation and the
 * admin/employee/channel lookup cascade, against in-memory MongoDB.
 * Socket is mocked.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import mongoose from "mongoose";
import { connectMongo, disconnectMongo, clearCollections } from "../dbSetup.js";
import { serviceCtx, payload } from "../../helpers/service.js";

vi.mock("../../../socket.js", () => ({
  sendPayloadToUser: vi.fn().mockResolvedValue(undefined),
}));

const { sendPayloadToUser } = await import("../../../socket.js");

const { default: AttendanceService } = await import(
  "../../../core/v1/attendance/attendance.service.js"
);
const { default: AttendanceServiceV2 } = await import(
  "../../../core/v2/attendance/attendance.service.js"
);
const { default: Attendance } = await import(
  "../../../core/v1/attendance/attendance.model.js"
);
const { default: Admin } = await import(
  "../../../core/v1/admin/admin.model.js"
);
const { default: AuthorizedUsers } = await import(
  "../../../core/v1/authorizedUsers/authorizedUsers.model.js"
);
const { default: Channel } = await import(
  "../../../core/v1/channels/channels.model.js"
);
await import("../../../core/v1/NVR/nvr.model.js");

beforeAll(async () => {
  await connectMongo();
});
afterAll(async () => {
  await disconnectMongo();
});
beforeEach(async () => {
  await clearCollections();
  sendPayloadToUser.mockClear();
});

/** Seed an admin + employee + channel; returns the ids for a valid body. */
async function seed() {
  const admin = await Admin.create({
    user_id: "1",
    login: "a",
    email: "a@test.com",
  });
  const employee = await AuthorizedUsers.create({
    adminId: admin._id,
    firstName: "Emp",
    lastName: "One",
    email: "emp@test.com",
  });
  const channel = await Channel.create({
    nvrId: new mongoose.Types.ObjectId(),
    userId: "u1",
    streamingPath: "/Streaming/Channels/101",
    localChannelId: "1",
    name: "Cam",
  });
  return { admin, employee, channel };
}

function body({ admin, employee, channel }, over = {}) {
  return {
    cameraType: "checkin",
    employeeId: employee._id.toString(),
    userId: admin._id.toString(),
    nvrId: new mongoose.Types.ObjectId().toString(),
    channelId: channel._id.toString(),
    images: { face: "http://cdn/face.jpg" },
    ...over,
  };
}

describe("AttendanceService.logAttendance", () => {
  it("returns 400 for an invalid body", async () => {
    const { req, res } = serviceCtx({ body: {} });
    await AttendanceService.logAttendance(req, res);
    expect(res.statusCode).toBe(400);
    expect(res._body.success).toBe(false);
  });

  it("returns 404 when the admin does not exist", async () => {
    const seeded = await seed();
    const { req, res } = serviceCtx({
      body: body(seeded, { userId: new mongoose.Types.ObjectId().toString() }),
    });
    await AttendanceService.logAttendance(req, res);
    expect(res.statusCode).toBe(404);
  });

  it("returns 404 when the employee does not exist", async () => {
    const seeded = await seed();
    const { req, res } = serviceCtx({
      body: body(seeded, {
        employeeId: new mongoose.Types.ObjectId().toString(),
      }),
    });
    await AttendanceService.logAttendance(req, res);
    expect(res.statusCode).toBe(404);
  });

  it("returns 404 when the channel does not exist", async () => {
    const seeded = await seed();
    const { req, res } = serviceCtx({
      body: body(seeded, {
        channelId: new mongoose.Types.ObjectId().toString(),
      }),
    });
    await AttendanceService.logAttendance(req, res);
    expect(res.statusCode).toBe(404);
  });

  it.each([
    ["v1", AttendanceService],
    ["v2", AttendanceServiceV2],
  ])("saves a checkout before any check-in in %s", async (_version, service) => {
    const seeded = await seed();
    const { req, res } = serviceCtx({
      body: body(seeded, { cameraType: "checkout" }),
    });
    await service.logAttendance(req, res);
    expect(res.statusCode).toBe(201);

    const row = await Attendance.findOne({ employee: seeded.employee._id });
    expect(row.events.map((event) => event.cameraType)).toEqual(["checkout"]);
    expect(row.events[0].description).toBeUndefined();
  });

  it.each([
    ["v1", AttendanceService],
    ["v2", AttendanceServiceV2],
  ])("shows unassigned check-in and checkout camera notes in %s", async (_version, service) => {
    const seeded = await seed();
    await Channel.updateOne({ _id: seeded.channel._id }, { customName: "Side Entrance" });
    const otherCamera = new mongoose.Types.ObjectId();
    await AuthorizedUsers.updateOne({ _id: seeded.employee._id }, {
      checkinCameraIds: [otherCamera],
      checkOutCameraId: otherCamera,
    });

    for (const cameraType of ["checkin", "checkout"]) {
      const { req, res } = serviceCtx({ body: body(seeded, { cameraType }) });
      await service.logAttendance(req, res);
      expect(res.statusCode).toBe(201);
    }

    await AuthorizedUsers.updateOne({ _id: seeded.employee._id }, {
      checkinCameraIds: [otherCamera, seeded.channel._id],
    });
    const assigned = serviceCtx({ body: body(seeded) });
    await service.logAttendance(assigned.req, assigned.res);
    expect(assigned.res.statusCode).toBe(201);

    const { req, res } = serviceCtx({ adminId: seeded.admin._id, query: {}, body: {} });
    await service.getAttendance(req, res);
    expect(res.statusCode).toBe(200);
    const { imageUrls } = payload(res).data.attendanceLogs[0];
    expect(imageUrls.map(({ description }) => description)).toEqual(expect.arrayContaining([
      "Check-in recorded on an unassigned camera (Side Entrance).",
      "Check-out recorded on an unassigned camera (Side Entrance).",
      undefined,
    ]));
  });

  it("logs a valid check-in", async () => {
    const seeded = await seed();
    const { req, res } = serviceCtx({ body: body(seeded) });
    await AttendanceService.logAttendance(req, res);
    expect(res.statusCode).toBe(201);
    expect(payload(res).status).toBe("success");
    expect(payload(res).message).toBe("Attendance logged");
    const att = await Attendance.findOne({ employee: seeded.employee._id });
    expect(att).not.toBeNull();
    expect(att.events.some((e) => e.cameraType === "checkin")).toBe(true);
  });

  it("emits a sendPayloadToUser socket event with the right shape on check-in", async () => {
    const seeded = await seed();
    const { req, res } = serviceCtx({ body: body(seeded) });
    await AttendanceService.logAttendance(req, res);
    expect(res.statusCode).toBe(201);

    expect(sendPayloadToUser).toHaveBeenCalledTimes(1);
    const [userIdArg, channelArg, payloadArg] = sendPayloadToUser.mock.calls[0];
    // Admin.user_id is a string when seeded; the topic must scope to admin._id.
    expect(userIdArg).toBe(seeded.admin.user_id);
    expect(channelArg).toBe(`attendanceLog_${seeded.admin._id}`);

    expect(payloadArg.message).toBe("New attendance event logged");
    expect(payloadArg.attendance.channelId.toString()).toBe(
      seeded.channel._id.toString()
    );
    expect(payloadArg.attendance.channelName).toBe(seeded.channel.name);
    expect(payloadArg.attendance.event.cameraType).toBe("checkin");
    // Employee was populated before being sent over the socket.
    expect(payloadArg.attendance.employee._id.toString()).toBe(
      seeded.employee._id.toString()
    );
    expect(payloadArg.attendance.event.timestamp).toBeInstanceOf(Date);
  });

  it("allows a checkout after a check-in exists", async () => {
    const seeded = await seed();
    // first check in
    const inCtx = serviceCtx({ body: body(seeded) });
    await AttendanceService.logAttendance(inCtx.req, inCtx.res);
    // then check out
    const outCtx = serviceCtx({
      body: body(seeded, { cameraType: "checkout" }),
    });
    await AttendanceService.logAttendance(outCtx.req, outCtx.res);
    expect([200, 201]).toContain(outCtx.res.statusCode);
  });

  it("persists both check-in and check-out events on the same attendance row", async () => {
    const seeded = await seed();

    // check in
    const inCtx = serviceCtx({ body: body(seeded) });
    await AttendanceService.logAttendance(inCtx.req, inCtx.res);
    expect(inCtx.res.statusCode).toBe(201);

    // check out
    const outCtx = serviceCtx({
      body: body(seeded, {
        cameraType: "checkout",
        images: { face: "http://cdn/checkout.jpg" },
        confidenceScore: 0.97,
      }),
    });
    await AttendanceService.logAttendance(outCtx.req, outCtx.res);
    expect(outCtx.res.statusCode).toBe(201);

    // Only one Attendance row for today's window, with both events recorded.
    const rows = await Attendance.find({ employee: seeded.employee._id });
    expect(rows).toHaveLength(1);
    const events = rows[0].events;
    expect(events).toHaveLength(2);
    const types = events.map((e) => e.cameraType).sort();
    expect(types).toEqual(["checkin", "checkout"]);

    // The checkout event keeps its own image + confidence.
    const checkout = events.find((e) => e.cameraType === "checkout");
    expect(checkout.images.face).toBe("http://cdn/checkout.jpg");
    expect(checkout.confidenceScore).toBe(0.97);
  });

  it("emits a sendPayloadToUser event for each checkout, scoped to the right topic", async () => {
    const seeded = await seed();

    // check in (1st socket call)
    const inCtx = serviceCtx({ body: body(seeded) });
    await AttendanceService.logAttendance(inCtx.req, inCtx.res);
    expect(sendPayloadToUser).toHaveBeenCalledTimes(1);

    // check out (2nd socket call)
    const outCtx = serviceCtx({
      body: body(seeded, { cameraType: "checkout" }),
    });
    await AttendanceService.logAttendance(outCtx.req, outCtx.res);

    expect(sendPayloadToUser).toHaveBeenCalledTimes(2);
    const [userIdArg, channelArg, payloadArg] =
      sendPayloadToUser.mock.calls[1];
    expect(userIdArg).toBe(seeded.admin.user_id);
    expect(channelArg).toBe(`attendanceLog_${seeded.admin._id}`);
    expect(payloadArg.attendance.event.cameraType).toBe("checkout");
    expect(payloadArg.attendance.channelId.toString()).toBe(
      seeded.channel._id.toString()
    );
  });

  it("appends a checkout to an existing checkout-only row", async () => {
    const seeded = await seed();

    const existing = await Attendance.create({
      user: seeded.admin._id,
      employee: seeded.employee._id,
      events: [
        {
          cameraType: "checkout",
          timestamp: new Date(),
          images: { face: "x" },
          nvr: new mongoose.Types.ObjectId(),
          channel: seeded.channel._id,
          confidenceScore: 0,
        },
      ],
    });

    const { req, res } = serviceCtx({
      body: body(seeded, { cameraType: "checkout" }),
    });
    await AttendanceService.logAttendance(req, res);
    expect(res.statusCode).toBe(201);

    const row = await Attendance.findById(existing._id);
    expect(row.events.map((event) => event.cameraType)).toEqual([
      "checkout",
      "checkout",
    ]);
    expect(sendPayloadToUser).toHaveBeenCalledTimes(1);
  });

  it("returns 400 when the body is invalid (missing channelId)", async () => {
    const seeded = await seed();
    const { req, res } = serviceCtx({
      body: body(seeded, { channelId: undefined }),
    });
    await AttendanceService.logAttendance(req, res);
    expect(res.statusCode).toBe(400);
    expect(res._body.success).toBe(false);
  });
});

describe("AttendanceService.getUserLogs", () => {
  it("returns 400 when employeeId or date is missing", async () => {
    const { req, res } = serviceCtx({ body: {} });
    await AttendanceService.getUserLogs(req, res);
    expect(res.statusCode).toBe(400);
  });

  it("returns an empty array when no attendance exists for the date", async () => {
    const admin = await Admin.create({
      user_id: "logs1",
      login: "x",
      email: "x@test.com",
    });
    const employee = await AuthorizedUsers.create({
      adminId: admin._id,
      firstName: "Emp",
      lastName: "One",
      email: "emp@test.com",
    });
    const { req, res } = serviceCtx({
      adminId: admin._id,
      body: { employeeId: employee._id.toString(), date: new Date() },
    });
    await AttendanceService.getUserLogs(req, res);
    expect(res.statusCode).toBe(200);
    expect(payload(res).message).toMatch(/No logs/i);
  });

  it("pairs sequential checkout→checkin events into log rows", async () => {
    const admin = await Admin.create({
      user_id: "logs2",
      login: "y",
      email: "y@test.com",
    });
    const employee = await AuthorizedUsers.create({
      adminId: admin._id,
      firstName: "Emp",
      lastName: "Two",
      email: "emp2@test.com",
    });
    const channel = await Channel.create({
      nvrId: new mongoose.Types.ObjectId(),
      userId: "u1",
      streamingPath: "/Streaming/Channels/101",
      localChannelId: "1",
      name: "Cam",
    });
    const base = new Date();
    await Attendance.create({
      user: admin._id,
      employee: employee._id,
      events: [
        {
          cameraType: "checkin",
          timestamp: new Date(base.getTime() - 60000 * 30),
          channel: channel._id,
          images: { face: "f1" },
        },
        {
          cameraType: "checkout",
          timestamp: new Date(base.getTime() - 60000 * 20),
          channel: channel._id,
          images: { face: "f2" },
        },
        {
          cameraType: "checkin",
          timestamp: new Date(base.getTime() - 60000 * 10),
          channel: channel._id,
          images: { face: "f3" },
        },
      ],
    });

    const { req, res } = serviceCtx({
      adminId: admin._id,
      body: { employeeId: employee._id.toString(), date: base },
    });
    await AttendanceService.getUserLogs(req, res);
    expect(res.statusCode).toBe(200);
    expect(payload(res).data.logs).toHaveLength(1);
    expect(payload(res).data.logs[0].checkout.cameraType).toBe("checkout");
    expect(payload(res).data.logs[0].checkin.cameraType).toBe("checkin");
  });
});
