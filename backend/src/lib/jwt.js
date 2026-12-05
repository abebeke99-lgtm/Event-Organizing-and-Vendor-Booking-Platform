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
