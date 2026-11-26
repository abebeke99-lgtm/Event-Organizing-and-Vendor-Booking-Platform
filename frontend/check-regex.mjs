import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const frontendDirectory = dirname(fileURLToPath(import.meta.url));
const appSource = await readFile(join(frontendDirectory, 'src', 'App.jsx'), 'utf8');

const registerStart = appSource.indexOf('function RegisterPage(');
const registerEnd = appSource.indexOf('function ForgotPasswordPage(');
const registerSource = appSource.slice(registerStart, registerEnd);

const regex1 = /passwordStrength/;
const regex2 = /<progress/;
const regex3 = /<small className="muted">\{t\('registrationPasswordRequirements'\)\}/;

console.log('Testing registerSource for patterns:');
console.log('  passwordStrength:', regex1.test(registerSource));
console.log('  <progress:', regex2.test(registerSource));
console.log('  <small className="muted">{t(registrationPasswordRequirements)}:', regex3.test(registerSource));

// Show context for each match
if (regex1.test(registerSource)) {
  const idx = registerSource.indexOf('passwordStrength');
  console.log('  passwordStrength context:', registerSource.slice(idx - 30, idx + 30));
}

if (regex2.test(registerSource)) {
  const idx = registerSource.indexOf('<progress');
  console.log('  <progress context:', registerSource.slice(idx - 30, idx + 30));
}

if (regex3.test(registerSource)) {
  const idx = registerSource.indexOf('<small className="muted">');
  console.log('  <small className context:', registerSource.slice(idx - 30, idx + 30));
}