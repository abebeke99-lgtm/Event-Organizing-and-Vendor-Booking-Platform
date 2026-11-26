export function isValidCategoryName(value) {
  const name = String(value ?? '').trim();
  return name.length >= 3
    && name.length <= 60
    && /\p{L}/u.test(name)
    && !/(.)\1{3,}/u.test(name);
}

const generatedTestCategory = /^(?:customer payment detail|dashboard|marketplace|neon booking category)\s+[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\s+(?:category|services))?$/i;
const uuidInCategoryName = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const generatedBookingCategory = /^(?:booking(?:\s+category)?|vendor\s+category)\s+(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d+)\b/i;

export function isPublicCategoryName(value) {
  const name = String(value ?? '').trim();
  return isValidCategoryName(name)
    && !uuidInCategoryName.test(name)
    && !generatedBookingCategory.test(name)
    && !generatedTestCategory.test(name);
}
