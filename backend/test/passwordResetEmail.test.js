import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import {
  buildAccountVerificationOtpEmail,
  buildPasswordResetOtpEmail,
  buildPasswordChangedEmail,
  createSmtpTransportPool,
  createSmtpTransport,
  getPasswordResetEmailConfig,
  getSmtpDiagnostic,
  getSmtpDiagnosticDetails,
  getSmtpFailureStage,
  isStrongOtpEmailSecret,
  resolveOtpEmailSecret,
  sendPasswordResetOtpEmail,
  sendSmtpMessage,
  validateEmailVerificationConfiguration,
  verifySmtpConnection,
} from '../src/lib/passwordResetEmail.js';
import { createAppLogger, resolveLogLevel } from '../src/lib/appLogger.js';
import { sendNotificationEmail } from '../src/lib/notificationService.js';

const smtpEnvironment = {
  NODE_ENV: 'test',
  SMTP_HOST: 'smtp.example.test',
  SMTP_PORT: '587',
  SMTP_USER: 'smtp-user',
  SMTP_PASSWORD: 'smtp-password',
  SMTP_FROM: 'EventHub <no-reply@example.test>',
};
const verificationEnvironment = {
  ...smtpEnvironment,
  OTP_EMAIL_SECRET: randomBytes(48).toString('base64'),
  OTP_EXPIRY_MINUTES: '10',
};

test('password reset OTP email includes the code, configured expiry, and escaped name', () => {
  const message = buildPasswordResetOtpEmail({
    email: 'ada@example.test',
    name: '<Ada & Co>',
    otp: '123456',
  }, { ...smtpEnvironment, FRONTEND_URL: 'https://eventhub.example' });

  assert.equal(message.to, 'ada@example.test');
  assert.equal(message.subject, 'EventHub Password Reset Verification Code');
  assert.match(message.text, /123456/);
  assert.match(message.text, /expires in 10 minutes/);
  assert.match(message.html, /&lt;Ada &amp; Co&gt;/);
  assert.match(message.html, /src="https:\/\/eventhub\.example\/assets\/logo\.svg"/);
  assert.match(message.html, /alt="EH logo"/);
  assert.match(message.html, /© \d{4} EventHub/);
});

test('password reset email supports Amharic and password-change notifications', () => {
  const reset = buildPasswordResetOtpEmail({
    email: 'ሀ@example.test',
    name: 'ሀና',
    otp: '654321',
    language: 'am',
    expiryMinutes: 10,
  }, smtpEnvironment);
  const changed = buildPasswordChangedEmail({
    email: 'ada@example.test',
    name: '<Ada>',
    language: 'en',
  }, smtpEnvironment);

  assert.match(reset.subject, /EventHub/);
  assert.match(reset.text, /654321/);
  assert.match(reset.text, /10/);
  assert.match(reset.text, /ይህን ጥያቄ ካላቀረቡ/);
  assert.match(changed.subject, /password was changed/i);
  assert.match(changed.html, /&lt;Ada&gt;/);
});

test('test-email send can disable SMTP retries to avoid duplicate messages', async () => {
  let sendAttempts = 0;
  let transportClosed = false;
  const transportFactory = () => ({
    async sendMail() {
      sendAttempts += 1;
      const error = new Error('SMTP connection timed out.');
      error.code = 'ETIMEDOUT';
      error.command = 'CONN';
      throw error;
    },
    close() {
      transportClosed = true;
    },
  });

  await assert.rejects(
    sendSmtpMessage(
      { to: 'admin@example.test', subject: 'Test' },
      'admin@example.test',
      verificationEnvironment,
      transportFactory,
      { timeoutMs: 1_000, maxAttempts: 1 },
    ),
    (error) => error.code === 'ETIMEDOUT',
  );
  assert.equal(sendAttempts, 1);
  assert.equal(transportClosed, true);
});

test('account verification email includes a safely linked one-use verification token', () => {
  const verificationUrl = 'https://eventhub.example.test/verify-email?email=ada%40example.test&source=email#token=abc_123';
  const message = buildAccountVerificationOtpEmail({
    email: 'ada@example.test',
    name: 'Ada',
    otp: '123456',
    verificationUrl,
    expiryMinutes: 10,
  }, smtpEnvironment);

  assert.match(message.text, /123456/);
  assert.match(message.text, /secure link/);
  assert.ok(message.text.includes(verificationUrl));
  assert.match(message.html, /href="https:\/\/eventhub\.example\.test\/verify-email\?email=ada%40example\.test&amp;source=email#token=abc_123"/);
  assert.throws(() => buildAccountVerificationOtpEmail({
    email: 'ada@example.test',
    otp: '123456',
    verificationUrl: 'javascript:alert(1)',
  }, smtpEnvironment), /URL is invalid/);
});

