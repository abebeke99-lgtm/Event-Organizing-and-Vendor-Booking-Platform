import { createRemoteJWKSet, decodeJwt, jwtVerify } from 'jose';
import { normalizeEmail } from './authFlow.js';

const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const GOOGLE_JWKS = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
const OAUTH_TIMEOUT_MS = 10_000;
const microsoftJwks = new Map();
const MICROSOFT_TENANT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MICROSOFT_CONSUMER_TENANT_ID = '9188040d-6c67-4c5b-b112-36a304b66dad';

function isMicrosoftTenantPolicy(value) {
  return ['common', 'organizations', 'consumers'].includes(value)
    || MICROSOFT_TENANT_ID_PATTERN.test(value || '');
}

function isTenantAllowed(policy, tenantId) {
  if (policy === 'common') return true;
  if (policy === 'organizations') return tenantId !== MICROSOFT_CONSUMER_TENANT_ID;
  if (policy === 'consumers') return tenantId === MICROSOFT_CONSUMER_TENANT_ID;
  return policy === tenantId;
}

function getMicrosoftTenantId(token) {
  let claims;
  try {
    claims = decodeJwt(token);
  } catch {
    throw new OAuthProviderError('invalid_identity');
  }
  const tenantId = typeof claims.tid === 'string' ? claims.tid.toLowerCase() : '';
  if (!MICROSOFT_TENANT_ID_PATTERN.test(tenantId)) {
    throw new OAuthProviderError('invalid_identity');
  }
  return tenantId;
}

export class OAuthProviderError extends Error {
  constructor(code) {
    super(code);
    this.name = 'OAuthProviderError';
    this.code = code;
  }
}

function configuredUrl(value, { production, callback = false } = {}) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol)
      || url.username
      || url.password
      || url.hash
      || (production && url.protocol !== 'https:')
      || (callback && url.search)) return null;
    return url;
  } catch {
    return null;
  }
}

function configuredCallback(environment, provider, callbackPath) {
  const callbackUrl = configuredUrl(environment[`${provider.toUpperCase()}_CALLBACK_URL`], {
    production: environment.NODE_ENV === 'production',
    callback: true,
  });
  if (!callbackUrl) return null;
  const expectedPath = typeof callbackPath === 'function'
    ? callbackPath(provider)
    : callbackPath;
  const allowedPaths = expectedPath
    ? [expectedPath]
    : [`/api/platform/oauth/${provider}/callback`, `/api/auth/${provider}/callback`];
  return allowedPaths.includes(callbackUrl.pathname) ? callbackUrl : null;
}

function configuredFrontendUrl(environment) {
  const candidates = [
    environment.CLIENT_URL,
    environment.FRONTEND_URL,
    ...(typeof environment.WEB_ORIGIN === 'string' ? environment.WEB_ORIGIN.split(',') : []),
  ];
  return candidates
    .map((candidate) => configuredUrl(candidate, { production: environment.NODE_ENV === 'production' }))
    .find(Boolean) || null;
}

function hasRegistrationTicketSecret(environment) {
  return typeof environment.JWT_SECRET === 'string' && environment.JWT_SECRET.trim().length >= 32;
}

function readProviderConfig(provider, environment = process.env, callbackPath) {
  if (provider === 'google') {
    const callbackUrl = configuredCallback(environment, provider, callbackPath);
    if (environment.GOOGLE_OAUTH_ENABLED !== 'true'
      || !hasRegistrationTicketSecret(environment)
      || !environment.GOOGLE_CLIENT_ID?.trim()
      || !environment.GOOGLE_CLIENT_SECRET?.trim()
      || !callbackUrl) return null;
    return {
      clientId: environment.GOOGLE_CLIENT_ID.trim(),
      clientSecret: environment.GOOGLE_CLIENT_SECRET.trim(),
      callbackUrl: callbackUrl.href,
    };
  }

  if (provider === 'microsoft') {
    const callbackUrl = configuredCallback(environment, provider, callbackPath);
    const tenantId = environment.MICROSOFT_TENANT_ID?.trim().toLowerCase();
    if (environment.MICROSOFT_OAUTH_ENABLED !== 'true'
      || !hasRegistrationTicketSecret(environment)
      || !environment.MICROSOFT_CLIENT_ID?.trim()
      || !environment.MICROSOFT_CLIENT_SECRET?.trim()
      || !isMicrosoftTenantPolicy(tenantId)
      || !callbackUrl) return null;
    return {
      clientId: environment.MICROSOFT_CLIENT_ID.trim(),
      clientSecret: environment.MICROSOFT_CLIENT_SECRET.trim(),
      tenantId,
      callbackUrl: callbackUrl.href,
    };
  }

  return null;
}

function frontendOrigin(environment = process.env) {
  const url = configuredFrontendUrl(environment);
  if (!url) throw new OAuthProviderError('frontend_unavailable');
  return url.origin;
}

function requireResponse(response) {
  if (!response.ok) throw new OAuthProviderError('provider_unavailable');
  return response.json().catch(() => {
    throw new OAuthProviderError('provider_unavailable');
  });
}

async function postForm(fetchImpl, endpoint, values) {
  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams(values),
      signal: AbortSignal.timeout(OAUTH_TIMEOUT_MS),
    });
  } catch {
    throw new OAuthProviderError('provider_unavailable');
  }
  return requireResponse(response);
}

