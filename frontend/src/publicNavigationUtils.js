const eventCategoryTranslationKeys = Object.freeze({
  wedding: 'nav.eventCategories.wedding',
  weddings: 'nav.eventCategories.wedding',
  birthday: 'nav.eventCategories.birthday',
  birthdays: 'nav.eventCategories.birthday',
  graduation: 'nav.eventCategories.graduation',
  graduations: 'nav.eventCategories.graduation',
  conference: 'nav.eventCategories.conference',
  conferences: 'nav.eventCategories.conference',
  'corporate-events': 'nav.eventCategories.corporateEvents',
  'concerts-music': 'nav.eventCategories.concertsMusic',
  festivals: 'nav.eventCategories.festivals',
  'religious-events': 'nav.eventCategories.religiousEvents',
  'cultural-events': 'nav.eventCategories.culturalEvents',
  'workshops-training': 'nav.eventCategories.workshopsTraining',
  'sports-events': 'nav.eventCategories.sportsEvents',
  exhibitions: 'nav.eventCategories.exhibitions',
});

export function getEventCategoryTranslationKey(value) {
  const slug = String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return eventCategoryTranslationKeys[slug] || null;
}

export function buildPublicNavigationMenu() {
  return [
    { key: 'home', label: 'Home', translationKey: 'nav.home', path: '/' },
    { key: 'about', label: 'About Us', translationKey: 'nav.aboutUs', path: '/about' },
    { key: 'contact', label: 'Contact Us', translationKey: 'nav.contactUs', path: '/contact' },
  ];
}

export function routeIsActive(path, routePath) {
  if (typeof path !== 'string' || typeof routePath !== 'string') return false;
  const target = new URL(path, 'https://eventhub.invalid');
  const current = new URL(routePath, 'https://eventhub.invalid');
  if (target.pathname !== current.pathname
    && (target.pathname === '/' || !current.pathname.startsWith(`${target.pathname}/`))) return false;
  const targetParams = target.searchParams;
  const currentParams = current.searchParams;
  for (const [key, value] of targetParams) {
    if (currentParams.get(key) !== value) return false;
  }
  return true;
}

export function isMenuItemActive(path, routePath) {
  if (typeof path !== 'string' || typeof routePath !== 'string') return false;
  const target = new URL(path, 'https://eventhub.invalid');
  const current = new URL(routePath, 'https://eventhub.invalid');
  if (!target.searchParams.size) return target.pathname === current.pathname && !current.searchParams.size;
  return routeIsActive(path, routePath);
}

export function updateOpenMenuPath(current, path) {
  if (path === 'parent') return current.slice(0, -1);
  if (!path) return [];
  const level = Number(path.split(':')[0]);
  return current.includes(path)
    ? current
    : [...current.filter((entry) => Number(entry.split(':')[0]) < level), path];
}

export function navigateAndCloseMenu(path, close, onNavigate) {
  close();
  onNavigate(path);
}

export function validateCategoryName(value) {
  const name = String(value ?? '').trim();
  if (name.length < 3) return 'Category name must be at least 3 characters.';
  if (name.length > 60) return 'Category name must be 60 characters or fewer.';
  if (!/\p{L}/u.test(name)) return 'Category name must contain at least one letter.';
  if (/(.)\1{3,}/u.test(name)) return 'Category name cannot contain more than 3 identical characters in a row.';
  return '';
}

export function getListingFiltersFromPath(path = '') {
  const query = String(path).split('?')[1] || '';
  const params = new URLSearchParams(query);
  const filter = params.get('filter') || '';
  return {
    search: params.get('search') || params.get('q') || '',
    category: params.get('category') || '',
    location: params.get('location') || '',
    startDate: params.get('startDate') || '',
    endDate: params.get('endDate') || '',
    datePreset: params.get('datePreset') || '',
    minPrice: params.get('minPrice') || '',
    maxPrice: params.get('maxPrice') || '',
    status: params.get('status') || (['upcoming', 'free'].includes(filter) ? filter : ['featured'].includes(filter) ? '' : filter),
    filter,
    sort: params.get('sort') || 'upcoming',
    priceFilter: params.get('priceFilter') || '',
    page: Math.max(1, Number(params.get('page')) || 1),
    limit: Math.min(50, Math.max(1, Math.floor(Number(params.get('limit')) || 6))),
  };
}