test('password reset email configuration accepts SMTP without a frontend URL', () => {
  assert.ok(getPasswordResetEmailConfig(smtpEnvironment));
  assert.equal(getPasswordResetEmailConfig({ ...smtpEnvironment, SMTP_PASSWORD: '' }), null);
  assert.equal(getPasswordResetEmailConfig({ ...smtpEnvironment, SMTP_PORT: 'invalid' }), null);
  assert.equal(getPasswordResetEmailConfig({ ...smtpEnvironment, SMTP_SECURE: 'yes' }), null);
  assert.equal(getPasswordResetEmailConfig({ ...smtpEnvironment, SMTP_PORT: '465', SMTP_SECURE: 'true' }).secure, true);
  assert.equal(getPasswordResetEmailConfig({ ...smtpEnvironment, SMTP_PORT: '465' }).secure, true);
  assert.equal(getPasswordResetEmailConfig({ ...smtpEnvironment, SMTP_PORT: '587', SMTP_SECURE: 'true' }), null);
});

test('email verification validation reports names only and requires a strong secret and positive expiry', () => {
  const valid = validateEmailVerificationConfiguration(verificationEnvironment);
  assert.equal(valid.configured, true);
  assert.deepEqual(valid.missingOrInvalidVariables, []);
  assert.equal(valid.smtpConfiguration.secure, false);

  const invalid = validateEmailVerificationConfiguration({
    ...verificationEnvironment,
    SMTP_FROM: 'not-an-email',
    OTP_EMAIL_SECRET: 'short',
    OTP_EXPIRY_MINUTES: '0',
  });
  assert.equal(invalid.configured, false);
  assert.deepEqual(invalid.missingOrInvalidVariables, ['OTP_EMAIL_SECRET', 'OTP_EXPIRY_MINUTES', 'SMTP_FROM']);
  assert.equal(JSON.stringify(invalid).includes('short'), false);
  assert.equal(JSON.stringify(invalid).includes('not-an-email'), false);
});

test('OTP email secret accepts a matching legacy alias but rejects conflicts and placeholders', () => {
  const secret = randomBytes(48).toString('base64');
  assert.equal(resolveOtpEmailSecret({ OTP_EMAIL_SECRET: secret }), secret);
  assert.equal(resolveOtpEmailSecret({ OTP_HMAC_SECRET: secret }), secret);
  assert.equal(resolveOtpEmailSecret({ OTP_EMAIL_SECRET: secret, OTP_HMAC_SECRET: secret }), secret);
  assert.equal(resolveOtpEmailSecret({
    OTP_EMAIL_SECRET: secret,
    OTP_HMAC_SECRET: randomBytes(48).toString('base64'),
  }), null);
  assert.equal(isStrongOtpEmailSecret('replace-with-a-long-random-value'), false);
  assert.equal(isStrongOtpEmailSecret('test-otp-secret-with-at-least-32-bytes'), false);
  assert.equal(isStrongOtpEmailSecret('a'.repeat(48)), false);
  assert.equal(isStrongOtpEmailSecret(secret), true);

  const missing = validateEmailVerificationConfiguration({
    ...smtpEnvironment,
    OTP_EXPIRY_MINUTES: '10',
  });
  assert.ok(missing.missingOrInvalidVariables.includes('OTP_EMAIL_SECRET'));

  const conflicting = validateEmailVerificationConfiguration({
    ...verificationEnvironment,
    OTP_HMAC_SECRET: randomBytes(48).toString('base64'),
  });
  assert.deepEqual(conflicting.missingOrInvalidVariables, ['OTP_EMAIL_SECRET', 'OTP_HMAC_SECRET']);
  assert.equal(JSON.stringify(conflicting).includes(secret), false);
});

test('email verification validation applies implicit TLS and STARTTLS port rules', () => {
  assert.equal(validateEmailVerificationConfiguration({
    ...verificationEnvironment,
    SMTP_PORT: '465',
    SMTP_SECURE: '',
  }).smtpConfiguration.secure, true);
  assert.equal(validateEmailVerificationConfiguration({
    ...verificationEnvironment,
    SMTP_PORT: '465',
    SMTP_SECURE: 'false',
  }).missingOrInvalidVariables.includes('SMTP_SECURE'), true);
  assert.equal(validateEmailVerificationConfiguration({
    ...verificationEnvironment,
    SMTP_PORT: '587',
    SMTP_SECURE: 'true',
  }).missingOrInvalidVariables.includes('SMTP_SECURE'), true);
});

