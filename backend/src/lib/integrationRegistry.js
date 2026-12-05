import {
  validateEmailVerificationConfiguration,
  verifySmtpConnection,
} from './passwordResetEmail.js';
import { getR2Configuration } from './r2Storage.js';
import { createOAuthProviderService } from './oauthProviders.js';

const TEST_RESULT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const OAUTH_PROVIDERS = Object.freeze({
  google: {
    name: 'Google sign-in',
    purpose: 'Lets people sign in with their Google account.',
    affects: 'Social sign-in',
    variables: [
      'GOOGLE_CLIENT_ID',
      'GOOGLE_CLIENT_SECRET',
      'GOOGLE_CALLBACK_URL',
      'GOOGLE_AUTH_CALLBACK_URL',
      'GOOGLE_PLATFORM_CALLBACK_URL',
    ],
    discoveryUrl: 'https://accounts.google.com/.well-known/openid-configuration',
  },
  microsoft: {
    name: 'Microsoft sign-in',
    purpose: 'Lets people sign in with their Microsoft account.',
    affects: 'Social sign-in',
    variables: [
      'MICROSOFT_CLIENT_ID',
      'MICROSOFT_CLIENT_SECRET',
      'MICROSOFT_TENANT_ID',
      'MICROSOFT_CALLBACK_URL',
      'MICROSOFT_AUTH_CALLBACK_URL',
      'MICROSOFT_PLATFORM_CALLBACK_URL',
    ],
    discoveryUrl: 'https://login.microsoftonline.com/common/v2.0/.well-known/openid-configuration',
  },
});

function isPresent(environment, name) {
  return typeof environment[name] === 'string' && environment[name].trim().length > 0;
}

function safeText(value, maxLength = 500) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text && text.length <= maxLength && !/[\r\n]/.test(text) ? text : null;
}

function safeCallbackUrl(value) {
  const text = safeText(value, 2048);
  if (!text) return null;
  try {
    const url = new URL(text);
    if (!['http:', 'https:'].includes(url.protocol)
      || url.username
      || url.password
      || url.search
      || url.hash) return null;
    return url.href;
  } catch {
    return null;
  }
}

function frontendEnvironmentName(environment) {
  const candidates = [
    ['CLIENT_URL', environment.CLIENT_URL],
    ['FRONTEND_URL', environment.FRONTEND_URL],
    ...(typeof environment.WEB_ORIGIN === 'string'
      ? environment.WEB_ORIGIN.split(',').map((origin) => ['WEB_ORIGIN', origin])
      : []),
  ];
  const valid = candidates.find(([, value]) => {
    try {
      const url = new URL(String(value || '').trim());
      return ['http:', 'https:'].includes(url.protocol)
        && !url.username
        && !url.password
        && !url.hash
        && (environment.NODE_ENV !== 'production' || url.protocol === 'https:');
    } catch {
      return false;
    }
  });
  if (valid) return { name: valid[0], invalidNames: [], missingNames: [] };
  const presentNames = [...new Set(candidates
    .filter(([, value]) => typeof value === 'string' && value.trim())
    .map(([name]) => name))];
  return {
    name: presentNames[0] || 'FRONTEND_URL',
    invalidNames: presentNames,
    missingNames: presentNames.length ? [] : ['FRONTEND_URL'],
  };
}

function oauthService(provider, environment, callbackType) {
  const prefix = provider.toUpperCase();
  const callbackEnvironment = { ...environment };
  const alias = `${prefix}_${callbackType.toUpperCase()}_CALLBACK_URL`;
  if (isPresent(environment, alias)) callbackEnvironment[`${prefix}_CALLBACK_URL`] = environment[alias];
  return createOAuthProviderService({
    environment: callbackEnvironment,
    callbackPath: (name) => `/api/${callbackType === 'auth' ? 'auth' : 'platform/oauth'}/${name}/callback`,
  });
}

