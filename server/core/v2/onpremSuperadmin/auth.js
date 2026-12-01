import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import config from 'config';

const TTL = 30 * 60;
const digest = value => createHash('sha256').update(value).digest('hex');
// Runtime env wins; encrypted on-prem config is also a backend-only source.
// An explicitly empty env value keeps the feature disabled.
const configuredPin = () => process.env.ONPREM_SUPERADMIN_PIN
  ?? (config.has('ONPREM_SUPERADMIN_PIN') ? String(config.get('ONPREM_SUPERADMIN_PIN')) : '');
export const onpremEnabled = () => process.env.NODE_ENV === 'onprem'
  && /^\d{6}$/.test(configuredPin());
const actor = { _id: digest('videora-onprem-superadmin').slice(0, 24), name: 'On-prem Super Admin', role: 'superAdmin' };
const rateScript = `
local a = redis.call('INCR', KEYS[1])
if a == 1 then redis.call('EXPIRE', KEYS[1], 900) end
local b = redis.call('INCR', KEYS[2])
if b == 1 then redis.call('EXPIRE', KEYS[2], 900) end
return {a, b}`;
const tokenFrom = req => req.get('x-access-token') || (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
const sessionKey = token => `onprem-superadmin:session:${digest(configuredPin())}:${digest(token)}`;
async function database() { return (await import('../../../utils/database.js')).redis; }

export function createOnpremAuth(getStore = database) {
  const available = (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!onpremEnabled()) return res.status(404).json({ message: 'Not found' });
    next();
  };
  const verify = async (req, res, next) => {
    if (!onpremEnabled()) return res.status(404).json({ message: 'Not found' });
    const token = tokenFrom(req);
    if (!/^opa_[a-f0-9]{64}$/.test(token)) return res.status(401).json({ message: 'Super admin session required' });
    try {
      const store = await getStore();
      if (!await store.get(sessionKey(token))) return res.status(401).json({ message: 'Super admin session expired' });
      req.superAdmin = { ...actor };
      req.onpremSuperadminSessionKey = sessionKey(token);
      next();
    } catch { return res.status(503).json({ message: 'Super admin authentication unavailable' }); }
  };
  const login = async (req, res) => {
    try {
      const store = await getStore();
      const [ipAttempts, totalAttempts] = await store.eval(rateScript, 2,
        `onprem-superadmin:attempts:${digest(req.ip || 'unknown')}`, 'onprem-superadmin:attempts:all');
      if (ipAttempts > 5 || totalAttempts > 100) {
        res.set('Retry-After', '900');
        return res.status(429).json({ message: 'Too many PIN attempts. Try again in 15 minutes.' });
      }
      const pin = req.body?.pin;
      if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)
        || !timingSafeEqual(Buffer.from(pin), Buffer.from(configuredPin()))) {
        return res.status(401).json({ message: 'Invalid PIN' });
      }
      const token = `opa_${randomBytes(32).toString('hex')}`;
      await store.set(sessionKey(token), '1', 'EX', TTL);
      return res.json({ token, expiresIn: TTL, user: { ...actor, id: actor._id } });
    } catch { return res.status(503).json({ message: 'Super admin authentication unavailable' }); }
  };
  const logout = async (req, res) => {
    try {
      await (await getStore()).del(req.onpremSuperadminSessionKey);
      return res.status(204).end();
    } catch { return res.status(503).json({ message: 'Could not end the super admin session' }); }
  };
  return { available, verify, login, logout };
}

export default createOnpremAuth().verify;
