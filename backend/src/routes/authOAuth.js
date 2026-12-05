import { Router } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { hashToken, normalizeEmail } from '../lib/authFlow.js';
import { getCookieOptions } from '../lib/cookieOptions.js';
import {
  REMEMBERED_SESSION_LIFETIME_MS,
  SESSION_LIFETIME_MS,
  setSessionCookie,
} from '../lib/sessionCookie.js';
import { signAuthToken, verifyAuthToken } from '../lib/jwt.js';
import { createAuthRateLimiter } from '../middleware/authRateLimit.js';
import { OAuthProviderError, createOAuthProviderService } from '../lib/oauthProviders.js';
import { normalizeDatabaseAdapter } from '../db.js';
import { getMainRoleName } from '../lib/rbac.js';

const stateLifetimeMs = 10 * 60 * 1000;
const supportedProviders = new Set(['google', 'microsoft']);
const browserCookieName = 'auth_oauth_browser';
const browserCookiePath = '/api/auth';

function authCallbackPath(provider) {
  return `/api/auth/${provider}/callback`;
}

function authEnvironment(environment = process.env) {
  const next = { ...environment };
  for (const provider of supportedProviders) {
    const name = `${provider.toUpperCase()}_CALLBACK_URL`;
    const authName = `${provider.toUpperCase()}_AUTH_CALLBACK_URL`;
    if (environment[authName]?.trim()) next[name] = environment[authName];
  }
  return next;
}

const providerService = createOAuthProviderService({
  environment: authEnvironment(),
  callbackPath: authCallbackPath,
});

function query(database, sql, values = []) {
  return database.query(sql, values);
}

function randomToken(bytes = 32) {
  return randomBytes(bytes).toString('base64url');
}

function hash(value) {
  return createHash('sha256').update(value).digest('hex');
}

async function withTransaction(database, work) {
  if (typeof database?.inTransaction === 'function') {
    return database.inTransaction(work);
  }
  if (typeof database?.connect === 'function') {
    const client = await database.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // preserve the original failure signal.
      }
      throw error;
    } finally {
      if (typeof client.release === 'function') client.release();
    }
  }
  throw new TypeError('A PostgreSQL database adapter is required for OAuth.');
}

function clearBrowserCookie(res) {
  res.clearCookie(browserCookieName, getCookieOptions({
    path: browserCookiePath,
    sameSite: 'lax',
  }));
}

function oauthErrorRedirect(oauthService, provider, code) {
  return oauthService.getFrontendUrl('/login', {
    oauth: 'error',
    reason: code,
    provider,
  });
}

async function getPrimaryRole(executor, userId) {
  const result = await executor.query(
    `SELECT u.id, u.full_name, u.email, u.status, u.email_verified,
            CASE
              WHEN r.is_admin = TRUE OR r.is_super_admin = TRUE OR r.main_role = 'admin'
                OR LOWER(TRIM(r.name)) IN ('admin', 'administrator', 'super administrator', 'super_admin', 'super-admin')
                THEN 'admin'
              WHEN r.main_role = 'provider'
                OR LOWER(TRIM(r.name)) IN ('organizer', 'event organizer', 'event_organizer', 'event-organizer', 'vendor', 'provider')
                THEN 'provider'
              WHEN r.main_role = 'customer'
                OR LOWER(TRIM(r.name)) IN ('customer', 'visitor', 'guest')
                THEN 'customer'
              ELSE LOWER(TRIM(r.name))
            END AS role,
            r.is_active AS role_is_active
     FROM users u
     JOIN user_roles ur ON ur.user_id = u.id
     JOIN roles r ON r.id = ur.role_id
     WHERE u.id = $1
     ORDER BY r.is_active DESC,
       CASE WHEN r.is_admin = TRUE OR r.is_super_admin = TRUE OR r.main_role = 'admin'
                 OR LOWER(TRIM(r.name)) IN ('admin', 'administrator', 'super administrator', 'super_admin', 'super-admin') THEN 1
            WHEN r.main_role = 'provider'
                 OR LOWER(TRIM(r.name)) IN ('provider', 'organizer', 'event organizer', 'event_organizer', 'event-organizer', 'vendor') THEN 2
            WHEN r.main_role = 'customer'
                 OR LOWER(TRIM(r.name)) IN ('customer', 'visitor', 'guest') THEN 3 ELSE 4 END
     LIMIT 1`,
    [userId],
  );
  const user = result.rows[0];
  if (!user || user.status !== 'active' || !user.role_is_active) return null;
  const role = getMainRoleName(user.role);
  if (!role) return null;
  return { ...user, role };
}

