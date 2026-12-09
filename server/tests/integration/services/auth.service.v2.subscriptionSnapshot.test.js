import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearCollections, connectMongo, disconnectMongo } from "../dbSetup.js";
import renewedAccess from '../../fixtures/amember-renewed-access.json';
import jwt from 'jsonwebtoken';
import config from 'config';
vi.mock('../../../services/amemberSubscriptionAccess.js', () => ({ loadAmemberSubscriptions: vi.fn() }));
vi.mock('../../../utils/database.js', () => ({ redis: {} }));
vi.mock('../../../utils/stopStreams.js', () => ({ stopAllStreams: vi.fn() }));
vi.mock('axios', () => ({ default: { post: vi.fn(async () => ({ data: { success: true, status: 'ok', resumed: ['pipeline'], skipped: [], failed: [] } })) } }));
vi.mock('../../../core/v2/Auth/refreshToken.service.js', () => ({
  refreshBrowserTokens: vi.fn(), issueBrowserTokens: vi.fn(), logoutBrowserSession: vi.fn(),
}));
const { refreshBrowserTokens } = await import('../../../core/v2/Auth/refreshToken.service.js');
const { default: Channel } = await import('../../../core/v1/channels/channels.model.js');
const { default: mongoose } = await import('mongoose');
const { loadAmemberSubscriptions } = await import('../../../services/amemberSubscriptionAccess.js');
const { runSubscriptionExpirySweep } = await import('../../../services/subscriptionExpiry.js');
const { default: sessionsService } = await import('../../../core/v2/sessions/sessions.service.js');
const { checkActivePlan } = await import('../../../middlewares/checkActivePlan.js');

const { default: AUTHService } = await import(
  "../../../core/v2/Auth/auth.service.js"
);
const { default: Admin } = await import(
  "../../../core/v2/admin/admin.model.js"
);

beforeAll(connectMongo);
afterAll(disconnectMongo);
beforeEach(clearCollections);
afterEach(() => vi.restoreAllMocks());

