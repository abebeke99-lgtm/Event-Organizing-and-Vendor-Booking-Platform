import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { formatNotificationBadgeCount, getMissingTranslationKeys, translate } from '../src/language.js';

const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const profileDropdownSource = await readFile(new URL('../src/components/dashboard/UserProfileDropdown.jsx', import.meta.url), 'utf8');
const languageSelectorSource = await readFile(new URL('../src/components/LanguageSelector.jsx', import.meta.url), 'utf8');
const navigationSource = await readFile(new URL('../src/PublicNavigation.jsx', import.meta.url), 'utf8');
const homepageSearchSource = await readFile(new URL('../src/HomepageSearch.jsx', import.meta.url), 'utf8');
const styleSource = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
const indexSource = await readFile(new URL('../index.html', import.meta.url), 'utf8');

test('header search control is removed while homepage search remains available', () => {
  assert.doesNotMatch(appSource, /public-search-anchor|public-global-search|header-search-panel/);
  assert.match(homepageSearchSource, /className="hero-search homepage-search"/);
  assert.match(homepageSearchSource, /placeholder=\{t\('searchAll'\)\}/);
});

test('notifications remain authenticated-only and display capped unread counts', () => {
  assert.match(appSource, /isAuthenticated && authSessionState\.status === 'authenticated'[\s\S]*?PUBLIC_NOTIFICATION_ENDPOINTS\[role\]/);
  assert.doesNotMatch(appSource, /PUBLIC_NOTIFICATION_COUNT_ENDPOINTS/);
  assert.match(appSource, /api\(notificationEndpoint, \{ signal: controller\.signal \}\)\s*\.then\(\(response\) =>/);
  assert.match(appSource, /Number\.isFinite\(response\.unreadCount\)[\s\S]*response\.data\.filter\(isUnreadNotification\)\.length/);
  assert.match(appSource, /<div className="header-actions public-header-actions">/);
  assert.match(appSource, /\{notificationEndpoint && <div className="public-notification-anchor">/);
  assert.match(appSource, /className="public-notification-anchor"/);
  assert.match(appSource, /aria-expanded=\{notificationsOpen\} aria-controls="header-notifications-panel"/);
  assert.match(appSource, /setNotificationsOpen\(\(open\) => !open\)/);
  assert.match(appSource, /unreadCount > 0 && <span className="notification-count"/);
  assert.equal(formatNotificationBadgeCount(0), '0');
  assert.equal(formatNotificationBadgeCount(1), '1');
  assert.equal(formatNotificationBadgeCount(99), '99');
  assert.equal(formatNotificationBadgeCount(100), '99+');
  assert.equal(formatNotificationBadgeCount(-2), '0');
});

test('language and theme controls persist choices and expose both localized labels', async () => {
  assert.match(languageSelectorSource, /setLanguage\(nextLanguage\)/);
  assert.ok(languageSelectorSource.indexOf('setLanguage(nextLanguage)') < languageSelectorSource.indexOf('await apiClient.patch'));
  assert.match(languageSelectorSource, /if \(import\.meta\.env\.DEV\) \{\s*console\.warn\(/);
  assert.doesNotMatch(appSource, /languagePreferenceSaveFailed|language-preference-error/);
  assert.doesNotMatch(styleSource, /language-preference-error/);
  assert.doesNotMatch(await readFile(new URL('../src/language.js', import.meta.url), 'utf8'), /languagePreferenceSaveFailed/);
  assert.match(languageSelectorSource, />\s*EN\s*</);
  assert.match(languageSelectorSource, />\s*AM\s*</);
  assert.match(languageSelectorSource, /aria-pressed=\{language === 'en'\}/);
  assert.match(languageSelectorSource, /aria-pressed=\{language === 'am'\}/);
  assert.match(languageSelectorSource, /aria-label=\{translate\('languageLabel', language\)\}/);
  const flagSequences = [
    String.fromCodePoint(0x1f1ea, 0x1f1f9),
    String.fromCodePoint(0x1f1fa, 0x1f1f8),
    String.fromCodePoint(0x00f0, 0x0178, 0x2021, 0x00aa, 0x00f0, 0x0178, 0x2021, 0x00b9),
    String.fromCodePoint(0x00f0, 0x0178, 0x2021, 0x00ba, 0x00f0, 0x0178, 0x2021, 0x00b8),
  ];
  assert.ok(flagSequences.every((sequence) => !appSource.includes(sequence)));
  assert.doesNotMatch(appSource, new RegExp(String.fromCodePoint(0xfffd)));
  assert.doesNotMatch(languageSelectorSource, /language-picker-flag/);
  assert.match(indexSource, /<meta charset="UTF-8"/);
  assert.match(indexSource, /Plan · Book · Celebrate/);
  assert.match(styleSource, /\.language-picker\{[^}]*display:inline-flex/);
  assert.match(styleSource, /\.language-option:focus-visible/);
  assert.doesNotMatch(styleSource, /\.language-picker(?:-wrap)?\{[^}]*display:none/);
  assert.match(appSource, /onClick=\{\(\) => setTheme\(nextTheme\)\}/);
  assert.match(appSource, /aria-pressed=\{theme === 'dark'\}/);
  assert.match(styleSource, /html\[data-theme="dark"\] \.public-header-icon-button/);
  for (const key of ['languageLabel', 'switchToLightMode', 'switchToDarkMode']) {
    assert.ok(translate(key, 'en'), `missing English translation for ${key}`);
    assert.ok(translate(key, 'am'), `missing Amharic translation for ${key}`);
    assert.equal(getMissingTranslationKeys('am').includes(key), false, `missing Amharic translation for ${key}`);
  }
  assert.equal(translate('languageLabel', 'en'), 'Change language');
  assert.equal(translate('languageLabel', 'am'), 'ቋንቋ ቀይር');
});

test('logged-out actions switch to a role-aware account menu when signed in', () => {
  assert.match(appSource, /function renderAuthActions\(menuRef\)[\s\S]*if \(!isAuthenticated\)[\s\S]*<UserProfileDropdown/);
  assert.match(profileDropdownSource, /<details className="public-account" ref=\{containerRef\}/);
  assert.match(appSource, /<button type="button" className="public-login-button" onClick={onOpenLogin}/);
  assert.match(appSource, /<button type="button" className="public-register-button" onClick={onOpenRegister}/);
  const topBarStart = appSource.indexOf('<ContactTopBar');
  const topBarEnd = appSource.indexOf('</ContactTopBar>', topBarStart);
  const languageSelectorPosition = appSource.indexOf('<LanguageSelector user={user} />');
  const themeTogglePosition = appSource.indexOf('<ThemeToggle />');
  assert.ok(topBarStart >= 0 && themeTogglePosition > topBarStart && themeTogglePosition < topBarEnd);
  assert.ok(languageSelectorPosition > topBarStart && languageSelectorPosition < themeTogglePosition);
  assert.ok(appSource.indexOf('<LanguageSelector user={user} />', topBarEnd) === -1);
  assert.ok(appSource.indexOf('<ThemeToggle />', topBarEnd) === -1);
  assert.match(appSource, /mobileActions=\{renderAuthActions\(mobileAccountMenuRef\)\}/);
  assert.match(appSource, /public-header-auth-desktop">\{renderAuthActions\(accountMenuRef\)\}/);
  assert.match(appSource, /roleLabel=\{translate\(`\$\{mainRole\}Dashboard`, language\)\}/);
  assert.match(appSource, /profileTarget=\{profilePath\}/);
  assert.match(appSource, /settingsTarget=\{accountSettingsPath\}/);
  assert.match(appSource, /onLogout=\{\(\) => setLogoutConfirmOpen\(true\)\}/);
});

test('mobile navigation is operable, scroll-locks, restores focus, and closes on route changes', () => {
  assert.match(appSource, /aria-controls="public-primary-navigation"/);
  assert.match(navigationSource, /className=\{`site-nav \$\{mobileOpen \? 'open' : ''\}`\}/);
  assert.match(navigationSource, /document\.body\.style\.overflow = 'hidden'/);
  assert.match(navigationSource, /if \(mobileOpenRef\.current\) \{\s*onCloseMobile\(\)/);
  assert.match(navigationSource, /requestAnimationFrame\(\(\) => document\.querySelector\('\.mobile-nav-toggle'\)\?\.focus\(\)\)/);
  assert.match(navigationSource, /event\.key !== 'Tab'/);
});

test('remaining header controls have touch-sized targets and bilingual labels', () => {
  assert.match(styleSource, /\.public-header-icon-button\{[^}]*width:44px;height:44px/);
  assert.match(styleSource, /\.public-header-icon-button:focus-visible/);
  assert.match(styleSource, /\.public-login-button,.public-register-button\{min-height:44px/);
  assert.match(styleSource, /\.contact-top-bar \.language-option\{[^}]*height:40px/);
  assert.match(styleSource, /\.language-option:focus-visible/);
  assert.match(styleSource, /\.public-search-panel/);
  for (const key of ['searchAll', 'searchLoading', 'searchNoResults', 'searchFailed', 'contactInfoUnavailable', 'skipToContent', 'accountSettings', 'signOut', 'notificationsLoading', 'notificationUpdateFailed']) {
    assert.ok(translate(key, 'en'), `missing English translation for ${key}`);
    assert.ok(translate(key, 'am'), `missing Amharic translation for ${key}`);
    assert.equal(getMissingTranslationKeys('am').includes(key), false, `missing Amharic translation for ${key}`);
  }
});
