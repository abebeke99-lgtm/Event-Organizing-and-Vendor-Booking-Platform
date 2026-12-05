import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { normalizeDatabaseAdapter } from '../db.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requirePlatformUser } from '../middleware/requirePlatformUser.js';
import { createAuthRateLimiter } from '../middleware/authRateLimit.js';
import { phoneSchema } from '../lib/accountValidation.js';
import {
  loadSystemSettings,
  SYSTEM_PASSWORD_POLICY_KEYS,
  validateSystemPassword,
} from '../lib/systemSettings.js';
import {
  createPasswordResetOtp,
  hashPasswordResetOtp,
  verifyPasswordResetOtp,
} from '../lib/passwordResetOtp.js';
import { getPasswordResetEmailConfig } from '../lib/passwordResetEmail.js';
import {
  sendAdminEmailChangeNotice,
  sendAdminEmailChangeOtpEmail,
} from '../lib/emailChangeEmail.js';
import { hashToken } from '../lib/security.js';

const profileSchema = z.object({
  fullName: z.string().trim().min(2).max(160),
  phone: phoneSchema.default(''),
}).strict();

const emailChangeSchema = z.object({
  email: z.string().trim().email().max(254).transform((email) => email.toLowerCase()),
  currentPassword: z.string().min(1).max(256),
}).strict();

const emailChangeLimiter = createAuthRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  message: 'Too many email verification attempts. Try again later.',
});

function httpError(message, status) {
  return Object.assign(new Error(message), { status });
}

async function writeAudit(executor, { actorId, action, details, ip, severity = 'info' }) {
  await executor.query(
    `INSERT INTO audit_logs
      (actor_id, action, entity_type, entity_id, details, ip_address, outcome, severity)
     VALUES ($1, $2, 'user', $3, $4::jsonb, $5, 'success', $6)`,
    [actorId, action, String(actorId), JSON.stringify(details), ip || null, severity],
  );
}

