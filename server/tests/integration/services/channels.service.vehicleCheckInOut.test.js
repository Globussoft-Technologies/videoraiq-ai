/**
 * The toggle call site has to hand the check-in/out geometry to python.service.
 *
 * This is the level the original defect lived at, and the only level that would
 * have caught it: the parameter existed on handleDetectionStartStop, the picker
 * worked, and the payload builder was correct — but toggleDetection called the
 * function with one argument too few, so the settings were always the `{}`
 * default and the detector shipped with no line and no reference point.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import mongoose from "mongoose";
import { connectMongo, disconnectMongo, clearCollections } from "../dbSetup.js";
import { payload, serviceCtx } from "../../helpers/service.js";

vi.mock("../../../services/python.service.js", () => ({
  default: {
    handleDetectionStartStop: vi.fn().mockResolvedValue({ ok: true }),
    registerChannel: vi.fn().mockResolvedValue({}),
    stopDetection: vi.fn().mockResolvedValue({}),
  },
}));
vi.mock("../../../services/delete.service.js", () => ({
  default: { deleteChannel: vi.fn().mockResolvedValue(true) },
}));
// Only the licence gate is stubbed, and only because this suite is about
// argument passing. A new detection type has no allocation row for an admin
// that already has planCamerasGranted set, so the real check 403s before
// python.service is ever reached -- see the note in the summary.
vi.mock("../../../core/v2/clientConfig/detectionLicense.service.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    assertCanEnableDetection: vi.fn().mockResolvedValue({ ok: true }),
    getLicenseState: vi.fn().mockResolvedValue({}),
  };
});

const { default: ChannelsService } = await import(
  "../../../core/v2/channels/channels.service.js"
);
const { default: Channel } = await import(
  "../../../core/v2/channels/channels.model.js"
);
const { default: pythonService } = await import(
  "../../../services/python.service.js"
);
const {
  vehicleCheckInOutDetectionSetting,
  PersonFallSickDetectionSetting,
  PersonMovementSetting,
} = await import(
  "../../../core/v2/detectionSettings/detectionSettings.model.js"
);
const { default: Admin } = await import("../../../core/v2/admin/admin.model.js");
const { default: NVR } = await import("../../../core/v1/NVR/nvr.model.js");
await import("../../../core/v1/profiles/profiles.model.js");
await import("../../../core/v1/authorizedUsers/authorizedUsers.model.js");
await import("../../../core/v1/users/users.model.js");

const GEOMETRY = {
  line_coordinates: [
    [100, 500],
    [1800, 500],
  ],
  inside_reference_point: [900, 300],
  zone_name: "Main Gate",
};

beforeAll(async () => {
  await connectMongo();
});
afterAll(async () => {
  await disconnectMongo();
});
beforeEach(async () => {
  await clearCollections();
  vi.clearAllMocks();
});

/** userId is deliberately not "32" — toggleDetection 403s that account. */
const seed = async () => {
  const setting = await vehicleCheckInOutDetectionSetting.create({
    userId: "u1",
    settingType: "vehicleCheckInOutSettings",
    name: "Main Gate",
    enabled: true,
    settings: { ...GEOMETRY, camType: ["checkin", "checkout"] },
  });
  const channel = await Channel.create({
    nvrId: new mongoose.Types.ObjectId(),
    userId: "u1",
    streamingPath: "/Streaming/Channels/101",
    localChannelId: "1",
    name: "Main Gate Cam",
    isAdded: true,
    detections: {
      vehicleCheckInOutSettings: { id: setting._id, enabled: false },
    },
  });
  return { setting, channel };
};

const toggle = async (channel, enable) => {
  const { req, res, next } = serviceCtx({
    body: {
      channelId: channel._id.toString(),
      detectionType: "vehicleCheckInOutSettings",
      enable,
    },
  });
  await ChannelsService.toggleDetection(req, res, next);
  return res;
};

describe("toggleDetection — vehicleCheckInOut geometry reaches python.service", () => {
  it("passes the detection settings through to handleDetectionStartStop", async () => {
    const { channel } = await seed();
    await toggle(channel, true);

    expect(pythonService.handleDetectionStartStop).toHaveBeenCalled();
    const args = pythonService.handleDetectionStartStop.mock.calls.at(-1);

    // The argument the defect omitted. Asserted by position because the
    // function takes twelve positional parameters, and a shift here is exactly
    // how the value went missing the first time.
    const vehicleSettings = args[11];
    expect(vehicleSettings).toBeTruthy();
    expect(vehicleSettings.line_coordinates).toEqual(GEOMETRY.line_coordinates);
    expect(vehicleSettings.inside_reference_point).toEqual(
      GEOMETRY.inside_reference_point,
    );
  });

  it("still passes the line-crossing settings in their own slot", async () => {
    const { channel } = await seed();
    await toggle(channel, true);

    const args = pythonService.handleDetectionStartStop.mock.calls.at(-1);
    // Both slots carry the same settings document; each picker takes only the
    // fields its own detector understands. Losing this would mean the new
    // argument had displaced the existing one.
    expect(args[10]).toBeTruthy();
    expect(args[10].line_coordinates).toEqual(GEOMETRY.line_coordinates);
  });
});

