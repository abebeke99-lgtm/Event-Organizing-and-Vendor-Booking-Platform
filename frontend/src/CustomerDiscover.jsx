import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarDays,
  BriefcaseBusiness,
  ChevronLeft,
  ChevronRight,
  Grid2X2,
  Heart,
  MapPin,
  Search,
  SlidersHorizontal,
  Star,
  Users,
  X,
} from 'lucide-react';
import {
  buildDiscoverQuery,
  DEFAULT_DISCOVER_FILTERS,
  discoverFavoritePath,
  displayDiscoverPrice,
  readDiscoverFilters,
} from './customerDiscoverUtils.js';
import './customerDiscover.css';

const ITEM_TABS = [
  ['all', 'All', Grid2X2],
  ['events', 'Events', CalendarDays],
  ['services', 'Services', BriefcaseBusiness],
  ['providers', 'Providers', Users],
];

function responseMessage(error) {
  return error?.response?.data?.error || error?.message || 'Something went wrong. Please try again.';
}

function displayDate(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function DiscoverImage({ item, large = false }) {
  const [failed, setFailed] = useState(false);
  const src = item.imageUrl || item.image_url || item.images?.[0];
  if (!src || failed) return <div className={`discover-image-placeholder${large ? ' is-large' : ''}`} aria-hidden="true"><span>EventHub</span></div>;
  return <img
    className="discover-image"
    src={src}
    alt={item.title || ''}
    loading={large ? 'eager' : 'lazy'}
    onError={() => setFailed(true)}
  />;
}

function DiscoverCard({ item, onDetails, onFavorite, favoriteBusy }) {
  const isFavorite = Boolean(item.isFavorite ?? item.is_favorite);
  const category = item.category || (item.item_type === 'event' ? 'Event' : 'Service');
  return <article className="discover-card">
    <div className="discover-card-image-wrap">
      <DiscoverImage item={item}/>
      <span className="discover-card-type">{category}</span>
      <button
        className={`discover-heart${isFavorite ? ' is-favorite' : ''}`}
        type="button"
        aria-label={`${isFavorite ? 'Remove' : 'Add'} ${item.title} ${isFavorite ? 'from' : 'to'} favorites`}
        aria-pressed={isFavorite}
        disabled={favoriteBusy}
        onClick={() => onFavorite(item)}
      ><Heart size={19} fill={isFavorite ? 'currentColor' : 'none'} aria-hidden="true"/></button>
    </div>
    <div className="discover-card-body">
      <h3>{item.title}</h3>
      <p className="discover-provider">{item.providerName || item.provider_name || 'EventHub provider'}</p>
      <p className="discover-card-meta"><MapPin size={14} aria-hidden="true"/>{item.location || 'Location available on request'}</p>
      <div className="discover-card-bottom">
        <span className="discover-rating"><Star size={15} fill="currentColor" aria-hidden="true"/> {Number(item.rating || 0) > 0 ? Number(item.rating).toFixed(1) : 'New'} <small>({Number(item.reviewCount ?? item.review_count ?? 0)})</small></span>
        <strong>{item.item_type === 'event' && item.eventDate ? displayDate(item.eventDate) : displayDiscoverPrice(item)}</strong>
      </div>
      <button className="discover-detail-button" type="button" onClick={() => onDetails(item)}>View details <span aria-hidden="true">→</span></button>
    </div>
  </article>;
}

function DiscoverDrawer({ item, api, user, onClose, onNavigate }) {
  const [detail, setDetail] = useState(item);
  const [detailLoading, setDetailLoading] = useState(true);
  const [detailError, setDetailError] = useState('');
  const [galleryIndex, setGalleryIndex] = useState(0);
  const [action, setAction] = useState('');
  const [events, setEvents] = useState([]);
  const [selectedEvent, setSelectedEvent] = useState('');
  const [actionError, setActionError] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [quotePhone, setQuotePhone] = useState(user?.phone || '');
  const closeButton = useRef(null);
  const images = useMemo(() => [...new Set([detail.imageUrl, ...(detail.images || [])].filter(Boolean))], [detail]);
  const itemType = detail.item_type === 'event' ? 'events' : detail.item_type === 'service' ? 'services' : 'providers';

  useEffect(() => {
    closeButton.current?.focus();
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    const controller = new AbortController();
    setDetail(item);
    setDetailError('');
    setDetailLoading(true);
    api(`/customer/discover/${itemType}/${item.id}`, { signal: controller.signal })
      .then((response) => setDetail(response?.data || item))
      .catch((error) => {
        if (error?.name !== 'AbortError') setDetailError(responseMessage(error));
      })
      .finally(() => {
        if (!controller.signal.aborted) setDetailLoading(false);
      });
    return () => controller.abort();
  }, [api, item.id, itemType]);

  async function prepareAction(nextAction) {
    setAction(nextAction);
    setActionError('');
    if (detail.item_type === 'event') {
      onNavigate(`/events/${encodeURIComponent(detail.id)}`);
      return;
    }
    try {
      const response = await api('/customer/events');
      const ownedEvents = response?.data || [];
      setEvents(ownedEvents);
      if (!ownedEvents.length) setActionError('Create an event before booking or requesting a quotation.');
      else setSelectedEvent(String(ownedEvents[0].id));
    } catch (error) {
      setActionError(responseMessage(error));
    }
  }

  async function submitAction(event) {
    event.preventDefault();
    const selected = events.find((entry) => String(entry.id) === selectedEvent);
    if (!selected) {
      setActionError('Choose an event to continue.');
      return;
    }
    setActionBusy(true);
    setActionError('');
    try {
      if (action === 'book') {
        if (!detail.serviceId) throw new Error('No directly bookable service is available for this listing.');
        await api('/customer/bookings', {
          method: 'POST',
          body: JSON.stringify({ eventId: selected.id, serviceId: detail.serviceId }),
        });
        setActionError('Booking request sent successfully.');
      } else {
        await api('/customer/quotes', {
          method: 'POST',
          body: JSON.stringify({
            serviceId: detail.serviceId,
            vendorId: detail.vendorId,
            eventId: selected.id,
            eventName: selected.title,
            eventDate: selected.startDate,
            eventLocation: selected.venue || selected.city || detail.location,
            eventType: selected.type || selected.eventType || 'Celebration',
            contactPhone: quotePhone,
            guestCount: selected.guestCount || undefined,
            budget: selected.budget || undefined,
          }),
        });
        setActionError('Quotation request sent successfully.');
      }
    } catch (error) {
      setActionError(responseMessage(error));
    } finally {
      setActionBusy(false);
    }
  }

  return <aside className="discover-detail-panel" aria-label="Listing details">
    <section className="discover-drawer" role="region" aria-labelledby="discover-detail-title">
      <button ref={closeButton} className="discover-drawer-close" type="button" aria-label="Close details" onClick={onClose}><X size={20}/></button>
      <div className="discover-gallery">
        <div className="discover-gallery-main"><DiscoverImage key={images[galleryIndex]} item={{ ...detail, imageUrl: images[galleryIndex] }} large/>
          {images.length > 1 && <div className="discover-gallery-controls">
            <button type="button" aria-label="Previous image" onClick={() => setGalleryIndex((galleryIndex + images.length - 1) % images.length)}><ChevronLeft size={18}/></button>
            <span>{galleryIndex + 1} / {images.length}</span>
            <button type="button" aria-label="Next image" onClick={() => setGalleryIndex((galleryIndex + 1) % images.length)}><ChevronRight size={18}/></button>
          </div>}
        </div>
        {images.length > 1 && <div className="discover-gallery-thumbs" aria-label="Image gallery">{images.map((image, index) => <button
          key={image}
          type="button"
          className={index === galleryIndex ? 'is-selected' : ''}
          aria-label={`Show image ${index + 1}`}
          aria-pressed={index === galleryIndex}
          onClick={() => setGalleryIndex(index)}
        ><img src={image} alt="" loading="lazy"/></button>)}</div>}
      </div>
      <div className="discover-drawer-content">
        <div className="discover-drawer-heading">
          <div><span className="discover-card-type">{detail.category || detail.item_type}</span><h2 id="discover-detail-title">{detail.title}</h2></div>
          <strong>{detail.item_type === 'event' && detail.eventDate ? displayDate(detail.eventDate) : displayDiscoverPrice(detail)}</strong>
        </div>
        <div className="discover-provider-info">
          <span className="discover-provider-avatar" aria-hidden="true">{(detail.providerName || 'P').slice(0, 1).toUpperCase()}</span>
          <div><strong>{detail.providerName}</strong><span>{detail.providerVerified ? 'Verified provider' : 'Event organizer'}</span></div>
          <span className="discover-rating"><Star size={15} fill="currentColor" aria-hidden="true"/> {Number(detail.rating || 0) > 0 ? Number(detail.rating).toFixed(1) : 'New'} ({detail.reviewCount || 0})</span>
        </div>
        <p className="discover-location-line"><MapPin size={16} aria-hidden="true"/>{detail.location || 'Location available on request'}</p>
        {detail.eventDate && <p className="discover-location-line"><CalendarDays size={16} aria-hidden="true"/>{displayDate(detail.eventDate)}</p>}
        <section className="discover-description"><h3>About</h3><p>{detail.description || 'More details are available from the provider.'}</p></section>
        <section className="discover-availability"><h3>Availability</h3>
          {detail.item_type === 'event'
            ? <p>{detail.available ? 'This event is upcoming.' : 'Availability is not listed.'}</p>
            : detail.availability?.length
              ? <p>Available dates: {detail.availability.slice(0, 5).map(displayDate).join(', ')}</p>
              : <p>{detail.available ? 'Availability is open for enquiries.' : 'Contact the provider to confirm availability.'}</p>}
        </section>
        <section className="discover-reviews"><h3>Reviews</h3>
          {detailLoading && <p role="status">Loading reviews…</p>}
          {detailError && <p className="discover-inline-error" role="alert">{detailError}</p>}
          {!detailLoading && !detailError && (detail.reviews || []).length === 0 && <p>No reviews yet.</p>}
          {(detail.reviews || []).map((review, index) => <article key={`${review.created_at || 'review'}-${index}`}>
            <div><strong>{review.reviewer}</strong><span className="discover-rating"><Star size={13} fill="currentColor" aria-hidden="true"/> {review.rating}</span></div>
            {review.comment && <p>{review.comment}</p>}
          </article>)}
        </section>
        {action && detail.item_type !== 'event' && <form className="discover-action-form" onSubmit={submitAction}>
          <label>Choose your event
            <select required value={selectedEvent} onChange={(event) => setSelectedEvent(event.target.value)}>
              <option value="">Select an event</option>
              {events.map((entry) => <option key={entry.id} value={entry.id}>{entry.title} · {displayDate(entry.startDate)}</option>)}
            </select>
          </label>
          {action === 'quote' && <label>Contact phone
            <input required value={quotePhone} onChange={(event) => setQuotePhone(event.target.value)} minLength="7" maxLength="30" />
          </label>}
          {actionError && <p className={/successfully/.test(actionError) ? 'discover-success' : 'discover-inline-error'} role="status">{actionError}</p>}
          {!events.length && <button className="discover-create-event" type="button" onClick={() => onNavigate('events')}>Create an event</button>}
          {!!events.length && <button className="discover-detail-button" type="submit" disabled={actionBusy || !detail.serviceId}>{actionBusy ? 'Sending…' : action === 'book' ? 'Confirm booking request' : 'Send quotation request'}</button>}
        </form>}
        <div className="discover-cta-row">
          <button type="button" className="discover-detail-button" onClick={() => void prepareAction('book')}>Book Now</button>
          <button type="button" className="discover-quote-button" onClick={() => void prepareAction('quote')}>Request Quotation</button>
        </div>
      </div>
    </section>
  </aside>;
}

export default function CustomerDiscover({ api, user, onNavigate }) {
  const [filters, setFilters] = useState(() => readDiscoverFilters(window.location.search));
  const [debouncedQuery, setDebouncedQuery] = useState(filters.q);
  const [results, setResults] = useState([]);
  const [categories, setCategories] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 9, total: 0, totalPages: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [favoriteBusy, setFavoriteBusy] = useState('');
  const [favoriteError, setFavoriteError] = useState('');
  const [selectedItem, setSelectedItem] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const focusReturnRef = useRef(null);
  const requestQuery = useMemo(() => buildDiscoverQuery(filters, debouncedQuery), [filters, debouncedQuery]);
  const heroImage = results.find((item) => item.item_type === 'event' && item.imageUrl)?.imageUrl
    || results.find((item) => item.imageUrl)?.imageUrl;

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(filters.q), 300);
    return () => window.clearTimeout(timer);
  }, [filters.q]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    params.set('view', 'discover');
    for (const key of Object.keys(DEFAULT_DISCOVER_FILTERS)) params.delete(key);
    new URLSearchParams(buildDiscoverQuery(filters)).forEach((value, key) => params.set(key, value));
    window.history.replaceState({}, '', `${window.location.pathname}?${params.toString()}`);
  }, [filters]);

  useEffect(() => {
    const syncFromHistory = () => setFilters(readDiscoverFilters(window.location.search));
    window.addEventListener('popstate', syncFromHistory);
    return () => window.removeEventListener('popstate', syncFromHistory);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function loadResults() {
      setLoading(true);
      setError('');
      try {
        const response = await api(`/customer/discover?${requestQuery}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setResults(response?.data || []);
        setCategories(response?.categories || []);
        setPagination(response?.pagination || { page: 1, pageSize: 9, total: 0, totalPages: 0 });
      } catch (issue) {
        if (!controller.signal.aborted) setError(responseMessage(issue));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void loadResults();
    return () => controller.abort();
  }, [api, requestQuery, refreshKey]);

  function updateFilter(key, value) {
    setFilters((current) => ({ ...current, [key]: value, page: key === 'page' ? value : '1' }));
  }

  function handleTabKeyDown(event, index) {
    let nextIndex = index;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % ITEM_TABS.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index + ITEM_TABS.length - 1) % ITEM_TABS.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = ITEM_TABS.length - 1;
    else return;
    event.preventDefault();
    const [value] = ITEM_TABS[nextIndex];
    document.getElementById(`discover-tab-${value}`)?.focus();
    updateFilter('type', value);
  }

  function resetFilters() {
    setFilters({ ...DEFAULT_DISCOVER_FILTERS });
    setDebouncedQuery('');
    setFavoriteError('');
  }

  const closeDrawer = useCallback(() => {
    setSelectedItem(null);
    window.requestAnimationFrame(() => focusReturnRef.current?.focus());
  }, []);

  async function toggleFavorite(item) {
    const itemKey = item.itemKey || `${item.item_type}:${item.id}`;
    setFavoriteBusy(itemKey);
    setFavoriteError('');
    try {
      await api(discoverFavoritePath(item), {
        method: item.isFavorite ? 'DELETE' : 'POST',
      });
      setResults((current) => current.map((entry) => (
        (entry.itemKey || `${entry.item_type}:${entry.id}`) === itemKey
          ? { ...entry, isFavorite: !entry.isFavorite }
          : entry
      )));
    } catch (issue) {
      setFavoriteError(responseMessage(issue));
    } finally {
      setFavoriteBusy('');
    }
  }

  return <section className="customer-discover" aria-labelledby="customer-discover-title">
    <header className="discover-page-header">
      <div className="discover-hero-art" aria-hidden="true">{heroImage && <img src={heroImage} alt="" />}</div>
      <div><p className="discover-eyebrow">EVENTHUB MARKETPLACE</p><h1 id="customer-discover-title">Discover</h1><p>Find amazing events, services and trusted providers in your area.</p></div>
      <label className="discover-search"><Search size={20} aria-hidden="true"/><span className="visually-hidden">Search events, services or providers</span><input
        type="search"
        maxLength="120"
        value={filters.q}
        onChange={(event) => setFilters((current) => ({ ...current, q: event.target.value, page: '1' }))}
        placeholder="Search events, services or providers…"
      /></label>
    </header>
    <div className="discover-filter-bar">
      <div className="discover-tabs" role="tablist" aria-label="Discover listing type">
        {ITEM_TABS.map(([value, label, Icon], index) => <button key={value} id={`discover-tab-${value}`} type="button" role="tab" tabIndex={filters.type === value ? 0 : -1} aria-selected={filters.type === value} aria-controls="discover-results-panel" onKeyDown={(event) => handleTabKeyDown(event, index)} onClick={() => updateFilter('type', value)}><Icon size={15} aria-hidden="true"/>{label}</button>)}
      </div>
      <div className="discover-category-chips" role="group" aria-label="Filter by category">
        <button type="button" aria-pressed={!filters.category} onClick={() => updateFilter('category', '')}>All categories</button>
        {categories.map((category) => <button key={category} type="button" aria-pressed={filters.category === category} onClick={() => updateFilter('category', category)}>{category}</button>)}
      </div>
      <label className="discover-filter-control discover-location-filter"><span>Location</span><input aria-label="Location" value={filters.location} maxLength="120" onChange={(event) => updateFilter('location', event.target.value)} placeholder="Any location"/></label>
      <label className="discover-filter-control"><span>From</span><input aria-label="Date from" type="date" value={filters.dateFrom} onChange={(event) => updateFilter('dateFrom', event.target.value)}/></label>
      <label className="discover-filter-control"><span>To</span><input aria-label="Date to" type="date" value={filters.dateTo} min={filters.dateFrom || undefined} onChange={(event) => updateFilter('dateTo', event.target.value)}/></label>
      <label className="discover-filter-control"><span>Min price</span><input aria-label="Minimum price" type="number" min="0" value={filters.minPrice} onChange={(event) => updateFilter('minPrice', event.target.value)} placeholder="Any"/></label>
      <label className="discover-filter-control"><span>Max price</span><input aria-label="Maximum price" type="number" min="0" value={filters.maxPrice} onChange={(event) => updateFilter('maxPrice', event.target.value)} placeholder="Any"/></label>
      <label className="discover-filter-control"><span>Rating</span><select aria-label="Minimum rating" value={filters.minRating} onChange={(event) => updateFilter('minRating', event.target.value)}>
        <option value="">Any rating</option><option value="3">3+ stars</option><option value="4">4+ stars</option><option value="4.5">4.5+ stars</option>
      </select></label>
      <label className="discover-filter-control"><span>Sort by</span><select aria-label="Sort results" value={filters.sort} onChange={(event) => updateFilter('sort', event.target.value)}>
        <option value="newest">Newest</option><option value="popular">Popular</option><option value="price-low-high">Price low-high</option><option value="price-high-low">Price high-low</option>
      </select></label>
      <button className="discover-clear-button" type="button" onClick={resetFilters}><SlidersHorizontal size={15} aria-hidden="true"/> Clear filters</button>
    </div>
    <div className={`discover-results-layout${selectedItem ? ' has-detail' : ''}`}>
      <div className="discover-listings-column">
        <div className="discover-results-heading"><h2>{filters.type === 'all' ? 'Explore listings' : `Explore ${filters.type}`}</h2>{!loading && <span>{pagination.total} results</span>}</div>
        <div id="discover-results-panel" role="tabpanel" tabIndex={0} aria-labelledby={`discover-tab-${filters.type}`} aria-live="polite">
          {favoriteError && <p className="discover-inline-error" role="alert">{favoriteError}</p>}
          {error && !loading && <div className="discover-error" role="alert"><p>{error}</p><button type="button" onClick={() => setRefreshKey((current) => current + 1)}>Try again</button></div>}
          {loading && <div className="discover-grid" role="status" aria-label="Loading Discover results" aria-busy="true">{Array.from({ length: 6 }, (_, index) => <div className="discover-card discover-skeleton" key={index}><div/><span/><span/><span/></div>)}</div>}
          {!loading && !error && !results.length && <div className="discover-empty"><Search size={28} aria-hidden="true"/><h2>No results found</h2><p>Try changing your search or clearing the filters.</p><button className="discover-detail-button" type="button" onClick={resetFilters}>Reset filters</button></div>}
          {!loading && !error && results.length > 0 && <div className="discover-grid">{results.map((item) => <DiscoverCard
            key={item.itemKey || `${item.item_type}:${item.id}`}
            item={item}
            onDetails={(item) => {
              focusReturnRef.current = document.activeElement;
              setSelectedItem(item);
            }}
            onFavorite={toggleFavorite}
            favoriteBusy={favoriteBusy === (item.itemKey || `${item.item_type}:${item.id}`)}
          />)}</div>}
          {!loading && !error && pagination.totalPages > 1 && <nav className="discover-pagination" aria-label="Search result pages">
            <button type="button" aria-label="Previous page" disabled={pagination.page <= 1} onClick={() => updateFilter('page', String(pagination.page - 1))}><ChevronLeft size={17}/></button>
            <span>Page {pagination.page} of {pagination.totalPages}</span>
            <button type="button" aria-label="Next page" disabled={pagination.page >= pagination.totalPages} onClick={() => updateFilter('page', String(pagination.page + 1))}><ChevronRight size={17}/></button>
          </nav>}
        </div>
      </div>
      {selectedItem && <DiscoverDrawer item={selectedItem} api={api} user={user} onClose={closeDrawer} onNavigate={onNavigate}/>}
    </div>
  </section>;
}
