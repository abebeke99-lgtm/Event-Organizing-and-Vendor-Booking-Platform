import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { translate } from '../src/language.js';
import { getRegistrationPasswordValidation, validateRegistrationForm } from '../src/registrationValidation.js';

const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const languageSource = await readFile(new URL('../src/language.js', import.meta.url), 'utf8');
const registrationComponentsSource = await readFile(new URL('../src/components/RegistrationFormFields.jsx', import.meta.url), 'utf8');
const registrationValidationSource = await readFile(new URL('../src/registrationValidation.js', import.meta.url), 'utf8');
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

test('public registration only renders customer fields and excludes role selection and password confirmation', () => {
  const fields = [...registrationSource.matchAll(/name="(fullName|email|phone|accountType|password|acceptedTerms)"/g)]
    .map((match) => match[1]);
  assert.deepEqual(fields, ['fullName', 'email', 'phone', 'password', 'acceptedTerms']);
  assert.match(registrationSource, /label=\{t\('registrationFullName'\)\}/);
  assert.doesNotMatch(registrationSource, /registrationFullNameOptional/);
  assert.match(registrationSource, /name="fullName"[\s\S]*type="text"[\s\S]*required/);
  assert.match(registrationSource, /label=\{t\('registrationEmailAddress'\)\}/);
  assert.doesNotMatch(registrationSource, /registrationEmailOptional/);
  assert.match(registrationSource, /name="email"[\s\S]*type="email"[\s\S]*?required/);
  assert.match(registrationSource, /registrationPhoneLabel/);
  assert.match(registrationSource, /registrationPhonePlaceholder/);
  assert.match(registrationSource, /name="phone"[\s\S]*type="tel"[\s\S]*?required/);
  assert.match(registrationSource, /name="acceptedTerms"[\s\S]*type="checkbox"[\s\S]*?required/);
  assert.doesNotMatch(registrationSource, /RoleRadio|registration-role-provider|name="accountType"|name="confirmPassword"/);
  assert.doesNotMatch(registrationSource, /value="vendor"/);
  assert.match(registrationSource, /acceptedTerms: false/);
  assert.match(registrationSource, /registerNow/);
  assert.match(registrationSource, /alreadyHaveAccount/);
  assert.match(registrationSource, /<PasswordInput[\s\S]*name="password"/);
  assert.match(registrationSource, /className="registration-form grid grid-cols-1 gap-4 sm:grid-cols-2"/);
  assert.match(registrationSource, /className="flex min-h-11 items-start gap-3/);
  assert.match(registrationSource, /href="\/terms" target="_blank" rel="noopener noreferrer"/);
  assert.match(registrationSource, /<Sparkles size=\{14\}/);
  assert.match(registrationSource, /Icon=\{UserRound\}/);
  assert.match(registrationSource, /Icon=\{Mail\}/);
  assert.match(registrationSource, /Icon=\{Phone\}/);
  assert.match(registrationSource, /Icon=\{LockKeyhole\}/);
  assert.match(registrationSource, /registrationNamePlaceholder/);
  assert.match(registrationSource, /registrationEmailPlaceholder/);
  assert.match(registrationValidationSource, /registrationPasswordRequirements/);
  assert.ok(translate('registrationPasswordRequirements', 'en'));
  assert.ok(translate('registrationPasswordRequirements', 'am'));
  assert.doesNotMatch(registrationSource, /passwordRules\.map|registrationPasswordRule/);
  assert.match(registrationSource, /onClick=\{\(\) => navigateBrowserPath\('\/login'\)\}/);
  assert.match(registrationSource, /<AuthHomeLink \/>/);
  assert.match(registrationSource, /showBrandingContent=\{false\}/);
  assert.match(registrationSource, /disabled=\{busy \|\| !registrationEnabled \|\| !registrationValid\}/);
  assert.match(registrationSource, /role="alert"/);
  assert.match(registrationSource, /submitRegistration\(\)\} disabled=\{busy\}/);
  assert.match(registrationSource, /registration-terms-error/);
  assert.match(registrationSource, /registrationPendingApproval/);
  assert.match(registrationSource, /emailVerificationConfigured === false/);
  assert.match(registrationSource, /emailVerificationAdminWarning/);
  assert.doesNotMatch(registrationSource, /EMAIL_VERIFICATION_UNAVAILABLE|EMAIL_DELIVERY_FAILED|emailVerificationConfigurationMissing/);
  assert.match(registrationSource, /finally\s*\{\s*setBusy\(false\);\s*\}/);
  assert.doesNotMatch(registrationSource, /OAuthButtons|oauth-divider|oauthSignUp/);
  assert.match(registrationComponentsSource, /export function FormField/);
  assert.match(registrationComponentsSource, /export function PasswordInput/);
  assert.match(registrationComponentsSource, /type="button"[\s\S]*aria-label=\{visible \? hideLabel : showLabel\}/);
  assert.match(registrationComponentsSource, /setVisible\(\(current\) => !current\)/);
  assert.doesNotMatch(registrationComponentsSource, /export function RoleRadio/);
});

