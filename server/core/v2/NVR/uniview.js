import DigestFetch from "digest-fetch";

/**
 * Uniview (UNV) NVR discovery over LAPI, Uniview's HTTP JSON API (Digest auth).
 * Live RTSP is rtsp://user:pass@ip:554/unicast/c<channel>/s<0 main | 1 sub>/live,
 * built in utils/rtspStream.js.
 *
 * The channel-list path differs between firmware, so the known paths are tried
 * in turn. When none answers, channels 1..N are offered from the model's channel
 * count (NVR302-32B → 32) and the installer selects the ones in use.
 */
const TIMEOUT_MS = 10000;
// Paths and fields as used by the uniview-ha integration (tested on NVR302-16E2).
const DEVICE_INFO_PATH = "/LAPI/V1.0/System/DeviceInfo";
const CHANNEL_LIST_PATHS = [
  "/LAPI/V1.0/Channels/System/ChannelDetailInfos", // { Nums, DetailInfos: [{ ID, Name, Status, AddressInfo }] }
  "/LAPI/V1.0/Channels/System/DeviceInfos", // { Nums, DeviceInfos: [{ ID, DeviceName, DeviceModel }] }
];
const ID_KEYS = ["ID", "Id", "ChannelID", "ChannelId"];

const pick = (source, keys) => {
  for (const key of keys) {
    const value = source?.[key];
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return "";
};

/** LAPI wraps answers as { Response: { ResponseCode, Data } }; some firmware sends the data bare. */
const lapiData = (payload) => payload?.Response?.Data ?? payload?.Data ?? payload ?? null;

/** The first array of channel-like objects (each with an ID) anywhere in the LAPI data. */
function findChannelArray(value, depth = 0) {
  if (!value || typeof value !== "object" || depth > 4) return null;
  if (Array.isArray(value) && value.some((item) => pick(item, ID_KEYS) !== "")) return value;
  for (const child of Object.values(value)) {
    const found = findChannelArray(child, depth + 1);
    if (found) return found;
  }
  return null;
}

const camera = (channelId, name = "", ipAddress = "") => ({
  channelId: String(channelId),
  name: name || `Camera ${channelId}`,
  ipAddress,
  model: "",
  serialNumber: "",
  firmwareVersion: "",
  streamEndpoint: "/unicast",
  rtspChannels: [
    { id: `${channelId}_s0`, resolution: { width: 0, height: 0 } },
    { id: `${channelId}_s1`, resolution: { width: 0, height: 0 } },
  ],
});

export function normalizeUniviewChannels(data) {
  return (findChannelArray(data) || [])
    .map((item) => {
      const id = Number(String(pick(item, ID_KEYS)).match(/\d+/)?.[0]);
      if (!Number.isInteger(id) || id < 1) return null;
      const address = item.AddressInfo || item.Address || {};
      return camera(
        id,
        String(pick(item, ["Name", "ChannelName", "DeviceName"])).trim(),
        String(pick(address, ["Address", "IPAddress"]) || pick(item, ["IPAddress", "IP"])),
      );
    })
    .filter(Boolean);
}

/** Channel count from the model name (NVR302-32B-IQ → 32), 16 when the name has none. */
export function univiewChannelCount(model) {
  const count = Number(String(model || "").match(/-(\d{1,3})/)?.[1]);
  return count >= 1 && count <= 256 ? count : 16;
}

export async function fetchUniviewCameras({ ip, port, username, password, client }) {
  const http = client || new DigestFetch(username, password);
  const get = async (path) => {
    const res = await http.fetch(`http://${ip}:${port}${path}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    const ok = res.ok || res.status === 599; // some Uniview firmware answers success with 599
    return { status: res.status, ok, payload: ok ? await res.json().catch(() => null) : null };
  };

  let info;
  try {
    info = await get(DEVICE_INFO_PATH);
  } catch (error) {
    return { error: `Uniview NVR unreachable at ${ip}:${port} — ${error.message}` };
  }
  if (info.status === 401 || info.status === 403) {
    return { error: "Uniview login failed — check the NVR username and password" };
  }

  const data = lapiData(info.payload) || {};
  const deviceInfo = {
    deviceName: String(pick(data, ["DeviceName", "Name"])),
    model: String(pick(data, ["DeviceModel", "Model"])),
    serialNumber: String(pick(data, ["SerialNumber", "SerialNo"])),
    macAddress: String(pick(data, ["MAC", "MacAddress"])),
    firmwareVersion: String(pick(data, ["FirmwareVersion", "SoftwareVersion"])),
    deviceType: "NVR",
  };

  for (const path of CHANNEL_LIST_PATHS) {
    try {
      const res = await get(path);
      const cameras = res.ok ? normalizeUniviewChannels(lapiData(res.payload)) : [];
      if (cameras.length) return { deviceInfo, cameras };
    } catch {
      // try the next path
    }
  }
  // ponytail: no channel-list API answered; offer 1..N and let the installer pick. Add the firmware's path above once seen.
  const count = univiewChannelCount(deviceInfo.model);
  return { deviceInfo, cameras: Array.from({ length: count }, (_, i) => camera(i + 1)) };
}
