import '../src/lib/environment.js';
import {
  getPasswordResetEmailConfig,
  getSmtpDiagnostic,
  validateEmailVerificationConfiguration,
  verifySmtpConnection,
} from '../src/lib/passwordResetEmail.js';

const validation = validateEmailVerificationConfiguration();
const smtpVariables = validation.missingOrInvalidVariables.filter((name) => name.startsWith('SMTP_'));
if (!getPasswordResetEmailConfig()) {
  console.error(`Invalid or missing SMTP variables: ${smtpVariables.join(', ') || 'SMTP configuration'}.`);
  process.exitCode = 1;
} else {
  try {
    await verifySmtpConnection();
    console.log('SMTP connection verified.');
  } catch (error) {
    console.error(getSmtpDiagnostic(error));
    process.exitCode = 1;
  }
}