async function createSession(executor, userId, rememberMe = false) {
  const token = randomToken(32);
  const lifetimeMs = rememberMe ? REMEMBERED_SESSION_LIFETIME_MS : SESSION_LIFETIME_MS;
  await executor.query(
    `INSERT INTO user_sessions (token_hash, user_id, expires_at)
     VALUES ($1, $2, NOW() + ($3::double precision * INTERVAL '1 millisecond'))`,
    [hashToken(token), userId, lifetimeMs],
  );
  return token;
}

async function linkIdentity(executor, userId, identity) {
  await executor.query(
    `INSERT INTO oauth_identities
       (user_id, provider, provider_subject, provider_email, email_verified)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (provider, provider_subject) DO UPDATE
       SET provider_email = EXCLUDED.provider_email,
           email_verified = EXCLUDED.email_verified,
           updated_at = NOW()`,
    [userId, identity.provider, identity.subject, identity.email, identity.emailVerified],
  );
  await executor.query(
    `UPDATE users
     SET provider = $2,
         provider_id = $3,
         avatar_url = COALESCE($4, avatar_url),
         updated_at = NOW()
     WHERE id = $1`,
    [userId, identity.provider, identity.subject, identity.avatarUrl],
  );
}

async function findOrCreateUser(executor, identity) {
  const linked = await executor.query(
    `SELECT u.id
     FROM oauth_identities oi
     JOIN users u ON u.id = oi.user_id
     WHERE oi.provider = $1 AND oi.provider_subject = $2
     FOR UPDATE OF oi`,
    [identity.provider, identity.subject],
  );
  if (linked.rows[0]) {
    const user = await getPrimaryRole(executor, linked.rows[0].id);
    if (!user) throw new OAuthProviderError('account_unavailable');
    await linkIdentity(executor, user.id, identity);
    return user;
  }

  if (identity.email) {
    const collision = await executor.query(
      'SELECT id FROM users WHERE LOWER(email) = $1 LIMIT 1 FOR UPDATE',
      [normalizeEmail(identity.email)],
    );
    if (collision.rows[0]) {
      const user = await getPrimaryRole(executor, collision.rows[0].id);
      if (!user) throw new OAuthProviderError('account_unavailable');
      if (user.email_verified !== true) {
        await executor.query('UPDATE users SET email_verified = TRUE WHERE id = $1', [user.id]);
      }
      await linkIdentity(executor, user.id, identity);
      return { ...user, email_verified: true };
    }
  }

  if (!identity.email || !identity.emailVerified) {
    throw new OAuthProviderError('email_verification_required');
  }

  const role = await executor.query(
    `SELECT id FROM roles
     WHERE LOWER(name) = 'customer' AND is_active = TRUE AND is_admin = FALSE
     LIMIT 1`,
  );
  if (!role.rows[0]) throw new OAuthProviderError('account_unavailable');

  const fullName = identity.name?.trim() || identity.email.split('@')[0];
  const inserted = await executor.query(
    `INSERT INTO users
       (full_name, email, password_hash, status, email_verified,
        preferred_language, provider, provider_id, avatar_url, terms_accepted_at)
     VALUES ($1, $2, NULL, 'active', TRUE, 'en', $3, $4, $5, CURRENT_TIMESTAMP)
     RETURNING id`,
    [fullName, normalizeEmail(identity.email), identity.provider, identity.subject, identity.avatarUrl],
  );
  const userId = inserted.rows[0].id;
  await executor.query(
    'INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)',
    [userId, role.rows[0].id],
  );
  await linkIdentity(executor, userId, identity);
  const user = await getPrimaryRole(executor, userId);
  if (!user) throw new OAuthProviderError('account_unavailable');
  return user;
}

