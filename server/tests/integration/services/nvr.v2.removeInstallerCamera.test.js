/**
 * DELETE /api/v2/nvr/:nvrId/cameras/:localChannelId — the installer's (Qt)
 * permanent removal of one camera. Runs the real DeleteService so the row is
 * really gone while the NVR, its other cameras and access lists stay intact.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import mongoose from "mongoose";
import { connectMongo, disconnectMongo, clearCollections } from "../dbSetup.js";
import { serviceCtx, payload } from "../../helpers/service.js";

vi.mock("../../../socket.js", () => ({ emitCameraLimit: vi.fn(), sendPayloadToUser: vi.fn(), initSocket: vi.fn() }));
vi.mock("../../../utils/database.js", async () => {
  const { fakeApiCacheRedis } = await import("../../helpers/fakeApiCacheRedis.js");
  return { redis: { ...fakeApiCacheRedis(), del: vi.fn(async () => 0) } };
});

const { default: NVRService } = await import("../../../core/v2/NVR/nvr.service.js");
const { default: Channel } = await import("../../../core/v2/channels/channels.model.js");
const { default: NVR } = await import("../../../core/v2/NVR/nvr.model.js");
const { default: AuthorizedChannels } = await import("../../../core/v2/cameraRestrictions/authorizedChannels.model.js");
const { emitCameraLimit } = await import("../../../socket.js");

const USER_ID = "710";

beforeAll(async () => { await connectMongo(); });
afterAll(async () => { await disconnectMongo(); });
beforeEach(async () => { await clearCollections(); vi.clearAllMocks(); });

const makeNvr = (overrides = {}) => NVR.create({
  userId: USER_ID, nvrName: "KIMS NVR", brand: "hikvision", location: "HQ",
  domain: "http://site.local", localNvrId: "kims-1", cameraCount: 2, ...overrides,
});
const makeCamera = (nvrId, localChannelId, isAdded = true) => Channel.create({
  nvrId, userId: USER_ID, localChannelId, name: `Cam-${localChannelId}`,
  streamingPath: `stream/${localChannelId}/playlist.m3u8`, isAdded,
});
const call = async (params, user_id = USER_ID) => {
  const ctx = serviceCtx({ user_id, params });
  await NVRService.removeInstallerCamera(ctx.req, ctx.res, ctx.next);
  return { status: ctx.res.statusCode, body: payload(ctx.res) };
};

describe("NVRService.removeInstallerCamera", () => {
  it("deletes only the target camera and keeps the NVR, its other cameras and access lists", async () => {
    const nvr = await makeNvr();
    const target = await makeCamera(nvr._id, "cam-a");
    const other = await makeCamera(nvr._id, "cam-b");
    const access = await AuthorizedChannels.create({
      adminId: new mongoose.Types.ObjectId(), userId: new mongoose.Types.ObjectId(),
      locations: ["HQ"], nvrIds: [nvr._id], channels: [target._id, other._id],
    });

    const { status, body } = await call({ nvrId: String(nvr._id), localChannelId: "cam-a" });

    expect(status).toBe(200);
    expect(body.data).toEqual({ nvrId: String(nvr._id), localChannelId: "cam-a", outcome: "deleted", cameraCount: 1 });
    expect(await Channel.findById(target._id).setOptions({ includeInactive: true })).toBeNull();
    expect(await Channel.findById(other._id)).toBeTruthy();
    const kept = await NVR.findById(nvr._id);
    expect(kept.cameraCount).toBe(1);
    const list = await AuthorizedChannels.findById(access._id).lean();
    expect(list.channels.map(String)).toEqual([String(other._id)]);
    expect(list.nvrIds.map(String)).toEqual([String(nvr._id)]);
    expect(emitCameraLimit).toHaveBeenCalledWith({ userId: USER_ID });
  });

  it("also deletes a hidden (unticked) camera", async () => {
    const nvr = await makeNvr();
    const hidden = await makeCamera(nvr._id, "cam-h", false);
    const { body } = await call({ nvrId: String(nvr._id), localChannelId: "cam-h" });
    expect(body.data.outcome).toBe("deleted");
    expect(await Channel.findById(hidden._id).setOptions({ includeInactive: true })).toBeNull();
  });

  it("answers already_absent on a retry for the same verified target", async () => {
    const nvr = await makeNvr();
    await makeCamera(nvr._id, "cam-a");
    await call({ nvrId: String(nvr._id), localChannelId: "cam-a" });
    vi.clearAllMocks();

    const { status, body } = await call({ nvrId: String(nvr._id), localChannelId: "cam-a" });

    expect(status).toBe(200);
    expect(body.data).toMatchObject({ nvrId: String(nvr._id), localChannelId: "cam-a", outcome: "already_absent", cameraCount: 0 });
    expect(emitCameraLimit).not.toHaveBeenCalled();
  });

  it("returns 404 without touching anything when the NVR belongs to another account", async () => {
    const nvr = await makeNvr();
    const camera = await makeCamera(nvr._id, "cam-a");
    const { status, body } = await call({ nvrId: String(nvr._id), localChannelId: "cam-a" }, "999");
    expect(status).toBe(404);
    expect(body.data?.outcome).toBeUndefined();
    expect(await Channel.findById(camera._id)).toBeTruthy();
  });

  it("refuses NVRs that are not installer-managed", async () => {
    const nvr = await makeNvr({ localNvrId: undefined });
    const camera = await makeCamera(nvr._id, "cam-a");
    const { status, body } = await call({ nvrId: String(nvr._id), localChannelId: "cam-a" });
    expect(status).toBe(403);
    expect(body.error.code).toBe("NOT_INSTALLER_MANAGED");
    expect(await Channel.findById(camera._id)).toBeTruthy();
  });

  it("rejects an invalid nvrId", async () => {
    const { status } = await call({ nvrId: "not-an-id", localChannelId: "cam-a" });
    expect(status).toBe(400);
  });
});
