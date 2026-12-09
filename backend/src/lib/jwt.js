import { SignJWT, jwtVerify } from 'jose';

const ALGORITHM = 'HS256';
const ISSUER = 'eventhub';
const AUDIENCE = 'eventhub-web';

export function getJwtSecret(environment = process.env) {
  const secret = environment.JWT_SECRET?.trim();
  if (!secret) {
    throw new Error('JWT_SECRET is required for OAuth sign-in.');
  }
  if (secret.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters long.');
  }
  return new TextEncoder().encode(secret);
}

export async function signAuthToken(
  { sub, email, role, name },
  { expiresIn = process.env.JWT_EXPIRES_IN?.trim() || '7d', environment = process.env } = {},
) {
  if (sub === undefined || sub === null || String(sub).trim() === '') {
    throw new Error('A subject is required to sign an auth token.');
  }
  return new SignJWT({
    email: typeof email === 'string' ? email : undefined,
    role: typeof role === 'string' ? role : undefined,
    name: typeof name === 'string' ? name : undefined,
  })
    .setProtectedHeader({ alg: ALGORITHM, typ: 'JWT' })
    .setSubject(String(sub))
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(getJwtSecret(environment));
}

export async function signOAuthRegistrationToken(
  identity,
  { expiresIn = '10m', environment = process.env } = {},
) {
  if (!['google', 'microsoft'].includes(identity?.provider)
    || typeof identity.subject !== 'string'
    || !identity.subject.trim()
    || typeof identity.email !== 'string'
    || identity.emailVerified !== true) {
    throw new Error('A verified OAuth identity is required for registration.');
  }
  return new SignJWT({
    purpose: 'oauth_registration',
    provider: identity.provider,
    email: identity.email.trim().toLowerCase(),
    email_verified: true,
    name: typeof identity.name === 'string' ? identity.name : '',
    picture: typeof identity.avatarUrl === 'string' ? identity.avatarUrl : undefined,
  })
    .setProtectedHeader({ alg: ALGORITHM, typ: 'JWT' })
    .setSubject(identity.subject.trim())
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(getJwtSecret(environment));
}

export async function verifyOAuthRegistrationToken(token, { environment = process.env } = {}) {
  if (typeof token !== 'string' || !token.trim()) {
    throw new Error('An OAuth registration ticket is required.');
  }
  const { payload } = await jwtVerify(token, getJwtSecret(environment), {
    algorithms: [ALGORITHM],
    issuer: ISSUER,
    audience: AUDIENCE,
  });
  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  if (payload.purpose !== 'oauth_registration'
    || !['google', 'microsoft'].includes(payload.provider)
    || typeof payload.sub !== 'string'
    || !payload.sub
    || payload.email_verified !== true
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('The OAuth registration ticket is invalid.');
  }
  return {
    provider: payload.provider,
    subject: payload.sub,
    email,
    emailVerified: true,
    name: typeof payload.name === 'string' ? payload.name.slice(0, 160) : '',
    avatarUrl: typeof payload.picture === 'string' && /^https?:\/\//i.test(payload.picture)
      ? payload.picture.slice(0, 2048)
      : null,
  };
}

export async function verifyAuthToken(token, { environment = process.env } = {}) {
  if (typeof token !== 'string' || !token.trim()) {
    throw new Error('An auth token is required.');
  }
  const { payload } = await jwtVerify(token, getJwtSecret(environment), {
    algorithms: [ALGORITHM],
    issuer: ISSUER,
    audience: AUDIENCE,
  });
  return payload;
}
