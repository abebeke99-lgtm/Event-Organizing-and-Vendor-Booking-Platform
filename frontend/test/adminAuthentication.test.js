import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { translate } from '../src/language.js';
import {
  authenticateAdministrator,
  authenticatePlatformUser,
  dashboardPathForRole,
  postLoginRedirectForRole,
  mainRoleForRole,
  getAdministratorSessionExpiredRedirect,
  getAdministratorRouteRedirect,
} from '../src/adminAuthentication.js';

const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const adminProfileSource = await readFile(new URL('../src/AdminProfile.jsx', import.meta.url), 'utf8');
const loginSource = appSource.slice(
  appSource.indexOf('function LoginPage('),
  appSource.indexOf('function EmailVerificationPage('),
);
const emailVerificationSource = appSource.slice(
  appSource.indexOf('function EmailVerificationPage('),
  appSource.indexOf('function RegisterPage('),
);
const oauthButtonsSource = appSource.slice(
  appSource.indexOf('function OAuthButtons('),
  appSource.indexOf('function oauthNoticeFromPath('),
);
const registerSource = appSource.slice(
  appSource.indexOf('function RegisterPage('),
  appSource.indexOf('function ForgotPasswordPage('),
);
const registrationValidationSource = await readFile(new URL('../src/registrationValidation.js', import.meta.url), 'utf8');
const registrationComponentsSource = await readFile(new URL('../src/components/RegistrationFormFields.jsx', import.meta.url), 'utf8');
const forgotPasswordSource = appSource.slice(
  appSource.indexOf('function ForgotPasswordPage('),
  appSource.indexOf('function SetPasswordPage('),
);

test('administrator login verifies the shared-auth session before returning an admin', async () => {
  const calls = [];
  const loginUser = { id: 12, email: 'admin@example.test', role: 'admin', isAdministrator: true };
  const sessionUser = { ...loginUser, status: 'active', roles: ['Admin'] };
  const user = await authenticateAdministrator(async (...args) => {
    calls.push(args);
    return args[0] === '/auth/login' ? { user: loginUser } : { user: sessionUser };
  }, ' Admin@Example.Test ', 'synthetic-password');

  assert.deepEqual(user, sessionUser);
  assert.equal(calls[0][0], '/auth/login');
  assert.equal(calls[1][0], '/auth/me');
});

test('login reports startup downtime only for service-unavailable responses', () => {
  assert.match(
    loginSource,
    /issue\.status === 503\s*\?\s*'The service is starting up or being updated\. Please try again shortly\.'/,
  );
  assert.doesNotMatch(loginSource, /\[500,\s*503\]/);
});

test('administrator login accepts the wrapped user response shape while verifying the cookie session', async () => {
  const loginUser = { id: 12, email: 'admin@example.test', role: 'admin', isAdministrator: true };
  const sessionUser = { ...loginUser, status: 'active', roles: ['Admin'] };
  const user = await authenticateAdministrator(async (path) => (
    path === '/auth/login'
      ? { data: { user: loginUser } }
      : { data: { user: sessionUser } }
  ), loginUser.email, 'synthetic-password');

  assert.deepEqual(user, sessionUser);
});

test('administrator login accepts named and super-administrator roles', async () => {
  for (const role of ['administrator', 'super administrator', 'super_admin']) {
    const loginUser = { id: 12, email: 'admin@example.test', role, isAdministrator: true };
    const sessionUser = { ...loginUser, role: 'admin', status: 'active', roles: ['Admin'] };
    const user = await authenticateAdministrator(async (...args) => {
      return args[0] === '/auth/login' ? { user: loginUser } : { user: sessionUser };
    }, loginUser.email, 'synthetic-password');

    assert.deepEqual(user, sessionUser);
  }
});

test('administrator login rejects a mismatched, missing, or non-admin authenticated session', async () => {
  const loginUser = { id: 12, email: 'admin@example.test', role: 'admin', isAdministrator: true };
  for (const sessionUser of [
    null,
    { id: 13, email: loginUser.email, role: 'admin', isAdministrator: true, status: 'active', roles: ['Admin'] },
    { id: 12, email: loginUser.email, role: 'customer', status: 'active', roles: ['Customer'] },
    { id: 12, email: loginUser.email, role: 'admin', isAdministrator: true, status: 'suspended', roles: ['Admin'] },
  ]) {
    const calls = [];
    await assert.rejects(
      authenticateAdministrator(async (...args) => {
        calls.push(args);
        return args[0] === '/auth/login' ? { user: loginUser } : { user: sessionUser };
      }, loginUser.email, 'synthetic-password'),
      /session could not be verified/,
    );
    assert.deepEqual(calls.map(([path]) => path), ['/auth/login', '/auth/me', '/auth/logout']);
  }
});

