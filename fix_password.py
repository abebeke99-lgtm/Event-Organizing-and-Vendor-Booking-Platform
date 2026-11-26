#!/usr/bin/env python3
import re

with open('C:/Users/user/Videos/EventHub_Project/Event-Organizing-and-Vendor-Booking-Platform/backend/src/routes/postgresAuth.js', 'r', encoding='utf8') as f:
    content = f.read()

# Find the pattern and insert the new route between the forgot route end and verify-otp start
# The pattern is: the closing of the forgot route and the start of verify-otp
pattern = r"(\);\\n\\n    router\\.post\\(/account/password/verify-otp,)"
replacement = r"""});
    }

    router.post('/password-recovery',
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
              'SELECT id, full_name, email, status, preferred_language
               FROM users WHERE LOWER(email) = $1 LIMIT 1 FOR UPDATE',
              [parsed.data.email],
            );
            const user = found.rows[0];
            const userId = user?.id ?? 0;
            const accountCanReceiveEmail = user?.status === 'active';
            const cooldown = await tx.query(
              'SELECT id FROM password_reset_otps
               WHERE user_id = $1 AND created_at > NOW() - INTERVAL \'60 seconds'
               ORDER BY created_at DESC LIMIT 1',
              [userId],
            );
            await tx.query(
              'UPDATE password_reset_otps SET used_at = NOW()
               WHERE user_id = $1 AND used_at IS NULL
                AND NOT EXISTS (
                  SELECT 1 FROM password_reset_otps
                  WHERE user_id = $1 AND created_at > NOW() - INTERVAL \'60 seconds'
                )',
              [userId],
            );
            await tx.query(
              'UPDATE password_reset_sessions SET used_at = NOW()
               WHERE user_id = $1 AND used_at IS NULL
                AND NOT EXISTS (
                  SELECT 1 FROM password_reset_otps
                  WHERE user_id = $1 AND created_at > NOW() - INTERVAL \'60 seconds'
                )',
              [userId],
            );
            await tx.query(
              'UPDATE password_reset_otp_challenges
               SET consumed_at = NOW(), reset_token_used_at = NOW()
               WHERE user_id = $1
                AND NOT EXISTS (
                  SELECT 1 FROM password_reset_otps
                  WHERE user_id = $1 AND created_at > NOW() - INTERVAL \'60 seconds'
                )',
              [userId],
            );
            const code = createPasswordResetCode();
            const inserted = await tx.query(
              'INSERT INTO password_reset_otps
                 (user_id, otp_hash, expires_at, ip, user_agent)
                SELECT $1::bigint, $2, NOW() + ($3 * INTERVAL \'1 minute\'), $4, $5
                WHERE $1::bigint <> 0
                  AND EXISTS (SELECT 1 FROM users WHERE id = $1::bigint AND status = \'active\')
                  AND NOT EXISTS (
                    SELECT 1 FROM password_reset_otps
                    WHERE user_id = $1::bigint AND created_at > NOW() - INTERVAL \'60 seconds'
                  )
                RETURNING id',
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

    router.post('/account/password/verify-otp,';"

match = re.search(pattern, content)
if match:
    content = content.replace(match.group(1), replacement)
    with open('C:/Users/user/Videos/EventHub_Project/Event-Organizing-and-Vendor-Booking-Platform/backend/src/routes/postgresAuth.js', 'w', encoding='utf8') as f:
        f.write(content)
    print('File updated successfully - password-recovery route added')
else:
    print('Pattern not found, trying alternative')
    # Try simpler approach - just find line numbers
    lines = content.split('\n')
    for i, line in enumerate(lines):
        if 'router.post(\'/account/password/verify-otp\',' in line:
            print(f'Found at line {i+1}')
            # Show context
            for j in range(max(0,i-2), min(len(lines), i+3)):
                print(f'{j+1}: {lines[j][:100]}')
            break