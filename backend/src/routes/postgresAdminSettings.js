import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { normalizeDatabaseAdapter } from '../db.js';
import { createOAuthProviderService } from '../lib/oauthProviders.js';
import { createR2ObjectKey } from '../lib/r2Storage.js';
import { hashToken } from '../lib/security.js';
import { getRequestId } from '../lib/requestContext.js';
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
import { isNotificationEmailConfigured, sendNotificationEmail } from '../lib/notificationService.js';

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
  'platform_locale',
  'platform_date_format',
  'support_email',
  'support_phone',
  'platform_currency',
  'report_timezone',
];
const integrationTestLimiter = createAuthRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  message: 'Too many integration tests. Try again later.',
});
const sessionManagementLimiter = createAuthRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  message: 'Too many session management requests. Try again later.',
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

function getIntegrationStatuses(req) {
  const notifications = req.app.locals.notificationServices || {};
  const paymentProviders = req.app.locals.paymentProviders || {};
  const paymentProvider = req.app.locals.paymentProvider
    || Object.values(paymentProviders).find((provider) => provider?.name);
  const oauthProviders = createOAuthProviderService().getProviderStatuses();
  const emailConfigured = typeof notifications.emailConfigured === 'function'
    ? Boolean(notifications.emailConfigured())
    : notifications.emailConfigured === undefined
      ? isNotificationEmailConfigured()
      : Boolean(notifications.emailConfigured);
  const integrations = [
    { id: 'email', name: 'Email (SMTP)', configured: emailConfigured, managedBy: 'environment' },
    ...oauthProviders.map((provider) => ({
      id: provider.id,
      name: provider.id === 'google' ? 'Google sign-in' : 'Microsoft sign-in',
      configured: provider.configured,
      managedBy: 'environment',
    })),
    {
      id: 'payment',
      name: paymentProvider?.name || 'Payment gateway',
      configured: Boolean(paymentProvider),
      managedBy: 'environment',
    },
    {
      id: 'storage',
      name: 'Cloudflare R2 storage',
      configured: Boolean(req.app.locals.r2Storage),
      managedBy: 'environment',
    },
  ];
  return integrations.map((integration) => ({
    ...integration,
    status: integration.configured ? 'configured' : 'not_configured',
  }));
}

function validationError(res, error) {
  return res.status(400).json({
    error: 'One or more settings are invalid or unsupported.',
    details: error.issues.map(({ path, message }) => ({ field: path.join('.'), message })),
  });
}

