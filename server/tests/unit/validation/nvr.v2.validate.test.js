import { describe, expect, it } from "vitest";
import NVRValidation, { encodeRtspCredentials } from "../../../core/v2/NVR/nvr.validate.js";

describe("v2 direct NVR validation", () => {
  const valid = {
    nvrName: "Manual NVR",
    location: "HQ",
    brand: "dahua",
    cameras: [{ name: "Camera 1", rtspUrl: "rtsp://user:pass@10.0.0.1:554/live" }],
  };

  it("accepts RTSP cameras, permits blank URLs only for existing cameras", () => {
    expect(NVRValidation.directNVR(valid).error).toBeUndefined();
    expect(NVRValidation.directNVR({
      ...valid,
      cameras: [{ _id: "507f1f77bcf86cd799439011", name: "Camera 1", rtspUrl: "" }],
    }).error).toBeUndefined();
    expect(NVRValidation.directNVR({
      ...valid,
      cameras: [{ name: "Camera 1", rtspUrl: "http://wrong" }],
    }).error).toBeDefined();
  });

  it("accepts any camera password and stores the link with its credentials encoded", () => {
    const pasted = "rtsp://admin:Ab)cD{eF_9@203.0.113.5:554/Streaming/Channels/902";
    const { error, value } = NVRValidation.directNVR({ ...valid, cameras: [{ name: "Cam", rtspUrl: pasted }] });
    expect(error).toBeUndefined();
    expect(value.cameras[0].rtspUrl).toBe("rtsp://admin:Ab)cD%7BeF_9@203.0.113.5:554/Streaming/Channels/902");
    // Re-saving a stored link must not encode it twice.
    expect(encodeRtspCredentials(value.cameras[0].rtspUrl)).toBe(value.cameras[0].rtspUrl);
    // "@", ":", "/", "#" and "?" inside the password.
    expect(encodeRtspCredentials("rtsp://op:p@ss:w/rd#1?@10.0.0.1:554/live"))
      .toBe("rtsp://op:p%40ss%3Aw%2Frd%231%3F@10.0.0.1:554/live");
    // No credentials: left alone.
    expect(encodeRtspCredentials(" rtsp://10.0.0.1:554/live ")).toBe("rtsp://10.0.0.1:554/live");
  });
});
