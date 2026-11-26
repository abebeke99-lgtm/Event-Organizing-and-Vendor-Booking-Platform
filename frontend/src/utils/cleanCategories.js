const UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const GENERATED_CATEGORY_PATTERN = /^(?:booking(?:\s+category)?|vendor\s+category)\s+\d+\b/i;

function getCategoryCount(category) {
  return Number(category.count ?? category.vendorCount ?? category.vendor_count ?? 0);
}

export function cleanCategories(categories) {
  if (!Array.isArray(categories)) return [];

  const seenNames = new Set();
  const cleaned = [];

  categories.forEach((category, originalIndex) => {
    if (!category || typeof category !== 'object') return;

    const name = typeof category.name === 'string' ? category.name.trim() : '';
    const slug = typeof category.slug === 'string' ? category.slug : '';
    if (!name || UUID_PATTERN.test(name) || UUID_PATTERN.test(slug) || GENERATED_CATEGORY_PATTERN.test(name)) return;

    const normalizedName = name.toLowerCase();
    if (seenNames.has(normalizedName)) return;
    seenNames.add(normalizedName);
    cleaned.push({ category: { ...category, name }, originalIndex });
  });

  return cleaned
    .sort((first, second) => {
      const firstHasCount = getCategoryCount(first.category) > 0;
      const secondHasCount = getCategoryCount(second.category) > 0;
      if (firstHasCount !== secondHasCount) return firstHasCount ? -1 : 1;
      if (firstHasCount) return first.originalIndex - second.originalIndex;
      return first.category.name.localeCompare(second.category.name);
    })
    .map(({ category }) => category);
}

export default cleanCategories;
