export const DEFAULT_MAINTENANCE_MESSAGE =
  'We are performing scheduled maintenance. Please check back soon.';
export const MAINTENANCE_CACHE_TTL_MS = 5_000;

const MAINTENANCE_SETTING_KEYS = [
  'maintenance_enabled',
  'maintenance_mode',
  'maintenance_message',
  'maintenance_start_at',
  'maintenance_end_at',
  'maintenance_updated_by',
  'platform_status',
  'report_timezone',
  'support_email',
  'support_phone',
];

export function sanitizeMaintenanceMessage(value) {
  const message = String(value ?? '')
    .normalize('NFKC')
    .replace(/<[^>]*>/g, ' ')
    .replace(/https?:\/\/\S+|www\.\S+/gi, '')
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
  return message || DEFAULT_MAINTENANCE_MESSAGE;
}

function isEnabled(value) {
  return [true, 'true', '1', 'yes', 'on'].includes(value)
    || String(value ?? '').trim().toLowerCase() === 'true';
}

function parseDate(value) {
  if (!value) return null;
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) ? new Date(milliseconds).toISOString() : null;
}

export function computeMaintenanceState(settings, now = Date.now()) {
  const enabled = isEnabled(settings.maintenance_enabled ?? settings.maintenance_mode);
  const startAt = parseDate(settings.maintenance_start_at);
  const endAt = parseDate(settings.maintenance_end_at);
  const startsInFuture = Boolean(startAt && Date.parse(startAt) > now);
  const notEnded = !endAt || Date.parse(endAt) > now;
  const active = enabled && !startsInFuture && notEnded;
  const state = active ? 'maintenance' : enabled && startsInFuture && notEnded ? 'scheduled' : 'open';
  return {
    enabled,
    active,
    state,
    startAt,
    endAt,
    startedAt: active ? startAt || parseDate(settings.maintenance_updated_at) : null,
    estimatedReturn: active && endAt ? endAt : null,
    durationMs: active && startAt ? Math.max(0, now - Date.parse(startAt)) : null,
  };
}

export async function getMaintenanceSnapshot(app, database, {
  now = Date.now(),
  force = false,
} = {}) {
  const cached = app.locals?.maintenanceStateCache;
  if (!force && cached && cached.expiresAt > now) return cached.snapshot;

  try {
    const result = await database.query(
      `SELECT setting_key, setting_value, version, updated_at
       FROM system_settings
       WHERE setting_key = ANY($1::varchar[])`,
      [MAINTENANCE_SETTING_KEYS],
    );
    const values = {};
    for (const row of result.rows || []) {
      values[row.setting_key] = row.setting_value;
      if (row.setting_key === 'maintenance_enabled') {
        values.maintenance_version = Number(row.version) || 1;
        values.maintenance_updated_at = row.updated_at;
      }
    }
    const state = computeMaintenanceState(values, now);
    const snapshot = {
      available: true,
      ...state,
      message: sanitizeMaintenanceMessage(values.maintenance_message),
      updatedBy: values.maintenance_updated_by || null,
      version: values.maintenance_version || 1,
      timeZone: values.report_timezone || 'UTC',
      supportEmail: values.support_email || '',
      supportPhone: values.support_phone || '',
    };
    app.locals.maintenanceStateCache = {
      snapshot,
      expiresAt: now + MAINTENANCE_CACHE_TTL_MS,
    };
    return snapshot;
  } catch (error) {
    const code = error?.code || error?.name || 'ERROR';
    console.error(`Maintenance settings unavailable; allowing API traffic [${code}].`);
    const snapshot = {
      available: false,
      ...computeMaintenanceState({}, now),
      message: DEFAULT_MAINTENANCE_MESSAGE,
      updatedBy: null,
      version: 1,
      timeZone: 'UTC',
      supportEmail: '',
      supportPhone: '',
    };
    app.locals.maintenanceStateCache = {
      snapshot,
      expiresAt: now + MAINTENANCE_CACHE_TTL_MS,
    };
    return snapshot;
  }
}

export function invalidateMaintenanceCache(app) {
  if (app?.locals) delete app.locals.maintenanceStateCache;
}

export function toPublicMaintenanceStatus(snapshot) {
  return {
    active: snapshot.active,
    message: snapshot.message,
    estimatedReturn: snapshot.estimatedReturn,
    supportEmail: snapshot.supportEmail,
    supportPhone: snapshot.supportPhone,
  };
}
