import { Router } from 'express';

import { healthCheck, livenessCheck, readinessCheck } from './health.controller.js';

/**
 * Health routes.
 *
 * Mounted OUTSIDE the /api/v1 prefix in app.js. Two reasons:
 *   1. Infrastructure conventionally probes /health, not /api/v1/health.
 *   2. These endpoints must never be versioned. A monitor configured once should
 *      keep working when the API moves to v2.
 *
 * They are also excluded from rate limiting (see middleware/rateLimit.js) and
 * demoted to debug-level logging (see middleware/httpLogger.js), because the
 * platform polls them every few seconds.
 */
const router = Router();

router.get('/', healthCheck);
router.get('/live', livenessCheck);
router.get('/ready', readinessCheck);

export default router;
