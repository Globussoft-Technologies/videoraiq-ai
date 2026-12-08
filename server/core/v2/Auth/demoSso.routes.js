import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import handoffs from './demoSso.model.js';
import { readDemoSsoConfig } from './demoSso.config.js';
import { sealDemoCredentials, openDemoCredentials } from './demoSso.credentials.js';

const hash = value => createHash('sha256').update(value).digest('hex');
const random = () => randomBytes(32).toString('base64url');
const valid = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
const cookie = '__Host-vq_demo_transaction';
const cookieOptions = { httpOnly: true, secure: true, sameSite: 'lax', path: '/' };
const reject = (status, code) => Object.assign(new Error(code), { status, code });

export function demoSettings(env = readDemoSsoConfig()) {
  if (env.DEMO_SSO_ENABLED !== 'true' && env.DEMO_SSO_ENABLED !== true) throw reject(404, 'DEMO_SSO_DISABLED');
  try {
    const product = new URL(env.DEMO_SSO_PRODUCT_ORIGIN);
    const suite = new URL(env.DEMO_SSO_SUITE_LAUNCH_URL);
    if (product.protocol !== 'https:' || product.origin !== env.DEMO_SSO_PRODUCT_ORIGIN ||
        suite.protocol !== 'https:' || suite.username || suite.password || suite.hash || suite.search ||
        typeof env.DEMO_SSO_CLIENT_SECRET !== 'string' || env.DEMO_SSO_CLIENT_SECRET.length < 32) throw new Error();
    return { product: product.origin, suite: suite.href };
  } catch { throw reject(503, 'DEMO_SSO_NOT_CONFIGURED'); }
}

