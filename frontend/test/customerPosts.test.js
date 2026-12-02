import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const source = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('Customer Updates loads newest posts through the customer-only feed and returns from details', async () => {
  const workspace = await source('../src/CustomerWorkspace.jsx');
  assert.match(workspace, /endpoint="\/customer\/posts" limit=\{9\} sort="latest" returnToCustomerUpdates/);

  const feed = await source('../src/PostsFeed.jsx');
  assert.match(feed, /post\.businessName \|\| post\.authorName \|\| 'EventHub'/);
  assert.match(feed, /post\.publishedAt/);
  assert.match(feed, /post\.description/);
  assert.match(feed, /from=customer-updates/);
  assert.match(feed, /setReloadKey\(\(value\) => value \+ 1\)/);

  const app = await source('../src/App.jsx');
  assert.match(app, /get\('from'\) === 'customer-updates'[\s\S]*?\/customer\/dashboard\?view=updates/);
});

test('provider post management submits for review without a publish control', async () => {
  const app = await source('../src/App.jsx');
  assert.match(app, /<AdminPosts apiBasePath="\/provider\/posts" canFeature=\{false\} canPublish=\{false\}/);

  const adminPosts = await source('../src/AdminPosts.jsx');
  assert.match(adminPosts, /if \(canPublish\) payload\.append\('status', nextStatus\)/);
  assert.match(adminPosts, /canPublish && <button[^>]*>[\s\S]*?Publish/);
  assert.match(adminPosts, /Submit for Review/);
  assert.match(adminPosts, /Pending review/);
});

test('posts feed and detail remain responsive with loading, empty, retry, and image states', async () => {
  const feed = await source('../src/PostsFeed.jsx');
  assert.match(feed, /role="status" aria-label="Loading updates"/);
  assert.match(feed, /No published updates yet/);
  assert.match(feed, /setError\(issue\.message \|\| 'Updates could not be loaded\.'/);
  assert.match(feed, /!homepageSections && !loading && error && <div className="homepage-content-state homepage-content-error" role="alert"/);
  assert.match(feed, /Try again/);
  assert.match(feed, /HomepageImage className="posts-detail-image"/);
  assert.match(feed, /Published by \{postPublisher\(post\)\}/);

  const styles = await source('../src/posts.css');
  assert.match(styles, /@media\(max-width:900px\)/);
  assert.match(styles, /@media\(max-width:640px\)/);
  assert.match(styles, /\.posts-detail-error/);
});
