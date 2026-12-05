import { Router } from 'express';
import bcrypt from 'bcryptjs';
import express from 'express';
import { createHash, randomUUID } from 'node:crypto';
import multer from 'multer';
import { z } from 'zod';
import { normalizeDatabaseAdapter } from '../db.js';
import { hashToken } from '../lib/security.js';
import { getCookieOptions } from '../lib/cookieOptions.js';
import { getRequestId } from '../lib/requestContext.js';
import {
  checkIntegration as runRegisteredIntegrationCheck,
  getIntegrationStatuses as buildIntegrationStatuses,
  summarizeIntegrationStatuses,
} from '../lib/integrationRegistry.js';
import { createR2ObjectKey } from '../lib/r2Storage.js';
import {
  DEFAULT_MAINTENANCE_MESSAGE,
  computeMaintenanceState,
  getMaintenanceSnapshot,
  invalidateMaintenanceCache,
  sanitizeMaintenanceMessage,
} from '../lib/maintenance.js';
import {
  DEFAULT_SYSTEM_SETTINGS,
  SYSTEM_SETTING_SCHEMAS,
  loadSystemSettings,
  mergeSystemSettings,
  serializeSystemSettingValue,
  systemSettingsPatchSchema,
  updateSystemSettingsCache,
} from '../lib/systemSettings.js';
import { auditSeverityForAction, sanitizeAuditDetails } from '../lib/security.js';
import { requirePermission } from '../middleware/rbac.js';
import { createAuthRateLimiter } from '../middleware/authRateLimit.js';
import { validateEmailVerificationConfiguration } from '../lib/passwordResetEmail.js';
import { sendNotificationEmail } from '../lib/notificationService.js';
import {
  ADMIN_NOTIFICATION_EVENTS,
  getDefaultNotificationEventSetting,
  invalidateNotificationSettingsCache,
} from '../lib/adminNotificationService.js';
import { validateProfilePhoto } from '../lib/profilePhoto.js';

const securitySettingKeys = [
  'admin_session_timeout_minutes',
  'security_password_min_length',
  'security_password_max_length',
  'security_require_uppercase',
  'security_require_lowercase',
  'security_require_number',
  'security_require_special',
  'security_max_failed_login_attempts',
  'security_lockout_duration_minutes',
];
const generalSettingKeys = [
  'platform_name',
  'platform_description',
  'branding_logo_url',
  'branding_favicon_url',
  'dashboard_promo_image_url',
  'dashboard_promo_title',
  'dashboard_promo_description',
  'dashboard_promo_button_label',
  'dashboard_promo_button_url',
  'platform_locale',
  'platform_date_format',
  'support_email',
  'support_phone',
  'platform_currency',
  'report_timezone',
  'support_address',
  'support_hours',
  'social_links',
  'office_name',
  'office_latitude',
  'office_longitude',
  'office_directions_url',
  'booking_cancellation_cutoff_hours',
  'booking_rescheduling_enabled',
  'booking_reschedule_cutoff_hours',
  'booking_confirmation_workflow',
  'vendor_require_category',
  'vendor_require_city',
  'vendor_require_description',
  'vendor_verification_status',
  'refund_request_window_days',
  'currencies_in_use',
  'public_registration_enabled',
  'default_registration_role',
  'platform_status',
];
const integrationTestLimiter = createAuthRateLimiter({
  windowMs: 60 * 1000,
  limit: 5,
  message: 'Too many integration tests. Try again later.',
  keyGenerator: (req) => `admin:${req.admin?.id || 'unauthenticated'}`,
});
const integrationEmailTestLimiter = createAuthRateLimiter({
  windowMs: 10 * 60 * 1000,
  limit: 3,
  message: 'Too many test emails. Try again later.',
  keyGenerator: (req) => `admin:${req.admin?.id || 'unauthenticated'}`,
});
const sessionManagementLimiter = createAuthRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  message: 'Too many session management requests. Try again later.',
});
const securityPolicyLimiter = createAuthRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  message: 'Too many security policy attempts. Try again later.',
});
const notificationSettingsLimiter = createAuthRateLimiter({
  windowMs: 10 * 60 * 1000,
  limit: 10,
  message: 'Too many notification settings updates. Try again later.',
  keyGenerator: (req) => `admin:${req.admin?.id || 'unauthenticated'}`,
});
const notificationTestLimiter = createAuthRateLimiter({
  windowMs: 10 * 60 * 1000,
  limit: 3,
  message: 'Too many notification tests. Try again later.',
  keyGenerator: (req) => `admin:${req.admin?.id || 'unauthenticated'}`,
});
const maintenanceStartLimiter = createAuthRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  message: 'Too many maintenance start confirmations. Try again later.',
  keyGenerator: (req) => `admin:${req.admin?.id || 'unauthenticated'}`,
});
const MAINTENANCE_SETTING_KEYS = [
  'maintenance_enabled',
  'maintenance_mode',
  'maintenance_message',
  'maintenance_start_at',
  'maintenance_end_at',
  'maintenance_updated_by',
  'platform_status',
  'report_timezone',
];
const MAINTENANCE_MAX_DURATION_MS = 30 * 24 * 60 * 60 * 1000;
const logoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
});

const consequentialSettings = new Set([
  'public_registration_enabled',
  'default_registration_role',
  'platform_status',
  'maintenance_mode',
  'booking_cancellation_cutoff_hours',
  'booking_rescheduling_enabled',
  'booking_reschedule_cutoff_hours',
  'booking_confirmation_workflow',
  'vendor_require_category',
  'vendor_require_city',
  'vendor_require_description',
  'refund_request_window_days',
]);
const integrationTestQueues = new Map();

async function writeAudit(executor, {
  actorId,
  action,
  entityType,
  entityId = null,
  details,
  ip,
  userAgent,
  outcome = 'success',
}) {
  await executor.query(
    `INSERT INTO audit_logs
      (actor_id, action, entity_type, entity_id, details, ip_address, request_id, user_agent, outcome, severity)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10)`,
    [
      actorId,
      action,
      entityType,
      entityId === null ? null : String(entityId),
      JSON.stringify(sanitizeAuditDetails(details)),
      ip || null,
      getRequestId(),
      userAgent ? String(userAgent).slice(0, 500) : null,
      outcome,
      auditSeverityForAction(action),
    ],
  );
}

async function hasConfirmedPassword(database, userId, password) {
  if (typeof password !== 'string' || password.length < 1 || password.length > 256) return false;
  const result = await database.query('SELECT password_hash FROM users WHERE id = $1', [userId]);
  const hash = result.rows[0]?.password_hash;
  return typeof hash === 'string' && await bcrypt.compare(password, hash);
}

function maintenanceBoolean(value) {
  return value === true || ['true', '1', 'yes', 'on'].includes(String(value ?? '').trim().toLowerCase());
}

function maintenanceSettingsFromRows(rows, now = Date.now()) {
  const values = Object.fromEntries(rows.map((row) => [row.setting_key, row.setting_value]));
  const versionRow = rows.find((row) => row.setting_key === 'maintenance_enabled');
  const version = Number(versionRow?.version) || 1;
  const state = computeMaintenanceState(values, now);
  return {
    ...state,
    enabled: maintenanceBoolean(values.maintenance_enabled ?? values.maintenance_mode),
    message: sanitizeMaintenanceMessage(values.maintenance_message),
    version,
    updatedAt: versionRow?.updated_at || null,
    updatedBy: values.maintenance_updated_by || null,
    timeZone: values.report_timezone || 'UTC',
    platformStatus: values.platform_status || 'open',
  };
}

async function loadMaintenanceSettings(executor, { lock = false } = {}) {
  const result = await executor.query(
    `SELECT setting_key, setting_value, version, updated_at
     FROM system_settings
     WHERE setting_key = ANY($1::varchar[])${lock ? ' FOR UPDATE' : ''}`,
    [MAINTENANCE_SETTING_KEYS],
  );
  return { rows: result.rows || [], settings: maintenanceSettingsFromRows(result.rows || []) };
}

function validateMaintenanceSchedule({ enabled, startAt, endAt, current, now = Date.now() }) {
  if (endAt && !startAt) return 'Add a start time before setting an end time.';
  if (startAt && endAt && Date.parse(endAt) <= Date.parse(startAt)) {
    return 'The maintenance end time must be after the start time.';
  }
  if (!enabled || !startAt) return null;

  const start = Date.parse(startAt);
  const end = endAt ? Date.parse(endAt) : null;
  if (start > now) {
    if (start - now > MAINTENANCE_MAX_DURATION_MS) {
      return 'Maintenance can be scheduled no more than 30 days in advance.';
    }
    if (end && end - start > MAINTENANCE_MAX_DURATION_MS) {
      return 'A maintenance window cannot exceed 30 days.';
    }
    if (end && end <= now) return 'The maintenance end time must be in the future.';
    return null;
  }
  if (!current.active) return 'Use Start now to begin maintenance immediately.';
  if (end && end <= now) return 'The maintenance end time must be in the future.';
  if (end && end - start > MAINTENANCE_MAX_DURATION_MS) {
    return 'A maintenance window cannot exceed 30 days.';
  }
  return null;
}

async function saveMaintenanceSettings(executor, {
  current,
  enabled,
  message,
  startAt,
  endAt,
  actorId,
}) {
  const isActiveNow = computeMaintenanceState({
    maintenance_enabled: enabled,
    maintenance_start_at: startAt || '',
    maintenance_end_at: endAt || '',
  }).active;
  const platformStatus = current.platformStatus === 'locked'
    ? 'locked'
    : isActiveNow ? 'maintenance'
      : current.platformStatus === 'maintenance' ? 'open' : current.platformStatus;
  const nextVersion = current.version + 1;
  const settings = {
    maintenance_enabled: enabled ? 'true' : 'false',
    maintenance_mode: isActiveNow ? 'true' : 'false',
    maintenance_message: message,
    maintenance_start_at: startAt || '',
    maintenance_end_at: endAt || '',
    maintenance_updated_by: String(actorId),
    platform_status: platformStatus,
  };
  for (const [key, value] of Object.entries(settings)) {
    await executor.query(
      `INSERT INTO system_settings (setting_key, setting_value, section, updated_by, version)
       VALUES ($1, $2, 'maintenance', $3, $4)
       ON CONFLICT (setting_key) DO UPDATE
       SET setting_value = EXCLUDED.setting_value,
           section = EXCLUDED.section,
           updated_by = EXCLUDED.updated_by,
           version = EXCLUDED.version,
           updated_at = NOW()`,
      [key, value, actorId, nextVersion],
    );
  }
  return { settings, version: nextVersion };
}

