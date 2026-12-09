import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowLeft,
  CalendarDays,
  CalendarRange,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  CreditCard,
  Mail,
  MapPin,
  MessageSquare,
  MoreHorizontal,
  Phone,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import apiClient from './api/axios.js';
import { formatCustomerMoney as money } from './customerMoney.js';
import './customerBookings.css';

const PAGE_SIZE = 5;
const BOOKING_STATUS_GROUPS = [
  { value: '', label: 'All Bookings', countKey: 'total' },
  { value: 'pending_group', label: 'Pending', countKey: 'pending' },
  { value: 'confirmed_group', label: 'Confirmed', countKey: 'confirmed' },
  { value: 'completed_group', label: 'Completed', countKey: 'completed' },
  { value: 'cancelled_group', label: 'Cancelled', countKey: 'cancelled' },
];
const BOOKING_STATUSES = [
  'requested', 'under_review', 'quoted', 'accepted', 'confirmed',
  'in_progress', 'completed', 'cancelled', 'rejected',
];
const STATUS_LABELS = {
  requested: 'Requested',
  under_review: 'Under review',
  quoted: 'Quoted',
  accepted: 'Accepted',
  confirmed: 'Confirmed',
  in_progress: 'In progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
  rejected: 'Rejected',
  pending_group: 'Pending (all)',
  confirmed_group: 'Confirmed (all)',
  completed_group: 'Completed (all)',
  cancelled_group: 'Cancelled (all)',
};

function formatBookingDate(value, options = { dateStyle: 'medium' }) {
  if (!value) return 'Not provided';
  const date = value instanceof Date ? value : new Date(String(value).replace(' ', 'T'));
  return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat(undefined, options).format(date);
}

function statusLabel(status) {
  const value = String(status || 'requested').toLowerCase();
  return STATUS_LABELS[value] || value.replaceAll('_', ' ');
}

function resolveBookingImageUrl(path) {
  if (!path || !path.startsWith('/api/')) return path;
  const baseUrl = apiClient.defaults.baseURL;
  return baseUrl && !baseUrl.startsWith('/') ? new URL(path, baseUrl).toString() : path;
}

function BookingImage({ src, alt = '', className = '' }) {
  const [failed, setFailed] = useState(false);
  const resolvedSrc = resolveBookingImageUrl(src);

  useEffect(() => setFailed(false), [resolvedSrc]);

  if (!resolvedSrc || failed) {
    return <span className={`${className} is-placeholder`} role="img" aria-label={alt || 'Image unavailable'}>
      <CalendarDays size={20} aria-hidden="true"/>
    </span>;
  }
  return <img className={className} src={resolvedSrc} alt={alt} loading="lazy" onError={() => setFailed(true)}/>;
}

function StatusBadge({ status }) {
  const value = String(status || 'requested').toLowerCase();
  return <span className={`customer-booking-badge customer-booking-badge-${value.replaceAll('_', '-')}`}>
    {statusLabel(value)}
  </span>;
}

function BookingActionDialog({ type, booking, busy, error, onClose, onSubmit }) {
  const [scheduledDate, setScheduledDate] = useState(String(booking.scheduledDate || '').replace(' ', 'T').slice(0, 16));
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState('');

  async function submit(event) {
    event.preventDefault();
    await onSubmit({ reason, scheduledDate, message });
  }

  const heading = {
    cancel: 'Cancel booking',
    reschedule: 'Request a new date',
    message: 'Message provider',
  }[type];

  return <div className="customer-booking-dialog-backdrop" role="presentation" onMouseDown={(event) => {
    if (event.target === event.currentTarget && !busy) onClose();
  }}>
    <section className="customer-booking-dialog" role="dialog" aria-modal="true" aria-labelledby="customer-booking-dialog-title">
      <header><div><p className="eyebrow">BOOKING {booking.reference}</p><h2 id="customer-booking-dialog-title">{heading}</h2></div>
        <button className="customer-booking-icon-button" type="button" aria-label="Close dialog" disabled={busy} onClick={onClose}><X size={19}/></button>
      </header>
      {error && <p className="alert error" role="alert">{error}</p>}
      {type === 'cancel' && <p className="customer-booking-policy-note">
        Cancellation is subject to the booking cutoff policy. Any paid amount is not refunded automatically; contact support if a refund is due.
      </p>}
      <form onSubmit={submit}>
        {type === 'reschedule' && <label className="field"><span>Requested date and time</span>
          <input type="datetime-local" required value={scheduledDate} min={new Date().toISOString().slice(0, 16)} onChange={(event) => setScheduledDate(event.target.value)} />
        </label>}
        <label className="field"><span>{type === 'message' ? 'Your message' : 'Reason'}</span>
          <textarea required minLength={type === 'message' ? 1 : 5} maxLength={type === 'message' ? 4000 : 500}
            value={type === 'message' ? message : reason}
            onChange={(event) => type === 'message' ? setMessage(event.target.value) : setReason(event.target.value)} />
        </label>
        <div className="customer-booking-dialog-actions">
          <button className={`button ${type === 'cancel' ? 'danger' : ''}`} type="submit" disabled={busy}>
            {busy ? 'Sending…' : type === 'cancel' ? 'Confirm cancellation' : type === 'reschedule' ? 'Send request' : 'Send message'}
          </button>
          <button className="button secondary" type="button" disabled={busy} onClick={onClose}>Keep booking</button>
        </div>
      </form>
    </section>
  </div>;
}

