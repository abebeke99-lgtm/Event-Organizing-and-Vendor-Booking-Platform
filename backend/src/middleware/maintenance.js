import { getMaintenanceSnapshot } from '../lib/maintenance.js';
import { isAuthenticatedAdministrator } from './requireAdmin.js';

const publicAvailabilityPaths = new Set([
  '/api/health',
  '/api/ready',
  '/api/version',
  '/api/availability',
  '/api/platform/availability',
  '/api/platform/providers',
  '/api/platform/oauth/providers',
  '/api/auth/providers',
]);

function requestPath(req) {
  try {
    return new URL(req.originalUrl || req.url, 'http://eventhub.local').pathname.replace(/\/+$/, '') || '/';
  } catch {
    return '/';
  }
}

function isAllowedWithoutSession(pathname, method) {
  if (method === 'OPTIONS') return true;
  if (publicAvailabilityPaths.has(pathname) || pathname === '/api/public/maintenance') return true;
  if (pathname === '/api/auth/login' && method === 'POST') return true;
  if (['/api/auth/me', '/api/auth/logout', '/api/platform/logout'].includes(pathname)) return true;
  if (pathname === '/api/auth/providers' && method === 'GET') return true;
  if (pathname.startsWith('/api/payments/webhook/')) return true;
  if (pathname === '/api/payments/webhook') return true;
  return false;
}

function exposeMaintenanceStatus(res, active) {
  const json = res.json.bind(res);
  res.json = (body) => {
    if (body && typeof body === 'object' && !Array.isArray(body)) {
      return json({ ...body, maintenance: active });
    }
    return json(body);
  };
}

export function createMaintenanceMiddleware({
  database,
  administratorSessionCheck = isAuthenticatedAdministrator,
} = {}) {
  return async function maintenanceMiddleware(req, res, next) {
    const pathname = requestPath(req);
    if (!pathname.startsWith('/api/')) return next();
    if (isAllowedWithoutSession(pathname, String(req.method || 'GET').toUpperCase())) {
      const snapshot = await getMaintenanceSnapshot(req.app, database);
      req.maintenanceSnapshot = snapshot;
      res.locals.maintenance = snapshot.active;
      if (publicAvailabilityPaths.has(pathname)) exposeMaintenanceStatus(res, snapshot.active);
      return next();
    }

    if (pathname === '/api/admin' || pathname.startsWith('/api/admin/')) return next();

    let snapshot = await getMaintenanceSnapshot(req.app, database);
    if (!snapshot.available || !snapshot.active) return next();

    try {
      if (await administratorSessionCheck(req)) return next();
    } catch (error) {
      const code = error?.code || error?.name || 'ERROR';
      console.error(`Administrator session could not be verified during maintenance [${code}].`);
    }

    const now = Date.now();
    const end = snapshot.estimatedReturn ? Date.parse(snapshot.estimatedReturn) : NaN;
    const retryAfter = Number.isFinite(end) && end > now
      ? Math.max(1, Math.ceil((end - now) / 1000))
      : 300;
    res.setHeader('Retry-After', String(retryAfter));
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).json({
      code: 'MAINTENANCE',
      message: snapshot.message,
      estimatedReturn: snapshot.estimatedReturn,
    });
  };
}

export { isAllowedWithoutSession as isMaintenanceRequestAllowed };
