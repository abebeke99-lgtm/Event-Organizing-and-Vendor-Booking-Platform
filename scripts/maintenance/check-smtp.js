import { lookup } from 'node:dns/promises';
import '../../backend/src/lib/environment.js';
import {
  getSmtpDiagnostic,
  getSmtpFailureStage,
  sendSmtpMessage,
  validateEmailVerificationConfiguration,
  verifySmtpConnection,
} from '../../backend/src/lib/passwordResetEmail.js';

const DNS_TIMEOUT_MS = 5_000;
const SMTP_CHECK_TIMEOUT_MS = 30_000;
const SUBMISSION_FLAG = '--submit';
const TEST_RECIPIENT_VARIABLE = 'SMTP_TEST_TO';

function report(label, status, detail = '') {
  console.log(`${label}: ${status}${detail ? ` (${detail})` : ''}`);
}

function withTimeout(promise, timeoutMs) {
  let timeout;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timeout = setTimeout(() => reject(Object.assign(new Error('Timed out.'), { code: 'ETIMEDOUT' })), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timeout));
}

function isValidTestRecipient(value) {
  const recipient = String(value || '').trim();
  return /^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?\.)+[A-Z]{2,63}$/i.test(recipient);
}

const validation = validateEmailVerificationConfiguration();
const smtpVariables = validation.missingOrInvalidVariables.filter((name) => name.startsWith('SMTP_'));
const otpVariables = validation.missingOrInvalidVariables.filter((name) => name.startsWith('OTP_'));
const host = typeof process.env.SMTP_HOST === 'string' ? process.env.SMTP_HOST.trim() : '';
const validHost = host && !/[\s\r\n]/.test(host);
const authenticationConfigured = Boolean(validation.smtpAuthenticationConfiguration);
const senderConfigured = !smtpVariables.includes('SMTP_FROM');
let dnsStatus = 'BLOCKED';
let networkStatus = 'BLOCKED';
let tlsStatus = 'BLOCKED';
let authenticationStatus = 'BLOCKED';
let submissionStatus = 'SKIPPED';
let dnsResolved = false;

report('SMTP environment configuration', smtpVariables.length ? 'FAIL' : 'PASS',
  smtpVariables.length ? `missing or invalid: ${smtpVariables.join(', ')}` : '');
report('Sender email syntax', senderConfigured ? 'PASS' : 'FAIL',
  senderConfigured ? 'domain authorization is checked separately' : 'SMTP_FROM is missing or invalid');
report('Sender domain authorization', 'NOT CHECKED',
  'confirm DNS records and domain verification in the provider dashboard; this script does not send from unverified domains');
report('OTP email configuration', otpVariables.length ? 'FAIL' : 'PASS',
  otpVariables.length ? `missing or invalid: ${otpVariables.join(', ')}` : 'secret value and OTP values are never printed');

if (validHost) {
  try {
    const addresses = await withTimeout(lookup(host, { all: true, verbatim: true }), DNS_TIMEOUT_MS);
    dnsResolved = addresses.length > 0;
    dnsStatus = dnsResolved ? 'PASS' : 'FAIL';
    report('SMTP host resolution', dnsStatus);
  } catch (error) {
    dnsStatus = 'FAIL';
    report('SMTP host resolution', dnsStatus, getSmtpDiagnostic(error));
  }
} else {
  report('SMTP host resolution', dnsStatus, 'SMTP_HOST is missing or invalid');
}

if (dnsResolved && validation.smtpConnectionConfiguration) {
  try {
    await withTimeout(verifySmtpConnection(process.env, undefined, { authenticate: false }), SMTP_CHECK_TIMEOUT_MS);
    networkStatus = 'PASS';
    tlsStatus = 'PASS';
    report('SMTP network connection', networkStatus);
    report('SMTP TLS negotiation', tlsStatus);
  } catch (error) {
    const stage = getSmtpFailureStage(error);
    if (stage === 'dns') {
      dnsStatus = 'FAIL';
      report('SMTP host resolution', dnsStatus, getSmtpDiagnostic(error));
      report('SMTP network connection', 'BLOCKED', 'host resolution failed');
      report('SMTP TLS negotiation', 'BLOCKED', 'host resolution failed');
    } else if (stage === 'tls') {
      networkStatus = 'PASS';
      report('SMTP network connection', networkStatus);
      tlsStatus = 'FAIL';
      report('SMTP TLS negotiation', tlsStatus, getSmtpDiagnostic(error));
    } else {
      networkStatus = 'FAIL';
      report('SMTP network connection', networkStatus, getSmtpDiagnostic(error));
      report('SMTP TLS negotiation', 'BLOCKED', 'network connection failed');
    }
  }
} else {
  const reason = !dnsResolved
    ? 'host resolution was unavailable'
    : 'SMTP_PORT or SMTP_SECURE is missing or invalid';
  report('SMTP network connection', networkStatus, reason);
  report('SMTP TLS negotiation', tlsStatus, reason);
}