export function createPostgresAdminSettingsRouter({
  database,
  emailVerificationConfiguration = validateEmailVerificationConfiguration,
}) {
  const normalizedDatabase = normalizeDatabaseAdapter(database);
  if (!normalizedDatabase || typeof normalizedDatabase.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }
  const router = Router();

  router.get('/settings/email-verification-status', requirePermission('system.settings.manage'), (_req, res) => {
    const configuration = emailVerificationConfiguration();
    return res.json({ emailVerificationConfigured: configuration.configured });
  });

  router.get('/system-info', requirePermission('system.settings.manage'), async (_req, res, next) => {
    const checkedAt = Date.now();
    try {
      await database.query('SELECT 1');
      const integrationStatuses = getIntegrationStatuses(_req);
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
        activeIntegrations: integrationStatuses.filter(({ configured }) => configured).length,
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

  router.get('/integrations', requirePermission('system.settings.manage'), (req, res) => {
    const integrations = getIntegrationStatuses(req);
    return res.json({
      data: integrations,
      activeCount: integrations.filter(({ configured }) => configured).length,
    });
  });

  router.post('/integrations/:integration/test', integrationTestLimiter, requirePermission('system.settings.manage'), async (req, res, next) => {
    const parsed = z.object({
      currentPassword: z.string().min(1).max(256),
    }).strict().safeParse(req.body);
    const integration = String(req.params.integration);
    const supportedIntegrations = new Set(['email', 'google', 'microsoft', 'payment', 'storage']);
    if (!supportedIntegrations.has(integration) || !parsed.success) {
      return res.status(400).json({ error: 'The integration test request is invalid.' });
    }
    try {
      if (!await hasConfirmedPassword(database, req.admin.id, parsed.data.currentPassword)) {
        return res.status(401).json({ error: 'Current password is incorrect.' });
      }

      const status = getIntegrationStatuses(req);
      const selected = status.find((item) => item.id === integration);
      let failureMessage = '';
      try {
        if (!selected?.configured) {
          failureMessage = 'This integration is not configured in the server environment.';
        } else if (integration === 'email') {
          const admin = await database.query('SELECT email FROM users WHERE id = $1', [req.admin.id]);
          const email = admin.rows[0]?.email;
          if (!email) {
            failureMessage = 'The administrator email address is not available.';
          } else {
            const services = req.app.locals.notificationServices || {};
            const sender = services.emailSender || sendNotificationEmail;
            await sender({
              email,
              title: 'EventHub SMTP connection test',
              message: 'This is a connection test requested from System Settings.',
            });
          }
        } else if (integration === 'google' || integration === 'microsoft') {
          const discoveryUrl = integration === 'google'
            ? 'https://accounts.google.com/.well-known/openid-configuration'
            : 'https://login.microsoftonline.com/common/v2.0/.well-known/openid-configuration';
          const response = await fetch(discoveryUrl, { signal: AbortSignal.timeout(10000) });
          if (!response.ok) failureMessage = 'The identity provider discovery endpoint is unavailable.';
        } else if (integration === 'payment') {
          const providers = req.app.locals.paymentProviders || {};
          const provider = req.app.locals.paymentProvider
            || Object.values(providers).find((candidate) => candidate?.name);
          if (typeof provider?.healthCheck !== 'function') {
            failureMessage = 'The configured payment gateway does not expose a safe connection test.';
          } else {
            await provider.healthCheck();
          }
        } else {
          const storage = req.app.locals.r2Storage;
          if (!storage) {
            failureMessage = 'Object storage is not configured.';
          } else {
            const key = createR2ObjectKey('system-test', req.admin.id, 'image/png');
            const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l2cAAAAASUVORK5CYII=', 'base64');
            await storage.putObject({ key, body: image, contentType: 'image/png' });
            try {
              await storage.getObject({ key });
            } finally {
              await storage.deleteObject({ key });
            }
          }
        }
      } catch {
        failureMessage = 'The integration connection test failed.';
      }

      const success = !failureMessage;
      await database.inTransaction((transaction) => writeAudit(transaction, {
        actorId: req.admin.id,
        action: 'system.integration_tested',
        entityType: 'integration',
        entityId: integration,
        details: { integration, success },
        ip: req.ip,
        userAgent: req.get('user-agent'),
        outcome: success ? 'success' : 'failure',
      }));
      if (!success) {
        return res.status(selected?.configured ? 502 : 503).json({ error: failureMessage });
      }
      return res.json({ success: true, message: 'The integration connection test succeeded.' });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/settings/security', requirePermission('system.security.manage'), async (req, res, next) => {
    try {
      const settings = await loadSystemSettings(database, securitySettingKeys);
      const sessions = await database.query(
        `SELECT id, token_hash, ip_address, user_agent, created_at, last_active_at, expires_at
         FROM admin_sessions
         WHERE user_id = $1 AND expires_at > NOW()
         ORDER BY last_active_at DESC, created_at DESC`,
        [req.admin.id],
      );
      const currentToken = req.cookies?.admin_session;
      const currentSessionHash = currentToken ? hashToken(currentToken) : null;
      return res.json({
        settings,
        twoFactorAvailable: false,
        sessions: sessions.rows.map(({ token_hash: tokenHash, ...session }) => ({
          id: String(session.id),
          device: session.user_agent || 'Unknown device',
          ip: session.ip_address,
          createdAt: session.created_at,
          lastActiveAt: session.last_active_at || session.created_at,
          expiresAt: session.expires_at,
          current: Boolean(currentSessionHash && tokenHash === currentSessionHash),
        })),
        integrations: getIntegrationStatuses(req)
          .filter(({ id }) => ['google', 'microsoft'].includes(id)),
      });
    } catch (error) {
      return next(error);
    }
  });

  router.put('/settings/security', requirePermission('system.security.manage'), async (req, res, next) => {
    const body = req.body || {};
    const currentPassword = body.currentPassword;
    const requested = Object.fromEntries(
      securitySettingKeys.filter((key) => Object.hasOwn(body, key)).map((key) => [key, body[key]]),
    );
    if (typeof currentPassword !== 'string' || !Object.keys(requested).length
      || Object.keys(body).some((key) => key !== 'currentPassword' && !securitySettingKeys.includes(key))) {
      return res.status(400).json({ error: 'Provide valid security settings and your current password.' });
    }
    const parsed = systemSettingsPatchSchema.safeParse(requested);
    if (!parsed.success) return validationError(res, parsed.error);
    try {
      if (!await hasConfirmedPassword(database, req.admin.id, currentPassword)) {
        return res.status(401).json({ error: 'Current password is incorrect.' });
      }
      const current = await loadSystemSettings(database);
      const merged = systemSettingsPatchSchema.safeParse({ ...current, ...parsed.data });
      if (!merged.success) return validationError(res, merged.error);
      const changes = Object.entries(parsed.data)
        .filter(([key, value]) => JSON.stringify(current[key]) !== JSON.stringify(value))
        .map(([key]) => key);
      if (!changes.length) return res.json({ settings: current });
      await database.inTransaction(async (transaction) => {
        for (const key of changes) {
          await transaction.query(
            `INSERT INTO system_settings (setting_key, setting_value, updated_by)
             VALUES ($1, $2, $3)
             ON CONFLICT (setting_key) DO UPDATE
             SET setting_value = EXCLUDED.setting_value, updated_by = EXCLUDED.updated_by`,
            [key, serializeSystemSettingValue(parsed.data[key]), req.admin.id],
          );
        }
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'system.security_settings_updated',
          entityType: 'system_settings',
          details: { changedKeys: changes },
          ip: req.ip,
          userAgent: req.get('user-agent'),
        });
      });
      const settings = { ...current, ...parsed.data };
      updateSystemSettingsCache(req.app, settings);
      return res.json({ settings: Object.fromEntries(securitySettingKeys.map((key) => [key, settings[key]])) });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/settings/security/sessions/revoke-others', sessionManagementLimiter, requirePermission('system.security.manage'), async (req, res, next) => {
    const parsed = z.object({ currentPassword: z.string().min(1).max(256) }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Current password confirmation is required.' });
    try {
      if (!await hasConfirmedPassword(database, req.admin.id, parsed.data.currentPassword)) {
        return res.status(401).json({ error: 'Current password is incorrect.' });
      }
      const currentToken = req.cookies?.admin_session;
      if (!currentToken) {
        return res.status(409).json({ error: 'Sign in through the administrator portal to manage administrator sessions.' });
      }
      const currentHash = hashToken(currentToken);
      const result = await database.inTransaction(async (transaction) => {
        const current = await transaction.query(
          'SELECT id FROM admin_sessions WHERE user_id = $1 AND token_hash = $2 AND expires_at > NOW()',
          [req.admin.id, currentHash],
        );
        if (!current.rows.length) return null;
        const deleted = await transaction.query(
          'DELETE FROM admin_sessions WHERE user_id = $1 AND token_hash <> $2',
          [req.admin.id, currentHash],
        );
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'system.admin_sessions_revoked',
          entityType: 'admin_session',
          details: { revokedCount: deleted.rowCount || 0 },
          ip: req.ip,
          userAgent: req.get('user-agent'),
        });
        return deleted.rowCount || 0;
      });
      if (result === null) return res.status(401).json({ error: 'The current administrator session is no longer active.' });
      return res.json({ revokedCount: result });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/settings/general', requirePermission('system.settings.manage'), async (_req, res, next) => {
    try {
      const settings = await loadSystemSettings(database, generalSettingKeys);
      return res.json({ data: settings });
    } catch (error) {
      return next(error);
    }
  });

  router.put('/settings/general', requirePermission('system.settings.manage'), async (req, res, next) => {
    const parsed = systemSettingsPatchSchema.safeParse(req.body);
    if (!parsed.success || Object.keys(parsed.data || {}).some((key) => !generalSettingKeys.includes(key))) {
      return parsed.success
        ? res.status(400).json({ error: 'Only general settings can be updated here.' })
        : validationError(res, parsed.error);
    }
    try {
      const current = await loadSystemSettings(database);
      const merged = systemSettingsPatchSchema.safeParse({ ...current, ...parsed.data });
      if (!merged.success) return validationError(res, merged.error);
      const changes = Object.entries(parsed.data)
        .filter(([key, value]) => JSON.stringify(current[key]) !== JSON.stringify(value))
        .map(([key]) => key);
      if (!changes.length) {
        return res.json({
          data: Object.fromEntries(generalSettingKeys.map((key) => [key, current[key]])),
        });
      }
      await database.inTransaction(async (transaction) => {
        for (const key of changes) {
          await transaction.query(
            `INSERT INTO system_settings (setting_key, setting_value, updated_by)
             VALUES ($1, $2, $3)
             ON CONFLICT (setting_key) DO UPDATE
             SET setting_value = EXCLUDED.setting_value, updated_by = EXCLUDED.updated_by`,
            [key, serializeSystemSettingValue(parsed.data[key]), req.admin.id],
          );
        }
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'system.general_settings_updated',
          entityType: 'system_settings',
          details: { changedKeys: changes },
          ip: req.ip,
          userAgent: req.get('user-agent'),
        });
      });
      const settings = { ...current, ...parsed.data };
      updateSystemSettingsCache(req.app, settings);
      return res.json({
        data: Object.fromEntries(generalSettingKeys.map((key) => [key, settings[key]])),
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
      const paymentProvider = req.app.locals.paymentProvider;
      const notifications = req.app.locals.notificationServices || {};
      const supportedCurrencies = [...new Set(currencyResult.rows
        .map((row) => String(row.currency || '').toUpperCase())
        .filter((currency) => /^[A-Z]{3}$/.test(currency)))];
      return res.json({
        data,
        settings,
        configuration: {
          notifications: {
            inApp: { supported: true, configured: true },
            email: { supported: true, configured: Boolean(notifications.emailConfigured) },
            sms: { supported: false, configured: false },
          },
          payments: {
            configured: Boolean(paymentProvider),
            provider: paymentProvider?.name || null,
            state: paymentProvider ? 'configured' : 'pending_integration',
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
      const changes = Object.entries(DEFAULT_SYSTEM_SETTINGS)
        .filter(([key, value]) => JSON.stringify(previousSettings[key]) !== JSON.stringify(value))
        .map(([key, value]) => ({ key, from: previousSettings[key], to: value }));
      await database.inTransaction(async (transaction) => {
        for (const [key, value] of Object.entries(DEFAULT_SYSTEM_SETTINGS)) {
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
      updateSystemSettingsCache(req.app, DEFAULT_SYSTEM_SETTINGS);
      return res.json({ data: DEFAULT_SYSTEM_SETTINGS });
    } catch (error) {
      return next(error);
    }
  });

  router.put('/settings/:key', requirePermission('system.settings.manage'), async (req, res, next) => {
    const key = String(req.params.key);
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