function oauthCallbackDetails(provider, environment, flow) {
  const prefix = provider.toUpperCase();
  const canonicalName = `${prefix}_CALLBACK_URL`;
  const aliasName = `${prefix}_${flow.toUpperCase()}_CALLBACK_URL`;
  const configuredName = isPresent(environment, aliasName) ? aliasName : canonicalName;
  const value = environment[configuredName];
  const url = safeCallbackUrl(value);
  const expectedPath = `/api/${flow === 'auth' ? 'auth' : 'platform/oauth'}/${provider}/callback`;
  const isSecure = environment.NODE_ENV !== 'production' || url?.startsWith('https://');
  const valid = Boolean(url && isSecure && new URL(url).pathname === expectedPath);
  const missingVariables = [];
  const invalidVariables = [];

  if (!valid) {
    if (configuredName === aliasName) {
      invalidVariables.push(aliasName);
    } else if (!isPresent(environment, canonicalName)) {
      missingVariables.push(aliasName);
    } else {
      const callbackPath = url ? new URL(url).pathname : null;
      const validForOtherFlow = url
        && isSecure
        && callbackPath === `/api/${flow === 'auth' ? 'platform/oauth' : 'auth'}/${provider}/callback`;
      if (!validForOtherFlow) invalidVariables.push(canonicalName);
      missingVariables.push(aliasName);
    }
  }

  return {
    valid,
    callbackUrl: valid ? url : null,
    fallbackUrl: url && isSecure ? url : null,
    requiredVariable: valid ? configuredName : aliasName,
    missingVariables,
    invalidVariables,
  };
}

function oauthDetails(provider, environment) {
  const authStatus = oauthService(provider, environment, 'auth')
    .getProviderStatuses().find(({ id }) => id === provider);
  const platformStatus = oauthService(provider, environment, 'platform')
    .getProviderStatuses().find(({ id }) => id === provider);
  const frontend = frontendEnvironmentName(environment);
  const authCallback = oauthCallbackDetails(provider, environment, 'auth');
  const platformCallback = oauthCallbackDetails(provider, environment, 'platform');
  const variables = OAUTH_PROVIDERS[provider].variables;
  const missingVariables = [...authCallback.missingVariables, ...platformCallback.missingVariables];
  const invalidVariables = [...authCallback.invalidVariables, ...platformCallback.invalidVariables];
  const primaryVariables = variables.slice(0, provider === 'google' ? 2 : 3);
  for (const name of primaryVariables) {
    if (!isPresent(environment, name)) {
      missingVariables.push(name);
    } else if (name.endsWith('_CLIENT_ID') && !validOAuthClientId(provider, environment)) {
      invalidVariables.push(name);
    } else if (name === 'MICROSOFT_TENANT_ID'
      && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(environment[name])) {
      invalidVariables.push(name);
    }
  }
  missingVariables.push(...frontend.missingNames);
  invalidVariables.push(...frontend.invalidNames);
  const configured = Boolean(
    authStatus?.configured
    && platformStatus?.configured
    && !missingVariables.length
    && !invalidVariables.length,
  );
  let redirectUri = platformCallback.callbackUrl;
  const fallbackCallbackUrl = platformCallback.fallbackUrl || authCallback.fallbackUrl;
  if (!redirectUri && fallbackCallbackUrl) {
    const expected = new URL(fallbackCallbackUrl);
    expected.pathname = `/api/platform/oauth/${provider}/callback`;
    expected.search = '';
    expected.hash = '';
    redirectUri = expected.href;
  }
  let authRedirectUri = authCallback.callbackUrl;
  const fallbackAuthUrl = authCallback.fallbackUrl || platformCallback.fallbackUrl;
  if (!authRedirectUri && fallbackAuthUrl) {
    const expected = new URL(fallbackAuthUrl);
    expected.pathname = `/api/auth/${provider}/callback`;
    expected.search = '';
    expected.hash = '';
    authRedirectUri = expected.href;
  }
  const requiredVariables = [
    ...primaryVariables,
    authCallback.requiredVariable,
    platformCallback.requiredVariable,
    frontend.name,
  ];

  return {
    configured,
    missingVariables: configured ? [] : [...new Set(missingVariables)],
    invalidVariables: configured ? [] : [...new Set(invalidVariables)],
    variables: [...variables, 'CLIENT_URL', 'FRONTEND_URL', 'WEB_ORIGIN'].map((name) => ({
      name,
      present: isPresent(environment, name),
      optional: !requiredVariables.includes(name)
        && !missingVariables.includes(name)
        && !invalidVariables.includes(name),
    })),
    publicValues: { redirectUri, authRedirectUri },
    requiredVariables,
  };
}

function makeStatus(definition, testResult, now) {
  const { configured, ...details } = definition;
  const testedAt = testResult?.tested_at ? new Date(testResult.tested_at) : null;
  const recent = testedAt && Number.isFinite(testedAt.getTime())
    && now - testedAt.getTime() < TEST_RESULT_MAX_AGE_MS;
  const persistentEmailFailure = definition.id === 'email' && testResult?.status === 'failed';
  const resultStatus = persistentEmailFailure
    ? 'failed'
    : recent && ['working', 'failed'].includes(testResult?.status)
    ? testResult.status
    : 'configured';
  return {
    ...details,
    configured,
    status: configured ? resultStatus : 'not_configured',
    lastTest: testResult ? {
      status: testResult.status,
      testedAt: Number.isFinite(testedAt?.getTime()) ? testedAt.toISOString() : null,
      durationMs: Number.isFinite(Number(testResult.duration_ms)) ? Number(testResult.duration_ms) : null,
      message: safeText(testResult.safe_message, 240),
      testedBy: testResult.tested_by === null || testResult.tested_by === undefined
        ? null
        : Number(testResult.tested_by),
    } : null,
  };
}

