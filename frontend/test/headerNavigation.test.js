import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const navigationSource = await readFile(new URL('../src/PublicNavigation.jsx', import.meta.url), 'utf8');
const styleSource = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const languageSource = await readFile(new URL('../src/language.js', import.meta.url), 'utf8');
const serviceCategoriesSource = await readFile(new URL('../src/ServiceCategoriesPage.jsx', import.meta.url), 'utf8');
const homepageFeedSource = await readFile(new URL('../src/HomepageContentFeed.jsx', import.meta.url), 'utf8');
const aboutPageSource = appSource.slice(appSource.indexOf('function AboutPage'), appSource.indexOf('function ContactPage'));
const aboutHomeSource = aboutPageSource.slice(aboutPageSource.indexOf("{pageKey === ''"), aboutPageSource.indexOf("{pageKey === 'mission-vision'"));
const vendorApplicationPageSource = appSource.slice(appSource.indexOf('function VendorApplicationPage'), appSource.indexOf('function PublicOverview'));
const eventsPageSource = appSource.slice(appSource.indexOf('function EventsPage'), appSource.indexOf('function QuoteRequestModal'));
const servicesPageSource = appSource.slice(appSource.indexOf('function ServicesPage'), appSource.indexOf('function CategoriesPage'));

test('public navigation keeps core links without loading removed dropdown categories', () => {
  assert.match(navigationSource, /buildPublicNavigationMenu\(\)/);
  assert.match(navigationSource, /aria-label={translate\('mainNavigation', language\)}/);
  assert.doesNotMatch(navigationSource, /loadCached|menuCache|platform\/categories\?scope=services|platform\/events\/categories/);
});

test('navigation focus outline is focus-visible only, and open menus have a hover bridge', () => {
  assert.match(styleSource, /\.public-nav-top-item:focus-visible\{outline:2px solid var\(--accent\);/);
  assert.doesNotMatch(styleSource, /\.public-nav-top-item:focus(?!-visible)/);
  assert.match(styleSource, /\.public-nav-item\.has-children::after\{[^}]*height:7px/);
  assert.match(styleSource, /\.public-nav-dropdown\{[^}]*z-index:95[^}]*pointer-events:auto/);
  assert.match(styleSource, /\.public-nav-dropdown\{[^}]*isolation:isolate[^}]*background-color:var\(--card\)/);
  assert.match(styleSource, /max-height:calc\(100vh - var\(--public-header-height/);
  assert.match(styleSource, /\.public-nav-dropdown \.public-nav-label\{[^}]*overflow:visible[^}]*white-space:normal/);
  assert.match(styleSource, /\.public-nav-top-item \.public-nav-label\{overflow:visible;text-overflow:clip;white-space:normal\}/);
  assert.match(styleSource, /font-family:'Noto Sans Ethiopic','DM Sans'/);
  assert.doesNotMatch(styleSource, /\.site-header\{[^}]*backdrop-filter/);
});

test('one global header renders navigation and the new shortcuts reach working controls', () => {
  const appHeader = appSource.slice(appSource.indexOf('function GlobalHeader'), appSource.indexOf('function PublicOverview'));
  assert.equal((appHeader.match(/<PublicNavigation\b/g) || []).length, 1);
  assert.match(appSource, /params\.get\('focus'\) !== 'search'/);
  assert.match(appSource, /id="vendor-directory-search"/);
  assert.match(appSource, /params\.get\('section'\) !== 'updates'/);
  assert.match(homepageFeedSource, /id="homepage-featured-updates"/);
});

test('public website routes share one header and footer layout', () => {
  const publicOverview = appSource.slice(appSource.indexOf('function PublicOverview'), appSource.indexOf('function PublicSiteLayout'));
  const publicLayout = appSource.slice(appSource.indexOf('function PublicSiteLayout'), appSource.indexOf('function PublicPageLayout'));
  assert.equal((publicLayout.match(/<GlobalHeader\b/g) || []).length, 1);
  assert.equal((publicLayout.match(/<GlobalFooter\b/g) || []).length, 1);
  assert.doesNotMatch(publicOverview, /<GlobalHeader\b|<GlobalFooter\b/);
  assert.match(appSource, /'\/': <PublicSiteLayout[\s\S]*?mainTag="main"[\s\S]*?<PublicOverview/);
  assert.match(appSource, /routePath === '\/about'[\s\S]*?<PublicPageLayout[\s\S]*?<AboutPage/);
  assert.match(appSource, /routePath === '\/contact'[\s\S]*?<PublicPageLayout[\s\S]*?<ContactPage/);
  assert.match(appSource, /routePath === '\/login'[\s\S]*?<PublicSiteLayout[\s\S]*?<LoginPage/);
  assert.match(appSource, /routePath === '\/register'[\s\S]*?<PublicSiteLayout[\s\S]*?<RegisterPage/);
  assert.match(styleSource, /\.public-site-layout>\.public-main-content\.auth-public-main>\.auth-layout\{[^}]*min-height:720px/);
});

