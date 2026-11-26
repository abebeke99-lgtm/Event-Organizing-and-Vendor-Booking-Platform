import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { translate } from '../src/language.js';

const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const languageSource = await readFile(new URL('../src/language.js', import.meta.url), 'utf8');
const registrationStart = appSource.indexOf('function RegisterPage');
const registrationEnd = appSource.indexOf('function ForgotPasswordPage', registrationStart);
const registrationSource = appSource.slice(registrationStart, registrationEnd);
const registrationHandlerStart = appSource.indexOf('async function registerPublic');
const registrationHandlerEnd = appSource.indexOf('async function setPassword', registrationHandlerStart);
const registrationHandlerSource = appSource.slice(registrationHandlerStart, registrationHandlerEnd);

test('public registration defaults to customer and keeps password confirmation and required terms acceptance', () => {
  const fields = [...registrationSource.matchAll(/name="(fullName|email|phone|password|acceptedTerms)"/g)]
    .map((match) => match[1]);
  assert.deepEqual(fields, ['fullName', 'email', 'phone', 'password', 'acceptedTerms']);
  assert.match(registrationSource, /form\.accountType === 'customer'[\s\S]*registrationFullName/);
  assert.match(registrationSource, /registrationFullNameOptional/);
  assert.match(registrationSource, /name="fullName" type="text"[\s\S]*required=\{form\.accountType === 'customer'\}/);
  assert.match(registrationSource, /form\.accountType === 'customer'[\s\S]*registrationEmailAddress/);
  assert.doesNotMatch(registrationSource, /registrationEmailOptional/);
  assert.match(registrationSource, /name="email" type="email"[\s\S]*?required/);
  assert.match(registrationSource, /registrationPhoneLabel/);
  assert.match(registrationSource, /registrationPhonePlaceholder/);
  assert.match(registrationSource, /name="phone" type="tel"[\s\S]*?required/);
  assert.match(registrationSource, /name="acceptedTerms" type="checkbox"[\s\S]*?required/);
  assert.match(registrationSource, /accountType:\s*'customer'/);
  assert.doesNotMatch(registrationSource, /name="accountType"|t\('accountType'\)/);
  assert.match(registrationSource, /name="confirmPassword"/);
  assert.doesNotMatch(registrationSource, /value="vendor"/);
  assert.match(registrationSource, /acceptedTerms: false/);
  assert.match(registrationSource, /registerNow/);
  assert.match(registrationSource, /alreadyHaveAccount/);
  assert.match(registrationSource, /<PasswordField[\s\S]*name="password"/);
  assert.match(registrationSource, /form\.password && <div className="password-strength"/);
  assert.match(registrationSource, /registration-terms-copy">\{t\('acceptTerms'\)\}<\/span>/);
  assert.doesNotMatch(registrationSource, /href="\/terms"|t\('termsConditions'\)/);
  assert.match(registrationSource, /registration-retry/);
  assert.match(registrationSource, /registration-terms-error/);
  assert.doesNotMatch(registrationSource, /OAuthButtons|oauth-divider|oauthSignUp/);
});

test('public registration submits its default customer role and requires the same server role', () => {
  assert.match(registrationSource, /accountType:\s*'customer'/);
  assert.match(registrationSource, /accountType: form\.accountType/);
  assert.match(registrationHandlerSource, /accountType,acceptedTerms/);
  assert.match(registrationHandlerSource, /verificationRequired/);
  assert.match(registrationHandlerSource, /api\('\/platform\/register'/);
  assert.match(registrationHandlerSource, /verifyRegistrationEmail/);
});

test('registration request contains the selected role but never sends password confirmation', () => {
  assert.match(registrationHandlerSource, /JSON\.stringify\(\{fullName,email,phone,password,accountType,acceptedTerms\}\)/);
  assert.doesNotMatch(registrationHandlerSource, /username|confirmPassword|termsAccepted/);
});

test('successful email verification authenticates users and routes customers home and organizers to dashboard', () => {
  assert.match(registrationSource, /onRegistrationComplete\(result\)/);
  assert.match(appSource, /authSessionLoader\.setAuthenticated\(registeredUser, role\)/);
  assert.match(appSource, /navigatePublic\(role === 'customer' \? '\/' : dashboardPathForRole\(role\)\)/);
  assert.match(appSource, /registrationSucceeded && <div className="alert success"/);
});

test('signup and account-created labels are translated in English and Amharic', () => {
  for (const key of ['createAccountHeading', 'fullName', 'emailAddress', 'registrationFullName', 'registrationEmailAddress', 'registrationFullNameRequired', 'registrationEmailRequired', 'registrationFullNameOptional', 'registrationEmailOptional', 'registrationPhoneLabel', 'registrationPhonePlaceholder', 'phoneNumber', 'accountType', 'customerRole', 'organizerRole', 'confirmPassword', 'acceptTerms', 'termsAcceptanceRequired', 'password', 'registerNow', 'tryAgain', 'registrationServerError', 'alreadyHaveAccount', 'registrationSuccess', 'registrationDuplicateAccount']) {
    assert.ok(translate(key, 'en'), `missing English ${key}`);
    assert.ok(translate(key, 'am'), `missing Amharic ${key}`);
  }
  assert.equal(translate('acceptTerms', 'en'), 'I agree');
  assert.equal(translate('registrationSuccess', 'en'), 'Account created successfully. Please sign in.');
  assert.match(languageSource, /registrationSuccess: "መለያው/);
});

test('provider sign-in remains on the login page while signup provider labels are removed', () => {
  const loginSource = appSource.slice(appSource.indexOf('function LoginPage'), registrationStart);
  assert.match(loginSource, /<OAuthButtons/);
  assert.doesNotMatch(languageSource, /oauthSignUpGoogle|oauthSignUpMicrosoft/);
});
