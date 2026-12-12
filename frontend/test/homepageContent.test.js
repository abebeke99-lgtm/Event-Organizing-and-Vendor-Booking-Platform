import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { adminPathForSlug, adminSlugFromPath } from '../src/adminNavigation.js';
import {
  MAX_HOMEPAGE_IMAGE_BYTES,
  validateHomepageImageFile,
} from '../src/homepageContentUtils.js';

test('homepage image selection accepts supported extensions and normalizes missing browser MIME', () => {
  for (const [name, type, expected] of [
    ['image.jpg', 'image/jpeg', 'image/jpeg'],
    ['image.jpeg', '', 'image/jpeg'],
    ['image.png', 'image/png', 'image/png'],
    ['image.webp', 'image/webp', 'image/webp'],
  ]) {
    assert.deepEqual(validateHomepageImageFile({ name, type, size: 100 }), {
      valid: true,
      mimeType: expected,
    });
  }
});

test('homepage image selection rejects incorrect types and size boundaries', () => {
  assert.equal(validateHomepageImageFile({ name: 'image.png', type: 'image/jpeg', size: 100 }).valid, false);
  assert.equal(validateHomepageImageFile({ name: 'image.svg', type: 'image/svg+xml', size: 100 }).valid, false);
  assert.equal(validateHomepageImageFile({ name: 'image.png', type: 'image/png', size: 0 }).valid, false);
  assert.equal(validateHomepageImageFile({
    name: 'image.png',
    type: 'image/png',
    size: MAX_HOMEPAGE_IMAGE_BYTES + 1,
  }).valid, false);
  assert.equal(validateHomepageImageFile(null).valid, false);
});

test('homepage content management has an administrator route and the public homepage excludes generated marketplace blocks', async () => {
  assert.equal(adminPathForSlug('homepage-content'), '/admin/homepage-content');
  assert.equal(adminSlugFromPath('/admin/homepage-content'), 'homepage-content');

  const app = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const homepage = app.slice(app.indexOf('function PublicOverview('), app.indexOf('function PublicPageLayout('));
  assert.doesNotMatch(homepage, /api\('\/platform\/categories'|homepage-welcome-badge|homepage-quick-categories|homepage-hero-content[\s\S]*?className="cta-row"/);
  assert.match(homepage, /<PostsFeed api=\{api\}[^>]*showHeading=\{false\} showFilters homepageSections\/>/);
  assert.doesNotMatch(homepage, /HomepageVenueCarousel|HomepageTrustStrip|HomepageEventsSection|PopularVendors|servicePackages/);

  const admin = await readFile(new URL('../src/AdminHomepageContent.jsx', import.meta.url), 'utf8');
  assert.match(admin, /type="file"/);
  assert.match(admin, /URL\.createObjectURL/);
  assert.match(admin, /URL\.revokeObjectURL/);
  assert.match(admin, /apiClient\.post\('\/admin\/homepage-content'/);
  assert.match(admin, /apiClient\.patch\(`\/admin\/homepage-content/);
  assert.match(admin, /apiClient\.patch\(`\/admin\/homepage-content\/\$\{encodeURIComponent\(item\.id\)\}\/featured`/);
  assert.match(admin, /checked=\{form\.isFeatured\}/);
  assert.match(admin, /if \(!canPublish &&/);
  assert.match(admin, /\{canDelete && <button className="danger"/);

  const contentManagement = await readFile(new URL('../src/AdminContentManagement.jsx', import.meta.url), 'utf8');
  assert.match(contentManagement, /canPublish=\{permissions\.publish\} canFeature=\{permissions\.feature\}/);
  assert.match(contentManagement, /canCreate=\{permissions\.create\} canEdit=\{permissions\.edit\} canDelete=\{permissions\.delete\}/);

  const customer = await readFile(new URL('../src/CustomerWorkspace.jsx', import.meta.url), 'utf8');
  assert.match(customer, /<PostsFeed api=\{api\} endpoint="\/customer\/posts" limit=\{3\} sort="latest" compact title="Latest Updates & Announcements"/);
  assert.match(customer, /PostsFeed api=\{api\} endpoint="\/customer\/posts"/);

  const postsFeed = await readFile(new URL('../src/PostsFeed.jsx', import.meta.url), 'utf8');
  assert.match(postsFeed, /showHeading = true/);
  assert.match(postsFeed, /showFilters = true/);
  assert.match(postsFeed, /\{showHeading && <header className="posts-feed-heading">/);
  assert.match(postsFeed, /\{showFilters && !compact && !homepageSections && <nav className="posts-category-tabs"/);
  assert.match(postsFeed, /featured: \{ featured: 'true', sort: 'latest' \}/);
  assert.match(postsFeed, /latest: \{ sort: 'latest' \}/);
  assert.match(postsFeed, /recommended: \{ sort: 'recommended' \}/);
  assert.match(postsFeed, /title=\{`?\$\{key\[0\]\.toUpperCase/);
  assert.doesNotMatch(postsFeed, /All Posts|All published posts|Create Customer Account/);
  assert.match(postsFeed, /viewCountLabel/);

  const adminPosts = await readFile(new URL('../src/AdminPosts.jsx', import.meta.url), 'utf8');
  assert.match(adminPosts, /apiBasePath = '\/admin\/posts'/);
  assert.match(adminPosts, /canFeature = true/);
  assert.match(adminPosts, /if \(canFeature\) payload\.append\('is_featured'/);
  assert.match(adminPosts, /apiClient\.get\(apiBasePath/);
  assert.match(adminPosts, /value="archived"[^>]*>Archived/);
  assert.match(adminPosts, /ordered Posts database migration/);
  assert.match(adminPosts, /disabled=\{capabilities == null \|\| !capabilities\.archiving\}/);
  assert.match(adminPosts, /togglePost\(post, 'archive'\)/);
  assert.match(adminPosts, /View tracking requires the posts database migration/);
  assert.match(app, /view === 'posts'\s*\?\s*<ProviderPostsManagement[\s\S]*providerName=\{user\?\.full_name/);

  const feed = await readFile(new URL('../src/HomepageContentFeed.jsx', import.meta.url), 'utf8');
  assert.match(feed, /api\(`\/homepage-content\?page=\$\{page\}&limit=\$\{limit\}`/);
  assert.match(feed, /visibilitychange/);
  assert.match(feed, /setInterval\(refreshContent, CONTENT_REFRESH_INTERVAL_MS\)/);
  assert.match(feed, /!Array\.isArray\(data\)/);
  assert.match(feed, /data\.length === 0 && total > 0/);
  assert.doesNotMatch(feed, /\/admin\/homepage-content/);
});