export function getIntegrationStatuses({
  environment = process.env,
  runtime = {},
  testResults = [],
  now = Date.now(),
  emailConfiguration = validateEmailVerificationConfiguration(environment),
} = {}) {
  const testsByKey = new Map(testResults.map((result) => [result.integration_key, result]));
  const emailConfigured = emailConfiguration.configured;
  const emailIssues = emailConfiguration.missingOrInvalidVariables || [];
  const emailMissing = emailIssues.filter((name) => {
    if (name === 'OTP_EMAIL_SECRET') {
      return !isPresent(environment, 'OTP_EMAIL_SECRET') && !isPresent(environment, 'OTP_HMAC_SECRET');
    }
    return !isPresent(environment, name);
  });
  const emailInvalid = emailIssues.filter((name) => !emailMissing.includes(name));

  const definitions = [
    {
      id: 'email',
      name: 'Email (SMTP)',
      purpose: 'Sends account, password-reset, and booking emails.',
      affects: 'Account verification, password reset, and email notifications',
      requiredVariables: [
        'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM',
        'OTP_EMAIL_SECRET', 'OTP_EXPIRY_MINUTES',
      ],
      variables: [
        'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM',
        'SMTP_SECURE', 'OTP_EMAIL_SECRET', 'OTP_HMAC_SECRET', 'OTP_EXPIRY_MINUTES',
      ].map((name) => ({
        name,
        present: name === 'OTP_EMAIL_SECRET'
          ? isPresent(environment, name) || isPresent(environment, 'OTP_HMAC_SECRET')
          : isPresent(environment, name),
        optional: (name === 'SMTP_SECURE' || name === 'OTP_HMAC_SECRET')
          && !emailMissing.includes(name)
          && !emailInvalid.includes(name),
      })),
      missingVariables: emailConfigured ? [] : emailMissing,
      invalidVariables: emailConfigured ? [] : emailInvalid,
      configured: emailConfigured,
      publicValues: {
        host: /^[A-Za-z0-9.-]{1,255}$/.test(String(environment.SMTP_HOST || ''))
          ? String(environment.SMTP_HOST)
          : null,
        port: /^\d{1,5}$/.test(String(environment.SMTP_PORT || ''))
          ? Number(environment.SMTP_PORT)
          : null,
        secure: environment.SMTP_SECURE === 'true'
          || (environment.SMTP_SECURE !== 'false' && String(environment.SMTP_PORT) === '465'),
        from: safeText(environment.SMTP_FROM, 254),
      },
    },
    ...Object.entries(OAUTH_PROVIDERS).map(([id, details]) => ({
      id,
      ...details,
      ...oauthDetails(id, environment),
    })),
  ];

  const adapterName = String(
    environment.PAYMENT_PROVIDER_ADAPTERS || environment.PAYMENT_PROVIDER_ADAPTER || '',
  ).split(',').map((name) => name.trim()).filter(Boolean)[0] || '';
  const paymentProvider = runtime.paymentProvider
    || Object.values(runtime.paymentProviders || {}).find((provider) => provider?.name);
  const paymentVariables = ['PAYMENT_PROVIDER_ADAPTER', 'PAYMENT_PROVIDER_ADAPTERS'];
  const paymentSecrets = adapterName.toLowerCase() === 'chapa'
    ? ['CHAPA_SECRET_KEY', 'CHAPA_WEBHOOK_SECRET']
    : [];
  const paymentMissing = [
    ...(adapterName ? [] : ['PAYMENT_PROVIDER_ADAPTER']),
    ...paymentSecrets.filter((name) => !isPresent(environment, name)),
  ];
  const paymentConfigured = Boolean(paymentProvider)
    && paymentMissing.length === 0;
  const paymentRequiredVariables = [
    isPresent(environment, 'PAYMENT_PROVIDER_ADAPTER')
      ? 'PAYMENT_PROVIDER_ADAPTER'
      : 'PAYMENT_PROVIDER_ADAPTERS',
    ...paymentSecrets,
  ];
  definitions.push({
    id: 'payment',
    name: paymentProvider?.name || 'Payment gateway',
    purpose: 'Processes checkout and provider-confirmed refunds.',
    affects: 'Checkout and refunds',
    requiredVariables: paymentRequiredVariables,
    variables: [...paymentVariables, ...paymentSecrets].map((name) => ({
      name,
      present: isPresent(environment, name),
      optional: !paymentRequiredVariables.includes(name) && !paymentMissing.includes(name),
    })),
    missingVariables: paymentConfigured ? [] : paymentMissing,
    configured: paymentConfigured,
    publicValues: { provider: safeText(paymentProvider?.name || adapterName, 80) },
  });

  let r2Configured = false;
  let r2InvalidVariables = [];
  const r2Variables = [
    'R2_ACCOUNT_ID',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
    'R2_BUCKET_NAME',
  ];
  const r2Missing = r2Variables.filter((name) => !isPresent(environment, name));
  if (isPresent(environment, 'R2_ACCOUNT_ID')
    && !/^[a-f\d]{32}$/i.test(environment.R2_ACCOUNT_ID.trim())) {
    r2InvalidVariables.push('R2_ACCOUNT_ID');
  }
  if (isPresent(environment, 'R2_BUCKET_NAME')
    && !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(environment.R2_BUCKET_NAME.trim())) {
    r2InvalidVariables.push('R2_BUCKET_NAME');
  }
  try {
    r2Configured = Boolean(getR2Configuration(environment) && runtime.storage);
  } catch (error) {
    if (!r2Missing.length && !r2InvalidVariables.length) {
      const invalidNames = String(error.message || '').match(/\bR2_[A-Z0-9_]+\b/g) || [];
      r2InvalidVariables = [...new Set(invalidNames)];
    }
  }
  definitions.push({
    id: 'r2',
    name: 'Cloudflare R2 storage',
    purpose: 'Stores administrator logos and uploaded images.',
    affects: 'Logo and image uploads',
    requiredVariables: r2Variables,
    variables: r2Variables.map((name) => ({ name, present: isPresent(environment, name) })),
    missingVariables: r2Configured ? [] : r2Missing,
    invalidVariables: r2InvalidVariables,
    configured: r2Configured,
    publicValues: { bucketName: safeText(environment.R2_BUCKET_NAME, 63) },
  });

  return definitions.map((definition) => makeStatus(
    definition,
    testsByKey.get(definition.id),
    now,
  ));
}

