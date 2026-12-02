import { describe, expect, it, vi } from "vitest";
import {
  fetchUniviewCameras,
  normalizeUniviewChannels,
  univiewChannelCount,
} from "../../../core/v2/NVR/uniview.js";

const response = (payload, { ok = true, status = 200 } = {}) => ({
  ok,
  status,
  json: vi.fn().mockResolvedValue(payload),
});
const lapi = (data) => ({ Response: { ResponseCode: 0, Data: data } });
const deviceInfo = lapi({ DeviceModel: "NVR302-32B-IQ", SerialNumber: "210235XNFP3253000364", FirmwareVersion: "NVR-B3602.41.19.250218" });

describe("Uniview discovery", () => {
  it("reads channels from LAPI data, wherever the array sits", () => {
    const cameras = normalizeUniviewChannels({
      Nums: 2,
      DetailInfos: [
        { ID: 1, Name: "Gate", AddressInfo: { Address: "192.168.18.21" } },
        { ID: 2, Name: "" },
        { Name: "no id" },
      ],
    });
    expect(cameras.map((c) => [c.channelId, c.name, c.ipAddress, c.streamEndpoint])).toEqual([
      ["1", "Gate", "192.168.18.21", "/unicast"],
      ["2", "Camera 2", "", "/unicast"],
    ]);
  });

  it("takes the channel count from the model name", () => {
    expect(univiewChannelCount("NVR302-32B-IQ")).toBe(32);
    expect(univiewChannelCount("NVR301-04S3")).toBe(4);
    expect(univiewChannelCount("")).toBe(16);
  });

  it("logs in over LAPI and returns device info plus the channel list", async () => {
    const client = {
      fetch: vi
        .fn()
        .mockResolvedValueOnce(response(deviceInfo))
        .mockResolvedValueOnce(response(lapi({ DetailInfos: [{ ID: 1, Name: "Gate" }] }))),
    };
    const result = await fetchUniviewCameras({ ip: "192.168.18.10", port: 80, username: "admin", password: "x", client });
    expect(client.fetch.mock.calls[0][0]).toBe("http://192.168.18.10:80/LAPI/V1.0/System/DeviceInfo");
    expect(result.deviceInfo).toMatchObject({ model: "NVR302-32B-IQ", serialNumber: "210235XNFP3253000364", deviceType: "NVR" });
    expect(result.cameras).toHaveLength(1);
  });

  it("uses the DeviceInfos list when ChannelDetailInfos is missing, accepting bare data and status 599", async () => {
    const client = {
      fetch: vi
        .fn()
        .mockResolvedValueOnce(response(deviceInfo))
        .mockResolvedValueOnce(response(null, { ok: false, status: 404 }))
        .mockResolvedValueOnce(response({ Nums: 1, DeviceInfos: [{ ID: 3, DeviceName: "Store" }] }, { ok: false, status: 599 })),
    };
    const result = await fetchUniviewCameras({ ip: "192.168.18.10", port: 80, username: "admin", password: "x", client });
    expect(client.fetch.mock.calls[2][0]).toBe("http://192.168.18.10:80/LAPI/V1.0/Channels/System/DeviceInfos");
    expect(result.cameras.map((c) => [c.channelId, c.name])).toEqual([["3", "Store"]]);
  });

  it("falls back to the model's channel count when no channel-list path answers", async () => {
    const client = {
      fetch: vi
        .fn()
        .mockResolvedValueOnce(response(deviceInfo))
        .mockResolvedValue(response(null, { ok: false, status: 404 })),
    };
    const result = await fetchUniviewCameras({ ip: "192.168.18.10", port: 80, username: "admin", password: "x", client });
    expect(result.cameras).toHaveLength(32);
    expect(result.cameras[31]).toMatchObject({ channelId: "32", name: "Camera 32" });
  });

  it("reports a wrong password and an unreachable NVR", async () => {
    const denied = { fetch: vi.fn().mockResolvedValue(response(null, { ok: false, status: 401 })) };
    expect(await fetchUniviewCameras({ ip: "10.0.0.9", port: 80, username: "admin", password: "bad", client: denied }))
      .toEqual({ error: expect.stringMatching(/login failed/) });
    const down = { fetch: vi.fn().mockRejectedValue(new Error("connect ETIMEDOUT")) };
    expect(await fetchUniviewCameras({ ip: "10.0.0.9", port: 80, username: "admin", password: "x", client: down }))
      .toEqual({ error: expect.stringMatching(/unreachable at 10\.0\.0\.9:80/) });
  });
});