function RescheduleForm({ booking, api, onCancel, onSaved }) {
  const [scheduledDate, setScheduledDate] = useState(String(booking.scheduledDate || '').replace(' ', 'T').slice(0, 16));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(`/customer/bookings/${booking.id}/reschedule-request`, {
        method: 'POST',
        body: JSON.stringify({ scheduledDate, reason }),
      });
      await onSaved();
    } catch (issue) {
      setError(issue.message || 'The reschedule request could not be sent.');
    } finally {
      setBusy(false);
    }
  }

  return <form className="customer-booking-reschedule" onSubmit={submit}>
    <h3>Request a new date and time</h3>
    {error && <p className="alert error" role="alert">{error}</p>}
    <label className="field"><span>Requested date and time</span><input type="datetime-local" required value={scheduledDate} min={new Date().toISOString().slice(0, 16)} onChange={(event) => setScheduledDate(event.target.value)} /></label>
    <label className="field"><span>Reason for rescheduling</span><textarea required minLength="5" maxLength="500" value={reason} onChange={(event) => setReason(event.target.value)} /></label>
    <div className="customer-service-booking-actions">
      <button className="button" type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send request'}</button>
      <button className="button secondary" type="button" disabled={busy} onClick={onCancel}>Keep current date</button>
    </div>
  </form>;
}

