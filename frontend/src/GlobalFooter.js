import React, { createElement as h } from 'react';
import { BriefcaseBusiness, Mail, Phone, ShieldCheck, UserRound } from 'lucide-react';
import { translate, useLanguage } from './language.js';
import { getTopBarSocialLinks } from './socialLinks.js';
import SocialMediaLink from './SocialMediaLink.js';
import BrandLogo from './components/common/BrandLogo.js';
import { getEventHubSocialEnvironment } from './siteConfig.js';

const FOOTER_SOCIAL_ORDER = ['facebook', 'youtube', 'linkedin', 'telegram', 'whatsapp'];

const PORTALS = [
  { role: 'admin', title: 'administration', path: '/admin/login', Icon: ShieldCheck },
  { role: 'provider', title: 'manageServices', path: '/provider/dashboard', Icon: BriefcaseBusiness },
  { role: 'customer', title: 'myBookings', path: '/customer/dashboard', Icon: UserRound },
];

function getPublicPlatformDescription(value, fallback) {
  const description = String(value || '').trim();
  const technicalOrSensitive = /\b(?:neon|database|postgres(?:ql)?|mysql|sqlite|redis|integration|debug(?:ging)?|development|stack trace|localhost|api key|secret|credential|password|connection string)\b|(?:https?|postgres|mysql|redis|mongodb):\/\/|\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b[A-Za-z0-9_-]{32,}\b/i;
  return !description || description.length > 280 || technicalOrSensitive.test(description)
    ? fallback
    : description;
}

export default function GlobalFooter({ socialEnvironment, contactInfo = {} }) {
  const language = useLanguage();
  const branding = typeof document === 'undefined' ? {} : document.documentElement.dataset;
  const platformName = branding.platformName || 'EventHub';
  const platformDescription = getPublicPlatformDescription(
    branding.platformDescription,
    translate('footerDescription', language),
  );
  const email = String(contactInfo.email || branding.supportEmail || '').trim();
  const phone = String(contactInfo.phone || branding.supportPhone || '').trim();
  const emailHref = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? `mailto:${email}` : '';
  const phoneHref = /^[+\d().\-\s]+$/.test(phone) ? `tel:${phone.replace(/[^\d+]/g, '')}` : '';
  const environment = { ...getEventHubSocialEnvironment(), ...(socialEnvironment || {}) };
  const configuredSocialLinks = new Map(
    getTopBarSocialLinks(environment, contactInfo.socials).map(({ id, url }) => [id, url]),
  );
  const currentYear = new Date().getFullYear();

  const brand = h('section', { className: 'footer-column footer-brand-column', 'aria-label': platformName },
    h('div', { className: 'footer-brand-lockup' },
      h(BrandLogo, { className: 'footer-brand-logo-link', size: '72px', linkTo: '/' }),
      h('div', { className: 'footer-brand-copy' },
        h('strong', null, platformName),
        h('span', null, translate('eventHubTagline', language)))),
    h('p', { className: 'footer-description' }, platformDescription),
    h('span', { className: 'footer-gold-divider', 'aria-hidden': 'true' }));

  const explore = h('nav', { className: 'footer-column', 'aria-label': translate('explore', language) },
    h('h2', null, translate('explore', language)),
    h('a', { href: '/events' }, translate('browseEvents', language)),
    h('a', { href: '/services' }, translate('browseServices', language)),
    h('a', { href: '/service-categories' }, translate('serviceCategories', language)));

  const support = h('nav', { className: 'footer-column', 'aria-label': translate('support', language) },
    h('h2', null, translate('support', language)),
    h('a', { href: '/help' }, translate('helpCenter', language)),
    h('a', { href: '/about/faqs' }, translate('frequentlyAskedQuestions', language)),
    h('a', { href: '/about/how-it-works' }, translate('bookingGuide', language)),
    h('a', { href: '/contact' }, translate('contactSupport', language)));

  const legal = h('nav', { className: 'footer-column footer-legal-column', 'aria-label': translate('legal', language) },
    h('h2', null, translate('legal', language)),
    h('a', { href: '/terms' }, translate('termsConditions', language)),
    h('a', { href: '/privacy' }, translate('privacyPolicy', language)),
    h('a', { href: '/cookie-policy' }, translate('cookiePolicy', language)),
    h('a', { href: '/refund-policy' }, translate('refundPolicy', language)));

  const portals = h('section', { className: 'footer-column footer-portals', 'aria-label': translate('platform', language) },
    h('h2', null, translate('platform', language)),
    h('div', { className: 'footer-portal-list' },
      PORTALS.map(({ role, title, path, Icon }) => h('a', {
        className: 'footer-portal-card',
        href: path,
        key: role,
      },
      h(Icon, { size: 20, 'aria-hidden': 'true' }),
      h('span', null,
        h('small', null, translate(`footerPortal${role[0].toUpperCase()}${role.slice(1)}`, language)),
        h('strong', null, translate(title, language)))))));

  const contactItems = [
    emailHref && h('a', {
      className: 'footer-contact-detail',
      href: emailHref,
      'aria-label': `${translate('topBarEmail', language)}: ${email}`,
      key: 'email',
    }, h(Mail, { size: 15, 'aria-hidden': 'true' }), h('span', null, email)),
    phoneHref && h('a', {
      className: 'footer-contact-detail',
      href: phoneHref,
      'aria-label': `${translate('topBarPhone', language)}: ${phone}`,
      key: 'phone',
    }, h(Phone, { size: 15, 'aria-hidden': 'true' }), h('span', null, phone)),
  ].filter(Boolean);

  const socialLinks = FOOTER_SOCIAL_ORDER.map((id) => h('li', { key: id },
    h(SocialMediaLink, {
      platform: id,
      label: `${platformName} on ${translate(id, language)}`,
      url: configuredSocialLinks.get(id) || null,
      unconfiguredLabel: translate('socialProfileUnconfigured', language),
    })));

  return h('footer', { className: 'site-footer' },
    h('div', { className: 'site-footer-inner' }, brand, explore, support, legal, portals),
    h('div', { className: 'site-footer-bottom' },
      h('div', { className: 'footer-bottom-contact' },
        h('a', { className: 'footer-contact-button', href: '/contact' }, translate('contactUsNav', language)),
        ...contactItems),
      h('ul', { className: 'footer-social-links', 'aria-label': translate('topBarSocialLinks', language) }, socialLinks),
      h('div', { className: 'footer-attribution' },
        h('span', null, translate('footerCopyright', language).replace('{year}', String(currentYear))),
        h('span', null, translate('footerDeveloper', language)))));
}
