import { Router } from 'express';

/**
 * The v1 API router.
 *
 * WHY VERSION THE URL
 * -------------------
 * Once a mobile app or a third-party integration is calling us, we can no longer
 * change a response shape without breaking it. A version prefix lets v1 and v2
 * run side by side during a migration, so clients move on their own schedule.
 *
 * Adding it later means rewriting every client. Adding it now costs one path
 * segment. Header-based versioning is the purer alternative, but it is invisible
 * in logs and impossible to test from a browser address bar.
 *
 * Feature routers are mounted here as each module is built:
 *   router.use('/auth', authRoutes);          // Module 1
 *   router.use('/workspaces', workspaceRoutes); // Module 2
 */
const router = Router();

/**
 * GET /api/v1 -- a discovery endpoint.
 *
 * Cheap and genuinely useful: it confirms the prefix is mounted correctly and
 * gives a new developer something to curl before any feature exists.
 */
router.get('/', (_req, res) => {
  res.json({
    success: true,
    data: {
      name: 'TeamSync API',
      version: 'v1',
      documentation: '/api/v1/docs',
    },
  });
});

export default router;
