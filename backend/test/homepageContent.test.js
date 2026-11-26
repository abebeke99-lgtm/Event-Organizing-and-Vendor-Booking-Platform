import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  HOMEPAGE_CONTENT_CATEGORIES,
  MAX_HOMEPAGE_CONTENT_IMAGE_BYTES,
  toHomepageContentRecord,
  validateHomepageContentImage,
} from '../src/lib/homepageContent.js';

test('homepage content image validation accepts matching JPG, PNG, and WebP files', () => {
  const files = [
    { originalname: 'photo.jpg', mimetype: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff, 0x00]) },
    { originalname: 'photo.png', mimetype: 'image/png', buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
    { originalname: 'photo.webp', mimetype: 'image/webp', buffer: Buffer.from('RIFF0000WEBP') },
  ];

  for (const file of files) {
    const result = validateHomepageContentImage(file);
    assert.equal(result.valid, true);
    assert.equal(result.value.mime, file.mimetype);
    assert.equal(result.value.size, file.buffer.length);
    assert.match(result.value.sha256, /^[a-f0-9]{64}$/);
    assert.equal(result.value.originalName, file.originalname);
  }
});

test('homepage content image validation rejects mismatched, malformed, and oversized uploads', () => {
  assert.equal(validateHomepageContentImage({
    originalname: 'photo.png',
    mimetype: 'image/jpeg',
    buffer: Buffer.from([0xff, 0xd8, 0xff]),
  }).valid, false);
  assert.equal(validateHomepageContentImage({
    originalname: 'photo.jpg',
    mimetype: 'image/jpeg',
    buffer: Buffer.from('not an image'),
  }).valid, false);
  const oversized = validateHomepageContentImage({
    originalname: 'photo.png',
    mimetype: 'image/png',
    buffer: Buffer.alloc(MAX_HOMEPAGE_CONTENT_IMAGE_BYTES + 1),
  });
  assert.equal(oversized.valid, false);
  assert.match(oversized.error, /5 MB/);
});

test('homepage content serialization never exposes internal status or image metadata publicly', () => {
  const record = toHomepageContentRecord({
    id: '18',
    title: 'Community update',
    short_description: 'A short description',
    author_name: 'EventHub Admin',
    full_description: 'Complete details',
    category: 'announcement',
    event_date: null,
    event_location: null,
    display_position: 3,
    status: 'published',
    published_at: '2026-04-15T00:00:00.000Z',
    has_image: true,
    image_original_name: 'photo.png',
    image_size: 100,
  }, { includeFullDescription: false });

  assert.equal(record.imageUrl, '/api/homepage-content/18/image');
  assert.equal(record.authorName, 'EventHub Admin');
  assert.equal('email' in record, false);
  assert.equal(record.fullDescription, undefined);
  assert.equal(record.status, 'published');
  assert.equal(record.imageOriginalName, undefined);
  assert.deepEqual(HOMEPAGE_CONTENT_CATEGORIES, [
    'announcement', 'event', 'vendor', 'service', 'platform-update', 'other',
  ]);
});
