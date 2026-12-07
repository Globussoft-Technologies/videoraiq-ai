import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
vi.mock('../../../utils/database.js', () => ({ redis: {} }));
vi.mock('../../../utils/helperFunctions.js', () => ({
  autoSyncLocations: vi.fn(), syncPermissionLocations: vi.fn(),
  syncStevinrockLogPermissions: vi.fn(), syncAlertsAnalyticsPermissions: vi.fn(),
}));
const { default: auth } = await import('../../../core/v2/Auth/auth.service.js');
const { default: Admin } = await import('../../../core/v2/admin/admin.model.js');
const credentials = { login: 'demo', password: 'not-for-browser', userId: '42', adminId: 'approved-admin' };
const upstream = { ok: true, user_id: 42, login: 'demo', subscriptions: { '1': '2099-01-01' } };
const response = () => { const res = { status: vi.fn(), json: vi.fn() }; res.status.mockReturnValue(res); return res; };
let fetchMock, login;
const originalBase = auth.baseUrl;
beforeEach(() => {
  auth.baseUrl = 'https://amember.test/api';
  fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => upstream });
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(Admin, 'findOne').mockReturnValue({ lean: async () => ({ _id: 'approved-admin' }) });
  vi.spyOn(auth, 'isPlanActive').mockReturnValue(true);
  login = vi.spyOn(auth, 'verifyUser').mockResolvedValue(undefined);
});
afterEach(() => { auth.baseUrl = originalBase; vi.restoreAllMocks(); vi.unstubAllGlobals(); });
describe('demo login delegates authorization to normal login', () => {
  it('checks real credentials without bypass and passes only the authoritative identity', async () => {
    const bypass = vi.spyOn(auth, '_getBypassUser');
    const req = { body: { login: 'attacker', tenant: 'other', rememberMe: true } };
    await auth.verifyDemoSso(req, response(), credentials);
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('login=demo&pass=not-for-browser'), expect.objectContaining({ redirect: 'error' }));
    expect(bypass).not.toHaveBeenCalled();
    expect(req.body).toEqual({ login: 'demo' });
    expect(req.amemberSsoUserData).toEqual(upstream);
    expect(login).toHaveBeenCalledWith(req, expect.anything());
  });
  it.each([{ ok: false }, { user_id: null }, { requires2FA: true }, { mfa_required: true }, { disabled: true }, { active: false }])('rejects invalid identity/access/MFA: %j', async fields => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ ...upstream, ...fields }) });
    const res = response(); await auth.verifyDemoSso({}, res, credentials);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(login).not.toHaveBeenCalled();
  });
  it('never provisions an unknown tenant', async () => {
    Admin.findOne.mockReturnValue({ lean: async () => null });
    const res = response(); await auth.verifyDemoSso({}, res, credentials);
    expect(res.status).toHaveBeenCalledWith(403); expect(login).not.toHaveBeenCalled();
  });
  it('supports a changed Suite account without changing backend configuration', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ ...upstream, user_id: 77, login: 'new-demo' }) });
    const req = {};
    await auth.verifyDemoSso(req, response(), { login: 'new-demo', password: 'new-password', userId: '77', adminId: 'approved-admin' });
    expect(req.amemberSsoUserData.user_id).toBe(77);
    expect(req.body).toEqual({ login: 'new-demo' });
    expect(login).toHaveBeenCalledOnce();
  });
  it('rejects an identity change between issuance and redemption', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ ...upstream, user_id: 99 }) });
    const res = response(); await auth.verifyDemoSso({}, res, credentials);
    expect(res.status).toHaveBeenCalledWith(403); expect(login).not.toHaveBeenCalled();
  });
  it('rejects inactive access before any session is created', async () => {
    auth.isPlanActive.mockReturnValue(false);
    const res = response(); await auth.verifyDemoSso({}, res, credentials);
    expect(res.status).toHaveBeenCalledWith(403); expect(login).not.toHaveBeenCalled();
  });
  it('fails closed without exposing upstream credentials or errors', async () => {
    fetchMock.mockRejectedValue(new Error('not-for-browser sensitive upstream URL'));
    const res = response(); await auth.verifyDemoSso({}, res, credentials);
    expect(res.status).toHaveBeenCalledWith(503);
    expect(JSON.stringify(res.json.mock.calls)).not.toContain('not-for-browser');
    expect(login).not.toHaveBeenCalled();
  });
  it('rejects plaintext upstream authentication', async () => {
    auth.baseUrl = 'http://amember.test';
    const res = response(); await auth.verifyDemoSso({}, res, credentials);
    expect(res.status).toHaveBeenCalledWith(503); expect(fetchMock).not.toHaveBeenCalled();
  });
  it('does not provision a tenant removed between authentication and profile sync', async () => {
    vi.spyOn(Admin, 'find').mockResolvedValue([]);
    const upsert = vi.spyOn(Admin, 'findOneAndUpdate');
    const result = await auth.registerAdminIfNotExists({ ...upstream, email: 'demo@example.test' }, { existingAdminId: 'approved-admin' });
    expect(result.ok).toBe(false);
    expect(upsert).not.toHaveBeenCalled();
  });
  it('does not reconcile a different tenant through matching email or login', async () => {
    vi.spyOn(Admin, 'find').mockResolvedValue([{ _id: 'other-admin', user_id: '99' }]);
    const result = await auth.registerAdminIfNotExists({ ...upstream, email: 'demo@example.test' }, { existingAdminId: 'approved-admin' });
    expect(result.ok).toBe(false);
  });
});
