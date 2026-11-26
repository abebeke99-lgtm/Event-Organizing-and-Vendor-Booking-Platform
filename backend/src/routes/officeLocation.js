import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { getRequestId } from '../lib/requestContext.js';
import { auditSeverityForAction, sanitizeAuditDetails } from '../lib/security.js';
import { requirePermission } from '../middleware/rbac.js';

const publicColumns = `office_name, country, region, city, district, street_address,
  building_name, latitude, longitude, google_maps_url`;
const adminColumns = `${publicColumns}, is_published, updated_at`;

const publicLocationSearchLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: 'Too many location searches. Please try again later.',
  },
});

function isDatabaseUnavailable(error) {
  const code = String(error?.code || '').trim();
  return [
    '42P01',
    '08000',
    '08006',
    '08001',
    '57P01',
    '57P02',
    '57P03',
  ].includes(code);
}

function isGoogleMapsUrl(value) {
  if (!value) return true;
  try {
    const url = new URL(value);
    return url.protocol === 'https:'
      && (url.hostname === 'google.com'
        || url.hostname.endsWith('.google.com')
        || url.hostname === 'maps.app.goo.gl'
        || url.hostname === 'goo.gl');
  } catch {
    return false;
  }
}

const coordinate = (minimum, maximum) => z.preprocess(
  (value) => {
    if (typeof value === 'number') return value;
    if (typeof value === 'string' && value.trim()) return Number(value);
    return Number.NaN;
  },
  z.number().finite().min(minimum).max(maximum),
);

const officeLocationSchema = z.object({
  office_name: z.string().trim().min(1).max(160),
  country: z.string().trim().min(1).max(120),
  region: z.string().trim().min(1).max(120),
  city: z.string().trim().min(1).max(120),
  district: z.string().trim().max(120).default(''),
  street_address: z.string().trim().min(1).max(255),
  building_name: z.string().trim().max(160).default(''),
  latitude: coordinate(-90, 90),
  longitude: coordinate(-180, 180),
  google_maps_url: z.string().trim().max(2048).default('').refine(isGoogleMapsUrl, {
    message: 'Enter a secure Google Maps URL.',
  }),
  is_published: z.boolean().default(false),
}).strict();

async function writeAudit(executor, req, location) {
  const action = 'settings.office_location_updated';
  const details = sanitizeAuditDetails({
    officeName: location.office_name,
    city: location.city,
    region: location.region,
    country: location.country,
    latitude: location.latitude,
    longitude: location.longitude,
    isPublished: location.is_published,
  });
  await executor.query(
    `INSERT INTO audit_logs
      (actor_id, action, entity_type, entity_id, details, ip_address, request_id, outcome, severity)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, 'success', $8)`,
    [
      req.admin.id,
      action,
      'office_location',
      '1',
      JSON.stringify(details),
      req.ip || null,
      getRequestId(),
      auditSeverityForAction(action),
    ],
  );
}

function sendValidationError(res, error) {
  return res.status(400).json({
    error: 'Office location information is invalid.',
    details: error.issues.map(({ path, message }) => ({ field: path.join('.'), message })),
  });
}

export function createPublicOfficeLocationRouter({ database }) {
  const router = Router();
  router.get('/', async (_req, res, next) => {
    try {
      const { rows } = await database.query(
        `SELECT ${publicColumns}
         FROM eventhub_office_location
         WHERE id = 1 AND is_published = TRUE`,
      );
      return res.json({ data: rows[0] || null });
    } catch (error) {
      if (isDatabaseUnavailable(error)) {
        return res.status(503).json({
          success: false,
          error: 'Location service is temporarily unavailable. Please try again later.',
          code: 'LOCATION_DATABASE_UNAVAILABLE',
        });
      }
      return next(error);
    }
  });
  return router;
}

