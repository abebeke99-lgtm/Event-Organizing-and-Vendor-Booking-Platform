import nodemailer from 'nodemailer';
import { randomUUID } from 'node:crypto';
import { appLogger } from './appLogger.js';

const SMTP_CONNECTION_TIMEOUT_MS = 10_000;
const SMTP_GREETING_TIMEOUT_MS = 10_000;
const SMTP_SOCKET_TIMEOUT_MS = 30_000;
const SMTP_MAX_SEND_ATTEMPTS = 2;
const SMTP_RETRY_BASE_DELAY_MS = 200;
const SMTP_RETRY_MAX_DELAY_MS = 1_000;
const OTP_SECRET_MIN_BYTES = 32;
const OTP_SECRET_PLACEHOLDER_PATTERN = /^(?:replace(?:[-_ ]?with)?(?:[-_ ].*)?|your[-_ ].*|placeholder.*|example.*|sample.*|dummy.*|changeme|change[-_ ]?me|test[-_ ]?(?:otp|secret).*|otp[-_ ]?secret[-_ ]?with[-_ ]?at[-_ ]?least.*|x{4,})$/i;

export function isStrongOtpEmailSecret(secret) {
  const value = typeof secret === 'string' ? secret.trim() : '';
  if (!value || Buffer.byteLength(value, 'utf8') < OTP_SECRET_MIN_BYTES) return false;
  if (OTP_SECRET_PLACEHOLDER_PATTERN.test(value)) return false;
  return new Set(value).size >= 8;
}

export function resolveOtpEmailSecret(environment = process.env) {
  const canonical = typeof environment.OTP_EMAIL_SECRET === 'string' ? environment.OTP_EMAIL_SECRET.trim() : '';
  const legacy = typeof environment.OTP_HMAC_SECRET === 'string' ? environment.OTP_HMAC_SECRET.trim() : '';
  if (canonical && legacy && canonical !== legacy) return null;
  const secret = canonical || legacy;
  return isStrongOtpEmailSecret(secret) ? secret : null;
}

function isValidSenderAddress(value) {
  const sender = String(value || '').trim();
  if (!sender || /[\r\n]/.test(sender)) return false;
  const match = sender.match(/^(?:[^<>]*<([^<>]+)>|([^<>]+))$/);
  const address = (match?.[1] || match?.[2] || '').trim();
  return /^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?\.)+[A-Z]{2,63}$/i.test(address);
}

export function validateEmailVerificationConfiguration(environment = process.env) {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM, SMTP_SECURE } = environment;
  const invalidVariables = new Set();
  const port = /^\d+$/.test(String(SMTP_PORT || '')) ? Number(SMTP_PORT) : NaN;
  const validPort = Number.isInteger(port) && port >= 1 && port <= 65535;
  const validHost = typeof SMTP_HOST === 'string' && Boolean(SMTP_HOST.trim()) && !/[\s\r\n]/.test(SMTP_HOST);
  const validUser = typeof SMTP_USER === 'string' && Boolean(SMTP_USER.trim()) && !/[\r\n]/.test(SMTP_USER);
  const validPassword = typeof SMTP_PASSWORD === 'string' && Boolean(SMTP_PASSWORD);
  const validFrom = isValidSenderAddress(SMTP_FROM);
  const validSecure = SMTP_SECURE === undefined || SMTP_SECURE === ''
    || SMTP_SECURE === 'true' || SMTP_SECURE === 'false';
  const secure = SMTP_SECURE === undefined || SMTP_SECURE === ''
    ? port === 465
    : SMTP_SECURE === 'true';
  const portSecurityMatches = !validPort
    || (port !== 465 || secure) && (port !== 587 || !secure);

  if (!validHost) invalidVariables.add('SMTP_HOST');
  if (!validPort) invalidVariables.add('SMTP_PORT');
  if (!validUser) invalidVariables.add('SMTP_USER');
  if (!validPassword) invalidVariables.add('SMTP_PASSWORD');
  if (!validFrom) invalidVariables.add('SMTP_FROM');
  if (!validSecure || !portSecurityMatches) invalidVariables.add('SMTP_SECURE');

  const smtpConnectionConfiguration = validHost && validPort && validSecure && portSecurityMatches ? {
    host: SMTP_HOST.trim(),
    port,
    secure,
  } : null;
  const smtpAuthenticationConfiguration = smtpConnectionConfiguration && validUser && validPassword ? {
    ...smtpConnectionConfiguration,
    user: SMTP_USER.trim(),
    password: SMTP_PASSWORD,
  } : null;
  const smtpConfiguration = smtpAuthenticationConfiguration && validFrom ? {
    ...smtpAuthenticationConfiguration,
    from: SMTP_FROM.trim(),
  } : null;

  const canonicalOtpSecret = typeof environment.OTP_EMAIL_SECRET === 'string' ? environment.OTP_EMAIL_SECRET.trim() : '';
  const legacyOtpSecret = typeof environment.OTP_HMAC_SECRET === 'string' ? environment.OTP_HMAC_SECRET.trim() : '';
  if (!resolveOtpEmailSecret(environment)) invalidVariables.add('OTP_EMAIL_SECRET');
  if (canonicalOtpSecret && legacyOtpSecret && canonicalOtpSecret !== legacyOtpSecret) {
    invalidVariables.add('OTP_HMAC_SECRET');
  }
  const expiry = String(environment.OTP_EXPIRY_MINUTES || '');
  if (!/^\d+$/.test(expiry) || Number(expiry) < 1 || Number(expiry) > 30) {
    invalidVariables.add('OTP_EXPIRY_MINUTES');
  }

  const missingOrInvalidVariables = [...invalidVariables].sort();
  return {
    configured: missingOrInvalidVariables.length === 0,
    missingOrInvalidVariables,
    smtpConnectionConfiguration,
    smtpAuthenticationConfiguration,
    smtpConfiguration,
  };
}

