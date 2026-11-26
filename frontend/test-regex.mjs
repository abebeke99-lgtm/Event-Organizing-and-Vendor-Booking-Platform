// Test the regex against the registerSource
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const frontendDirectory = dirname(fileURLToPath(import.meta.url));
const appSource = await readFile(join(frontendDirectory, 'src', 'App.jsx'), 'utf8');

const registerStart = appSource.indexOf('function RegisterPage(');
const registerEnd = appSource.indexOf('function ForgotPasswordPage(');
const registerSource = appSource.slice(registerStart, registerEnd);

// The current regex in the test (after my edit) - simplified
const regex1 = /<progress|<small className="muted">/;
const regex2 = /passwordStrength/;

console.log('Register source length:', registerSource.length);
console.log('\nRegex 1 (simplified):', regex1);
console.log('  test result:', regex1.test(registerSource));

console.log('\nRegex 2 (passwordStrength):', regex2);
console.log('  test result:', regex2.test(registerSource));

// Show what matches
if (regex1.test(registerSource)) {
  const idx = registerSource.indexOf('<progress');
  if (idx !== -1) {
    console.log('  Found <progress at index', idx);
  }
  const idx2 = registerSource.indexOf('<small className="muted">');
  if (idx2 !== -1) {
    console.log('  Found <small className at index', idx2);
  }
}

if (regex2.test(registerSource)) {
  const idx = registerSource.indexOf('passwordStrength');
  if (idx !== -1) {
    console.log('  Found passwordStrength at index', idx);
    console.log('  Context:', registerSource.slice(idx - 20, idx + 30));
  }
}