function maintenanceResponse(settings, snapshot = null) {
  const state = snapshot || settings;
  return {
    enabled: settings.enabled,
    active: state.active,
    state: state.state,
    message: settings.message,
    startAt: settings.startAt,
    endAt: settings.endAt,
    estimatedReturn: state.estimatedReturn,
    updatedAt: settings.updatedAt,
    updatedBy: settings.updatedBy,
    version: settings.version,
    timeZone: settings.timeZone,
    readOnlyBackup: {
      supported: false,
      message: 'Automated backup creation and restoration are not available.',
    },
  };
}

function securitySettingsVersion(rows) {
  const versionData = [...rows]
    .sort((left, right) => left.setting_key.localeCompare(right.setting_key))
    .map(({ setting_key: key, setting_value: value, updated_at: updatedAt }) => [key, value, updatedAt]);
  return hashToken(JSON.stringify(versionData));
}

async function loadSecuritySnapshot(database) {
  const result = await database.query(
    `SELECT setting_key, setting_value, updated_at
     FROM system_settings
     WHERE setting_key = ANY($1::varchar[])`,
    [securitySettingKeys],
  );
  return {
    settings: mergeSystemSettings(result.rows),
    version: securitySettingsVersion(result.rows),
    rows: result.rows,
  };
}

function maskIpAddress(value) {
  if (typeof value !== 'string' || !value.trim()) return 'Not reported';
  const ip = value.trim().toLowerCase();
  if (ip.includes('.')) {
    const parts = ip.split('.');
    if (parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part))) {
      return `${parts.slice(0, 3).join('.')}.*`;
    }
    return 'Not reported';
  }
  if (ip.includes(':') && /^[0-9a-f:]+$/.test(ip)) {
    return `${ip.split(':').slice(0, 3).join(':')}:*`;
  }
  return 'Not reported';
}

function safeDeviceLabel(value) {
  const agent = typeof value === 'string' ? value : '';
  const browser = /edg\//i.test(agent) ? 'Edge'
    : /firefox\//i.test(agent) ? 'Firefox'
      : /(?:chrome|chromium)\//i.test(agent) ? 'Chrome'
        : /safari\//i.test(agent) ? 'Safari'
          : 'Unknown browser';
  const platform = /windows/i.test(agent) ? 'Windows'
    : /android/i.test(agent) ? 'Android'
      : /iphone|ipad|ios/i.test(agent) ? 'iOS'
        : /macintosh|mac os/i.test(agent) ? 'macOS'
          : /linux/i.test(agent) ? 'Linux'
            : 'unknown device';
  return `${browser} on ${platform}`;
}

function getIntegrationStatuses(
  req,
  testResults = [],
  emailConfiguration = validateEmailVerificationConfiguration,
  environment = process.env,
) {
  const paymentProviders = req.app.locals.paymentProviders || {};
  const paymentProvider = req.app.locals.paymentProvider
    || Object.values(paymentProviders).find((provider) => provider?.name);
  return buildIntegrationStatuses({
    runtime: {
      paymentProvider,
      paymentProviders,
      storage: req.app.locals.r2Storage,
    },
    testResults,
    environment,
    emailConfiguration: emailConfiguration(environment),
  });
}

function queueIntegrationTest(integration, work) {
  const previous = integrationTestQueues.get(integration) || Promise.resolve();
  const next = previous.catch(() => {}).then(work);
  integrationTestQueues.set(integration, next);
  return next.finally(() => {
    if (integrationTestQueues.get(integration) === next) integrationTestQueues.delete(integration);
  });
}

function safeIntegrationFailure(error) {
  const code = String(error?.code || '').toLowerCase();
  const message = String(error?.message || '').toLowerCase();
  if (/auth|credential|unauthorized|forbidden|signature/.test(`${code} ${message}`)) {
    return { status: 'failed', message: 'Authentication failed.' };
  }
  if (/timeout|timed out|etimedout|abort/.test(`${code} ${message}`)) {
    return { status: 'failed', message: 'The connection timed out.' };
  }
  if (/enotfound|econnrefused|econnreset|network|unavailable/.test(`${code} ${message}`)) {
    return { status: 'failed', message: 'The service could not be reached.' };
  }
  if (/invalid|configuration|malformed|unsupported/.test(`${code} ${message}`)) {
    return { status: 'failed', message: 'The configuration is invalid.' };
  }
  return { status: 'failed', message: 'The integration test failed.' };
}

function emailDeliveryStatus(integration) {
  if (!integration?.configured) return 'not_configured';
  return integration.status === 'failed' ? 'needs_attention' : 'configured';
}

async function persistIntegrationTest(database, req, {
  integration,
  status,
  message,
  durationMs,
}) {
  const testedAt = new Date();
  await database.inTransaction(async (transaction) => {
    await transaction.query(
      `INSERT INTO integration_test_results
        (integration_key, status, tested_at, duration_ms, safe_message, tested_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (integration_key) DO UPDATE SET
         status = EXCLUDED.status,
         tested_at = EXCLUDED.tested_at,
         duration_ms = EXCLUDED.duration_ms,
         safe_message = EXCLUDED.safe_message,
         tested_by = EXCLUDED.tested_by`,
      [integration, status, testedAt, durationMs, message, req.admin.id],
    );
    await writeAudit(transaction, {
      actorId: req.admin.id,
      action: 'system.integration_tested',
      entityType: 'integration',
      entityId: integration,
      details: { integration, status, durationMs },
      ip: req.ip,
      userAgent: req.get('user-agent'),
      outcome: status === 'failed' ? 'failure' : 'success',
    });
  });
  return testedAt.toISOString();
}

function validationError(res, error) {
  return res.status(400).json({
    error: 'One or more settings are invalid or unsupported.',
    details: error.issues.map(({ path, message }) => ({ field: path.join('.'), message })),
  });
}

function setupSectionStatus(settings, section, integrations) {
  switch (section) {
    case 'platform':
      return settings.platform_name && settings.platform_description && settings.platform_currency && settings.report_timezone
        ? 'configured'
        : 'not_configured';
    case 'office':
      return settings.office_latitude !== '' && settings.office_longitude !== '' && settings.support_address
        ? 'configured'
        : settings.office_latitude !== '' || settings.office_longitude !== '' || settings.support_address
          ? 'attention'
          : 'not_configured';
    case 'contact':
      return settings.support_email && settings.support_phone
        ? 'configured'
        : 'not_configured';
    case 'booking':
      return Number.isFinite(Number(settings.booking_cancellation_cutoff_hours))
        && ['vendor_acceptance', 'administrator_approval'].includes(settings.booking_confirmation_workflow)
        ? 'configured'
        : 'attention';
    case 'vendors':
      return ['always', 'payouts_only', 'optional'].includes(settings.vendor_verification_status)
        ? 'configured'
        : 'not_configured';
    case 'payments':
      return integrations?.payment?.configured
        ? 'configured'
        : 'attention';
    case 'registration':
      return typeof settings.public_registration_enabled === 'boolean'
        && settings.default_registration_role === 'customer'
        ? 'configured'
        : 'attention';
    default:
      return 'not_configured';
  }
}