export function getPasswordResetEmailConfig(environment = process.env) {
  return validateEmailVerificationConfiguration(environment).smtpConfiguration;
}

function buildSmtpTransportOptions(config, {
  pool = false,
  authenticate = true,
  timeoutMs = SMTP_SOCKET_TIMEOUT_MS,
} = {}) {
  return {
    host: config.host,
    port: config.port,
    secure: config.secure,
    requireTLS: !config.secure,
    ...(authenticate ? { auth: { user: config.user, pass: config.password } } : {}),
    tls: { rejectUnauthorized: true },
    connectionTimeout: Math.min(SMTP_CONNECTION_TIMEOUT_MS, timeoutMs),
    greetingTimeout: Math.min(SMTP_GREETING_TIMEOUT_MS, timeoutMs),
    socketTimeout: timeoutMs,
    ...(pool ? { pool: true, maxConnections: 2, maxMessages: 50 } : {}),
  };
}

export function createSmtpTransport(
  environment = process.env,
  transportFactory = nodemailer.createTransport,
  { pool = false, timeoutMs = SMTP_SOCKET_TIMEOUT_MS } = {},
) {
  const config = getPasswordResetEmailConfig(environment);
  if (!config) throw new Error('SMTP configuration is incomplete or invalid.');
  return transportFactory(buildSmtpTransportOptions(config, { pool, timeoutMs }));
}

export async function verifySmtpConnection(
  environment = process.env,
  transportFactory = nodemailer.createTransport,
  { authenticate = true, timeoutMs = 10_000 } = {},
) {
  const validation = validateEmailVerificationConfiguration(environment);
  const config = authenticate
    ? validation.smtpAuthenticationConfiguration
    : validation.smtpConnectionConfiguration;
  if (!config) {
    throw new Error(authenticate
      ? 'SMTP connection or authentication configuration is incomplete or invalid.'
      : 'SMTP host, port, or TLS configuration is incomplete or invalid.');
  }
  const transporter = transportFactory(buildSmtpTransportOptions(config, { authenticate, timeoutMs }));
  try {
    await transporter.verify();
  } finally {
    transporter.close?.();
  }
}

function sameSmtpConfiguration(left, right) {
  return Boolean(left && right)
    && left.host === right.host
    && left.port === right.port
    && left.secure === right.secure
    && left.user === right.user
    && left.password === right.password
    && left.from === right.from;
}

