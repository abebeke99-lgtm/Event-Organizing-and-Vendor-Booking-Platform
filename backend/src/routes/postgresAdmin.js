import { Router } from 'express';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import { z } from 'zod';
import { normalizeDatabaseAdapter } from '../db.js';
import { requireAdmin } from '../middleware/requireAdmin.js';
import { requirePermission } from '../middleware/rbac.js';
import { createAuthRateLimiter } from '../middleware/authRateLimit.js';
import {
  getPasswordResetEmailConfig,
  getSmtpDiagnostic,
  getSmtpDiagnosticDetails,
  isStrongOtpEmailSecret,
  resolveOtpEmailSecret,
  sendAccountVerificationOtpEmail,
  sendPasswordResetOtpEmail,
  sendPasswordSetupEmail,
  validateEmailVerificationConfiguration,
} from '../lib/passwordResetEmail.js';
import { hashToken, newSessionToken } from '../lib/security.js';
import { phoneSchema } from '../lib/accountValidation.js';
import {
  createAccountVerificationToken,
  createPasswordResetCode,
  hashAccountVerificationToken,
  hashPasswordResetCode,
} from '../lib/passwordResetSecurity.js';
import { MAX_PROFILE_PHOTO_BYTES, validateProfilePhoto } from '../lib/profilePhoto.js';
import {
  loadSystemSettings,
  SYSTEM_PASSWORD_POLICY_KEYS,
  validateSystemPassword,
} from '../lib/systemSettings.js';
import { createR2ObjectKey, sha256Hex } from '../lib/r2Storage.js';
import { dashboardDateRangeSchema, loadAdminDashboardOverview, resolveDashboardDateRange } from '../lib/dashboardFilters.js';
import { createPostgresAdminProfileRouter } from './postgresAdminProfile.js';
import { createPostgresDashboardTasksRouter } from './postgresDashboardTasks.js';
import { createPasswordResetOtp, hashPasswordResetOtp } from '../lib/passwordResetOtp.js';
import { assertActiveAdministratorRemains, isAdministratorRole } from '../lib/adminSafety.js';
import {
  ASSIGNABLE_PLATFORM_ROLES,
  ROLE_PERMISSION_MATRIX,
  describePermission,
  getMainRoleName,
  getRolePermissionPolicy,
  hasPermission,
  isCriticalPermission,
  normalizePermissionKeys,
} from '../lib/rbac.js';

const userIdSchema = z.coerce.number().int().positive();
const emailSchema = z.string().trim().email().max(254).transform((email) => email.toLowerCase());
const createUserLimiter = createAuthRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  message: 'Too many account creation requests. Please try again later.',
});
const resendInviteLimiter = createAuthRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  message: 'Too many invitation requests. Please try again later.',
});
const userProfilePhotoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PROFILE_PHOTO_BYTES, files: 1 },
});
const listSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(120).optional(),
  status: z.enum(['active', 'suspended', 'pending']).optional(),
  registrationReviewStatus: z.enum(['pending', 'approved', 'rejected']).optional(),
  verificationStatus: z.enum(['pending', 'approved', 'verified', 'rejected']).optional(),
  role: z.string().trim().min(1).max(80).optional(),
  userType: z.enum(['customer', 'organizer', 'vendor', 'admin']).optional(),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  sortBy: z.enum(['id', 'full_name', 'email', 'status', 'created_at', 'roles']).default('created_at'),
  sortDirection: z.enum(['asc', 'desc']).default('desc'),
}).strict();

function isValidDate(value) {
  if (!value) return true;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function sendValidationError(res, error) {
  return res.status(400).json({
    error: 'Invalid request data.',
    details: error.issues.map(({ path, message }) => ({ field: path.join('.'), message })),
  });
}

function statusError(message, status, field, code) {
  return Object.assign(new Error(message), {
    status,
    ...(field ? { field } : {}),
    ...(code ? { code } : {}),
  });
}

function isMissingVerificationTokenSchema(error) {
  if (error?.code === '42703' && error?.column === 'verification_token_hash') return true;
  return error?.code === '42P01'
    && /\baccount_verification_otps\b/i.test(String(error?.message || ''));
}

function createVerificationUrl(frontendUrl, email, token) {
  if (!frontendUrl) return undefined;
  const configuredFrontend = String(frontendUrl).split(',')[0].trim();
  const verificationUrl = new URL('/verify-email', configuredFrontend);
  if (!['http:', 'https:'].includes(verificationUrl.protocol)
    || (process.env.NODE_ENV === 'production' && verificationUrl.protocol !== 'https:')
    || verificationUrl.username || verificationUrl.password) {
    throw new Error('Account verification frontend URL is invalid.');
  }
  verificationUrl.searchParams.set('email', email);
  verificationUrl.hash = new URLSearchParams({ token }).toString();
  return verificationUrl.href;
}

async function generateUniqueUsername(client, email) {
  const localPart = String(email).split('@')[0].toLowerCase();
  let base = localPart
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (base.length < 3) base = `user_${base || 'account'}`;
  base = base.slice(0, 32).replace(/_+$/g, '') || 'eventhub_user';
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`eventhub:username:${base}`]);
  for (let suffix = 0; suffix < 10000; suffix += 1) {
    const tail = suffix ? `_${suffix}` : '';
    const candidate = `${base.slice(0, 32 - tail.length)}${tail}`;
    const existing = await client.query(
      'SELECT id FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1',
      [candidate],
    );
    if (!existing.rows.length) return candidate;
  }
  throw statusError('A unique username could not be generated for this email address.', 409, 'email');
}

const userUniqueConflicts = new Map([
  ['users_email_key', { field: 'email', message: 'An account with this email already exists.' }],
  ['uq_users_email_lower', { field: 'email', message: 'An account with this email already exists.' }],
  ['uq_users_username_lower', { field: 'username', message: 'An account with this username already exists.' }],
  ['uq_users_phone', { field: 'phone', message: 'An account with this phone number already exists.' }],
]);

function getUserUniqueConflict(error) {
  return error?.code === '23505' ? userUniqueConflicts.get(error.constraint) || null : null;
}

function parseUserProfilePhoto(req, res, next) {
  userProfilePhotoUpload.single('profile_photo')(req, res, (error) => {
    if (error?.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'Profile photos must be 5 MB or smaller.' });
    }
    if (error instanceof multer.MulterError) {
      return res.status(400).json({ error: 'Upload one image at a time.' });
    }
    if (error) return next(error);
    return next();
  });
}

