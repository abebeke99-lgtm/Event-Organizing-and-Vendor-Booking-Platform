import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { readFile } from 'node:fs/promises';
import { renderToStaticMarkup } from 'react-dom/server';
import { setLanguage, translate } from '../src/language.js';

setLanguage('en');
import { getFooterSocialLinks, getTopBarSocialLinks } from '../src/socialLinks.js';
import SocialMediaLink from '../src/SocialMediaLink.js';
import GlobalFooter from '../src/GlobalFooter.js';
import ContactTopBar from '../src/ContactTopBar.js';

function renderFooterWithContactSettings(settings, socialEnvironment) {
  const previousDocument = globalThis.document;
  globalThis.document = { documentElement: { dataset: settings } };
  try {
    return renderToStaticMarkup(React.createElement(GlobalFooter, { socialEnvironment }));
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
}

test('footer only enables configured profile URLs', () => {
  const links = getFooterSocialLinks({
    VITE_TELEGRAM_URL: 'https://t.me/eventhub_official',
    VITE_YOUTUBE_URL: '',
    VITE_FACEBOOK_URL: 'https://facebook.com/eventhub',
    VITE_LINKEDIN_URL: 'https://linkedin.com/company/eventhub',
  });

  assert.deepEqual(links, [
    { id: 'facebook', labelKey: 'facebook', url: 'https://facebook.com/eventhub' },
    { id: 'x', labelKey: 'xSocial', url: null },
    { id: 'youtube', labelKey: 'youtube', url: null },
    { id: 'linkedin', labelKey: 'linkedin', url: 'https://linkedin.com/company/eventhub' },
    { id: 'instagram', labelKey: 'instagram', url: null },
    { id: 'telegram', labelKey: 'telegram', url: 'https://t.me/eventhub_official' },
    { id: 'whatsapp', labelKey: 'whatsapp', url: null },
  ]);
});

test('footer renders unconfigured social profiles as accessible non-links', () => {
  const links = getFooterSocialLinks({});
  assert.deepEqual(links.map(({ id }) => id), ['facebook', 'x', 'youtube', 'linkedin', 'instagram', 'telegram', 'whatsapp']);
  for (const { id, url } of links) {
    assert.equal(url, null);
    const markup = renderToStaticMarkup(React.createElement(SocialMediaLink, {
      platform: id,
      label: id,
      url,
      unconfiguredLabel: 'official profile not configured',
    }));
    assert.match(markup, /<span[^>]*role="img"/);
    assert.match(markup, /aria-disabled="true"/);
    assert.match(markup, /aria-label="[^"]+, official profile not configured"/);
    assert.doesNotMatch(markup, /href=/);
  }
});

test('platform root URLs are treated as unconfigured rather than official profiles', () => {
  const links = getFooterSocialLinks({
    VITE_TELEGRAM_URL: 'https://t.me/',
    VITE_YOUTUBE_URL: 'https://youtube.com/',
    VITE_FACEBOOK_URL: 'https://facebook.com/',
    VITE_LINKEDIN_URL: 'https://linkedin.com/',
    VITE_X_URL: 'https://x.com/',
    VITE_INSTAGRAM_URL: 'https://instagram.com/',
  });
  assert.ok(links.every(({ url }) => url === null));
});

test('footer social links reject malformed or non-HTTPS URLs', () => {
  assert.throws(
    () => getFooterSocialLinks({ VITE_TELEGRAM_URL: 'javascript:alert(1)' }),
    /VITE_TELEGRAM_URL must be a valid HTTPS URL/,
  );
  assert.throws(
    () => getFooterSocialLinks({ VITE_YOUTUBE_URL: 'http://youtube.com/' }),
    /VITE_YOUTUBE_URL must be a valid HTTPS URL/,
  );
  assert.throws(
    () => getFooterSocialLinks({ VITE_FACEBOOK_URL: 'https://example.com/eventhub' }),
    /VITE_FACEBOOK_URL must be a valid HTTPS URL/,
  );
});

test('footer includes contact details and only links verified social profiles', () => {
  const markup = renderFooterWithContactSettings(
    { supportEmail: 'support@eventhub.test', supportPhone: '+251 11 111 1111' },
    {
      VITE_TELEGRAM_URL: 'https://t.me/YOUR_CHANNEL',
      VITE_YOUTUBE_URL: 'https://youtube.com/@YOUR_CHANNEL',
      VITE_FACEBOOK_URL: 'https://facebook.com/YOUR_PAGE',
      VITE_LINKEDIN_URL: 'https://linkedin.com/company/YOUR_PAGE',
    },
  );
  assert.match(markup, /mailto:support@eventhub\.test/);
  assert.match(markup, /href="tel:\+251111111111"/);
  assert.match(markup, /t\.me\/YOUR_CHANNEL|youtube\.com\/@YOUR_CHANNEL|facebook\.com\/YOUR_PAGE|linkedin\.com\/company\/YOUR_PAGE/);
});

test('footer omits unconfigured contact details and WhatsApp', () => {
  const markup = renderToStaticMarkup(React.createElement(GlobalFooter, {
    socialEnvironment: {
      VITE_TELEGRAM_URL: '',
      VITE_YOUTUBE_URL: '',
      VITE_FACEBOOK_URL: '',
      VITE_LINKEDIN_URL: '',
    },
  }));

  assert.doesNotMatch(markup, /mailto:|href="tel:|wa\.me/);
  assert.match(markup, /aria-disabled="true"/);
});

test('footer includes configured support contact details', () => {
  const markup = renderFooterWithContactSettings({
    supportEmail: 'support@eventhub.test',
    supportPhone: '+251 11 111 1111',
  });
  assert.match(markup, /footer-bottom-contact/);
  assert.match(markup, /mailto:support@eventhub\.test/);
  assert.match(markup, /href="tel:\+251111111111"/);
});

test('footer consumes configured contact and social settings from its public layout', () => {
  const markup = renderToStaticMarkup(React.createElement(GlobalFooter, {
    contactInfo: {
      email: 'support@eventhub.test',
      phone: '+251 11 222 3333',
      socials: [{ label: 'Facebook', url: 'https://facebook.com/eventhub' }],
    },
  }));
  assert.match(markup, /mailto:support@eventhub\.test/);
  assert.match(markup, /href="tel:\+251112223333"/);
  assert.match(markup, /href="https:\/\/facebook\.com\/eventhub"/);
  assert.match(markup, /Plan\. Book\. Celebrate\./);
});

test('footer replaces technical or sensitive platform descriptions with public copy', () => {
  const markup = renderFooterWithContactSettings({
    platformDescription: 'Neon integration details 00000000-0000-0000-0000-000000000000',
  });
  assert.doesNotMatch(markup, /Neon integration details|00000000-0000-0000-0000-000000000000/);
  assert.match(markup, /One trusted marketplace for event planning/);
});

test('footer service categories link opens the service category listing', () => {
  const markup = renderToStaticMarkup(React.createElement(GlobalFooter));
  assert.match(markup, /href="\/service-categories">Service Categories<\/a>/);
});

test('footer places copyright and developer credit in the bottom bar', () => {
  const year = new Date().getFullYear();
  const markup = renderToStaticMarkup(React.createElement(GlobalFooter));
  assert.match(markup, new RegExp('class="site-footer-bottom"[^>]*>[\\s\\S]*class="footer-attribution"[^>]*>[\\s\\S]*' + year + ' EventHub\\. All Rights Reserved\\.[\\s\\S]*Developed by Bekele Abebe'));
});
test('footer attribution aligns responsively below the link columns', async () => {
  const styles = await readFile(new URL('../src/AppFooter.css', import.meta.url), 'utf8');
  const attribution = styles.match(/\.footer-attribution\s*\{([^}]*)\}/)?.[1];

  assert.ok(attribution);
  assert.match(attribution, /justify-content:\s*flex-end/);
  assert.match(styles, /\.site-footer-bottom\s*\{[^}]*border-top:\s*1px solid var\(--footer-border\)/);
});

test('footer exposes all three existing role portal routes with role labels', () => {
  const markup = renderToStaticMarkup(React.createElement(GlobalFooter));
  assert.match(markup, /href="\/admin\/login"/);
  assert.match(markup, /href="\/provider\/dashboard"/);
  assert.match(markup, /href="\/customer\/dashboard"/);
  const portalList = markup.match(/class="footer-portal-list">([\s\S]*?)<\/div><\/section>/)?.[1] || '';
  assert.equal((portalList.match(/class="footer-portal-card"/g) || []).length, 3);
  assert.match(portalList, /Admin/);
  assert.match(portalList, /Provider/);
  assert.match(portalList, /Customer/);
  assert.doesNotMatch(portalList, /Organizer|Vendor/);
});

test('social media links open safely in a new tab and expose an accessible label', () => {
  const markup = renderToStaticMarkup(React.createElement(SocialMediaLink, {
    platform: 'telegram',
    label: 'Telegram',
    url: 'https://t.me/eventhub_official',
  }));

  assert.match(markup, /href="https:\/\/t\.me\/eventhub_official"/);
  assert.match(markup, /target="_blank"/);
  assert.match(markup, /rel="noopener noreferrer"/);
  assert.match(markup, /aria-label="Telegram"/);
  assert.match(markup, /title="Telegram"/);
  assert.match(markup, /<svg[^>]*aria-hidden="true"/);
});

test('contact top bar uses server contact settings and does not invent defaults', () => {
  const markup = renderToStaticMarkup(React.createElement(ContactTopBar, {
    contactInfo: {
      email: 'support@eventhub.test',
      phone: '+251 11 111 1111',
    },
  }));

  assert.match(markup, /href="mailto:support@eventhub\.test"/);
  assert.match(markup, /aria-label="Email: support@eventhub\.test"/);
  assert.match(markup, />support@eventhub\.test<\/span>/);
  assert.match(markup, /href="tel:\+251111111111"/);
  assert.match(markup, /aria-label="Phone: \+251 11 111 1111"/);
  assert.match(markup, />\+251 11 111 1111<\/span>/);
  assert.doesNotMatch(markup, /0986481821|abebeke99@gmail\.com/);
});

test('contact top bar leaves empty contact and social settings empty', () => {
  const markup = renderToStaticMarkup(React.createElement(ContactTopBar, {
    environment: {
      VITE_TELEGRAM_URL: '',
      VITE_YOUTUBE_URL: '',
      VITE_FACEBOOK_URL: '',
      VITE_LINKEDIN_URL: '',
      VITE_X_URL: '',
      VITE_INSTAGRAM_URL: '',
    },
    contactInfo: { email: '', phone: '', socials: [] },
  }));

  assert.doesNotMatch(markup, /mailto:|href="tel:/);
  assert.match(markup, /contact-top-bar-social-icons/);
  assert.equal((markup.match(/target="_blank"/g) || []).length, 0);
  assert.doesNotMatch(markup, /wa\.me/);
  assert.match(markup, /official profile not configured/);
});

test('top bar renders configured social links in the required order', () => {
  const settings = [
    { label: 'Facebook', url: 'https://facebook.com/eventhub' },
    { label: 'Unrecognized', url: 'https://example.com/eventhub' },
    { label: 'YouTube', url: 'http://youtube.com/@eventhub' },
    { label: 'WhatsApp', url: 'https://wa.me/eventhub' },
  ];
  assert.deepEqual(getTopBarSocialLinks({}, settings), [
    { id: 'facebook', labelKey: 'facebook', url: 'https://facebook.com/eventhub' },
    { id: 'whatsapp', labelKey: 'whatsapp', url: 'https://wa.me/eventhub' },
  ]);
  const markup = renderToStaticMarkup(React.createElement(ContactTopBar, {
    environment: {},
    contactInfo: { socials: settings },
  }));
  assert.ok(markup.indexOf('EventHub on Telegram') < markup.indexOf('EventHub on Facebook'));
  assert.ok(markup.indexOf('EventHub on Facebook') < markup.indexOf('EventHub on WhatsApp'));
  assert.ok(markup.indexOf('EventHub on WhatsApp') < markup.indexOf('EventHub on LinkedIn'));
  assert.ok(markup.indexOf('EventHub on LinkedIn') < markup.indexOf('EventHub on YouTube'));
  assert.match(markup, /href="https:\/\/facebook\.com\/eventhub"/);
  assert.match(markup, /href="https:\/\/wa\.me\/eventhub"/);
  assert.doesNotMatch(markup, /example\.com|x\.com\/eventhub/);
  assert.equal((markup.match(/target="_blank"/g) || []).length, 2);
  assert.equal((markup.match(/rel="noopener noreferrer"/g) || []).length, 2);
});

test('top bar renders only valid configured HTTPS profile URLs with safe, translated links', () => {
  const environment = {
    VITE_TELEGRAM_URL: 'https://t.me/eventhub',
    VITE_YOUTUBE_URL: 'http://youtube.com/@eventhub',
    VITE_FACEBOOK_URL: 'https://facebook.com/eventhub',
    VITE_LINKEDIN_URL: 'https://example.com/company/eventhub',
    VITE_WHATSAPP_URL: 'https://wa.me/eventhub',
  };
  const markup = renderToStaticMarkup(React.createElement(ContactTopBar, { environment }));

  assert.deepEqual(getTopBarSocialLinks(environment), [
    { id: 'telegram', labelKey: 'telegram', url: 'https://t.me/eventhub' },
    { id: 'facebook', labelKey: 'facebook', url: 'https://facebook.com/eventhub' },
    { id: 'whatsapp', labelKey: 'whatsapp', url: 'https://wa.me/eventhub' },
  ]);
  assert.deepEqual(
    Array.from(markup.matchAll(/href="(https:\/\/[^"]+)"/g), ([, href]) => href),
    ['https://t.me/eventhub', 'https://facebook.com/eventhub', 'https://wa.me/eventhub'],
  );
  assert.equal((markup.match(/target="_blank"/g) || []).length, 3);
  assert.equal((markup.match(/rel="noopener noreferrer"/g) || []).length, 3);
  assert.match(markup, /aria-label="EventHub on Telegram"/);
  assert.match(markup, /title="EventHub on Telegram"/);
  assert.match(markup, /aria-label="EventHub on Facebook"/);
  assert.match(markup, /title="EventHub on Facebook"/);
  assert.doesNotMatch(markup, /http:\/\/youtube\.com|example\.com/);
  assert.doesNotMatch(markup, /youtube\.com/);
});

test('top bar supports the supplied internationalized profile URLs', () => {
  const environment = {
    VITE_TELEGRAM_URL: 'https://t.me/የአንተ_ቻናል',
    VITE_YOUTUBE_URL: 'https://youtube.com/@የአንተ_ቻናል',
    VITE_FACEBOOK_URL: 'https://facebook.com/የአንተ_ገጽ',
    VITE_LINKEDIN_URL: 'https://linkedin.com/company/የአንተ_ገጽ',
    VITE_X_URL: 'https://x.com/የአንተ_ገጽ',
    VITE_INSTAGRAM_URL: 'https://instagram.com/የአንተ_ገጽ',
  };
  const markup = renderToStaticMarkup(React.createElement(ContactTopBar, { environment }));

  assert.equal(getTopBarSocialLinks(environment).length, 4);
  assert.doesNotMatch(markup, /href="tel:|mailto:/);
  assert.equal((markup.match(/target="_blank"/g) || []).length, 4);
});

test('top bar contact and social labels are translated in Amharic', () => {
  assert.equal(translate('topBarContactInfo', 'am'), 'የመገኛ መረጃ');
  assert.equal(translate('topBarEmail', 'am'), 'ኢሜይል');
  assert.equal(translate('eventHubOn', 'am'), 'EventHub በ');
  assert.equal(translate('telegram', 'am'), 'ቴሌግራም');
  assert.equal(translate('youtube', 'am'), 'ዩቲዩብ');
  assert.equal(translate('facebook', 'am'), 'ፌስቡክ');
  assert.equal(translate('linkedin', 'am'), 'ሊንክድኢን');
  assert.equal(translate('whatsapp', 'am'), 'ዋትስአፕ');
  assert.equal(translate('xSocial', 'am'), 'X');
  assert.equal(translate('instagram', 'am'), 'ኢንስታግራም');
});

test('top bar social icon order follows the requested utility-bar order', () => {
  const links = getTopBarSocialLinks({
    VITE_TELEGRAM_URL: 'https://t.me/eventhub',
    VITE_YOUTUBE_URL: 'https://youtube.com/@eventhub',
    VITE_FACEBOOK_URL: 'https://facebook.com/eventhub',
    VITE_LINKEDIN_URL: 'https://linkedin.com/company/eventhub',
    VITE_X_URL: 'https://x.com/eventhub',
    VITE_INSTAGRAM_URL: 'https://instagram.com/eventhub',
  });

  assert.deepEqual(links.map(({ id }) => id), ['telegram', 'facebook', 'linkedin', 'youtube']);
});

test('top bar ignores invalid profile URLs without changing footer output', () => {
  assert.deepEqual(getTopBarSocialLinks({
    VITE_TELEGRAM_URL: 'https://user:password@t.me/eventhub',
    VITE_YOUTUBE_URL: 'not a URL',
    VITE_FACEBOOK_URL: 'https://facebook.com/',
    VITE_LINKEDIN_URL: 'javascript:alert(1)',
    VITE_X_URL: 'https://x.com/',
    VITE_INSTAGRAM_URL: 'https://instagram.com/',
  }).map(({ id }) => id), []);

  const footerWithProfiles = renderToStaticMarkup(React.createElement(GlobalFooter, {
    socialEnvironment: {
      VITE_TELEGRAM_URL: 'https://t.me/eventhub',
      VITE_YOUTUBE_URL: 'https://youtube.com/@eventhub',
      VITE_FACEBOOK_URL: 'https://facebook.com/eventhub',
      VITE_LINKEDIN_URL: 'https://linkedin.com/company/eventhub',
    },
  }));
  assert.match(footerWithProfiles, /t\.me\/eventhub/);
  assert.doesNotMatch(footerWithProfiles, /wa\.me\/251986481821/);
});

test('the checked-in env example exposes configured public social profile URLs', async () => {
  const expectedValues = {
    VITE_TELEGRAM_URL: '',
    VITE_YOUTUBE_URL: '',
    VITE_FACEBOOK_URL: '',
    VITE_LINKEDIN_URL: '',
    VITE_WHATSAPP_URL: '',
  };

  const contents = await readFile(new URL('../.env.example', import.meta.url), 'utf8');
  const lines = contents.split(/\r?\n/);
  for (const [key, value] of Object.entries(expectedValues)) {
    assert.ok(lines.includes(`${key}=${value}`), `.env.example should configure ${key}`);
  }
  assert.ok(!lines.some((line) => line.startsWith('VITE_CONTACT_PHONE=')), '.env.example should use central contact settings');
});