test('SMTP delivery succeeds only when the provider accepts the recipient', async () => {
  let transportOptions;
  let sentMessage;
  let closed = false;
  await sendPasswordResetOtpEmail({
    email: 'ada@example.test',
    name: 'Ada',
    otp: '123456',
  }, smtpEnvironment, (options) => {
    transportOptions = options;
    return {
      async sendMail(message) {
        sentMessage = message;
        return { accepted: ['ada@example.test'], rejected: [] };
      },
      close() { closed = true; },
    };
  });

  assert.equal(transportOptions.requireTLS, true);
  assert.equal(transportOptions.tls.rejectUnauthorized, true);
  assert.equal(sentMessage.to, 'ada@example.test');
  assert.equal(closed, true);
  await assert.rejects(sendPasswordResetOtpEmail({
    email: 'ada@example.test',
    name: 'Ada',
    otp: '123456',
  }, smtpEnvironment, () => ({
    async sendMail() {
      return { accepted: [], rejected: ['ada@example.test'] };
    },
    close() {},
  })), /did not accept/);
});

test('SMTP connection verification closes the transport on success and failure', async () => {
  let closed = false;
  await verifySmtpConnection(smtpEnvironment, (options) => {
    assert.equal(options.secure, false);
    return { async verify() {}, close() { closed = true; } };
  });
  assert.equal(closed, true);

  closed = false;
  await assert.rejects(verifySmtpConnection(smtpEnvironment, () => ({
    async verify() { throw new Error('private SMTP details'); },
    close() { closed = true; },
  })), /private SMTP details/);
  assert.equal(closed, true);
});

test('SMTP connection verification can check STARTTLS without attempting authentication', async () => {
  let transportOptions;
  await verifySmtpConnection({
    SMTP_HOST: 'smtp.example.test',
    SMTP_PORT: '587',
    SMTP_SECURE: 'false',
  }, (options) => {
    transportOptions = options;
    return { async verify() {}, close() {} };
  }, { authenticate: false });

  assert.equal(transportOptions.requireTLS, true);
  assert.equal(transportOptions.auth, undefined);
  assert.equal(transportOptions.connectionTimeout, 10_000);
  assert.equal(transportOptions.greetingTimeout, 10_000);
  assert.equal(transportOptions.socketTimeout, 10_000);
});

test('SMTP transport pool reuses connections and rotates on credential changes', () => {
  const transports = [];
  const pool = createSmtpTransportPool((options) => {
    const transport = { options, closeCount: 0, close() { this.closeCount += 1; } };
    transports.push(transport);
    return transport;
  });

  const first = pool.get(smtpEnvironment);
  assert.strictEqual(pool.get(smtpEnvironment), first);
  assert.equal(first.options.pool, true);
  assert.equal(first.options.maxConnections, 2);
  assert.equal(first.options.maxMessages, 50);

  const rotated = pool.get({ ...smtpEnvironment, SMTP_PASSWORD: 'rotated-test-password' });
  assert.notStrictEqual(rotated, first);
  assert.equal(first.closeCount, 1);
  pool.close();
  assert.equal(rotated.closeCount, 1);
  assert.equal(transports.length, 2);
});

test('SMTP delivery retries one explicit temporary rejection with a stable Resend idempotency key', async () => {
  const resendEnvironment = {
    ...smtpEnvironment,
    SMTP_HOST: 'smtp.resend.com',
  };
  const messages = [];
  let attempts = 0;
  await sendPasswordResetOtpEmail({
    email: 'ada@example.test',
    name: 'Ada',
    otp: '123456',
  }, resendEnvironment, () => ({
    async sendMail(message) {
      messages.push(message);
      attempts += 1;
      if (attempts === 1) {
        throw Object.assign(new Error('temporary rejection'), { responseCode: 451, command: 'DATA' });
      }
      return { accepted: ['ada@example.test'], rejected: [] };
    },
    close() {},
  }));

  assert.equal(attempts, 2);
  assert.match(messages[0].headers['Resend-Idempotency-Key'], /^[\da-f-]{36}$/i);
  assert.equal(
    messages[1].headers['Resend-Idempotency-Key'],
    messages[0].headers['Resend-Idempotency-Key'],
  );
});

