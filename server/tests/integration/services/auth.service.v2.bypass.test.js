import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearCollections, connectMongo, disconnectMongo } from "../dbSetup.js";
import { serviceCtx } from "../../helpers/service.js";

vi.mock("../../../utils/helperFunctions.js", () => ({
  autoSyncLocations: vi.fn().mockResolvedValue(undefined),
  syncPermissionLocations: vi.fn().mockResolvedValue(undefined),
  syncStevinrockLogPermissions: vi.fn().mockResolvedValue(undefined),
  syncAlertsAnalyticsPermissions: vi.fn().mockResolvedValue(undefined),
}));

const { default: AUTHService } = await import(
  "../../../core/v2/Auth/auth.service.js"
);
const { default: Admin } = await import("../../../core/v2/admin/admin.model.js");

beforeAll(async () => {
  await connectMongo();
});

afterAll(async () => {
  await disconnectMongo();
});

beforeEach(async () => {
  await clearCollections();
  vi.restoreAllMocks();
});

describe("v2 AUTHService bypass login", () => {
  it("does not wait for create_collection provisioning", async () => {
    vi.spyOn(AUTHService, "_getBypassUser").mockReturnValue({
      login: "onprem-bypass",
      pass: "secret",
      user_id: "99001",
      email: "onprem-bypass@test.com",
      name_f: "Onprem",
      name_l: "Bypass",
      expire: "2099-12-31T23:59:59.999Z",
    });

    const provisioning = vi
      .spyOn(AUTHService, "_createAdminCollectionWithRetries")
      .mockImplementation(() => new Promise(() => {}));

    const { req, res } = serviceCtx({
      body: { login: "onprem-bypass", pass: "secret" },
    });
    req.header = () => undefined;

    await AUTHService.verifyUser(req, res);

    expect(res.statusCode).toBe(200);
    expect(res._body.ok).toBe(true);
    expect(res._body.user.login).toBe("onprem-bypass");
    // No per-admin override is needed: new admins inherit the backend APP_ENV
    // ("local" in the shared test configuration) in every generated token.
    expect(res._body.user.appEnv).toBe("local");
    expect(res._body.user.VITE_LOCAL_SETUP).toBe(true);
    expect(provisioning).toHaveBeenCalledOnce();
  });

  // New accounts inherit the schema's 20-camera allowance. Legacy accounts
  // starting at zero still need the one-time fallback reflected in their token.
  it.each([
    { label: 'new account retains its 20-camera default', legacy: false, expected: 20, granted: false },
    { label: 'legacy zero-camera account receives the one-camera fallback', legacy: true, expected: 1, granted: true },
  ])('$label', async ({ legacy, expected, granted }) => {
    if (legacy) {
      await Admin.create({ user_id: '99002', login: 'fresh-user', email: 'fresh-user@test.com', purchasedCameras: 0 });
    }
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("no aMember in this test")));

    vi.spyOn(AUTHService, "_getBypassUser").mockReturnValue({
      login: "fresh-user",
      pass: "secret",
      user_id: "99002",
      email: "fresh-user@test.com",
      name_f: "Fresh",
      name_l: "User",
      expire: "2099-12-31T23:59:59.999Z",
    });
    vi.spyOn(AUTHService, "_createAdminCollectionWithRetries").mockResolvedValue(undefined);

    const { req, res } = serviceCtx({
      body: { login: "fresh-user", pass: "secret" },
    });
    req.header = () => undefined;

    await AUTHService.verifyUser(req, res);

    expect(res.statusCode).toBe(200);
    expect(res._body.user.purchasedCameras).toBe(expected);

    const admin = await Admin.findOne({ user_id: "99002" }).lean();
    expect(admin.purchasedCameras).toBe(expected);
    expect(admin.planCamerasGranted).toBe(granted);

    vi.unstubAllGlobals();
  });
});