export function createPostgresAdminSettingsRouter({
  database,
  emailVerificationConfiguration = validateEmailVerificationConfiguration,
  integrationCheck = runRegisteredIntegrationCheck,
  environment = process.env,
  storage = null,
}) {
  const normalizedDatabase = normalizeDatabaseAdapter(database);
  if (!normalizedDatabase || typeof normalizedDatabase.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }
  const router = Router();
  const readIntegrationStatuses = (req, testResults = []) => getIntegrationStatuses(
    req,
    testResults,
    emailVerificationConfiguration,
    environment,
  );
  const readInAppNotificationStatus = async (req) => {
    try {
      await normalizedDatabase.query('SELECT 1 FROM notifications LIMIT 1');
      return {
        supported: true,
        configured: true,
        status: 'configured',
        reason: null,
        effect: null,
      };
    } catch (error) {
      req.log?.warn?.('Notification storage health check failed.', {
        errorCode: String(error?.code || error?.name || 'UNKNOWN'),
      });
      return {
        supported: true,
        configured: false,
        status: 'not_configured',
        reason: error?.code === '42P01'
          ? 'The notifications table is unavailable.'
          : 'Notification storage could not be checked.',
        effect: 'In-app notifications cannot be stored while notification storage is unavailable.',
      };
    }
  };
  const readNotificationChannelStatuses = async (req, testResults = null) => {
    const [inApp, integrationResults] = await Promise.all([
      readInAppNotificationStatus(req),
      testResults
        ? Promise.resolve(testResults)
        : normalizedDatabase.query(
          `SELECT integration_key, status, tested_at, duration_ms, safe_message, tested_by
           FROM integration_test_results`,
        ).then((result) => result.rows),
    ]);
    const emailIntegration = readIntegrationStatuses(req, integrationResults)
      .find(({ id }) => id === 'email');
    const emailStatus = emailDeliveryStatus(emailIntegration);
    return {
      inApp,
      email: {
        supported: true,
        configured: Boolean(emailIntegration?.configured),
        status: emailStatus,
        reason: emailStatus === 'not_configured'
          ? 'Required SMTP environment variables are missing or invalid.'
          : emailStatus === 'needs_attention'
            ? 'The most recent SMTP connection test failed.'
            : null,
        effect: emailStatus === 'not_configured'
          ? 'Notifications are delivered in-app only until email is configured.'
          : emailStatus === 'needs_attention'
            ? 'Notifications continue in-app while email delivery needs attention.'
            : null,
      },
      sms: {
        supported: false,
        configured: false,
        status: 'not_supported',
        reason: 'This deployment has no SMS provider.',
        effect: null,
      },
    };
  };
  const notificationEventUpdateSchema = z.object({
    eventKey: z.string().min(1).max(120),
    inAppEnabled: z.boolean(),
    emailEnabled: z.boolean(),
    recipientMode: z.enum(['all_admins', 'selected_admins', 'custom_emails']),
    recipientAdminIds: z.array(z.string().regex(/^\d+$/)).max(500),
    recipientEmails: z.array(z.string().trim().email().max(254)).max(5),
    groupWindowMinutes: z.number().int().min(0).max(60),
    version: z.number().int().positive(),
  }).strict();
  const notificationSettingsUpdateSchema = z.object({
    version: z.number().int().positive(),
    groupingEnabled: z.boolean(),
    digestTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).nullable(),
    events: z.array(notificationEventUpdateSchema).min(1),
  }).strict();
  const readNotificationSettings = async (req) => {
    const [eventSettings, preferences, administrators, integrationTests] = await Promise.all([
      normalizedDatabase.query(
        `SELECT event_key, in_app_enabled, email_enabled, recipient_mode,
                recipient_admin_ids, recipient_emails, group_window_minutes, version, updated_at
         FROM notification_event_settings`,
      ),
      normalizedDatabase.query(
        `SELECT grouping_enabled, digest_time, version, updated_at
         FROM notification_delivery_preferences WHERE id = 1`,
      ),
      normalizedDatabase.query(
        `SELECT DISTINCT u.id, u.full_name, u.email
         FROM users u
         JOIN user_roles ur ON ur.user_id = u.id
         JOIN roles r ON r.id = ur.role_id
         WHERE u.status = 'active' AND r.is_active = TRUE
           AND (r.is_admin = TRUE OR r.is_super_admin = TRUE
             OR LOWER(TRIM(r.name)) IN ('admin', 'administrator', 'super administrator', 'super_admin', 'super-admin'))
         ORDER BY u.id`,
      ),
      normalizedDatabase.query(
        `SELECT integration_key, status, tested_at, duration_ms, safe_message, tested_by
         FROM integration_test_results`,
      ),
    ]);
    const settingsByKey = new Map(eventSettings.rows.map((row) => [row.event_key, row]));
    const activeAdminIds = administrators.rows.map((admin) => String(admin.id));
    const events = Object.entries(ADMIN_NOTIFICATION_EVENTS).map(([eventKey, definition]) => {
      const saved = settingsByKey.get(eventKey);
      const settings = saved
        ? {
          eventKey,
          inAppEnabled: Boolean(saved.in_app_enabled),
          emailEnabled: Boolean(saved.email_enabled),
          recipientMode: saved.recipient_mode,
          recipientAdminIds: (saved.recipient_admin_ids || []).map(String),
          recipientEmails: saved.recipient_emails || [],
          groupWindowMinutes: Number(saved.group_window_minutes),
          version: Number(saved.version),
        }
        : getDefaultNotificationEventSetting(eventKey);
      const recipientCount = settings.recipientMode === 'custom_emails'
        ? settings.recipientEmails.length
        : settings.recipientMode === 'selected_admins'
          ? administrators.rows.filter((admin) => settings.recipientAdminIds.includes(String(admin.id))).length
          : administrators.rows.length;
      return {
        ...definition,
        ...settings,
        recipientCount,
        updatedAt: saved?.updated_at || null,
      };
    });
    const channels = await readNotificationChannelStatuses(req, integrationTests.rows);
    const savedPreferences = preferences.rows[0];
    return {
      data: {
        events,
        preferences: {
          groupingEnabled: savedPreferences?.grouping_enabled !== false,
          digestTime: savedPreferences?.digest_time
            ? String(savedPreferences.digest_time).slice(0, 5)
            : null,
          version: Number(savedPreferences?.version) || 1,
          updatedAt: savedPreferences?.updated_at || null,
        },
        administrators: administrators.rows.map((admin) => ({
          id: String(admin.id),
          name: admin.full_name,
          email: admin.email,
        })),
        channels,
      },
    };
  };
  const notificationValidationError = (res, message, errors) => (
    res.status(400).json({ message, errors })
  );
  const notificationTestFailureCategory = (error) => {
    const code = String(error?.code || error?.name || '').toLowerCase();
    if (/auth|credential|unauthorized|forbidden/.test(code)) return 'authentication_failed';
    if (/timeout|abort/.test(code)) return 'timeout';
    if (/enotfound|econn|network|unavailable/.test(code)) return 'connection_failed';
    return 'delivery_failed';
  };

  const maintenanceUpdateSchema = z.object({
    enabled: z.boolean(),
    message: z.string().max(300).transform(sanitizeMaintenanceMessage).pipe(z.string().min(1).max(300)),
    startAt: z.string().datetime({ offset: true }).nullable(),
    endAt: z.string().datetime({ offset: true }).nullable(),
    expectedVersion: z.number().int().positive(),
  }).strict();
  const maintenanceStartSchema = z.object({
    currentPassword: z.string().min(1).max(256),
    endAt: z.string().datetime({ offset: true }).nullable().optional(),
    expectedVersion: z.number().int().positive(),
  }).strict();
  const maintenanceEndSchema = z.object({
    expectedVersion: z.number().int().positive(),
  }).strict();

  router.get('/settings/maintenance', requirePermission('system.settings.manage'), async (req, res, next) => {
    try {
      const { settings } = await loadMaintenanceSettings(database);
      return res.json({ data: maintenanceResponse(settings) });
    } catch (error) {
      return next(error);
    }
  });

  router.put('/settings/maintenance', requirePermission('system.settings.manage'), async (req, res, next) => {
    const parsed = maintenanceUpdateSchema.safeParse(req.body);
    if (!parsed.success) return validationError(res, parsed.error);
    const draft = parsed.data;
    const startAt = draft.startAt ? new Date(draft.startAt).toISOString() : null;
    const endAt = draft.endAt ? new Date(draft.endAt).toISOString() : null;

    try {
      const result = await database.inTransaction(async (transaction) => {
        const { settings: current } = await loadMaintenanceSettings(transaction, { lock: true });
        if (draft.expectedVersion !== current.version) {
          return { conflict: true, settings: current };
        }
        const scheduleError = validateMaintenanceSchedule({
          enabled: draft.enabled,
          startAt,
          endAt,
          current,
        });
        if (scheduleError) return { invalid: scheduleError };
        const nextValues = {
          enabled: draft.enabled,
          message: draft.message,
          startAt,
          endAt,
        };
        const changes = ['enabled', 'message', 'startAt', 'endAt']
          .filter((key) => current[key] !== nextValues[key])
          .map((key) => ({ key, from: current[key], to: nextValues[key] }));
        if (!changes.length) return { settings: current };

        const saved = await saveMaintenanceSettings(transaction, {
          current,
          ...nextValues,
          actorId: req.admin.id,
        });
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'maintenance.settings.updated',
          entityType: 'system_settings',
          details: { changes, version: saved.version },
          ip: req.ip,
          userAgent: req.get('user-agent'),
        });
        return { saved, nextValues, current };
      });

      if (result.conflict) {
        return res.status(409).json({
          error: 'Maintenance settings changed in another session. Reload and try again.',
          code: 'MAINTENANCE_VERSION_CONFLICT',
          data: maintenanceResponse(result.settings),
        });
      }
      if (result.invalid) return res.status(400).json({ error: result.invalid });
      if (result.saved) {
        invalidateMaintenanceCache(req.app);
        updateSystemSettingsCache(req.app, {
          maintenance_enabled: result.nextValues.enabled,
          maintenance_mode: computeMaintenanceState({
            maintenance_enabled: result.nextValues.enabled,
            maintenance_start_at: result.nextValues.startAt || '',
            maintenance_end_at: result.nextValues.endAt || '',
          }).active,
          maintenance_message: result.nextValues.message,
          maintenance_start_at: result.nextValues.startAt || '',
          maintenance_end_at: result.nextValues.endAt || '',
          maintenance_updated_by: String(req.admin.id),
          platform_status: result.current.platformStatus === 'locked'
            ? 'locked'
            : computeMaintenanceState({
              maintenance_enabled: result.nextValues.enabled,
              maintenance_start_at: result.nextValues.startAt || '',
              maintenance_end_at: result.nextValues.endAt || '',
            }).active ? 'maintenance'
              : result.current.platformStatus === 'maintenance' ? 'open' : result.current.platformStatus,
        });
        const { settings } = await loadMaintenanceSettings(database);
        return res.json({ data: maintenanceResponse(settings) });
      }
      return res.json({ data: maintenanceResponse(result.settings) });
    } catch (error) {
      return next(error);
    }
  });

  router.post(
    '/settings/maintenance/start-now',
    maintenanceStartLimiter,
    requirePermission('system.settings.manage'),
    async (req, res, next) => {
      const parsed = maintenanceStartSchema.safeParse(req.body);
      if (!parsed.success) return validationError(res, parsed.error);
      const endAt = parsed.data.endAt ? new Date(parsed.data.endAt).toISOString() : null;
      const now = Date.now();
      if (endAt && (Date.parse(endAt) <= now || Date.parse(endAt) - now > MAINTENANCE_MAX_DURATION_MS)) {
        return res.status(400).json({ error: 'The estimated return time must be within the next 30 days.' });
      }

      try {
        const result = await database.inTransaction(async (transaction) => {
          const { settings: current } = await loadMaintenanceSettings(transaction, { lock: true });
          if (parsed.data.expectedVersion !== current.version) {
            return { conflict: true, settings: current };
          }
          if (!await hasConfirmedPassword(transaction, req.admin.id, parsed.data.currentPassword)) {
            await writeAudit(transaction, {
              actorId: req.admin.id,
              action: 'maintenance.start.confirmation_failed',
              entityType: 'system_settings',
              details: { operation: 'start_now' },
              ip: req.ip,
              userAgent: req.get('user-agent'),
              outcome: 'failure',
            });
            return { invalidPassword: true };
          }
          const nextValues = {
            enabled: true,
            message: current.message,
            startAt: new Date().toISOString(),
            endAt,
          };
          const saved = await saveMaintenanceSettings(transaction, {
            current,
            ...nextValues,
            actorId: req.admin.id,
          });
          await writeAudit(transaction, {
            actorId: req.admin.id,
            action: 'maintenance.started',
            entityType: 'system_settings',
            details: {
              changes: [
                { key: 'enabled', from: current.enabled, to: true },
                { key: 'startAt', from: current.startAt, to: nextValues.startAt },
                { key: 'endAt', from: current.endAt, to: endAt },
              ],
              version: saved.version,
            },
            ip: req.ip,
            userAgent: req.get('user-agent'),
          });
          return { saved };
        });
        if (result.conflict) {
          return res.status(409).json({
            error: 'Maintenance settings changed in another session. Reload and try again.',
            code: 'MAINTENANCE_VERSION_CONFLICT',
            data: maintenanceResponse(result.settings),
          });
        }
        if (result.invalidPassword) return res.status(401).json({ error: 'Password confirmation failed.' });
        invalidateMaintenanceCache(req.app);
        updateSystemSettingsCache(req.app, {
          maintenance_enabled: true,
          maintenance_mode: true,
          maintenance_start_at: new Date().toISOString(),
          maintenance_end_at: endAt || '',
          maintenance_updated_by: String(req.admin.id),
          platform_status: 'maintenance',
        });
        const { settings } = await loadMaintenanceSettings(database);
        return res.json({ data: maintenanceResponse(settings) });
      } catch (error) {
        return next(error);
      }
    },
  );

  router.post('/settings/maintenance/end-now', requirePermission('system.settings.manage'), async (req, res, next) => {
    const parsed = maintenanceEndSchema.safeParse(req.body);
    if (!parsed.success) return validationError(res, parsed.error);
    try {
      const result = await database.inTransaction(async (transaction) => {
        const { settings: current } = await loadMaintenanceSettings(transaction, { lock: true });
        if (parsed.data.expectedVersion !== current.version) {
          return { conflict: true, settings: current };
        }
        if (!current.enabled && !current.startAt && !current.endAt) return { settings: current };
        const nextValues = {
          enabled: false,
          message: current.message,
          startAt: null,
          endAt: null,
        };
        const saved = await saveMaintenanceSettings(transaction, {
          current,
          ...nextValues,
          actorId: req.admin.id,
        });
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'maintenance.ended',
          entityType: 'system_settings',
          details: {
            changes: [
              { key: 'enabled', from: current.enabled, to: false },
              { key: 'startAt', from: current.startAt, to: null },
              { key: 'endAt', from: current.endAt, to: null },
            ],
            version: saved.version,
          },
          ip: req.ip,
          userAgent: req.get('user-agent'),
        });
        return { saved };
      });
      if (result.conflict) {
        return res.status(409).json({
          error: 'Maintenance settings changed in another session. Reload and try again.',
          code: 'MAINTENANCE_VERSION_CONFLICT',
          data: maintenanceResponse(result.settings),
        });
      }
      if (result.saved) {
        invalidateMaintenanceCache(req.app);
        updateSystemSettingsCache(req.app, {
          maintenance_enabled: false,
          maintenance_mode: false,
          maintenance_start_at: '',
          maintenance_end_at: '',
          maintenance_updated_by: String(req.admin.id),
          platform_status: result.settings.platformStatus === 'locked' ? 'locked' : 'open',
        });
      }
      const { settings } = await loadMaintenanceSettings(database);
      return res.json({ data: maintenanceResponse(settings) });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/settings/defaults', requirePermission('system.settings.manage'), (_req, res) => {
    return res.json({ data: DEFAULT_SYSTEM_SETTINGS });
  });

  router.get('/settings/general/status', requirePermission('system.settings.manage'), async (req, res, next) => {
    try {
      const settings = await loadSystemSettings(database, generalSettingKeys);
      const integrations = Object.fromEntries(
        readIntegrationStatuses(req).map((integration) => [integration.id, integration]),
      );
      const sections = {
        platform: setupSectionStatus(settings, 'platform', integrations),
        office: setupSectionStatus(settings, 'office', integrations),
        contact: setupSectionStatus(settings, 'contact', integrations),
        booking: setupSectionStatus(settings, 'booking', integrations),
        vendors: setupSectionStatus(settings, 'vendors', integrations),
        payments: setupSectionStatus(settings, 'payments', integrations),
        registration: setupSectionStatus(settings, 'registration', integrations),
        storage: integrations.r2?.configured ? 'configured' : 'not_configured',
      };
      return res.json({ data: { sections } });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/system/status', requirePermission('system.settings.manage'), async (req, res, next) => {
    const checkedAt = Date.now();
    try {
      await database.query('SELECT 1');
      const integrations = readIntegrationStatuses(req);
      return res.json({
        data: {
          applicationStatus: 'healthy',
          apiStatus: 'operational',
          databaseStatus: 'connected',
          databaseMode: process.env.NODE_ENV === 'production'
            ? 'production'
            : process.env.EVENTHUB_DEV_DATABASE_MODE || 'development',
          activeIntegrations: summarizeIntegrationStatuses(integrations).activeIntegrations,
          applicationVersion: process.env.APP_VERSION || process.env.npm_package_version || null,
          environment: process.env.NODE_ENV || 'development',
          checkedAt: new Date().toISOString(),
          latencyMs: Date.now() - checkedAt,
        },
      });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/settings/email-verification-status', requirePermission('system.settings.manage'), async (req, res, next) => {
    try {
      const integrationTests = await normalizedDatabase.query(
        `SELECT integration_key, status, tested_at, duration_ms, safe_message, tested_by
         FROM integration_test_results`,
      );
      const email = readIntegrationStatuses(req, integrationTests.rows)
        .find(({ id }) => id === 'email');
      return res.json({
        emailVerificationConfigured: Boolean(email?.configured),
        emailStatus: emailDeliveryStatus(email),
      });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/settings/notification-channel-status', requirePermission('system.settings.manage'), async (req, res, next) => {
    try {
      return res.json({ channels: await readNotificationChannelStatuses(req) });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/settings/notifications', requirePermission('system.settings.manage'), async (req, res, next) => {
    try {
      return res.json(await readNotificationSettings(req));
    } catch (error) {
      return next(error);
    }
  });

  router.put(
    '/settings/notifications',
    notificationSettingsLimiter,
    requirePermission('system.settings.manage'),
    async (req, res, next) => {
      const parsed = notificationSettingsUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        const errors = Object.fromEntries(parsed.error.issues.map(({ path, message }) => [
          path.join('.') || 'settings',
          message,
        ]));
        return notificationValidationError(res, 'Notification settings are invalid.', errors);
      }

      const update = parsed.data;
      const knownEventKeys = Object.keys(ADMIN_NOTIFICATION_EVENTS);
      const errors = {};
      if (update.events.length !== knownEventKeys.length
        || new Set(update.events.map(({ eventKey }) => eventKey)).size !== update.events.length
        || update.events.some(({ eventKey }) => !knownEventKeys.includes(eventKey))) {
        errors.events = 'Include each supported notification event exactly once.';
      }
      const currentSettings = await readNotificationSettings(req);
      const emailConfigured = currentSettings.data.channels.email.configured;
      if (!emailConfigured && update.digestTime) {
        errors.digestTime = 'Configure Email before enabling a daily digest.';
      }

      const requestedAdminIds = [...new Set(update.events.flatMap(({ recipientAdminIds }) => recipientAdminIds))];
      let activeAdminIds = [];
      if (requestedAdminIds.length) {
        const activeAdmins = await normalizedDatabase.query(
          `SELECT DISTINCT u.id
           FROM users u
           JOIN user_roles ur ON ur.user_id = u.id
           JOIN roles r ON r.id = ur.role_id
           WHERE u.status = 'active' AND r.is_active = TRUE
             AND (r.is_admin = TRUE OR r.is_super_admin = TRUE
               OR LOWER(TRIM(r.name)) IN ('admin', 'administrator', 'super administrator', 'super_admin', 'super-admin'))
             AND u.id = ANY($1::bigint[])`,
          [requestedAdminIds],
        );
        activeAdminIds = activeAdmins.rows.map(({ id }) => String(id));
      }

      for (const [index, event] of update.events.entries()) {
        const field = `events.${index}`;
        if (!knownEventKeys.includes(event.eventKey)) {
          errors[`${field}.eventKey`] = 'Choose a supported notification event.';
          continue;
        }
        if (event.emailEnabled && !emailConfigured) {
          errors[`${field}.emailEnabled`] = 'Configure Email before enabling email notifications.';
        }
        if (event.recipientMode === 'custom_emails' && !emailConfigured) {
          errors[`${field}.recipientMode`] = 'Custom email recipients require configured Email delivery.';
        }
        if (event.recipientMode === 'selected_admins' && event.recipientAdminIds.length === 0) {
          errors[`${field}.recipientAdminIds`] = 'Select at least one active administrator.';
        }
        if (event.recipientAdminIds.some((id) => !activeAdminIds.includes(id))) {
          errors[`${field}.recipientAdminIds`] = 'Recipients must be active administrator accounts.';
        }
        if (new Set(event.recipientEmails.map((email) => email.toLowerCase())).size !== event.recipientEmails.length) {
          errors[`${field}.recipientEmails`] = 'Email recipients must be unique.';
        }
        if (event.recipientMode === 'custom_emails' && event.recipientEmails.length === 0) {
          errors[`${field}.recipientEmails`] = 'Add at least one custom email address.';
        }
        if (event.recipientMode !== 'custom_emails' && event.recipientEmails.length > 0) {
          errors[`${field}.recipientEmails`] = 'Custom email addresses require the custom recipients mode.';
        }
        if (event.recipientMode !== 'selected_admins' && event.recipientAdminIds.length > 0) {
          errors[`${field}.recipientAdminIds`] = 'Administrator IDs require the selected administrators mode.';
        }
        if (ADMIN_NOTIFICATION_EVENTS[event.eventKey]?.severity === 'Critical' && !event.inAppEnabled) {
          errors[`${field}.inAppEnabled`] = 'Critical in-app notifications cannot be disabled.';
        }
      }
      if (Object.keys(errors).length) {
        return notificationValidationError(res, 'Notification settings are invalid.', errors);
      }

      const auditSafeSettings = (value) => ({
        inAppEnabled: value.inAppEnabled,
        emailEnabled: value.emailEnabled,
        recipientMode: value.recipientMode,
        recipientAdminIds: value.recipientAdminIds,
        recipientEmailHashes: value.recipientEmails.map((email) => createHash('sha256')
          .update(email.toLowerCase())
          .digest('hex')),
        groupWindowMinutes: value.groupWindowMinutes,
      });
      try {
        const result = await normalizedDatabase.inTransaction(async (transaction) => {
          await transaction.query(
            "SELECT pg_advisory_xact_lock(hashtext('eventhub-notification-settings')::bigint)",
          );
          const [currentEvents, currentPreferences] = await Promise.all([
            transaction.query(
              `SELECT event_key, in_app_enabled, email_enabled, recipient_mode,
                      recipient_admin_ids, recipient_emails, group_window_minutes, version
               FROM notification_event_settings FOR UPDATE`,
            ),
            transaction.query(
              `SELECT grouping_enabled, digest_time, version
               FROM notification_delivery_preferences WHERE id = 1 FOR UPDATE`,
            ),
          ]);
          const savedByKey = new Map(currentEvents.rows.map((row) => [row.event_key, row]));
          const oldPreferences = currentPreferences.rows[0] || {
            grouping_enabled: true,
            digest_time: null,
            version: 1,
          };
          if (Number(oldPreferences.version) !== update.version
            || update.events.some(({ eventKey, version }) => (
              Number(savedByKey.get(eventKey)?.version || 1) !== version
            ))) {
            return { conflict: true };
          }

          const changedEvents = [];
          for (const event of update.events) {
            const oldRow = savedByKey.get(event.eventKey);
            const oldValue = oldRow
              ? {
                inAppEnabled: Boolean(oldRow.in_app_enabled),
                emailEnabled: Boolean(oldRow.email_enabled),
                recipientMode: oldRow.recipient_mode,
                recipientAdminIds: (oldRow.recipient_admin_ids || []).map(String),
                recipientEmails: oldRow.recipient_emails || [],
                groupWindowMinutes: Number(oldRow.group_window_minutes),
              }
              : getDefaultNotificationEventSetting(event.eventKey);
            const newValue = {
              inAppEnabled: event.inAppEnabled,
              emailEnabled: event.emailEnabled,
              recipientMode: event.recipientMode,
              recipientAdminIds: event.recipientAdminIds,
              recipientEmails: event.recipientEmails.map((email) => email.toLowerCase()),
              groupWindowMinutes: event.groupWindowMinutes,
            };
            if (JSON.stringify(oldValue) === JSON.stringify(newValue)) continue;
            await transaction.query(
              `INSERT INTO notification_event_settings
                 (event_key, in_app_enabled, email_enabled, recipient_mode,
                  recipient_admin_ids, recipient_emails, group_window_minutes,
                  version, updated_by, updated_at)
               VALUES ($1, $2, $3, $4, $5::bigint[], $6::text[], $7, 2, $8, NOW())
               ON CONFLICT (event_key) DO UPDATE SET
                 in_app_enabled = EXCLUDED.in_app_enabled,
                 email_enabled = EXCLUDED.email_enabled,
                 recipient_mode = EXCLUDED.recipient_mode,
                 recipient_admin_ids = EXCLUDED.recipient_admin_ids,
                 recipient_emails = EXCLUDED.recipient_emails,
                 group_window_minutes = EXCLUDED.group_window_minutes,
                 version = notification_event_settings.version + 1,
                 updated_by = EXCLUDED.updated_by,
                 updated_at = NOW()`,
              [
                event.eventKey,
                newValue.inAppEnabled,
                newValue.emailEnabled,
                newValue.recipientMode,
                newValue.recipientAdminIds,
                newValue.recipientEmails,
                newValue.groupWindowMinutes,
                req.admin.id,
              ],
            );
            await writeAudit(transaction, {
              actorId: req.admin.id,
              action: 'notification.settings_updated',
              entityType: 'notification_event_settings',
              entityId: event.eventKey,
              details: { old: auditSafeSettings(oldValue), new: auditSafeSettings(newValue) },
              ip: req.ip,
              userAgent: req.get('user-agent'),
            });
            changedEvents.push(event.eventKey);
          }

          const oldDigestTime = oldPreferences.digest_time
            ? String(oldPreferences.digest_time).slice(0, 5)
            : null;
          const preferencesChanged = oldPreferences.grouping_enabled !== update.groupingEnabled
            || oldDigestTime !== update.digestTime;
          if (preferencesChanged) {
            await transaction.query(
              `INSERT INTO notification_delivery_preferences
                 (id, grouping_enabled, digest_time, version, updated_by, updated_at)
               VALUES (1, $1, $2::time, 2, $3, NOW())
               ON CONFLICT (id) DO UPDATE SET
                 grouping_enabled = EXCLUDED.grouping_enabled,
                 digest_time = EXCLUDED.digest_time,
                 version = notification_delivery_preferences.version + 1,
                 updated_by = EXCLUDED.updated_by,
                 updated_at = NOW()`,
              [update.groupingEnabled, update.digestTime, req.admin.id],
            );
            await writeAudit(transaction, {
              actorId: req.admin.id,
              action: 'notification.delivery_preferences_updated',
              entityType: 'notification_delivery_preferences',
              entityId: '1',
              details: {
                old: { groupingEnabled: oldPreferences.grouping_enabled, digestTime: oldDigestTime },
                new: { groupingEnabled: update.groupingEnabled, digestTime: update.digestTime },
              },
              ip: req.ip,
              userAgent: req.get('user-agent'),
            });
          }
          return { conflict: false, changedEvents };
        });
        if (result.conflict) {
          return res.status(409).json({
            message: 'Settings were changed by someone else. Reload to continue.',
          });
        }
        for (const eventKey of result.changedEvents) invalidateNotificationSettingsCache(eventKey);
        return res.json(await readNotificationSettings(req));
      } catch (error) {
        return next(error);
      }
    },
  );

  router.post(
    '/settings/notifications/:eventKey/test',
    requirePermission('system.settings.manage'),
    requirePermission('notifications.manage'),
    notificationTestLimiter,
    async (req, res, next) => {
      const eventKey = String(req.params.eventKey);
      const definition = ADMIN_NOTIFICATION_EVENTS[eventKey];
      if (!definition) {
        return notificationValidationError(res, 'The notification event is not supported.', {
          eventKey: 'Choose a supported notification event.',
        });
      }
      try {
        const settingsSnapshot = await readNotificationSettings(req);
        const emailConfigured = settingsSnapshot.data.channels.email.configured;
        const testId = randomUUID();
        const testText = {
          title: `Test: ${definition.title}`,
          message: 'This is a test notification. No user data was used.',
        };
        const inserted = await normalizedDatabase.query(
          `INSERT INTO notifications
             (user_id, title, message, notification_type, related_entity_type, related_entity_id,
              idempotency_key, delivery_channel, delivery_status)
           VALUES ($1, $2, $3, 'system', 'notification_test', $4, $5, 'in_app', 'delivered')
           RETURNING id`,
          [
            req.admin.id,
            testText.title,
            testText.message,
            testId,
            `notification-test:${eventKey}:${req.admin.id}:${testId}`,
          ],
        );
        const notificationId = inserted.rows[0].id;
        await normalizedDatabase.query(
          `INSERT INTO notification_history (notification_id, actor_id, action, details)
           VALUES ($1, $2, 'created', $3::jsonb)`,
          [notificationId, req.admin.id, JSON.stringify({ eventKey, test: true, channel: 'in_app' })],
        );
        await normalizedDatabase.query(
          `INSERT INTO notification_delivery_log
             (notification_id, event_key, entity_id, channel, recipient_ref, status, attempts)
           VALUES ($1, $2, $3, 'in_app', $4, 'delivered', 1)`,
          [notificationId, `test:${eventKey}`, testId, `admin:${req.admin.id}`],
        );

        let email = { status: 'skipped_disabled' };
        if (settingsSnapshot.data.events.find(({ eventKey: key }) => key === eventKey)?.emailEnabled) {
          if (!emailConfigured) {
            email = { status: 'skipped_not_configured' };
          } else {
            const admin = await normalizedDatabase.query(
              'SELECT email FROM users WHERE id = $1 AND status = \'active\'',
              [req.admin.id],
            );
            const address = admin.rows[0]?.email;
            if (!address) {
              email = { status: 'failed', errorCategory: 'recipient_unavailable' };
            } else {
              const services = req.app?.locals?.notificationServices || {};
              const sender = services.emailSender || sendNotificationEmail;
              try {
                await sender({
                  email: address,
                  title: testText.title,
                  message: `${testText.message} Sign in to review: /admin/notifications`,
                }, environment, undefined, { timeoutMs: 10_000, maxAttempts: 1 });
                email = { status: 'sent' };
              } catch (error) {
                const errorCategory = notificationTestFailureCategory(error);
                email = { status: 'failed', errorCategory };
                req.log?.warn?.('Administrator notification test email failed.', { errorCategory });
              }
            }
          }
          const emailStatus = email.status === 'sent' ? 'sent'
            : email.status === 'skipped_not_configured' ? 'skipped_not_configured'
              : 'failed';
          await normalizedDatabase.query(
            `INSERT INTO notification_delivery_log
               (event_key, entity_id, channel, recipient_ref, status, attempts, error_category)
             VALUES ($1, $2, 'email', $3, $4, $5, $6)`,
            [
              `test:${eventKey}`,
              testId,
              `admin:${req.admin.id}`,
              emailStatus,
              email.status === 'sent' || email.status === 'failed' ? 1 : 0,
              email.errorCategory || (emailStatus === 'skipped_not_configured' ? 'integration_not_configured' : null),
            ],
          );
        }
        return res.json({
          data: {
            eventKey,
            channels: {
              inApp: { status: 'delivered' },
              email,
            },
          },
        });
      } catch (error) {
        return next(error);
      }
    },
  );

  router.get('/system-info', requirePermission('system.settings.manage'), async (_req, res, next) => {
    const checkedAt = Date.now();
    try {
      await database.query('SELECT 1');
      const integrationStatuses = readIntegrationStatuses(_req);
      const memory = process.memoryUsage();
      return res.json({
        applicationVersion: process.env.APP_VERSION || process.env.npm_package_version || null,
        environment: process.env.NODE_ENV || 'development',
        nodeVersion: process.version,
        uptimeSeconds: Math.floor(process.uptime()),
        serverTime: new Date().toISOString(),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        database: {
          type: 'PostgreSQL',
          status: 'connected',
          latencyMs: Date.now() - checkedAt,
        },
        api: { status: 'operational' },
        lastBackupAt: null,
        activeIntegrations: summarizeIntegrationStatuses(integrationStatuses).activeIntegrations,
        memoryUsage: {
          rssBytes: memory.rss,
          heapUsedBytes: memory.heapUsed,
          heapTotalBytes: memory.heapTotal,
        },
      });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/integrations', requirePermission('system.settings.manage'), async (req, res, next) => {
    try {
      const result = await database.query(
        `SELECT integration_key, status, tested_at, duration_ms, safe_message, tested_by
         FROM integration_test_results`,
      );
      const integrations = readIntegrationStatuses(req, result.rows);
      return res.json({
        data: integrations,
        summary: summarizeIntegrationStatuses(integrations),
      });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/system/database', requirePermission('system.settings.manage'), async (_req, res, next) => {
    const checkedAt = Date.now();
    try {
      await database.query('SELECT 1');
      return res.json({
        data: {
          type: 'PostgreSQL',
          status: 'connected',
          mode: process.env.NODE_ENV === 'production'
            ? 'production'
            : process.env.EVENTHUB_DEV_DATABASE_MODE || 'development',
          latencyMs: Date.now() - checkedAt,
          checkedAt: new Date().toISOString(),
        },
      });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/integrations/:integration/test', requirePermission('system.settings.manage'), integrationTestLimiter, async (req, res, next) => {
    const parsed = z.object({
      currentPassword: z.string().min(1).max(256),
    }).strict().safeParse(req.body);
    const integration = String(req.params.integration);
    const supportedIntegrations = new Set(['email', 'google', 'microsoft', 'payment', 'r2']);
    if (!supportedIntegrations.has(integration) || !parsed.success) {
      return res.status(400).json({ error: 'The integration test request is invalid.' });
    }
    try {
      if (!await hasConfirmedPassword(database, req.admin.id, parsed.data.currentPassword)) {
        return res.status(401).json({ error: 'Current password is incorrect.' });
      }

      const selected = readIntegrationStatuses(req).find((item) => item.id === integration);
      if (!selected?.configured) {
        return res.status(409).json({
          status: 'not_configured',
          error: 'Set the required server environment variables before testing.',
        });
      }

      const result = await queueIntegrationTest(integration, async () => {
        const startedAt = Date.now();
        let testResult;
        try {
          testResult = await integrationCheck(integration, {
            environment,
            runtime: {
              paymentProvider: req.app.locals.paymentProvider,
              paymentProviders: req.app.locals.paymentProviders,
              storage: req.app.locals.r2Storage,
            },
          });
        } catch (error) {
          testResult = safeIntegrationFailure(error);
        }
        const durationMs = Math.max(0, Date.now() - startedAt);
        const testedAt = await persistIntegrationTest(database, req, {
          integration,
          status: testResult.status,
          message: testResult.message,
          durationMs,
        });
        return { ...testResult, testedAt, durationMs };
      });
      return res.status(result.status === 'failed' ? 502 : 200).json({
        success: result.status !== 'failed',
        status: result.status,
        message: result.message,
        testedAt: result.testedAt,
        durationMs: result.durationMs,
      });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/integrations/email/send-test', requirePermission('system.settings.manage'), integrationEmailTestLimiter, async (req, res, next) => {
    const parsed = z.object({
      currentPassword: z.string().min(1).max(256),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'The test email request is invalid.' });
    try {
      if (!await hasConfirmedPassword(database, req.admin.id, parsed.data.currentPassword)) {
        return res.status(401).json({ error: 'Current password is incorrect.' });
      }
      const selected = readIntegrationStatuses(req).find((item) => item.id === 'email');
      if (!selected?.configured) {
        return res.status(409).json({
          status: 'not_configured',
          error: 'Set the required server environment variables before sending a test email.',
        });
      }
      const result = await queueIntegrationTest('email', async () => {
        const startedAt = Date.now();
        let testResult;
        try {
          const admin = await database.query('SELECT email FROM users WHERE id = $1', [req.admin.id]);
          const email = admin.rows[0]?.email;
          if (!email) {
            testResult = { status: 'failed', message: 'The administrator email address is unavailable.' };
          } else {
            const services = req.app.locals.notificationServices || {};
            const sender = services.emailSender || sendNotificationEmail;
            await sender({
              email,
              title: 'EventHub test email',
              message: 'This clearly marked test message was requested by you from System Management.',
            }, environment, undefined, { timeoutMs: 10_000, maxAttempts: 1 });
            testResult = {
              status: 'working',
              message: 'The SMTP server accepted the test email for delivery to your administrator address.',
            };
          }
        } catch (error) {
          testResult = safeIntegrationFailure(error);
        }
        const durationMs = Math.max(0, Date.now() - startedAt);
        const testedAt = await persistIntegrationTest(database, req, {
          integration: 'email',
          status: testResult.status,
          message: testResult.message,
          durationMs,
        });
        return { ...testResult, testedAt, durationMs };
      });
      return res.status(result.status === 'failed' ? 502 : 200).json({
        success: result.status !== 'failed',
        status: result.status,
        message: result.message,
        testedAt: result.testedAt,
        durationMs: result.durationMs,
      });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/settings/security', requirePermission('system.security.manage'), async (req, res, next) => {
    try {
      const snapshot = await loadSecuritySnapshot(database);
      const sessions = await database.query(
        `SELECT s.public_id, s.user_id, u.full_name, u.email, s.token_hash,
                s.ip_address, s.user_agent, s.created_at, s.last_active_at, s.expires_at
         FROM admin_sessions s
         JOIN users u ON u.id = s.user_id AND u.status = 'active'
         WHERE s.revoked_at IS NULL AND s.expires_at > NOW()
           AND EXISTS (
             SELECT 1
             FROM user_roles ur
             JOIN roles r ON r.id = ur.role_id AND r.is_active = TRUE
             WHERE ur.user_id = u.id
               AND (r.is_admin = TRUE OR r.is_super_admin = TRUE
                 OR LOWER(TRIM(r.name)) IN ('admin', 'administrator', 'super administrator', 'super_admin', 'super-admin'))
           )
         ORDER BY s.last_active_at DESC NULLS LAST, s.created_at DESC`,
      );
      const currentToken = req.cookies?.admin_session;
      const currentSessionHash = currentToken ? hashToken(currentToken) : null;
      const cookieOptions = getCookieOptions();
      return res.json({
        settings: Object.fromEntries(securitySettingKeys.map((key) => [key, snapshot.settings[key]])),
        version: snapshot.version,
        twoFactorAvailable: false,
        securityFacts: {
          loginRateLimiting: true,
          accountAndIpLockout: true,
          passwordHashing: 'bcrypt',
          auditLogging: true,
          httpOnlyCookies: Boolean(cookieOptions.httpOnly),
          secureCookies: Boolean(cookieOptions.secure),
          cookieSameSite: cookieOptions.sameSite,
        },
        sessions: sessions.rows.map(({ token_hash: tokenHash, ...session }) => ({
          id: String(session.public_id),
          userId: String(session.user_id),
          administrator: session.full_name || session.email || 'Administrator',
          device: safeDeviceLabel(session.user_agent),
          ip: maskIpAddress(session.ip_address),
          createdAt: session.created_at,
          lastActiveAt: session.last_active_at || session.created_at,
          expiresAt: session.expires_at,
          current: Boolean(currentSessionHash && tokenHash === currentSessionHash),
        })),
        integrations: readIntegrationStatuses(req)
          .filter(({ id }) => ['google', 'microsoft'].includes(id)),
      });
    } catch (error) {
      return next(error);
    }
  });

  router.put('/settings/security', securityPolicyLimiter, requirePermission('system.security.manage'), async (req, res, next) => {
    const body = req.body || {};
    const currentPassword = body.currentPassword;
    const version = body.version;
    const requested = Object.fromEntries(
      securitySettingKeys.filter((key) => Object.hasOwn(body, key)).map((key) => [key, body[key]]),
    );
    if (typeof currentPassword !== 'string' || !Object.keys(requested).length
      || typeof version !== 'string' || version.length > 128
      || Object.keys(body).some((key) => !['currentPassword', 'version', ...securitySettingKeys].includes(key))) {
      return res.status(400).json({ message: 'Provide valid security settings, their version, and your current password.' });
    }
    const parsed = systemSettingsPatchSchema.safeParse(requested);
    if (!parsed.success) {
      return res.status(400).json({
        message: 'Security settings are invalid.',
        errors: parsed.error.issues.map(({ path, message }) => ({ field: path.join('.'), message })),
      });
    }
    try {
      if (!await hasConfirmedPassword(database, req.admin.id, currentPassword)) {
        await database.inTransaction((transaction) => writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'system.security_policy_confirmation_failed',
          entityType: 'system_settings',
          details: { operation: 'save_policy' },
          ip: req.ip,
          userAgent: req.get('user-agent'),
          outcome: 'failure',
        }));
        return res.status(401).json({ message: 'Current password is incorrect.' });
      }
      const transactionResult = await database.inTransaction(async (transaction) => {
        const locked = await transaction.query(
          `SELECT setting_key, setting_value, updated_at
           FROM system_settings
           WHERE setting_key = ANY($1::varchar[])
           FOR UPDATE`,
          [securitySettingKeys],
        );
        const currentVersion = securitySettingsVersion(locked.rows);
        if (currentVersion !== version) return { conflict: true };
        const current = mergeSystemSettings(locked.rows);
        const merged = systemSettingsPatchSchema.safeParse({ ...current, ...parsed.data });
        if (!merged.success) return { invalid: merged.error };
        const changes = Object.entries(parsed.data)
          .filter(([key, value]) => JSON.stringify(current[key]) !== JSON.stringify(value))
          .map(([key]) => key);
        if (!changes.length) return { changes: [], settings: current };
        for (const key of changes) {
          await transaction.query(
            `INSERT INTO system_settings (setting_key, setting_value, updated_by)
             VALUES ($1, $2, $3)
             ON CONFLICT (setting_key) DO UPDATE
             SET setting_value = EXCLUDED.setting_value, updated_by = EXCLUDED.updated_by`,
            [key, serializeSystemSettingValue(parsed.data[key]), req.admin.id],
          );
        }
        if (changes.includes('admin_session_timeout_minutes')) {
          await transaction.query(
            `UPDATE admin_sessions
             SET expires_at = LEAST(
               expires_at,
               created_at + ($1::integer * INTERVAL '1 minute')
             )
             WHERE revoked_at IS NULL AND expires_at > NOW()`,
            [parsed.data.admin_session_timeout_minutes],
          );
        }
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'system.security_settings_updated',
          entityType: 'system_settings',
          details: {
            changedKeys: changes,
            oldValues: Object.fromEntries(changes.map((key) => [key, current[key]])),
            newValues: Object.fromEntries(changes.map((key) => [key, parsed.data[key]])),
          },
          ip: req.ip,
          userAgent: req.get('user-agent'),
        });
        return { changes, settings: { ...current, ...parsed.data } };
      });
      if (transactionResult.conflict) {
        return res.status(409).json({
          message: 'Security policy changed since it was loaded. Reload before saving.',
          code: 'SECURITY_POLICY_CONFLICT',
        });
      }
      if (transactionResult.invalid) {
        return res.status(400).json({
          message: 'Security settings are invalid.',
          errors: transactionResult.invalid.issues.map(({ path, message }) => ({ field: path.join('.'), message })),
        });
      }
      if (!transactionResult.changes.length) {
        return res.json({
          settings: Object.fromEntries(securitySettingKeys.map((key) => [key, transactionResult.settings[key]])),
          version,
        });
      }
      const snapshot = await loadSecuritySnapshot(database);
      const settings = snapshot.settings;
      updateSystemSettingsCache(req.app, settings);
      return res.json({
        settings: Object.fromEntries(securitySettingKeys.map((key) => [key, settings[key]])),
        version: snapshot.version,
      });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/settings/security/sessions/revoke-others', sessionManagementLimiter, requirePermission('system.security.manage'), async (req, res, next) => {
    const parsed = z.object({ currentPassword: z.string().min(1).max(256) }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Current password confirmation is required.' });
    try {
      if (!await hasConfirmedPassword(database, req.admin.id, parsed.data.currentPassword)) {
        await database.inTransaction((transaction) => writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'system.security_policy_confirmation_failed',
          entityType: 'admin_session',
          details: { operation: 'revoke_other_sessions' },
          ip: req.ip,
          userAgent: req.get('user-agent'),
          outcome: 'failure',
        }));
        return res.status(401).json({ message: 'Current password is incorrect.' });
      }
      const currentToken = req.cookies?.admin_session;
      if (!currentToken) {
        return res.status(409).json({ message: 'Sign in through the administrator portal to manage administrator sessions.' });
      }
      const currentHash = hashToken(currentToken);
      const result = await database.inTransaction(async (transaction) => {
        const current = await transaction.query(
          `SELECT public_id
           FROM admin_sessions
           WHERE user_id = $1 AND token_hash = $2
             AND revoked_at IS NULL AND expires_at > NOW()`,
          [req.admin.id, currentHash],
        );
        if (!current.rows.length) return null;
        const revoked = await transaction.query(
          `UPDATE admin_sessions s
           SET revoked_at = NOW(), revoked_by = $1, revocation_reason = 'administrator_revoke'
           WHERE s.token_hash <> $2 AND s.revoked_at IS NULL AND s.expires_at > NOW()
             AND EXISTS (
               SELECT 1 FROM users u
               JOIN user_roles ur ON ur.user_id = u.id
               JOIN roles r ON r.id = ur.role_id AND r.is_active = TRUE
               WHERE u.id = s.user_id AND u.status = 'active'
                 AND (r.is_admin = TRUE OR r.is_super_admin = TRUE
                   OR LOWER(TRIM(r.name)) IN ('admin', 'administrator', 'super administrator', 'super_admin', 'super-admin'))
             )
           RETURNING s.public_id`,
          [req.admin.id, currentHash],
        );
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'system.admin_sessions_revoked',
          entityType: 'admin_session',
          details: { revokedCount: revoked.rowCount || 0, scope: 'all_other_administrators' },
          ip: req.ip,
          userAgent: req.get('user-agent'),
        });
        return revoked.rowCount || 0;
      });
      if (result === null) return res.status(401).json({ message: 'The current administrator session is no longer active.' });
      return res.json({ revokedCount: result, message: 'Other administrator sessions were revoked.' });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/settings/security/sessions/:publicId/revoke', sessionManagementLimiter, requirePermission('system.security.manage'), async (req, res, next) => {
    const parsedParams = z.string().uuid().safeParse(req.params.publicId);
    const parsedBody = z.object({ currentPassword: z.string().min(1).max(256).optional() }).strict().safeParse(req.body || {});
    if (!parsedParams.success || !parsedBody.success) {
      return res.status(400).json({ message: 'The administrator session revoke request is invalid.' });
    }
    try {
      const currentToken = req.cookies?.admin_session;
      const currentHash = currentToken ? hashToken(currentToken) : null;
      const result = await database.inTransaction(async (transaction) => {
        const target = await transaction.query(
          `SELECT s.public_id, s.user_id, s.token_hash
           FROM admin_sessions s
           JOIN users u ON u.id = s.user_id AND u.status = 'active'
           WHERE s.public_id = $1 AND s.revoked_at IS NULL AND s.expires_at > NOW()
             AND EXISTS (
               SELECT 1 FROM user_roles ur
               JOIN roles r ON r.id = ur.role_id AND r.is_active = TRUE
               WHERE ur.user_id = u.id
                 AND (r.is_admin = TRUE OR r.is_super_admin = TRUE
                   OR LOWER(TRIM(r.name)) IN ('admin', 'administrator', 'super administrator', 'super_admin', 'super-admin'))
             )
           FOR UPDATE OF s`,
          [parsedParams.data],
        );
        const session = target.rows[0];
        if (!session) return { notFound: true };
        if (session.token_hash === currentHash) return { current: true };
        if (String(session.user_id) !== String(req.admin.id)) {
          if (!parsedBody.data.currentPassword) return { passwordRequired: true };
          if (!await hasConfirmedPassword(database, req.admin.id, parsedBody.data.currentPassword)) {
            await writeAudit(transaction, {
              actorId: req.admin.id,
              action: 'system.security_policy_confirmation_failed',
              entityType: 'admin_session',
              entityId: session.public_id,
              details: { operation: 'revoke_another_administrator_session' },
              ip: req.ip,
              userAgent: req.get('user-agent'),
              outcome: 'failure',
            });
            return { incorrectPassword: true };
          }
        }
        const revoked = await transaction.query(
          `UPDATE admin_sessions
           SET revoked_at = NOW(), revoked_by = $1, revocation_reason = 'administrator_revoke'
           WHERE public_id = $2 AND revoked_at IS NULL
           RETURNING public_id`,
          [req.admin.id, session.public_id],
        );
        if (!revoked.rows.length) return { notFound: true };
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'system.admin_session_revoked',
          entityType: 'admin_session',
          entityId: session.public_id,
          details: { targetUserId: String(session.user_id) },
          ip: req.ip,
          userAgent: req.get('user-agent'),
        });
        return { revoked: true };
      });
      if (result.notFound) return res.status(404).json({ message: 'The active administrator session was not found.' });
      if (result.current) return res.status(409).json({ message: 'The current administrator session cannot be revoked here.' });
      if (result.passwordRequired) return res.status(401).json({ message: 'Current password confirmation is required to revoke another administrator’s session.' });
      if (result.incorrectPassword) return res.status(401).json({ message: 'Current password is incorrect.' });
      return res.json({ success: true, message: 'Administrator session revoked.' });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/settings/logo', requirePermission('system.settings.manage'), logoUpload.single('logo'), async (req, res, next) => {
    try {
      if (!storage) return res.status(503).json({ error: 'Private file storage is unavailable.' });
      const mimeType = String(req.file?.mimetype || '').trim().toLowerCase();
      const validation = validateProfilePhoto(mimeType, req.file?.buffer);
      if (!validation.valid) return res.status(400).json({ error: validation.error });
      if (req.file.buffer.length > 2 * 1024 * 1024) {
        return res.status(400).json({ error: 'Logo images must be 2 MB or smaller.' });
      }
      const objectKey = createR2ObjectKey('brand-assets', req.admin.id, mimeType);
      await storage.putObject({ key: objectKey, body: req.file.buffer, contentType: mimeType });
      const readUrl = await storage.getReadUrl({ key: objectKey, expiresIn: 3600, contentDisposition: 'inline' });
      await database.query(
        `INSERT INTO system_settings (setting_key, setting_value, updated_by)
         VALUES ('branding_logo_url', $1, $2)
         ON CONFLICT (setting_key) DO UPDATE
         SET setting_value = EXCLUDED.setting_value, updated_by = EXCLUDED.updated_by`,
        [readUrl, req.admin.id],
      );
      await writeAudit(database, {
        actorId: req.admin.id,
        action: 'system.brand_logo_updated',
        entityType: 'system_settings',
        details: { content_type: mimeType, size: req.file.buffer.length },
        ip: req.ip,
        userAgent: req.get('user-agent'),
      });
      return res.json({ data: { branding_logo_url: readUrl, objectKey } });
    } catch (error) {
      return next(error);
    }
  });

  router.put('/settings/office-location', requirePermission('system.settings.manage'), async (req, res, next) => {
    const schema = z.object({
      office_name: z.string().trim().max(160).default(''),
      office_address: z.string().trim().max(255).default('').optional(),
      support_address: z.string().trim().max(255).default('').optional(),
      office_directions_url: z.string().trim().max(500).default('').refine((value) => {
        if (!value) return true;
        try {
          const url = new URL(value);
          return url.protocol === 'https:' && Boolean(url.hostname) && !url.username && !url.password;
        } catch {
          return false;
        }
      }, 'Directions URL must be a valid HTTPS URL.'),
      latitude: z.coerce.number().finite().min(-90).max(90),
      longitude: z.coerce.number().finite().min(-180).max(180),
    }).strict();
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: 'Office location information is invalid.',
        errors: parsed.error.issues.map(({ path, message }) => ({ field: path.join('.'), message })),
      });
    }
    try {
      const values = {
        office_name: parsed.data.office_name,
        support_address: parsed.data.support_address ?? parsed.data.office_address ?? '',
        office_directions_url: parsed.data.office_directions_url,
        office_latitude: parsed.data.latitude,
        office_longitude: parsed.data.longitude,
      };
      await database.inTransaction(async (transaction) => {
        for (const [key, value] of Object.entries(values)) {
          await transaction.query(
            `INSERT INTO system_settings (setting_key, setting_value, updated_by)
             VALUES ($1, $2, $3)
             ON CONFLICT (setting_key) DO UPDATE
             SET setting_value = EXCLUDED.setting_value, updated_by = EXCLUDED.updated_by`,
            [key, serializeSystemSettingValue(value), req.admin.id],
          );
        }
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'settings.office_location_updated',
          entityType: 'office_location',
          details: { officeName: values.office_name, address: values.support_address, latitude: values.office_latitude, longitude: values.office_longitude },
          ip: req.ip,
          userAgent: req.get('user-agent'),
        });
      });
      updateSystemSettingsCache(req.app, values);
      return res.json({ data: values });
    } catch (error) {
      return next(error);
    }
  });

  router.delete('/settings/office-location', requirePermission('system.settings.manage'), async (req, res, next) => {
    try {
      const keys = ['office_name', 'support_address', 'office_directions_url', 'office_latitude', 'office_longitude'];
      await database.inTransaction(async (transaction) => {
        for (const key of keys) {
          await transaction.query(
            `INSERT INTO system_settings (setting_key, setting_value, updated_by)
             VALUES ($1, $2, $3)
             ON CONFLICT (setting_key) DO UPDATE
             SET setting_value = EXCLUDED.setting_value, updated_by = EXCLUDED.updated_by`,
            [key, key.includes('latitude') || key.includes('longitude') ? '' : '', req.admin.id],
          );
        }
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'settings.office_location_cleared',
          entityType: 'office_location',
          details: {},
          ip: req.ip,
          userAgent: req.get('user-agent'),
        });
      });
      updateSystemSettingsCache(req.app, {
        office_name: '',
        support_address: '',
        office_directions_url: '',
        office_latitude: '',
        office_longitude: '',
      });
      return res.status(204).end();
    } catch (error) {
      return next(error);
    }
  });

  router.get('/settings/general', requirePermission('system.settings.manage'), async (_req, res, next) => {
    try {
      const settings = await loadSystemSettings(database, generalSettingKeys);
      let version = 1;
      let updatedAt = null;
      try {
        const result = await database.query(
          `SELECT COALESCE(MAX(version), 1)::integer AS version,
                  MAX(updated_at) AS updated_at
           FROM system_settings`,
        );
        version = Number(result.rows[0]?.version || 1);
        updatedAt = result.rows[0]?.updated_at || null;
      } catch (error) {
        if (error?.code !== '42703') throw error;
      }
      return res.json({ data: settings, version, updatedAt });
    } catch (error) {
      return next(error);
    }
  });

  router.put('/settings/general', requirePermission('system.settings.manage'), async (req, res, next) => {
    const { expectedVersion, currentPassword, ...requested } = req.body || {};
    const parsed = systemSettingsPatchSchema.safeParse(requested);
    if (!parsed.success || Object.keys(parsed.data || {}).some((key) => !generalSettingKeys.includes(key))) {
      return parsed.success
        ? res.status(400).json({ error: 'Only general settings can be updated here.' })
        : validationError(res, parsed.error);
    }
    try {
      const current = await loadSystemSettings(database);
      const merged = systemSettingsPatchSchema.safeParse({ ...current, ...parsed.data });
      if (!merged.success) return validationError(res, merged.error);
      let currentVersion = 1;
      if (expectedVersion !== undefined) {
        try {
          const versionResult = await database.query(
            'SELECT COALESCE(MAX(version), 1)::integer AS version FROM system_settings',
          );
          currentVersion = Number(versionResult.rows[0]?.version || 1);
        } catch (error) {
          if (error?.code !== '42703') throw error;
        }
        if (Number(expectedVersion) !== currentVersion) {
          return res.status(409).json({
            message: 'Settings were changed by someone else. Reload to continue.',
            code: 'SETTINGS_VERSION_CONFLICT',
          });
        }
      }
      const changes = Object.entries(parsed.data)
        .filter(([key, value]) => JSON.stringify(current[key]) !== JSON.stringify(value))
        .map(([key]) => key);
      const registrationChanges = changes.filter((key) => [
        'public_registration_enabled',
        'default_registration_role',
      ].includes(key));
      if (registrationChanges.length) {
        if (!await hasConfirmedPassword(database, req.admin.id, currentPassword)) {
          return res.status(401).json({
            message: 'Current password confirmation is required for registration settings.',
            code: 'CURRENT_PASSWORD_REQUIRED',
            details: registrationChanges.map((field) => ({ field, message: 'Confirm your current password.' })),
          });
        }
      }
      if (!changes.length) {
        return res.json({
          data: Object.fromEntries(generalSettingKeys.map((key) => [key, current[key]])),
          version: currentVersion,
          updatedAt: new Date().toISOString(),
        });
      }
      await database.inTransaction(async (transaction) => {
        for (const key of changes) {
          await transaction.query(
            `INSERT INTO system_settings (setting_key, setting_value, updated_by, version)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (setting_key) DO UPDATE
             SET setting_value = EXCLUDED.setting_value,
                 updated_by = EXCLUDED.updated_by,
                 version = COALESCE(system_settings.version, 0) + 1`,
            [key, serializeSystemSettingValue(parsed.data[key]), req.admin.id, currentVersion + 1],
          );
        }
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'system.general_settings_updated',
          entityType: 'system_settings',
          details: {
            section: 'general',
            changedKeys: changes,
            oldValues: Object.fromEntries(changes.map((key) => [key, current[key]])),
            newValues: Object.fromEntries(changes.map((key) => [key, parsed.data[key]])),
          },
          ip: req.ip,
          userAgent: req.get('user-agent'),
        });
      });
      const settings = { ...current, ...parsed.data };
      updateSystemSettingsCache(req.app, settings);
      return res.json({
        data: Object.fromEntries(generalSettingKeys.map((key) => [key, settings[key]])),
        version: currentVersion + 1,
        updatedAt: new Date().toISOString(),
      });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/settings', requirePermission('system.settings.manage'), async (req, res, next) => {
    try {
      const supportedKeys = Object.keys(SYSTEM_SETTING_SCHEMAS);
      const placeholders = supportedKeys.map((_, index) => `$${index + 1}`).join(', ');
      const [settingsResult, currencyResult] = await Promise.all([
        database.query(
          `SELECT setting_key, setting_value, updated_at
           FROM system_settings
           WHERE setting_key IN (${placeholders})
           ORDER BY setting_key`,
          supportedKeys,
        ),
        database.query(
          `SELECT currency FROM services
           UNION SELECT currency FROM payments
           UNION SELECT currency FROM bookings
           ORDER BY currency`,
        ),
      ]);
      const rows = settingsResult.rows;
      const settings = mergeSystemSettings(rows);
      const savedRows = new Map(rows.map((row) => [row.setting_key, row]));
      const data = Object.entries(settings).map(([setting_key, setting_value]) => ({
        setting_key,
        setting_value,
        updated_at: savedRows.get(setting_key)?.updated_at ?? null,
      }));
      const integrationMap = Object.fromEntries(
        readIntegrationStatuses(req).map((integration) => [integration.id, integration]),
      );
      const paymentIntegration = integrationMap.payment;
      const supportedCurrencies = [...new Set(currencyResult.rows
        .map((row) => String(row.currency || '').toUpperCase())
        .filter((currency) => /^[A-Z]{3}$/.test(currency)))];
      return res.json({
        data,
        settings,
        configuration: {
          notifications: {
            inApp: { supported: true, configured: true },
            email: { supported: true, configured: Boolean(integrationMap.email?.configured) },
            sms: { supported: false, configured: false },
          },
          payments: {
            configured: Boolean(paymentIntegration?.configured),
            provider: paymentIntegration?.publicValues?.provider || null,
            state: paymentIntegration?.configured ? 'configured' : 'pending_integration',
            supportedCurrencies,
          },
          vendor: {
            verificationRequired: true,
            serviceApproval: 'not_supported',
            requiredDocuments: 'configured_by_verification_workflow',
          },
          security: {
            administratorSessionHours: 8,
            userSessionHours: 8,
            passwordMinimumLength: 12,
            passwordMaximumLength: 16,
            strongPasswordRequired: true,
            credentialsManagedOutsideSystemSettings: true,
          },
        },
      });
    } catch (error) {
      return next(error);
    }
  });

  router.patch('/settings', requirePermission('system.settings.manage'), async (req, res, next) => {
    const { confirmConsequential = false, ...requestedSettings } = req.body || {};
    if (Object.keys(requestedSettings).some((key) => (
      key.startsWith('maintenance_') || key === 'maintenance_mode'
    ))) {
      return res.status(400).json({
        error: 'Maintenance settings must be changed through the maintenance controls.',
      });
    }
    if (typeof confirmConsequential !== 'boolean') {
      return res.status(400).json({ error: 'Setting confirmation must be a boolean.' });
    }
    const parsed = systemSettingsPatchSchema.safeParse(requestedSettings);
    if (!parsed.success) return validationError(res, parsed.error);

    try {
      const currentSettings = await loadSystemSettings(database);
      const entries = Object.entries(parsed.data);
      const changes = entries
        .filter(([key, value]) => JSON.stringify(currentSettings[key]) !== JSON.stringify(value))
        .map(([key, value]) => ({ key, from: currentSettings[key], to: value }));
      const consequentialChanges = changes.filter(({ key }) => consequentialSettings.has(key));
      if (consequentialChanges.length && !confirmConsequential) {
        return res.status(409).json({
          error: 'Confirm consequential settings changes before saving.',
          confirmationRequired: true,
          keys: consequentialChanges.map(({ key }) => key),
        });
      }
      if (!changes.length) return res.json({ data: currentSettings });

      await database.inTransaction(async (transaction) => {
        for (const [key, value] of entries) {
          await transaction.query(
            `INSERT INTO system_settings (setting_key, setting_value, updated_by)
             VALUES ($1, $2, $3)
             ON CONFLICT (setting_key) DO UPDATE
             SET setting_value = EXCLUDED.setting_value, updated_by = EXCLUDED.updated_by`,
            [key, serializeSystemSettingValue(value), req.admin.id],
          );
        }
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'settings.updated',
          entityType: 'system_settings',
          details: { changes },
          ip: req.ip,
          userAgent: req.get('user-agent'),
        });
      });

      const settings = { ...currentSettings, ...parsed.data };
      updateSystemSettingsCache(req.app, settings);
      return res.json({ data: settings });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/settings/reset', requirePermission('system.settings.manage'), async (req, res, next) => {
    if (req.body?.confirm !== true) {
      return res.status(400).json({ error: 'Explicit confirmation is required to reset system settings.' });
    }
    try {
      const previousSettings = await loadSystemSettings(database);
      const resettableSettings = Object.fromEntries(
        Object.entries(DEFAULT_SYSTEM_SETTINGS).filter(([key]) => (
          !key.startsWith('maintenance_') && key !== 'maintenance_mode'
        )),
      );
      const changes = Object.entries(resettableSettings)
        .filter(([key, value]) => JSON.stringify(previousSettings[key]) !== JSON.stringify(value))
        .map(([key, value]) => ({ key, from: previousSettings[key], to: value }));
      await database.inTransaction(async (transaction) => {
        for (const [key, value] of Object.entries(resettableSettings)) {
          await transaction.query(
            `INSERT INTO system_settings (setting_key, setting_value, updated_by)
             VALUES ($1, $2, $3)
             ON CONFLICT (setting_key) DO UPDATE
             SET setting_value = EXCLUDED.setting_value, updated_by = EXCLUDED.updated_by`,
            [key, serializeSystemSettingValue(value), req.admin.id],
          );
        }
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'settings.reset',
          entityType: 'system_settings',
          details: { changes },
          ip: req.ip,
          userAgent: req.get('user-agent'),
        });
      });
      updateSystemSettingsCache(req.app, resettableSettings);
      return res.json({ data: { ...previousSettings, ...resettableSettings } });
    } catch (error) {
      return next(error);
    }
  });

  router.put('/settings/:key', requirePermission('system.settings.manage'), async (req, res, next) => {
    const key = String(req.params.key);
    if (key.startsWith('maintenance_') || key === 'maintenance_mode') {
      return res.status(400).json({
        error: 'Maintenance settings must be changed through the maintenance controls.',
      });
    }
    const rawValue = req.body?.value;
    const value = ['maintenance_mode', 'public_registration_enabled'].includes(key)
      && ['true', 'false'].includes(rawValue)
      ? rawValue === 'true'
      : rawValue;
    const parsed = systemSettingsPatchSchema.safeParse({ [key]: value });
    if (!parsed.success) return res.status(400).json({ error: 'Setting key or value is invalid.' });

    try {
      const current = await loadSystemSettings(database, [key]);
      if (consequentialSettings.has(key)
        && JSON.stringify(current[key]) !== JSON.stringify(parsed.data[key])
        && req.body?.confirmConsequential !== true) {
        return res.status(409).json({
          error: 'Confirm this consequential setting change before saving.',
          confirmationRequired: true,
        });
      }
      if (JSON.stringify(current[key]) === JSON.stringify(parsed.data[key])) {
        return res.json({ data: { setting_key: key, setting_value: parsed.data[key] } });
      }
      await database.inTransaction(async (transaction) => {
        await transaction.query(
          `INSERT INTO system_settings (setting_key, setting_value, updated_by)
           VALUES ($1, $2, $3)
           ON CONFLICT (setting_key) DO UPDATE
           SET setting_value = EXCLUDED.setting_value, updated_by = EXCLUDED.updated_by`,
          [key, serializeSystemSettingValue(parsed.data[key]), req.admin.id],
        );
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'settings.updated',
          entityType: 'system_setting',
          entityId: key,
          details: { key, from: current[key], to: parsed.data[key] },
          ip: req.ip,
          userAgent: req.get('user-agent'),
        });
      });
      updateSystemSettingsCache(req.app, parsed.data);
      return res.json({ data: { setting_key: key, setting_value: parsed.data[key] } });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}