async function writeAudit(executor, { actorId, action, entityType = 'user', entityId, details, ip }) {
  await executor.query(
    `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details, ip_address)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
    [actorId, action, entityType, String(entityId), JSON.stringify(details), ip || null],
  );
}

const roleNameSchema = z.string().trim().min(2).max(80)
  .refine((value) => !/[\u0000-\u001f]/.test(value), 'Role name contains invalid characters.');
const rolePermissionKeysSchema = z.array(z.string().trim().min(1).max(120)).max(100)
  .refine((keys) => new Set(keys).size === keys.length, 'Permission keys must be unique.');

const confirmedTestUserCondition = `(
  COALESCE(u.email, '') ~* '[.]test$'
  OR u.password_hash IN (
    'integration-only-not-a-password',
    'integration-only-not-a-login-hash',
    'synthetic-not-a-login-hash'
  )
  OR COALESCE(u.full_name, '') ~* '^(fixture|eventhub benchmark|benchmark (admin|provider|customer)|integration (admin|provider|customer|vendor)|catalog integration vendor|test (user|provider|customer)|demo (user|provider|customer))([[:space:][:punct:]]|$)'
)`;

async function assertUniqueRoleName(executor, name, exceptRoleId = null) {
  const result = await executor.query(
    `SELECT id FROM roles
     WHERE LOWER(name) = LOWER($1) AND ($2::bigint IS NULL OR id <> $2)
     LIMIT 1`,
    [name, exceptRoleId],
  );
  if (result.rows.length) throw statusError('A role with this name already exists.', 409);
}

async function saveRolePermissions(executor, { roleId, role, permissionKeys, actor }) {
  const normalizedKeys = normalizePermissionKeys(permissionKeys).sort();
  if (normalizedKeys.includes('admin:*') || normalizedKeys.includes('admin.*') || normalizedKeys.includes('*')) {
    throw statusError('The Super Administrator permission cannot be assigned to a role.', 403);
  }

  const registeredPermissions = normalizedKeys.length
    ? await executor.query(
      'SELECT id, permission_key FROM permissions WHERE permission_key = ANY($1::text[])',
      [normalizedKeys],
    )
    : { rows: [] };
  if (registeredPermissions.rows.length !== normalizedKeys.length) {
    throw statusError('One or more selected permissions are not configured.', 400);
  }

  const permittedKeys = role.is_admin
    ? new Set(registeredPermissions.rows
      .map((permission) => permission.permission_key)
      .filter((permissionKey) => actor.is_super_admin || hasPermission(actor.permissions, permissionKey)))
    : getMainRoleName(role.name)
      ? new Set(getRolePermissionPolicy(role.name).filter((permissionKey) => !isCriticalPermission(permissionKey)))
      : new Set(registeredPermissions.rows
        .map((permission) => permission.permission_key)
        .filter((permissionKey) => !isCriticalPermission(permissionKey)
          && (actor.is_super_admin || hasPermission(actor.permissions, permissionKey))));
  const forbidden = normalizedKeys.filter((permissionKey) => !permittedKeys.has(permissionKey));
  if (forbidden.length) {
    throw statusError('One or more permissions exceed your authorized role-management scope.', 403);
  }

  if (role.is_admin) {
    const selected = new Set(normalizedKeys);
    for (const permissionKey of normalizedKeys) {
      const [module, action] = permissionKey.split('.');
      if (action !== 'view' && !selected.has(`${module}.view`)) {
        throw statusError(`Select ${module}.view before granting ${permissionKey}.`, 400);
      }
    }
  }

  const permissionResult = await executor.query(
    `SELECT p.permission_key FROM role_permissions rp
     JOIN permissions p ON p.id = rp.permission_id
     WHERE rp.role_id = $1`,
    [roleId],
  );
  const previousKeys = permissionResult.rows.map((row) => row.permission_key);
  const currentKeys = permissionResult.rows
    .map((row) => row.permission_key)
    .filter((key) => role.is_super_admin || !['admin:*', 'admin.*', '*'].includes(key));
  await executor.query('DELETE FROM role_permissions WHERE role_id = $1', [roleId]);
  for (const permission of registeredPermissions.rows) {
    await executor.query(
      'INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2)',
      [roleId, permission.id],
    );
  }
  return {
    permission_keys: normalizedKeys,
    added: normalizedKeys.filter((permissionKey) => !currentKeys.includes(permissionKey)),
    removed: previousKeys.filter((permissionKey) => !normalizedKeys.includes(permissionKey)),
  };
}

async function assertRoleCanBeDisabled(executor, roleId, role) {
  if (role.is_super_admin) {
    throw statusError('The Super Administrator role cannot be disabled.', 409);
  }
  if (isAdministratorRole(role)) {
    await assertActiveAdministratorRemains(executor, { excludeRoleId: roleId });
    if (['admin', 'administrator'].includes(String(role.name || '').trim().toLowerCase())) {
      throw statusError('The three main roles must remain active.', 409);
    }
    return;
  }
  if (['provider', 'customer'].includes(String(role.name || '').trim().toLowerCase())) {
    throw statusError('The three main roles must remain active.', 409);
  }
  const assigned = await executor.query(
    'SELECT COUNT(DISTINCT user_id) AS total FROM user_roles WHERE role_id = $1',
    [roleId],
  );
  if (Number(assigned.rows[0].total) > 0) {
    throw statusError('Reassign users before disabling this role.', 409);
  }
}

async function loadAssignableRole(executor, roleId, actor) {
  const roleResult = await executor.query(
    `SELECT id, name, is_admin, is_super_admin, is_active
     FROM roles WHERE id = $1 AND is_active = TRUE FOR SHARE`,
    [roleId],
  );
  const role = roleResult.rows[0];
  if (!role) throw statusError('Active role not found.', 404);
  if (role.is_super_admin) {
    throw statusError('The Super Administrator role cannot be assigned.', 403);
  }
  if (role.is_admin && !actor.is_super_admin) {
    throw statusError('Only a Super Administrator can assign Administrator access.', 403);
  }
  const permissionResult = await executor.query(
    `SELECT p.permission_key FROM role_permissions rp
     JOIN permissions p ON p.id = rp.permission_id
     WHERE rp.role_id = $1`,
    [role.id],
  );
  const unauthorized = permissionResult.rows
    .map((row) => row.permission_key)
    .filter((permissionKey) => !actor.is_super_admin && !hasPermission(actor.permissions, permissionKey));
  if (unauthorized.length) {
    throw statusError('You cannot assign a role with permissions beyond your own authority.', 403);
  }
  return role;
}

export function createPostgresAdminRouter({
  database,
  storage = null,
  emailConfigured = () => Boolean(getPasswordResetEmailConfig()),
  emailSender = sendPasswordSetupEmail,
  accountVerificationEmailSender = sendAccountVerificationOtpEmail,
  emailConfiguration = getPasswordResetEmailConfig(),
  verificationOtpGenerator = createPasswordResetCode,
  verificationTokenGenerator = createAccountVerificationToken,
  otpHmacSecret = resolveOtpEmailSecret(),
  otpExpiryMinutes = process.env.OTP_EXPIRY_MINUTES,
  frontendUrl = process.env.FRONTEND_URL || process.env.WEB_ORIGIN,
}) {
  const normalizedDatabase = normalizeDatabaseAdapter(database);
  if (!normalizedDatabase || typeof normalizedDatabase.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }
  const router = Router();
  const dashboardCache = new Map();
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
  const verificationCryptographyReady = () => {
    const expiry = Number(otpExpiryMinutes);
    return isStrongOtpEmailSecret(otpHmacSecret)
      && Number.isInteger(expiry) && expiry >= 1 && expiry <= 30;
  };
  const sendVerificationOtp = async (challenge) => {
    const expiryMinutes = Number(otpExpiryMinutes);
    try {
      await accountVerificationEmailSender({
        email: challenge.user.email,
        name: challenge.user.full_name,
        otp: challenge.code,
        verificationUrl: challenge.verificationUrl,
        language: challenge.user.preferred_language === 'am' ? 'am' : 'en',
        expiryMinutes,
      });
    } catch (error) {
      console.error('Account verification OTP delivery failed.', getSmtpDiagnosticDetails(error));
      try {
        await database.query(
          'UPDATE account_verification_otps SET used_at = NOW() WHERE id = $1 AND used_at IS NULL',
          [challenge.id],
        );
      } catch (invalidationError) {
        console.error(
          'Failed to invalidate undelivered account verification code.',
          invalidationError?.code || invalidationError?.name || 'DATABASE_ERROR',
        );
      }
      throw statusError('The verification email could not be sent.', 503);
    }
  };

  router.use(requireAdmin);
  router.use(createPostgresAdminProfileRouter({ database }));
  router.use('/dashboard/tasks', requirePermission('dashboard.view'), createPostgresDashboardTasksRouter({
    database: normalizedDatabase,
    resolveOwnerId: (req) => req.admin.id,
  }));

  router.post('/dashboard/heartbeat', requirePermission('dashboard.view'), (req, res) => {
    const lastCheck = new Date().toISOString();
    req.app.locals.dashboardFrontendHeartbeat = lastCheck;
    return res.json({ data: { status: 'connected', lastCheck } });
  });

  router.get('/dashboard/overview', requirePermission('dashboard.view'), async (req, res, next) => {
    const isAuthenticatedAdmin = Boolean(req.admin || (req.user && req.user.role === 'admin') || (req.user && req.user.is_admin));
    if (!isAuthenticatedAdmin) {
      if (req.cookies?.platform_session) {
        return res.status(403).json({ error: 'Access denied.' });
      }
      return res.status(401).json({ error: 'Authentication required.' });
    }
    const parsed = dashboardDateRangeSchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Provide a valid date range no longer than 366 days.' });
    }
    try {
      const period = resolveDashboardDateRange(parsed.data);
      const includeFinancials = hasPermission(
        req.permissions ?? req.admin?.permissions ?? req.user?.permissions ?? [],
        'payments.view',
      );
      const cacheKey = JSON.stringify({
        from: period.from,
        to: period.to,
        granularity: period.granularity,
        includeFinancials,
      });
      if (parsed.data.refresh === '1') dashboardCache.delete(cacheKey);
      const cached = dashboardCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        const healthCheckStartedAt = Date.now();
        await database.query('SELECT 1');
        const checkedAt = new Date().toISOString();
        const frontendLastCheck = req.app.locals.dashboardFrontendHeartbeat || null;
        const frontendFresh = frontendLastCheck
          && Number.isFinite(Date.parse(frontendLastCheck))
          && Date.now() - Date.parse(frontendLastCheck) <= 120_000;
        const frontend = {
          status: frontendFresh ? 'connected' : frontendLastCheck ? 'disconnected' : 'unknown',
          lastCheck: frontendLastCheck,
        };
        return res.json({
          data: {
            ...cached.data,
            systemStatus: {
              ...cached.data.systemStatus,
              overall: frontendFresh ? 'operational' : 'degraded',
              backend: { status: 'connected', lastCheck: checkedAt },
              database: {
                ...cached.data.systemStatus.database,
                status: 'connected',
                latencyMs: Math.max(0, Date.now() - healthCheckStartedAt),
                lastCheck: checkedAt,
              },
              frontend,
            },
          },
        });
      }
      const data = await loadAdminDashboardOverview(database, period, {
        includeFinancials,
        frontendLastCheck: req.app.locals.dashboardFrontendHeartbeat || null,
        applicationVersion: process.env.APP_VERSION || process.env.npm_package_version || null,
        environment: process.env.NODE_ENV || 'development',
      });
      for (const [key, value] of dashboardCache) {
        if (value.expiresAt <= Date.now()) dashboardCache.delete(key);
      }
      if (dashboardCache.size >= 64) {
        const oldestKey = dashboardCache.keys().next().value;
        if (oldestKey !== undefined) dashboardCache.delete(oldestKey);
      }
      dashboardCache.set(cacheKey, { data, expiresAt: Date.now() + 45_000 });
      return res.json({ data });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/reports/summary', requirePermission('reports.view'), async (req, res, next) => {
    try {
      const result = await database.query(
        `SELECT
          (SELECT COUNT(*) FROM users)::int AS total_users,
          (SELECT COUNT(*) FILTER (WHERE status = 'active') FROM users)::int AS active_users,
          (SELECT COUNT(*) FROM vendor_profiles)::int AS total_vendors,
          (SELECT COUNT(*) FILTER (WHERE verification_status = 'pending') FROM vendor_profiles)::int AS pending_vendors,
          (SELECT COUNT(*) FILTER (WHERE verification_status = 'verified') FROM vendor_profiles)::int AS verified_vendors,
          (SELECT COUNT(*) FROM events)::int AS total_events,
          (SELECT COUNT(*) FILTER (WHERE status = 'completed') FROM events)::int AS completed_events,
          (SELECT COUNT(*) FROM bookings)::int AS total_bookings,
          (SELECT COUNT(*) FILTER (WHERE status = 'under_review') FROM bookings)::int AS bookings_under_review,
          (SELECT COUNT(*) FROM payments)::int AS total_payments,
          (SELECT COUNT(*) FILTER (WHERE status = 'paid') FROM payments)::int AS confirmed_payments,
          (SELECT COUNT(*) FILTER (WHERE status = 'refund_pending') FROM payments)::int AS refunds_pending,
          (SELECT COUNT(*) FROM complaints WHERE status IN ('open', 'under_review'))::int AS open_complaints`,
      );
      const row = result.rows[0];
      return res.json({
        data: {
          users: { total_users: row.total_users, active_users: row.active_users },
          vendors: {
            total_vendors: row.total_vendors,
            pending_vendors: row.pending_vendors,
            verified_vendors: row.verified_vendors,
          },
          events: { total_events: row.total_events, completed_events: row.completed_events },
          bookings: {
            total_bookings: row.total_bookings,
            bookings_under_review: row.bookings_under_review,
          },
          payments: {
            total_payments: row.total_payments,
            confirmed_payments: row.confirmed_payments,
            refunds_pending: row.refunds_pending,
          },
          complaints: { open_complaints: row.open_complaints },
        },
      });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/roles', requirePermission('roles.view'), async (req, res, next) => {
    const parsed = z.object({
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
      q: z.string().trim().max(120).optional(),
      status: z.enum(['active', 'inactive']).optional(),
      sortBy: z.enum(['name', 'users', 'permissions', 'status', 'created_at']).default('name'),
      sortDirection: z.enum(['asc', 'desc']).default('asc'),
    }).strict().safeParse(req.query);
    if (!parsed.success) return sendValidationError(res, parsed.error);
    const { page, pageSize, q, status, sortBy, sortDirection } = parsed.data;
    const conditions = [
      'r.is_super_admin = FALSE',
      `LOWER(TRIM(r.name)) IN ('admin', 'provider', 'customer')`,
    ];
    const values = [];
    if (q) {
      values.push(`%${q}%`);
      conditions.push(`(r.name ILIKE $${values.length} OR COALESCE(r.description, '') ILIKE $${values.length})`);
    }
    if (status) {
      values.push(status === 'active');
      conditions.push(`r.is_active = $${values.length}`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const sortColumns = {
      name: 'r.name',
      users: 'user_count',
      permissions: 'permission_count',
      status: 'r.is_active',
      created_at: 'r.created_at',
    };
    try {
      const count = await database.query(`SELECT COUNT(*) AS total FROM roles r ${where}`, values);
      const pageValues = [...values, pageSize, (page - 1) * pageSize];
      const roles = await database.query(
        `SELECT r.id, r.name, r.description, r.is_admin, r.is_super_admin, r.is_active, r.created_at,
           COUNT(DISTINCT assigned_user.id)::int AS user_count,
           COUNT(DISTINCT rp.permission_id)::int AS permission_count
         FROM roles r
         LEFT JOIN user_roles ur ON ur.role_id = r.id
         LEFT JOIN users assigned_user ON assigned_user.id = ur.user_id
           AND assigned_user.deleted_at IS NULL
           AND NOT (${confirmedTestUserCondition.replaceAll('u.', 'assigned_user.')})
         LEFT JOIN role_permissions rp ON rp.role_id = r.id
         ${where}
         GROUP BY r.id
         ORDER BY ${sortColumns[sortBy]} ${sortDirection.toUpperCase()}, r.name ASC
         LIMIT $${pageValues.length - 1} OFFSET $${pageValues.length}`,
        pageValues,
      );
      const data = roles.rows.map((role) => ({
        ...role,
        is_assignable: !role.is_super_admin && (!role.is_admin || req.admin.is_super_admin),
        permission_policy_count: getRolePermissionPolicy(role.name).length,
        permission_count: Number(role.permission_count),
      }));
      return res.json({ data, pagination: { page, pageSize, total: Number(count.rows[0].total) } });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/roles/:id/users', requirePermission('roles.view'), async (req, res, next) => {
    const roleId = userIdSchema.safeParse(req.params.id);
    const parsed = z.object({
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
      q: z.string().trim().max(120).optional(),
    }).strict().safeParse(req.query);
    if (!roleId.success || !parsed.success) {
      return res.status(400).json({ error: 'Role or pagination filters are invalid.' });
    }
    const { page, pageSize, q } = parsed.data;
    const conditions = [
      'ur.role_id = $1',
      'u.deleted_at IS NULL',
      `NOT ${confirmedTestUserCondition}`,
    ];
    const values = [roleId.data];
    if (q) {
      values.push(`%${q}%`);
      const search = `$${values.length}`;
      values.push(q);
      conditions.push(`(u.full_name ILIKE ${search} OR u.email ILIKE ${search} OR u.id::text = $${values.length})`);
    }
    const where = `WHERE ${conditions.join(' AND ')}`;
    try {
      const roleResult = await database.query('SELECT id, name FROM roles WHERE id = $1', [roleId.data]);
      const role = roleResult.rows[0];
      if (!role) return res.status(404).json({ error: 'Role not found.' });
      const count = await database.query(
        `SELECT COUNT(DISTINCT u.id) AS total FROM users u
         JOIN user_roles ur ON ur.user_id = u.id ${where}`,
        values,
      );
      const pageValues = [...values, pageSize, (page - 1) * pageSize];
      const users = await database.query(
        `SELECT u.id, u.full_name, u.email, u.status, u.created_at
         FROM users u JOIN user_roles ur ON ur.user_id = u.id ${where}
         ORDER BY u.full_name ASC, u.id ASC
         LIMIT $${pageValues.length - 1} OFFSET $${pageValues.length}`,
        pageValues,
      );
      return res.json({
        data: users.rows,
        role,
        pagination: { page, pageSize, total: Number(count.rows[0].total) },
      });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/roles/:id/users', requirePermission('users.manage'), async (req, res, next) => {
    const roleId = userIdSchema.safeParse(req.params.id);
    const userId = userIdSchema.safeParse(req.body?.user_id);
    if (!roleId.success || !userId.success || userId.data === Number(req.admin.id)) {
      return res.status(400).json({ error: 'Select a valid user other than your own account.' });
    }
    try {
      await database.inTransaction(async (client) => {
        await client.query('SELECT pg_advisory_xact_lock($1)', [7342720]);
        const role = await loadAssignableRole(client, roleId.data, req.admin);
        const targetResult = await client.query(
          `SELECT u.id, u.status,
             EXISTS (
               SELECT 1 FROM user_roles protected_ur
               JOIN roles protected_r ON protected_r.id = protected_ur.role_id
               WHERE protected_ur.user_id = u.id AND protected_r.is_super_admin = TRUE
             ) AS is_super_admin,
             EXISTS (
               SELECT 1 FROM user_roles admin_ur
               JOIN roles admin_role ON admin_role.id = admin_ur.role_id AND admin_role.is_active = TRUE
               WHERE admin_ur.user_id = u.id
                 AND (admin_role.is_admin = TRUE OR admin_role.is_super_admin = TRUE
                   OR LOWER(TRIM(admin_role.main_role)) = 'admin')
             ) AS has_admin_role,
             (SELECT STRING_AGG(assigned_role.name, ', ' ORDER BY assigned_role.name)
              FROM user_roles assigned_ur JOIN roles assigned_role ON assigned_role.id = assigned_ur.role_id
              WHERE assigned_ur.user_id = u.id) AS current_roles
           FROM users u WHERE u.id = $1 AND u.deleted_at IS NULL FOR UPDATE`,
          [userId.data],
        );
        const target = targetResult.rows[0];
        if (!target) throw statusError('User not found.', 404);
        if (target.is_super_admin) {
          throw statusError('The Super Administrator account cannot be reassigned.', 409);
        }
        if (target.status === 'active' && target.has_admin_role && !isAdministratorRole(role)) {
          await assertActiveAdministratorRemains(client, { excludeUserId: userId.data });
        }
        await client.query('DELETE FROM user_roles WHERE user_id = $1', [userId.data]);
        await client.query('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)', [userId.data, role.id]);
        await client.query('DELETE FROM user_sessions WHERE user_id = $1', [userId.data]);
        await client.query('DELETE FROM admin_sessions WHERE user_id = $1', [userId.data]);
        await writeAudit(client, {
          actorId: req.admin.id,
          action: 'user.role_changed',
          entityId: userId.data,
          details: {
            from: target.current_roles,
            to: { id: Number(role.id), name: role.name },
            source: 'role_management',
          },
          ip: req.ip,
        });
      });
      return res.status(200).json({ data: { user_id: userId.data, role_id: roleId.data } });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      return next(error);
    }
  });

  router.delete('/roles/:id/users/:userId', requirePermission('users.manage'), async (req, res, next) => {
    const roleId = userIdSchema.safeParse(req.params.id);
    const userId = userIdSchema.safeParse(req.params.userId);
    if (!roleId.success || !userId.success || userId.data === Number(req.admin.id)) {
      return res.status(400).json({ error: 'Role or user ID is invalid.' });
    }
    try {
      await database.inTransaction(async (client) => {
        await client.query('SELECT pg_advisory_xact_lock($1)', [7342720]);
        const roleResult = await client.query(
          'SELECT id, name, is_admin, is_super_admin, main_role, is_active FROM roles WHERE id = $1 FOR SHARE',
          [roleId.data],
        );
        const role = roleResult.rows[0];
        if (!role) throw statusError('Role not found.', 404);
        if (role.is_super_admin) {
          throw statusError('The Super Administrator assignment cannot be removed.', 409);
        }
        const targetResult = await client.query(
          `SELECT u.id,
             EXISTS (
               SELECT 1 FROM user_roles protected_ur
               JOIN roles protected_r ON protected_r.id = protected_ur.role_id
               WHERE protected_ur.user_id = u.id AND protected_r.is_super_admin = TRUE
             ) AS is_super_admin
           FROM users u WHERE u.id = $1 AND u.deleted_at IS NULL FOR UPDATE`,
          [userId.data],
        );
        const target = targetResult.rows[0];
        if (!target) throw statusError('User not found.', 404);
        if (target.is_super_admin) {
          throw statusError('The Super Administrator account cannot be reassigned.', 409);
        }
        if (isAdministratorRole(role) && role.is_active) {
          await assertActiveAdministratorRemains(client, {
            excludeAssignment: { userId: userId.data, roleId: roleId.data },
          });
        }
        const removed = await client.query(
          'DELETE FROM user_roles WHERE user_id = $1 AND role_id = $2 RETURNING role_id',
          [userId.data, roleId.data],
        );
        if (!removed.rowCount) throw statusError('The user is not assigned to this role.', 404);
        await client.query('DELETE FROM user_sessions WHERE user_id = $1', [userId.data]);
        await client.query('DELETE FROM admin_sessions WHERE user_id = $1', [userId.data]);
        await writeAudit(client, {
          actorId: req.admin.id,
          action: 'user.role_removed',
          entityId: userId.data,
          details: { role_id: roleId.data, role_name: role.name },
          ip: req.ip,
        });
      });
      return res.json({ data: { user_id: userId.data, role_id: roleId.data, removed: true } });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      return next(error);
    }
  });

  router.get('/roles/assignable-users', requirePermission('users.manage'), async (req, res, next) => {
    const parsed = z.object({
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
      q: z.string().trim().max(120).optional(),
    }).strict().safeParse(req.query);
    if (!parsed.success) return sendValidationError(res, parsed.error);
    const { page, pageSize, q } = parsed.data;
    const values = [];
    const conditions = [
      'u.deleted_at IS NULL',
      `NOT ${confirmedTestUserCondition}`,
      `NOT EXISTS (
        SELECT 1 FROM user_roles protected_ur JOIN roles protected_r ON protected_r.id = protected_ur.role_id
        WHERE protected_ur.user_id = u.id AND protected_r.is_super_admin = TRUE
      )`,
    ];
    if (q) {
      values.push(`%${q}%`);
      const search = `$${values.length}`;
      values.push(q);
      conditions.push(`(u.full_name ILIKE ${search} OR u.email ILIKE ${search} OR u.id::text = $${values.length})`);
    }
    const where = `WHERE ${conditions.join(' AND ')}`;
    try {
      const count = await database.query(`SELECT COUNT(*) AS total FROM users u ${where}`, values);
      const pageValues = [...values, pageSize, (page - 1) * pageSize];
      const users = await database.query(
        `SELECT u.id, u.full_name, u.email, u.status,
           STRING_AGG(DISTINCT r.name, ', ' ORDER BY r.name) AS roles
         FROM users u
         LEFT JOIN user_roles ur ON ur.user_id = u.id
         LEFT JOIN roles r ON r.id = ur.role_id AND r.is_active = TRUE
         ${where}
         GROUP BY u.id
         ORDER BY u.full_name ASC, u.id ASC
         LIMIT $${pageValues.length - 1} OFFSET $${pageValues.length}`,
        pageValues,
      );
      return res.json({
        data: users.rows,
        pagination: { page, pageSize, total: Number(count.rows[0].total) },
      });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/roles', requirePermission('roles.create'), async (req, res, next) => {
    return res.status(405).json({ error: 'Only Admin, Provider, and Customer roles may exist.' });
  });

  router.patch('/roles/:id/status', requirePermission('roles.edit'), async (req, res, next) => {
    const roleId = userIdSchema.safeParse(req.params.id);
    const parsed = z.object({ is_active: z.boolean() }).strict().safeParse(req.body);
    if (!roleId.success || !parsed.success) {
      return res.status(400).json({ error: 'Role status is invalid.' });
    }
    try {
      await database.inTransaction(async (client) => {
        await client.query('SELECT pg_advisory_xact_lock($1)', [7342720]);
        const roleResult = await client.query(
          'SELECT id, name, is_admin, is_super_admin, main_role, is_active FROM roles WHERE id = $1 FOR UPDATE',
          [roleId.data],
        );
        const role = roleResult.rows[0];
        if (!role) throw statusError('Role not found.', 404);
        if (role.is_active === parsed.data.is_active) return;
        if (!parsed.data.is_active) await assertRoleCanBeDisabled(client, roleId.data, role);
        await client.query('UPDATE roles SET is_active = $1 WHERE id = $2', [parsed.data.is_active, roleId.data]);
        if (!parsed.data.is_active && isAdministratorRole(role)) {
          await client.query(
            `DELETE FROM admin_sessions s USING user_roles ur
             WHERE ur.user_id = s.user_id AND ur.role_id = $1`,
            [roleId.data],
          );
        }
        await writeAudit(client, {
          actorId: req.admin.id,
          action: 'role.status_changed',
          entityType: 'role',
          entityId: roleId.data,
          details: { name: role.name, from: role.is_active, to: parsed.data.is_active },
          ip: req.ip,
        });
      });
      return res.json({ data: { id: roleId.data, is_active: parsed.data.is_active } });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      return next(error);
    }
  });

  router.patch('/roles/:id', requirePermission('roles.edit'), async (req, res, next) => {
    const roleId = userIdSchema.safeParse(req.params.id);
    const parsed = z.object({
      name: roleNameSchema.optional(),
      description: z.string().trim().max(255).nullable().optional(),
      is_active: z.boolean().optional(),
      permission_keys: rolePermissionKeysSchema.optional(),
    }).strict().safeParse(req.body);
    if (!roleId.success || !parsed.success || !Object.keys(parsed.data || {}).length) {
      return res.status(400).json({ error: 'Role details are invalid.' });
    }
    if (parsed.data.permission_keys !== undefined && !req.admin.is_super_admin
      && !hasPermission(req.admin.permissions, 'roles.manage')) {
      return res.status(403).json({ error: 'You need roles.manage permission to change role permissions.' });
    }
    const reservedNames = [
      'admin', 'administrator', 'provider', 'organizer', 'vendor', 'customer', 'visitor',
      'super administrator', 'super_admin', 'super-admin',
    ];
    try {
      const updated = await database.inTransaction(async (client) => {
        await client.query('SELECT pg_advisory_xact_lock($1)', [7342720]);
        const roleResult = await client.query(
          `SELECT id, name, description, is_admin, is_super_admin, main_role, is_active, created_at
           FROM roles WHERE id = $1 FOR UPDATE`,
          [roleId.data],
        );
        const role = roleResult.rows[0];
        if (!role) throw statusError('Role not found.', 404);
        if (parsed.data.permission_keys !== undefined
          && (role.is_admin || role.is_super_admin || getMainRoleName(role.name) === 'admin')) {
          throw statusError('Administrator role permissions are protected and cannot be changed.', 409);
        }
        if (parsed.data.name
          && parsed.data.name.toLowerCase() !== role.name.toLowerCase()
          && reservedNames.includes(parsed.data.name.toLowerCase())) {
          throw statusError('This role name is reserved for a protected system role.', 409);
        }
        if (role.is_super_admin) {
          throw statusError('The Super Administrator role is protected and cannot be edited.', 409);
        }
        if (parsed.data.name && parsed.data.name.toLowerCase() !== role.name.toLowerCase()) {
          if (!role.is_admin) {
            throw statusError('Built-in platform role names cannot be changed.', 409);
          }
          await assertUniqueRoleName(client, parsed.data.name, role.id);
        }
        if (parsed.data.is_active === false && role.is_active) {
          await assertRoleCanBeDisabled(client, role.id, role);
        }
        const nextName = parsed.data.name ?? role.name;
        const nextDescription = parsed.data.description === undefined ? role.description : parsed.data.description;
        const nextActive = parsed.data.is_active ?? role.is_active;
        await client.query(
          'UPDATE roles SET name = $1, description = $2, is_active = $3 WHERE id = $4',
          [nextName, nextDescription, nextActive, role.id],
        );
        let permissionChanges = null;
        if (parsed.data.permission_keys !== undefined) {
          permissionChanges = await saveRolePermissions(client, {
            roleId: role.id,
            role: { ...role, name: nextName },
            permissionKeys: parsed.data.permission_keys,
            actor: req.admin,
          });
        }
        await writeAudit(client, {
          actorId: req.admin.id,
          action: 'role.updated',
          entityType: 'role',
          entityId: role.id,
          details: {
            from: { name: role.name, description: role.description, is_active: role.is_active },
            to: { name: nextName, description: nextDescription, is_active: nextActive },
            permission_keys: permissionChanges?.permission_keys,
            added_permissions: permissionChanges?.added,
            removed_permissions: permissionChanges?.removed,
          },
          ip: req.ip,
        });
        return {
          id: role.id,
          name: nextName,
          description: nextDescription,
          is_admin: role.is_admin,
          is_super_admin: role.is_super_admin,
          is_active: nextActive,
          created_at: role.created_at,
          ...(permissionChanges ? { permission_keys: permissionChanges.permission_keys } : {}),
        };
      });
      return res.json({ data: updated });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      if (error.code === '23505') return res.status(409).json({ error: 'A role with this name already exists.' });
      return next(error);
    }
  });

  router.delete('/roles/:id', requirePermission('roles.delete'), async (req, res, next) => {
    const roleId = userIdSchema.safeParse(req.params.id);
    if (!roleId.success) return res.status(400).json({ error: 'Role ID is invalid.' });
    try {
      await database.inTransaction(async (client) => {
        await client.query('SELECT pg_advisory_xact_lock($1)', [7342720]);
        const roleResult = await client.query(
          'SELECT id, name, is_admin, is_super_admin, main_role, is_active FROM roles WHERE id = $1 FOR UPDATE',
          [roleId.data],
        );
        const role = roleResult.rows[0];
        if (!role) throw statusError('Role not found.', 404);
        if (role.is_super_admin) {
          throw statusError('The Super Administrator role is protected and cannot be deleted.', 409);
        }
        if (role.is_active && isAdministratorRole(role)) {
          await assertActiveAdministratorRemains(client, { excludeRoleId: roleId.data });
        }
        const assigned = await client.query(
          'SELECT COUNT(DISTINCT user_id) AS total FROM user_roles WHERE role_id = $1',
          [roleId.data],
        );
        if (Number(assigned.rows[0].total) > 0) {
          throw statusError('Reassign users before deleting this role.', 409);
        }
        await writeAudit(client, {
          actorId: req.admin.id,
          action: 'role.deleted',
          entityType: 'role',
          entityId: roleId.data,
          details: { name: role.name },
          ip: req.ip,
        });
        await client.query('DELETE FROM roles WHERE id = $1', [roleId.data]);
      });
      return res.json({ data: { id: roleId.data, deleted: true } });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      return next(error);
    }
  });

  router.get('/rbac/matrix', requirePermission('roles.view'), (_req, res) => (
    res.json({
      data: {
        roles: Object.fromEntries(
          Object.entries(ROLE_PERMISSION_MATRIX).map(([role, permissions]) => [role, permissions]),
        ),
      },
    })
  ));

  router.get('/permissions', requirePermission('roles.view'), async (req, res, next) => {
    try {
      const permissions = await database.query(
        'SELECT permission_key, description FROM permissions ORDER BY permission_key',
      );
      return res.json({
        data: permissions.rows.map((permission) => ({
          ...permission,
          ...describePermission(permission.permission_key),
          assignable: !['admin:*', 'admin.*', '*'].includes(permission.permission_key)
            && (Boolean(req.admin.is_super_admin)
              || (req.admin.permissions || []).includes(permission.permission_key)),
          assignable_roles: ASSIGNABLE_PLATFORM_ROLES.filter((role) => (
            getRolePermissionPolicy(role).includes(permission.permission_key)
          )),
        })),
      });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/roles/:id/permissions', requirePermission('roles.view'), async (req, res, next) => {
    const roleId = userIdSchema.safeParse(req.params.id);
    if (!roleId.success) return res.status(400).json({ error: 'Role ID is invalid.' });
    try {
      const roleResult = await database.query(
        'SELECT id, name, is_admin, is_super_admin, is_active FROM roles WHERE id = $1',
        [roleId.data],
      );
      const role = roleResult.rows[0];
      if (!role) return res.status(404).json({ error: 'Role not found.' });
      const permissionResult = await database.query(
        `SELECT p.permission_key FROM role_permissions rp
         JOIN permissions p ON p.id = rp.permission_id
         WHERE rp.role_id = $1 ORDER BY p.permission_key`,
        [roleId.data],
      );
      const databaseKeys = permissionResult.rows
        .map((row) => row.permission_key)
        .filter((key) => role.is_super_admin || !['admin:*', 'admin.*', '*'].includes(key));
      const currentKeys = databaseKeys;
      const grantablePermissionResult = (role.is_admin || !getMainRoleName(role.name)) && req.admin.is_super_admin
        ? await database.query(
          "SELECT permission_key FROM permissions WHERE permission_key NOT IN ('admin:*', 'admin.*', '*') ORDER BY permission_key",
        )
        : null;
      const allowedPermissionKeys = role.is_admin
        ? req.admin.is_super_admin
          ? grantablePermissionResult.rows.map((row) => row.permission_key)
          : req.admin.permissions || []
        : getMainRoleName(role.name)
          ? getRolePermissionPolicy(role.name)
          : (req.admin.is_super_admin
            ? grantablePermissionResult?.rows?.map((row) => row.permission_key) || []
            : (req.admin.permissions || []));
      return res.json({
        data: {
          role,
          permission_keys: currentKeys,
          allowed_permission_keys: allowedPermissionKeys.filter(
            (key) => role.is_super_admin || !['admin:*', 'admin.*', '*'].includes(key),
          ),
          permissions: currentKeys.map((permission_key) => ({
            permission_key,
            ...describePermission(permission_key),
            critical: isCriticalPermission(permission_key),
          })),
        },
      });
    } catch (error) {
      return next(error);
    }
  });

  router.patch('/roles/:id/permissions', requirePermission('roles.manage'), async (req, res, next) => {
    const roleId = userIdSchema.safeParse(req.params.id);
    const parsed = z.object({ permission_keys: rolePermissionKeysSchema }).strict().safeParse(req.body);
    if (!roleId.success || !parsed.success) {
      return res.status(400).json({ error: 'Role or permission selection is invalid.' });
    }
    let updatedKeys = [];
    try {
      await database.inTransaction(async (client) => {
        const roleResult = await client.query(
          'SELECT id, name, is_admin, is_super_admin FROM roles WHERE id = $1 FOR UPDATE',
          [roleId.data],
        );
        const role = roleResult.rows[0];
        if (!role) throw statusError('Role not found.', 404);
        if (role.is_admin || role.is_super_admin || getMainRoleName(role.name) === 'admin') {
          throw statusError('Administrator role permissions are protected and cannot be changed.', 409);
        }
        const changes = await saveRolePermissions(client, {
          roleId: roleId.data,
          role,
          permissionKeys: parsed.data.permission_keys,
          actor: req.admin,
        });
        updatedKeys = changes.permission_keys;
        await writeAudit(client, {
          actorId: req.admin.id,
          action: 'role.permissions_changed',
          entityType: 'role',
          entityId: roleId.data,
          details: {
            role: role.name,
            added: changes.added,
            removed: changes.removed,
          },
          ip: req.ip,
        });
      });
      return res.json({
        data: { role_id: roleId.data, permission_keys: updatedKeys },
      });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      return next(error);
    }
  });

  router.get('/users', requirePermission('users.view'), async (req, res, next) => {
    const parsed = listSchema.safeParse(req.query);
    if (!parsed.success) return sendValidationError(res, parsed.error);
    const {
      page,
      pageSize,
      q,
      status,
      registrationReviewStatus,
      verificationStatus,
      role,
      userType,
      dateFrom,
      dateTo,
      sortBy,
      sortDirection,
    } = parsed.data;
    if (!isValidDate(dateFrom) || !isValidDate(dateTo) || (dateFrom && dateTo && dateFrom > dateTo)) {
      return res.status(400).json({ error: 'Registration date range is invalid.' });
    }

    const conditions = ['u.deleted_at IS NULL', `NOT ${confirmedTestUserCondition}`];
    const values = [];
    const addCondition = (buildCondition, value) => {
      const parameter = `$${values.length + 1}`;
      values.push(value);
      conditions.push(buildCondition(parameter));
    };
    if (q) {
      values.push(`%${q}%`);
      const marker = `$${values.length}`;
      values.push(q);
      const idMarker = `$${values.length}`;
      conditions.push(`(u.full_name ILIKE ${marker} OR u.email ILIKE ${marker}
        OR COALESCE(u.username, '') ILIKE ${marker}
        OR COALESCE(u.phone, '') ILIKE ${marker} OR u.digital_id ILIKE ${marker}
        OR COALESCE(u.fid_number, '') ILIKE ${marker} OR u.id::text = ${idMarker})`);
    }
    if (status) addCondition((parameter) => `u.status = ${parameter}`, status);
    if (registrationReviewStatus) {
      addCondition((parameter) => `u.registration_review_status = ${parameter}`, registrationReviewStatus);
    }
    if (verificationStatus) {
      addCondition(
        (parameter) => `EXISTS (
          SELECT 1 FROM vendor_profiles filter_vp
          WHERE filter_vp.user_id = u.id AND filter_vp.verification_status = ${parameter}
        )`,
        verificationStatus === 'approved' ? 'verified' : verificationStatus,
      );
    }
    if (role) {
      const normalizedRole = role.toLowerCase();
      const canonicalRoleNames = {
        admin: ['admin', 'administrator', 'super administrator', 'super_admin', 'super-admin'],
        provider: ['provider', 'organizer', 'event organizer', 'event_organizer', 'event-organizer', 'vendor'],
        customer: ['customer', 'visitor', 'guest'],
      };
      const roleNames = canonicalRoleNames[normalizedRole] || [normalizedRole];
      const canonicalMainRoles = {
        admin: 'admin',
        administrator: 'admin',
        'super administrator': 'admin',
        super_admin: 'admin',
        'super-admin': 'admin',
        provider: 'provider',
        organizer: 'provider',
        'event organizer': 'provider',
        event_organizer: 'provider',
        'event-organizer': 'provider',
        vendor: 'provider',
        customer: 'customer',
        visitor: 'customer',
        guest: 'customer',
      };
      const roleMarkers = roleNames.map((roleName) => {
        values.push(roleName);
        return `$${values.length}`;
      });
      const canonicalMainRole = canonicalMainRoles[normalizedRole];
      let canonicalRoleCondition = '';
      if (canonicalMainRole) {
        values.push(canonicalMainRole);
        canonicalRoleCondition = ` OR filter_r.main_role = $${values.length}`;
      }
      conditions.push(`EXISTS (
        SELECT 1 FROM user_roles filter_ur
        JOIN roles filter_r ON filter_r.id = filter_ur.role_id
        WHERE filter_ur.user_id = u.id
          AND (LOWER(TRIM(filter_r.name)) IN (${roleMarkers.join(', ')})${canonicalRoleCondition})
      )`);
    }
    if (userType === 'customer' || userType === 'admin') {
      const mainRole = userType === 'admin' ? 'admin' : 'customer';
      addCondition((parameter) => `EXISTS (
        SELECT 1 FROM user_roles type_ur
        JOIN roles type_r ON type_r.id = type_ur.role_id
        WHERE type_ur.user_id = u.id AND type_r.main_role = ${parameter}
      )`, mainRole);
    } else if (userType === 'organizer') {
      conditions.push(`EXISTS (
        SELECT 1 FROM user_roles type_ur
        JOIN roles type_r ON type_r.id = type_ur.role_id
        WHERE type_ur.user_id = u.id AND type_r.main_role = 'provider'
      ) AND NOT EXISTS (
        SELECT 1 FROM vendor_profiles type_vp WHERE type_vp.user_id = u.id
      )`);
    } else if (userType === 'vendor') {
      conditions.push(`EXISTS (
        SELECT 1 FROM user_roles type_ur
        JOIN roles type_r ON type_r.id = type_ur.role_id
        WHERE type_ur.user_id = u.id AND type_r.main_role = 'provider'
      ) AND EXISTS (
        SELECT 1 FROM vendor_profiles type_vp WHERE type_vp.user_id = u.id
      )`);
    }
    if (dateFrom) addCondition((parameter) => `u.created_at >= ${parameter}::date`, dateFrom);
    if (dateTo) addCondition((parameter) => `u.created_at < (${parameter}::date + INTERVAL '1 day')`, dateTo);

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const orderColumns = {
      id: 'u.id',
      full_name: 'u.full_name',
      email: 'u.email',
      status: 'u.status',
      created_at: 'u.created_at',
      roles: 'roles',
    };
    try {
      const count = await database.query(`SELECT COUNT(*) AS total FROM users u ${where}`, values);
      const summary = await database.query(
        `SELECT
             COUNT(*)::int AS total_users,
             COUNT(*) FILTER (WHERE status = 'active')::int AS active_users,
             COUNT(*) FILTER (WHERE status = 'suspended')::int AS suspended_users,
             COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_users,
             COUNT(*) FILTER (WHERE created_at >= date_trunc('month', CURRENT_TIMESTAMP))::int AS new_this_month,
             COUNT(*) FILTER (WHERE EXISTS (
               SELECT 1 FROM user_roles count_ur
               JOIN roles count_r ON count_r.id = count_ur.role_id
               WHERE count_ur.user_id = u.id AND count_r.main_role = 'customer'
             ))::int AS customer_users,
             COUNT(*) FILTER (WHERE EXISTS (
               SELECT 1 FROM user_roles count_ur
               JOIN roles count_r ON count_r.id = count_ur.role_id
               WHERE count_ur.user_id = u.id AND count_r.main_role = 'provider'
             ) AND NOT EXISTS (
               SELECT 1 FROM vendor_profiles count_vp WHERE count_vp.user_id = u.id
             ))::int AS organizer_users,
             COUNT(*) FILTER (WHERE EXISTS (
               SELECT 1 FROM user_roles count_ur
               JOIN roles count_r ON count_r.id = count_ur.role_id
               WHERE count_ur.user_id = u.id AND count_r.main_role = 'provider'
             ) AND EXISTS (
               SELECT 1 FROM vendor_profiles count_vp WHERE count_vp.user_id = u.id
             ))::int AS vendor_users,
             COUNT(*) FILTER (WHERE EXISTS (
               SELECT 1 FROM user_roles count_ur
               JOIN roles count_r ON count_r.id = count_ur.role_id
               WHERE count_ur.user_id = u.id AND count_r.main_role = 'admin'
             ))::int AS admin_users
           FROM users u
           WHERE u.deleted_at IS NULL
             AND NOT (${confirmedTestUserCondition})
             `,
      );
      const summaryRow = summary.rows?.[0] || null;
      const pageValues = [...values, pageSize, (page - 1) * pageSize];
      const rows = await database.query(
        `                SELECT u.id, u.full_name, u.email, u.phone, u.digital_id, u.fid_number, u.status, u.email_verified, u.created_at, u.last_login_at,
          (u.profile_photo IS NOT NULL OR u.profile_photo_object_key IS NOT NULL) AS has_profile_photo,
          u.registration_review_status, u.registration_reviewed_by, u.registration_reviewed_at,
          STRING_AGG(DISTINCT r.name, ', ' ORDER BY r.name) AS roles,
          MIN(r.id) FILTER (WHERE r.is_admin = FALSE) AS role_id,
          vp.id AS vendor_profile_id,
          vp.business_name,
          vp.verification_status,
          sc.name AS provider_category,
          (SELECT COUNT(*)::int FROM events ce WHERE ce.organizer_id = u.id) AS events_count,
          (SELECT COUNT(DISTINCT b.id)
           FROM bookings b
           LEFT JOIN events e ON e.id = b.event_id
           LEFT JOIN vendor_profiles vp ON vp.id = b.vendor_id
           WHERE e.organizer_id = u.id OR vp.user_id = u.id) AS bookings_count
         FROM users u
         LEFT JOIN user_roles ur ON ur.user_id = u.id
         LEFT JOIN roles r ON r.id = ur.role_id
         LEFT JOIN vendor_profiles vp ON vp.user_id = u.id
         LEFT JOIN service_categories sc ON sc.id = vp.category_id
         ${where}
         GROUP BY u.id, vp.id, sc.id
         ORDER BY ${orderColumns[sortBy]} ${sortDirection.toUpperCase()}, u.id DESC
         LIMIT $${pageValues.length - 1} OFFSET $${pageValues.length}`,
        pageValues,
      );
      return res.json({
        success: true,
        data: rows.rows,
        pagination: {
          page,
          pageSize,
          total: Number(count.rows[0].total),
          totalPages: Math.ceil(Number(count.rows[0].total) / pageSize),
        },
        summary: {
          totalUsers: Number(summaryRow?.total_users ?? count.rows[0].total),
          activeUsers: Number(summaryRow?.active_users ?? 0),
          suspendedUsers: Number(summaryRow?.suspended_users ?? 0),
          pendingUsers: Number(summaryRow?.pending_users ?? 0),
          newThisMonth: Number(summaryRow?.new_this_month ?? 0),
        },
        roleCounts: {
          customer: Number(summaryRow?.customer_users ?? 0),
          organizer: Number(summaryRow?.organizer_users ?? 0),
          vendor: Number(summaryRow?.vendor_users ?? 0),
          admin: Number(summaryRow?.admin_users ?? 0),
        },
      });
    } catch (error) {
      console.error('Admin user listing failed.', {
        endpoint: 'GET /api/admin/users',
        requestId: req.requestId || null,
        operation: 'postgres_user_list',
        errorCategory: error?.code ? 'postgresql' : 'application',
        errorCode: typeof error?.code === 'string' ? error.code : error?.name || 'UNCLASSIFIED',
      });
      return next(error);
    }
  });

  router.get('/users/export', requirePermission('users.export'), async (req, res, next) => {
    try {
      const result = await database.query(
        `SELECT u.id, u.full_name, u.email, u.phone, u.digital_id, u.fid_number,
                u.status, u.created_at,
                STRING_AGG(DISTINCT r.name, ', ' ORDER BY r.name) AS roles
         FROM users u
         LEFT JOIN user_roles ur ON ur.user_id = u.id
         LEFT JOIN roles r ON r.id = ur.role_id
         WHERE u.deleted_at IS NULL
         GROUP BY u.id
         ORDER BY u.created_at DESC, u.id DESC`,
      );
      const escapeCsv = (value) => {
        const text = value == null ? '' : String(value);
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
      };
      const header = ['ID', 'Full Name', 'Email', 'Phone', 'Digital ID', 'FID Number', 'Role', 'Status', 'Registration Date'];
      const rows = result.rows.map((row) => [
        row.id,
        row.full_name,
        row.email,
        row.phone,
        row.digital_id,
        row.fid_number,
        row.roles,
        row.status,
        row.created_at ? new Date(row.created_at).toISOString() : '',
      ]);
      const csv = [header, ...rows].map((row) => row.map(escapeCsv).join(',')).join('\r\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="eventhub-users.csv"');
      return res.send(`\uFEFF${csv}`);
    } catch (error) {
      return next(error);
    }
  });

  router.get('/users/:id/activity', requirePermission('users.view'), async (req, res, next) => {
    const id = userIdSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'User ID is invalid.' });
    try {
      const result = await database.query(
        `SELECT a.id, a.action, a.details, a.ip_address, a.created_at,
                actor.full_name AS actor_name
         FROM audit_logs a
         LEFT JOIN users actor ON actor.id = a.actor_id
         WHERE a.entity_type = 'user' AND a.entity_id = $1
         ORDER BY a.created_at DESC
         LIMIT 100`,
        [String(id.data)],
      );
      return res.json({ data: result.rows });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/users/:id', requirePermission('users.view'), async (req, res, next) => {
    const id = userIdSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'User ID is invalid.' });
    try {
      const result = await database.query(
        `SELECT u.id, u.full_name, u.email, u.phone, u.digital_id, u.fid_number, u.status,
          u.registration_review_status, u.registration_reviewed_by, u.registration_reviewed_at, u.created_at,
          u.last_login_at,
          (u.profile_photo IS NOT NULL OR u.profile_photo_object_key IS NOT NULL) AS has_profile_photo,
          STRING_AGG(DISTINCT r.name, ', ' ORDER BY r.name) AS roles,
          MIN(r.id) FILTER (WHERE r.is_admin = FALSE) AS role_id
         FROM users u
         LEFT JOIN user_roles ur ON ur.user_id = u.id
         LEFT JOIN roles r ON r.id = ur.role_id
         WHERE u.id = $1 AND u.deleted_at IS NULL
         GROUP BY u.id`,
        [id.data],
      );
      if (!result.rows.length) return res.status(404).json({ error: 'User not found.' });
      return res.json({ data: result.rows[0] });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/users/:id/dashboard', requirePermission('users.view'), async (req, res, next) => {
    const id = userIdSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'User ID is invalid.' });
    try {
      const accountResult = await database.query(
        `SELECT u.id, u.full_name, u.email, u.phone, u.status, u.preferred_language,
           CASE
             WHEN BOOL_OR(r.is_admin = TRUE OR r.is_super_admin = TRUE) THEN 'admin'
             WHEN BOOL_OR(r.main_role = 'provider' OR LOWER(TRIM(r.name)) IN (
               'organizer', 'event organizer', 'event_organizer', 'event-organizer', 'vendor', 'provider'
             )) THEN 'provider'
             WHEN BOOL_OR(r.main_role = 'customer' OR LOWER(TRIM(r.name)) IN ('customer', 'visitor', 'guest'))
               THEN 'customer'
             ELSE NULL
           END AS role
         FROM users u
         LEFT JOIN user_roles ur ON ur.user_id = u.id
         LEFT JOIN roles r ON r.id = ur.role_id AND r.is_active = TRUE
         WHERE u.id = $1 AND u.deleted_at IS NULL
         GROUP BY u.id`,
        [id.data],
      );
      const account = accountResult.rows[0];
      if (!account) return res.status(404).json({ error: 'User not found.' });
      if (!['provider', 'customer'].includes(account.role)) {
        return res.status(403).json({ error: 'Only Provider and Customer dashboards can be viewed.' });
      }

      const profile = {
        id: account.id,
        fullName: account.full_name,
        email: account.email,
        phone: account.phone,
        status: account.status,
        preferredLanguage: account.preferred_language,
      };
      let providerProfile = null;
      let summary;
      if (account.role === 'provider') {
        const providerResult = await database.query(
          `SELECT vp.id, vp.business_name, vp.description, vp.city, vp.address,
                  vp.verification_status, vp.approval_status, vp.created_at,
                  sc.name AS category_name
           FROM vendor_profiles vp
           LEFT JOIN service_categories sc ON sc.id = vp.category_id
           WHERE vp.user_id = $1`,
          [id.data],
        );
        providerProfile = providerResult.rows[0] || null;
        const providerId = providerProfile?.id ?? null;
        const canViewFinancials = hasPermission(
          req.admin?.permissions ?? req.permissions ?? [],
          'payments.view',
        );
        const dashboardQueries = [
          database.query('SELECT COUNT(*)::int AS count FROM services WHERE vendor_id = $1', [providerId]),
          database.query('SELECT COUNT(*)::int AS count FROM events WHERE organizer_id = $1', [id.data]),
          database.query(
            `SELECT COUNT(DISTINCT b.id)::int AS count
             FROM bookings b
             JOIN events e ON e.id = b.event_id
             LEFT JOIN vendor_profiles vp ON vp.id = b.vendor_id
             WHERE e.organizer_id = $1 OR vp.user_id = $1`,
            [id.data],
          ),
          database.query(
            `SELECT COUNT(*)::int AS count FROM notifications
             WHERE user_id = $1 AND status <> 'read'`,
            [id.data],
          ),
          database.query(
            `SELECT COUNT(*)::int AS count
             FROM reviews r JOIN bookings b ON b.id = r.booking_id
             WHERE b.vendor_id = $1 AND r.status = 'published'`,
            [providerId],
          ),
        ];
        if (canViewFinancials) {
          dashboardQueries.push(database.query(
            `SELECT COALESCE(SUM(p.amount), 0)::text AS total
             FROM payments p JOIN bookings b ON b.id = p.booking_id
             WHERE b.vendor_id = $1 AND p.status = 'paid'`,
            [providerId],
          ));
        }
        const [services, events, bookings, notifications, reviews, earnings] = await Promise.all(dashboardQueries);
        summary = {
          services: Number(services.rows[0].count),
          events: Number(events.rows[0].count),
          bookings: Number(bookings.rows[0].count),
          unreadNotifications: Number(notifications.rows[0].count),
          reviews: Number(reviews.rows[0].count),
        };
        if (canViewFinancials) summary.earnings = earnings.rows[0].total;
      } else {
        const [events, bookings, notifications] = await Promise.all([
          database.query('SELECT COUNT(*)::int AS count FROM events WHERE organizer_id = $1', [id.data]),
          database.query(
            `SELECT COUNT(*)::int AS count
             FROM bookings b JOIN events e ON e.id = b.event_id
             WHERE e.organizer_id = $1`,
            [id.data],
          ),
          database.query(
            `SELECT COUNT(*)::int AS count FROM notifications
             WHERE user_id = $1 AND status <> 'read'`,
            [id.data],
          ),
        ]);
        summary = {
          events: Number(events.rows[0].count),
          bookings: Number(bookings.rows[0].count),
          unreadNotifications: Number(notifications.rows[0].count),
        };
      }

      await database.inTransaction((transaction) => writeAudit(transaction, {
        actorId: req.admin.id,
        action: 'admin.user_dashboard_viewed',
        entityType: 'user',
        entityId: id.data,
        details: { role: account.role },
        ip: req.ip,
      }));

      return res.json({ data: { role: account.role, profile, providerProfile, summary } });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/users/:id/profile-photo', requirePermission('users.view'), async (req, res, next) => {
    const id = userIdSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'User ID is invalid.' });
    res.set({
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    try {
      const result = await database.query(
        `SELECT profile_photo, profile_photo_mime, profile_photo_object_key
         FROM users WHERE id = $1 AND deleted_at IS NULL`,
        [id.data],
      );
      if (!result.rows.length) return res.status(404).json({ error: 'User not found.' });
      const photo = result.rows[0];
      if (!photo?.profile_photo && !photo?.profile_photo_object_key) return res.status(204).end();
      res.set({
        'Content-Disposition': 'inline',
      });
      if (photo.profile_photo_object_key) {
        if (!storage) return res.status(503).json({ error: 'Private file storage is unavailable.' });
        let object;
        try {
          object = await storage.getObject({ key: photo.profile_photo_object_key });
        } catch (error) {
          if (error?.name === 'NoSuchKey' || error?.Code === 'NoSuchKey' || error?.$metadata?.httpStatusCode === 404) {
            return res.status(204).end();
          }
          throw error;
        }
        if (!object?.body) return res.status(204).end();
        res.type(photo.profile_photo_mime || object.contentType || 'application/octet-stream');
        return res.send(object.body);
      }
      res.type(photo.profile_photo_mime || 'application/octet-stream');
      return res.send(photo.profile_photo);
    } catch (error) {
      return next(error);
    }
  });

  router.post('/users', requirePermission('users.create'), createUserLimiter, parseUserProfilePhoto, async (req, res, next) => {
    const parsed = z.object({
      full_name: z.string().trim().min(3).max(160),
      email: emailSchema,
      phone: z.string().trim().max(40).nullable().optional()
        .transform((value) => value || null)
        .refine((value) => !value || /^(09\d{8}|\+2519\d{8})$/.test(value), {
          message: 'Use 09XXXXXXXX or +2519XXXXXXXX.',
        })
        .transform((value) => value && value.startsWith('09') ? `+251${value.slice(1)}` : value),
      password: z.string().min(1).max(128),
      role_id: z.coerce.number().int().positive(),
      fid_number: z.string().trim().max(120).nullable().optional()
        .transform((value) => value || null)
        .refine((value) => !value || /^\d+$/.test(value), { message: 'FID number must contain digits only.' }),
      business_name: z.string().trim().min(1).max(160).optional(),
      category_id: z.coerce.number().int().positive().optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return sendValidationError(res, parsed.error);
    if (req.file) {
      const photoValidation = validateProfilePhoto(req.file.mimetype, req.file.buffer);
      if (!photoValidation.valid) return res.status(400).json({ error: photoValidation.error });
      if (!storage) return res.status(503).json({ error: 'Private file storage is unavailable.' });
    }
    let pendingPhotoObjectKey = null;
    try {
      const passwordSettings = await loadSystemSettings(database, SYSTEM_PASSWORD_POLICY_KEYS);
      const passwordPolicyError = validateSystemPassword(parsed.data.password, passwordSettings);
      if (passwordPolicyError) {
        return res.status(400).json({ error: passwordPolicyError, field: 'password' });
      }
      const passwordHash = await bcrypt.hash(parsed.data.password, 12);
      const result = await database.inTransaction(async (client) => {
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`eventhub:admin-user-email:${parsed.data.email}`]);
        const roleResult = await client.query(
          'SELECT id, name, is_admin, is_super_admin FROM roles WHERE id = $1 AND is_active = TRUE FOR UPDATE',
          [parsed.data.role_id],
        );
        const role = roleResult.rows[0];
        const roleName = String(role?.name || '').toLowerCase();
        const canonicalRoles = ['admin', 'customer', 'provider'];
        if (!role || role.is_super_admin || !canonicalRoles.includes(roleName)
          || Boolean(role.is_admin) !== (roleName === 'admin')) {
          throw statusError('Choose a valid role for this account.', 400);
        }
        if (roleName === 'admin' && !req.admin.is_super_admin) {
          throw statusError('Only a Super Administrator can create Admin accounts.', 403);
        }
        const hasBusinessName = Boolean(parsed.data.business_name);
        const hasCategory = parsed.data.category_id !== undefined;
        if (roleName === 'provider' && hasBusinessName !== hasCategory) {
          throw statusError('Provider business accounts require both a business name and service category.', 400);
        }
        if (roleName !== 'provider' && (parsed.data.business_name || parsed.data.category_id)) {
          throw statusError('Business name and service category are only valid for Provider accounts.', 400);
        }
        if (roleName === 'provider' && hasBusinessName) {
          const category = await client.query(
            'SELECT id FROM service_categories WHERE id = $1 AND is_active = TRUE',
            [parsed.data.category_id],
          );
          if (!category.rows.length) throw statusError('Choose an active service category.', 400);
        }
        const existing = await client.query('SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1', [parsed.data.email]);
        if (existing.rows.length) {
          throw statusError('An account with this email already exists.', 409, 'email');
        }
        const username = await generateUniqueUsername(client, parsed.data.email);
        if (parsed.data.phone) {
          const existingPhone = await client.query('SELECT id FROM users WHERE phone = $1 LIMIT 1', [parsed.data.phone]);
          if (existingPhone.rows.length) {
            throw statusError('An account with this phone number already exists.', 409, 'phone');
          }
        }
        const userResult = await client.query(
          `INSERT INTO users (full_name, username, email, phone, password_hash, status, fid_number, email_verified)
           VALUES ($1, $2, $3, $4, $5, 'active', $6, TRUE)
           RETURNING id, full_name, username, email, phone, digital_id, fid_number, status, created_at`,
          [
            parsed.data.full_name,
            username,
            parsed.data.email,
            parsed.data.phone,
            passwordHash,
            parsed.data.fid_number,
          ],
        );
        const userId = userResult.rows[0].id;
        if (req.file) {
          const contentType = req.file.mimetype.toLowerCase();
          pendingPhotoObjectKey = createR2ObjectKey('profile-photos', userId, contentType);
          await storage.putObject({
            key: pendingPhotoObjectKey,
            body: req.file.buffer,
            contentType,
          });
          await client.query(
            `UPDATE users
             SET profile_photo_mime = $1, profile_photo_object_key = $2, profile_photo_sha256 = $3
             WHERE id = $4`,
            [contentType, pendingPhotoObjectKey, sha256Hex(req.file.buffer), userId],
          );
        }
        await client.query('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)', [userId, role.id]);
        if (roleName === 'provider' && hasBusinessName) {
          await client.query(
            `INSERT INTO vendor_profiles (user_id, business_name, category_id, verification_status)
             VALUES ($1, $2, $3, 'pending')`,
            [userId, parsed.data.business_name, parsed.data.category_id],
          );
        }
        await writeAudit(client, {
          actorId: req.admin.id,
          action: 'user.created',
          entityId: userId,
          details: { role: role.name, digital_id: userResult.rows[0].digital_id, approval: 'admin_authorized' },
          ip: req.ip,
        });
        return {
          user: {
          ...userResult.rows[0],
          roles: role.name,
          role_id: role.id,
          bookings_count: 0,
          has_profile_photo: Boolean(req.file),
          },
        };
      });
      pendingPhotoObjectKey = null;
      return res.status(201).json({ data: result.user });
    } catch (error) {
      if (typeof pendingPhotoObjectKey === 'string') {
        try {
          await storage.deleteObject({ key: pendingPhotoObjectKey });
        } catch {
          console.error('Failed to remove a profile photo after account creation failed.');
        }
      }
      if (error.status) {
        return res.status(error.status).json({
          error: error.message,
          ...(error.field ? { field: error.field } : {}),
        });
      }
      const uniqueConflict = getUserUniqueConflict(error);
      if (uniqueConflict) {
        return res.status(409).json({ error: uniqueConflict.message, field: uniqueConflict.field });
      }
      return next(error);
    }
  });

  router.post('/users/:id/resend-invite', requirePermission('users.edit'), resendInviteLimiter, async (req, res, next) => {
    const id = userIdSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'User ID is invalid.' });
    try {
      const invitationToken = newSessionToken();
      const invite = await database.inTransaction(async (client) => {
        const result = await client.query(
          `SELECT u.id, u.full_name, u.email, u.status, u.email_verified, u.password_hash,
                  u.preferred_language, u.registration_review_status
           FROM users u WHERE u.id = $1 AND u.deleted_at IS NULL FOR UPDATE`,
          [id.data],
        );
        const user = result.rows[0];
        if (!user) throw statusError('User not found.', 404);
        if (user.password_hash) {
          if (user.email_verified) throw statusError('This account has already been verified.', 409);
          if (!['active', 'pending'].includes(user.status) || user.registration_review_status === 'rejected') {
            throw statusError('This account is not eligible for verification email.', 409);
          }
          const verificationConfiguration = getVerificationConfiguration();
          if (!verificationCryptographyReady() || !verificationConfiguration.configured) {
            throw Object.assign(
              statusError(
                'Email verification is not configured. Contact the platform administrator.',
                503,
                undefined,
                'EMAIL_VERIFICATION_UNAVAILABLE',
              ),
              { missingConfiguration: verificationConfiguration.missingOrInvalidVariables },
            );
          }
          const recent = await client.query(
            `SELECT id FROM account_verification_otps
             WHERE user_id = $1 AND used_at IS NULL
               AND created_at > NOW() - INTERVAL '60 seconds'
             ORDER BY created_at DESC LIMIT 1`,
            [user.id],
          );
          if (recent.rows[0]) {
            throw statusError(
              'A verification email was sent recently. Try again shortly.',
              409,
              undefined,
              'VERIFICATION_RESEND_RATE_LIMITED',
            );
          }
          await client.query(
            `UPDATE account_verification_otps SET used_at = NOW()
             WHERE user_id = $1 AND used_at IS NULL`,
            [user.id],
          );
          const code = verificationOtpGenerator();
          if (!/^\d{6}$/.test(String(code))) {
            throw new Error('The account verification code generator returned an invalid code.');
          }
          const verificationToken = verificationTokenGenerator();
          if (!/^[A-Za-z0-9_-]{43}$/.test(String(verificationToken))) {
            throw new Error('The account verification token generator returned an invalid token.');
          }
          const verificationResult = await client.query(
            `INSERT INTO account_verification_otps
               (user_id, otp_hash, verification_token_hash, expires_at, ip, user_agent)
             VALUES ($1, $2, $3, NOW() + ($4 * INTERVAL '1 minute'), $5, $6)
             RETURNING id`,
            [
              user.id,
              hashPasswordResetCode(code, user.id, otpHmacSecret),
              hashAccountVerificationToken(verificationToken, user.id, otpHmacSecret),
              Number(otpExpiryMinutes),
              req.ip || null,
              String(req.get('user-agent') || '').slice(0, 512) || null,
            ],
          );
          const verificationUrl = createVerificationUrl(frontendUrl, user.email, verificationToken);
          await writeAudit(client, {
            actorId: req.admin.id,
            action: 'user.verification_resent',
            entityId: user.id,
            details: {},
            ip: req.ip,
          });
          return {
            type: 'verification',
            challenge: { id: verificationResult.rows[0].id, code, verificationUrl, user },
          };
        }
        if (user.status !== 'pending' || user.registration_review_status !== null) {
          throw statusError('Only invited accounts can receive a new invitation.', 409);
        }
        await client.query(
          `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, used_at)
           VALUES ($1, $2, $3, NULL)
           ON CONFLICT (user_id) DO UPDATE
           SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at, used_at = NULL`,
          [user.id, hashToken(invitationToken), new Date(Date.now() + 24 * 60 * 60 * 1000)],
        );
        await writeAudit(client, {
          actorId: req.admin.id,
          action: 'user.invitation_resent',
          entityId: user.id,
          details: {},
          ip: req.ip,
        });
        return { type: 'invitation', user };
      });
      if (invite.type === 'verification') {
        try {
          await sendVerificationOtp(invite.challenge);
        } catch {
          return res.status(503).json({
            error: 'The verification email could not be sent. Check email settings and try again.',
            code: 'ACCOUNT_VERIFICATION_EMAIL_FAILED',
          });
        }
        return res.json({ message: 'If eligible, the account email has been sent.' });
      }
      try {
        if (!emailConfigured()) throw new Error('Email is not configured.');
        const configuredFrontend = String(frontendUrl || '').split(',')[0].trim();
        const setupUrl = new URL('/set-password', configuredFrontend);
        setupUrl.searchParams.set('token', invitationToken);
        await emailSender({ email: invite.user.email, name: invite.user.full_name, setupUrl: setupUrl.href });
      } catch {
        return res.status(503).json({
          error: 'The invitation email could not be sent. Check email settings and try again.',
          code: 'ACCOUNT_INVITATION_EMAIL_FAILED',
        });
      }
      return res.json({ message: 'If eligible, the account email has been sent.' });
    } catch (error) {
      if (isMissingVerificationTokenSchema(error)) {
        return res.status(503).json({
          error: 'Email verification is temporarily unavailable. Contact the platform administrator.',
          code: 'EMAIL_VERIFICATION_UNAVAILABLE',
        });
      }
      if (error.status) {
        return res.status(error.status).json({
          error: error.message,
          ...(error.code ? { code: error.code } : {}),
          ...(Array.isArray(error.missingConfiguration)
            ? { missingConfiguration: error.missingConfiguration }
            : {}),
        });
      }
      return next(error);
    }
  });

  router.post('/users/:id/password-reset', requirePermission('users.edit'), async (req, res, next) => {
    const id = userIdSchema.safeParse(req.params.id);
    if (!id.success || Object.keys(req.body || {}).length !== 0) {
      return res.status(400).json({ error: 'A valid user ID is required.' });
    }

    const resetServices = req.app.locals.passwordReset || {};
    const resetEmailConfigured = resetServices.emailConfigured
      || (() => Boolean(getPasswordResetEmailConfig()));
    if (!resetEmailConfigured()) {
      return res.status(503).json({ error: 'Password reset email is temporarily unavailable.' });
    }

    try {
      const { user, otp, otpHash } = await database.inTransaction(async (client) => {
        const found = await client.query(
          `SELECT id, full_name, email
           FROM users
           WHERE id = $1 AND deleted_at IS NULL
           FOR UPDATE`,
          [id.data],
        );
        const user = found.rows[0];
        if (!user) throw statusError('User not found.', 404);

        const cooldown = await client.query(
          `SELECT last_sent_at > NOW() - INTERVAL '60 seconds' AS cooldown_active
           FROM password_reset_otp_challenges
           WHERE user_id = $1
           FOR UPDATE`,
          [id.data],
        );
        if (cooldown.rows[0]?.cooldown_active) {
          throw statusError('A reset code was sent recently. Try again shortly.', 409);
        }

        const otp = (resetServices.otpGenerator || createPasswordResetOtp)();
        const { hash: otpHash, salt: otpSalt } = await (
          resetServices.otpHasher || hashPasswordResetOtp
        )(otp);
        await client.query(
          `INSERT INTO password_reset_otp_challenges
             (user_id, otp_hash, otp_salt, expires_at, failed_attempts, consumed_at,
              reset_token_hash, reset_token_expires_at, reset_token_used_at, last_sent_at)
           VALUES ($1, $2, $3, NOW() + INTERVAL '5 minutes', 0, NULL, NULL, NULL, NULL, NOW())
           ON CONFLICT (user_id) DO UPDATE
           SET otp_hash = EXCLUDED.otp_hash,
               otp_salt = EXCLUDED.otp_salt,
               expires_at = EXCLUDED.expires_at,
               failed_attempts = 0,
               consumed_at = NULL,
               reset_token_hash = NULL,
               reset_token_expires_at = NULL,
               reset_token_used_at = NULL,
               last_sent_at = NOW()`,
          [id.data, otpHash, otpSalt],
        );
        await client.query('DELETE FROM password_reset_tokens WHERE user_id = $1', [id.data]);
        await writeAudit(client, {
          actorId: req.admin.id,
          action: 'user.password_reset_initiated',
          entityId: id.data,
          details: { email: user.email },
          ip: req.ip,
        });
        return { user, otp, otpHash };
      });

      res.status(202).json({ message: 'A password reset verification code was sent to the user.' });
      setImmediate(() => {
        Promise.resolve()
          .then(() => (resetServices.emailSender || sendPasswordResetOtpEmail)({
            email: user.email,
            name: user.full_name,
            otp,
          }))
          .catch(async (error) => {
            console.error('Password reset email delivery failed.', getSmtpDiagnostic(error));
            try {
              await database.query(
                `UPDATE password_reset_otp_challenges
                 SET expires_at = NOW(), consumed_at = NOW()
                 WHERE user_id = $1 AND otp_hash = $2`,
                [id.data, otpHash],
              );
            } catch (invalidationError) {
              console.error(
                'Failed to invalidate undelivered password reset code.',
                invalidationError?.code || invalidationError?.name || 'DATABASE_ERROR',
              );
            }
          });
      });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      return next(error);
    }
  });

  router.patch('/users/:id', requirePermission('users.edit'), async (req, res, next) => {
    const id = userIdSchema.safeParse(req.params.id);
    const parsed = z.object({
      full_name: z.string().trim().min(1).max(160).optional(),
      email: emailSchema.optional(),
      phone: phoneSchema.nullable().optional()
        .transform((value) => typeof value === 'string' && !value ? null : value),
    }).strict().safeParse(req.body);
    if (!id.success || !parsed.success || !Object.keys(parsed.data || {}).length) {
      return res.status(400).json({ error: 'Provide a valid name, email, or phone number.' });
    }
    if (id.data === Number(req.admin.id) && parsed.data.email) {
      return res.status(409).json({ error: 'Use the verified email change workflow in your profile.' });
    }

    try {
      await database.inTransaction(async (client) => {
        const target = await client.query(
          'SELECT id FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
          [id.data],
        );
        if (!target.rows.length) throw statusError('User not found.', 404);
        const fields = Object.keys(parsed.data);
        const values = fields.map((field) => parsed.data[field]);
        if (parsed.data.email) {
          await client.query('SELECT pg_advisory_xact_lock(hashtext(LOWER($1)))', [parsed.data.email]);
          const duplicate = await client.query(
            'SELECT id FROM users WHERE LOWER(email) = LOWER($1) AND id <> $2 LIMIT 1',
            [parsed.data.email, id.data],
          );
          if (duplicate.rows.length) {
            throw statusError('An account with this email already exists.', 409, 'email');
          }
        }
        if (parsed.data.phone) {
          const duplicatePhone = await client.query(
            'SELECT id FROM users WHERE phone = $1 AND id <> $2 LIMIT 1',
            [parsed.data.phone, id.data],
          );
          if (duplicatePhone.rows.length) {
            throw statusError('An account with this phone number already exists.', 409, 'phone');
          }
        }
        const assignments = fields.map((field, index) => `${field} = $${index + 1}`);
        await client.query(`UPDATE users SET ${assignments.join(', ')} WHERE id = $${values.length + 1}`, [...values, id.data]);
        await writeAudit(client, {
          actorId: req.admin.id,
          action: 'user.updated',
          entityId: id.data,
          details: { fields },
          ip: req.ip,
        });
      });
      return res.json({ data: { id: id.data } });
    } catch (error) {
      if (error.status) {
        return res.status(error.status).json({
          error: error.message,
          ...(error.field ? { field: error.field } : {}),
        });
      }
      const uniqueConflict = getUserUniqueConflict(error);
      if (uniqueConflict && ['email', 'phone'].includes(uniqueConflict.field)) {
        return res.status(409).json({ error: uniqueConflict.message, field: uniqueConflict.field });
      }
      return next(error);
    }
  });

  router.patch('/users/:id/role', requirePermission('users.assign_role'), async (req, res, next) => {
    const userId = userIdSchema.safeParse(req.params.id);
    const roleId = userIdSchema.safeParse(req.body?.role_id);
    if (!userId.success || !roleId.success || userId.data === Number(req.admin.id)) {
      return res.status(400).json({ error: 'User and role are invalid; you cannot change your own role.' });
    }
    try {
      await database.inTransaction(async (client) => {
        await client.query('SELECT pg_advisory_xact_lock($1)', [7342720]);
        const targetResult = await client.query(
          `SELECT u.id,
            u.status, u.email_verified, u.registration_review_status,
            EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
                    WHERE ur.user_id = u.id AND r.is_super_admin = TRUE) AS is_super_admin,
            EXISTS (
              SELECT 1 FROM user_roles admin_ur
              JOIN roles admin_role ON admin_role.id = admin_ur.role_id AND admin_role.is_active = TRUE
              WHERE admin_ur.user_id = u.id
                AND (admin_role.is_admin = TRUE OR admin_role.is_super_admin = TRUE
                  OR LOWER(TRIM(admin_role.main_role)) = 'admin')
            ) AS has_admin_role,
            (SELECT r.id FROM user_roles ur JOIN roles r ON r.id = ur.role_id
             WHERE ur.user_id = u.id AND r.is_super_admin = FALSE ORDER BY r.id LIMIT 1) AS current_role_id,
            (SELECT r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id
             WHERE ur.user_id = u.id AND r.is_super_admin = FALSE ORDER BY r.id LIMIT 1) AS current_role_name
           FROM users u WHERE u.id = $1 AND u.deleted_at IS NULL FOR UPDATE`,
          [userId.data],
        );
        const target = targetResult.rows[0];
        if (!target) throw statusError('User not found.', 404);
        if (target.is_super_admin) {
          throw statusError('The Super Administrator account cannot be reassigned.', 409);
        }
        const role = await loadAssignableRole(client, roleId.data, req.admin);
        if (target.status === 'active' && target.email_verified && target.has_admin_role
          && (target.registration_review_status == null || target.registration_review_status === 'approved')
          && !isAdministratorRole(role)) {
          await assertActiveAdministratorRemains(client, { excludeUserId: userId.data });
        }
        await client.query('DELETE FROM user_roles WHERE user_id = $1', [userId.data]);
        await client.query('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)', [userId.data, roleId.data]);
        await client.query('DELETE FROM user_sessions WHERE user_id = $1', [userId.data]);
        await client.query('DELETE FROM admin_sessions WHERE user_id = $1', [userId.data]);
        await writeAudit(client, {
          actorId: req.admin.id,
          action: 'user.role_changed',
          entityId: userId.data,
          details: {
            from: target.current_role_id ? { id: Number(target.current_role_id), name: target.current_role_name } : null,
            to: { id: Number(role.id), name: role.name },
          },
          ip: req.ip,
        });
      });
      return res.json({ data: { id: userId.data, role_id: roleId.data } });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      return next(error);
    }
  });

  router.patch('/users/:id/status', requirePermission('users.deactivate'), async (req, res, next) => {
    const id = userIdSchema.safeParse(req.params.id);
    const parsed = z.object({
      status: z.enum(['active', 'suspended']),
      reason: z.string().trim().min(3).max(500),
    }).strict().safeParse(req.body);
    if (!id.success || !parsed.success || (id.data === Number(req.admin.id) && parsed.data.status !== 'active')) {
      return res.status(400).json({ error: 'A valid status and reason are required; you cannot suspend your own account.' });
    }
    try {
      await database.inTransaction(async (client) => {
        await client.query('SELECT pg_advisory_xact_lock($1)', [7342720]);
        const targetResult = await client.query(
          `SELECT u.id, u.status, u.registration_review_status,
             u.email_verified,
             EXISTS (
               SELECT 1 FROM user_roles ur
               JOIN roles r ON r.id = ur.role_id AND r.is_active = TRUE
               WHERE ur.user_id = u.id
                 AND (r.is_admin = TRUE OR r.is_super_admin = TRUE
                   OR LOWER(TRIM(r.main_role)) = 'admin')
             ) AS has_admin_role
           FROM users u WHERE u.id = $1 AND u.deleted_at IS NULL FOR UPDATE`,
          [id.data],
        );
        const target = targetResult.rows[0];
        if (!target) throw statusError('User not found.', 404);
        if (target.registration_review_status === 'pending') {
          throw statusError('Use the registration review action to approve or reject this account.', 409);
        }
        if (target.registration_review_status === 'rejected' && parsed.data.status === 'active') {
          throw statusError('Rejected registrations cannot be reactivated.', 409);
        }
        if (parsed.data.status !== 'active') {
          if (target.status === 'active' && target.email_verified && target.has_admin_role
            && (target.registration_review_status == null || target.registration_review_status === 'approved')) {
            await assertActiveAdministratorRemains(client, { excludeUserId: id.data });
          }
          const adminResult = await client.query(
            `SELECT EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
                            WHERE ur.user_id = $1 AND r.is_super_admin = TRUE) AS is_super_admin`,
            [id.data],
          );
          if (adminResult.rows[0].is_super_admin) {
            throw statusError('The Super Administrator account cannot be deactivated.', 409);
          }
        }
        await client.query('UPDATE users SET status = $1 WHERE id = $2', [parsed.data.status, id.data]);
        if (parsed.data.status !== 'active') {
          await client.query('DELETE FROM user_sessions WHERE user_id = $1', [id.data]);
          await client.query('DELETE FROM admin_sessions WHERE user_id = $1', [id.data]);
        }
        await writeAudit(client, {
          actorId: req.admin.id,
          action: 'user.status_changed',
          entityId: id.data,
          details: { from: target.status, to: parsed.data.status, reason: parsed.data.reason },
          ip: req.ip,
        });
      });
      return res.json({ data: { id: id.data, status: parsed.data.status } });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      return next(error);
    }
  });

  router.patch('/users/:id/registration-review', requirePermission('users.edit'), async (req, res, next) => {
    const id = userIdSchema.safeParse(req.params.id);
    const parsed = z.object({
      decision: z.enum(['approved', 'rejected']),
    }).strict().safeParse(req.body);
    if (!id.success || !parsed.success) {
      return res.status(400).json({ error: 'Provide a valid registration review decision.' });
    }
    try {
      const reviewed = await database.inTransaction(async (client) => {
        const targetResult = await client.query(
          `SELECT u.id, u.status, u.registration_review_status, u.email_verified,
             EXISTS (
               SELECT 1 FROM user_roles ur
               JOIN roles r ON r.id = ur.role_id
               WHERE ur.user_id = u.id AND r.is_admin = FALSE
                 AND LOWER(r.name) IN ('customer', 'provider')
             ) AS eligible_registration
           FROM users u
           WHERE u.id = $1 AND u.deleted_at IS NULL
           FOR UPDATE`,
          [id.data],
        );
        const target = targetResult.rows[0];
        if (!target) throw statusError('User not found.', 404);
        if (target.registration_review_status !== 'pending' || target.status !== 'pending') {
          throw statusError('This registration is no longer awaiting review.', 409);
        }
        if (!target.eligible_registration) {
          throw statusError('Only pending Customer and Provider registrations can be reviewed here.', 409);
        }

        const accountStatus = parsed.data.decision === 'approved' ? 'active' : 'suspended';
        const result = await client.query(
          `UPDATE users
           SET status = $1, registration_review_status = $2,
               registration_reviewed_by = $3, registration_reviewed_at = NOW()
           WHERE id = $4 AND status = 'pending' AND registration_review_status = 'pending'
           RETURNING id, status, registration_review_status, registration_reviewed_by,
                     registration_reviewed_at, email_verified`,
          [accountStatus, parsed.data.decision, req.admin.id, id.data],
        );
        if (!result.rows[0]) throw statusError('This registration is no longer awaiting review.', 409);
        await client.query('DELETE FROM user_sessions WHERE user_id = $1', [id.data]);
        await client.query('DELETE FROM admin_sessions WHERE user_id = $1', [id.data]);
        await writeAudit(client, {
          actorId: req.admin.id,
          action: 'user.registration_reviewed',
          entityId: id.data,
          details: {
            decision: parsed.data.decision,
            from: 'pending',
            to: accountStatus,
          },
          ip: req.ip,
        });
        return result.rows[0];
      });
      return res.json({
        data: {
          id: reviewed.id,
          status: reviewed.status,
          registrationReviewStatus: reviewed.registration_review_status,
          registrationReviewedBy: reviewed.registration_reviewed_by,
          registrationReviewedAt: reviewed.registration_reviewed_at,
          emailVerified: reviewed.email_verified,
        },
      });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      return next(error);
    }
  });

  router.delete('/users/:id', requirePermission('users.delete'), async (req, res, next) => {
    const id = userIdSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'User ID is invalid.' });
    if (id.data === Number(req.admin.id)) {
      return res.status(409).json({ error: 'You cannot delete your own administrator account.' });
    }

    try {
      await database.inTransaction(async (client) => {
        await client.query('SELECT pg_advisory_xact_lock($1)', [7342720]);
        const targetResult = await client.query(
          `SELECT u.id, u.status,
             EXISTS (
               SELECT 1 FROM user_roles ur
               JOIN roles r ON r.id = ur.role_id
               WHERE ur.user_id = u.id AND r.is_super_admin = TRUE
             ) AS is_super_admin
           FROM users u
           WHERE u.id = $1 AND u.deleted_at IS NULL
           FOR UPDATE`,
          [id.data],
        );
        const target = targetResult.rows[0];
        if (!target) throw statusError('User not found.', 404);
        if (target.is_super_admin) throw statusError('The Super Administrator account cannot be deleted.', 409);
        if (target.status !== 'active') {
          throw statusError('Only active user accounts can be deleted.', 409);
        }

        await client.query(
          `UPDATE users SET status = 'suspended', deleted_at = NOW()
           WHERE id = $1 AND deleted_at IS NULL`,
          [id.data],
        );
        await client.query('DELETE FROM user_sessions WHERE user_id = $1', [id.data]);
        await client.query('DELETE FROM admin_sessions WHERE user_id = $1', [id.data]);
        await writeAudit(client, {
          actorId: req.admin.id,
          action: 'user.deleted',
          entityId: id.data,
          details: { soft_deleted: true, previous_status: target.status },
          ip: req.ip,
        });
      });
      return res.json({ data: { id: id.data, deleted: true } });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      return next(error);
    }
  });

  return router;
}
