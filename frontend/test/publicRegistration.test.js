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
const providerApplicationStart = appSource.indexOf('function VendorApplicationPage');
const providerApplicationEnd = appSource.indexOf('function PublicOverview', providerApplicationStart);
const providerApplicationSource = appSource.slice(providerApplicationStart, providerApplicationEnd);
const providerDashboardStart = appSource.indexOf('function ProviderDashboard');
const providerDashboardEnd = appSource.indexOf('function Overview', providerDashboardStart);
const providerDashboardSource = appSource.slice(providerDashboardStart, providerDashboardEnd);

test('public registration defaults to customer and limits account choices to customer and provider', () => {
  const fields = [...registrationSource.matchAll(/name="(fullName|email|phone|accountType|password|acceptedTerms)"/g)]
    .map((match) => match[1]);
  assert.deepEqual(fields, ['fullName', 'email', 'phone', 'accountType', 'accountType', 'password', 'acceptedTerms']);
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
  assert.match(registrationSource, /name="accountType" value="customer"/);
  assert.match(registrationSource, /name="accountType" value="provider"/);
  assert.doesNotMatch(registrationSource, /value="(?:organizer|vendor|admin)"/);
  assert.match(registrationSource, /name="confirmPassword"/);
  assert.doesNotMatch(registrationSource, /value="vendor"/);
  assert.match(registrationSource, /acceptedTerms: false/);
  assert.match(registrationSource, /registerNow/);
  assert.match(registrationSource, /alreadyHaveAccount/);
  assert.match(registrationSource, /<PasswordField[\s\S]*name="password"/);
  assert.match(registrationSource, /form\.password && <div className=\{`password-strength registration-password-strength/);
  assert.match(registrationSource, /registration-terms-copy">\{t\('acceptTerms'\)\}<\/span>/);
  assert.doesNotMatch(registrationSource, /href="\/terms"|t\('termsConditions'\)/);
  assert.match(registrationSource, /registration-retry/);
  assert.match(registrationSource, /registration-terms-error/);
  assert.match(registrationSource, /issue\.code === 'EMAIL_VERIFICATION_UNAVAILABLE'[\s\S]*?emailVerificationConfigurationMissing/);
  assert.match(registrationSource, /issue\.code === 'EMAIL_DELIVERY_FAILED'[\s\S]*?emailVerificationDeliveryFailed/);
  assert.match(registrationSource, /finally\s*\{\s*setBusy\(false\);\s*\}/);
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

test('successful email verification authenticates customers home and providers to the unified dashboard', () => {
  assert.match(registrationSource, /onRegistrationComplete\(result\)/);
  assert.match(appSource, /authSessionLoader\.setAuthenticated\(registeredUser, role\)/);
  assert.match(appSource, /navigatePublic\(role === 'customer' \? '\/' : dashboardPathForRole\(role\)\)/);
  assert.match(appSource, /registrationSucceeded && <div className="alert success"/);
});

test('Provider accounts use one capability-aware dashboard with a consolidated sidebar', () => {
  assert.match(providerApplicationSource, /PROVIDER BUSINESS ONBOARDING/);
  assert.match(providerApplicationSource, /mainRoleForRole\(user\.role\)/);
  assert.match(providerApplicationSource, /submitApplication/);
  assert.match(providerDashboardSource, /providerCapabilities\?\.events/);
  assert.match(providerDashboardSource, /providerCapabilities\?\.services/);
  assert.match(providerDashboardSource, /Boolean\(user\.providerCapabilities\?\.events\)/);
  assert.match(providerDashboardSource, /Boolean\(user\.providerCapabilities\?\.services\)/);
  assert.match(providerDashboardSource, /providerNoCapabilities/);
  assert.match(providerDashboardSource, /ProviderEventsWorkspace/);
  assert.match(providerDashboardSource, /ProviderServicesWorkspace/);
  assert.match(providerDashboardSource, /DashboardSidebar/);
  assert.doesNotMatch(providerDashboardSource, /provider-workspace-switcher|Provider workspaces/);
  assert.doesNotMatch(appSource, /OrganizerWorkspace|VendorWorkspace|OrganizerEventsManager/);
  assert.match(appSource, /const oldProviderRedirects =/);
  assert.match(appSource, /'\/organizer\/dashboard': '\/provider\/dashboard\?workspace=events&view=overview'/);
  assert.match(appSource, /'\/vendor\/dashboard': '\/provider\/dashboard\?workspace=services&view=overview'/);
  assert.match(providerDashboardSource, /workspace === 'services'/);
  assert.match(providerDashboardSource, /workspace === 'events'/);
});

test('signup and account-created labels are translated in English and Amharic', () => {
  for (const key of ['createAccountHeading', 'fullName', 'emailAddress', 'registrationFullName', 'registrationEmailAddress', 'registrationFullNameRequired', 'registrationEmailRequired', 'registrationFullNameOptional', 'registrationEmailOptional', 'registrationPhoneLabel', 'registrationPhonePlaceholder', 'phoneNumber', 'accountType', 'customerRole', 'providerRole', 'confirmPassword', 'acceptTerms', 'termsAcceptanceRequired', 'password', 'registerNow', 'tryAgain', 'registrationServerError', 'emailVerificationUnavailable', 'emailVerificationAdminWarning', 'emailVerificationStatusError', 'configureEmailVerification', 'alreadyHaveAccount', 'registrationSuccess', 'registrationDuplicateAccount']) {
    assert.ok(translate(key, 'en'), `missing English ${key}`);
    assert.ok(translate(key, 'am'), `missing Amharic ${key}`);
  }
  assert.equal(translate('acceptTerms', 'en'), 'I agree to the Terms and Conditions.');
  assert.equal(translate('providerRole', 'en'), 'Provider');
  for (const key of [
    'registrationEyebrow',
    'registrationIntro',
    'registrationFullName',
    'registrationFullNameOptional',
    'registrationEmailAddress',
    'registrationPhoneLabel',
    'accountType',
    'customerRole',
    'providerRole',
    'password',
    'confirmPassword',
    'passwordMismatch',
    'acceptTerms',
    'termsAcceptanceRequired',
    'registrationPasswordHint',
    'emailVerificationConfigurationMissing',
    'emailVerificationDeliveryFailed',
    'emailVerificationHeading',
    'emailVerificationSent',
    'emailVerificationSentTo',
    'emailVerificationCode',
    'emailVerificationChecking',
    'emailVerificationConfirm',
    'emailVerificationResend',
    'emailVerificationResent',
    'emailVerificationInvalid',
    'emailVerificationResendError',
    'emailVerificationResending',
    'emailVerificationResendCooldown',
    'strengthWeak',
    'strengthFair',
    'strengthGood',
    'strengthStrong',
    'registrationServerError',
    'registrationSuccess',
  ]) {
    assert.ok(translate(key, 'en'), `missing English ${key}`);
    assert.ok(translate(key, 'am'), `missing Amharic ${key}`);
    assert.notEqual(translate(key, 'am'), translate(key, 'en'), `English fallback for ${key}`);
  }
  for (const key of ['nav.dashboard.groupEvents', 'nav.dashboard.groupServices', 'nav.dashboard.eventGuests', 'providerNoCapabilities']) {
    assert.ok(translate(key, 'en'), `missing English ${key}`);
    assert.ok(translate(key, 'am'), `missing Amharic ${key}`);
  }
  assert.doesNotMatch(languageSource, /(?:organizerRole|vendorRole):/);
  assert.equal(translate('registrationSuccess', 'en'), 'Account created successfully. Please sign in.');
  assert.match(languageSource, /registrationSuccess: "መለያው/);
});

test('provider sign-in remains on the login page while signup provider labels are removed', () => {
  const loginSource = appSource.slice(appSource.indexOf('function LoginPage'), registrationStart);
  assert.match(loginSource, /<OAuthButtons/);
  assert.doesNotMatch(languageSource, /oauthSignUpGoogle|oauthSignUpMicrosoft/);
});
