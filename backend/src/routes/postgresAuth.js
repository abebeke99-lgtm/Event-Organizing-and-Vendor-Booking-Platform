import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { performance } from 'node:perf_hooks';
import { z } from 'zod';
import { createAuthRateLimiter } from '../middleware/authRateLimit.js';
import { appLogger } from '../lib/appLogger.js';
import { buildRoleRedirect, hashToken } from '../lib/authFlow.js';
import { getMainRoleName, getRolePermissionPolicy, getSystemLockState, isCriticalPermission } from '../lib/rbac.js';
import { DEFAULT_MAINTENANCE_MESSAGE, sanitizeMaintenanceMessage } from '../lib/maintenance.js';
import {
  emailSchema,
  parseLoginIdentifier,
  parseLoginPhoneIdentifier,
  publicRegistrationSchema,
} from '../lib/accountValidation.js';
import { getCookieOptions } from '../lib/cookieOptions.js';
import {
  REMEMBERED_SESSION_LIFETIME_MS,
  SESSION_LIFETIME_MS,
  setSessionCookie,
} from '../lib/sessionCookie.js';
import {
  DEFAULT_SYSTEM_SETTINGS,
  SYSTEM_PASSWORD_POLICY_KEYS,
  getSystemPasswordPolicyRules,
  loadSystemSettings,
  mergeSystemSettings,
  validateSystemPassword,
} from '../lib/systemSettings.js';
import { newSessionToken } from '../lib/security.js';
import { getPostgresErrorCause, isTransientPostgresError } from '../lib/postgresRetry.js';
import { getPostgresErrorDiagnostics } from '../postgresDb.js';
import { normalizeDatabaseAdapter } from '../db.js';
import { notifyAdminEvent } from '../lib/adminNotificationService.js';
import { requirePlatformUser } from '../middleware/requirePlatformUser.js';
import {
  getPasswordResetEmailConfig,
  getSmtpDiagnostic,
  isStrongOtpEmailSecret,
  resolveOtpEmailSecret,
  sendAccountVerificationOtpEmail,
  sendPasswordChangedEmail,
  sendPasswordResetOtpEmail,
  validateEmailVerificationConfiguration,
} from '../lib/passwordResetEmail.js';
import {
  createAccountVerificationToken,
  createPasswordResetCode,
  hashAccountVerificationToken,
  hashPasswordResetCode,
  hashPasswordResetEmailKey,
  verifyAccountVerificationToken,
  verifyPasswordResetCode,
} from '../lib/passwordResetSecurity.js';
import { verifyOAuthRegistrationToken } from '../lib/jwt.js';

const activeRegistrations = new Set();
const registrationLimiter = createAuthRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  message: 'Too many registration attempts. Please try again later.',
});
const passwordRecoveryLimiter = createAuthRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  message: 'Too many password recovery attempts. Please try again later.',
});
const resetIpLimits = {
  forgot: createAuthRateLimiter({ windowMs: 15 * 60 * 1000, limit: 20, message: 'Too many requests. Please try again later.' }),
  verify: createAuthRateLimiter({ windowMs: 15 * 60 * 1000, limit: 30, message: 'Too many requests. Please try again later.' }),
  reset: createAuthRateLimiter({ windowMs: 15 * 60 * 1000, limit: 20, message: 'Too many requests. Please try again later.' }),
};
const resetEmailLimits = {
  forgot: createAuthRateLimiter({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    message: 'Too many requests. Please try again later.',
    keyGenerator: (req) => hashPasswordResetEmailKey(req.body?.email),
  }),
  verify: createAuthRateLimiter({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    message: 'Too many requests. Please try again later.',
    keyGenerator: (req) => hashPasswordResetEmailKey(req.body?.email),
  }),
  reset: createAuthRateLimiter({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    message: 'Too many requests. Please try again later.',
    keyGenerator: (req) => hashPasswordResetEmailKey(req.body?.email),
  }),
};
const verificationIpLimits = {
  request: createAuthRateLimiter({ windowMs: 15 * 60 * 1000, limit: 10, message: 'Too many verification requests. Please try again later.' }),
  verify: createAuthRateLimiter({ windowMs: 15 * 60 * 1000, limit: 20, message: 'Too many verification attempts. Please try again later.' }),
};
const verificationEmailLimits = {
  request: createAuthRateLimiter({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    message: 'Too many verification requests. Please try again later.',
    keyGenerator: (req) => hashPasswordResetEmailKey(req.body?.email),
  }),
  verify: createAuthRateLimiter({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    message: 'Too many verification attempts. Please try again later.',
    keyGenerator: (req) => hashPasswordResetEmailKey(req.body?.email),
  }),
};
const setPasswordLimiter = createAuthRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  message: 'Too many password setup attempts. Please try again later.',
});
const loginLimiter = createAuthRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  message: 'Too many sign-in attempts. Please try again later.',
  skipSuccessfulRequests: true,
});

function logRouteFailure(route, error) {
  const diagnostics = getPostgresErrorDiagnostics(error);
  console.error(`[${route}] request failed`, {
    code: diagnostics.code || 'UNCLASSIFIED',
    message: diagnostics.message,
    query: diagnostics.query || undefined,
    stack: diagnostics.stack,
  });
}

function isMissingPostgresSchema(error) {
  const code = getPostgresErrorCause(error)?.code;
  return code === '42P01' || code === '42703';
}
function clearSessionCookie(res) {
  res.clearCookie('platform_session', getCookieOptions());
}

function clearOAuthRegistrationCookie(res) {
  res.clearCookie('oauth_registration', getCookieOptions({ path: '/api/platform' }));
}

function setAdminSessionCookie(res, token, rememberMe = false) {
  res.cookie('admin_session', token, getCookieOptions({
    maxAge: rememberMe ? REMEMBERED_SESSION_LIFETIME_MS : SESSION_LIFETIME_MS,
  }));
}

function logRegistrationStep(req, step, startedAt, outcome = 'ok') {
  appLogger.debug('auth.register.step', {
    requestId: req.requestId || null,
    step,
    outcome,
    durationMs: Math.round(performance.now() - startedAt),
  });
}

function scheduleRegistrationNotifications(database, req, details) {
  setImmediate(() => {
    const startedAt = performance.now();
    void inTransaction(database, (tx) => createRegistrationNotifications(tx, details))
      .then(() => logRegistrationStep(req, 'admin-notifications', startedAt))
      .catch((error) => {
        console.error('[auth.register] admin notifications failed', {
          requestId: req.requestId || null,
          durationMs: Math.round(performance.now() - startedAt),
          errorCode: typeof error?.code === 'string' ? error.code : 'UNCLASSIFIED',
        });
      });
  });
}

function query(database, sql, values = []) {
  if (typeof database?.query !== 'function') {
    throw new TypeError('PostgreSQL database adapter is unavailable.');
  }
  return database.query(sql, values);
}

function safePlatformPermissions(permissionKeys, role) {
  const allowed = new Set(getRolePermissionPolicy(getMainRoleName(role) || role));
  const values = Array.isArray(permissionKeys)
    ? permissionKeys
    : typeof permissionKeys === 'string' ? permissionKeys.split(',') : [];
  return [...new Set(values
    .map((key) => String(key ?? '').trim())
    .filter((key) => key && allowed.has(key) && !isCriticalPermission(key)))];
}

const providerRoleHistoryTableCache = new WeakMap();

async function loadProviderCapabilities(database, userId) {
  let historyTableExists = providerRoleHistoryTableCache.get(database);
  if (historyTableExists === undefined) {
    const tableResult = await query(
      database,
      `SELECT to_regclass('public.provider_role_migration_history') IS NOT NULL AS history_table_exists`,
    );
    historyTableExists = Boolean(tableResult.rows?.[0]?.history_table_exists);
    if (historyTableExists) providerRoleHistoryTableCache.set(database, true);
  }
  const directProviderCapability = historyTableExists
    ? `OR EXISTS (
         SELECT 1
         FROM user_roles assignment
         JOIN roles provider_assignment_role ON provider_assignment_role.id = assignment.role_id
         WHERE assignment.user_id = u.id
           AND LOWER(provider_assignment_role.name) = 'provider'
           AND (
             NOT EXISTS (
               SELECT 1 FROM provider_role_migration_history history
               WHERE history.user_id = u.id
             )
             OR EXISTS (
               SELECT 1 FROM provider_role_migration_history history
               WHERE history.user_id = u.id
                 AND history.provider_assignment_preexisting = TRUE
             )
           )
       )`
    : `OR EXISTS (
         SELECT 1
         FROM user_roles assignment
         JOIN roles provider_assignment_role ON provider_assignment_role.id = assignment.role_id
         WHERE assignment.user_id = u.id AND LOWER(provider_assignment_role.name) = 'provider'
       )`;
  const eventHistory = historyTableExists
    ? `OR EXISTS (
         SELECT 1
         FROM provider_role_migration_history history
         JOIN roles legacy ON legacy.id = history.legacy_role_id
         WHERE history.user_id = u.id
           AND LOWER(legacy.name) IN ('organizer', 'event organizer', 'event_organizer', 'event-organizer')
       )`
    : '';
  const vendorHistory = historyTableExists
    ? `OR EXISTS (
         SELECT 1
         FROM provider_role_migration_history history
         JOIN roles legacy ON legacy.id = history.legacy_role_id
         WHERE history.user_id = u.id AND LOWER(legacy.name) = 'vendor'
       )`
    : '';
  const result = await query(
    database,
    `SELECT
       (
         EXISTS (SELECT 1 FROM events e WHERE e.organizer_id = u.id)
         OR EXISTS (
           SELECT 1 FROM user_roles assignment
           JOIN roles legacy ON legacy.id = assignment.role_id
           WHERE assignment.user_id = u.id
             AND LOWER(legacy.name) IN ('organizer', 'event organizer', 'event_organizer', 'event-organizer')
         )
         ${eventHistory}
           ${directProviderCapability}
       ) AS events,
       (
         EXISTS (SELECT 1 FROM vendor_profiles profile WHERE profile.user_id = u.id)
         OR EXISTS (
           SELECT 1 FROM user_roles assignment
           JOIN roles legacy ON legacy.id = assignment.role_id
           WHERE assignment.user_id = u.id AND LOWER(legacy.name) = 'vendor'
         )
         ${vendorHistory}
         ${directProviderCapability}
       ) AS services
     FROM users u
     WHERE u.id = $1`,
    [userId],
  );
  const capabilities = result.rows?.[0];
  return {
    events: Boolean(capabilities?.events),
    services: Boolean(capabilities?.services),
  };
}

