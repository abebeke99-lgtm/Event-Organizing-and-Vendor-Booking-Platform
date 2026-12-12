import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const source = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('Customer Updates loads newest posts through the customer-only feed and returns from details', async () => {
  const workspace = await source('../src/CustomerWorkspace.jsx');
  assert.match(workspace, /endpoint="\/customer\/posts" limit=\{9\} sort="latest" returnToCustomerUpdates/);
  assert.doesNotMatch(workspace, /AdminPosts|Manage My Posts|apiBasePath="\/customer\/posts\/manage"/);

  const feed = await source('../src/PostsFeed.jsx');
  assert.match(feed, /post\.businessName \|\| post\.authorName \|\| 'EventHub'/);
  assert.match(feed, /post\.publishedAt/);
  assert.match(feed, /post\.description/);
  assert.match(feed, /from=customer-updates/);
  assert.match(feed, /setReloadKey\(\(value\) => value \+ 1\)/);

  const app = await source('../src/App.jsx');
  assert.match(app, /get\('from'\) === 'customer-updates'[\s\S]*?\/customer\/dashboard\?view=updates/);
});

test('provider dashboard uses the dedicated post editor and keeps publishing approval-gated', async () => {
  const app = await source('../src/App.jsx');
  assert.match(app, /<ProviderPostsManagement[\s\S]*providerName=\{user\?\.full_name/);
  assert.match(app, /onNavigate=\{\(\) => navigateProviderView\(fallbackWorkspace, 'overview'\)\}/);
  assert.match(app, /routePath === '\/provider\/new-post'/);

  const providerPosts = await source('../src/ProviderPosts.jsx');
  assert.match(providerPosts, /apiClient\.post\('\/provider\/posts', data/);
  assert.match(providerPosts, /apiClient\.post\(`\/provider\/posts\/\$\{savedPost\.id\}\/submit`/);
  assert.match(providerPosts, /t\('publishPost'\)/);
  assert.match(providerPosts, /promotionDisclosure/);
  assert.match(providerPosts, /retainedImageIndexes/);
  assert.match(providerPosts, /maximumImages = 5/);
  assert.match(providerPosts, /imageOrder/);
  assert.match(providerPosts, /onUploadProgress/);
  assert.match(providerPosts, /draggedImageRef/);
  assert.match(providerPosts, /previewModes\.map/);
  assert.match(providerPosts, /setPrimaryImage/);
  assert.match(providerPosts, /providerName/);
  const adminPosts = await source('../src/AdminPosts.jsx');
  assert.match(adminPosts, /apiClient\.patch\(`\$\{apiBasePath\}\/\$\{encodeURIComponent\(post\.id\)\}\/reject`/);
  assert.match(adminPosts, /canPublish && <button[^>]*>[\s\S]*?Publish/);
  assert.match(adminPosts, /canCreate = true/);
  assert.match(adminPosts, /canEdit = true/);
  assert.match(adminPosts, /canDelete = true/);
  assert.match(adminPosts, /canCreate && <button/);
  assert.match(adminPosts, /canEdit && <button/);
  assert.match(adminPosts, /canDelete && <button/);
  const contentManagement = await source('../src/AdminContentManagement.jsx');
  assert.match(contentManagement, /canCreate=\{permissions\.create\} canEdit=\{permissions\.edit\} canDelete=\{permissions\.delete\}/);
});

test('provider post editor has collapsible sections, camera uploads, live preview, and discard protection', async () => {
  const providerPosts = await source('../src/ProviderPosts.jsx');
  assert.match(providerPosts, /useState\(\[1, 2\]\)/);
  assert.match(providerPosts, /aria-expanded=\{open\}/);
  assert.match(providerPosts, /onClear=\{\(\) => clearSection\([1-4]\)\}/);
  assert.match(providerPosts, /capture="environment"/);
  assert.match(providerPosts, /accept="image\/jpeg,image\/png,image\/webp" multiple/);
  assert.match(providerPosts, /setExpandedSections\(\(current\) => current\.includes\(section\)/);
  assert.match(providerPosts, /beforeunload/);
  assert.match(providerPosts, /confirmDiscard/);
  assert.match(providerPosts, /provider-post-live-preview/);
  assert.doesNotMatch(providerPosts, /provider-post-empty-upload|t\('noImages'\)/);

  const styles = await source('../src/providerPosts.css');
  assert.match(styles, /--provider-primary: var\(--theme-primary\)/);
  assert.match(styles, /grid-template-columns: minmax\(0, 1\.5fr\) minmax\(320px, 1fr\)/);
  assert.match(styles, /@media \(max-width: 1023px\)/);
  assert.match(styles, /@media \(max-width: 639px\)/);
  assert.match(styles, /position: sticky;/);
});

test('posts feed and detail remain responsive with loading, empty, retry, and image states', async () => {
  const feed = await source('../src/PostsFeed.jsx');
  assert.match(feed, /role="status" aria-label="Loading updates"/);
  assert.match(feed, /No published updates yet/);
  assert.match(feed, /setError\(issue\.message \|\| 'Updates could not be loaded\.'/);
  assert.match(feed, /!homepageSections && !loading && error && <div className="homepage-content-state homepage-content-error" role="alert"/);
  assert.match(feed, /Try again/);
  assert.match(feed, /className="posts-detail-image"/);
  assert.match(feed, /Published by \{postPublisher\(post\)\}/);

  const styles = await source('../src/posts.css');
  assert.match(styles, /@media\(max-width:900px\)/);
  assert.match(styles, /@media\(max-width:640px\)/);
  assert.match(styles, /\.posts-detail-error/);
});