describe("v2 subscription snapshot persistence", () => {
  it('clears the expired account barrier on key login after renewal', async () => {
    const admin = await Admin.create({ user_id: '13', login: 'renewed-key', email: 'renewed-key@example.test',
      streamsStopped: true, subscriptionSnapshot: { expiresAt: new Date('2020-01-01') } });
    vi.spyOn(AUTHService, '_verifyImpersonationToken').mockReturnValue({ user_id: '13', login: admin.login,
      admin_id: 'superadmin', nonce: 'renewed-key-test', exp: Math.floor(Date.now() / 1000) + 60 });
    vi.spyOn(AUTHService, 'getAmemberAccessByUserId').mockResolvedValue(renewedAccess);
    vi.spyOn(sessionsService, 'ensureDeviceCanLogin').mockResolvedValue({ allowed: true });
    vi.spyOn(sessionsService, 'createForLogin').mockResolvedValue({});
    vi.spyOn(sessionsService, 'toClient').mockReturnValue({ sessionId: 'renewed-key-session' });
    const { issueBrowserTokens } = await import('../../../core/v2/Auth/refreshToken.service.js');
    issueBrowserTokens.mockImplementation(async (req, res, claims, session, token) => token);
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    await AUTHService.verifyImpersonation({ body: { token: 'signed-key-handoff' }, headers: {} }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    const result = res.json.mock.calls[0][0];
    expect(result.ok).toBe(true);
    const updated = await Admin.findById(admin._id).lean();
    expect(updated.streamsStopped).toBe(false);
    expect(updated.subscriptionSnapshot.expiresAt).toEqual(new Date('2034-12-16T23:59:59.999Z'));
    const next = vi.fn();
    await checkActivePlan({ verified: { userData: jwt.verify(result.token, config.get('jwt.secretKey')) } }, res, next);
    expect(next).toHaveBeenCalledOnce();
  });

  it('blocks an existing future-dated JWT after aMember access is deleted', async () => {
    const admin = await Admin.create({ user_id: '13', login: 'removed-plan-test', email: 'removed@example.test' });
    await AUTHService.persistSubscriptionSnapshot(admin._id, { 7: '2034-12-16' });
    const claims = { adminId: String(admin._id), userSubscriptionType: { 7: '2034-12-16' } };
    const token = jwt.sign(claims, config.get('jwt.secretKey'), { expiresIn: '1h' });
    vi.spyOn(sessionsService, 'enforceRequestSession').mockResolvedValue({ allowed: true });
    const req = { body: { token }, header: () => token, headers: {} };
    const response = () => { const res = { status: vi.fn(), json: vi.fn() }; res.status.mockReturnValue(res); return res; };
    const before = response();
    await AUTHService.decodeToken(req, before);
    expect(before.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));

    // The same still-valid token must fail after the authoritative sweep.
    loadAmemberSubscriptions.mockResolvedValue({});
    await runSubscriptionExpirySweep();
    const after = response();
    await AUTHService.decodeToken(req, after);
    expect(after.status).toHaveBeenCalledWith(403);
    expect(after.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'SUBSCRIPTION_EXPIRED' }));
    const protectedResponse = response();
    const next = vi.fn();
    await checkActivePlan({ verified: { userData: claims } }, protectedResponse, next);
    expect(protectedResponse.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });
  it('accepts the renewed product despite older expired access and persists its actual expiry', async () => {
    const now = new Date('2026-12-02T10:53:00Z');
    vi.spyOn(Date, 'now').mockReturnValue(now.getTime());
    const subscriptions = AUTHService.extractSubscriptions(renewedAccess, now);
    expect(subscriptions).toEqual({ 4: '2026-04-09', 6: '2026-10-31', 7: '2034-12-16' });
    expect(AUTHService.isPlanActive({ subscriptions })).toBe(true);
    const admin = await Admin.create({ user_id: '13', login: 'renewed-access', email: 'renewed@example.test' });
    await AUTHService.persistSubscriptionSnapshot(admin._id, subscriptions);
    expect((await Admin.findById(admin._id).lean()).subscriptionSnapshot).toMatchObject({
      planId: '7', subscriptions, expiresAt: new Date('2034-12-16T23:59:59.999Z'), source: 'amember_login',
    });
  });

  it('does not grant access across the gap between an expired plan and an advance purchase', () => {
    const subscriptions = AUTHService.extractSubscriptions({
      _total: 2,
      0: { product_id: 3, begin_date: '2020-01-01', expire_date: '2020-01-31' },
      1: { product_id: 3, begin_date: '2099-01-01', expire_date: '2099-01-31' },
    });
    expect(subscriptions).toEqual({ 3: '2020-01-31' });
    expect(AUTHService.isPlanActive({ subscriptions })).toBe(false);
  });
  it('keeps currently active access when the same product has a future renewal', () => {
    const subscriptions = AUTHService.extractSubscriptions({
      0: { product_id: 3, begin_date: '2020-01-01', expire_date: '2098-12-31' },
      1: { product_id: 3, begin_date: '2099-01-01', expire_date: '2099-01-31' },
    });
    expect(subscriptions).toEqual({ 3: '2098-12-31' });
    expect(AUTHService.isPlanActive({ subscriptions })).toBe(true);
  });
  it('pauses detection and resets camera types when session refresh discovers expired access', async () => {
    const admin = await Admin.create({ user_id: '42', login: 'expired-refresh', email: 'expired-refresh@test.test',
      subscriptionSnapshot: { expiresAt: new Date('2099-01-01') } });
    const camera = await Channel.create({ userId: '42', nvrId: new mongoose.Types.ObjectId(), isAdded: true, checkType: 'checkin',
      detections: { crowdDetectionSettings: { id: new mongoose.Types.ObjectId(), enabled: true },
        faceAuthenticationSettings: { id: new mongoose.Types.ObjectId(), enabled: true } } });
    vi.spyOn(AUTHService, 'getAmemberAccessByUserId').mockResolvedValue({ 0: { product_id: 3, expire_date: '2020-01-01' } });
    refreshBrowserTokens.mockImplementation((req, res, resolveClaims) => resolveClaims({}, admin, admin));
    expect(await AUTHService.refresh({}, {})).toBeNull();
    expect((await Admin.findById(admin._id)).streamsStopped).toBe(true);
    expect((await Channel.findById(camera._id)).toObject()).toMatchObject({
      subscriptionPaused: true, detectionBulkPaused: false, checkType: 'none',
      detections: { crowdDetectionSettings: { enabled: false }, faceAuthenticationSettings: { enabled: false } },
    });
  });
  it("stores the authenticated subscription and normalized current plan", async () => {
    const admin = await Admin.create({
      user_id: "13",
      login: "pavank",
      email: "pavan.kumar@example.com",
    });

    await AUTHService.persistSubscriptionSnapshot(
      admin._id,
      { 4: "2026-09-23" },
      {
        id: 4,
        name: "Free Lifetime",
        expiresAt: "2026-09-23T23:59:59.999Z",
      },
    );

    const updated = await Admin.findById(admin._id).lean();
    expect(updated.subscriptionSnapshot).toMatchObject({
      subscriptions: { 4: "2026-09-23" },
      planId: "4",
      planName: "Free Lifetime",
      expiresAt: new Date("2026-09-23T23:59:59.999Z"),
      source: "amember_login",
    });
    expect(updated.subscriptionSnapshot.syncedAt).toBeInstanceOf(Date);
  });
});