async function completeLogin(database, req, identity, rememberMe, oauthService) {
  return withTransaction(database, async (tx) => {
    const user = await findOrCreateUser(tx, identity);
    await tx.query('UPDATE users SET last_login_at = NOW() WHERE id = $1', [user.id]);
    const sessionToken = await createSession(tx, user.id, rememberMe);
    await tx.query(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details, ip_address)
       VALUES ($1, 'auth.oauth_login', 'user', $1, $2::jsonb, $3)`,
      [user.id, JSON.stringify({ provider: identity.provider, role: user.role, flow: 'jwt' }), req.ip || null],
    );
    const token = await signAuthToken({
      sub: user.id,
      email: user.email,
      role: user.role,
      name: user.full_name,
    });
    return { user, sessionToken, token, redirect: oauthService.getFrontendUrl('/auth/callback', { token }) };
  });
}

export function createAuthOAuthRouter({
  database,
  oauthService = providerService,
} = {}) {
  const normalizedDatabase = normalizeDatabaseAdapter(database);
  if (!normalizedDatabase || typeof normalizedDatabase.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required for OAuth.');
  }
  const router = Router();
  const oauthLimiter = createAuthRateLimiter({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    message: 'Too many social sign-in attempts. Please try again later.',
  });

  router.get('/providers', (_req, res) => {
    const providers = oauthService.getProviderStatuses();
    res.set('Cache-Control', 'no-store');
    return res.json({
      providers,
      configured: Object.fromEntries(providers.map((provider) => [provider.id, provider.configured])),
    });
  });

  function startHandler(provider) {
    return async (req, res, next) => {
      try {
        const status = oauthService.getProviderStatuses().find((entry) => entry.id === provider);
        if (!status?.configured) throw new OAuthProviderError('provider_not_configured');

        const rememberMe = req.query.rememberMe === 'true';
        const browserToken = req.cookies?.[browserCookieName] || randomToken();
        const stateToken = randomToken();
        const nonce = randomToken();
        const codeVerifier = randomToken(48);
        const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
        const authorizationUrl = oauthService.createAuthorizationUrl(provider, {
          state: stateToken,
          nonce,
          codeChallenge,
        });
        await query(
          normalizedDatabase,
          `INSERT INTO oauth_login_states
             (state_hash, browser_hash, provider, intent, user_id, nonce, code_verifier,
              remember_me, registration_role, expires_at)
           VALUES ($1, $2, $3, 'login', NULL, $4, $5, $6, NULL, $7)`,
          [
            hash(stateToken),
            hash(browserToken),
            provider,
            nonce,
            codeVerifier,
            rememberMe,
            new Date(Date.now() + stateLifetimeMs),
          ],
        );
        res.cookie(browserCookieName, browserToken, getCookieOptions({
          maxAge: stateLifetimeMs,
          path: browserCookiePath,
          sameSite: 'lax',
        }));
        return res.redirect(302, authorizationUrl);
      } catch (error) {
        if (error instanceof OAuthProviderError) {
          return res.redirect(302, oauthErrorRedirect(oauthService, provider, error.code));
        }
        return next(error);
      }
    };
  }

  function callbackHandler(provider) {
    return async (req, res, next) => {
      try {
        const stateToken = typeof req.query.state === 'string' ? req.query.state : '';
        const browserToken = req.cookies?.[browserCookieName] || '';
        if (!stateToken || !browserToken) throw new OAuthProviderError('invalid_state');

        const consumed = await query(
          normalizedDatabase,
          `DELETE FROM oauth_login_states
           WHERE state_hash = $1 AND browser_hash = $2 AND expires_at > NOW()
           RETURNING provider, intent, user_id, nonce, code_verifier, remember_me`,
          [hash(stateToken), hash(browserToken)],
        );
        const state = consumed.rows[0];
        if (!state) throw new OAuthProviderError('invalid_state');
        if (state.provider !== provider || state.intent !== 'login') {
          throw new OAuthProviderError('invalid_state');
        }
        if (req.query.error) throw new OAuthProviderError('cancelled');

        const code = typeof req.query.code === 'string' ? req.query.code : '';
        if (!code || code.length > 4096) throw new OAuthProviderError('invalid_identity');
        const identity = await oauthService.exchangeAuthorizationCode(provider, {
          code,
          codeVerifier: state.code_verifier,
          nonce: state.nonce,
        });
        const result = await completeLogin(
          normalizedDatabase,
          req,
          identity,
          state.remember_me === true,
          oauthService,
        );
        setSessionCookie(res, result.sessionToken, state.remember_me === true);
        clearBrowserCookie(res);
        return res.redirect(302, result.redirect);
      } catch (error) {
        clearBrowserCookie(res);
        if (error instanceof OAuthProviderError) {
          return res.redirect(302, oauthErrorRedirect(oauthService, provider, error.code));
        }
        if (error.code === '23505') {
          return res.redirect(302, oauthErrorRedirect(oauthService, provider, 'account_conflict'));
        }
        return next(error);
      }
    };
  }

  router.get('/google', oauthLimiter, startHandler('google'));
  router.get('/microsoft', oauthLimiter, startHandler('microsoft'));
  router.get('/google/callback', oauthLimiter, callbackHandler('google'));
  router.get('/microsoft/callback', oauthLimiter, callbackHandler('microsoft'));

  router.get('/session', oauthLimiter, async (req, res) => {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) return res.status(401).json({ error: 'Authentication required.' });
    try {
      const payload = await verifyAuthToken(token);
      const user = await getPrimaryRole(normalizedDatabase, payload.sub);
      if (!user) return res.status(401).json({ error: 'The account is not available.' });
      return res.json({
        user: {
          id: user.id,
          name: user.full_name,
          email: user.email,
          role: user.role,
        },
      });
    } catch {
      return res.status(401).json({ error: 'Invalid or expired sign-in token.' });
    }
  });

  return router;
}