export function createPublicLocationSearchRouter() {
  const router = Router();
  router.get('/', publicLocationSearchLimiter, async (req, res) => {
    const parsed = z.object({
      q: z.string().trim().min(2).max(120).transform((value) =>
        value.normalize('NFKC').replace(/[\u0000-\u001F\u007F]/g, '').trim()
      ).pipe(z.string().min(2).max(120)),
    }).safeParse(req.query);

    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: 'Enter a valid location of at least 2 characters.',
        code: 'INVALID_LOCATION_SEARCH',
        details: parsed.error.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }

    const url = new URL('https://nominatim.openstreetmap.org/search');
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('addressdetails', '1');
    url.searchParams.set('limit', '6');
    url.searchParams.set('q', parsed.data.q);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'Accept-Language': 'en',
          'User-Agent': 'EventHub/1.0',
        },
      });
      if (!response.ok) {
        return res.status(503).json({
          success: false,
          error: 'Location service is temporarily unavailable. Please try again later.',
          code: 'LOCATION_PROVIDER_UNAVAILABLE',
        });
      }

      const payload = await response.json();
      if (!Array.isArray(payload)) {
        return res.status(503).json({
          success: false,
          error: 'Location service is temporarily unavailable. Please try again later.',
          code: 'LOCATION_PROVIDER_INVALID_RESPONSE',
        });
      }

      const locations = payload
        .map((entry) => {
          const latitude = Number(entry?.lat);
          const longitude = Number(entry?.lon);
          const address = String(entry?.display_name || '').replace(/[\u0000-\u001F\u007F]/g, '').trim();
          const name = String(entry?.name || address).replace(/[\u0000-\u001F\u007F]/g, '').trim();
          return { name, address, latitude, longitude, type: String(entry?.type || '') };
        })
        .filter((entry) => (
          entry.address
          && Number.isFinite(entry.latitude)
          && entry.latitude >= -90
          && entry.latitude <= 90
          && Number.isFinite(entry.longitude)
          && entry.longitude >= -180
          && entry.longitude <= 180
        ));

      return res.json({ success: true, data: locations });
    } catch (error) {
      if (error?.name === 'AbortError') {
        return res.status(503).json({
          success: false,
          error: 'Location search timed out. Please try again later.',
          code: 'LOCATION_PROVIDER_TIMEOUT',
        });
      }
      return res.status(503).json({
        success: false,
        error: 'Location service is temporarily unavailable. Please try again later.',
        code: 'LOCATION_PROVIDER_UNAVAILABLE',
      });
    } finally {
      clearTimeout(timeout);
    }
  });
  return router;
}

export function createPostgresAdminOfficeLocationRouter({ database }) {
  const router = Router();
  router.get('/', requirePermission('system.settings.manage'), async (_req, res, next) => {
    try {
      const { rows } = await database.query(
        `SELECT ${adminColumns}
         FROM eventhub_office_location
         WHERE id = 1`,
      );
      return res.json({ data: rows[0] || null });
    } catch (error) {
      return next(error);
    }
  });

  router.put('/', requirePermission('system.settings.manage'), async (req, res, next) => {
    const parsed = officeLocationSchema.safeParse(req.body);
    if (!parsed.success) return sendValidationError(res, parsed.error);
    const location = parsed.data;

    try {
      const result = await database.inTransaction(async (transaction) => {
        const { rows } = await transaction.query(
          `INSERT INTO eventhub_office_location
            (id, office_name, country, region, city, district, street_address, building_name,
             latitude, longitude, google_maps_url, is_published, updated_by)
           VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
           ON CONFLICT (id) DO UPDATE SET
             office_name = EXCLUDED.office_name,
             country = EXCLUDED.country,
             region = EXCLUDED.region,
             city = EXCLUDED.city,
             district = EXCLUDED.district,
             street_address = EXCLUDED.street_address,
             building_name = EXCLUDED.building_name,
             latitude = EXCLUDED.latitude,
             longitude = EXCLUDED.longitude,
             google_maps_url = EXCLUDED.google_maps_url,
             is_published = EXCLUDED.is_published,
             updated_by = EXCLUDED.updated_by
           RETURNING ${adminColumns}`,
          [
            location.office_name,
            location.country,
            location.region,
            location.city,
            location.district,
            location.street_address,
            location.building_name,
            location.latitude,
            location.longitude,
            location.google_maps_url,
            location.is_published,
            req.admin.id,
          ],
        );
        await writeAudit(transaction, req, rows[0]);
        return rows[0];
      });
      return res.json({ data: result });
    } catch (error) {
      return next(error);
    }
  });
  return router;
}