export function CustomerBookingsList({ api, onNavigate }) {
  const [bookings, setBookings] = useState([]);
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState({
    status: '', dateFrom: '', dateTo: '', eventId: '', providerId: '', sort: 'date_desc',
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ page: 1, total: 0, totalPages: 0 });
  const [summary, setSummary] = useState({ total: 0, pending: 0, confirmed: 0, completed: 0, cancelled: 0, completed_cancelled: 0 });
  const [filterOptions, setFilterOptions] = useState({ events: [], providers: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retryKey, setRetryKey] = useState(0);
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [detailRetry, setDetailRetry] = useState(0);
  const [dialogType, setDialogType] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [toast, setToast] = useState('');

  useEffect(() => {
    const timer = window.setTimeout(() => setSearchQuery(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const loadBookings = useCallback(async (signal) => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: String(PAGE_SIZE),
        sort: filters.sort,
      });
      if (filters.status) params.set('status', filters.status);
      if (filters.dateFrom) params.set('dateFrom', filters.dateFrom);
      if (filters.dateTo) params.set('dateTo', filters.dateTo);
      if (filters.eventId) params.set('eventId', filters.eventId);
      if (filters.providerId) params.set('providerId', filters.providerId);
      if (searchQuery) params.set('search', searchQuery);
      const response = await api(`/customer/bookings?${params}`, { signal });
      if (!Array.isArray(response?.data)) throw new Error('The server returned an invalid bookings list.');
      setBookings(response.data);
      setPagination(response.pagination || { page: 1, total: response.data.length, totalPages: 1 });
      setSummary(response.summary || { total: response.data.length, pending: 0, confirmed: 0, completed: 0, cancelled: 0, completed_cancelled: 0 });
      setFilterOptions(response.filterOptions || { events: [], providers: [] });
    } catch (issue) {
      if (issue.name !== 'AbortError') setError(issue.message || 'Bookings could not be loaded.');
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [api, filters, page, retryKey, searchQuery]);

  useEffect(() => {
    const controller = new AbortController();
    loadBookings(controller.signal);
    return () => controller.abort();
  }, [loadBookings]);

  useEffect(() => {
    if (!selected) return undefined;
    const controller = new AbortController();
    setDetailLoading(true);
    setDetailError('');
    api(`/customer/bookings/${selected.id}`, { signal: controller.signal }).then((response) => {
      if (!response?.data?.id) throw new Error('The server returned invalid booking details.');
      setDetail(response.data);
    }).catch((issue) => {
      if (issue.name !== 'AbortError') setDetailError(issue.message || 'Booking details could not be loaded.');
    }).finally(() => {
      if (!controller.signal.aborted) setDetailLoading(false);
    });
    return () => controller.abort();
  }, [api, detailRetry, selected]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(''), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!selected) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === 'Escape' && !dialogType) setSelected(null);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [dialogType, selected]);

  function changeFilter(key, value) {
    setFilters((current) => ({ ...current, [key]: value }));
    setPage(1);
  }

  function clearFilters() {
    setSearch('');
    setSearchQuery('');
    setFilters({ status: '', dateFrom: '', dateTo: '', eventId: '', providerId: '', sort: 'date_desc' });
    setPage(1);
  }

  async function submitAction(payload) {
    if (!selected || !dialogType) return;
    setActionBusy(true);
    setActionError('');
    try {
      if (dialogType === 'cancel') {
        await api(`/customer/bookings/${selected.id}/cancel`, {
          method: 'POST',
          body: JSON.stringify({ reason: payload.reason }),
        });
        setToast(`Booking ${selected.reference} cancelled.`);
      } else if (dialogType === 'reschedule') {
        await api(`/customer/bookings/${selected.id}/reschedule-request`, {
          method: 'POST',
          body: JSON.stringify({ scheduledDate: payload.scheduledDate, reason: payload.reason }),
        });
        setToast('Your reschedule request was sent to the provider.');
      } else {
        await api('/customer/messages', {
          method: 'POST',
          body: JSON.stringify({ bookingId: selected.id, body: payload.message }),
        });
        setToast('Your message was sent to the provider.');
      }
      setDialogType('');
      setRetryKey((current) => current + 1);
      setDetailRetry((current) => current + 1);
    } catch (issue) {
      setActionError(issue.message || 'The booking action could not be completed.');
    } finally {
      setActionBusy(false);
    }
  }

  const totalPages = Math.max(1, pagination.totalPages || 1);
  const hasFilters = Boolean(search || filters.status || filters.dateFrom || filters.dateTo
    || filters.eventId || filters.providerId || filters.sort !== 'date_desc');
  const rows = useMemo(() => bookings.map((booking) => ({
    ...booking,
    reference: booking.reference || `BK-${String(booking.id).padStart(6, '0')}`,
  })), [bookings]);
  const openBooking = (booking) => {
    setSelected(booking);
    setDetail(booking);
  };

  return <section className="customer-service-bookings">
    <header className="customer-service-bookings-header">
      <div><h1>Bookings</h1><p>View and manage your service bookings.</p></div>
      <button className="button customer-bookings-primary" type="button" onClick={() => onNavigate('/customer/dashboard?view=services')}>
        <CalendarDays size={17}/> Book a Service <span aria-hidden="true">→</span>
      </button>
    </header>
    <div className="customer-booking-stats" aria-label="Booking summary">
      {[
        ['Total', summary.total, 'blue', CalendarDays],
        ['Pending', summary.pending, 'amber', CalendarRange],
        ['Confirmed', summary.confirmed, 'green', Check],
        ['Completed / Cancelled', summary.completed_cancelled, 'violet', CircleDollarSign],
      ].map(([label, value, tone, Icon]) => <article className={`customer-booking-stat customer-booking-stat-${tone}`} key={label}>
        <span className="customer-booking-stat-icon"><Icon size={20}/></span>
        <span className="customer-booking-stat-copy"><strong>{loading ? '—' : Number(value || 0)}</strong><small>{label}</small></span>
      </article>)}
    </div>
    <div className="customer-booking-filters">
      <label className="field"><span>Status</span><select value={filters.status} onChange={(event) => changeFilter('status', event.target.value)}>
        <option value="">All statuses</option>
        <optgroup label="Status groups">{BOOKING_STATUS_GROUPS.slice(1).map((group) => <option value={group.value} key={group.value}>{group.label}</option>)}</optgroup>
        <optgroup label="Individual status">{BOOKING_STATUSES.map((status) => <option value={status} key={status}>{statusLabel(status)}</option>)}</optgroup>
      </select></label>
      <div className="field customer-booking-date-range"><span>Date range</span>
        <div><CalendarRange size={15} aria-hidden="true"/>
          <input type="date" aria-label="Date from" value={filters.dateFrom} max={filters.dateTo || undefined} onChange={(event) => changeFilter('dateFrom', event.target.value)}/>
          <span aria-hidden="true">–</span>
          <input type="date" aria-label="Date to" value={filters.dateTo} min={filters.dateFrom || undefined} onChange={(event) => changeFilter('dateTo', event.target.value)}/>
        </div>
      </div>
      <label className="field"><span>Event</span><select value={filters.eventId} onChange={(event) => changeFilter('eventId', event.target.value)}>
        <option value="">All events</option>{filterOptions.events.map((event) => <option value={event.id} key={event.id}>{event.title}</option>)}
      </select></label>
      <label className="field"><span>Provider</span><select value={filters.providerId} onChange={(event) => changeFilter('providerId', event.target.value)}>
        <option value="">All providers</option>{filterOptions.providers.map((provider) => <option value={provider.id} key={provider.id}>{provider.name}</option>)}
      </select></label>
      <label className="field customer-booking-reference-search"><span>Booking reference</span><div><Search size={16}/><input type="search" maxLength="120" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search reference…" /></div></label>
      <label className="field customer-booking-sort"><span>Sort by</span><select value={filters.sort} onChange={(event) => changeFilter('sort', event.target.value)}>
        <option value="date_desc">Date: newest first</option><option value="date_asc">Date: oldest first</option>
        <option value="amount_desc">Amount: high to low</option><option value="amount_asc">Amount: low to high</option>
        <option value="status_asc">Status</option>
      </select></label>
      {hasFilters && <button className="button secondary small customer-booking-clear" type="button" onClick={clearFilters}>Clear filters</button>}
    </div>
    <div className="customer-booking-status-tabs" role="group" aria-label="Quick booking status filters">
      {BOOKING_STATUS_GROUPS.map((group) => <button
        className={filters.status === group.value ? 'is-active' : ''}
        type="button"
        aria-pressed={filters.status === group.value}
        key={group.value || 'all'}
        onClick={() => changeFilter('status', group.value)}
      >
        {group.label}<span>{loading ? '—' : Number(summary[group.countKey] || 0)}</span>
      </button>)}
    </div>
    {toast && <div className="customer-booking-toast" role="status" aria-live="polite"><Check size={16}/>{toast}</div>}
    {loading ? <div className="customer-booking-skeleton" role="status" aria-label="Loading bookings">
      {Array.from({ length: 5 }, (_, index) => <div className="customer-booking-skeleton-row" key={index}><span/><span/><span/><span/><span/></div>)}
    </div> : error ? <div className="customer-booking-error" role="alert"><div><strong>Bookings could not be loaded</strong><span>{error}</span></div>
      <button className="button secondary small" type="button" onClick={() => setRetryKey((current) => current + 1)}><RefreshCw size={15}/> Retry</button></div>
      : rows.length ? <>
        <div className="customer-booking-table-wrap">
          <table className="customer-booking-table">
            <thead><tr><th>Reference</th><th>Service</th><th>Provider</th><th>Event</th><th>Date</th><th>Amount</th><th>Payment status</th><th>Booking status</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{rows.map((booking) => <tr key={booking.id} tabIndex={0} aria-label={`Open booking ${booking.reference}`}
              onClick={() => openBooking(booking)} onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openBooking(booking); }
              }}>
              <td><strong className="customer-booking-reference">{booking.reference}</strong></td>
              <td><div className="customer-booking-service-cell">
                <BookingImage src={booking.serviceImageUrl} className="customer-booking-service-image" alt=""/>
                <strong>{booking.serviceTitle || booking.serviceDescription || 'Service booking'}</strong>
              </div></td>
              <td>{booking.vendorName || 'Provider'}</td>
              <td>{booking.eventTitle || 'Event'}</td>
              <td>{formatBookingDate(booking.scheduledDate || booking.eventDate)}</td>
              <td>{Number(booking.quotedAmount) > 0 ? money(booking.quotedAmount, booking.currency) : '—'}</td>
              <td><StatusBadge status={booking.paymentStatus || 'unpaid'}/></td>
              <td><StatusBadge status={booking.status}/></td>
              <td><button className="customer-booking-icon-button" type="button" aria-label={`Open actions for ${booking.reference}`}
                onClick={(event) => { event.stopPropagation(); openBooking(booking); }}><MoreHorizontal size={19}/></button></td>
            </tr>)}</tbody>
          </table>
        </div>
        <div className="customer-booking-mobile-list">{rows.map((booking) => <article className="customer-booking-mobile-card" key={booking.id}
          tabIndex={0} onClick={() => openBooking(booking)} onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openBooking(booking); }
          }}>
          <div className="customer-booking-mobile-card-top"><strong>{booking.reference}</strong>
            <span className="customer-booking-mobile-badges"><StatusBadge status={booking.paymentStatus || 'unpaid'}/><StatusBadge status={booking.status}/></span>
          </div>
          <h2>{booking.serviceTitle || booking.serviceDescription || 'Service booking'}</h2>
          <p>{booking.vendorName || 'Provider'} · {booking.eventTitle || 'Event'}</p>
          <div><span>{formatBookingDate(booking.scheduledDate || booking.eventDate)}</span><strong>{Number(booking.quotedAmount) > 0 ? money(booking.quotedAmount, booking.currency) : '—'}</strong></div>
        </article>)}</div>
        <nav className="customer-booking-pagination" aria-label="Bookings pages">
          <span>Showing {pagination.total ? (page - 1) * PAGE_SIZE + 1 : 0}–{Math.min(page * PAGE_SIZE, pagination.total)} of {pagination.total} bookings</span>
          <div><button className="button secondary small" type="button" aria-label="Previous page" disabled={page <= 1} onClick={() => setPage((current) => current - 1)}><ChevronLeft size={17}/></button>
            <span>Page {page} of {totalPages}</span>
            <button className="button secondary small" type="button" aria-label="Next page" disabled={page >= totalPages} onClick={() => setPage((current) => current + 1)}><ChevronRight size={17}/></button></div>
        </nav>
      </> : hasFilters ? <div className="customer-service-bookings-empty">
        <CalendarDays size={30}/><h2>No matching bookings</h2>
        <p>Try changing or clearing your filters.</p>
        <button className="button secondary" type="button" onClick={clearFilters}>Clear filters</button>
      </div> : <div className="customer-service-bookings-empty">
        <CalendarDays size={30}/><h2>No bookings yet</h2>
        <p>Create or request a booking to see it here.</p>
        <button className="button secondary" type="button" onClick={() => onNavigate('/customer/dashboard?view=services')}>Explore Services</button>
      </div>}
    {!loading && !error && <aside className="customer-booking-explore">
      <span className="customer-booking-explore-icon"><Check size={19}/></span>
      <div><strong>Need to book more services?</strong><span>Explore our vendors and services to find the perfect match.</span></div>
      <button className="button customer-bookings-primary" type="button" onClick={() => onNavigate('/customer/dashboard?view=services')}>
        Explore Services <ArrowRight size={17}/>
      </button>
      <span className="customer-booking-explore-art" aria-hidden="true"><CalendarRange size={44}/></span>
    </aside>}
    {selected && <div className="customer-booking-drawer-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !dialogType) setSelected(null);
    }}>
      <aside className="customer-booking-drawer" role="dialog" aria-modal="true" aria-labelledby="customer-booking-drawer-title">
        <header className="customer-booking-drawer-header"><div><p className="eyebrow">BOOKING DETAILS</p><h2 id="customer-booking-drawer-title">{detail?.reference || selected.reference}</h2></div>
          <button className="customer-booking-icon-button" type="button" aria-label="Close booking details" onClick={() => setSelected(null)}><X size={19}/></button>
        </header>
        {detailLoading ? <div className="customer-booking-drawer-loading" role="status"><span className="spinner"/>Loading booking details…</div>
          : detailError ? <div className="customer-booking-error" role="alert"><span>{detailError}</span>
            <button className="button secondary small" type="button" onClick={() => setDetailRetry((current) => current + 1)}><RefreshCw size={15}/> Retry</button></div>
            : detail && <>
              <div className="customer-booking-drawer-scroll">
                <BookingImage src={detail.eventCoverImageUrl} className="customer-booking-drawer-cover" alt={`Event cover for ${detail.eventTitle || 'booking'}`}/>
                <div className="customer-booking-drawer-title"><h3>{detail.eventTitle || 'Event'}</h3><StatusBadge status={detail.status}/></div>
                <p className="customer-booking-drawer-service">{detail.serviceTitle || detail.serviceDescription || 'Service booking'}</p>
                <dl className="customer-booking-detail-grid">
                  <div><dt><CalendarDays size={15}/> Event date</dt><dd>{formatBookingDate(detail.scheduledDate || detail.eventDate, { dateStyle: 'medium', timeStyle: 'short' })}</dd></div>
                  <div><dt><MapPin size={15}/> Location</dt><dd>{detail.location || detail.eventVenue || detail.eventCity || 'Not provided'}</dd></div>
                  <div><dt><CircleDollarSign size={15}/> Amount</dt><dd>{Number(detail.quotedAmount) > 0 ? money(detail.quotedAmount, detail.currency) : 'Quotation pending'}</dd></div>
                  <div><dt><CreditCard size={15}/> Payment</dt><dd><StatusBadge status={detail.paymentStatus || 'unpaid'}/></dd></div>
                  <div><dt>Service provider</dt><dd>{detail.vendorName || 'Provider'}</dd></div>
                </dl>
                <section className="customer-booking-timeline"><h3>Booking status timeline</h3>
                  {(detail.timeline || []).map((item) => <div className={`customer-booking-timeline-item ${item.completed ? 'is-complete' : ''}`} key={item.key}>
                    <span className="customer-booking-timeline-marker">{item.completed ? <Check size={12}/> : null}</span>
                    <div><strong>{item.label}</strong><small>{item.at ? formatBookingDate(item.at, { dateStyle: 'medium', timeStyle: 'short' }) : 'Pending'}</small></div>
                  </div>)}
                  {detail.statusHistory?.filter((item) => item.action === 'reschedule_requested').map((item, index) => <p className="customer-booking-history-note" key={`${item.createdAt}-${index}`}>
                    Reschedule requested: {item.details?.requestedDate ? formatBookingDate(item.details.requestedDate, { dateStyle: 'medium', timeStyle: 'short' }) : 'awaiting provider review'}{item.reason ? ` · ${item.reason}` : ''}
                  </p>)}
                </section>
                <section className="customer-booking-provider-contact"><h3>Provider contact</h3>
                  {detail.providerContact?.phone && <a href={`tel:${detail.providerContact.phone}`}><Phone size={15}/>{detail.providerContact.phone}</a>}
                  {detail.providerContact?.email && <a href={`mailto:${detail.providerContact.email}`}><Mail size={15}/>{detail.providerContact.email}</a>}
                  {!detail.providerContact?.email && !detail.providerContact?.phone && <p>Contact details are not available.</p>}
                  {!['cancelled', 'rejected'].includes(detail.status) && <button className="button secondary small" type="button" onClick={() => { setActionError(''); setDialogType('message'); }}><MessageSquare size={15}/> Message Provider</button>}
                </section>
                {detail.notes && <section className="customer-booking-notes"><h3>Notes</h3><p>{detail.notes}</p></section>}
              </div>
              <footer className="customer-booking-drawer-actions">
                {Number(detail.balanceDue) > 0 && ['accepted', 'confirmed'].includes(detail.status) && <button className="button customer-booking-pay" type="button" onClick={() => onNavigate(`/customer/bookings/${detail.id}`)}><CreditCard size={16}/> Pay Now</button>}
                {detail.canReschedule && <button className="button secondary" type="button" onClick={() => { setActionError(''); setDialogType('reschedule'); }}><CalendarRange size={16}/> Reschedule request</button>}
                {detail.canCancel && <button className="button danger" type="button" onClick={() => { setActionError(''); setDialogType('cancel'); }}>Cancel booking</button>}
                {detail.canReview && <button className="button secondary" type="button" onClick={() => onNavigate(`/customer/dashboard?view=reviews&bookingId=${detail.id}`)}>★ Leave a review</button>}
              </footer>
            </>}
      </aside>
    </div>}
    {dialogType && selected && <BookingActionDialog type={dialogType} booking={detail || selected}
      busy={actionBusy} error={actionError} onClose={() => { setDialogType(''); setActionError(''); }} onSubmit={submitAction}/>}
  </section>;
}

