import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { readFile } from 'node:fs/promises';
import { renderToStaticMarkup } from 'react-dom/server';
import ContactTopBar from '../src/ContactTopBar.js';
import { getMissingTranslationKeys, setLanguage, translate } from '../src/language.js';

setLanguage('en');

const navigationSource = await readFile(new URL('../src/PublicNavigation.jsx', import.meta.url), 'utf8');
const styleSource = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');

test('public header contact links use configured backend contact details', () => {
  const markup = renderToStaticMarkup(React.createElement(ContactTopBar, {
    contactInfo: { phone: '+251 11 123 4567', email: 'support@example.com' },
  }));

  assert.match(markup, /href="tel:\+251111234567"/);
  assert.match(markup, /href="mailto:support@example\.com"/);
  assert.match(markup, />\+251 11 123 4567<\/span>/);
  assert.match(markup, />support@example\.com<\/span>/);
  assert.doesNotMatch(markup, /0986481821|abebeke99@gmail\.com/);
});

test('public header exposes contact loading, empty, and retry states', () => {
  const loadingMarkup = renderToStaticMarkup(React.createElement(ContactTopBar, {
    contactLoading: true,
  }));
  const retryMarkup = renderToStaticMarkup(React.createElement(ContactTopBar, {
    contactError: true,
    onRetryContact() {},
  }));

  assert.match(loadingMarkup, new RegExp(translate('loadingContactInfo', 'en')));
  assert.match(retryMarkup, /role="status"/);
  assert.match(retryMarkup, new RegExp(translate('retry', 'en')));
});

test('contact details lead the left-side group and social icons follow the email', () => {
  const markup = renderToStaticMarkup(React.createElement(ContactTopBar, {
    contactInfo: {
      socials: [
        { label: 'Facebook', url: 'https://facebook.com/eventhub' },
        { label: 'WhatsApp', url: 'https://wa.me/251986481821' },
        { label: 'LinkedIn', url: 'https://linkedin.com/company/eventhub' },
        { label: 'YouTube', url: 'https://youtube.com/@eventhub' },
      ],
    },
    children: React.createElement('span', { id: 'language-switcher' }, 'English'),
  }));
  const leftContent = markup.match(/<div class="contact-top-bar-left">([\s\S]*?)<\/div>/)?.[1] || '';
  const actionsContent = markup.match(/<div class="contact-top-bar-actions">([\s\S]*?)<\/div>/)?.[1] || '';

  assert.match(leftContent, /contact-top-bar-info/);
  assert.match(leftContent, /contact-top-bar-social-icons/);
  assert.doesNotMatch(markup, /Plan your perfect event with confidence\.|contact-top-bar-tagline/);
  for (const url of [
    'https://facebook.com/eventhub',
    'https://wa.me/251986481821',
    'https://linkedin.com/company/eventhub',
    'https://youtube.com/@eventhub',
  ]) {
    assert.ok(markup.includes(`href="${url}"`), `missing configured social URL ${url}`);
  }
  assert.doesNotMatch(markup, /href="https:\/\/t\.me\//);
  assert.doesNotMatch(actionsContent, /utility-divider|contact-top-bar-actions-divider/);
  assert.ok(actionsContent.indexOf('id="language-switcher"') > -1);
  assert.match(styleSource, /\.contact-top-bar \.language-picker\{[^}]*border:0;[^}]*box-shadow:none;/);
  assert.match(styleSource, /\.language-picker-flag\{[^}]*border:0;[^}]*border-radius:0;[^}]*box-shadow:none(?:;|})/);
  assert.doesNotMatch(styleSource, /utility-divider/);
});

test('mobile drawer shows full central contact details with tappable links', () => {
  assert.doesNotMatch(navigationSource, /PUBLIC_SITE_SETTINGS/);
  assert.match(navigationSource, /String\(contactInfo\.phone \|\| ''\)\.trim\(\)/);
  assert.match(navigationSource, /String\(contactInfo\.email \|\| ''\)\.trim\(\)/);
  assert.match(navigationSource, /href=\{phoneHref\}[\s\S]*?<span>\{phone\}<\/span>/);
  assert.match(navigationSource, /href=\{emailHref\}[\s\S]*?<span>\{email\}<\/span>/);
  assert.match(styleSource, /@media\(max-width:767px\)\{[\s\S]*?\.contact-top-bar-info\{width:100%;flex:0 1 auto;flex-wrap:wrap;justify-content:center;gap:0\}[\s\S]*?\.contact-top-bar-item span\{display:inline;max-width:calc\(100vw - 120px\)/);
  assert.match(styleSource, /\.contact-top-bar-item span\{[^}]*overflow:hidden;text-overflow:ellipsis/);
  assert.match(styleSource, /\.contact-top-bar a:focus-visible/);
});

test('tablet contact text stays visible and the top bar can wrap into a second row', () => {
  const tabletStyles = styleSource.match(/@media\(min-width:768px\) and \(max-width:1099px\)\{([\s\S]*?)\n\}/)?.[1] || '';
  assert.match(tabletStyles, /\.contact-top-bar-inner\{flex-wrap:wrap/);
  assert.match(tabletStyles, /\.contact-top-bar-left\{flex:0 0 auto\}/);
  assert.match(tabletStyles, /\.contact-top-bar-actions\{flex:0 1 690px/);
  assert.doesNotMatch(tabletStyles, /\.contact-top-bar-item span\{display:none\}/);
});

test('contact labels have English and Amharic translations', () => {
  for (const key of ['topBarPhone', 'topBarEmail', 'topBarContactInfo']) {
    assert.ok(translate(key, 'en'), `missing English translation for ${key}`);
    assert.ok(translate(key, 'am'), `missing Amharic translation for ${key}`);
    assert.equal(getMissingTranslationKeys('am').includes(key), false, `missing Amharic translation for ${key}`);
  }
});
