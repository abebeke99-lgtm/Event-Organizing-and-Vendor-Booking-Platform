import { createHash } from 'node:crypto';
import path from 'node:path';
import { validateProfilePhoto, MAX_PROFILE_PHOTO_BYTES } from './profilePhoto.js';

const MIME_EXTENSIONS = new Map([
  ['image/jpeg', new Set(['.jpg', '.jpeg'])],
  ['image/png', new Set(['.png'])],
  ['image/webp', new Set(['.webp'])],
]);

export const MAX_HOMEPAGE_CONTENT_IMAGE_BYTES = MAX_PROFILE_PHOTO_BYTES;
export const HOMEPAGE_CONTENT_CATEGORIES = Object.freeze([
  'announcement',
  'event',
  'vendor',
  'service',
  'platform-update',
  'other',
]);

export function validateHomepageContentImage(file) {
  if (!file?.buffer?.length) return { valid: false, error: 'Choose an image to upload.' };
  const allowedExtensions = MIME_EXTENSIONS.get(file.mimetype);
  const extension = path.extname(file.originalname || '').toLowerCase();
  if (!allowedExtensions || !allowedExtensions.has(extension)) {
    return { valid: false, error: 'Choose a matching JPG, JPEG, PNG, or WebP image.' };
  }
  if (file.buffer.length > MAX_HOMEPAGE_CONTENT_IMAGE_BYTES) {
    return { valid: false, error: 'Images must be 5 MB or smaller.' };
  }
  const validation = validateProfilePhoto(file.mimetype, file.buffer);
  if (!validation.valid) return validation;

  const originalName = path.basename(file.originalname).replace(/[^\w.-]/g, '_').slice(0, 255);
  return {
    valid: true,
    value: {
      data: file.buffer,
      mime: file.mimetype,
      originalName,
      size: file.buffer.length,
      sha256: createHash('sha256').update(file.buffer).digest('hex'),
    },
  };
}

export function toHomepageContentRecord(row, { includeFullDescription = true, admin = false } = {}) {
  const content = {
    id: Number(row.id),
    title: row.title,
    shortDescription: row.short_description,
    authorName: row.author_name || null,
    category: row.category,
    eventDate: row.event_date ? String(row.event_date).slice(0, 10) : null,
    eventLocation: row.event_location || null,
    displayPosition: Number(row.display_position),
    status: row.status,
    isFeatured: Boolean(row.is_featured),
    publishedAt: row.published_at ? new Date(row.published_at).toISOString() : null,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : null,
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
    imageUrl: row.has_image
      ? admin
        ? `/api/admin/homepage-content/${Number(row.id)}/image`
        : row.image_url || `/api/homepage-content/${Number(row.id)}/image`
      : null,
  };
  if (includeFullDescription) content.fullDescription = row.full_description;
  if (admin) {
    content.imageOriginalName = row.image_original_name || null;
    content.imageSize = row.image_size == null ? null : Number(row.image_size);
  }
  return content;
}