describe("toggleDetection - Person Movement", () => {
  const settingType = "personMovementSettings";

  async function setup(checkType = "none") {
    const admin = await Admin.create({ user_id: "movement-owner", login: "movement-owner", email: "movement-owner@example.test" });
    const channel = await Channel.create({
      nvrId: new mongoose.Types.ObjectId(),
      userId: admin.user_id,
      streamingPath: "/Streaming/Channels/101",
      localChannelId: "1",
      name: "Lobby",
      isAdded: true,
      checkType,
    });
    const toggleMovement = async (enable, detectionType = settingType) => {
      const { req, res, next } = serviceCtx({
        adminId: admin._id,
        user_id: admin.user_id,
        body: { channelId: String(channel._id), detectionType, enable },
      });
      await ChannelsService.toggleDetection(req, res, next);
      toggleMovement.last = res;
      return res.statusCode;
    };
    return { channel, toggleMovement };
  }

  it("creates the setting once, retries a failed start and then turns the detector off", async () => {
    const { channel, toggleMovement } = await setup();
    pythonService.handleDetectionStartStop.mockRejectedValueOnce(Object.assign(
      new Error("MOVEMENT_TRACKING_ENABLED=true is required"),
      { response: { status: 503 } },
    ));

    expect(await toggleMovement(true)).toBe(503);
    expect((await Channel.findById(channel._id).lean()).detections?.[settingType]?.enabled).not.toBe(true);
    expect(await toggleMovement(true)).toBe(200);
    expect((await Channel.findById(channel._id).lean()).detections[settingType]).toMatchObject({
      id: channel._id, enabled: true,
    });
    expect(await PersonMovementSetting.countDocuments({ userId: channel.userId })).toBe(1);

    expect(await toggleMovement(false)).toBe(200);
    expect((await Channel.findById(channel._id).lean()).detections[settingType].enabled).toBe(false);
  });

  it.each(["checkin", "checkout"])("starts on a %s camera like on any other", async checkType => {
    const { channel, toggleMovement } = await setup(checkType);
    expect(await toggleMovement(true)).toBe(200);
    expect(pythonService.handleDetectionStartStop.mock.lastCall.slice(2, 4)).toEqual([true, settingType]);
    expect((await Channel.findById(channel._id).lean()).detections[settingType].enabled).toBe(true);
  });

  it("shows the AI server's own 503 message", async () => {
    const { toggleMovement } = await setup();
    pythonService.handleDetectionStartStop.mockRejectedValueOnce(Object.assign(
      new Error("System at capacity"),
      { response: { status: 503, data: { detail: "System at capacity" } } },
    ));
    expect(await toggleMovement(true)).toBe(503);
    expect(payload(toggleMovement.last)).toMatchObject({ errorCode: "DETECTION_SERVICE_UNAVAILABLE", message: "AI service: System at capacity" });
  });

  it("toggles anonymous tracking independently of the face-auth detector", async () => {
    const anonymous = "personTrackingNoFaceAuthSettings";
    const { channel, toggleMovement } = await setup();
    expect(await toggleMovement(true)).toBe(200);
    expect(await toggleMovement(true, anonymous)).toBe(200);
    const detections = (await Channel.findById(channel._id).lean()).detections;
    expect(detections[anonymous].id).not.toEqual(detections[settingType].id);
    expect(await toggleMovement(false, anonymous)).toBe(200);
    const updated = (await Channel.findById(channel._id).lean()).detections;
    expect(updated[anonymous].enabled).toBe(false);
    expect(updated[settingType].enabled).toBe(true);
    expect(pythonService.handleDetectionStartStop.mock.lastCall.slice(2, 5)).toEqual([false, anonymous, []]);
  });
});

describe("toggleDetection - Person Fall/Sick DS synchronization", () => {
  it("starts DS with the linked Person Fall/Sick settings", async () => {
    const nvr = await NVR.create({
      userId: "u1",
      nvrName: "NVR",
      brand: "hikvision",
      domain: "http://nvr.local",
      location: "HQ",
      localNvrId: "nvr-1",
    });
    const setting = await PersonFallSickDetectionSetting.create({
      userId: "u1",
      settingType: "personFallSickDetectionSettings",
      name: "Fall/Sick",
      enabled: true,
      settings: {
        person_threshold: 0.65,
        fall_max_transition_sec: 2,
        fall_confirmation_sec: 2,
        fall_recovery_sec: 2,
        fall_min_descent_ratio: 0.25,
        fall_min_horizontal_bbox_ratio: 0.95,
        fall_min_torso_angle_deg: 55,
        fall_min_person_px_height: 80,
        fall_annotation_hold_sec: 3,
        levelOfImportance: "high",
        trigger_notification: false,
        zone_name: "Full Frame",
      },
    });
    const channel = await Channel.create({
      nvrId: nvr._id,
      userId: "u1",
      streamingPath: "/Streaming/Channels/101",
      localChannelId: "1",
      name: "Fall/Sick Camera",
      isAdded: true,
      detections: {
        personFallSickDetectionSettings: { id: setting._id, enabled: false },
      },
    });
    const { req, res, next } = serviceCtx({
      body: {
        channelId: channel._id.toString(),
        detectionType: "personFallSickDetectionSettings",
        enable: true,
      },
    });

    await ChannelsService.toggleDetection(req, res, next);

    expect(res.statusCode).toBe(200);
    expect(pythonService.handleDetectionStartStop).toHaveBeenCalledTimes(1);
    const args = pythonService.handleDetectionStartStop.mock.calls[0];
    expect(args[2]).toBe(true);
    expect(args[3]).toBe("personFallSickDetectionSettings");
    expect(args[8]).toBe("high");
    expect(args[9]).toEqual(
      expect.objectContaining({
        person_threshold: 0.65,
        fall_min_torso_angle_deg: 55,
        fall_annotation_hold_sec: 3,
        trigger_notification: false,
        zone_name: "Full Frame",
      }),
    );
  });
});
