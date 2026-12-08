import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { beforeAll, afterAll, beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { connectMongo, disconnectMongo, clearCollections } from '../dbSetup.js';
vi.mock('../../../utils/database.js', () => ({ redis: {} }));
vi.mock('../../../utils/helperFunctions.js', () => ({
  autoSyncLocations: vi.fn(), syncPermissionLocations: vi.fn(), getEmpAuthInfo: vi.fn(),
  syncStevinrockLogPermissions: vi.fn(), syncAlertsAnalyticsPermissions: vi.fn(),
}));
vi.mock('../../../core/v2/sessions/sessions.service.js', () => ({ default: {
  ensureDeviceCanLogin: vi.fn(async () => ({ allowed: true })),
  createForLogin: vi.fn(async () => ({ sessionId: 'employee-session' })),
  toClient: value => value,
} }));
vi.mock('../../../core/v2/Auth/refreshToken.service.js', () => ({
  issueBrowserTokens: vi.fn(async (_req, _res, _claims, _session, token) => token),
  refreshBrowserTokens: vi.fn(), logoutBrowserSession: vi.fn(),
}));
const { default: auth } = await import('../../../core/v2/Auth/auth.service.js');
const { default: employees } = await import('../../../core/v2/users/users.service.js');
const { default: Users } = await import('../../../core/v2/users/users.model.js');
const { default: Admin } = await import('../../../core/v2/admin/admin.model.js');
const { default: Roles } = await import('../../../core/v2/roles/roles.model.js');
const { default: sessions } = await import('../../../core/v2/sessions/sessions.service.js');
const { createDemoSsoRouter } = await import('../../../core/v2/Auth/demoSso.routes.js');
const { default: handoffs } = await import('../../../core/v2/Auth/demoSso.model.js');
const { issueBrowserTokens } = await import('../../../core/v2/Auth/refreshToken.service.js');
const origin = 'https://globussoft.videoraiq.com';
const secret = 'test-client-secret-'.repeat(3);
let app, admin, role, user;
const post = (path, body, cookie) => {
  const req = request(app).post(`/auth/demo-sso/${path}`).set('X-Forwarded-Proto', 'https')
    .set('Origin', origin).set('Sec-Fetch-Site', 'same-site');
  if (cookie) req.set('Cookie', cookie);
  return req.send(body);
};
async function start() {
  const result = await post('start', {});
  expect(result.status).toBe(200);
  return { transaction: new URL(result.body.launch_url).searchParams.get('transaction'),
    cookie: result.headers['set-cookie'][0].split(';')[0] };
}
async function issue(login = 'employee', password = 'employee-password') {
  const browser = await start();
  const result = await post('issue', { transaction: browser.transaction, account_type: 'employee', login, password })
    .set('Authorization', `Bearer ${secret}`);
  return { ...browser, result, code: result.body.redirect_url
    ? new URLSearchParams(new URL(result.body.redirect_url).hash.slice(1)).get('code') : null };
}
async function seed(overrides = {}) {
  return Users.create({ adminId: admin._id, roleIds: role._id, userName: 'employee',
    email: 'employee@example.test', password: 'employee-password', orgId: 123,
    firstName: 'Demo', lastName: 'Employee', ...overrides });
}
beforeAll(connectMongo);
afterAll(disconnectMongo);
beforeEach(async () => {
  await clearCollections(); vi.clearAllMocks();
  sessions.ensureDeviceCanLogin.mockResolvedValue({ allowed: true });
  vi.spyOn(auth, 'getAmemberAccessByUserId').mockResolvedValue({});
  vi.spyOn(auth, 'extractSubscriptions').mockReturnValue({ plan: '2099-01-01' });
  admin = await Admin.create({ user_id: '42', login: 'parent', email: 'parent@example.test' });
  role = await Roles.create({ adminId: admin._id, roleName: 'Read only', empRoleId: 7 });
  user = await seed();
  app = express(); app.set('trust proxy', 1); app.use(express.json(), cookieParser());
  app.use('/auth/demo-sso', createDemoSsoRouter({ auth, env: { DEMO_SSO_ENABLED: 'true',
    DEMO_SSO_PRODUCT_ORIGIN: origin, DEMO_SSO_SUITE_LAUNCH_URL: 'https://suite.test/api/demo/videoraiq',
    DEMO_SSO_CLIENT_SECRET: secret } }));
});
afterEach(() => vi.restoreAllMocks());
describe('employee demo SSO through the normal user login pipeline', () => {
  it('issues without a session, then returns the employee role/member/tenant and one session', async () => {
    const upstreamAdminLogin = vi.spyOn(auth, 'fetchUserDataByName');
    const handoff = await issue();
    expect(handoff.result.status).toBe(200);
    expect(sessions.createForLogin).not.toHaveBeenCalled();
    expect(issueBrowserTokens).not.toHaveBeenCalled();
    const result = await post('redeem', { ...handoff, confirm: true, account_type: 'admin',
      login: 'parent', memberId: 'another-member', adminId: 'another-tenant' }, handoff.cookie);
    expect(result.status).toBe(200);
    expect(result.body.ok).toBe(true);
    expect(result.body.user).toMatchObject({ created_from: 'EMP', memberId: String(user._id),
      adminId: String(admin._id), user_id: 42, orgId: 123 });
    expect(result.body.user.roleId._id).toBe(String(role._id));
    expect(jwt.decode(result.body.token).memberId).toBe(String(user._id));
    expect(sessions.createForLogin).toHaveBeenCalledOnce();
    expect(issueBrowserTokens).toHaveBeenCalledOnce();
    expect(issueBrowserTokens.mock.calls[0][0].headers['x-auth-refresh']).toBe('1');
    expect(upstreamAdminLogin).not.toHaveBeenCalled();
    expect((await post('redeem', { ...handoff, confirm: true }, handoff.cookie)).status).toBe(403);
    expect(sessions.createForLogin).toHaveBeenCalledOnce();
  });
  it.each(['bad-password', 'disabled', 'expired-subscription', 'missing-parent'])('rejects %s before issuance', async reason => {
    if (reason === 'disabled') await Users.updateOne({ _id: user._id }, { $set: { active: false } });
    if (reason === 'expired-subscription') auth.extractSubscriptions.mockReturnValue({ plan: '2000-01-01' });
    if (reason === 'missing-parent') await Admin.deleteOne({ _id: admin._id });
    const result = await issue('employee', reason === 'bad-password' ? 'incorrect' : 'employee-password');
    expect(result.result.status).toBe(403);
    expect(await handoffs.countDocuments({ kind: 'code' })).toBe(0);
    expect(sessions.createForLogin).not.toHaveBeenCalled();
  });
  it.each(['password', 'tenant', 'disabled', 'subscription'])('revalidates %s changes at redemption', async change => {
    const handoff = await issue(); expect(handoff.result.status).toBe(200);
    if (change === 'password') { user.password = 'changed-password'; await user.save(); }
    if (change === 'tenant') {
      const other = await Admin.create({ user_id: '99', login: 'other', email: 'other@example.test' });
      await Users.updateOne({ _id: user._id }, { $set: { adminId: other._id } });
    }
    if (change === 'disabled') await Users.updateOne({ _id: user._id }, { $set: { active: false } });
    if (change === 'subscription') auth.extractSubscriptions.mockReturnValue({ plan: '2000-01-01' });
    const result = await post('redeem', { ...handoff, confirm: true }, handoff.cookie);
    expect(result.status).toBeGreaterThanOrEqual(400);
    expect(sessions.createForLogin).not.toHaveBeenCalled();
  });
  it('rejects ambiguous matching accounts across tenants', async () => {
    const other = await Admin.create({ user_id: '99', login: 'other', email: 'other@example.test' });
    await seed({ adminId: other._id });
    expect((await issue()).result.status).toBe(403);
    expect(sessions.createForLogin).not.toHaveBeenCalled();
  });
  it('does not switch a code to a replacement employee with identical credentials', async () => {
    const handoff = await issue();
    await Users.deleteOne({ _id: user._id }); await seed();
    expect((await post('redeem', { ...handoff, confirm: true }, handoff.cookie)).status).toBe(403);
    expect(sessions.createForLogin).not.toHaveBeenCalled();
  });
  it('preserves device/session restrictions at redemption', async () => {
    const handoff = await issue();
    sessions.ensureDeviceCanLogin.mockResolvedValue({ allowed: false, statusCode: 403, body: { code: 'DEVICE_BLOCKED' } });
    expect((await post('redeem', { ...handoff, confirm: true }, handoff.cookie)).status).toBe(403);
    expect(sessions.createForLogin).not.toHaveBeenCalled();
  });
  it('normal employee login retains its existing response and session pipeline', async () => {
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
    await employees.authUserLogin({ body: { usernameOrEmail: 'employee', password: 'employee-password' }, headers: {} }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.body.status).toBe('success');
    expect(res.body.body.data.userData.created_from).toBe('EMP');
    expect(res.body.ok).toBeUndefined();
    expect(sessions.createForLogin).toHaveBeenCalledOnce();
  });
});