test('public registration always requests Customer and requires pending admin review', () => {
  assert.match(registrationSource, /accountType:\s*'customer'/);
  assert.match(registrationHandlerSource, /accountType: 'customer'/);
  assert.match(registrationHandlerSource, /registrationPending/);
  assert.match(registrationHandlerSource, /registrationReviewStatus !== 'pending'/);
  assert.match(registrationHandlerSource, /response\.data\.role !== 'customer'/);
  assert.match(registrationHandlerSource, /api\('\/platform\/register'/);
});

test('registration request omits password confirmation and sends legal acceptance without exposing SMTP settings', () => {
  assert.doesNotMatch(registrationSource, /confirmPassword/);
  assert.doesNotMatch(registrationHandlerSource, /confirmPassword/);
  assert.match(registrationHandlerSource, /JSON\.stringify\(\{/);
  assert.match(registrationHandlerSource, /acceptedTerms/);
  assert.doesNotMatch(registrationHandlerSource, /SMTP_HOST|SMTP_PASSWORD|username|termsAccepted/);
});

test('Customer registration validation keeps password rules and required terms without role or confirmation inputs', () => {
  const validForm = {
    fullName: 'Hana Bekele',
    email: 'hana@example.test',
    phone: '0986481821',
    password: 'StrongPass123',
    acceptedTerms: true,
  };
  assert.deepEqual(validateRegistrationForm(validForm), {
    fullName: '',
    email: '',
    phone: '',
    password: '',
    acceptedTerms: '',
  });
  assert.equal(validateRegistrationForm({ ...validForm, acceptedTerms: false }).acceptedTerms, 'termsAcceptanceRequired');
  for (const password of ['Short1', 'lowercase12', 'UPPERCASE12', 'NoNumber!']) {
    assert.ok(getRegistrationPasswordValidation(password).errorKey);
  }
  assert.equal(getRegistrationPasswordValidation('StrongPass123').errorKey, '');
});

test('successful registration only shows pending review and never authenticates the new account', () => {
  assert.match(registrationSource, /registrationComplete \? <section/);
  assert.match(registrationSource, /registrationPendingStatus/);
  assert.doesNotMatch(registrationSource, /onRegistrationComplete|verifyRegistrationEmail|resendRegistrationEmail/);
  assert.doesNotMatch(registrationHandlerSource, /setAuthenticated|setUser\(|registrationSucceeded/);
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

test('signup and pending-review labels are translated in English and Amharic', () => {
  for (const key of ['createAccountHeading', 'fullName', 'emailAddress', 'registrationFullName', 'registrationEmailAddress', 'registrationFullNameRequired', 'registrationEmailRequired', 'registrationPhoneLabel', 'registrationPhonePlaceholder', 'registrationNamePlaceholder', 'registrationEmailPlaceholder', 'registrationCustomerDescription', 'registrationProviderDescription', 'phoneNumber', 'accountType', 'customerRole', 'providerRole', 'confirmPassword', 'acceptTerms', 'termsAcceptancePrefix', 'termsAcceptanceSuffix', 'termsAcceptanceRequired', 'password', 'registerNow', 'tryAgain', 'registrationServerError', 'emailVerificationUnavailable', 'emailVerificationAdminWarning', 'emailVerificationStatusError', 'configureEmailVerification', 'alreadyHaveAccount', 'registrationSuccess', 'registrationPendingApproval', 'registrationAccountStatus', 'registrationPendingStatus', 'registrationDuplicateAccount']) {
    assert.ok(translate(key, 'en'), `missing English ${key}`);
    assert.ok(translate(key, 'am'), `missing Amharic ${key}`);
  }
  assert.equal(translate('acceptTerms', 'en'), 'I agree to the Terms and Conditions.');
  assert.equal(translate('providerRole', 'en'), 'Provider');
  for (const key of [
    'registrationEyebrow',
    'registrationIntro',
    'registrationFullName',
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
    'registrationPasswordRuleLength',
    'registrationPasswordRuleUppercase',
    'registrationPasswordRuleLowercase',
    'registrationPasswordRuleNumber',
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
  assert.match(translate('registrationSuccess', 'en'), /administrator approval/i);
  assert.match(languageSource, /registrationPendingApproval: "ምዝገባዎ ተልኳል/);
});

test('provider sign-in remains on the login page while signup provider labels are removed', () => {
  const loginSource = appSource.slice(appSource.indexOf('function LoginPage'), registrationStart);
  assert.match(loginSource, /<OAuthButtons/);
  assert.match(loginSource, /getConfiguredOAuthProviders\(response\)/);
  assert.match(loginSource, /oauthAvailability\.status === 'unconfigured'/);
  assert.match(loginSource, /allowedProviders={oauthAvailability\.providers}/);
  assert.doesNotMatch(appSource, /showSocialLogin=\{false\}/);
  assert.doesNotMatch(languageSource, /oauthSignUpGoogle|oauthSignUpMicrosoft/);
});
