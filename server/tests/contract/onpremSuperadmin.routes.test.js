import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import config from 'config';
import v2ErrorContract from '../../middlewares/v2ErrorContract.js';

const { entries, store } = vi.hoisted(() => {
  const entries = new Map();
  return { entries, store: {
    get: vi.fn(async key => entries.get(key)?.value || null),
    set: vi.fn(async (key, value, _ex, ttl) => { entries.set(key, { value, ttl }); return 'OK'; }),
    del: vi.fn(async key => entries.delete(key)),
    eval: vi.fn(async () => [1, 1]),
  } };
});
vi.mock('../../utils/database.js', () => ({ redis: store }));
import router from '../../core/v2/onpremSuperadmin/onpremSuperadmin.routes.js';

const app = express();
app.use(express.json(), v2ErrorContract);
app.use('/api/v2/onprem-superadmin', router);
const base = '/api/v2/onprem-superadmin';
const login = pin => request(app).post(`${base}/login`).send({ pin });

describe('embedded on-prem super admin access boundary', () => {
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'onprem');
    vi.stubEnv('ONPREM_SUPERADMIN_PIN', '083729');
    vi.clearAllMocks(); entries.clear();
    store.eval.mockResolvedValue([1, 1]);
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it('accepts a backend-configured PIN in on-prem mode when no env PIN is set', async () => {
    vi.stubEnv('ONPREM_SUPERADMIN_PIN', undefined);
    vi.spyOn(config, 'has').mockReturnValue(true);
    vi.spyOn(config, 'get').mockReturnValue('083729');
    const response = await login('083729');
    expect(response.status).toBe(200);
    expect((await request(app).get(`${base}/session`).set('x-access-token', response.body.token)).status).toBe(200);
  });

  it('uses the environment PIN ahead of the backend configuration', async () => {
    vi.spyOn(config, 'has').mockReturnValue(true);
    vi.spyOn(config, 'get').mockReturnValue('111111');
    expect((await login('111111')).status).toBe(401);
    expect((await login('083729')).status).toBe(200);
  });

  it.each(['production', 'development', 'test'])('returns 404 in %s, including direct API calls', async env => {
    vi.stubEnv('NODE_ENV', env);
    expect((await request(app).get(`${base}/status`)).status).toBe(404);
    expect((await login('083729')).status).toBe(404);
    expect((await request(app).put(`${base}/client-config/123/modules/solarLineQc`).send({})).status).toBe(404);
    expect(store.eval).not.toHaveBeenCalled();
  });
  it.each(['', '12345', '1234567', 'abcdef', ' 083729'])('fails closed with malformed configured PIN %j', async pin => {
    vi.stubEnv('ONPREM_SUPERADMIN_PIN', pin);
    expect((await login('083729')).status).toBe(404);
  });
  it.each(['000000', '08372', 83729, { $ne: null }])('rejects incorrect or non-string PIN %j', async pin => {
    expect((await login(pin)).status).toBe(401);
    expect(store.set).not.toHaveBeenCalled();
  });
  it('accepts leading zeroes, creates a 30-minute session, and revokes it on logout', async () => {
    const response = await login('083729');
    expect(response.status).toBe(200);
    const { token } = response.body;
    expect(token).toMatch(/^opa_[a-f0-9]{64}$/);
    expect(response.headers['cache-control']).toBe('no-store');
    expect([...entries.values()][0].ttl).toBe(1800);
    const auth = { 'x-access-token': token };
    expect((await request(app).get(`${base}/session`).set(auth)).status).toBe(200);
    expect((await request(app).post(`${base}/logout`).set(auth)).status).toBe(204);
    expect((await request(app).get(`${base}/session`).set(auth)).status).toBe(401);
  });
  it('rejects ordinary admin and super admin JWTs on operations', async () => {
    for (const role of ['admin', 'superAdmin']) {
      const token = jwt.sign({ id: 'a'.repeat(24), role }, 'test-jwt-secret-do-not-use-in-prod');
      expect((await request(app).get(`${base}/client/admins`).set('x-access-token', token)).status).toBe(401);
    }
  });
  it('rejects a missing session and an expired session', async () => {
    expect((await request(app).get(`${base}/client/admins`)).status).toBe(401);
    const { body } = await login('083729');
    entries.clear();
    expect((await request(app).get(`${base}/session`).set('x-access-token', body.token)).status).toBe(401);
  });
  it('invalidates sessions when the PIN changes', async () => {
    const { body } = await login('083729');
    vi.stubEnv('ONPREM_SUPERADMIN_PIN', '111111');
    expect((await request(app).get(`${base}/session`).set('x-access-token', body.token)).status).toBe(401);
  });
  it.each([[6, 6], [1, 101]])('enforces shared Redis attempt limits %j', async (ip, total) => {
    store.eval.mockResolvedValue([ip, total]);
    const response = await login('083729');
    expect(response.status).toBe(429);
    expect(response.headers['retry-after']).toBe('900');
    expect(store.set).not.toHaveBeenCalled();
  });
  it('fails closed when Redis is unavailable', async () => {
    store.eval.mockRejectedValueOnce(new Error('offline'));
    expect((await login('083729')).status).toBe(503);
  });
});