async function inTransaction(database, work) {
  if (typeof database?.inTransaction !== 'function') {
    throw new TypeError('PostgreSQL transaction support is unavailable.');
  }
  return database.inTransaction(work);
}

async function writeAudit(executor, {
  actorId,
  action,
  entityId,
  details,
  ip,
  userAgent,
  outcome = 'success',
}) {
  await executor.query(
    `INSERT INTO audit_logs
      (actor_id, action, entity_type, entity_id, details, ip_address, user_agent, outcome, severity)
     VALUES ($1, $2, 'authentication', $3, $4::jsonb, $5, $6, $7, $8)`,
    [
      actorId || null,
      action,
      entityId === undefined || entityId === null ? null : String(entityId),
      JSON.stringify(details),
      ip || null,
      userAgent ? String(userAgent).slice(0, 500) : null,
      outcome,
      outcome === 'failure' ? 'warning' : 'info',
    ],
  );
}

async function appendLoginAttempt(executor, accountHash, ipHash, success) {
  await executor.query(
    `INSERT INTO system_login_attempt_events (account_hash, ip_hash, success)
     VALUES ($1, $2, $3)`,
    [accountHash, ipHash, success],
  );
}

async function incrementLoginFailure(executor, identifierHash, lockoutSettings) {
  return executor.query(
    `INSERT INTO system_login_attempts
       (identifier_hash, failed_attempts, locked_until, updated_at)
     VALUES (
       $1,
       1,
       CASE WHEN $2 <= 1 THEN NOW() + ($3::double precision * INTERVAL '1 minute') END,
       NOW()
     )
     ON CONFLICT (identifier_hash) DO UPDATE
     SET failed_attempts = CASE
           WHEN system_login_attempts.locked_until IS NOT NULL
             AND system_login_attempts.locked_until <= NOW() THEN 1
           ELSE system_login_attempts.failed_attempts + 1
         END,
         locked_until = CASE
           WHEN (CASE
             WHEN system_login_attempts.locked_until IS NOT NULL
               AND system_login_attempts.locked_until <= NOW() THEN 1
             ELSE system_login_attempts.failed_attempts + 1
           END) >= $2
             THEN NOW() + ($3::double precision * INTERVAL '1 minute')
           ELSE NULL
         END,
         updated_at = NOW()
     RETURNING failed_attempts, locked_until`,
    [
      identifierHash,
      lockoutSettings.security_max_failed_login_attempts,
      lockoutSettings.security_lockout_duration_minutes,
    ],
  );
}

const securityCleanupDatabases = new WeakSet();

function scheduleSecurityDataCleanup(database) {
  if (!database || typeof database !== 'object' || securityCleanupDatabases.has(database)) return;
  securityCleanupDatabases.add(database);
  const timer = setInterval(() => {
    database.query(
      `DELETE FROM system_login_attempt_events
       WHERE attempted_at < NOW() - INTERVAL '30 days'`,
    ).then(() => database.query(
      `DELETE FROM system_login_attempts
       WHERE updated_at < NOW() - INTERVAL '30 days'
         AND (locked_until IS NULL OR locked_until <= NOW())`,
    )).catch((error) => {
      console.error('Security login-attempt cleanup failed.', error);
    });
  }, 24 * 60 * 60 * 1000);
  timer.unref();
}

async function createSession(executor, userId, lifetimeMs = SESSION_LIFETIME_MS) {
  const token = newSessionToken();
  await executor.query(
    `INSERT INTO user_sessions (token_hash, user_id, expires_at)
     VALUES ($1, $2, NOW() + ($3::double precision * INTERVAL '1 millisecond'))`,
    [hashToken(token), userId, lifetimeMs],
  );
  return token;
}

async function createAdminSession(executor, userId, lifetimeMs = SESSION_LIFETIME_MS, req) {
  const setting = await executor.query(
    `SELECT setting_value FROM system_settings
     WHERE setting_key = 'admin_session_timeout_minutes'`,
  );
  const configuredMinutes = Number(setting.rows[0]?.setting_value);
  const maximumLifetime = Number.isInteger(configuredMinutes)
    && configuredMinutes >= 5
    && configuredMinutes <= 1440
    ? configuredMinutes * 60 * 1000
    : SESSION_LIFETIME_MS;
  const effectiveLifetime = Math.min(lifetimeMs, maximumLifetime);
  const token = newSessionToken();
  await executor.query(
    `INSERT INTO admin_sessions
       (token_hash, user_id, expires_at, ip_address, user_agent, last_active_at)
     VALUES ($1, $2, NOW() + ($3::double precision * INTERVAL '1 millisecond'), $4, $5, CURRENT_TIMESTAMP)`,
    [hashToken(token), userId, effectiveLifetime, req?.ip || null, req?.get?.('user-agent')?.slice(0, 500) || null],
  );
  return token;
}

export async function createRegistrationNotifications(executor, {
  userId,
}) {
  await notifyAdminEvent(executor, 'registration.created', { entityId: userId, actorId: userId });
}

