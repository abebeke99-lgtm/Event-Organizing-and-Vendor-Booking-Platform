import express, { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { normalizeDatabaseAdapter } from '../db.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requirePlatformRole } from '../middleware/requirePlatformUser.js';
import { phoneSchema } from '../lib/accountValidation.js';
import { hashToken } from '../lib/security.js';
import { getCookieOptions } from '../lib/cookieOptions.js';
import {
  loadSystemSettings,
  SYSTEM_PASSWORD_POLICY_KEYS,
  validateSystemPassword,
} from '../lib/systemSettings.js';
import { createR2ObjectKey, sha256Hex } from '../lib/r2Storage.js';
import { profilePhotoUploadParser, validateProfilePhoto } from '../lib/profilePhoto.js';

const DEFAULT_NOTIFICATIONS = Object.freeze({
  bookings: Object.freeze({ email: true, inApp: true, sms: false }),
  payments: Object.freeze({ email: true, inApp: true, sms: false }),
  messages: Object.freeze({ email: true, inApp: true, sms: false }),
  announcements: Object.freeze({ email: true, inApp: true, sms: false }),
});
const CATEGORIES = ['bookings', 'payments', 'messages', 'announcements'];
const SUPPORTED_CURRENCIES = ['ETB', 'USD', 'EUR', 'GBP'];
const SUPPORTED_DATE_FORMATS = ['yyyy-MM-dd', 'MMM d, yyyy', 'dd/MM/yyyy', 'MM/dd/yyyy'];

function httpError(status, message) {
  return Object.assign(new Error(message), { status, expose: true });
}

const SMS_NOTIFICATIONS_SUPPORTED = false;

function currentSessionHash(req) {
  const token = req.cookies?.platform_session;
  return token ? hashToken(token) : null;
}

async function writeAudit(executor, req, action, details, severity = 'info') {
  await executor.query(
    `INSERT INTO audit_logs
      (actor_id, action, entity_type, entity_id, details, ip_address, severity)
     VALUES ($1, $2, 'user', $3, $4::jsonb, $5, $6)`,
    [
      req.platformUser.id,
      action,
      String(req.platformUser.id),
      JSON.stringify(details),
      req.ip || null,
      severity,
    ],
  );
}

function parseNotificationsSchema() {
  const channels = z.object({
    email: z.boolean(),
    inApp: z.boolean(),
    sms: z.boolean(),
  }).strict();
  return z.object(Object.fromEntries(CATEGORIES.map((category) => [category, channels]))).strict();
}

function parseTimezone(value) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function createPostgresCustomerSettingsRouter({ database, storage = null } = {}) {
  const normalizedDatabase = normalizeDatabaseAdapter(database);
  if (!normalizedDatabase || typeof normalizedDatabase.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }
  const router = Router();
  router.use(requirePlatformRole('customer'));

  router.get('/settings/profile', asyncHandler(async (req, res) => {
    const result = await normalizedDatabase.query(
      `SELECT id, full_name, email, email_verified, phone, city, bio, status,
              created_at, profile_photo_url, profile_photo, profile_photo_object_key
       FROM users WHERE id = $1`,
      [req.platformUser.id],
    );
    const account = result.rows[0];
    if (!account) return res.status(404).json({ error: 'Account not found.' });
    return res.json({
      success: true,
      data: {
        id: account.id,
        fullName: account.full_name || '',
        email: account.email,
        emailVerified: account.email_verified === true,
        phone: account.phone || '',
        city: account.city || '',
        bio: account.bio || '',
        status: account.status,
        createdAt: account.created_at,
        avatarUrl: account.profile_photo_url || null,
        hasAvatar: Boolean(account.profile_photo || account.profile_photo_object_key || account.profile_photo_url),
      },
    });
  }));

  router.put('/settings/profile', asyncHandler(async (req, res) => {
    const parsed = z.object({
      fullName: z.string().trim().min(2).max(160),
      phone: phoneSchema.default(''),
      city: z.string().trim().max(120).default(''),
      bio: z.string().trim().max(280).default(''),
    }).strict().safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Profile details are invalid.',
        field: parsed.error.issues[0]?.path?.[0],
      });
    }

    const phone = parsed.data.phone || null;
    try {
      await normalizedDatabase.inTransaction(async (tx) => {
        if (phone) {
          const duplicate = await tx.query(
            'SELECT id FROM users WHERE phone = $1 AND id <> $2 LIMIT 1',
            [phone, req.platformUser.id],
          );
          if (duplicate.rows.length) throw httpError(409, 'That phone number is already in use.');
        }
        const updated = await tx.query(
          `UPDATE users SET full_name = $1, phone = $2, city = $3, bio = $4
           WHERE id = $5 RETURNING id`,
          [parsed.data.fullName, phone, parsed.data.city || null, parsed.data.bio || null, req.platformUser.id],
        );
        if (!updated.rows[0]) throw httpError(404, 'Account not found.');
        await writeAudit(tx, req, 'customer.settings_profile_updated', {
          fields: ['full_name', 'phone', 'city', 'bio'],
        });
      });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      if (error.code === '23505' && error.constraint === 'uq_users_phone') {
        return res.status(409).json({ error: 'That phone number is already in use.' });
      }
      throw error;
    }
    return res.json({
      success: true,
      data: {
        fullName: parsed.data.fullName,
        email: req.platformUser.email,
        phone,
        city: parsed.data.city,
        bio: parsed.data.bio,
      },
    });
  }));

  router.post('/settings/avatar', profilePhotoUploadParser(express), asyncHandler(async (req, res) => {
    const mimeType = req.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
    const validation = validateProfilePhoto(mimeType, req.body);
    if (!validation.valid) return res.status(400).json({ error: validation.error });

    const userId = req.platformUser.id;
    const previous = await normalizedDatabase.query(
      `SELECT profile_photo_object_key FROM users WHERE id = $1`,
      [userId],
    );
    const oldObjectKey = previous.rows[0]?.profile_photo_object_key || null;
    if (oldObjectKey && !storage) {
      return res.status(503).json({ error: 'Private profile photo storage is unavailable.' });
    }
    const objectKey = storage ? createR2ObjectKey('profile-photos', userId, mimeType) : null;
    if (storage) await storage.putObject({ key: objectKey, body: req.body, contentType: mimeType });
    try {
      await normalizedDatabase.inTransaction(async (tx) => {
        await tx.query(
          `UPDATE users
           SET profile_photo = $1, profile_photo_mime = $2,
               profile_photo_object_key = $3, profile_photo_sha256 = $4,
               profile_photo_url = NULL
           WHERE id = $5`,
          [storage ? null : req.body, mimeType, objectKey, sha256Hex(req.body), userId],
        );
        await writeAudit(tx, req, 'customer.settings_avatar_updated', {
          contentType: mimeType,
          size: req.body.length,
        });
      });
    } catch (error) {
      if (objectKey) {
        try {
          await storage.deleteObject({ key: objectKey });
        } catch (cleanupError) {
          console.error('Failed to remove a new customer profile photo after its database update failed.', cleanupError);
        }
      }
      throw error;
    }
    if (oldObjectKey) {
      try {
        await storage.deleteObject({ key: oldObjectKey });
      } catch (cleanupError) {
        console.error('Failed to remove a replaced customer profile photo from private storage.', cleanupError);
      }
    }
    return res.json({ success: true, message: 'Profile photo saved.' });
  }));

  router.delete('/settings/avatar', asyncHandler(async (req, res) => {
    const userId = req.platformUser.id;
    const previous = await normalizedDatabase.query(
      'SELECT profile_photo_object_key FROM users WHERE id = $1',
      [userId],
    );
    const oldObjectKey = previous.rows[0]?.profile_photo_object_key || null;
    if (oldObjectKey && !storage) {
      return res.status(503).json({ error: 'Private profile photo storage is unavailable.' });
    }
    await normalizedDatabase.inTransaction(async (tx) => {
      await tx.query(
        `UPDATE users SET profile_photo = NULL, profile_photo_mime = NULL,
                          profile_photo_object_key = NULL, profile_photo_sha256 = NULL,
                          profile_photo_url = NULL
         WHERE id = $1`,
        [userId],
      );
      await writeAudit(tx, req, 'customer.settings_avatar_removed', {});
    });
    if (oldObjectKey) {
      try {
        await storage.deleteObject({ key: oldObjectKey });
      } catch (error) {
        console.error('Failed to remove a deleted customer profile photo from private storage.', error);
        return res.status(503).json({ error: 'The photo was removed, but storage cleanup failed.' });
      }
    }
    return res.status(204).end();
  }));

  router.post('/settings/password', asyncHandler(async (req, res) => {
    const parsed = z.object({
      currentPassword: z.string().min(1).max(256),
      newPassword: z.string().min(1).max(128),
    }).strict().safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Enter your current password and a valid new password.' });
    }
    if (parsed.data.currentPassword === parsed.data.newPassword) {
      return res.status(400).json({ error: 'Choose a new password different from your current password.' });
    }
    const passwordSettings = await loadSystemSettings(normalizedDatabase, SYSTEM_PASSWORD_POLICY_KEYS);
    const passwordPolicyError = validateSystemPassword(parsed.data.newPassword, passwordSettings);
    if (passwordPolicyError) return res.status(400).json({ error: passwordPolicyError, field: 'newPassword' });

    try {
      await normalizedDatabase.inTransaction(async (tx) => {
        const account = await tx.query(
          'SELECT password_hash FROM users WHERE id = $1 FOR UPDATE',
          [req.platformUser.id],
        );
        if (!account.rows[0]?.password_hash
          || !await bcrypt.compare(parsed.data.currentPassword, account.rows[0].password_hash)) {
          throw httpError(400, 'The current password is incorrect.');
        }
        const passwordHash = await bcrypt.hash(parsed.data.newPassword, 12);
        await tx.query('UPDATE users SET password_hash = $1 WHERE id = $2', [
          passwordHash,
          req.platformUser.id,
        ]);
        await tx.query(
          'DELETE FROM user_sessions WHERE user_id = $1 AND token_hash <> $2',
          [req.platformUser.id, currentSessionHash(req)],
        );
        await writeAudit(tx, req, 'customer.settings_password_changed', {
          otherSessionsRevoked: true,
        }, 'critical');
      });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      throw error;
    }
    return res.json({ success: true, message: 'Password changed. Other sessions have been signed out.' });
  }));

  router.get('/settings/sessions', asyncHandler(async (req, res) => {
    const result = await normalizedDatabase.query(
      `SELECT id, token_hash, created_at, expires_at
       FROM user_sessions
       WHERE user_id = $1 AND expires_at > NOW()
       ORDER BY created_at DESC`,
      [req.platformUser.id],
    );
    const sessionHash = currentSessionHash(req);
    return res.json({
      success: true,
      data: result.rows.map((session) => ({
        id: String(session.id),
        createdAt: session.created_at,
        expiresAt: session.expires_at,
        current: session.token_hash === sessionHash,
        device: session.token_hash === sessionHash ? 'Current browser' : 'Signed-in browser',
      })),
    });
  }));

  router.delete('/settings/sessions', asyncHandler(async (req, res) => {
    const sessionHash = currentSessionHash(req);
    if (!sessionHash) return res.status(401).json({ error: 'Your current session could not be verified.' });
    await normalizedDatabase.inTransaction(async (tx) => {
      const revoked = await tx.query(
        'DELETE FROM user_sessions WHERE user_id = $1 AND token_hash <> $2 RETURNING id',
        [req.platformUser.id, sessionHash],
      );
      await writeAudit(tx, req, 'customer.settings_other_sessions_revoked', {
        revokedCount: revoked.rowCount ?? revoked.rows.length,
      }, 'warning');
    });
    return res.json({ success: true, message: 'Other sessions have been revoked.' });
  }));

  router.delete('/settings/sessions/:id', asyncHandler(async (req, res) => {
    const parsedId = z.string()
      .regex(/^[1-9]\d{0,18}$/)
      .refine((value) => BigInt(value) <= 9223372036854775807n)
      .safeParse(req.params.id);
    if (!parsedId.success) return res.status(400).json({ error: 'Session ID is invalid.' });
    const sessionHash = currentSessionHash(req);
    const result = await normalizedDatabase.inTransaction(async (tx) => {
      const revoked = await tx.query(
        `DELETE FROM user_sessions
         WHERE id = $1 AND user_id = $2 AND token_hash <> $3
         RETURNING id`,
        [parsedId.data, req.platformUser.id, sessionHash],
      );
      if (!revoked.rows[0]) return false;
      await writeAudit(tx, req, 'customer.settings_session_revoked', {
        sessionId: String(revoked.rows[0].id),
      }, 'warning');
      return true;
    });
    if (!result) return res.status(404).json({ error: 'Other active session not found.' });
    return res.json({ success: true, message: 'Session revoked.' });
  }));

  router.get('/settings/notifications', asyncHandler(async (req, res) => {
    const result = await normalizedDatabase.query(
      'SELECT notification_preferences FROM customer_settings WHERE user_id = $1',
      [req.platformUser.id],
    );
    const preferences = result.rows[0]?.notification_preferences || DEFAULT_NOTIFICATIONS;
    return res.json({
      success: true,
      data: {
        preferences,
        smsSupported: SMS_NOTIFICATIONS_SUPPORTED,
      },
    });
  }));

  router.put('/settings/notifications', asyncHandler(async (req, res) => {
    const parsed = parseNotificationsSchema().safeParse(req.body?.preferences);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Notification preferences are invalid.' });
    }
    if (!SMS_NOTIFICATIONS_SUPPORTED && CATEGORIES.some((category) => parsed.data[category].sms)) {
      return res.status(400).json({ error: 'SMS notifications are not configured for this platform.' });
    }
    await normalizedDatabase.inTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO customer_settings (user_id, notification_preferences)
         VALUES ($1, $2::jsonb)
         ON CONFLICT (user_id) DO UPDATE SET
           notification_preferences = EXCLUDED.notification_preferences,
           updated_at = CURRENT_TIMESTAMP`,
        [req.platformUser.id, JSON.stringify(parsed.data)],
      );
      await writeAudit(tx, req, 'customer.settings_notifications_updated', {
        categories: CATEGORIES,
      });
    });
    return res.json({ success: true, data: { preferences: parsed.data, smsSupported: SMS_NOTIFICATIONS_SUPPORTED } });
  }));

  router.get('/settings/preferences', asyncHandler(async (req, res) => {
    const [result, currencySetting] = await Promise.all([
      normalizedDatabase.query(
        `SELECT default_currency, date_format, timezone
         FROM customer_settings WHERE user_id = $1`,
        [req.platformUser.id],
      ),
      normalizedDatabase.query(
        `SELECT setting_value FROM system_settings WHERE setting_key = 'platform_currency'`,
      ),
    ]);
    const values = result.rows[0] || {};
    const platformCurrency = String(currencySetting.rows[0]?.setting_value || 'ETB').trim().toUpperCase();
    return res.json({
      success: true,
      data: {
        currency: values.default_currency || (SUPPORTED_CURRENCIES.includes(platformCurrency) ? platformCurrency : 'ETB'),
        dateFormat: values.date_format || 'MMM d, yyyy',
        timezone: values.timezone || 'Africa/Addis_Ababa',
      },
    });
  }));

  router.put('/settings/preferences', asyncHandler(async (req, res) => {
    const parsed = z.object({
      currency: z.enum(SUPPORTED_CURRENCIES),
      dateFormat: z.enum(SUPPORTED_DATE_FORMATS),
      timezone: z.string().trim().min(1).max(64).refine(parseTimezone, 'Choose a valid time zone.'),
    }).strict().safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Preferences are invalid.' });
    }
    await normalizedDatabase.inTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO customer_settings (user_id, default_currency, date_format, timezone)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id) DO UPDATE SET
           default_currency = EXCLUDED.default_currency,
           date_format = EXCLUDED.date_format,
           timezone = EXCLUDED.timezone,
           updated_at = CURRENT_TIMESTAMP`,
        [req.platformUser.id, parsed.data.currency, parsed.data.dateFormat, parsed.data.timezone],
      );
      await writeAudit(tx, req, 'customer.settings_preferences_updated', {
        currency: parsed.data.currency,
        dateFormat: parsed.data.dateFormat,
        timezone: parsed.data.timezone,
      });
    });
    return res.json({ success: true, data: parsed.data });
  }));

  router.delete('/account', asyncHandler(async (req, res) => {
    const parsed = z.object({ password: z.string().min(1).max(256) }).strict().safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'Re-enter your password to delete this account.' });
    const userId = req.platformUser.id;
    await normalizedDatabase.inTransaction(async (tx) => {
      const account = await tx.query(
        'SELECT password_hash FROM users WHERE id = $1 FOR UPDATE',
        [userId],
      );
      if (!account.rows[0]?.password_hash
        || !await bcrypt.compare(parsed.data.password, account.rows[0].password_hash)) {
        throw httpError(400, 'The password is incorrect or this account has no password sign-in.');
      }
      await tx.query(
        `UPDATE users SET status = 'suspended', deleted_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [userId],
      );
      await tx.query('DELETE FROM user_sessions WHERE user_id = $1', [userId]);
      await writeAudit(tx, req, 'customer.account_deletion_requested', {
        accountDisabled: true,
        retainedForFinancialAndAuditRecords: true,
      }, 'critical');
    });
    res.clearCookie('platform_session', getCookieOptions());
    return res.json({
      success: true,
      message: 'Your account has been disabled. Associated bookings and financial records are retained where required.',
    });
  }));

  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error?.type === 'entity.too.large') {
      return res.status(400).json({ error: 'Profile photos must be 5 MB or smaller.' });
    }
    return next(error);
  });
  return router;
}