export function createSmtpTransportPool(transportFactory = nodemailer.createTransport) {
  let transporter = null;
  let activeConfiguration = null;

  return {
    get(environment = process.env) {
      const configuration = getPasswordResetEmailConfig(environment);
      if (!configuration) throw new Error('SMTP configuration is incomplete or invalid.');
      if (!sameSmtpConfiguration(activeConfiguration, configuration)) {
        transporter?.close();
        transporter = createSmtpTransport(environment, transportFactory, { pool: true });
        activeConfiguration = configuration;
      }
      return transporter;
    },
    close() {
      transporter?.close();
      transporter = null;
      activeConfiguration = null;
    },
  };
}

const sharedSmtpTransportPool = createSmtpTransportPool();

export function closeSmtpTransports() {
  sharedSmtpTransportPool.close();
}

export function getSmtpFailureStage(error) {
  const code = typeof error?.code === 'string' ? error.code : '';
  if (code === 'EAUTH') return 'authentication';
  if (['ENOTFOUND', 'EAI_AGAIN', 'EAI_FAIL'].includes(code)) return 'dns';
  if (['ETLS', 'ESOCKET', 'EPROTO', 'CERT_HAS_EXPIRED', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'].includes(code)) {
    return 'tls';
  }
  if (['ECONNECTION', 'ETIMEDOUT', 'ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH'].includes(code)) {
    return 'network';
  }
  return 'unknown';
}

export function getSmtpDiagnostic(error) {
  const code = typeof error?.code === 'string' ? error.code : '';
  if (code === 'EAUTH') return 'SMTP authentication failed (EAUTH).';
  if (['ENOTFOUND', 'EAI_AGAIN', 'EAI_FAIL'].includes(code)) {
    return 'SMTP host DNS resolution failed.';
  }
  if (['ETLS', 'ESOCKET', 'EPROTO', 'CERT_HAS_EXPIRED', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'].includes(code)) {
    return 'SMTP TLS or network negotiation failed.';
  }
  if (['ECONNECTION', 'ETIMEDOUT', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENOTFOUND'].includes(code)) {
    return 'SMTP server connection failed.';
  }
  return 'SMTP delivery failed; check the provider configuration and server logs.';
}

export function getSmtpDiagnosticDetails(error) {
  const rawName = typeof error?.name === 'string' ? error.name : '';
  const rawCode = typeof error?.code === 'string' ? error.code : '';
  return {
    errorClass: /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(rawName) ? rawName : 'Error',
    errorCode: /^[A-Z0-9_-]{1,40}$/.test(rawCode) ? rawCode : 'UNCLASSIFIED',
    message: getSmtpDiagnostic(error),
  };
}

function getEmailBrandFooter(environment) {
  const configuredOrigin = environment.FRONTEND_URL || environment.WEB_ORIGIN;
  const logoUrl = configuredOrigin ? new URL('/assets/logo.svg', configuredOrigin) : null;
  if (logoUrl && (!['http:', 'https:'].includes(logoUrl.protocol)
    || (environment.NODE_ENV === 'production' && logoUrl.protocol !== 'https:')
    || logoUrl.username || logoUrl.password)) {
    throw new Error('Email logo URL must use a valid public HTTP or HTTPS origin.');
  }
  const logo = logoUrl
    ? `<img src="${logoUrl.href.replace(/[&<>"']/g, (character) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    })[character])}" alt="EH logo" style="display:block;width:32px;height:auto;margin:0 auto 8px" />`
    : '';
  const year = new Date().getFullYear();
  return {
    html: `<div style="margin-top:28px;text-align:center;color:#758198">${logo}<p style="margin:0;font-size:11px">© ${year} EventHub</p></div>`,
    text: `© ${year} EventHub`,
  };
}

export function buildPasswordResetOtpEmail({
  email,
  name,
  otp,
  language = 'en',
  expiryMinutes = 10,
}, environment = process.env) {
  const config = getPasswordResetEmailConfig(environment);
  if (!config) throw new Error('Password reset email is not configured.');

  const isAmharic = language === 'am';
  const greetingName = String(name || '').trim();
  const safeName = greetingName.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
  const greeting = isAmharic
    ? `${greetingName ? `${greetingName}፣ ` : ''}ሰላም፣`
    : greetingName ? `Hello ${greetingName},` : 'Hello,';
  const subject = isAmharic
    ? 'የEventHub የይለፍ ቃል ማረጋገጫ ኮድ'
    : 'EventHub Password Reset Verification Code';
  const heading = isAmharic ? 'የEventHub የይለፍ ቃል ለውጥ' : 'EventHub password reset';
  const instruction = isAmharic
    ? 'የይለፍ ቃልዎን ለመቀየር ይህን የማረጋገጫ ኮድ ያስገቡ፦'
    : 'Enter this verification code to reset your password:';
  const expiry = isAmharic
    ? `ይህ ኮድ በ${expiryMinutes} ደቂቃ ውስጥ ጊዜው ያልፋል።`
    : `This code expires in ${expiryMinutes} minutes.`;
  const ignore = isAmharic
    ? 'ይህን ጥያቄ ካላቀረቡ፣ ይህን ኢሜይል ችላ ይበሉ።'
    : 'If you did not request this, ignore this email.';
  const brandFooter = getEmailBrandFooter(environment);

  return {
    from: config.from,
    to: email,
    subject,
    text: `${greeting}\n\n${instruction}\n\n${otp}\n\n${expiry}\n\n${ignore}\n\n${brandFooter.text}`,
    html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:32px;color:#17233a"><h1 style="font-size:24px;color:#17466c">${heading}</h1><p>${isAmharic ? safeName ? `${safeName}፣ ሰላም፣` : 'ሰላም፣' : safeName ? `Hello ${safeName},` : 'Hello,'}</p><p>${instruction}</p><p style="font-size:30px;font-weight:700;letter-spacing:8px;color:#2165a6">${otp}</p><p>${expiry}</p><p>${ignore}</p>${brandFooter.html}</div>`,
  };
}

export function buildAccountVerificationOtpEmail({
  email,
  name,
  otp,
  verificationUrl,
  language = 'en',
  expiryMinutes = 10,
}, environment = process.env) {
  const config = getPasswordResetEmailConfig(environment);
  if (!config) throw new Error('Account verification email is not configured.');

  const isAmharic = language === 'am';
  const greetingName = String(name || '').trim();
  const safeName = greetingName.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
  const greeting = isAmharic
    ? `${greetingName ? `${greetingName}፣ ` : ''}ሰላም፣`
    : greetingName ? `Hello ${greetingName},` : 'Hello,';
  const subject = isAmharic
    ? 'የEventHub መለያ ማረጋገጫ ኮድ'
    : 'EventHub Account Verification Code';
  const instruction = isAmharic
    ? 'መለያዎን ለማረጋገጥ ይህን ኮድ ያስገቡ፦'
    : 'Enter this code to verify your EventHub account:';
  const expiry = isAmharic
    ? `ይህ ኮድ በ${expiryMinutes} ደቂቃ ውስጥ ጊዜው ያልፋል።`
    : `This code expires in ${expiryMinutes} minutes.`;
  const ignore = isAmharic
    ? 'ይህን መለያ ካልፈጠሩ፣ ይህን ኢሜይል ችላ ይበሉ።'
    : 'If you did not create this account, ignore this email.';
  let verificationLinkText = '';
  let verificationLinkHtml = '';
  if (verificationUrl) {
    const url = new URL(verificationUrl);
    if (!['http:', 'https:'].includes(url.protocol)
      || (environment.NODE_ENV === 'production' && url.protocol !== 'https:')
      || url.username || url.password) {
      throw new Error('Account verification URL is invalid.');
    }
    const safeUrl = url.href.replace(/[&<>"']/g, (character) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    })[character]);
    verificationLinkText = isAmharic
      ? `ወይም ይህን አገናኝ ይጠቀሙ፦\n\n${url.href}`
      : `Or verify using this secure link:\n\n${url.href}`;
    verificationLinkHtml = `<p>${isAmharic ? 'ወይም ይህን አገናኝ ይጠቀሙ፦' : 'Or verify using this secure link:'}</p><p><a href="${safeUrl}" style="display:inline-block;padding:13px 22px;border-radius:8px;background:#2563eb;color:#fff;text-decoration:none;font-weight:700">${isAmharic ? 'ኢሜይልን አረጋግጥ' : 'Verify email'}</a></p>`;
  }
  const brandFooter = getEmailBrandFooter(environment);

  return {
    from: config.from,
    to: email,
    subject,
    text: `${greeting}\n\n${instruction}\n\n${otp}\n\n${verificationLinkText ? `${verificationLinkText}\n\n` : ''}${expiry}\n\n${ignore}\n\n${brandFooter.text}`,
    html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:32px;color:#17233a"><h1 style="font-size:24px;color:#17466c">${subject}</h1><p>${isAmharic ? safeName ? `${safeName}፣ ሰላም፣` : 'ሰላም፣' : safeName ? `Hello ${safeName},` : 'Hello,'}</p><p>${instruction}</p><p style="font-size:30px;font-weight:700;letter-spacing:8px;color:#2165a6">${otp}</p>${verificationLinkHtml}<p>${expiry}</p><p>${ignore}</p>${brandFooter.html}</div>`,
  };
}

export function buildPasswordChangedEmail({ email, name, language = 'en' }, environment = process.env) {
  const config = getPasswordResetEmailConfig(environment);
  if (!config) throw new Error('Password reset email is not configured.');
  const isAmharic = language === 'am';
  const greetingName = String(name || '').trim();
  const safeName = greetingName.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
  const greeting = isAmharic
    ? `${safeName ? `${safeName}፣ ` : ''}ሰላም፣`
    : safeName ? `Hello ${safeName},` : 'Hello,';
  const heading = isAmharic ? 'የይለፍ ቃልዎ ተቀይሯል' : 'Your password was changed';
  const body = isAmharic
    ? 'የEventHub መለያዎ የይለፍ ቃል ተቀይሯል። ይህን እርምጃ ካላደረጉ፣ እባክዎ ወዲያውኑ የEventHub ድጋፍን ያግኙ።'
    : 'The password for your EventHub account has been changed. If you did not make this change, contact EventHub support immediately.';
  const brandFooter = getEmailBrandFooter(environment);
  return {
    from: config.from,
    to: email,
    subject: isAmharic ? 'የEventHub የይለፍ ቃል ለውጥ' : 'Your EventHub password was changed',
    text: `${greeting}\n\n${body}\n\n${brandFooter.text}`,
    html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:32px;color:#17233a"><h1 style="font-size:24px;color:#17466c">${heading}</h1><p>${greeting}</p><p>${body}</p>${brandFooter.html}</div>`,
  };
}

export function buildPasswordSetupEmail({ email, name, setupUrl }, environment = process.env) {
  const config = getPasswordResetEmailConfig(environment);
  if (!config) throw new Error('Password setup email is not configured.');
  const frontendUrl = new URL(setupUrl);
  if (!['http:', 'https:'].includes(frontendUrl.protocol)
    || (environment.NODE_ENV === 'production' && frontendUrl.protocol !== 'https:')) {
    throw new Error('Password setup URL is invalid.');
  }
  const greetingName = String(name || '').trim();
  const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
  const greeting = greetingName ? `Hello ${greetingName},` : 'Hello,';
  const safeName = greetingName ? escapeHtml(greetingName) : '';
  const safeUrl = escapeHtml(frontendUrl.href);
  const brandFooter = getEmailBrandFooter(environment);
  return {
    from: config.from,
    to: email,
    subject: 'Set your EventHub password',
    text: `${greeting}\n\nAn administrator created an EventHub account for you. Set your password using this secure link:\n\n${frontendUrl.href}\n\nThis single-use link expires in 24 hours. If you did not expect this invitation, you can ignore this email.\n\n${brandFooter.text}`,
    html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:32px;color:#17233a"><h1 style="font-size:24px;color:#17466c">Set your EventHub password</h1><p>${safeName ? `Hello ${safeName},` : 'Hello,'}</p><p>An administrator created an EventHub account for you. Use the button below to choose your password.</p><p style="margin:28px 0"><a href="${safeUrl}" style="display:inline-block;padding:13px 22px;border-radius:8px;background:#2563eb;color:#fff;text-decoration:none;font-weight:700">Set your password</a></p><p>This single-use link expires in 24 hours. If you did not expect this invitation, you can ignore this email.</p>${brandFooter.html}</div>`,
  };
}

function isRetryableSmtpError(error) {
  if (error?.code === 'EAUTH') return false;
  const responseCode = Number(error?.responseCode);
  if (responseCode === 421) return true;
  if (responseCode >= 450 && responseCode < 500) return true;

  const retryableCodes = new Set([
    'ECONNECTION',
    'ETIMEDOUT',
    'ECONNRESET',
    'EHOSTUNREACH',
    'ENOTFOUND',
    'EAI_AGAIN',
  ]);
  const retryableCommands = ['CONN', 'EHLO', 'STARTTLS', 'AUTH', 'MAIL FROM', 'RCPT TO'];
  const command = String(error?.command || '').toUpperCase();
  return retryableCodes.has(error?.code)
    && retryableCommands.some((candidate) => command.startsWith(candidate));
}

function getTransportForSend(environment, transportFactory, timeoutMs) {
  if (transportFactory === nodemailer.createTransport && timeoutMs === undefined) {
    return { transporter: sharedSmtpTransportPool.get(environment), closeAfterSend: false };
  }
  return {
    transporter: createSmtpTransport(environment, transportFactory, {
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }),
    closeAfterSend: true,
  };
}

function addProviderIdempotencyHeader(message, configuration) {
  if (configuration.host.toLowerCase() !== 'smtp.resend.com') return message;
  return {
    ...message,
    headers: {
      ...message.headers,
      'Resend-Idempotency-Key': randomUUID(),
    },
  };
}

export async function sendSmtpMessage(
  message,
  recipient,
  environment,
  transportFactory,
  { timeoutMs, maxAttempts = SMTP_MAX_SEND_ATTEMPTS } = {},
) {
  const configuration = getPasswordResetEmailConfig(environment);
  if (!configuration) throw new Error('SMTP configuration is incomplete or invalid.');
  const idempotentMessage = addProviderIdempotencyHeader(message, configuration);
  const { transporter, closeAfterSend } = getTransportForSend(environment, transportFactory, timeoutMs);
  try {
    let result;
    const attempts = Number.isInteger(maxAttempts)
      ? Math.min(2, Math.max(1, maxAttempts))
      : SMTP_MAX_SEND_ATTEMPTS;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        result = await transporter.sendMail(idempotentMessage);
        break;
      } catch (error) {
        if (attempt === attempts || !isRetryableSmtpError(error)) throw error;
        const delayMs = Math.min(
          SMTP_RETRY_BASE_DELAY_MS * (2 ** (attempt - 1)),
          SMTP_RETRY_MAX_DELAY_MS,
        );
        appLogger.debug('smtp.send.retry', {
          attempt,
          nextAttempt: attempt + 1,
          delayMs,
          stage: getSmtpFailureStage(error),
        });
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }

    const accepted = (result?.accepted || []).some((address) => {
      const value = typeof address === 'string' ? address : address.address;
      return String(value || '').toLowerCase() === recipient.toLowerCase();
    });
    if (!accepted || result.rejected?.length) {
      throw new Error('SMTP provider did not accept the recipient.');
    }
    return { messageId: result.messageId || null };
  } finally {
    if (closeAfterSend) transporter.close?.();
  }
}

export async function sendPasswordResetOtpEmail(
  message,
  environment = process.env,
  transportFactory = nodemailer.createTransport
) {
  await sendSmtpMessage(
    buildPasswordResetOtpEmail(message, environment),
    message.email,
    environment,
    transportFactory,
  );
}

export async function sendAccountVerificationOtpEmail(
  message,
  environment = process.env,
  transportFactory = nodemailer.createTransport
) {
  await sendSmtpMessage(
    buildAccountVerificationOtpEmail(message, environment),
    message.email,
    environment,
    transportFactory,
  );
}

export async function sendPasswordChangedEmail(
  message,
  environment = process.env,
  transportFactory = nodemailer.createTransport
) {
  await sendSmtpMessage(
    buildPasswordChangedEmail(message, environment),
    message.email,
    environment,
    transportFactory,
  );
}

export async function sendPasswordSetupEmail(
  message,
  environment = process.env,
  transportFactory = nodemailer.createTransport
) {
  await sendSmtpMessage(
    buildPasswordSetupEmail(message, environment),
    message.email,
    environment,
    transportFactory,
  );
}
