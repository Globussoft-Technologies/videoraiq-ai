import { Router } from 'express';
import { createOnpremAuth } from './auth.js';

const router = Router();
const auth = createOnpremAuth();
router.use(auth.available);
router.get('/status', (_req, res) => res.json({ enabled: true }));
router.post('/login', auth.login);
router.use(auth.verify);
router.get('/session', (req, res) => res.json({ user: req.superAdmin }));
router.post('/logout', auth.logout);
// Keep super admin models/services out of cloud startup and the ordinary API.
let operations;
router.use(async (req, res, next) => {
  try {
    operations ||= import('./operations.js').then(module => {
      module.startBackground();
      return module;
    }).catch(error => { operations = null; throw error; });
    (await operations).default(req, res, next);
  } catch (error) { next(error); }
});
export default router;
