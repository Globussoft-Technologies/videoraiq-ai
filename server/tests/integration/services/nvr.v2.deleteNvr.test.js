import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { clearCollections, connectMongo, disconnectMongo } from "../dbSetup.js";
import { serviceCtx } from "../../helpers/service.js";
import NVRService from "../../../core/v2/NVR/nvr.service.js";
import NVR from "../../../core/v2/NVR/nvr.model.js";
import Admin from "../../../core/v2/admin/admin.model.js";
import Channel from "../../../core/v2/channels/channels.model.js";

const userId = "8101";
const localNvrId = "416b88b7-d767-4c7d-80a7-e27b89d56c50";

beforeAll(connectMongo);
afterAll(disconnectMongo);
beforeEach(clearCollections);

function addRecorder(owner, localId = localNvrId) {
  return NVR.create({
    userId: owner,
    localNvrId: localId,
    managementSource: "installer",
    nvrName: "Test recorder",
    brand: "hikvision",
    location: "HQ",
  });
}

async function deleteRecorder(id, owner = userId) {
  const { req, res, next } = serviceCtx({ user_id: owner, params: { id } });
  await NVRService.deleteNvr(req, res, next);
  return res.statusCode;
}

describe("NVRService.deleteNvr v2", () => {
  it("deletes a cloud account's installer recorder by UUID and removes all its channels", async () => {
    await Admin.create({ user_id: userId, login: "test-owner", email: "owner@example.test", appEnv: "cloud" });
    const recorder = await addRecorder(userId);
    const otherAccountRecorder = await addRecorder("8102");
    await Channel.create([true, false].map((isAdded, i) => ({
      nvrId: recorder._id,
      userId,
      name: `Camera ${i + 1}`,
      localChannelId: `${localNvrId}-ch${i + 1}`,
      streamingPath: `stream/ch${i + 1}/playlist.m3u8`,
      isAdded,
    })));

    expect(await deleteRecorder(localNvrId)).toBe(200);
    expect(await NVR.exists({ _id: recorder._id })).toBeNull();
    expect(await Channel.countDocuments({ nvrId: recorder._id })).toBe(0);
    expect(await NVR.exists({ _id: otherAccountRecorder._id })).not.toBeNull();
    expect(await deleteRecorder(localNvrId)).toBe(404);
  });

  it("scopes document-ID deletion to the authenticated account", async () => {
    const recorder = await addRecorder(userId);
    expect(await deleteRecorder(String(recorder._id), "8102")).toBe(404);
    expect(await NVR.exists({ _id: recorder._id })).not.toBeNull();
    expect(await deleteRecorder(String(recorder._id))).toBe(200);
  });
});
