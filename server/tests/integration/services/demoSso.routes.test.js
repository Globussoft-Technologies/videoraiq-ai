import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { createHash, randomBytes } from 'node:crypto';
import { beforeAll, afterAll, beforeEach, describe, it, expect, vi } from 'vitest';
import { connectMongo, disconnectMongo, clearCollections } from '../dbSetup.js';
import { createDemoSsoRouter } from '../../../core/v2/Auth/demoSso.routes.js';
import store from '../../../core/v2/Auth/demoSso.model.js';

const env = {
  DEMO_SSO_ENABLED: 'true', DEMO_SSO_PRODUCT_ORIGIN: 'https://product.test',
  DEMO_SSO_SUITE_LAUNCH_URL: 'https://suite.test/api/demo/videoraiq',
  DEMO_SSO_CLIENT_SECRET: 'a'.repeat(48),
};
const auth = { authenticateDemoSso: vi.fn(async () => ({ data: { user_id: '42' }, adminId: 'admin42' })), verifyDemoSso: vi.fn((req, res) => res.json({ ok: true, token: 'browser-token', sessionId: 'session' })) };
let app;
function post(path, body, cookie, origin = env.DEMO_SSO_PRODUCT_ORIGIN) {
  const req = request(app).post(`/demo/${path}`).set('X-Forwarded-Proto', 'https').set('Origin', origin);
  if (cookie) req.set('Cookie', cookie);
  return req.send(body);
}
async function start() {
  const response = await post('start', {});
  expect(response.status).toBe(200);
  const transaction = new URL(response.body.launch_url).searchParams.get('transaction');
  return { transaction, cookie: response.headers['set-cookie'][0].split(';')[0], response };
}
async function issue(transaction) {
  return post('issue', { transaction, login: 'suite-account', password: 'suite-password' }).set('Authorization', `Bearer ${env.DEMO_SSO_CLIENT_SECRET}`);
}
async function issued() {
  const browser = await start();
  const response = await issue(browser.transaction);
  expect(response.status).toBe(200);
  return { ...browser, code: new URLSearchParams(new URL(response.body.redirect_url).hash.slice(1)).get('code') };
}
const digest = value => createHash('sha256').update(value).digest('hex');
beforeAll(async () => { await connectMongo(); await store.init(); });
afterAll(disconnectMongo);
beforeEach(async () => {
  await clearCollections(); auth.verifyDemoSso.mockClear(); auth.authenticateDemoSso.mockClear();
  app = express(); app.set('trust proxy', 1); app.use(express.json(), cookieParser());
  app.use('/demo', createDemoSsoRouter({ auth, store, env: { ...env } }));
});
describe('browser-bound demo handoff with shared Mongo storage', () => {
  it('accepts HTTPS forwarded by the trusted proxy over a plaintext backend connection', async () => {
    const result = await post('start', {});
    expect(result.status).toBe(200);
    expect(result.headers['set-cookie'][0]).toContain('Secure');
  });
  it.each([undefined, 'http'])('rejects missing/insecure proxy HTTPS evidence: %s', async forwarded => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const req = request(app).post('/demo/start').set('Origin', env.DEMO_SSO_PRODUCT_ORIGIN);
      if (forwarded) req.set('X-Forwarded-Proto', forwarded);
      const result = await req.send({ password: 'never-log-this-password' });
      expect(result.status).toBe(403);
      expect(result.body.code).toBe('DEMO_SSO_HTTPS_REQUIRED');
      expect(warn).toHaveBeenCalledWith('[DEMO_SSO_HTTPS_REQUIRED]', expect.any(String));
      const diagnostic = JSON.parse(warn.mock.calls[0][1]);
      expect(diagnostic).toMatchObject({ secure: false, trustProxy: 1, socketEncrypted: false,
        forwardedProto: forwarded || 'missing' });
      expect(JSON.stringify(warn.mock.calls)).not.toContain('never-log-this-password');
      expect(await store.countDocuments()).toBe(0);
    } finally { warn.mockRestore(); }
  });
  it('creates only hashes, sets a secure host cookie and fixes the redirect destination', async () => {
    const { transaction, cookie, response } = await start();
    expect(response.headers['set-cookie'][0]).toMatch(/HttpOnly/);
    expect(response.headers['set-cookie'][0]).toMatch(/Secure/);
    expect(response.headers['cache-control']).toBe('no-store');
    const record = await store.findOne().lean();
    expect(record.digest).toBe(digest(transaction));
    expect(record.browser).toBe(digest(cookie.split('=')[1]));
    const result = await issue(transaction);
    expect(result.body.redirect_url).toMatch(/^https:\/\/product.test\/sso\/return#code=/);
    expect(result.body.expires_in).toBeLessThanOrEqual(60);
    expect((await issue(transaction)).status).toBe(403);
  });
  it('permits exactly one concurrent redemption and uses normal browser auth', async () => {
    const handoff = await issued();
    const results = await Promise.all(Array.from({ length: 5 }, () => post('redeem', { ...handoff, confirm: true }, handoff.cookie)));
    expect(results.map(r => r.status).sort()).toEqual([200, 403, 403, 403, 403]);
    expect(auth.verifyDemoSso).toHaveBeenCalledOnce();
    const [req] = auth.verifyDemoSso.mock.calls[0];
    expect(req.body).toEqual({});
    expect(req.headers['x-auth-refresh']).toBe('1');
  });
  it('rejects a stolen code in another browser without consuming it', async () => {
    const handoff = await issued(); const other = await start();
    expect((await post('redeem', { ...handoff, confirm: true }, other.cookie)).status).toBe(403);
    expect((await post('redeem', { ...handoff, confirm: true }, handoff.cookie)).status).toBe(200);
  });
  it('rejects wrong state, expiry and replay', async () => {
    const handoff = await issued();
    expect((await post('redeem', { ...handoff, transaction: randomBytes(32).toString('base64url'), confirm: true }, handoff.cookie)).status).toBe(403);
    await store.updateMany({ kind: 'code' }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await post('redeem', { ...handoff, confirm: true }, handoff.cookie)).status).toBe(403);
    expect(auth.verifyDemoSso).not.toHaveBeenCalled();
  });
  it('requires confirmation and invalidates pending codes on cancel', async () => {
    const handoff = await issued();
    expect((await post('redeem', handoff, handoff.cookie)).status).toBe(409);
    expect((await post('cancel', {}, handoff.cookie)).status).toBe(200);
    expect((await post('redeem', { ...handoff, confirm: true }, handoff.cookie)).status).toBe(403);
  });
  it('rejects cross-site requests, insecure transport and untrusted clients', async () => {
    expect((await post('start', {}, null, 'https://evil.test')).status).toBe(403);
    expect((await request(app).post('/demo/start').send({})).status).toBe(403);
    const { transaction } = await start();
    expect((await post('issue', { transaction })).status).toBe(401);
    expect(auth.verifyDemoSso).not.toHaveBeenCalled();
  });
  it('rejects an orphan code inserted after its transaction was cancelled', async () => {
    const handoff = await issued();
    await store.deleteOne({ kind: 'transaction', digest: digest(handoff.transaction) });
    expect((await post('redeem', { ...handoff, confirm: true }, handoff.cookie)).status).toBe(403);
    expect(auth.verifyDemoSso).not.toHaveBeenCalled();
  });
  it('validates Suite credentials before issuance and stores no plaintext password', async () => {
    const handoff = await issued();
    expect(auth.authenticateDemoSso).toHaveBeenCalledWith({ login: 'suite-account', password: 'suite-password' });
    const record = await store.findOne({ kind: 'code' }).select('+credentials').lean();
    expect(JSON.stringify(record)).not.toContain('suite-password');
    expect(JSON.stringify(record)).not.toContain('suite-account');
    await post('redeem', { ...handoff, confirm: true }, handoff.cookie);
    expect(auth.verifyDemoSso.mock.calls[0][2]).toEqual({ login: 'suite-account', password: 'suite-password', userId: '42', adminId: 'admin42' });
  });
  it('rejects missing credentials even when the Suite secret is correct', async () => {
    const { transaction } = await start();
    const result = await post('issue', { transaction }).set('Authorization', `Bearer ${env.DEMO_SSO_CLIENT_SECRET}`);
    expect(result.status).toBe(400);
    expect(auth.authenticateDemoSso).not.toHaveBeenCalled();
    expect(await store.countDocuments({ kind: 'code' })).toBe(0);
  });
  it('creates no code or session when upstream rejects the account', async () => {
    const { transaction } = await start();
    auth.authenticateDemoSso.mockRejectedValueOnce(Object.assign(new Error('Rejected'), { status: 403, code: 'DEMO_SSO_ACCESS_DENIED' }));
    expect((await issue(transaction)).status).toBe(403);
    expect(await store.countDocuments({ kind: 'code' })).toBe(0);
    expect(auth.verifyDemoSso).not.toHaveBeenCalled();
  });
  it('is disabled by default and fails closed on incomplete configuration', async () => {
    const disabled = express(); disabled.use('/demo', createDemoSsoRouter({ auth, env: {} }));
    expect((await request(disabled).post('/demo/start')).status).toBe(404);
    const incomplete = express(); incomplete.use('/demo', createDemoSsoRouter({ auth, env: { ...env, DEMO_SSO_CLIENT_SECRET: '' } }));
    expect((await request(incomplete).post('/demo/start')).status).toBe(503);
  });
  it('rejects an unsupported account type before authentication', async () => {
    const browser = await start();
    const result = await post('issue', { transaction: browser.transaction, account_type: 'service',
      login: 'demo', password: 'password' }).set('Authorization', `Bearer ${env.DEMO_SSO_CLIENT_SECRET}`);
    expect(result.status).toBe(400);
    expect(auth.authenticateDemoSso).not.toHaveBeenCalled();
  });
});
