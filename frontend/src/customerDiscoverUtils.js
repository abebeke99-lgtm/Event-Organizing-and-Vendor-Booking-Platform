const FILTER_KEYS = [
  'type',
  'q',
  'category',
  'location',
  'dateFrom',
  'dateTo',
  'minPrice',
  'maxPrice',
  'minRating',
  'sort',
  'page',
  'pageSize',
];

export const DEFAULT_DISCOVER_FILTERS = Object.freeze({
  type: 'all',
  q: '',
  category: '',
  location: '',
  dateFrom: '',
  dateTo: '',
  minPrice: '',
  maxPrice: '',
  minRating: '',
  sort: 'newest',
  page: '1',
  pageSize: '9',
});

export function readDiscoverFilters(search = '') {
  const params = new URLSearchParams(search);
  return FILTER_KEYS.reduce((filters, key) => {
    filters[key] = params.get(key) || DEFAULT_DISCOVER_FILTERS[key];
    return filters;
  }, {});
}

export function buildDiscoverQuery(filters, q = filters.q) {
  const params = new URLSearchParams();
  for (const key of FILTER_KEYS) {
    const value = key === 'q' ? q : filters[key];
    if (value !== '' && value !== DEFAULT_DISCOVER_FILTERS[key]) params.set(key, value);
  }
  if (filters.type === 'all') params.set('type', 'all');
  if (filters.pageSize === DEFAULT_DISCOVER_FILTERS.pageSize) params.set('pageSize', filters.pageSize);
  return params.toString();
}

export function discoverFavoritePath(item) {
  return `/customer/favorites/${encodeURIComponent(item.itemKey || `${item.item_type}:${item.id}`)}`;
}

export function displayDiscoverPrice(item) {
  if (item.price === null || item.price === undefined) return 'Request a quote';
  return new Intl.NumberFormat('en-ET', {
    style: 'currency',
    currency: item.currency || 'ETB',
    maximumFractionDigits: 0,
  }).format(item.price);
}
