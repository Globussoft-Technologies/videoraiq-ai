import config from "config";
import express from "express";
import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { payload as responseBody, serviceCtx } from "../../helpers/service.js";
import { clearCollections, connectMongo, disconnectMongo } from "../dbSetup.js";

vi.mock("axios", async importOriginal => {
  const original = await importOriginal();
  return { ...original, default: { ...original.default, post: vi.fn() } };
});
vi.mock("../../../utils/adminEndpoints.js", () => ({
  resolveAdminEndpoints: vi.fn().mockResolvedValue({ detectionUrl: "http://ds.test" }),
}));
vi.mock("../../../socket.js", () => ({ sendPayloadToUser: vi.fn().mockResolvedValue(undefined) }));
vi.mock("../../../core/v2/alerts/alert.events.js", () => ({ triggerAlertOnIncident: vi.fn().mockResolvedValue(undefined) }));

const { default: axios } = await import("axios");
const { default: PythonService } = await import("../../../services/python.service.js");
const { default: verifyToken } = await import("../../../middlewares/verifyToken.js");
const { default: incidentsService } = await import("../../../core/v2/incidents/incidents.service.js");
const { default: DetectionAllocation } = await import("../../../core/v2/clientConfig/clientDetectionAllocation.model.js");
const { default: incidentsRouter } = await import("../../../core/v2/incidents/incidents.routes.js");
const { triggerAlertOnIncident } = await import("../../../core/v2/alerts/alert.events.js");
const { PitBarricadeDetectionIncident } = await import("../../../core/v2/incidents/incidents.model.js");
const { PitBarricadeDetectionSetting } = await import("../../../core/v2/detectionSettings/detectionSettings.model.js");
const { default: Channel } = await import("../../../core/v2/channels/channels.model.js");
const { default: NVR } = await import("../../../core/v2/NVR/nvr.model.js");
const { default: Admin } = await import("../../../core/v2/admin/admin.model.js");

const polygon = [[60, 70], [740, 70], [740, 575], [60, 575]];
const zoneName = "A-11 Gate";
const settingType = "pitBarricadeDetectionSettings";
const endpoint = "/api/v2/incidents/create";

describe("pit barricade settings sent to Python", () => {
  it("uses the same detector contract for start and update, and stops by detector name", async () => {
    axios.post.mockResolvedValue({ data: { status: "ok" } });
    const payload = {
      camera_id: "camera1", nvr_id: "nvr1", admin_id: "admin1", stream_url: "rtsp://camera.test/stream",
      detection_modes: [settingType], zones: polygon, zone_configs: [{ name: zoneName }],
    };
    const expected = {
      camera_id: payload.camera_id, nvr_id: payload.nvr_id, admin_id: payload.admin_id, stream_url: payload.stream_url,
      detectors: [{
        name: settingType, zones: [polygon], zone_name: zoneName,
        trigger_notification: true, pit_interval_sec: 1800, pit_min_confidence: 0.6,
      }],
    };
    await PythonService.startNewDetection(payload);
    expect(axios.post).toHaveBeenLastCalledWith("http://ds.test/stream", expected, expect.any(Object));

    await PythonService.updateNewDetection({
      ...payload,
      zones: [polygon],
      zone_configs: [{ name: zoneName, pit_interval_sec: 600, pit_min_confidence: 0.8, trigger_notification: false }],
    });
    expect(axios.post).toHaveBeenLastCalledWith("http://ds.test/detectors/update", {
      ...expected,
      detectors: [{ ...expected.detectors[0], pit_interval_sec: 600, pit_min_confidence: 0.8, trigger_notification: false }],
    }, expect.any(Object));

    await PythonService.stopNewDetection(payload.camera_id, payload.nvr_id, [settingType], payload.admin_id);
    expect(axios.post).toHaveBeenLastCalledWith("http://ds.test/stream/stop", {
      camera_id: payload.camera_id, nvr_id: payload.nvr_id, detectors: [settingType],
    }, expect.any(Object));
  });
});