export function CustomerBookingDetailsPage({ bookingId, api, onNavigate }) {
  const [booking, setBooking] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [cancelError, setCancelError] = useState('');
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [paymentProviders, setPaymentProviders] = useState([]);
  const [paymentProvidersLoading, setPaymentProvidersLoading] = useState(false);
  const [paymentProvider, setPaymentProvider] = useState('');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentId, setPaymentId] = useState(null);
  const [paymentMessage, setPaymentMessage] = useState('');
  const [paymentError, setPaymentError] = useState('');
  const [paymentBusy, setPaymentBusy] = useState(false);

  const loadBooking = useCallback(async (signal) => {
    setLoading(true);
    setError('');
    try {
      const response = await api(`/customer/bookings/${bookingId}`, { signal });
      if (!response?.data?.id) throw new Error('The server returned an invalid booking.');
      setBooking(response.data);
    } catch (issue) {
      if (issue.name !== 'AbortError') setError(issue.message || 'Booking details could not be loaded.');
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [api, bookingId]);

  useEffect(() => {
    const controller = new AbortController();
    loadBooking(controller.signal);
    return () => controller.abort();
  }, [loadBooking]);

  useEffect(() => {
    if (!booking || !['accepted', 'confirmed'].includes(booking.status)
      || Number(booking.balanceDue) <= 0) {
      setPaymentProviders([]);
      setPaymentProvidersLoading(false);
      return undefined;
    }
    const controller = new AbortController();
    setPaymentProvidersLoading(true);
    setPaymentError('');
    api('/customer/payment-providers', { signal: controller.signal }).then((response) => {
      if (controller.signal.aborted) return;
      const providers = Array.isArray(response?.data) ? response.data : [];
      setPaymentProviders(providers);
      setPaymentProvider((current) => providers.some((provider) => provider.id === current)
        ? current : providers[0]?.id || '');
    }).catch((issue) => {
      if (issue.name !== 'AbortError' && !controller.signal.aborted) {
        setPaymentError(issue.message || 'Payment providers could not be loaded.');
      }
    }).finally(() => {
      if (!controller.signal.aborted) setPaymentProvidersLoading(false);
    });
    return () => controller.abort();
  }, [api, booking?.balanceDue, booking?.status]);

  async function cancelBooking({ reason }) {
    if (!booking) return;
    setBusy(true);
    setCancelError('');
    try {
      await api(`/customer/bookings/${booking.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
      setCancelDialogOpen(false);
      await loadBooking();
    } catch (issue) {
      setCancelError(issue.message || 'The booking could not be cancelled.');
    } finally {
      setBusy(false);
    }
  }

  async function beginPayment(event) {
    event.preventDefault();
    setPaymentBusy(true);
    setPaymentError('');
    setPaymentMessage('');
    try {
      const response = await api(`/customer/bookings/${booking.id}/payments`, {
        method: 'POST',
        body: JSON.stringify({
          amount: paymentAmount || Number(booking.balanceDue).toFixed(2),
          provider: paymentProvider,
          idempotencyKey: globalThis.crypto.randomUUID(),
        }),
      });
      if (!response?.data?.id) throw new Error('The server did not create a payment record.');
      setPaymentId(Number(response.data.id));
      if (response.data.checkoutUrl) {
        window.location.assign(response.data.checkoutUrl);
        return;
      }
      setPaymentMessage('Checkout was not confirmed. The payment remains pending; verify its status before trying again.');
    } catch (issue) {
      const pendingId = Number(issue.response?.data?.data?.id);
      if (Number.isSafeInteger(pendingId) && pendingId > 0) setPaymentId(pendingId);
      setPaymentError(issue.response?.data?.error || issue.message || 'Payment checkout could not be started.');
    } finally {
      setPaymentBusy(false);
    }
  }

  async function verifyPayment() {
    if (!paymentId) return;
    setPaymentBusy(true);
    setPaymentError('');
    setPaymentMessage('');
    try {
      const response = await api(`/customer/payments/${paymentId}/verify`, { method: 'POST' });
      if (response?.data?.status === 'paid') {
        setPaymentMessage('The provider verified this payment.');
        await loadBooking();
      } else {
        setPaymentMessage('The provider has not confirmed this payment yet. No booking status was changed.');
      }
    } catch (issue) {
      setPaymentError(issue.message || 'Payment status could not be verified.');
    } finally {
      setPaymentBusy(false);
    }
  }

  if (loading) return <main className="customer-service-booking-details"><div className="loading" role="status"><span className="spinner"/>Loading booking details…</div></main>;
  if (error && !booking) return <main className="customer-service-booking-details"><button className="button secondary small" type="button" onClick={() => onNavigate('/customer/dashboard?view=bookings')}><ArrowLeft size={16}/> My bookings</button><div className="alert error" role="alert">{error}</div></main>;
  if (!booking) return null;

  return <main className="customer-service-booking-details">
    <button className="button secondary small" type="button" onClick={() => onNavigate('/customer/dashboard?view=bookings')}><ArrowLeft size={16}/> My bookings</button>
    <header className="customer-service-booking-details-header"><div><p className="eyebrow">BOOKING DETAILS</p><h1>{booking.reference}</h1><p>{booking.eventTitle || 'Event'} · {booking.vendorName || 'Vendor'}</p></div><span className={`pill ${String(booking.status).replaceAll('_', '-')}`}>{statusLabel(booking.status)}</span></header>
    {error && <p className="alert error" role="alert">{error}</p>}
    <section className="panel customer-service-booking-details-grid">
      <div><small>Vendor</small><strong>{booking.vendorName || 'Not provided'}</strong></div>
      <div><small>Service</small><strong>{booking.serviceTitle || booking.serviceDescription || 'Not provided'}</strong></div>
      <div><small>Event date</small><strong>{formatBookingDate(booking.eventDate)}</strong></div>
      <div><small>Requested date and time</small><strong>{formatBookingDate(booking.scheduledDate, { dateStyle: 'medium', timeStyle: 'short' })}</strong></div>
      <div><small>Location</small><strong>{booking.location || 'Not provided'}</strong></div>
      {booking.eventType && <div><small>Event type</small><strong>{booking.eventType}</strong></div>}
      {booking.eventGuestCount != null && <div><small>Expected guests</small><strong>{booking.eventGuestCount}</strong></div>}
      {booking.eventBudget != null && <div><small>Event budget</small><strong>{money(booking.eventBudget, booking.currency)}</strong></div>}
      <div><small>Price / quotation</small><strong>{booking.quotedAmount > 0 ? money(booking.quotedAmount, booking.currency) : 'Quotation pending'}</strong></div>
      <div><small>Payment status</small><strong>{statusLabel(booking.paymentStatus)}</strong></div>
      <div><small>Booking status</small><strong>{statusLabel(booking.status)}</strong></div>
      <div><small>Requested on</small><strong>{formatBookingDate(booking.createdAt)}</strong></div>
      {booking.moderationReason && <div className="customer-service-booking-details-wide"><small>Latest update</small><p>{booking.moderationReason}</p></div>}
      {booking.eventDescription && <div className="customer-service-booking-details-wide"><small>Event description</small><p>{booking.eventDescription}</p></div>}
      {booking.eventNotes && <div className="customer-service-booking-details-wide"><small>Event notes</small><p>{booking.eventNotes}</p></div>}
      {booking.serviceDescription && booking.serviceDescription !== booking.serviceTitle && <div className="customer-service-booking-details-wide"><small>Service details</small><p>{booking.serviceDescription}</p></div>}
    </section>
    {['accepted', 'confirmed'].includes(booking.status) && Number(booking.balanceDue) > 0 && <section className="panel customer-service-booking-payment-checkout">
      <h2>Pay booking balance</h2>
      <p>Verified payments only change the booking status. Remaining balance: <strong>{money(booking.balanceDue, booking.currency)}</strong>.</p>
      {paymentError && <p className="alert error" role="alert">{paymentError}</p>}
      {paymentMessage && <p className="alert" role="status">{paymentMessage}</p>}
      {paymentProvidersLoading ? <p className="muted" role="status">Loading secure payment options…</p>
        : paymentProviders.length > 0 ? <form onSubmit={beginPayment}>
        <label className="field"><span>Payment provider</span><select required value={paymentProvider} onChange={(event) => setPaymentProvider(event.target.value)}>{paymentProviders.map((provider) => <option value={provider.id} key={provider.id}>{provider.name}</option>)}</select></label>
        <label className="field"><span>Amount (ETB)</span><input type="number" min="0.01" max={Number(booking.balanceDue).toFixed(2)} step="0.01" required value={paymentAmount || Number(booking.balanceDue).toFixed(2)} onChange={(event) => setPaymentAmount(event.target.value)} /></label>
        <button className="button" type="submit" disabled={paymentBusy || !paymentProvider}>{paymentBusy ? 'Starting secure checkout…' : 'Continue to secure checkout'}</button>
      </form> : !paymentError && <p className="muted">Online payment is unavailable because no payment provider is configured.</p>}
      {paymentId && <button className="button secondary" type="button" disabled={paymentBusy} onClick={verifyPayment}>{paymentBusy ? 'Verifying…' : 'Verify payment status'}</button>}
    </section>}
    <div className="customer-service-booking-actions">
      <button className="button secondary" type="button" onClick={() => window.print()}>Print summary</button>
      {booking.canReview && <button className="button" type="button" onClick={() => onNavigate(`/customer/dashboard?view=reviews&bookingId=${booking.id}`)}>Leave a review</button>}
      {booking.canReschedule && <button className="button secondary" type="button" disabled={busy} onClick={() => setRescheduleOpen(true)}>Request reschedule</button>}
      {booking.canCancel && <button className="button danger" type="button" disabled={busy} onClick={() => { setCancelError(''); setCancelDialogOpen(true); }}>{busy ? 'Updating…' : 'Cancel booking'}</button>}
    </div>
    {cancelDialogOpen && <BookingActionDialog type="cancel" booking={booking} busy={busy} error={cancelError}
      onClose={() => { setCancelDialogOpen(false); setCancelError(''); }} onSubmit={cancelBooking}/>}
    {rescheduleOpen && <div className="customer-booking-modal-backdrop" role="presentation"><section className="customer-booking-modal" role="dialog" aria-modal="true" aria-labelledby="customer-booking-reschedule-title"><h2 id="customer-booking-reschedule-title">Request a new date</h2><RescheduleForm booking={booking} api={api} onCancel={() => setRescheduleOpen(false)} onSaved={async () => { setRescheduleOpen(false); await loadBooking(); }} /></section></div>}
  </main>;
}
