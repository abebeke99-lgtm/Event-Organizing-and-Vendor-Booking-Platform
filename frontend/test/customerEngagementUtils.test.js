import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getEngagementUnreadCount,
  groupEngagementNotifications,
  parseReviewPhotoUrls,
} from '../src/customerEngagementUtils.js';

test('review photo URL parsing trims and deduplicates entries', () => {
  assert.deepEqual(
    parseReviewPhotoUrls(' https://example.test/a.jpg \nhttps://example.test/a.jpg,https://example.test/b.jpg '),
    ['https://example.test/a.jpg', 'https://example.test/b.jpg'],
  );
});

test('notifications group into Today and Earlier and count unread items', () => {
  const now = new Date('2026-06-15T12:00:00');
  const groups = groupEngagementNotifications([
    { id: 1, createdAt: '2026-06-15T08:00:00' },
    { id: 2, createdAt: '2026-06-14T18:00:00' },
  ], now);

  assert.deepEqual(groups.map((group) => group.label), ['Today', 'Earlier']);
  assert.equal(getEngagementUnreadCount([
    { id: 1, status: 'read' },
    { id: 2, status: 'sent' },
  ]), 1);
});
