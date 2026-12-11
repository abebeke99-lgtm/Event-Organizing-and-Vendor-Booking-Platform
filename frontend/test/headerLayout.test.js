import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const navigationSource = await readFile(new URL('../src/PublicNavigation.jsx', import.meta.url), 'utf8');
const styleSource = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
const headerStyleSource = await readFile(new URL('../src/components/Header/Header.css', import.meta.url), 'utf8');
const standaloneTopBarSource = await readFile(new URL('../src/components/Header/TopBar.jsx', import.meta.url), 'utf8');

test('public header uses a scroll-away utility bar and a sticky main bar', () => {
  assert.match(appSource, /<ContactTopBar[\s\S]*?contactInfo=\{siteContactInfo\}[\s\S]*?contactError=\{contactInfoError\}[\s\S]*?>/);
  assert.match(appSource, /<header className="site-header">/);
  assert.match(styleSource, /\.contact-top-bar\{min-height:52px;background:linear-gradient\(/);
  assert.doesNotMatch(appSource, /Plan your perfect event with confidence\./);
  assert.doesNotMatch(styleSource, /contact-top-bar-tagline/);
  assert.match(styleSource, /\.site-header\{[^}]*position:sticky;top:0;z-index:40/);
  assert.doesNotMatch(styleSource.match(/\.contact-top-bar\{([^}]*)\}/)?.[1] || '', /position:\s*(?:sticky|fixed)/);
  assert.match(styleSource, /--public-utility:var\(--theme-primary\)/);
});

test('standalone EventHub header keeps the top bar scrollable and sticks only the navbar', () => {
  const headerStyle = headerStyleSource.match(/\.eventhub-header\s*\{([^}]*)\}/)?.[1] || '';
  const navbarStyle = headerStyleSource.match(/\.eventhub-navbar\s*\{([^}]*)\}/)?.[1] || '';

  assert.doesNotMatch(headerStyle, /position:\s*sticky/);
  assert.match(navbarStyle, /position:\s*sticky/);
  assert.match(navbarStyle, /top:\s*0/);
});

test('standalone top bar places contact details before only configured social links', () => {
  assert.ok(standaloneTopBarSource.indexOf('eventhub-topbar-contact') < standaloneTopBarSource.indexOf('eventhub-topbar-socials'));
  assert.match(standaloneTopBarSource, /getTopBarSocialLinks/);
  assert.doesNotMatch(standaloneTopBarSource, /href="https?:\/\//);
});

test('main header retains its logo and navigation without the search control', () => {
  assert.match(styleSource, /\.site-header-inner\{[^}]*max-width:1560px[^}]*display:grid;grid-template-columns/);
  assert.match(appSource, /className="header-actions public-header-actions"/);
  assert.doesNotMatch(appSource, /public-search-anchor|public-global-search|header-search-panel/);
  assert.doesNotMatch(styleSource, /\.site-header[^}]*?(?<!-)width:\s*100vw/);
});

test('tablet and mobile breakpoints keep the navigation drawer available', () => {
  assert.match(styleSource, /@media\(min-width:768px\) and \(max-width:1099px\)\{[\s\S]*?\.site-nav\{[^}]*position:fixed/);
  assert.match(styleSource, /@media\(max-width:767px\)\{[\s\S]*?\.contact-top-bar-left\{width:100%;min-height:44px;flex-wrap:wrap;justify-content:center;gap:0\}[\s\S]*?\.site-nav\{[^}]*position:fixed/);
  assert.match(styleSource, /\.public-nav-backdrop\{position:fixed;inset:0/);
  assert.match(navigationSource, /document\.body\.style\.overflow = 'hidden'/);
});

test('skip-to-content and primary content targets are present on public pages', () => {
  assert.match(appSource, /className="skip-to-content" href="#main-content"/);
  assert.match(appSource, /mainTag="main"[\s\S]*?mainClassName="platform-landing"/);
  assert.match(appSource, /<Main[\s\S]*?id="main-content"/);
  assert.match(appSource, /mainClassName = 'public-main-content'/);
  assert.match(styleSource, /\.skip-to-content:focus\{transform:translateY\(0\)/);
});