// Dependencies are injected so route security can be tested without real accounts.
export function createDemoSsoRouter({ auth, store = handoffs, env = readDemoSsoConfig() }) {
  const router = Router();
  router.use((_req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    const json = res.json.bind(res);
    res.json = payload => {
      if (res.statusCode < 400) return json(payload);
      const code = typeof payload?.code === 'string' && payload.code.startsWith('DEMO_SSO_')
        ? payload.code : res.statusCode >= 500 ? 'DEMO_SSO_UNAVAILABLE' : 'DEMO_SSO_ACCESS_DENIED';
      return json({ success: false, code, errorCode: code, message: 'Demo sign-in could not be completed.' });
    };
    next();
  });
  router.use((req, res, next) => {
    try {
      req.demoSettings = demoSettings(env);
      if (!req.secure) {
        // Safe server-side diagnostics only. Never log request bodies, cookies,
        // credentials, handoff values or arbitrary forwarded-header contents.
        const forwarded = req.get('x-forwarded-proto');
        const trust = req.app.get('trust proxy');
        console.warn('[DEMO_SSO_HTTPS_REQUIRED]', JSON.stringify({
          protocol: req.protocol === 'https' ? 'https' : 'http',
          secure: false,
          forwardedProto: !forwarded ? 'missing' : forwarded.split(',').slice(0, 3)
            .map(value => ['https', 'http'].includes(value.trim()) ? value.trim() : 'other').join(','),
          socketEncrypted: Boolean(req.socket.encrypted),
          trustProxy: typeof trust === 'number' || typeof trust === 'boolean' ? trust : 'custom',
        }));
        throw reject(403, 'DEMO_SSO_HTTPS_REQUIRED');
      }
      next();
    } catch (error) { res.status(error.status || 503).json({ success: false, code: error.code }); }
  });
  router.use(rateLimit({ windowMs: 60000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false }));

  const browserOnly = (req, _res, next) => {
    if (req.get('origin') !== req.demoSettings.product ||
        !req.is('application/json') ||
        (req.get('sec-fetch-site') && !['same-origin', 'same-site'].includes(req.get('sec-fetch-site')))) {
      return next(reject(403, 'DEMO_SSO_ORIGIN_DENIED'));
    }
    next();
  };
  const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

  router.post('/start', browserOnly, wrap(async (req, res) => {
    // One active transaction per browser; never accept a transaction supplied by a caller.
    const previous = req.cookies?.[cookie];
    if (valid(previous)) await store.deleteMany({ browser: hash(previous) });
    const browser = random();
    const transaction = random();
    await store.create({ kind: 'transaction', digest: hash(transaction), transaction: hash(transaction),
      browser: hash(browser), expiresAt: new Date(Date.now() + 300000) });
    res.cookie(cookie, browser, { ...cookieOptions, maxAge: 300000 });
    const launch = new URL(req.demoSettings.suite);
    launch.searchParams.set('transaction', transaction);
    res.json({ success: true, launch_url: launch.href });
  }));

  router.post('/issue', wrap(async (req, res) => {
    // Credentials never go to the browser; this secret is scoped only to demo issuance.
    const supplied = hash(req.get('authorization') || '');
    const expected = hash(`Bearer ${env.DEMO_SSO_CLIENT_SECRET}`);
    if (!timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) throw reject(401, 'DEMO_SSO_CLIENT_DENIED');
    if (!valid(req.body?.transaction)) throw reject(400, 'DEMO_SSO_INVALID_TRANSACTION');
    const accountType = req.body?.account_type ?? 'admin';
    if (!['admin', 'employee'].includes(accountType)) throw reject(400, 'DEMO_SSO_INVALID_ACCOUNT_TYPE');
    if (!req.is('application/json') || typeof req.body.login !== 'string' || !req.body.login.trim() ||
        req.body.login.length > 320 || typeof req.body.password !== 'string' ||
        !req.body.password || req.body.password.length > 1024) throw reject(400, 'DEMO_SSO_INVALID_CREDENTIALS');
    const transaction = hash(req.body.transaction);
    const record = await store.findOneAndUpdate({ kind: 'transaction', digest: transaction, issued: false,
      expiresAt: { $gt: new Date() } }, { $set: { issued: true } }, { new: true });
    if (!record) throw reject(403, 'DEMO_SSO_INVALID_TRANSACTION');
    const credentials = { login: req.body.login.trim(), password: req.body.password };
    if (accountType === 'employee') credentials.accountType = 'employee';
    // Authenticate the selected account before issuing anything. Never accept an
    // account ID, tenant or role from Suite as proof of account ownership.
    const identity = await auth.authenticateDemoSso(credentials);
    const encrypted = sealDemoCredentials({ ...credentials, userId: String(identity.data.user_id),
      adminId: String(identity.adminId),
      ...(accountType === 'employee' ? { memberId: String(identity.memberId) } : {}),
    }, env.DEMO_SSO_CLIENT_SECRET, transaction);
    if (record.expiresAt.getTime() <= Date.now()) throw reject(403, 'DEMO_SSO_INVALID_TRANSACTION');
    const code = random();
    const expiresAt = new Date(Math.min(Date.now() + 60000, record.expiresAt.getTime()));
    await store.create({ kind: 'code', digest: hash(code), transaction, browser: record.browser,
      expiresAt, credentials: encrypted });
    const receiver = new URL('/sso/return', req.demoSettings.product);
    receiver.hash = new URLSearchParams({ code, transaction: req.body.transaction }).toString();
    res.json({ success: true, redirect_url: receiver.href, expires_in: Math.max(1, Math.ceil((expiresAt.getTime() - Date.now()) / 1000)) });
  }));

  router.post('/redeem', browserOnly, wrap(async (req, res) => {
    const browser = req.cookies?.[cookie];
    if (!valid(browser) || !valid(req.body?.code) || !valid(req.body?.transaction)) throw reject(403, 'DEMO_SSO_INVALID_HANDOFF');
    // Retained completion flag for API compatibility. The automatic receiver sends
    // this after Suite launch; browser binding and credentials authorize the login.
    if (req.body.confirm !== true) throw reject(409, 'DEMO_SSO_CONFIRMATION_REQUIRED');
    const record = await store.findOneAndDelete({ kind: 'code', digest: hash(req.body.code),
      transaction: hash(req.body.transaction), browser: hash(browser), expiresAt: { $gt: new Date() } }).select('+credentials');
    if (!record) throw reject(403, 'DEMO_SSO_INVALID_HANDOFF');
    // Also consume the parent. A cancel/restart racing with issuance must invalidate
    // a code even if its insert completes after deleteMany has already run.
    const transaction = await store.findOneAndDelete({ kind: 'transaction', digest: record.transaction,
      browser: hash(browser), issued: true, expiresAt: { $gt: new Date() } });
    if (!transaction) throw reject(403, 'DEMO_SSO_INVALID_HANDOFF');
    await store.deleteMany({ transaction: record.transaction });
    res.clearCookie(cookie, cookieOptions);
    req.headers['x-auth-refresh'] = '1';
    // Never inherit caller-supplied login, role, tenant or rememberMe fields.
    req.body = {};
    const credentials = openDemoCredentials(record.credentials, env.DEMO_SSO_CLIENT_SECRET, record.transaction);
    return auth.verifyDemoSso(req, res, credentials);
  }));

  router.post('/cancel', browserOnly, wrap(async (req, res) => {
    const browser = req.cookies?.[cookie];
    if (valid(browser)) await store.deleteMany({ browser: hash(browser) });
    res.clearCookie(cookie, cookieOptions);
    res.json({ success: true });
  }));
  router.use((error, _req, res, _next) => {
    // Never serialize upstream exceptions, URLs, passwords or codes.
    res.status(error.status || 503).json({ success: false, code: error.code || 'DEMO_SSO_UNAVAILABLE' });
  });
  return router;
}