test('public sign-in verifies the cookie session for all supported non-admin account roles', async () => {
  for (const role of ['organizer', 'vendor', 'customer']) {
    const calls = [];
    const user = { id: 12, email: 'user@example.test', role, isAdministrator: false };
    const sessionUser = { ...user, name: 'Verified User' };
    const result = await authenticatePlatformUser(async (...args) => {
      calls.push(args);
      return args[0] === '/platform/login' ? { user } : { data: { user: sessionUser } };
    }, '  USER@Example.Test  ', 'synthetic-password');

    assert.deepEqual(result, { ...sessionUser, role: mainRoleForRole(role) });
    assert.equal(calls.length, 2);
    assert.equal(calls[0][0], '/platform/login');
    assert.deepEqual(JSON.parse(calls[0][1].body), {
      email: 'user@example.test',
      password: 'synthetic-password',
      rememberMe: false,
    });
    assert.equal(calls[1][0], '/platform/me');
  }
});

test('public sign-in accepts administrator access only when the server confirms it', async () => {
  const adminUser = {
    id: 12,
    email: 'admin@example.test',
    role: 'admin',
    isAdministrator: true,
  };
  const result = await authenticatePlatformUser(async (path) => (
    path === '/platform/login'
      ? { user: adminUser }
      : { data: { user: { ...adminUser } } }
  ), adminUser.email, 'synthetic-password');
  assert.equal(result.isAdministrator, true);
  assert.equal(result.role, 'admin');

  await assert.rejects(
    authenticatePlatformUser(async (path) => (
      path === '/platform/login'
        ? { user: { ...adminUser, isAdministrator: false } }
        : { data: { user: { ...adminUser, isAdministrator: false } } }
    ), adminUser.email, 'synthetic-password'),
    /server did not confirm a valid account and role/,
  );
});

test('public sign-in clears a cookie when session verification fails or mismatches', async () => {
  const loginUser = { id: 12, email: 'user@example.test', role: 'customer', isAdministrator: false };
  for (const sessionResponse of [
    { data: { user: null } },
    { data: { user: { ...loginUser, id: 13 } } },
    { data: { user: { ...loginUser, role: 'vendor' } } },
  ]) {
    const calls = [];
    await assert.rejects(
      authenticatePlatformUser(async (...args) => {
        calls.push(args);
        if (args[0] === '/platform/login') return { user: loginUser };
        if (args[0] === '/platform/me') return sessionResponse;
        return null;
      }, loginUser.email, 'synthetic-password'),
      /platform session could not be verified/,
    );
    assert.deepEqual(calls.map(([path]) => path), ['/platform/login', '/platform/me', '/platform/logout']);
  }
});

test('public sign-in terminates a session if session verification cannot be reached', async () => {
  const calls = [];
  await assert.rejects(
    authenticatePlatformUser(async (...args) => {
      calls.push(args);
      if (args[0] === '/platform/login') {
        return { user: { id: 12, email: 'user@example.test', role: 'customer', isAdministrator: false } };
      }
      if (args[0] === '/platform/me') throw new Error('Session verification unavailable.');
      return null;
    }, 'user@example.test', 'synthetic-password'),
    { message: 'Session verification unavailable.' },
  );
  assert.deepEqual(calls.map(([path]) => path), ['/platform/login', '/platform/me', '/platform/logout']);
});

test('administrator and platform login send the selected remember-me preference', async () => {
  const calls = [];
  const adminUser = { id: 12, email: 'admin@example.test', role: 'admin', isAdministrator: true };
  await authenticateAdministrator(async (...args) => {
    calls.push(args);
    return args[0] === '/auth/login'
      ? { user: adminUser }
      : { user: { ...adminUser, status: 'active', roles: ['Admin'] } };
  }, adminUser.email, 'synthetic-password', true);
  assert.equal(JSON.parse(calls[0][1].body).rememberMe, true);

  let platformBody;
  await authenticatePlatformUser(async (path, options) => {
    if (path === '/platform/me') {
      return { data: { user: { id: 14, email: 'user@example.test', role: 'customer', isAdministrator: false } } };
    }
    platformBody = JSON.parse(options.body);
    return { user: { id: 14, email: 'user@example.test', role: 'customer', isAdministrator: false } };
  }, 'user@example.test', 'synthetic-password', true);
  assert.equal(platformBody.rememberMe, true);
});

