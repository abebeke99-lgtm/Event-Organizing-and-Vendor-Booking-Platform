import { getPostgresConfigurationErrors } from './postgresConfig.js';

export function getDatabaseDialect(environment = process.env) {
  const dialect = environment.DB_DIALECT?.trim() || 'postgres';
  if (dialect === 'mysql') {
    throw new Error('DB_DIALECT must be postgres. MySQL runtime support has been removed.');
  }
  if (dialect !== 'postgres') {
    throw new Error('DB_DIALECT must be postgres.');
  }
  return dialect;
}

function isValidOriginList(value, isProduction) {
  const origins = value.split(',').map((origin) => origin.trim());
  if (!origins.length || origins.some((origin) => !origin || origin === '*')) return false;
  return origins.every((origin) => {
    try {
      const parsed = new URL(origin);
      return parsed.origin === origin
        && (!isProduction || parsed.protocol === 'https:');
    } catch {
      return false;
    }
  });
}

export function getStartupConfigurationErrors(environment = process.env) {
  const databaseDialect = environment.DB_DIALECT?.trim() || 'postgres';
  const errors = [];
  if (databaseDialect === 'mysql') {
    errors.push('DB_DIALECT (must be postgres; MySQL runtime is no longer supported)');
  } else if (databaseDialect !== 'postgres') {
    errors.push('DB_DIALECT (set to postgres)');
  } else {
    errors.push(...getPostgresConfigurationErrors(environment, { purpose: 'runtime' }));
  }

  const isProduction = environment.NODE_ENV === 'production';

  if (!environment.NODE_ENV?.trim()) {
    errors.push('NODE_ENV (set to production, development, or test)');
  } else if (!['development', 'test', 'production'].includes(environment.NODE_ENV)) {
    errors.push('NODE_ENV (set to production, development, or test)');
  }

  if (!environment.WEB_ORIGIN?.trim()) {
    errors.push('WEB_ORIGIN (set exact frontend origins, comma-separated)');
  } else if (!isValidOriginList(environment.WEB_ORIGIN, isProduction)) {
    errors.push('WEB_ORIGIN (set exact origins; production origins must use HTTPS)');
  }

  if (!environment.COOKIE_SECURE?.trim()) {
    errors.push('COOKIE_SECURE (set to true in production or false locally)');
  } else if (!['true', 'false'].includes(environment.COOKIE_SECURE)) {
    errors.push('COOKIE_SECURE (set to true or false)');
  } else if (isProduction && environment.COOKIE_SECURE !== 'true') {
    errors.push('COOKIE_SECURE (set to true in production)');
  } else if (environment.COOKIE_SAME_SITE === 'none' && environment.COOKIE_SECURE !== 'true') {
    errors.push('COOKIE_SECURE (set to true when COOKIE_SAME_SITE is none)');
  }

  if (!environment.COOKIE_SAME_SITE?.trim()) {
    errors.push('COOKIE_SAME_SITE (set to none in production or lax locally)');
  } else if (!['strict', 'lax', 'none'].includes(environment.COOKIE_SAME_SITE)) {
    errors.push('COOKIE_SAME_SITE (set to strict, lax, or none)');
  } else if (isProduction && environment.COOKIE_SAME_SITE !== 'none') {
    errors.push('COOKIE_SAME_SITE (set to none in production)');
  }

  const jwtSecret = environment.JWT_SECRET?.trim();
  if (!jwtSecret) {
    errors.push('JWT_SECRET (set a random secret of at least 32 characters)');
  } else if (jwtSecret.length < 32) {
    errors.push('JWT_SECRET (must be at least 32 characters)');
  }

  if (!environment.CLIENT_URL?.trim()) {
    errors.push('CLIENT_URL (set the public frontend origin)');
  } else if (!isValidOriginList(environment.CLIENT_URL, isProduction)) {
    errors.push('CLIENT_URL (set an exact origin; production origins must use HTTPS)');
  }

  return [...new Set(errors)];
}