describe("pit barricade incident callback", () => {
  const app = express();
  app.use(express.json());
  app.use("/api/v2/incidents", verifyToken, incidentsRouter);
  const token = jwt.sign({ service: "python-backend" }, config.get("Backend.token"));
  let admin, nvr, channel, setting;
  const incident = () => ({
    incidentType: "pitBarricadeDetection",
    incidentName: "Unbarricaded Pit",
    timeOfIncident: "2026-12-15T13:40:37Z",
    description: "2 unsafe pits. Machine pit: railing section missing",
    cameraId: String(channel._id),
    channelId: String(channel._id),
    nvrId: String(nvr._id),
    adminId: String(admin._id),
    Image: "https://nas.example/incidents/pit_camera_1797342037000.jpg",
    zone: zoneName,
    type: "gauge",
    severity: "medium",
    alertThreshold: 400,
    triggerNotification: true,
    count: 2,
  });

  beforeAll(connectMongo);
  afterAll(disconnectMongo);
  beforeEach(async () => {
    await clearCollections();
    vi.clearAllMocks();
    const userId = "pit-u";
    admin = await Admin.create({ user_id: userId, login: userId, email: "pit@test.com" });
    nvr = await NVR.create({ userId, nvrName: "NVR", brand: "hikvision", domain: "http://nvr.test", location: "HQ", localNvrId: "pit-nvr" });
    setting = await PitBarricadeDetectionSetting.create({
      userId, name: settingType, enabled: true, settings: { zone_configs: [{ name: zoneName }] },
    });
    channel = await Channel.create({
      userId, nvrId: nvr._id, streamingPath: "/s", localChannelId: "1", name: "Gate", isAdded: true,
      detections: { [settingType]: { id: setting._id, enabled: true } },
    });
  });

  it("saves the supplied event through the existing service-token route", async () => {
    const body = incident();
    await request(app).post(endpoint).set("x-access-token", token).send(body).expect(200);
    const row = await PitBarricadeDetectionIncident.findOne().lean();
    expect(row).toMatchObject({
      incidentName: body.incidentName, description: body.description, Image: body.Image,
      timeOfIncident: new Date(body.timeOfIncident), zone: zoneName, type: "gauge",
      severity: "moderate", alertThreshold: 400, count: 2, triggerNotification: true,
    });
    expect(triggerAlertOnIncident).toHaveBeenCalledOnce();
  });

  it("rejects unauthenticated and mismatched camera/NVR requests before saving", async () => {
    await request(app).post(endpoint).send(incident()).expect(401);
    await request(app).post(endpoint).set("x-access-token", token)
      .send({ ...incident(), nvrId: "66f1234567890abcdef12346" }).expect(400);
    expect(await PitBarricadeDetectionIncident.countDocuments()).toBe(0);
  });

  it("returns logs only for licensed accounts and members with permission", async () => {
    await request(app).post(endpoint).set("x-access-token", token).send(incident()).expect(200);
    const user = { adminId: admin._id, user_id: admin.user_id };
    const unlicensed = serviceCtx(user);
    await incidentsService.getPitBarricadeDetectionLogs(unlicensed.req, unlicensed.res, unlicensed.next);
    expect(unlicensed.res.statusCode).toBe(403);

    await DetectionAllocation.create({ adminId: admin._id, settingType, enabled: true, cameraAllocation: 1 });
    const member = { ...user, memberId: "member1", authorizedChannel: { channels: [channel._id] } };
    const denied = serviceCtx(member);
    await incidentsService.getPitBarricadeDetectionLogs(denied.req, denied.res, denied.next);
    expect(denied.res.statusCode).toBe(403);

    const allowed = serviceCtx({
      ...member,
      query: { severity: "moderate" },
      permissionConfig: [{ permissionConfig: { logs: { pitBarricadeLogs: { view: true } } } }],
    });
    await incidentsService.getPitBarricadeDetectionLogs(allowed.req, allowed.res, allowed.next);
    expect(responseBody(allowed.res).data.data).toMatchObject([{ incidentType: "pitBarricadeDetection", count: 2 }]);

    const noCameras = serviceCtx({ ...member, authorizedChannel: undefined, permissionConfig: allowed.req.verified.permissionConfig });
    await incidentsService.getPitBarricadeDetectionLogs(noCameras.req, noCameras.res, noCameras.next);
    expect(responseBody(noCameras.res).data.data).toEqual([]);
  });

  it("keeps logging when notifications are disabled for the zone", async () => {
    setting.settings.zone_configs[0].trigger_notification = false;
    await setting.save();
    await request(app).post(endpoint).set("x-access-token", token).send(incident()).expect(200);
    expect(await PitBarricadeDetectionIncident.findOne().lean()).toMatchObject({ triggerNotification: false });
    expect(triggerAlertOnIncident).not.toHaveBeenCalled();
  });
});
