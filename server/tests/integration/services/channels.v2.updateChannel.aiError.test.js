/**
 * When the DS attendance service rejects a camera start (checkType), the UI
 * toast shows body.message, so it must carry the DS service's own message.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import mongoose from "mongoose";
import { connectMongo, disconnectMongo, clearCollections } from "../dbSetup.js";
import { serviceCtx, payload } from "../../helpers/service.js";

vi.mock("../../../services/python.service.js", () => ({
  default: { registerChannel: vi.fn(), stopDetection: vi.fn() },
}));

const { default: ChannelsService } = await import("../../../core/v2/channels/channels.service.js");
const { default: Channel } = await import("../../../core/v2/channels/channels.model.js");
const { default: pythonService } = await import("../../../services/python.service.js");
await import("../../../core/v1/NVR/nvr.model.js");
await import("../../../core/v1/profiles/profiles.model.js");
await import("../../../core/v1/authorizedUsers/authorizedUsers.model.js");
await import("../../../core/v1/users/users.model.js");

beforeAll(connectMongo);
afterAll(disconnectMongo);
beforeEach(async () => {
  await clearCollections();
  vi.clearAllMocks();
});

const aiError = (status, data) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    response: { status, data },
    config: { url: "http://ds/api/v1/cameras/start" },
  });

const setCheckin = async () => {
  const channel = await Channel.create({
    nvrId: new mongoose.Types.ObjectId(),
    userId: "u1",
    streamingPath: "/Streaming/Channels/101",
    localChannelId: "1",
    name: "Gate",
    isAdded: true,
  });
  const { req, res, next } = serviceCtx({ params: { id: channel._id.toString() }, body: { checkType: "checkin" } });
  await ChannelsService.updateChannel(req, res, next);
  return { res, saved: await Channel.findById(channel._id) };
};

describe("v2 updateChannel - DS service errors", () => {
  it("returns the DS message and does not save the camera type", async () => {
    pythonService.registerChannel.mockRejectedValueOnce(aiError(503, { detail: "insufficient free VRAM" }));
    const { res, saved } = await setCheckin();
    expect(res.statusCode).toBe(503);
    expect(payload(res).message).toBe("AI service: insufficient free VRAM");
    expect(saved.checkType).not.toBe("checkin");
  });

  it("falls back to the HTTP status when the DS service sends no message (e.g. an nginx 503 page)", async () => {
    pythonService.registerChannel.mockRejectedValueOnce(aiError(503, "<html>503 Service Temporarily Unavailable</html>"));
    const { res } = await setCheckin();
    expect(payload(res).message).toBe("AI service did not respond (HTTP 503). Try again shortly.");
  });
});
