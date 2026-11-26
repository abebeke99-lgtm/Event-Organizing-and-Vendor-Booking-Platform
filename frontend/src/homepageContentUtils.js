export const MAX_HOMEPAGE_IMAGE_BYTES = 5 * 1024 * 1024;

const MIME_TYPES_BY_EXTENSION = new Map([
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['png', 'image/png'],
  ['webp', 'image/webp'],
]);

export function validateHomepageImageFile(file) {
  if (!file) return { valid: false, error: 'Choose an image to upload.' };
  const extension = file.name?.split('.').pop()?.toLowerCase();
  const mimeType = MIME_TYPES_BY_EXTENSION.get(extension);
  if (!mimeType || (file.type && file.type !== mimeType)) {
    return { valid: false, error: 'Choose a JPG, JPEG, PNG, or WebP image.' };
  }
  if (!Number.isFinite(file.size) || file.size === 0 || file.size > MAX_HOMEPAGE_IMAGE_BYTES) {
    return { valid: false, error: 'Choose an image that is larger than 0 bytes and no more than 5 MB.' };
  }
  return { valid: true, mimeType };
}