export function summarizeIntegrationStatuses(integrations) {
  const configuredCount = integrations.filter(({ configured }) => configured).length;
  return {
    configured: configuredCount,
    needsAttention: integrations.filter(({ status }) => status === 'failed').length,
    notConfigured: integrations.filter(({ configured }) => !configured).length,
    activeIntegrations: configuredCount,
  };
}

function validOAuthClientId(integration, environment) {
  const clientId = String(environment[`${integration.toUpperCase()}_CLIENT_ID`] || '').trim();
  if (integration === 'google') {
    return /^[0-9]+-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(clientId);
  }
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientId);
}

async function checkOAuthConfiguration(integration, environment) {
  const provider = OAUTH_PROVIDERS[integration];
  const selected = getIntegrationStatuses({ environment }).find(({ id }) => id === integration);
  if (!selected?.configured
    || !selected.publicValues.redirectUri
    || !validOAuthClientId(integration, environment)) {
    return { status: 'failed', message: 'The configuration is invalid.' };
  }
  const response = await fetch(provider.discoveryUrl, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) {
    throw Object.assign(new Error('Provider endpoint unavailable.'), { code: 'ENETUNREACH' });
  }
  return {
    status: 'configured',
    message: 'Configuration is present and well-formed. A real sign-in test is needed.',
  };
}

export const integrationChecks = Object.freeze({
  email: async ({ environment }) => {
    await verifySmtpConnection(environment);
    return { status: 'working', message: 'SMTP connection and authentication succeeded.' };
  },
  google: ({ environment }) => checkOAuthConfiguration('google', environment),
  microsoft: ({ environment }) => checkOAuthConfiguration('microsoft', environment),
  payment: async () => ({
    status: 'configured',
    message: 'Configuration is present. A safe live test is not available for this provider.',
  }),
  r2: async ({ runtime }) => {
    if (!runtime.storage || typeof runtime.storage.checkBucket !== 'function') {
      return { status: 'failed', message: 'The storage connection check is unavailable.' };
    }
    await runtime.storage.checkBucket();
    return { status: 'working', message: 'Cloudflare R2 bucket access succeeded.' };
  },
});

export async function checkIntegration(integration, {
  environment = process.env,
  runtime = {},
} = {}) {
  const check = integrationChecks[integration];
  if (!check) throw new TypeError('The requested integration check is not supported.');
  return check({ integration, environment, runtime });
}