export function createPostgresAuthRouter({
  database,
  adminNamespace = false,
  otpHmacSecret = resolveOtpEmailSecret(),
  otpExpiryMinutes = process.env.OTP_EXPIRY_MINUTES,
  verificationOtpGenerator = createPasswordResetCode,
  verificationTokenGenerator = createAccountVerificationToken,
  verificationFrontendUrl = process.env.FRONTEND_URL || process.env.WEB_ORIGIN,
  accountVerificationEmailSender = sendAccountVerificationOtpEmail,
  resetOtpEmailSender = sendPasswordResetOtpEmail,
  passwordChangedEmailSender = sendPasswordChangedEmail,
  emailConfiguration = getPasswordResetEmailConfig(),
  oauthRegistrationTokenVerifier = verifyOAuthRegistrationToken,
}) {
  const normalizedDatabase = normalizeDatabaseAdapter(database);
  if (!normalizedDatabase || typeof normalizedDatabase.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }
  scheduleSecurityDataCleanup(database);
  const router = Router();
  const getVerificationConfiguration = () => {
    const environment = {
      ...process.env,
      OTP_EMAIL_SECRET: otpHmacSecret,
      OTP_HMAC_SECRET: otpHmacSecret,
      OTP_EXPIRY_MINUTES: String(otpExpiryMinutes ?? ''),
    };
    if (emailConfiguration && typeof emailConfiguration === 'object') {
      Object.assign(environment, {
        SMTP_HOST: emailConfiguration.host ?? '',
        SMTP_PORT: emailConfiguration.port === undefined || emailConfiguration.port === null
          ? ''
          : String(emailConfiguration.port),
        SMTP_USER: emailConfiguration.user ?? '',
        SMTP_PASSWORD: emailConfiguration.password ?? '',
        SMTP_FROM: emailConfiguration.from ?? '',
        SMTP_SECURE: emailConfiguration.secure === undefined
          ? ''
          : String(emailConfiguration.secure),
      });
    }
    return validateEmailVerificationConfiguration(environment);
  };

  if (!adminNamespace) {
    router.patch('/preferences/language', requirePlatformUser, async (req, res, next) => {
      const parsed = z.object({ language: z.enum(['en', 'am']) }).strict().safeParse(req.body || {});
      if (!parsed.success) return res.status(400).json({ error: 'Choose a supported language.' });
      try {
        await query(database, 'UPDATE users SET preferred_language = $1 WHERE id = $2', [
          parsed.data.language,
          req.platformUser.id,
        ]);
        return res.json({ data: { language: parsed.data.language } });
      } catch (error) {
        return next(error);
      }
    });
    router.post('/password-recovery', passwordRecoveryLimiter, async (req, res, next) => {
      const parsed = z.object({
        email: z.string().trim().min(1).max(254),
      }).strict().safeParse(req.body || {});
      if (!parsed.success) return res.status(400).json({ message: 'Enter a valid username or email and password.' });
      try {
        const identifier = parseLoginIdentifier(parsed.data.email);
        if (!identifier) return res.status(400).json({ message: 'Enter a valid username or email and password.' });
        const result = await query(
          database,
          `SELECT u.id, u.email, u.status FROM users u WHERE LOWER(u.email) = $1 OR LOWER(u.username) = $1 LIMIT 1`,
          [identifier],
        );
        const user = result.rows[0];
        if (!user || !user.password_hash) return res.status(401).json({ message: 'Invalid username/email or password' });
        if (user.status !== 'active') {
          const message = user.status === 'pending'
            ? 'This account is pending verification. Complete account verification before signing in.'
            : req.t('This account is inactive. Contact support for assistance.');
          return res.status(403).json({ message });
        }
        return res.json({ data: { userId: user.id } });
      } catch (error) {
        return next(error);
      }
    });
  }

  router.get('/availability', async (req, res, next) => {
    try {
      const result = await query(database, 'SELECT setting_key, setting_value FROM system_settings');
      const settings = mergeSystemSettings(result.rows);
      req.app.locals.systemSettings = { ...DEFAULT_SYSTEM_SETTINGS, ...settings };
      const maintenance = req.maintenanceSnapshot;
      const platformState = getSystemLockState({
        ...settings,
        maintenance_mode: false,
        platform_status: settings.platform_status === 'maintenance' ? 'open' : settings.platform_status,
      });
      return res.json({
        data: {
          platformName: settings.platform_name,
          platformDescription: settings.platform_description,
          maintenanceMode: Boolean(maintenance?.active) || platformState.locked,
          maintenanceMessage: maintenance?.message
            || sanitizeMaintenanceMessage(settings.maintenance_message || DEFAULT_MAINTENANCE_MESSAGE),
          maintenanceEstimatedReturn: maintenance?.estimatedReturn || null,
          publicRegistrationEnabled: settings.public_registration_enabled,
          defaultRegistrationRole: settings.default_registration_role,
          emailVerificationConfigured: getVerificationConfiguration().configured,
          supportEmail: settings.support_email,
          supportPhone: settings.support_phone,
          brandingLogoUrl: settings.branding_logo_url,
          platformLocale: settings.platform_locale,
          platformCurrency: settings.platform_currency,
          reportTimezone: settings.report_timezone,
        },
      });
    } catch (error) {
      if (isMissingPostgresSchema(error)) {
        console.warn('[platform.availability] system_settings schema is missing; returning safe defaults.', {
          code: getPostgresErrorCause(error)?.code,
          message: getPostgresErrorDiagnostics(error).message,
        });
        const settings = { ...DEFAULT_SYSTEM_SETTINGS };
        req.app.locals.systemSettings = settings;
        const platformState = getSystemLockState(settings);
        return res.json({
          data: {
            platformName: settings.platform_name,
            platformDescription: settings.platform_description,
            maintenanceMode: Boolean(req.maintenanceSnapshot?.active) || platformState.locked,
            maintenanceMessage: req.maintenanceSnapshot?.message || settings.maintenance_message,
            maintenanceEstimatedReturn: req.maintenanceSnapshot?.estimatedReturn || null,
            publicRegistrationEnabled: settings.public_registration_enabled,
            defaultRegistrationRole: settings.default_registration_role,
            emailVerificationConfigured: getVerificationConfiguration().configured,
            supportEmail: settings.support_email,
            supportPhone: settings.support_phone,
            brandingLogoUrl: settings.branding_logo_url,
            platformLocale: settings.platform_locale,
            platformCurrency: settings.platform_currency,
            reportTimezone: settings.report_timezone,
          },
        });
      }
      logRouteFailure('platform.availability', error);
      return next(error);
    }
  });

  router.post('/register', registrationLimiter, async (req, res, next) => {
    const requestStartedAt = performance.now();
    let activeStep = 'validation';
    const parsed = publicRegistrationSchema.safeParse(req.body || {});
    logRegistrationStep(req, 'validation', requestStartedAt, parsed.success ? 'ok' : 'invalid');
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return res.status(400).json({
        error: issue?.message || 'Invalid registration.',
        ...(typeof issue?.path[0] === 'string' ? { field: issue.path[0] } : {}),
      });
    }

    let oauthRegistration = null;
    if (req.cookies?.oauth_registration) {
      try {
        oauthRegistration = await oauthRegistrationTokenVerifier(req.cookies.oauth_registration);
      } catch {
        clearOAuthRegistrationCookie(res);
        return res.status(401).json({ error: 'OAuth registration has expired. Start again with your provider.' });
      }
      if (parsed.data.email !== oauthRegistration.email) {
        return res.status(400).json({
          error: 'Use the verified email address from your social sign-in.',
          field: 'email',
        });
      }
    }

    let registrationKey = null;
    try {
      activeStep = 'registration-settings';
      let stepStartedAt = performance.now();
      const registrationSetting = await query(
        database,
        `SELECT setting_key, setting_value FROM system_settings
         WHERE setting_key = ANY($1::varchar[])`,
        [['public_registration_enabled', ...SYSTEM_PASSWORD_POLICY_KEYS]],
      );
      const registrationSettings = mergeSystemSettings(registrationSetting.rows);
      logRegistrationStep(req, activeStep, stepStartedAt);
      if (!registrationSettings.public_registration_enabled) {
        return res.status(403).json({ error: 'Public registration is currently disabled.' });
      }
      const passwordPolicyError = validateSystemPassword(parsed.data.password, registrationSettings);
      if (passwordPolicyError) return res.status(400).json({ error: passwordPolicyError, field: 'password' });
      const normalizedEmail = parsed.data.email;
      const { phone } = parsed.data;
      registrationKey = `${normalizedEmail.toLowerCase()}|${phone}`;
      if (activeRegistrations.has(registrationKey)) {
        return res.status(409).json({
          code: 'REGISTRATION_IN_PROGRESS',
          error: 'A registration for this email or phone number is already in progress.',
        });
      }
      activeRegistrations.add(registrationKey);
      const roleName = 'customer';

      activeStep = 'duplicate-check';
      stepStartedAt = performance.now();
      const duplicates = await query(
        database,
        `SELECT
           EXISTS (SELECT 1 FROM users WHERE LOWER(email) = LOWER($1)) AS email_exists,
           EXISTS (SELECT 1 FROM users WHERE phone = $2) AS phone_exists`,
        [normalizedEmail, phone],
      );
      const emailExists = Boolean(duplicates.rows[0]?.email_exists);
      const phoneExists = Boolean(duplicates.rows[0]?.phone_exists);
      logRegistrationStep(req, activeStep, stepStartedAt, emailExists ? 'email-duplicate' : phoneExists ? 'phone-duplicate' : 'clear');
      if (emailExists) {
        return res.status(409).json({ error: 'That email address is already in use.', field: 'email' });
      }
      if (phoneExists) {
        return res.status(409).json({ error: 'That phone number is already in use.', field: 'phone' });
      }

      activeStep = 'password-hash';
      stepStartedAt = performance.now();
      const passwordHash = await bcrypt.hash(parsed.data.password, 12);
      logRegistrationStep(req, activeStep, stepStartedAt);
      const preferredLanguage = req.language === 'am' ? 'am' : 'en';

      const transactionStartedAt = performance.now();
      const created = await inTransaction(database, async (tx) => {
        activeStep = 'role-lookup';
        let transactionStepStartedAt = performance.now();
        const role = await tx.query(
          `SELECT id FROM roles
           WHERE LOWER(name) = $1 AND is_active = TRUE AND is_admin = FALSE
           LIMIT 1`,
          [roleName],
        );
        if (!role.rows[0]) {
          const error = new Error('The selected account type is unavailable.');
          error.status = 503;
          throw error;
        }
        logRegistrationStep(req, activeStep, transactionStepStartedAt);

        activeStep = 'user-insert';
        transactionStepStartedAt = performance.now();
        const inserted = await tx.query(
          `INSERT INTO users
             (full_name, email, phone, password_hash, status, email_verified,
              registration_review_status, preferred_language, terms_accepted_at)
           VALUES ($1, $2, $3, $4, 'pending', $5, 'pending', $6, CURRENT_TIMESTAMP)
           RETURNING id`,
          [
            parsed.data.fullName,
            normalizedEmail,
            phone,
            passwordHash,
            oauthRegistration?.emailVerified === true,
            preferredLanguage,
          ],
        );
        const userId = inserted.rows[0].id;
        logRegistrationStep(req, activeStep, transactionStepStartedAt);

        if (oauthRegistration) {
          activeStep = 'oauth-identity-insert';
          transactionStepStartedAt = performance.now();
          await tx.query(
            `INSERT INTO oauth_identities
               (user_id, provider, provider_subject, provider_email, email_verified)
             VALUES ($1, $2, $3, $4, TRUE)`,
            [
              userId,
              oauthRegistration.provider,
              oauthRegistration.subject,
              oauthRegistration.email,
            ],
          );
          logRegistrationStep(req, activeStep, transactionStepStartedAt);
        }

        activeStep = 'role-and-audit';
        transactionStepStartedAt = performance.now();
        await tx.query(
          'INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)',
          [userId, role.rows[0].id],
        );
        await writeAudit(tx, {
          actorId: userId,
          action: 'auth.register',
          entityId: userId,
          details: {
            role: roleName,
            registrationReviewRequired: true,
            ...(oauthRegistration ? { provider: oauthRegistration.provider } : {}),
          },
          ip: req.ip,
        });
        logRegistrationStep(req, activeStep, transactionStepStartedAt);
        return { id: userId };
      });

      activeStep = 'transaction-commit';
      logRegistrationStep(req, activeStep, transactionStartedAt);
      scheduleRegistrationNotifications(database, req, {
        name: parsed.data.fullName || phone,
        userId: created.id,
        role: roleName,
      });
      logRegistrationStep(req, 'complete', requestStartedAt);
      if (oauthRegistration) clearOAuthRegistrationCookie(res);
      return res.status(202).json({
        data: {
          registrationPending: true,
          status: 'pending',
          registrationReviewStatus: 'pending',
          role: roleName,
        },
      });
    } catch (error) {
      console.error('[auth.register] failed', {
        requestId: req.requestId || null,
        step: activeStep,
        durationMs: Math.round(performance.now() - requestStartedAt),
        errorCode: typeof error?.code === 'string' ? error.code : 'UNCLASSIFIED',
      });
      if (error.code === '23505' && /email/i.test(error.constraint || '')) {
        return res.status(409).json({ error: 'That email address is already in use.', field: 'email' });
      }
      if (error.code === '23505' && /phone/i.test(error.constraint || '')) {
        return res.status(409).json({ error: 'That phone number is already in use.', field: 'phone' });
      }
      if (error.code === '23505' && /provider|subject/i.test(error.constraint || '')) {
        return res.status(409).json({
          error: 'This provider account is already linked to an account.',
          field: 'email',
        });
      }
      return res.status(500).json({ error: 'Registration is temporarily unavailable. Please try again.' });
    } finally {
      if (registrationKey) activeRegistrations.delete(registrationKey);
    }
  });

  {
    const verificationCryptographyReady = () => {
      const expiry = Number(otpExpiryMinutes);
      return isStrongOtpEmailSecret(otpHmacSecret)
        && Number.isInteger(expiry) && expiry >= 1 && expiry <= 30;
    };
    const verificationRequestSchema = z.object({ email: emailSchema }).strict();
    const verificationSchema = verificationRequestSchema.extend({
      code: z.string().regex(/^\d{6}$/),
    }).strict();
    const verificationLinkSchema = verificationRequestSchema.extend({
      token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    }).strict();
    const genericVerificationResponse = {
      message: 'If verification is required for this account, check its inbox for instructions.',
    };

    router.post('/account/verification/resend',
      verificationIpLimits.request,
      verificationEmailLimits.request,
      async (req, res, next) => {
        const parsed = verificationRequestSchema.safeParse(req.body || {});
        if (!parsed.success) return res.status(400).json({ error: 'Enter a valid email address.' });
        const configuration = getVerificationConfiguration();
        if (!verificationCryptographyReady() || !configuration.configured) {
          return res.status(503).json({
            code: 'EMAIL_VERIFICATION_UNAVAILABLE',
            error: 'Email verification is not configured. Contact the platform administrator.',
            missingConfiguration: configuration.missingOrInvalidVariables,
          });
        }
        try {
          const expiryMinutes = Number(otpExpiryMinutes);
          const challenge = await inTransaction(database, async (tx) => {
            const found = await tx.query(
              `SELECT id, full_name, email, status, email_verified, password_hash, preferred_language,
                      registration_review_status
               FROM users WHERE LOWER(email) = $1 LIMIT 1 FOR UPDATE`,
              [parsed.data.email],
            );
            const user = found.rows[0];
            const canVerifyPendingAdminAccount = user?.status === 'pending' && Boolean(user.password_hash);
            if (!user || (user.status !== 'active' && !canVerifyPendingAdminAccount) || user.email_verified
              || (user.registration_review_status != null
                && user.registration_review_status !== 'approved')) return null;
            const recent = await tx.query(
              `SELECT id FROM account_verification_otps
               WHERE user_id = $1 AND created_at > NOW() - INTERVAL '60 seconds'
               ORDER BY created_at DESC LIMIT 1`,
              [user.id],
            );
            if (recent.rows[0]) return null;
            await tx.query(
              `UPDATE account_verification_otps SET used_at = NOW()
               WHERE user_id = $1 AND used_at IS NULL`,
              [user.id],
            );
            const code = verificationOtpGenerator();
            if (!/^\d{6}$/.test(String(code))) {
              throw new Error('The account verification code generator returned an invalid code.');
            }
            const token = verificationTokenGenerator();
            if (!/^[A-Za-z0-9_-]{43}$/.test(String(token))) {
              throw new Error('The account verification token generator returned an invalid token.');
            }
            const inserted = await tx.query(
              `INSERT INTO account_verification_otps
                 (user_id, otp_hash, verification_token_hash, expires_at, ip, user_agent)
               VALUES ($1, $2, $3, NOW() + ($4 * INTERVAL '1 minute'), $5, $6)
               RETURNING id`,
              [
                user.id,
                hashPasswordResetCode(code, user.id, otpHmacSecret),
                hashAccountVerificationToken(token, user.id, otpHmacSecret),
                expiryMinutes,
                req.ip || null,
                String(req.get('user-agent') || '').slice(0, 512) || null,
              ],
            );
            const verificationUrl = verificationFrontendUrl
              ? new URL('/verify-email', verificationFrontendUrl)
              : null;
            if (verificationUrl) {
              if (!['http:', 'https:'].includes(verificationUrl.protocol)
                || (process.env.NODE_ENV === 'production' && verificationUrl.protocol !== 'https:')
                || verificationUrl.username || verificationUrl.password) {
                throw new Error('Account verification frontend URL is invalid.');
              }
              verificationUrl.searchParams.set('email', user.email);
              verificationUrl.hash = new URLSearchParams({ token }).toString();
            }
            return { id: inserted.rows[0].id, user, code, token, verificationUrl };
          });
          if (challenge) {
            try {
              await accountVerificationEmailSender({
                email: challenge.user.email,
                name: challenge.user.full_name,
                otp: challenge.code,
                verificationUrl: challenge.verificationUrl?.href,
                language: challenge.user.preferred_language === 'am' ? 'am' : 'en',
                expiryMinutes,
              });
            } catch (error) {
              console.error('Account verification OTP delivery failed.', getSmtpDiagnostic(error));
              try {
                await query(
                  database,
                  'UPDATE account_verification_otps SET used_at = NOW() WHERE id = $1 AND used_at IS NULL',
                  [challenge.id],
                );
              } catch (cleanupError) {
                console.error('Account verification challenge cleanup failed.', {
                  errorCode: typeof cleanupError?.code === 'string' ? cleanupError.code : 'UNCLASSIFIED',
                });
              }
            }
          }
          return res.status(202).json(genericVerificationResponse);
        } catch (error) {
          if (isMissingPostgresSchema(error)) {
            logRouteFailure('auth.login.security-schema', error);
            return res.status(503).json({
              message: 'Security schema is not up to date. Run migrations.',
              code: 'DB_SCHEMA_INCOMPLETE',
            });
          }
          logRouteFailure('auth.login', error);
          return next(error);
        }
      });

    router.post('/account/verification/verify',
      verificationIpLimits.verify,
      verificationEmailLimits.verify,
      async (req, res, next) => {
        const parsed = verificationSchema.safeParse(req.body || {});
        if (!parsed.success) return res.status(400).json({ error: 'Invalid or expired verification code.' });
        if (!verificationCryptographyReady()) {
          return res.status(503).json({ error: 'Email verification is temporarily unavailable. Please try again later.' });
        }
        try {
          const result = await verifyAccountVerificationCredential({
            email: parsed.data.email,
            credential: parsed.data.code,
            credentialType: 'code',
            req,
          });
          if (!result) return res.status(400).json({ error: 'Invalid or expired verification code.' });
          return res.json({ data: { user: result.user } });
        } catch (error) {
          return next(error);
        }
      });

    router.post('/account/verification/verify-link',
      verificationIpLimits.verify,
      verificationEmailLimits.verify,
      async (req, res, next) => {
        const parsed = verificationLinkSchema.safeParse(req.body || {});
        if (!parsed.success) return res.status(400).json({ error: 'Invalid or expired verification link.' });
        if (!verificationCryptographyReady()) {
          return res.status(503).json({ error: 'Email verification is temporarily unavailable. Please try again later.' });
        }
        try {
          const result = await verifyAccountVerificationCredential({
            email: parsed.data.email,
            credential: parsed.data.token,
            credentialType: 'token',
            req,
          });
          if (!result) return res.status(400).json({ error: 'Invalid or expired verification link.' });
          return res.json({ data: { user: result.user } });
        } catch (error) {
          return next(error);
        }
      });

    async function verifyAccountVerificationCredential({ email, credential, credentialType, req }) {
      return inTransaction(database, async (tx) => {
        const found = await tx.query(
          `SELECT otp.id, otp.user_id, otp.otp_hash, otp.verification_token_hash,
                  otp.expires_at, otp.attempts, u.status, u.email_verified,
                  u.password_hash, u.registration_review_status, u.full_name, u.email,
                  u.phone, u.preferred_language, LOWER(r.name) AS role
           FROM account_verification_otps otp
           JOIN users u ON u.id = otp.user_id
           JOIN user_roles ur ON ur.user_id = u.id
           JOIN roles r ON r.id = ur.role_id AND r.is_active = TRUE
           WHERE LOWER(u.email) = $1 AND otp.used_at IS NULL
           ORDER BY otp.created_at DESC LIMIT 1
           FOR UPDATE OF otp, u`,
          [email],
        );
        const challenge = found.rows[0];
        const canVerifyPendingAdminAccount = challenge?.status === 'pending' && Boolean(challenge.password_hash);
        if (!challenge || (challenge.status !== 'active' && !canVerifyPendingAdminAccount) || challenge.email_verified
          || (challenge.registration_review_status != null
            && challenge.registration_review_status !== 'approved')
          || new Date(challenge.expires_at).getTime() <= Date.now()
          || (credentialType === 'code' && Number(challenge.attempts) >= 5)) return null;
        const isValid = credentialType === 'token'
          ? verifyAccountVerificationToken(
            credential,
            challenge.user_id,
            String(challenge.verification_token_hash || '').trim(),
            otpHmacSecret,
          )
          : verifyPasswordResetCode(
            credential,
            challenge.user_id,
            String(challenge.otp_hash).trim(),
            otpHmacSecret,
          );
        if (!isValid) {
          if (credentialType === 'code') {
            const attempts = Number(challenge.attempts) + 1;
            await tx.query(
              `UPDATE account_verification_otps
               SET attempts = $1::integer,
                   used_at = CASE WHEN $1::integer >= 5 THEN NOW() ELSE used_at END
               WHERE id = $2`,
              [attempts, challenge.id],
            );
          }
          return null;
        }
        await tx.query(
          'UPDATE account_verification_otps SET used_at = NOW() WHERE id = $1',
          [challenge.id],
        );
        await tx.query(
          `UPDATE users
           SET email_verified = TRUE,
               status = CASE WHEN status = 'pending' AND password_hash IS NOT NULL THEN 'active' ELSE status END
           WHERE id = $1 AND email_verified = FALSE`,
          [challenge.user_id],
        );
        await writeAudit(tx, {
          actorId: challenge.user_id,
          action: 'auth.email_verified',
          entityId: challenge.user_id,
          details: { channel: 'email' },
          ip: req.ip,
        });
        return {
          user: {
            id: challenge.user_id,
            name: challenge.full_name,
            full_name: challenge.full_name,
            email: challenge.email,
            phone: challenge.phone,
            role: challenge.role,
            preferred_language: challenge.preferred_language,
          },
        };
      });
    }
  }

  router.post('/set-password', setPasswordLimiter, async (req, res, next) => {
    const parsed = z.object({
      token: z.string().min(32).max(128),
      password: z.string().min(1).max(128),
    }).strict().safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid password setup request.' });
    }

    try {
      const passwordSettings = await loadSystemSettings(database, SYSTEM_PASSWORD_POLICY_KEYS);
      const passwordPolicyError = validateSystemPassword(parsed.data.password, passwordSettings);
      if (passwordPolicyError) return res.status(400).json({ error: passwordPolicyError });
      const passwordHash = await bcrypt.hash(parsed.data.password, 12);
      await inTransaction(database, async (tx) => {
        const token = await tx.query(
          `SELECT prt.user_id, u.email, u.status, u.registration_review_status
           FROM password_reset_tokens prt
           JOIN users u ON u.id = prt.user_id
           WHERE prt.token_hash = $1 AND prt.expires_at > NOW()
             AND prt.used_at IS NULL
           FOR UPDATE OF prt, u`,
          [hashToken(parsed.data.token)],
        );
        const invitation = token.rows[0];
        if (!invitation || invitation.status !== 'pending'
          || invitation.registration_review_status !== null) {
          throw Object.assign(new Error('This invitation link has expired or has already been used.'), { status: 400 });
        }
        await tx.query(
          "UPDATE users SET password_hash = $1, status = 'active', email_verified = TRUE WHERE id = $2",
          [passwordHash, invitation.user_id],
        );
        await tx.query(
          'UPDATE password_reset_tokens SET used_at = NOW() WHERE user_id = $1',
          [invitation.user_id],
        );
        await writeAudit(tx, {
          actorId: invitation.user_id,
          action: 'auth.invitation_password_set',
          entityId: invitation.user_id,
          details: {},
          ip: req.ip,
        });
      });
      return res.json({ success: true, message: 'Password set successfully.' });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      return next(error);
    }
  });

  if (!adminNamespace) {
    const resetCryptographyReady = () => {
      const expiry = Number(otpExpiryMinutes);
      return isStrongOtpEmailSecret(otpHmacSecret)
        && Number.isInteger(expiry) && expiry >= 1 && expiry <= 30;
    };
    const resetEmailReady = () => Boolean(emailConfiguration);
    const resetServiceUnavailable = (res) => res.status(503).json({
      error: 'Password reset is temporarily unavailable. Please try again later.',
    });
    const genericResetResponse = {
      message: 'If an account exists for this email, a verification code has been sent.',
    };
    const resetEmailSchema = z.object({ email: emailSchema }).strict();
    const resetVerifySchema = resetEmailSchema.extend({ code: z.string().regex(/^\d{6}$/) }).strict();
    const resetPasswordSchema = z.object({
      email: emailSchema,
      resetSessionToken: z.string().min(32).max(256),
      newPassword: z.string().min(1).max(128),
      confirmPassword: z.string().min(1).max(128),
    }).strict().refine((value) => value.newPassword === value.confirmPassword, {
      message: 'Passwords do not match.',
      path: ['confirmPassword'],
    });

    router.post('/account/password/forgot',
      resetIpLimits.forgot,
      resetEmailLimits.forgot,
      async (req, res, next) => {
        const parsed = resetEmailSchema.safeParse(req.body || {});
        if (!parsed.success) return res.status(400).json({ error: 'Enter a valid email address.' });
        if (!resetCryptographyReady() || !resetEmailReady()) {
          console.error('Password reset OTP delivery is unavailable: required configuration is missing or invalid.');
          return resetServiceUnavailable(res);
        }
        try {
          const expiryMinutes = Number(otpExpiryMinutes);
          const challenge = await inTransaction(database, async (tx) => {
            const found = await tx.query(
              `SELECT id, full_name, email, status, preferred_language
               FROM users WHERE LOWER(email) = $1 LIMIT 1 FOR UPDATE`,
              [parsed.data.email],
            );
            const user = found.rows[0];
            const userId = user?.id ?? 0;
            const accountCanReceiveEmail = user?.status === 'active';
            const cooldown = await tx.query(
              `SELECT id FROM password_reset_otps
               WHERE user_id = $1 AND created_at > NOW() - INTERVAL '60 seconds'
               ORDER BY created_at DESC LIMIT 1`,
              [userId],
            );
            await tx.query(
              `UPDATE password_reset_otps SET used_at = NOW()
               WHERE user_id = $1 AND used_at IS NULL
                 AND NOT EXISTS (
                   SELECT 1 FROM password_reset_otps
                   WHERE user_id = $1 AND created_at > NOW() - INTERVAL '60 seconds'
                 )`,
              [userId],
            );
            await tx.query(
              `UPDATE password_reset_sessions SET used_at = NOW()
               WHERE user_id = $1 AND used_at IS NULL
                 AND NOT EXISTS (
                   SELECT 1 FROM password_reset_otps
                   WHERE user_id = $1 AND created_at > NOW() - INTERVAL '60 seconds'
                 )`,
              [userId],
            );
            await tx.query(
              `UPDATE password_reset_otp_challenges
               SET consumed_at = NOW(), reset_token_used_at = NOW()
               WHERE user_id = $1
                 AND NOT EXISTS (
                   SELECT 1 FROM password_reset_otps
                   WHERE user_id = $1 AND created_at > NOW() - INTERVAL '60 seconds'
                 )`,
              [userId],
            );
            const code = createPasswordResetCode();
            const inserted = await tx.query(
              `INSERT INTO password_reset_otps
                 (user_id, otp_hash, expires_at, ip, user_agent)
               SELECT $1::bigint, $2, NOW() + ($3 * INTERVAL '1 minute'), $4, $5
               WHERE $1::bigint <> 0
                 AND EXISTS (SELECT 1 FROM users WHERE id = $1::bigint AND status = 'active')
                 AND NOT EXISTS (
                   SELECT 1 FROM password_reset_otps
                   WHERE user_id = $1::bigint AND created_at > NOW() - INTERVAL '60 seconds'
                 )
               RETURNING id`,
              [
                userId,
                hashPasswordResetCode(code, userId, otpHmacSecret),
                expiryMinutes,
                req.ip || null,
                String(req.get('user-agent') || '').slice(0, 512) || null,
              ],
            );
            if (!accountCanReceiveEmail || cooldown.rows[0] || !inserted.rows[0]) return null;
            return { id: inserted.rows[0].id, user, code };
          });
          if (challenge) {
            setImmediate(() => {
              Promise.resolve().then(() => resetOtpEmailSender({
                email: challenge.user.email,
                name: challenge.user.full_name,
                otp: challenge.code,
                language: challenge.user.preferred_language === 'am' ? 'am' : 'en',
                expiryMinutes: Number(otpExpiryMinutes),
              })).catch(async (error) => {
                console.error('Password reset OTP email delivery failed.', getSmtpDiagnostic(error));
                try {
                  await query(
                    database,
                    'UPDATE password_reset_otps SET used_at = NOW() WHERE id = $1 AND used_at IS NULL',
                    [challenge.id],
                  );
                } catch (cleanupError) {
                  console.error('Failed to invalidate an undelivered password reset challenge.');
                }
              });
            });
          }
          return res.status(202).json(genericResetResponse);
        } catch (error) {
          return next(error);
        }
      });

    router.post('/account/password/verify-otp',
      resetIpLimits.verify,
      resetEmailLimits.verify,
      async (req, res, next) => {
        const parsed = resetVerifySchema.safeParse(req.body || {});
        if (!parsed.success) return res.status(400).json({ error: 'Invalid or expired code.' });
        if (!resetCryptographyReady()) return resetServiceUnavailable(res);
        try {
          const result = await inTransaction(database, async (tx) => {
            const found = await tx.query(
              `SELECT otp.id, otp.user_id, otp.otp_hash, otp.expires_at, otp.attempts,
                      u.status
               FROM password_reset_otps otp
               JOIN users u ON u.id = otp.user_id
               WHERE LOWER(u.email) = $1 AND otp.used_at IS NULL
               ORDER BY otp.created_at DESC LIMIT 1
               FOR UPDATE OF otp`,
              [parsed.data.email],
            );
            const challenge = found.rows[0];
            if (!challenge || challenge.status !== 'active'
              || new Date(challenge.expires_at).getTime() <= Date.now()
              || Number(challenge.attempts) >= 5) return null;
            if (!verifyPasswordResetCode(
              parsed.data.code,
              challenge.user_id,
              String(challenge.otp_hash).trim(),
              otpHmacSecret,
            )) {
              const attempts = Number(challenge.attempts) + 1;
              await tx.query(
                `UPDATE password_reset_otps
                 SET attempts = $1, used_at = CASE WHEN $1 >= 5 THEN NOW() ELSE used_at END
                 WHERE id = $2`,
                [attempts, challenge.id],
              );
              return null;
            }
            await tx.query('UPDATE password_reset_otps SET used_at = NOW() WHERE id = $1', [challenge.id]);
            const resetSessionToken = newSessionToken();
            await tx.query(
              `INSERT INTO password_reset_sessions (user_id, token_hash, expires_at)
               VALUES ($1, $2, NOW() + INTERVAL '10 minutes')`,
              [challenge.user_id, hashToken(resetSessionToken)],
            );
            return { resetSessionToken };
          });
          if (!result) return res.status(400).json({ error: 'Invalid or expired code.' });
          return res.json(result);
        } catch (error) {
          return next(error);
        }
      });

    router.post('/account/password/reset',
      resetIpLimits.reset,
      resetEmailLimits.reset,
      async (req, res, next) => {
        const parsed = resetPasswordSchema.safeParse(req.body || {});
        if (!parsed.success) {
          const mismatch = parsed.error.issues.some((issue) => issue.path.includes('confirmPassword'));
          return res.status(400).json({
            error: mismatch ? 'Passwords do not match.' : 'Enter a valid password.',
          });
        }
        if (!resetCryptographyReady()) return resetServiceUnavailable(res);
        try {
          const passwordSettings = await loadSystemSettings(database, SYSTEM_PASSWORD_POLICY_KEYS);
          const passwordPolicyError = validateSystemPassword(parsed.data.newPassword, passwordSettings);
          if (passwordPolicyError) return res.status(400).json({ error: passwordPolicyError });
          const passwordHash = await bcrypt.hash(parsed.data.newPassword, 12);
          const changed = await inTransaction(database, async (tx) => {
            const found = await tx.query(
              `SELECT reset.id AS reset_session_id, reset.user_id, u.email, u.full_name,
                      u.password_hash, u.status, u.preferred_language
               FROM password_reset_sessions reset
               JOIN users u ON u.id = reset.user_id
               WHERE reset.token_hash = $1 AND LOWER(u.email) = $2
                 AND reset.used_at IS NULL AND reset.expires_at > NOW()
               LIMIT 1 FOR UPDATE OF reset, u`,
              [hashToken(parsed.data.resetSessionToken), parsed.data.email],
            );
            const user = found.rows[0];
            if (!user || user.status !== 'active') {
              const error = new Error('Invalid or expired reset session.');
              error.status = 400;
              throw error;
            }
            if (user.password_hash && await bcrypt.compare(parsed.data.newPassword, user.password_hash)) {
              const error = new Error('New password must be different from your current password.');
              error.status = 400;
              throw error;
            }
            await tx.query('UPDATE users SET password_hash = $1 WHERE id = $2', [passwordHash, user.user_id]);
            await tx.query(
              'UPDATE password_reset_sessions SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL',
              [user.user_id],
            );
            await tx.query(
              'UPDATE password_reset_otps SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL',
              [user.user_id],
            );
            await tx.query('DELETE FROM password_reset_otp_challenges WHERE user_id = $1', [user.user_id]);
            await tx.query('DELETE FROM password_reset_tokens WHERE user_id = $1', [user.user_id]);
            await tx.query('DELETE FROM user_sessions WHERE user_id = $1', [user.user_id]);
            await tx.query('DELETE FROM admin_sessions WHERE user_id = $1', [user.user_id]);
            await writeAudit(tx, {
              actorId: user.user_id,
              action: 'auth.password_reset',
              entityId: user.user_id,
              details: {},
              ip: req.ip,
            });
            return {
              email: user.email,
              name: user.full_name,
              language: user.preferred_language === 'am' ? 'am' : 'en',
            };
          });
          setImmediate(() => {
            Promise.resolve().then(() => passwordChangedEmailSender(changed)).catch((error) => {
              console.error('Password change notification email failed.', getSmtpDiagnostic(error));
            });
          });
          return res.json({ message: 'Password reset successfully. Please sign in.' });
        } catch (error) {
          if (error.status) return res.status(error.status).json({ error: error.message });
          return next(error);
        }
      });
  }

  if (!adminNamespace) {
    router.get('/password-policy', async (_req, res, next) => {
      try {
        const settings = await loadSystemSettings(database, SYSTEM_PASSWORD_POLICY_KEYS);
        return res.json({ rules: getSystemPasswordPolicyRules(settings) });
      } catch (error) {
        return next(error);
      }
    });
  }

  router.post('/login', loginLimiter, async (req, res, next) => {
    const schema = z.object({
      email: z.string().trim().min(1).max(254),
      password: z.string().min(1).max(128),
      rememberMe: z.boolean().optional().default(false),
    }).strict();
    const parsed = schema.safeParse(req.body || {});
    const identifier = parsed.success ? parseLoginIdentifier(parsed.data.email) : null;
    const phoneIdentifier = parsed.success ? parseLoginPhoneIdentifier(parsed.data.email) : null;
    if (!parsed.success || !identifier) {
      return res.status(400).json({ message: 'Enter a valid username, email, or phone number and password.' });
    }

    try {
      const lockoutSettings = await loadSystemSettings(database, [
        'security_max_failed_login_attempts',
        'security_lockout_duration_minutes',
      ]);
      const result = await query(
        database,
        `SELECT u.id, u.full_name, u.email, u.phone, u.password_hash, u.digital_id, u.fid_number, u.status,
                u.email_verified, u.registration_review_status,
                CASE
                  WHEN r.is_admin = TRUE OR r.is_super_admin = TRUE OR LOWER(TRIM(r.main_role)) = 'admin'
                    THEN 'admin'
                  WHEN LOWER(TRIM(r.main_role)) = 'provider'
                    OR LOWER(TRIM(r.name)) IN ('organizer', 'event organizer', 'event_organizer', 'event-organizer', 'vendor', 'provider')
                    THEN 'provider'
                  WHEN LOWER(TRIM(r.main_role)) = 'customer'
                    OR LOWER(TRIM(r.name)) IN ('customer', 'visitor', 'guest')
                    THEN 'customer'
                  ELSE LOWER(TRIM(r.name))
                END AS role,
                r.main_role, r.is_admin, r.is_super_admin, r.is_active AS role_is_active,
                ARRAY(
                  SELECT DISTINCT p.permission_key
                  FROM user_roles permission_ur
                  JOIN roles permission_r ON permission_r.id = permission_ur.role_id
                  JOIN role_permissions permission_rp ON permission_rp.role_id = permission_r.id
                  JOIN permissions p ON p.id = permission_rp.permission_id
                  WHERE permission_ur.user_id = u.id AND permission_r.is_active = TRUE
                  ORDER BY p.permission_key
                ) AS permission_keys,
                COALESCE((
                  SELECT JSONB_AGG(JSONB_BUILD_OBJECT(
                    'id', assigned_role.id,
                    'name', assigned_role.name,
                    'main_role', assigned_role.main_role,
                    'is_admin', assigned_role.is_admin,
                    'is_super_admin', assigned_role.is_super_admin,
                    'is_active', assigned_role.is_active
                  ) ORDER BY assigned_role.id)
                  FROM user_roles assigned_ur
                  JOIN roles assigned_role ON assigned_role.id = assigned_ur.role_id
                  WHERE assigned_ur.user_id = u.id
                ), '[]'::jsonb) AS assigned_roles
         FROM users u
         JOIN user_roles ur ON ur.user_id = u.id
         JOIN roles r ON r.id = ur.role_id
         WHERE LOWER(u.email) = $1 OR LOWER(u.username) = $1 OR u.phone = $2
         ORDER BY CASE WHEN r.is_admin = TRUE OR r.is_super_admin = TRUE
                           OR LOWER(TRIM(r.main_role)) = 'admin' THEN 0 ELSE 1 END,
           r.is_active DESC,
           CASE WHEN r.is_admin = TRUE OR r.is_super_admin = TRUE
                     OR LOWER(TRIM(r.main_role)) = 'admin' THEN 1
                WHEN LOWER(TRIM(r.main_role)) = 'provider'
                     OR LOWER(TRIM(r.name)) IN ('provider', 'organizer', 'event organizer', 'event_organizer', 'event-organizer', 'vendor') THEN 2
                WHEN LOWER(TRIM(r.main_role)) = 'customer'
                     OR LOWER(TRIM(r.name)) IN ('customer', 'visitor', 'guest') THEN 3 ELSE 4 END
         `,
        [identifier, phoneIdentifier],
      );
      const accountCandidate = result.rows[0];
      const accountHash = hashToken(accountCandidate
        ? `account:${accountCandidate.id}`
        : `identifier:${identifier.toLowerCase()}`);
      const ipHash = hashToken(`ip:${String(req.ip || 'unknown')}`);
      const lockoutHashes = [accountHash, ipHash];
      const lockoutState = await query(
        database,
        `SELECT identifier_hash, failed_attempts, locked_until,
                locked_until > NOW() AS is_locked,
                locked_until IS NOT NULL AND locked_until <= NOW() AS lockout_expired,
                GREATEST(1, CEIL(EXTRACT(EPOCH FROM (locked_until - NOW()))))::integer AS retry_after
         FROM system_login_attempts
         WHERE identifier_hash = ANY($1::char(64)[])`,
        [lockoutHashes],
      );
      const activeLockouts = lockoutState.rows.filter((row) => row.is_locked);
      if (activeLockouts.length) {
        await inTransaction(database, (transaction) => appendLoginAttempt(
          transaction,
          accountHash,
          ipHash,
          false,
        ));
        const retryAfterSeconds = Math.max(
          ...activeLockouts.map((row) => Number(row.retry_after) || 1),
        );
        res.setHeader('Retry-After', String(retryAfterSeconds));
        return res.status(429).json({
          message: 'Too many unsuccessful sign-in attempts. Try again after the lockout period.',
          retryAfterSeconds,
        });
      }
      const expiredLockoutScopes = lockoutState.rows
        .filter((row) => row.lockout_expired)
        .map((row) => row.identifier_hash === accountHash ? 'account' : 'ip');
      let user;
      for (const candidate of result.rows) {
        if (candidate.password_hash && await bcrypt.compare(parsed.data.password, candidate.password_hash)) {
          user = candidate;
          break;
        }
      }
      if (!user) {
        const failure = await inTransaction(database, async (transaction) => {
          await appendLoginAttempt(transaction, accountHash, ipHash, false);
          const counters = await Promise.all(lockoutHashes.map((identifierHash) => (
            incrementLoginFailure(transaction, identifierHash, lockoutSettings)
          )));
          const lockedScopes = counters
            .map((counter, index) => counter.rows[0]?.locked_until
              && Number(counter.rows[0]?.failed_attempts) === lockoutSettings.security_max_failed_login_attempts
              ? (index === 0 ? 'account' : 'ip')
              : null)
            .filter(Boolean);
          if (expiredLockoutScopes.length) {
            await writeAudit(transaction, {
              actorId: accountCandidate?.id || null,
              action: 'auth.login_lockout_expired',
              entityId: accountCandidate?.id || null,
              details: { scopes: expiredLockoutScopes },
              ip: req.ip,
              userAgent: req.get('user-agent'),
            });
          }
          if (lockedScopes.length) {
            await writeAudit(transaction, {
              actorId: accountCandidate?.id || null,
              action: 'auth.login_lockout',
              entityId: accountCandidate?.id || null,
              details: {
                scopes: lockedScopes,
                failedAttemptLimit: lockoutSettings.security_max_failed_login_attempts,
                durationMinutes: lockoutSettings.security_lockout_duration_minutes,
              },
              ip: req.ip,
              userAgent: req.get('user-agent'),
              outcome: 'failure',
            });
          }
          return {
            locked: lockedScopes.length > 0,
            retryAfterSeconds: Math.max(...counters.map((counter) => {
              const row = counter.rows[0];
              return row?.locked_until
                ? Math.max(1, Math.ceil((new Date(row.locked_until).getTime() - Date.now()) / 1000))
                : 1;
            })),
          };
        });
        if (failure.locked) {
          res.setHeader('Retry-After', String(failure.retryAfterSeconds));
          return res.status(429).json({
            message: 'Too many unsuccessful sign-in attempts. Try again after the lockout period.',
            retryAfterSeconds: failure.retryAfterSeconds,
          });
        }
        return res.status(401).json({ message: 'Invalid username/email or password' });
      }
      const registrationPendingApproval = user.registration_review_status === 'pending';
      const awaitingEmailVerification = user.status === 'pending'
        && !user.email_verified
        && user.registration_review_status == null;
      if ((user.status !== 'active' && !awaitingEmailVerification)
        || registrationPendingApproval
        || user.registration_review_status === 'rejected') {
        if (adminNamespace) {
          return res.status(403).json({
            code: 'ADMIN_ACCESS_DENIED',
            message: 'This account is not authorized for administrator access.',
          });
        }
        const message = user.registration_review_status === 'rejected'
          ? 'This registration was not approved.'
          : registrationPendingApproval
            ? 'This account is pending administrator approval.'
            : req.t('This account is inactive. Contact support for assistance.');
        return res.status(403).json({
          ...(registrationPendingApproval ? { code: 'REGISTRATION_PENDING_APPROVAL' } : {}),
          message,
        });
      }
      if (!user.email_verified) {
        if (adminNamespace) {
          return res.status(403).json({
            code: 'ADMIN_ACCESS_DENIED',
            message: 'This account is not authorized for administrator access.',
          });
        }
        return res.status(403).json({
          code: 'EMAIL_VERIFICATION_REQUIRED',
          message: 'Verify your email address before signing in.',
        });
      }
      if (!user.role_is_active) {
        if (adminNamespace) {
          return res.status(403).json({
            code: 'ADMIN_ACCESS_DENIED',
            message: 'This account is not authorized for administrator access.',
          });
        }
        return res.status(403).json({ message: 'This account role is inactive. Contact support for assistance.' });
      }
      const mainRole = getMainRoleName(user.main_role);
      const queryRole = getMainRoleName(user.role);
      const hasAdministratorRole = user.is_admin || user.is_super_admin || mainRole === 'admin';
      const role = hasAdministratorRole
        ? 'admin'
        : mainRole || (queryRole === 'admin' ? null : queryRole);
      if (adminNamespace && role !== 'admin') {
        const assignedRoles = Array.isArray(user.assigned_roles)
          ? user.assigned_roles.map((assignedRole) => ({
              id: assignedRole.id,
              name: assignedRole.name,
              isActive: Boolean(assignedRole.is_active),
            }))
          : [{
              id: user.role_id ?? null,
              name: user.role,
              isActive: Boolean(user.role_is_active),
            }];
        await inTransaction(database, async (transaction) => {
          await appendLoginAttempt(transaction, accountHash, ipHash, false);
          await Promise.all(lockoutHashes.map((identifierHash) => (
            incrementLoginFailure(transaction, identifierHash, lockoutSettings)
          )));
          await writeAudit(transaction, {
            actorId: user.id,
            action: 'auth.admin_login_denied',
            entityId: user.id,
            details: { reason: 'not_administrator', roles: assignedRoles },
            ip: req.ip,
            userAgent: req.get('user-agent'),
            outcome: 'failure',
          });
        });
        appLogger.warn('auth.admin_login_denied', {
          userId: user.id,
          failedCondition: 'no_active_administrator_role',
          roles: assignedRoles,
        });
        return res.status(403).json({
          code: 'ADMIN_ACCESS_DENIED',
          message: 'This account is not authorized for administrator access.',
        });
      }
      if (!['admin', 'provider', 'customer'].includes(role)) {
        return res.status(403).json({ message: 'This account role is not permitted to sign in.' });
      }
      const administratorLogin = adminNamespace && role === 'admin';
      const assignedRoles = Array.isArray(user.assigned_roles)
        ? user.assigned_roles.map((assignedRole) => assignedRole.name)
        : [user.role];
      const providerCapabilities = role === 'provider'
        ? await loadProviderCapabilities(database, user.id)
        : undefined;
      const token = await inTransaction(database, async (tx) => {
        await tx.query('UPDATE users SET last_login_at = NOW() WHERE id = $1', [user.id]);
        await appendLoginAttempt(tx, accountHash, ipHash, true);
        await tx.query(
          'DELETE FROM system_login_attempts WHERE identifier_hash = ANY($1::char(64)[])',
          [lockoutHashes],
        );
        if (expiredLockoutScopes.length) {
          await writeAudit(tx, {
            actorId: user.id,
            action: 'auth.login_lockout_expired',
            entityId: user.id,
            details: { scopes: expiredLockoutScopes },
            ip: req.ip,
            userAgent: req.get('user-agent'),
          });
        }
        const lifetimeMs = parsed.data.rememberMe
          ? REMEMBERED_SESSION_LIFETIME_MS
          : SESSION_LIFETIME_MS;
        const sessionToken = administratorLogin
          ? await createAdminSession(tx, user.id, lifetimeMs, req)
          : await createSession(tx, user.id, lifetimeMs);
        await writeAudit(tx, {
          actorId: user.id,
          action: 'auth.login',
          entityId: user.id,
          details: { role },
          ip: req.ip,
        });
        return sessionToken;
      });
      if (administratorLogin) setAdminSessionCookie(res, token, parsed.data.rememberMe);
      else setSessionCookie(res, token, parsed.data.rememberMe);
      return res.json({
        user: {
          id: user.id,
          name: user.full_name,
          email: user.email,
          phone: user.phone,
          role,
          roles: assignedRoles,
          isAdministrator: role === 'admin',
          permissions: safePlatformPermissions(user.permission_keys, role),
          ...(providerCapabilities ? { providerCapabilities } : {}),
          digital_id: user.digital_id,
          fid_number: user.fid_number,
        },
      });
    } catch (error) {
      if (isMissingPostgresSchema(error)) {
        logRouteFailure('auth.login.security-schema', error);
        return res.status(503).json({
          message: 'Security schema is not up to date. Run migrations.',
          code: 'DB_SCHEMA_INCOMPLETE',
        });
      }
      if (isTransientPostgresError(error)) {
        logRouteFailure('auth.login.database', error);
        return res.status(503).json({
          message: 'Database is waking up, please retry',
          code: 'DATABASE_UNAVAILABLE',
        });
      }
      logRouteFailure('auth.login', error);
      return res.status(503).json({
        message: 'Sign-in is temporarily unavailable. Please try again.',
        code: 'LOGIN_UNAVAILABLE',
      });
    }
  });

  router.post('/logout', async (req, res, next) => {
    try {
      const token = req.cookies?.platform_session;
      if (token) {
        const session = await query(database,
          'SELECT user_id FROM user_sessions WHERE token_hash = $1', [hashToken(token)]);
        await query(database, 'DELETE FROM user_sessions WHERE token_hash = $1', [hashToken(token)]);
        if (session.rows[0]) {
          await writeAudit(database, {
            actorId: session.rows[0].user_id,
            action: 'auth.logout',
            entityId: session.rows[0].user_id,
            details: { namespace: 'platform' },
            ip: req.ip,
          });
        }
      }
      const adminToken = adminNamespace ? req.cookies?.admin_session : null;
      if (adminToken) {
        const session = await query(database,
          'SELECT user_id FROM admin_sessions WHERE token_hash = $1', [hashToken(adminToken)]);
        await query(database, 'DELETE FROM admin_sessions WHERE token_hash = $1', [hashToken(adminToken)]);
        if (session.rows[0]) {
          await writeAudit(database, {
            actorId: session.rows[0].user_id,
            action: 'auth.logout',
            entityId: session.rows[0].user_id,
            details: { namespace: 'admin' },
            ip: req.ip,
          });
        }
      }
      clearSessionCookie(res);
      if (adminNamespace) res.clearCookie('admin_session', getCookieOptions());
      return res.status(204).end();
    } catch (error) {
      return next(error);
    }
  });

  router.get('/me', async (req, res, next) => {
    try {
      const adminSession = adminNamespace && Boolean(req.cookies?.admin_session);
      const token = adminSession ? req.cookies.admin_session : req.cookies?.platform_session;
      if (!token) {
        if (adminNamespace) return res.json({ user: null });
        return res.status(401).json({ message: 'Unauthorized' });
      }
      const result = await query(
        database,
        `SELECT u.id, u.full_name, u.email, u.phone, u.digital_id, u.fid_number,
                u.preferred_language, u.status, u.email_verified, u.registration_review_status,
                CASE
                  WHEN r.is_admin = TRUE OR r.is_super_admin = TRUE OR LOWER(TRIM(r.main_role)) = 'admin'
                    THEN 'admin'
                  WHEN LOWER(TRIM(r.main_role)) = 'provider'
                    OR LOWER(TRIM(r.name)) IN ('organizer', 'event organizer', 'event_organizer', 'event-organizer', 'vendor', 'provider')
                    THEN 'provider'
                  WHEN LOWER(TRIM(r.main_role)) = 'customer'
                    OR LOWER(TRIM(r.name)) IN ('customer', 'visitor', 'guest')
                    THEN 'customer'
                  ELSE LOWER(TRIM(r.name))
                END AS role,
                r.main_role, r.is_admin, r.is_super_admin,
                vp.id AS vendor_profile_id, vp.business_name, sc.name AS category_name,
                EXISTS (
                  SELECT 1 FROM user_roles protected_ur
                  JOIN roles protected_r ON protected_r.id = protected_ur.role_id
                  WHERE protected_ur.user_id = u.id AND protected_r.is_super_admin = TRUE
                    AND protected_r.is_active = TRUE
                ) AS is_super_admin,
                ARRAY(
                  SELECT DISTINCT p.permission_key
                  FROM user_roles permission_ur
                  JOIN roles permission_r ON permission_r.id = permission_ur.role_id
                  JOIN role_permissions permission_rp ON permission_rp.role_id = permission_r.id
                  JOIN permissions p ON p.id = permission_rp.permission_id
                  WHERE permission_ur.user_id = u.id
                    AND permission_r.is_active = TRUE
                    AND p.permission_key NOT IN ('admin:*', 'admin.*', '*')
                  ORDER BY p.permission_key
                ) AS permission_keys,
                (SELECT STRING_AGG(role_names.name, ', ' ORDER BY role_names.name)
                 FROM (
                   SELECT DISTINCT CASE
                     WHEN role.is_admin = TRUE OR role.is_super_admin = TRUE
                       OR LOWER(TRIM(role.main_role)) = 'admin' THEN 'Admin'
                     WHEN LOWER(TRIM(role.main_role)) = 'provider'
                       OR LOWER(TRIM(role.name)) IN ('organizer', 'event organizer', 'event_organizer', 'event-organizer', 'vendor', 'provider') THEN 'Provider'
                     WHEN LOWER(TRIM(role.main_role)) = 'customer'
                       OR LOWER(TRIM(role.name)) IN ('customer', 'visitor', 'guest') THEN 'Customer'
                     ELSE role.name
                   END AS name
                   FROM user_roles user_role
                   JOIN roles role ON role.id = user_role.role_id AND role.is_active = TRUE
                   WHERE user_role.user_id = u.id
                 ) role_names) AS roles
         FROM ${adminSession ? 'admin_sessions' : 'user_sessions'} s
         JOIN users u ON u.id = s.user_id
         JOIN user_roles ur ON ur.user_id = u.id
         JOIN roles r ON r.id = ur.role_id
         LEFT JOIN vendor_profiles vp ON vp.user_id = u.id
         LEFT JOIN service_categories sc ON sc.id = vp.category_id
         WHERE s.token_hash = $1 AND s.expires_at > NOW() AND u.status = 'active'
           AND (u.registration_review_status IS NULL OR u.registration_review_status = 'approved')
           AND r.is_active = TRUE
           AND u.email_verified = TRUE
         ORDER BY CASE WHEN r.is_admin = TRUE OR r.is_super_admin = TRUE
                           OR LOWER(TRIM(r.main_role)) = 'admin' THEN 1
           WHEN LOWER(TRIM(r.main_role)) = 'provider'
                OR LOWER(TRIM(r.name)) IN ('provider', 'organizer', 'event organizer', 'event_organizer', 'event-organizer', 'vendor') THEN 2
           WHEN LOWER(TRIM(r.main_role)) = 'customer'
                OR LOWER(TRIM(r.name)) IN ('customer', 'visitor', 'guest') THEN 3 ELSE 4 END
         LIMIT 1`,
        [hashToken(token)],
      );
      const rows = Array.isArray(result) ? (result[0] || []) : (result?.rows || []);
      const user = rows[0];
      if (adminNamespace) {
        if (!user) {
          clearSessionCookie(res);
          if (adminSession) res.clearCookie('admin_session', getCookieOptions());
          return res.status(401).json({ message: 'Unauthorized' });
        }
        if (!(user.is_admin || user.is_super_admin
          || getMainRoleName(user.main_role) === 'admin')) {
          return res.status(403).json({
            user: null,
            code: 'ADMIN_ACCESS_DENIED',
            message: 'This account is not authorized for administrator access.',
          });
        }
        return res.json({
          user: user
            ? {
                id: user.id,
                name: user.full_name,
                email: user.email,
                phone: user.phone,
                digital_id: user.digital_id,
                fid_number: user.fid_number,
                role: 'admin',
                isAdministrator: true,
                status: user.status,
                is_super_admin: Boolean(user.is_super_admin),
                permissions: user.is_super_admin ? ['*'] : (user.permission_keys || []),
                roles: (user.roles || '').split(',').map((role) => role.trim()).filter(Boolean),
              }
            : null,
        });
      }
      if (!user) {
        clearSessionCookie(res);
        return res.status(401).json({ message: 'Unauthorized' });
      }
      const providerCapabilities = user.role === 'provider'
        ? await loadProviderCapabilities(database, user.id)
        : undefined;
      return res.json({
        data: {
          user: {
            id: user.id,
            name: user.full_name,
            email: user.email,
            phone: user.phone,
            digital_id: user.digital_id,
            fid_number: user.fid_number,
            role: user.role,
            isAdministrator: user.role === 'admin',
            preferred_language: user.preferred_language,
            permissions: safePlatformPermissions(user.permission_keys, user.role),
            ...(providerCapabilities ? { providerCapabilities } : {}),
            ...(user.role === 'provider' && user.vendor_profile_id
              ? {
                  vendorProfile: {
                    id: Number(user.vendor_profile_id),
                    businessName: user.business_name,
                    category: user.category_name || null,
                  },
                }
              : {}),
          },
        },
      });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/redirect', async (req, res, next) => {
    try {
      const token = req.cookies?.platform_session;
      if (!token) return res.status(401).json({ error: 'Authentication required.' });
      const result = await query(
        database,
        `SELECT CASE
             WHEN r.is_admin = TRUE OR r.is_super_admin = TRUE
               OR LOWER(TRIM(r.main_role)) = 'admin'
               THEN 'admin'
             WHEN LOWER(TRIM(r.main_role)) = 'provider'
               OR LOWER(TRIM(r.name)) IN ('organizer', 'event organizer', 'event_organizer', 'event-organizer', 'vendor', 'provider')
               THEN 'provider'
             WHEN LOWER(TRIM(r.main_role)) = 'customer'
               OR LOWER(TRIM(r.name)) IN ('customer', 'visitor', 'guest')
               THEN 'customer'
             ELSE LOWER(TRIM(r.name))
           END AS role,
           r.is_admin, r.is_super_admin, r.main_role
         FROM user_sessions s
         JOIN users u ON u.id = s.user_id AND u.status = 'active'
           AND (u.registration_review_status IS NULL OR u.registration_review_status = 'approved')
         JOIN user_roles ur ON ur.user_id = u.id
         JOIN roles r ON r.id = ur.role_id AND r.is_active = TRUE
         WHERE s.token_hash = $1 AND s.expires_at > NOW()
           AND u.email_verified = TRUE
         ORDER BY CASE WHEN r.is_admin = TRUE OR r.is_super_admin = TRUE
                       OR LOWER(TRIM(r.main_role)) = 'admin'
                       THEN 1 ELSE 0 END DESC,
           r.id
         LIMIT 1`,
        [hashToken(token)],
      );
      const row = result.rows[0];
      if (!row) return res.status(401).json({ error: 'Authentication required.' });
      const role = row.is_admin || row.is_super_admin
        ? 'admin'
        : getMainRoleName(row.main_role) || getMainRoleName(row.role) || row.role;
      return res.json({ redirect: buildRoleRedirect(role) });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}