export function createPostgresPlatformAccountRouter({ database }) {
  const normalizedDatabase = normalizeDatabaseAdapter(database);
  if (!normalizedDatabase || typeof normalizedDatabase.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }

  const router = Router();
  const requirePlatformAccount = [
    requirePlatformUser,
    (req, res, next) => {
      if (!['customer', 'provider'].includes(req.platformUser.role)) {
        return res.status(403).json({ error: 'Platform account access is required.' });
      }
      return next();
    },
  ];

  router.get('/profile', ...requirePlatformAccount, asyncHandler(async (req, res) => {
    const result = await normalizedDatabase.query(
      `SELECT id, full_name, email, phone, status, created_at
       FROM users WHERE id = $1`,
      [req.platformUser.id],
    );
    const account = result.rows[0];
    if (!account) return res.status(404).json({ error: 'Account not found.' });
    return res.json({
      data: {
        id: account.id,
        fullName: account.full_name,
        email: account.email,
        phone: account.phone,
        role: req.platformUser.role,
        status: account.status,
        createdAt: account.created_at,
      },
    });
  }));

  router.patch('/profile', ...requirePlatformAccount, asyncHandler(async (req, res) => {
    const parsed = profileSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Profile details are invalid.' });
    }

    const phone = parsed.data.phone || null;
    try {
      await normalizedDatabase.inTransaction(async (tx) => {
        if (req.platformUser.role === 'provider') {
          const vendor = await tx.query(
            'SELECT verification_status FROM vendor_profiles WHERE user_id = $1',
            [req.platformUser.id],
          );
          if (vendor.rows[0]?.verification_status === 'suspended') {
            throw httpError('Account profile changes are unavailable while this vendor account is suspended.', 403);
          }
        }
        if (phone) {
          const duplicate = await tx.query(
            'SELECT id FROM users WHERE phone = $1 AND id <> $2 LIMIT 1',
            [phone, req.platformUser.id],
          );
          if (duplicate.rows.length) throw httpError('That phone number is already in use.', 409);
        }
        const updated = await tx.query(
          'UPDATE users SET full_name = $1, phone = $2 WHERE id = $3 RETURNING id',
          [parsed.data.fullName, phone, req.platformUser.id],
        );
        if (!updated.rows[0]) throw httpError('Account not found.', 404);
        await writeAudit(tx, {
          actorId: req.platformUser.id,
          action: 'platform.account_profile_updated',
          details: { fields: ['full_name', 'phone'] },
          ip: req.ip,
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
      data: {
        fullName: parsed.data.fullName,
        email: req.platformUser.email,
        phone,
        role: req.platformUser.role,
      },
    });
  }));

  router.post('/profile/password', ...requirePlatformAccount, asyncHandler(async (req, res) => {
    const parsed = z.object({
      currentPassword: z.string().min(1).max(256),
      newPassword: z.string().min(1).max(128),
    }).strict().safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Use at least 8 characters with uppercase and lowercase letters, a number, and a special character.',
      });
    }
    if (parsed.data.currentPassword === parsed.data.newPassword) {
      return res.status(400).json({ error: 'Choose a new password different from your current password.' });
    }
    const passwordSettings = await loadSystemSettings(normalizedDatabase, SYSTEM_PASSWORD_POLICY_KEYS);
    const passwordPolicyError = validateSystemPassword(parsed.data.newPassword, passwordSettings);
    if (passwordPolicyError) return res.status(400).json({ error: passwordPolicyError, field: 'newPassword' });

    try {
      await normalizedDatabase.inTransaction(async (tx) => {
        if (req.platformUser.role === 'provider') {
          const vendor = await tx.query(
            'SELECT verification_status FROM vendor_profiles WHERE user_id = $1',
            [req.platformUser.id],
          );
          if (vendor.rows[0]?.verification_status === 'suspended') {
            throw httpError('Password changes are unavailable while this vendor account is suspended.', 403);
          }
        }
        const account = await tx.query(
          'SELECT password_hash FROM users WHERE id = $1 FOR UPDATE',
          [req.platformUser.id],
        );
        if (!account.rows[0] || !await bcrypt.compare(parsed.data.currentPassword, account.rows[0].password_hash)) {
          throw httpError('The current password is incorrect.', 400);
        }
        const passwordHash = await bcrypt.hash(parsed.data.newPassword, 12);
        await tx.query('UPDATE users SET password_hash = $1 WHERE id = $2', [
          passwordHash,
          req.platformUser.id,
        ]);
        await tx.query(
          'DELETE FROM user_sessions WHERE user_id = $1 AND token_hash <> $2',
          [req.platformUser.id, hashToken(req.cookies?.platform_session)],
        );
        await writeAudit(tx, {
          actorId: req.platformUser.id,
          action: 'platform.account_password_changed',
          details: { otherSessionsInvalidated: true },
          ip: req.ip,
          severity: 'critical',
        });
      });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      throw error;
    }
    return res.json({ message: 'Password changed. Other account sessions have been signed out.' });
  }));

  router.post('/email-change', ...requirePlatformAccount, emailChangeLimiter, asyncHandler(async (req, res) => {
    const parsed = emailChangeSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Provide a valid email address and your current password.' });
    }

    const services = req.app.locals.adminEmailChange || {};
    const emailConfigured = services.emailConfigured || (() => Boolean(getPasswordResetEmailConfig()));
    if (!emailConfigured()) {
      return res.status(503).json({ error: 'Email verification is temporarily unavailable.' });
    }

    const otp = (services.otpGenerator || createPasswordResetOtp)();
    const { hash: otpHash, salt: otpSalt } = await (services.otpHasher || hashPasswordResetOtp)(otp);
    let challengeId;
    let currentEmail;
    let fullName;

    try {
      await normalizedDatabase.inTransaction(async (tx) => {
        const accountResult = await tx.query(
          'SELECT id, full_name, email, password_hash FROM users WHERE id = $1 FOR UPDATE',
          [req.platformUser.id],
        );
        const account = accountResult.rows[0];
        if (!account || !await bcrypt.compare(parsed.data.currentPassword, account.password_hash)) {
          throw httpError('The current password is incorrect.', 400);
        }
        if (account.email.toLowerCase() === parsed.data.email) {
          throw httpError('Enter an email address different from your current address.', 400);
        }
        if (req.platformUser.role === 'provider') {
          const vendor = await tx.query(
            'SELECT verification_status FROM vendor_profiles WHERE user_id = $1',
            [req.platformUser.id],
          );
          if (vendor.rows[0]?.verification_status === 'suspended') {
            throw httpError('Email changes are unavailable while this vendor account is suspended.', 403);
          }
        }

        await tx.query(
          `DELETE FROM account_email_change_otp_challenges
           WHERE expires_at <= NOW() OR consumed_at IS NOT NULL`,
        );
        const existingEmail = await tx.query(
          'SELECT id FROM users WHERE LOWER(email) = LOWER($1) AND id <> $2 LIMIT 1',
          [parsed.data.email, req.platformUser.id],
        );
        if (existingEmail.rows[0]) {
          throw httpError('An account with this email already exists.', 409);
        }

        const currentChallenge = await tx.query(
          `SELECT last_sent_at > NOW() - INTERVAL '60 seconds' AS cooldown_active
           FROM account_email_change_otp_challenges WHERE user_id = $1 LIMIT 1 FOR UPDATE`,
          [req.platformUser.id],
        );
        if (currentChallenge.rows[0]?.cooldown_active) {
          throw httpError('A verification code was sent recently. Try again shortly.', 429);
        }
        await tx.query('DELETE FROM account_email_change_otp_challenges WHERE user_id = $1', [
          req.platformUser.id,
        ]);
        const created = await tx.query(
          `INSERT INTO account_email_change_otp_challenges
            (user_id, current_email, pending_email, otp_hash, otp_salt, expires_at,
             failed_attempts, consumed_at, last_sent_at)
           VALUES ($1, $2, $3, $4, $5, NOW() + INTERVAL '10 minutes', 0, NULL, NOW())
           RETURNING id`,
          [req.platformUser.id, account.email, parsed.data.email, otpHash, otpSalt],
        );
        challengeId = created.rows[0].id;
        currentEmail = account.email;
        fullName = account.full_name;
        await writeAudit(tx, {
          actorId: req.platformUser.id,
          action: 'platform.account_email_change_requested',
          details: { verification_sent: true },
          ip: req.ip,
        });
      });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      if (error.code === '23505') {
        return res.status(409).json({ error: 'An account or pending request already uses this email.' });
      }
      throw error;
    }

    try {
      await (services.emailSender || sendAdminEmailChangeOtpEmail)({
        email: parsed.data.email,
        name: fullName,
        otp,
      });
    } catch {
      try {
        await normalizedDatabase.query(
          'DELETE FROM account_email_change_otp_challenges WHERE id = $1 AND otp_hash = $2',
          [challengeId, otpHash],
        );
      } catch {
        console.error('Could not remove a failed platform account email-change challenge.');
      }
      return res.status(503).json({ error: 'The verification email could not be delivered. Try again later.' });
    }

    return res.status(202).json({ message: 'A verification code was sent to the new email address.' });
  }));

  router.post('/email-change/verify', ...requirePlatformAccount, emailChangeLimiter, asyncHandler(async (req, res) => {
    const parsed = z.object({ otp: z.string().regex(/^[0-9]{6}$/) }).strict().safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'Enter the six-digit verification code.' });

    const services = req.app.locals.adminEmailChange || {};
    const result = await normalizedDatabase.inTransaction(async (tx) => {
      const accountResult = await tx.query(
        'SELECT email FROM users WHERE id = $1 FOR UPDATE',
        [req.platformUser.id],
      );
      const account = accountResult.rows[0];
      const challengeResult = await tx.query(
        `SELECT id, current_email, pending_email, otp_hash, otp_salt, expires_at, failed_attempts,
                expires_at <= NOW() AS expired
         FROM account_email_change_otp_challenges WHERE user_id = $1 LIMIT 1 FOR UPDATE`,
        [req.platformUser.id],
      );
      const challenge = challengeResult.rows[0];
      if (!challenge) return { status: 400, error: 'No active email change verification was found.' };
      if (!account || account.email.toLowerCase() !== challenge.current_email.toLowerCase()) {
        await tx.query('DELETE FROM account_email_change_otp_challenges WHERE id = $1', [challenge.id]);
        return { status: 409, error: 'The account email changed. Request a new verification code.' };
      }
      if (challenge.expired || Number(challenge.failed_attempts) >= 5) {
        await tx.query('DELETE FROM account_email_change_otp_challenges WHERE id = $1', [challenge.id]);
        return { status: 400, error: 'The verification code expired or is no longer valid. Request a new code.' };
      }

      const valid = await (services.otpVerifier || verifyPasswordResetOtp)(
        parsed.data.otp,
        challenge.otp_hash,
        challenge.otp_salt,
      );
      if (!valid) {
        const attempts = Number(challenge.failed_attempts) + 1;
        if (attempts >= 5) {
          await tx.query('DELETE FROM account_email_change_otp_challenges WHERE id = $1', [challenge.id]);
          return { status: 400, error: 'The verification code is no longer valid. Request a new code.' };
        }
        await tx.query(
          'UPDATE account_email_change_otp_challenges SET failed_attempts = $1 WHERE id = $2',
          [attempts, challenge.id],
        );
        return { status: 400, error: 'The verification code is incorrect.' };
      }

      if (req.platformUser.role === 'provider') {
        const vendor = await tx.query(
          'SELECT verification_status FROM vendor_profiles WHERE user_id = $1',
          [req.platformUser.id],
        );
        if (vendor.rows[0]?.verification_status === 'suspended') {
          await tx.query('DELETE FROM account_email_change_otp_challenges WHERE id = $1', [challenge.id]);
          return { status: 403, error: 'Email changes are unavailable while this vendor account is suspended.' };
        }
      }

      await tx.query('SAVEPOINT platform_account_email_update');
      try {
        await tx.query('UPDATE users SET email = $1 WHERE id = $2', [
          challenge.pending_email,
          req.platformUser.id,
        ]);
      } catch (error) {
        if (error.code !== '23505') throw error;
        await tx.query('ROLLBACK TO SAVEPOINT platform_account_email_update');
        await tx.query('RELEASE SAVEPOINT platform_account_email_update');
        await tx.query('DELETE FROM account_email_change_otp_challenges WHERE id = $1', [challenge.id]);
        return { status: 409, error: 'An account with this email already exists.' };
      }
      await tx.query('RELEASE SAVEPOINT platform_account_email_update');
      await tx.query('DELETE FROM account_email_change_otp_challenges WHERE id = $1', [challenge.id]);
      await tx.query(
        'DELETE FROM user_sessions WHERE user_id = $1 AND token_hash <> $2',
        [req.platformUser.id, hashToken(req.cookies?.platform_session)],
      );
      await writeAudit(tx, {
        actorId: req.platformUser.id,
        action: 'platform.account_email_changed',
        details: { sessions_revoked: true },
        ip: req.ip,
        severity: 'critical',
      });
      return {
        email: challenge.pending_email,
        previousEmail: challenge.current_email,
        fullName: req.platformUser.full_name,
      };
    });

    if (result.status) return res.status(result.status).json({ error: result.error });
    const noticeSender = services.noticeSender || sendAdminEmailChangeNotice;
    try {
      await noticeSender({ email: result.previousEmail, name: result.fullName });
    } catch {
      console.error('Platform account email-change notification could not be delivered.');
    }
    return res.json({
      data: { email: result.email },
      message: 'Email address updated. Other active sessions have been signed out.',
    });
  }));

  return router;
}