test('SMTP authentication failures are permanent and are not retried', async () => {
  let attempts = 0;
  await assert.rejects(sendPasswordResetOtpEmail({
    email: 'ada@example.test',
    name: 'Ada',
    otp: '123456',
  }, smtpEnvironment, () => ({
    async sendMail() {
      attempts += 1;
      throw Object.assign(new Error('private SMTP details'), { code: 'EAUTH', responseCode: 535 });
    },
    close() {},
  })), /private SMTP details/);
  assert.equal(attempts, 1);
});

test('SMTP diagnostics do not reveal provider error details', () => {
  const error = Object.assign(new Error('smtp-password leaked'), { code: 'EAUTH' });
  const diagnostic = getSmtpDiagnostic(error);
  assert.equal(diagnostic, 'SMTP authentication failed (EAUTH).');
  assert.doesNotMatch(diagnostic, /smtp-password|leaked/);
  const details = getSmtpDiagnosticDetails(error);
  assert.deepEqual(details, {
    errorClass: 'Error',
    errorCode: 'EAUTH',
    message: 'SMTP authentication failed (EAUTH).',
  });
  assert.doesNotMatch(JSON.stringify(details), /smtp-password|leaked/);
  assert.equal(getSmtpFailureStage(error), 'authentication');
  assert.equal(getSmtpFailureStage(Object.assign(new Error('DNS failed'), { code: 'ENOTFOUND' })), 'dns');
});

test('SMTP transport uses the configured TLS mode and verifies peer certificates', () => {
  let options;
  createSmtpTransport({ ...smtpEnvironment, SMTP_PORT: '465', SMTP_SECURE: 'true' }, (config) => {
    options = config;
    return {};
  });
  assert.equal(options.secure, true);
  assert.equal(options.requireTLS, false);
  assert.equal(options.tls.rejectUnauthorized, true);

  createSmtpTransport({ ...smtpEnvironment, SMTP_SECURE: 'false' }, (config) => {
    options = config;
    return {};
  });
  assert.equal(options.secure, false);
  assert.equal(options.requireTLS, true);
  assert.equal(options.connectionTimeout, 10_000);
  assert.equal(options.greetingTimeout, 10_000);
  assert.equal(options.socketTimeout, 30_000);
});

test('debug logging is opt-in and emits structured records without secrets', () => {
  assert.equal(resolveLogLevel({ NODE_ENV: 'production' }), 'info');
  assert.equal(resolveLogLevel({ NODE_ENV: 'test' }), 'info');
  assert.equal(resolveLogLevel({ NODE_ENV: 'development' }), 'info');
  assert.equal(resolveLogLevel({ LOG_LEVEL: 'debug' }), 'debug');

  const records = [];
  const sink = {
    debug: (value) => records.push(value),
    info: (value) => records.push(value),
    warn: (value) => records.push(value),
    error: (value) => records.push(value),
  };
  createAppLogger({ LOG_LEVEL: 'debug' }, sink).debug('smtp.send.retry', {
    attempt: 1,
    stage: 'network',
  });
  createAppLogger({ NODE_ENV: 'production' }, sink).debug('auth.register.step', {
    password: 'private-value',
  });

  assert.equal(records.length, 1);
  const record = JSON.parse(records[0]);
  assert.equal(record.level, 'debug');
  assert.equal(record.event, 'smtp.send.retry');
  assert.equal(record.stage, 'network');
  assert.doesNotMatch(records[0], /private-value/);
});

test('notification email uses the same bounded SMTP delivery policy', async () => {
  let transportOptions;
  let sentMessage;
  const result = await sendNotificationEmail({
    email: 'ada@example.test',
    title: 'EventHub notice',
    message: 'Your booking was updated.',
  }, smtpEnvironment, (options) => {
    transportOptions = options;
    return {
      async sendMail(message) {
        sentMessage = message;
        return { messageId: 'message-1', accepted: ['ada@example.test'], rejected: [] };
      },
      close() {},
    };
  });

  assert.equal(transportOptions.connectionTimeout, 10_000);
  assert.equal(transportOptions.greetingTimeout, 10_000);
  assert.equal(transportOptions.socketTimeout, 30_000);
  assert.equal(transportOptions.requireTLS, true);
  assert.equal(transportOptions.tls.rejectUnauthorized, true);
  assert.equal(sentMessage.subject, 'EventHub notice');
  assert.equal(result.messageId, 'message-1');
});