function identity({ provider, subject, email, emailVerified, name, picture }) {
  if (typeof subject !== 'string' || !subject.trim() || subject.length > 255) {
    throw new OAuthProviderError('invalid_identity');
  }
  const normalizedEmail = typeof email === 'string' && email.trim()
    ? normalizeEmail(email)
    : null;
  if (normalizedEmail && (normalizedEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail))) {
    throw new OAuthProviderError('invalid_identity');
  }
  const avatarUrl = typeof picture === 'string' && /^https?:\/\//i.test(picture.trim())
    ? picture.trim().slice(0, 2048)
    : null;
  return {
    provider,
    subject: subject.trim(),
    email: normalizedEmail,
    emailVerified: emailVerified === true,
    name: typeof name === 'string' ? name.trim().slice(0, 160) : '',
    avatarUrl,
  };
}

export function createOAuthProviderService({
  environment = process.env,
  fetchImpl = globalThis.fetch,
  verifyJwt = jwtVerify,
  callbackPath,
} = {}) {
  function getProviderStatuses() {
    return ['google', 'microsoft'].map((id) => {
      const configured = Boolean(readProviderConfig(id, environment, callbackPath) && configuredFrontendUrl(environment));
      return { id, configured, status: configured ? 'configured' : 'not_configured' };
    });
  }

  function getEnabledProviders() {
    return getProviderStatuses()
      .filter((provider) => provider.configured)
      .map((provider) => provider.id);
  }

  function getFrontendUrl(path, query = {}) {
    const url = new URL(path, frontendOrigin(environment));
    for (const [key, value] of Object.entries(query)) {
      if (typeof value === 'string') url.searchParams.set(key, value);
    }
    return url.href;
  }

  function createAuthorizationUrl(provider, { state, nonce, codeChallenge }) {
    const config = readProviderConfig(provider, environment, callbackPath);
    if (!config) throw new OAuthProviderError('provider_not_configured');

    let url;
    if (provider === 'google') {
      url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.search = new URLSearchParams({
        client_id: config.clientId,
        redirect_uri: config.callbackUrl,
        response_type: 'code',
        scope: 'openid email profile',
        state,
        nonce,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
      }).toString();
    } else {
      url = new URL(`https://login.microsoftonline.com/${config.tenantId}/oauth2/v2.0/authorize`);
      url.search = new URLSearchParams({
        client_id: config.clientId,
        redirect_uri: config.callbackUrl,
        response_type: 'code',
        response_mode: 'query',
        scope: 'openid email profile',
        state,
        nonce,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
      }).toString();
    }
    return url.href;
  }

  async function exchangeAuthorizationCode(provider, {
    code,
    codeVerifier,
    nonce,
  }) {
    const config = readProviderConfig(provider, environment, callbackPath);
    if (!config) throw new OAuthProviderError('provider_unavailable');

    if (provider === 'google') {
      const tokens = await postForm(fetchImpl, 'https://oauth2.googleapis.com/token', {
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: config.callbackUrl,
        grant_type: 'authorization_code',
        code_verifier: codeVerifier,
      });
      if (typeof tokens.id_token !== 'string') throw new OAuthProviderError('invalid_identity');
      let payload;
      try {
        ({ payload } = await verifyJwt(tokens.id_token, GOOGLE_JWKS, {
          issuer: GOOGLE_ISSUERS,
          audience: config.clientId,
          algorithms: ['RS256'],
          clockTolerance: 5,
        }));
      } catch {
        throw new OAuthProviderError('invalid_identity');
      }
      if (payload.nonce !== nonce) throw new OAuthProviderError('invalid_identity');
      return identity({
        provider,
        subject: payload.sub,
        email: payload.email,
        emailVerified: payload.email_verified === true,
        name: payload.name,
        picture: payload.picture,
      });
    }

    if (provider === 'microsoft') {
      const tokens = await postForm(fetchImpl,
        `https://login.microsoftonline.com/${config.tenantId}/oauth2/v2.0/token`,
        {
          client_id: config.clientId,
          client_secret: config.clientSecret,
          redirect_uri: config.callbackUrl,
          grant_type: 'authorization_code',
          code,
          code_verifier: codeVerifier,
          scope: 'openid email profile',
        });
      if (typeof tokens.id_token !== 'string') throw new OAuthProviderError('invalid_identity');
        const tokenTenantId = getMicrosoftTenantId(tokens.id_token);
        if (!isTenantAllowed(config.tenantId, tokenTenantId)) {
          throw new OAuthProviderError('invalid_identity');
        }
      let payload;
      try {
        const keys = microsoftJwks.get(config.tenantId) || createRemoteJWKSet(
          new URL(`https://login.microsoftonline.com/${config.tenantId}/discovery/v2.0/keys`),
        );
        microsoftJwks.set(config.tenantId, keys);
        ({ payload } = await verifyJwt(tokens.id_token, keys, {
            issuer: `https://login.microsoftonline.com/${tokenTenantId}/v2.0`,
          audience: config.clientId,
          algorithms: ['RS256'],
          clockTolerance: 5,
        }));
      } catch {
        throw new OAuthProviderError('invalid_identity');
      }
      if (payload.nonce !== nonce
        || typeof payload.tid !== 'string'
        || payload.tid.toLowerCase() !== tokenTenantId
        || !isTenantAllowed(config.tenantId, tokenTenantId)) {
        throw new OAuthProviderError('invalid_identity');
      }
      const verifiedEmail = payload.email_verified === true;
      return identity({
        provider,
        subject: payload.sub,
        email: verifiedEmail ? payload.email : null,
        emailVerified: verifiedEmail,
        name: payload.name,
        picture: payload.picture,
      });
    }
    throw new OAuthProviderError('provider_unavailable');
  }

  return {
    getEnabledProviders,
    getProviderStatuses,
    createAuthorizationUrl,
    exchangeAuthorizationCode,
    getFrontendUrl,
  };
}