if (networkStatus === 'PASS' && tlsStatus === 'PASS' && authenticationConfigured) {
  try {
    await withTimeout(verifySmtpConnection(process.env), SMTP_CHECK_TIMEOUT_MS);
    authenticationStatus = 'PASS';
    report('SMTP authentication', authenticationStatus);
  } catch (error) {
    authenticationStatus = getSmtpFailureStage(error) === 'authentication' ? 'FAIL' : 'BLOCKED';
    report('SMTP authentication', authenticationStatus, getSmtpDiagnostic(error));
  }
} else {
  const reason = networkStatus !== 'PASS' || tlsStatus !== 'PASS'
    ? 'SMTP connection is unavailable'
    : 'SMTP_USER or SMTP_PASSWORD is missing or invalid';
  report('SMTP authentication', authenticationStatus, reason);
}

const submitRequested = process.argv.includes(SUBMISSION_FLAG);
const testRecipient = String(process.env[TEST_RECIPIENT_VARIABLE] || '').trim();

if (!submitRequested) {
  report('Email submission', submissionStatus, `pass ${SUBMISSION_FLAG} with ${TEST_RECIPIENT_VARIABLE} to submit one test message`);
} else if (!validation.configured) {
  submissionStatus = 'BLOCKED';
  report('Email submission', submissionStatus, `missing or invalid: ${validation.missingOrInvalidVariables.join(', ')}`);
} else if (authenticationStatus !== 'PASS') {
  submissionStatus = 'BLOCKED';
  report('Email submission', submissionStatus, 'SMTP authentication is required before submission');
} else if (!isValidTestRecipient(testRecipient)) {
  submissionStatus = 'BLOCKED';
  report('Email submission', submissionStatus, `${TEST_RECIPIENT_VARIABLE} must contain an authorized test inbox address`);
} else {
  try {
    await withTimeout(sendSmtpMessage({
      from: validation.smtpConfiguration.from,
      to: testRecipient,
      subject: 'EventHub SMTP submission test',
      text: 'This is an EventHub SMTP submission test. No verification code is included.',
      html: '<p>This is an EventHub SMTP submission test. No verification code is included.</p>',
    }, testRecipient, process.env), SMTP_CHECK_TIMEOUT_MS);
    submissionStatus = 'PASS';
    report('Email submission', submissionStatus, 'provider accepted the test message; inbox receipt is not proven');
  } catch (error) {
    submissionStatus = 'FAIL';
    report('Email submission', submissionStatus, getSmtpDiagnostic(error));
  }
}

report('Recipient inbox delivery', 'NOT VERIFIED',
  'manually check the authorized inbox, including spam or junk; provider acceptance is not inbox proof');

const smtpReady = smtpVariables.length === 0
  && dnsStatus === 'PASS'
  && networkStatus === 'PASS'
  && tlsStatus === 'PASS'
  && authenticationStatus === 'PASS';

report('SMTP submission readiness', smtpReady ? 'PASS' : 'BLOCKED',
  smtpReady ? 'configuration, connection, TLS, and authentication verified; submission requires explicit test' : '');
report('End-to-end email verification', 'BLOCKED',
  'requires a real OTP email and manual inbox confirmation outside this health check');
report('Email verification configuration', validation.configured ? 'PASS' : 'BLOCKED',
  otpVariables.length ? `missing or invalid: ${otpVariables.join(', ')}` : '');

if (!validation.configured || !smtpReady || (submitRequested && submissionStatus !== 'PASS')) process.exitCode = 1;