test('login rejects unsupported or missing roles and preserves backend errors', async () => {
  await assert.rejects(
    authenticatePlatformUser(async () => ({ user: { id: 1, role: 'unknown-role' } }), 'user@example.test', 'password'),
    /valid account and role/,
  );
  await assert.rejects(
    authenticatePlatformUser(async () => { throw new Error('This account is inactive.'); }, 'user@example.test', 'password'),
    { message: 'This account is inactive.' },
  );
});

test('login routes each role to its own dashboard', () => {
  assert.equal(dashboardPathForRole('admin'), '/admin/dashboard');
  assert.equal(dashboardPathForRole('super administrator'), '/admin/dashboard');
  assert.equal(dashboardPathForRole('super-admin'), '/admin/dashboard');
  assert.equal(dashboardPathForRole('administrator'), '/admin/dashboard');
  assert.equal(dashboardPathForRole('organizer'), '/provider/dashboard');
  assert.equal(dashboardPathForRole('event_organizer'), '/provider/dashboard');
  assert.equal(dashboardPathForRole('vendor'), '/provider/dashboard');
  assert.equal(dashboardPathForRole('provider'), '/provider/dashboard');
  assert.equal(dashboardPathForRole('customer'), '/customer/dashboard');
  assert.equal(dashboardPathForRole('unknown'), '/login');
  assert.equal(postLoginRedirectForRole('customer', '/my-bookings'), '/customer/dashboard');
  assert.equal(postLoginRedirectForRole('customer', ''), '/customer/dashboard');
  assert.equal(postLoginRedirectForRole('provider', '/vendor-application'), '/vendor-application');
  assert.equal(postLoginRedirectForRole('provider', ''), '/provider/dashboard');
  assert.deepEqual(
    ['super_administrator', 'administrator', 'organizer', 'vendor', 'customer', 'unknown']
      .map(mainRoleForRole),
    ['admin', 'admin', 'provider', 'provider', 'customer', null],
  );
});

test('administrator routes preserve the dedicated login and protect the dashboard', () => {
  assert.equal(getAdministratorRouteRedirect('/admin/login'), null);
  assert.equal(getAdministratorRouteRedirect('/admin/dashboard', { role: 'admin' }), null);
  assert.equal(getAdministratorRouteRedirect('/admin/dashboard', { role: 'admin', isAdministrator: false }), null);
  assert.equal(getAdministratorRouteRedirect('/admin/login', { role: 'admin', isAdministrator: true }), '/admin/dashboard');
  assert.equal(getAdministratorRouteRedirect('/admin', null), '/admin/login');
  assert.equal(getAdministratorRouteRedirect('/admin', { role: 'admin', isAdministrator: true }), null);
  assert.equal(getAdministratorRouteRedirect('/admin', { role: 'customer' }), null);
  assert.equal(getAdministratorRouteRedirect('/login', null), null);
});

test('expired administrator sessions route to the localized admin sign-in notice', () => {
  assert.equal(getAdministratorSessionExpiredRedirect('/admin/users'), '/admin/login?sessionExpired=1');
  assert.equal(getAdministratorSessionExpiredRedirect('/admin/login'), '/admin/login?sessionExpired=1');
  assert.equal(getAdministratorSessionExpiredRedirect('/customer/dashboard'), null);
  assert.match(loginSource, /queryParams\.get\('sessionExpired'\)/);
  assert.match(appSource, /getAdministratorSessionExpiredRedirect\(window\.location\.pathname\)/);
  assert.equal(translate('runtimeSessionExpired', 'en'), 'Your session has expired. Please sign in again.');
  assert.equal(translate('runtimeSessionExpired', 'am'), 'የግባት ጊዜዎ አልቋል። እባክዎ እንደገና ይግቡ።');
});

test('login button shows one label, one spinner, and the localized success state', () => {
  assert.match(loginSource, /disabled=\{busy \|\| loginSuccessful\} aria-busy=\{busy\}/);
  assert.match(loginSource, /loginSuccessful\s*\?\s*t\('signedIn'\)/);
  assert.equal((loginSource.match(/className="login-loading-spinner"/g) || []).length, 1);
  assert.doesNotMatch(loginSource, /login-notification|notification\.innerHTML/);
});

