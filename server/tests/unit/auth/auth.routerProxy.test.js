import express from 'express';
import request from 'supertest';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../core/v2/Auth/auth.service.js', () => ({ default: {} }));
vi.mock('../../../core/v2/Auth/auth.controller.js', () => ({
  default: new Proxy({}, { get: () => (_req, res) => res.sendStatus(204) }),
}));
vi.mock('../../../middlewares/verifyToken.js', () => ({ default: (_req, _res, next) => next() }));
vi.mock('../../../services/subscriptionRecovery.js', () => ({ getSubscriptionRecoveryStatus: (_req, res) => res.sendStatus(204) }));
vi.mock('../../../core/v2/Auth/demoSso.routes.js', async () => {
  const { Router } = await import('express');
  return { createDemoSsoRouter: () => {
    const router = Router();
    router.get('/proxy-check', (req, res) => res.json({ secure: req.secure, protocol: req.protocol, trust: req.app.get('trust proxy') }));
    return router;
  } };
});
const { default: authRoutes } = await import('../../../core/v2/Auth/auth.routes.js');

describe('real v2 auth router preserves the outer server proxy settings', () => {
  function app() {
    const server = express(); server.set('trust proxy', 1);
    const api = express.Router(); const v2 = express.Router();
    v2.use('/auth', authRoutes); api.use('/v2', v2); server.use('/api', api);
    return server;
  }
  it('uses trusted HTTPS through the real router nesting', async () => {
    const result = await request(app()).get('/api/v2/auth/demo-sso/proxy-check').set('X-Forwarded-Proto', 'https');
    expect(result.body).toEqual({ secure: true, protocol: 'https', trust: 1 });
  });
  it('does not turn HTTP into HTTPS', async () => {
    const result = await request(app()).get('/api/v2/auth/demo-sso/proxy-check').set('X-Forwarded-Proto', 'http');
    expect(result.body).toEqual({ secure: false, protocol: 'http', trust: 1 });
  });
});
