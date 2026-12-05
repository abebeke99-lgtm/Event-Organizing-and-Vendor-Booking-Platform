import { Router } from 'express';
import { getMaintenanceSnapshot, toPublicMaintenanceStatus } from '../lib/maintenance.js';
import { createAuthRateLimiter } from '../middleware/authRateLimit.js';

const publicMaintenanceLimiter = createAuthRateLimiter({
  windowMs: 60 * 1000,
  limit: 30,
  message: 'Too many maintenance status requests. Try again shortly.',
});

export function createPostgresPublicMaintenanceRouter({ database }) {
  const router = Router();

  router.get('/maintenance', publicMaintenanceLimiter, async (req, res) => {
    const snapshot = req.maintenanceSnapshot
      || await getMaintenanceSnapshot(req.app, database);
    res.set('Cache-Control', 'public, max-age=5, stale-while-revalidate=5');
    return res.json(toPublicMaintenanceStatus(snapshot));
  });

  return router;
}