test('unified login includes localization without quick logins or developer credit', () => {
  assert.match(loginSource, /type=\{showPassword \? 'text' : 'password'\}/);
  assert.match(loginSource, /aria-label=\{t\(showPassword \? 'hidePassword' : 'showPassword'\)\}/);
  assert.match(loginSource, /REGISTRATION_PENDING_APPROVAL/);
  assert.match(loginSource, /EMAIL_VERIFICATION_REQUIRED/);
  assert.match(loginSource, /error && <div/);
  assert.match(loginSource, /translateText\(error, language\)/);
  assert.match(loginSource, /isPendingApproval \|\| isEmailVerificationRequired \? 'warning' : 'error'/);
  assert.match(loginSource, /isPendingApproval \|\| isEmailVerificationRequired \? 'status' : 'alert'/);
  assert.match(loginSource, /pendingVerificationStatus/);
  assert.match(loginSource, /pendingApprovalLoginMessage/);
  assert.doesNotMatch(loginSource, /emailVerificationRequiredMessage|login-email-verification-message|href="\/verify-email"|onNavigate\('\/verify-email'\)/);
  assert.doesNotMatch(loginSource, /login-email-verification-form|verification-code|verification-email|<section className="login-email-verification"/);
  assert.match(emailVerificationSource, /platform\/account\/verification\/resend/);
  assert.match(emailVerificationSource, /platform\/account\/verification\/verify/);
  assert.match(emailVerificationSource, /login-email-verification/);
  assert.match(appSource, /routePath === '\/verify-email'\) return <EmailVerificationPage onNavigate=\{navigatePublic\} \/>/);
  assert.match(loginSource, /disabled=\{busy\}/);
  assert.match(loginSource, /t\('rememberMe'\)/);
  assert.match(loginSource, /navigateBrowserPath\('\/forgot-password'\)/);
  assert.match(loginSource, /navigateBrowserPath\('\/register'\)/);
  assert.match(loginSource, /languageSelector=\{administrator \? <LanguageSelector\/> : undefined\}/);
  assert.match(loginSource, /className=\{administrator \? 'admin-login-auth-layout login-auth-layout auth-showcase-layout' : 'login-auth-layout auth-showcase-layout'\}/);
  assert.match(loginSource, /!administrator && <div className="login-back-home-footer">\s*<a className="login-back-home" href="\/" onClick=\{\(event\) => \{\s*event\.preventDefault\(\);\s*onNavigate\('\/'\);/);
  assert.match(loginSource, /<Home size=\{17\} aria-hidden="true"\/><span>\{t\('backToHome'\)\}<\/span>/);
  assert.ok(loginSource.indexOf('className="login-back-home-footer"') > loginSource.indexOf('className="login-account-links"'));
  assert.doesNotMatch(loginSource, /className="auth-home-footer"/);
  assert.match(loginSource, /showBrandingContent=\{false\}/);
  assert.match(loginSource, /showBackgroundImage=\{false\}/);
  assert.match(loginSource, /className="modern-login-card"/);
  assert.match(loginSource, /t\('loginCardSubtitle'\)/);
  assert.match(loginSource, /className="sr-only">\{t\('emailAddress'\)\}<\/span>/);
  assert.match(loginSource, /t\('signIn'\)/);
  assert.match(loginSource, /disabledProviders=\{administrator \? \[\] : oauthAvailability\.disabledProviders\}/);
  assert.match(loginSource, /noValidate/);
  assert.match(loginSource, /login-loading-spinner/);
  assert.doesNotMatch(loginSource, /authorized-access-banner|authorizedAccessOnly|authorizedAccessSupporting|🔒/);
  assert.match(loginSource, /t\('noAccount'\)/);
  assert.match(loginSource, /intent=\{administrator \? 'admin-login' : 'login'\}/);
  assert.match(loginSource, /window\.history\.replaceState/);
  assert.match(loginSource, /oauth-callback-notice/);
  assert.match(loginSource, /setAccountNotFound\(issue\.status === 404/);
  assert.match(loginSource, /onNavigate = navigateBrowserPath/);
  assert.match(loginSource, /onNavigate\(targetPath\)/);
  assert.match(loginSource, /clearTimeout\(timeout\)/);
  assert.match(appSource, /routePath === '\/login'[\s\S]*?<LoginPage onLogin=\{loginPublic\}[\s\S]*?<AIChatWidget user=\{null\}/);
  assert.doesNotMatch(loginSource, /oauth(Facebook|Apple)|Continue with Facebook|Continue with Apple/);
  assert.equal(translate('loginHeading', 'en'), 'Welcome back');
  assert.equal(translate('loginSubtitle', 'en'), 'Sign in to manage your events, guests, and bookings.');
  assert.equal(translate('loginEntrySubtitle', 'en'), 'Enter your email and password to continue');
  assert.equal(translate('loginWelcomeTitle', 'am'), 'እንኳን ተመለሱ!');
  assert.equal(translate('loginEmailPlaceholder', 'am'), 'የኢሜይል አድራሻ ያስገቡ');
  assert.equal(translate('rememberMe', 'am'), 'አስታውሰኝ');
  assert.equal(translate('authFeatureGuests', 'am'), 'የእንግዳ ዝርዝሮች');
  assert.doesNotMatch(loginSource, /Quick login|quick-login|eventflow\.test|AuthBrand|Developer credit|login-credit/);
  assert.match(appSource, /Back to Home/);
  assert.equal(translate('showPassword', 'en'), 'Show password');
  assert.equal(translate('hidePassword', 'en'), 'Hide password');
  assert.equal(translate('pendingApprovalLoginMessage', 'en'), 'Your registration was successful. Your account is currently pending administrator approval. You will be able to access your dashboard after approval.');
  assert.equal(translate('pendingVerificationStatus', 'en'), 'Pending Verification');
  assert.equal(translate('pendingApprovalLoginMessage', 'am'), 'የመለያዎ ምዝገባ ተሳክቷል። ነገር ግን በአስተዳዳሪ ፈቃድ ላይ እየጠበቁ ነው። የአስተዳዳሪ ፈቃድ እስኪያገኙ ድረስ ወደ Dashboard መግባት አይችሉም።');
  assert.equal(translate('pendingVerificationStatus', 'am'), 'ማረጋገጫ በመጠባበቅ ላይ');
  assert.equal(translate('emailVerificationInstructions', 'en'), 'Email verification is separate from administrator approval. Request a code and enter it below.');
  assert.equal(translate('emailVerificationInstructions', 'am'), 'የኢሜይል ማረጋገጫ ከአስተዳዳሪ ማጽደቅ የተለየ ነው። ኮድ ይጠይቁና ከታች ያስገቡ።');
  assert.doesNotMatch(appSource, /function AdminLogin|function Login\(/);
  assert.match(appSource, /routePath === '\/admin\/login'/);
  assert.match(appSource, /routePath === '\/admin\/login'[\s\S]*?return <PublicSiteLayout[\s\S]*?<LoginPage onLogin=\{loginAdministrator\} onOAuthLink=\{linkAdministratorOAuth\} onNavigate=\{navigatePublic\} administrator \/>/);
  assert.match(appSource, /issue\?\.code === 'ADMIN_LOGIN_REQUIRED'[\s\S]*navigatePublic\('\/admin\/login'\)/);
  assert.match(oauthButtonsSource, /allowedProviders = \['google', 'microsoft'\]/);
  assert.match(oauthButtonsSource, /aria-busy=\{busy\}/);
  assert.match(oauthButtonsSource, /aria-label=\{/);
  assert.match(oauthButtonsSource, /setBusyProvider\(provider\)/);
  assert.doesNotMatch(oauthButtonsSource, /\/platform\/oauth\/providers|facebook|apple|NotConfigured/);
  assert.match(loginSource, /oauthNoticeFromPath\([\s\S]*callbackError\.reason[\s\S]*callbackError\.provider/);
  assert.match(loginSource, /api\('\/platform\/oauth\/providers'/);
  assert.doesNotMatch(appSource, /function (?:Customer|Organizer|Vendor)Login/);
});

test('public Customer and Provider login supports email and password with optional OAuth while Admin login remains unchanged', () => {
  assert.doesNotMatch(appSource, /'\/login': <LoginPage/);
  assert.match(appSource, /if \(routePath === '\/login'\) return <PublicSiteLayout[\s\S]*?<LoginPage onLogin=\{loginPublic\}/);
  assert.match(appSource, /onOAuthLink=\{linkPublicOAuth\}/);
  assert.equal((appSource.match(/function LoginPage\(/g) || []).length, 1);
  assert.match(loginSource, /showPanelLogo=\{false\}/);
  assert.match(loginSource, /showLogo=\{false\}/);
  assert.match(loginSource, /type="email" name="email" autoComplete=\{administrator \|\| pendingLink \? 'username' : 'email'\}/);
  assert.match(loginSource, /placeholder=\{administrator \? t\('loginEmailPlaceholder'\) : t\('emailAddress'\)\}/);
  assert.match(loginSource, /nextFieldErrors\.email = t\('validEmailRequired'\)/);
  assert.doesNotMatch(loginSource, /usernameOrEmail|validLoginIdentifier|isValidRegistrationPhone/);
  assert.match(loginSource, /showSocialLogin = true/);
  assert.match(loginSource, /\{showSocialLogin && <>[\s\S]*?<OAuthButtons/);
  assert.match(appSource, /authenticatePlatformUser\(api, email, password, rememberMe\)/);
  assert.match(appSource, /return <PublicSiteLayout[\s\S]*?<LoginPage onLogin=\{loginAdministrator\}[\s\S]*?administrator \/>/);
});

test('registration uses the shared layout for customer-only signup without password confirmation', () => {
  assert.doesNotMatch(registerSource, /languageSelector=/);
  assert.match(registerSource, /className="registration-auth-layout\s/);
  assert.doesNotMatch(registerSource, /t\('registerAsRole'\)/);
  assert.match(registerSource, /noValidate/);
  assert.match(registrationValidationSource, /email: !email/);
  assert.match(registrationValidationSource, /validEmailRequired/);
  assert.match(registrationComponentsSource, /minLength = 8/);
  assert.match(registrationComponentsSource, /maxLength = 72/);
  assert.match(registrationValidationSource, /registrationPasswordRequired/);
  assert.match(registrationValidationSource, /registrationPasswordMinimum/);
  assert.match(registerSource, /accountType:\s*'customer'/);
  assert.doesNotMatch(registerSource, /RoleRadio|registration-role-provider|name="accountType"/);
  assert.doesNotMatch(registrationValidationSource, /accountType/);
  assert.match(registrationValidationSource, /registrationPasswordRequirements/);
  assert.ok(translate('registrationPasswordRequirements', 'en'));
  assert.ok(translate('registrationPasswordRequirements', 'am'));
  assert.doesNotMatch(registerSource, /passwordRules\.map/);
  assert.doesNotMatch(registerSource, /oauth-divider/);
  assert.match(registrationValidationSource, /registrationPasswordMinimum/);
  assert.match(registrationValidationSource, /registrationPasswordTooLong/);
  assert.doesNotMatch(registerSource, /\/\[\^A-Za-z0-9\]\//);
  assert.match(registerSource, /disabled=\{busy \|\| !registrationEnabled \|\| !registrationValid\}/);
  assert.match(registerSource, /registration-login-link/);
});

test('forgot password omits the language picker and keeps localized email validation', () => {
  assert.doesNotMatch(forgotPasswordSource, /LanguageSelector/);
  assert.doesNotMatch(forgotPasswordSource, /step === 1 \? t\('resetEmailCopy'\)/);
  assert.match(forgotPasswordSource, /className="auth-showcase-layout reset-auth-layout"/);
  assert.match(forgotPasswordSource, /<AuthCard className="reset-card" showLogo=\{false\}>/);
  assert.match(forgotPasswordSource, /t\('registrationEmailRequired'\)/);
  assert.match(forgotPasswordSource, /t\('validEmailRequired'\)/);
  assert.match(forgotPasswordSource, /placeholder="name@example\.com"/);
  assert.notEqual(translate('validEmailRequired', 'am'), translate('validEmailRequired', 'en'));
});

test('admin profile retains secure email and password controls', () => {
  assert.match(adminProfileSource, /apiClient\.post\('\/admin\/profile\/email-change'/);
  assert.match(adminProfileSource, /apiClient\.post\('\/admin\/profile\/email-change\/verify'/);
  assert.match(adminProfileSource, /apiClient\.post\('\/admin\/profile\/password'/);
  assert.match(adminProfileSource, /minLength=\{passwordPolicy\.rules\?\.minLength \|\| 8\}/);
  assert.match(adminProfileSource, /maxLength=\{passwordPolicy\.rules\?\.maxLength \|\| 72\}/);
  assert.match(adminProfileSource, /PasswordPolicyChecklist password=\{password\.newPassword\} rules=\{passwordPolicy\.rules\}/);
  assert.match(adminProfileSource, /aria-pressed=\{visible\}/);
  assert.match(adminProfileSource, /aria-label=\{label\}/);
});
