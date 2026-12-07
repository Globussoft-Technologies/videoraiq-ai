import { expect, it, vi } from "vitest";

const { emit, onMessage, stopDetection } = vi.hoisted(() => ({
  emit: vi.fn(),
  onMessage: vi.fn(),
  stopDetection: vi.fn(),
}));

vi.mock("socket.io", () => ({
  Server: class {
    use() {}
    on() {}
    emit = emit;
  },
}));
vi.mock("../../../utils/database.js", () => ({
  redis: { duplicate: () => ({ subscribe() {}, on: onMessage }) },
}));
vi.mock("../../../core/v2/clientConfig/detectionLicense.service.js", () => ({
  getLicenseState: vi.fn().mockResolvedValue({
    resolved: true, adminId: "client", userId: "user", purchasedCameras: 5,
    licenseCameras: [{}], allocations: new Map(),
  }),
  isLicensingEnforced: () => true,
  getDetectionAllocationCameras: vi.fn(),
  revokeDetectionEverywhere: stopDetection,
}));
vi.mock("../../../core/v2/logsConfiguration/logsConfiguration.service.js", () => ({
  refreshLogsConfiguration: vi.fn().mockResolvedValue(undefined),
}));

import { initSocket } from "../../../socket.js";
import Admin from "../../../core/v1/admin/admin.model.js";
import Channel from "../../../core/v1/channels/channels.model.js";

it("notifies open clients of a movement revocation before the engine finishes stopping", async () => {
  vi.spyOn(Admin, "findById").mockReturnValue({ select: () => ({ lean: async () => null }) });
  vi.spyOn(Channel, "countDocuments").mockResolvedValue(0);
  let finishStop;
  stopDetection.mockReturnValue(new Promise(resolve => { finishStop = resolve; }));
  initSocket();
  const [, allocationUpdate] = onMessage.mock.calls.find(([event]) => event === "message");
  const update = allocationUpdate("detectionAllocation:update", JSON.stringify({
    adminId: "client", userId: "user", settingType: "personMovementSettings", enabled: false,
  }));
  try {
    await vi.waitFor(() => {
      expect(emit).toHaveBeenCalledWith("detectionLicense_client", expect.objectContaining({
        allowedDetections: [],
      }));
      expect(stopDetection).toHaveBeenCalled();
    }, { timeout: 500 });
  } finally {
    finishStop({ closedCameras: [] });
    await update;
    vi.restoreAllMocks();
  }
});
