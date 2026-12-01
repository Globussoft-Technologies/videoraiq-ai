// Embedded operations ported from server-superadmin. All mounts require the on-prem session.
import { Router } from 'express';
import { startStreamMonitoring } from './streamMonitoring/collector.js';
let stopMonitoring;
export function startBackground() {
  if (!stopMonitoring) {
    stopMonitoring = startStreamMonitoring();
    process.once('exit', stopMonitoring);
  }
}
const router = Router();
import route0 from './client/client.routes.js';
router.use('/client', route0);
import route1 from './clientConfig/clientConfig.routes.js';
router.use('/client-config', route1);
import route2 from './detectionCatalog/detectionCatalog.routes.js';
router.use('/detection-catalog', route2);
import route3 from './plans/plans.routes.js';
router.use('/plans', route3);
import route4 from './sessions/sessions.routes.js';
router.use('/sessions', route4);
import route5 from './streamMonitoring/routes.js';
router.use('/stream-monitoring', route5);
import route6 from './whatsappKeys/whatsappKeys.routes.js';
router.use('/whatsapp-key-requests', route6);
import route7 from './whatsappKeys/whatsappSender.routes.js';
router.use('/whatsapp-sender', route7);
export default router;