test('About routes render one dedicated view without the removed closing banner', async () => {
  assert.match(aboutPageSource, /pageKey === '' && <>/);
  assert.match(aboutPageSource, /t\('aboutPageTitle'\)/);
  assert.match(aboutPageSource, /t\('aboutPageIntro'\)/);
  assert.match(aboutPageSource, /t\('aboutPageEyebrow'\)/);
  assert.doesNotMatch(aboutPageSource, /className="about-story"/);
  assert.doesNotMatch(aboutPageSource, /about-hero-actions|t\('aboutStoryCopy'\)|t\('aboutServicesIntro'\)|t\('aboutAudienceIntro'\)|t\('aboutProcessIntro'\)|t\('aboutWhyIntro'\)/);
  assert.doesNotMatch(aboutPageSource, /aboutWorkflowVendorsCopy|aboutAudienceVendors|\/vendor-application/);
  assert.doesNotMatch(languageSource, /Join as a vendor|aboutWorkflowVendorsCopy|aboutAudienceVendorsAction/);
  assert.match(aboutPageSource, /aboutAudienceCustomersTitle/);
  assert.match(aboutPageSource, /aboutAudienceOrganizersTitle/);
  assert.doesNotMatch(aboutHomeSource, /aboutProcessTitle|aboutJourney/);
  assert.match(aboutPageSource, /aboutServiceVendorDiscoveryTitle/);
  assert.match(aboutPageSource, /aboutServiceVendorBookingTitle/);
  assert.match(aboutPageSource, /loading && <div className="content-stack" role="status"/);
  assert.doesNotMatch(aboutPageSource, /if \(loading\) \{\s*return/);
  for (const page of ['mission-vision', 'how-it-works', 'why-choose', 'team', 'partners', 'success-stories', 'faqs']) {
    assert.ok(aboutPageSource.includes(`pageKey === '${page}'`), `missing dedicated About view: ${page}`);
    assert.ok(appSource.includes(`/about/${page}`), `missing About route: ${page}`);
  }
  assert.match(aboutPageSource, /className="about-join-section"/);
  assert.match(aboutPageSource, /aboutJoinTitle/);
  assert.doesNotMatch(aboutPageSource, /onNavigate\('\/vendors'\)|onNavigate\('\/events'\)/);
  for (const destination of ['/register']) {
    assert.ok(aboutPageSource.includes(`destination: '${destination}'`), `missing About audience route: ${destination}`);
  }
  assert.match(aboutPageSource, /aboutJoinEyebrow/);
  assert.match(aboutPageSource, /aboutJoinCopy/);
  for (const contentKey of ['aboutServicePaymentsCopy', 'aboutServiceEventRegistrationCopy', 'aboutJourneyTrackCopy', 'aboutValueReliabilityCopy']) {
    assert.ok(aboutPageSource.includes(contentKey), `missing About content: ${contentKey}`);
  }
  assert.match(appSource, /import aboutHeroImage from '\.\/assets\/auth-bg\.jpg'/);
  assert.ok((await readFile(new URL('../src/assets/auth-bg.jpg', import.meta.url))).length > 0);
  assert.match(aboutPageSource, /alt={t\('aboutHeroImageAlt'\)}/);
  assert.match(styleSource, /\.about-hero\{display:grid/);
  assert.match(styleSource, /@media\(max-width:600px\)\{[\s\S]*?\.about-page \.about-step-grid/);
  assert.match(aboutPageSource, /window\.scrollTo\(0, 0\)/);
  assert.doesNotMatch(aboutPageSource, /about-stats|about-section-nav|sections\.map/);
  assert.match(appSource, /if \(routePath === '\/about'\) return <PublicPageLayout[\s\S]*?<AboutPage/);
  assert.doesNotMatch(appSource, /destination = '\/about\/mission-vision'/);
});

test('About page keeps requested service and feature counts without a vendor promotion', () => {
  const coreServicesSource = aboutPageSource.slice(aboutPageSource.indexOf('const coreServices'), aboutPageSource.indexOf('const platformFeatures'));
  const featuresSource = aboutPageSource.slice(aboutPageSource.indexOf('const platformFeatures'), aboutPageSource.indexOf('const audiences'));
  assert.equal((coreServicesSource.match(/title: 'aboutService/g) || []).length, 7);
  assert.equal((featuresSource.match(/title: 'aboutFeature/g) || []).length, 7);
  assert.match(aboutPageSource, /aboutMissionObjective6/);
  assert.match(aboutPageSource, /aboutValueReliabilityCopy/);
  assert.doesNotMatch(aboutHomeSource, /aboutAudienceVendors|aboutWorkflowVendorsCopy|destination: '\/vendor-application'/);
  assert.doesNotMatch(languageSource, /Join as a vendor|aboutWorkflowVendorsCopy|aboutAudienceVendors(Action|Title)/);
});

test('new About page copy is translated in English and Amharic', () => {
  const keys = [
    'aboutPageEyebrow', 'aboutPageTitle', 'aboutPageIntro', 'aboutHeroImageAlt', 'aboutHeroImageCaption',
    'aboutCreateAccount',
    'aboutValueTrustTitle', 'aboutValueTrustCopy', 'aboutValueTransparencyTitle', 'aboutValueTransparencyCopy',
    'aboutValueInnovationTitle', 'aboutValueInnovationCopy', 'aboutValueSatisfactionTitle', 'aboutValueSatisfactionCopy',
    'aboutValueConvenienceTitle', 'aboutValueConvenienceCopy', 'aboutValueProfessionalismTitle', 'aboutValueProfessionalismCopy',
    'aboutValueReliabilityTitle', 'aboutValueReliabilityCopy',
    'aboutServicesEyebrow', 'aboutServicesTitle', 'aboutServicesIntro',
    'aboutServiceEventManagementTitle', 'aboutServiceEventManagementCopy', 'aboutServiceVendorDiscoveryTitle',
    'aboutServiceVendorDiscoveryCopy', 'aboutServiceVendorBookingTitle', 'aboutServiceVendorBookingCopy',
    'aboutServiceEventRegistrationTitle', 'aboutServiceEventRegistrationCopy', 'aboutServicePaymentsTitle',
    'aboutServicePaymentsCopy', 'aboutServiceNotificationsTitle', 'aboutServiceNotificationsCopy',
    'aboutServiceDashboardTitle', 'aboutServiceDashboardCopy',
    'aboutJourneyAccountTitle', 'aboutJourneyAccountCopy', 'aboutJourneyExploreTitle', 'aboutJourneyExploreCopy',
    'aboutJourneyFindTitle', 'aboutJourneyFindCopy', 'aboutJourneyReviewTitle', 'aboutJourneyReviewCopy',
    'aboutJourneyRequestTitle', 'aboutJourneyRequestCopy', 'aboutJourneyCommunicateTitle', 'aboutJourneyCommunicateCopy',
    'aboutJourneyPaymentTitle', 'aboutJourneyPaymentCopy', 'aboutJourneyTrackTitle', 'aboutJourneyTrackCopy',
  ];

  for (const key of keys) {
    assert.equal((languageSource.match(new RegExp(`\\b${key}:`, 'g')) || []).length, 2, `${key} should exist in both languages`);
  }
});

test('vendor application call to action renders its signed-out route', () => {
  assert.match(vendorApplicationPageSource, /const language = useLanguage\(\)/);
  assert.match(vendorApplicationPageSource, /if \(!user\)[\s\S]*?translate\('publicCreateVendorAccount', language\)/);
});

test('event listing exposes search, filters, sorting, and pagination through the public API', () => {
  assert.match(eventsPageSource, /className="panel event-filter-panel event-listing-filters"/);
  assert.match(eventsPageSource, /value={search} onChange=/);
  assert.match(eventsPageSource, /eventCategoryLabel/);
  assert.match(eventsPageSource, /eventLocationLabel/);
  assert.match(eventsPageSource, /datePreset/);
  assert.match(eventsPageSource, /minimumPrice/);
  assert.match(eventsPageSource, /sortEvents/);
  assert.match(eventsPageSource, /const resetFilters = \(\) =>/);
  assert.match(eventsPageSource, /setSort\('upcoming'\)/);
  assert.match(eventsPageSource, /setPageSize\(6\)/);
  assert.match(eventsPageSource, /getListingFiltersFromPath\(currentPath\)/);
  assert.match(eventsPageSource, /api\(`\/platform\/events\?\$\{eventListingQuery\}`\)/);
  assert.match(eventsPageSource, /pagination\.total > 0/);
});

test('service category listing uses service-scoped categories and preserves sorting', () => {
  assert.match(serviceCategoriesSource, /scope: 'services'/);
  assert.match(serviceCategoriesSource, /page: String\(page\), limit: String\(PAGE_SIZE\)/);
  assert.match(servicesPageSource, /readServiceSort\(currentPath\)/);
  assert.match(servicesPageSource, /sort: nextSort/);
  assert.match(servicesPageSource, /serviceListingPath\(nextPage, search, category, sort\)/);
  assert.match(servicesPageSource, /value={sort} onChange=/);
  assert.match(servicesPageSource, /option value="highest-rated"/);
});
