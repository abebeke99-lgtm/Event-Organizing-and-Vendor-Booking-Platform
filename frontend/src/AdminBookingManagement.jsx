import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BadgeCheck,
  CalendarDays,
  CalendarRange,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleDollarSign,
  CircleX,
  Clock3,
  CreditCard,
  Download,
  Eye,
  FilterX,
  MapPin,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import apiClient from './api/axios.js';
import './adminBookingManagement.css';

const initialPagination = { page: 1, pageSize: 5, total: 0 };
const bookingStatuses = ['requested', 'under_review', 'quoted', 'accepted', 'confirmed', 'in_progress', 'rejected', 'cancelled', 'completed'];
const paymentStatuses = ['unpaid', 'pending', 'authorized', 'paid', 'failed', 'refunded', 'partially_refunded', 'refund_pending'];
const emptyFilters = {
  bookingId: '',
  customerName: '',
  providerName: '',
  eventOrService: '',
  status: '',
  paymentStatus: '',
  bookingDate: '',
  dateFrom: '',
  dateTo: '',
};
const tabs = [
  { id: 'all', label: 'All Bookings', icon: CalendarDays, summaryKey: 'total' },
  { id: 'pending', label: 'Pending', icon: Clock3, summaryKey: 'pending' },
  { id: 'confirmed', label: 'Confirmed', icon: CircleCheck, summaryKey: 'confirmed' },
  { id: 'completed', label: 'Completed', icon: BadgeCheck, summaryKey: 'completed' },
  { id: 'cancelled', label: 'Cancelled', icon: CircleX, summaryKey: 'cancelled' },
  { id: 'rejected', label: 'Rejected', icon: X, summaryKey: 'rejected' },
];

function errorText(error) {
  return error.response?.data?.error || error.response?.data?.message || 'Unable to load or update booking information. Please try again.';
}

function formatDate(value, dateOnly = false) {
  if (!value) return '—';
  const date = new Date(String(value).replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat(undefined, dateOnly
    ? { dateStyle: 'medium' }
    : { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function formatAmount(amount, currency) {
  const value = Number(amount);
  if (!Number.isFinite(value)) return '—';
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: currency || 'ETB',
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${currency || ''} ${value.toLocaleString()}`.trim();
  }
}

function statusLabel(status) {
  if (['requested', 'under_review', 'quoted'].includes(status)) return 'Pending';
  if (['accepted', 'confirmed'].includes(status)) return 'Confirmed';
  if (status === 'in_progress') return 'In progress';
  return status ? status.replaceAll('_', ' ') : 'Unknown';
}

function statusOptionLabel(status) {
  return status.replaceAll('_', ' ').replace(/^\w/, (letter) => letter.toUpperCase());
}

function statusClass(status) {
  if (['requested', 'under_review', 'quoted'].includes(status)) return 'pending';
  if (['accepted', 'confirmed'].includes(status)) return 'confirmed';
  return status || 'unknown';
}

function bookingTabForStatus(status) {
  if (['requested', 'under_review', 'quoted'].includes(status)) return 'pending';
  if (['accepted', 'confirmed', 'in_progress'].includes(status)) return 'confirmed';
  return ['completed', 'cancelled', 'rejected'].includes(status) ? status : 'all';
}

function Modal({ title, children, onClose, footer, wide = false }) {
  return (
    <div className="overlay admin-booking-overlay" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className={`modal admin-booking-modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="admin-booking-modal-head">
          <h2>{title}</h2>
          <button className="admin-booking-icon-button" type="button" onClick={onClose} aria-label="Close"><X size={18}/></button>
        </div>
        <div className="admin-booking-modal-body">{children}</div>
        {footer && <div className="admin-booking-modal-foot">{footer}</div>}
      </section>
    </div>
  );
}

function BookingAvatar({ name, src, className = '' }) {
  const initials = String(name || '?').trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
  return (
    <span className={`admin-booking-avatar ${className}`}>
      {src && <img src={src} alt="" onError={(event) => { event.currentTarget.style.display = 'none'; }}/>}
      <span>{initials || '?'}</span>
    </span>
  );
}

function StatusBadge({ value, payment = false }) {
  const status = payment ? (value || 'unpaid') : statusClass(value);
  return <span className={`admin-booking-badge ${payment ? `payment-${status}` : status}`}>{payment ? status.replaceAll('_', ' ') : statusLabel(value)}</span>;
}

export default function AdminBookingManagement({ initialStatus = '', permissions = {} } = {}) {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const focusId = params.get('focus');
  const initialBookingId = /^\d+$/.test(focusId || '') ? `BK-${focusId}` : '';
  const initialFilters = { ...emptyFilters, bookingId: initialBookingId, status: bookingStatuses.includes(initialStatus) ? initialStatus : '' };
  const [bookings, setBookings] = useState([]);
  const [filterOptions, setFilterOptions] = useState({ events: [], services: [], serviceDescriptions: [] });
  const [pagination, setPagination] = useState(initialPagination);
  const [filters, setFilters] = useState(initialFilters);
  const [appliedFilters, setAppliedFilters] = useState(initialFilters);
  const [activeTab, setActiveTab] = useState(bookingTabForStatus(initialStatus));
  const [sortBy, setSortBy] = useState('created_at');
  const [sortDirection, setSortDirection] = useState('desc');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [modal, setModal] = useState(null);
  const [detail, setDetail] = useState(null);
  const [reason, setReason] = useState('');
  const [scheduledDate, setScheduledDate] = useState('');
  const [summary, setSummary] = useState(null);
  const [focusPayment, setFocusPayment] = useState(false);
  const paymentSectionRef = useRef(null);
  const openedFocus = useRef('');
  const actionPermission = Boolean(permissions.approve);
  const exportPermission = Boolean(permissions.export);
  const managePermission = Boolean(permissions.manage);

  const loadBookings = useCallback(async (page = 1) => {
    setLoading(true);
    setError('');
    const requestParams = {
      page,
      pageSize: pagination.pageSize,
      sortBy,
      sortDirection,
      ...(activeTab !== 'all' ? { statusGroup: activeTab } : {}),
      ...(appliedFilters.bookingId ? { bookingId: appliedFilters.bookingId.trim() } : {}),
      ...(appliedFilters.customerName ? { customerName: appliedFilters.customerName.trim() } : {}),
      ...(appliedFilters.providerName ? { providerName: appliedFilters.providerName.trim() } : {}),
      ...(appliedFilters.status ? { status: appliedFilters.status } : {}),
      ...(appliedFilters.paymentStatus ? { paymentStatus: appliedFilters.paymentStatus } : {}),
      ...(appliedFilters.bookingDate ? { bookingDate: appliedFilters.bookingDate } : {}),
      ...(appliedFilters.dateFrom ? { dateFrom: appliedFilters.dateFrom } : {}),
      ...(appliedFilters.dateTo ? { dateTo: appliedFilters.dateTo } : {}),
    };
    const [filterType, ...filterParts] = (appliedFilters.eventOrService || '').split(':');
    const filterId = filterParts.join(':');
    if (filterType === 'event' && filterId) requestParams.eventId = filterId;
    if (filterType === 'service' && filterId) requestParams.serviceId = filterId;
    if (filterType === 'description' && filterId) requestParams.serviceDescription = filterId;
    try {
      const response = await apiClient.get('/admin/bookings', { params: requestParams });
      setBookings(response.data.data || []);
      setPagination(response.data.pagination || initialPagination);
      setSummary(response.data.summary || null);
    } catch (issue) {
      setError(errorText(issue));
      setBookings([]);
      setSummary(null);
      setPagination((current) => ({ ...current, total: 0 }));
    } finally {
      setLoading(false);
    }
  }, [activeTab, appliedFilters, pagination.pageSize, sortBy, sortDirection]);

  const loadFilterOptions = useCallback(async () => {
    try {
      const response = await apiClient.get('/admin/bookings/filters');
      setFilterOptions(response.data.data || { events: [], services: [], serviceDescriptions: [] });
    } catch (issue) {
      setError(errorText(issue));
    }
  }, []);

  const openDetails = useCallback(async (booking, showPayments = false) => {
    setError('');
    setDetail(null);
    setFocusPayment(showPayments);
    setModal({ kind: 'details', booking });
    try {
      const response = await apiClient.get(`/admin/bookings/${booking.id}`);
      setDetail(response.data.data);
    } catch (issue) {
      setError(errorText(issue));
    }
  }, []);

  useEffect(() => { loadBookings(1); }, [loadBookings]);
  useEffect(() => { loadFilterOptions(); }, [loadFilterOptions]);

  useEffect(() => {
    if (!focusId || loading || openedFocus.current === focusId) return;
    const booking = bookings.find((row) => Number(row.id) === Number(focusId));
    if (booking) {
      openedFocus.current = focusId;
      openDetails(booking);
    }
  }, [bookings, focusId, loading, openDetails]);

  useEffect(() => {
    if (!focusPayment || !detail) return;
    paymentSectionRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    setFocusPayment(false);
  }, [detail, focusPayment]);

  function openAction(booking, action) {
    setReason('');
    setScheduledDate(String(booking.scheduled_date || booking.event_start_date || '').replace(' ', 'T').slice(0, 16));
    setError('');
    setModal({ kind: action, booking });
  }

  async function submitAction(event) {
    event.preventDefault();
    if (!modal) return;
    setBusy(true);
    setError('');
    try {
      if (modal.kind === 'reschedule') {
        await apiClient.post(`/admin/bookings/${modal.booking.id}/reschedule`, {
          scheduled_date: scheduledDate,
          reason,
        });
        setNotice('Booking rescheduled and both parties notified.');
      } else {
        await apiClient.patch(`/admin/bookings/${modal.booking.id}/status`, {
          status: modal.kind,
          reason,
        });
        setNotice(`Booking ${modal.kind === 'accepted' ? 'confirmed' : modal.kind.replaceAll('_', ' ')} successfully.`);
      }
      setModal(null);
      await loadBookings(pagination.page);
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setBusy(false);
    }
  }

  async function exportBookings() {
    setBusy(true);
    setError('');
    const requestParams = {
      sortBy,
      sortDirection,
      ...(activeTab !== 'all' ? { statusGroup: activeTab } : {}),
      ...(appliedFilters.bookingId ? { bookingId: appliedFilters.bookingId.trim() } : {}),
      ...(appliedFilters.customerName ? { customerName: appliedFilters.customerName.trim() } : {}),
      ...(appliedFilters.providerName ? { providerName: appliedFilters.providerName.trim() } : {}),
      ...(appliedFilters.status ? { status: appliedFilters.status } : {}),
      ...(appliedFilters.paymentStatus ? { paymentStatus: appliedFilters.paymentStatus } : {}),
      ...(appliedFilters.bookingDate ? { bookingDate: appliedFilters.bookingDate } : {}),
      ...(appliedFilters.dateFrom ? { dateFrom: appliedFilters.dateFrom } : {}),
      ...(appliedFilters.dateTo ? { dateTo: appliedFilters.dateTo } : {}),
    };
    const [filterType, ...filterParts] = (appliedFilters.eventOrService || '').split(':');
    const filterId = filterParts.join(':');
    if (filterType === 'event' && filterId) requestParams.eventId = filterId;
    if (filterType === 'service' && filterId) requestParams.serviceId = filterId;
    if (filterType === 'description' && filterId) requestParams.serviceDescription = filterId;
    try {
      const response = await apiClient.get('/admin/bookings/export', { params: requestParams, responseType: 'blob' });
      const url = URL.createObjectURL(response.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'booking-report.csv';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setBusy(false);
    }
  }

  function sort(column) {
    if (sortBy === column) setSortDirection((direction) => direction === 'asc' ? 'desc' : 'asc');
    else {
      setSortBy(column);
      setSortDirection('asc');
    }
  }

  function applyFilters(event) {
    event.preventDefault();
    setAppliedFilters({ ...filters });
    setPagination((current) => ({ ...current, page: 1 }));
    setNotice('');
  }

  function clearFilters() {
    setFilters({ ...emptyFilters });
    setAppliedFilters({ ...emptyFilters });
    setActiveTab('all');
    setPagination((current) => ({ ...current, page: 1 }));
    setNotice('');
  }

  function selectTab(tab) {
    setActiveTab(tab);
    setFilters((current) => ({ ...current, status: '' }));
    setAppliedFilters((current) => ({ ...current, status: '' }));
    setPagination((current) => ({ ...current, page: 1 }));
    setNotice('');
  }

  const actionOptions = (booking) => {
    const actions = [];
    if (!actionPermission) return actions;
    if (['requested', 'under_review', 'quoted'].includes(booking.status)) {
      actions.push(['accepted', 'Confirm', false], ['rejected', 'Reject', false], ['cancelled', 'Cancel', false]);
    } else if (booking.status === 'accepted') {
      actions.push(['cancelled', 'Cancel', false]);
    } else if (booking.status === 'confirmed') {
      actions.push(['completed', 'Complete', Number(booking.can_complete) !== 1], ['cancelled', 'Cancel', false]);
    }
    if (managePermission && ['requested', 'under_review', 'quoted', 'accepted'].includes(booking.status)) {
      actions.push(['reschedule', 'Reschedule', false]);
    }
    return actions;
  };

  const actionTitle = modal?.kind === 'reschedule' ? 'Reschedule booking' : `${({
    accepted: 'Confirm',
    rejected: 'Reject',
    cancelled: 'Cancel',
    completed: 'Complete',
  })[modal?.kind] || statusOptionLabel(modal?.kind || '')} booking`;
  const reasonRequired = ['cancelled', 'rejected', 'reschedule'].includes(modal?.kind);
  const pageCount = Math.max(1, Math.ceil(pagination.total / pagination.pageSize));

  return (
    <section className="admin-booking-management">
      <div className="admin-booking-heading">
        <div className="admin-booking-heading-title">
          <span className="admin-booking-heading-icon"><CalendarDays size={23}/></span>
          <div>
            <h1>Booking Management</h1>
            <p>Manage, monitor, and review customer bookings.</p>
          </div>
        </div>
        <div className="admin-booking-heading-actions">
          {exportPermission && <button className="admin-booking-button secondary" type="button" onClick={exportBookings} disabled={busy}>
            <Download size={16}/> Export Bookings
          </button>}
          <button className="admin-booking-button primary" type="button" onClick={() => loadBookings(pagination.page)} disabled={loading}>
            <RefreshCw size={16} className={loading ? 'is-spinning' : ''}/> Refresh Data
          </button>
        </div>
      </div>

      {notice && <div className="admin-booking-alert success" role="status">{notice}<button type="button" onClick={() => setNotice('')} aria-label="Dismiss message"><X size={15}/></button></div>}
      {error && <div className="admin-booking-alert error" role="alert">{error}<button type="button" onClick={() => setError('')} aria-label="Dismiss error"><X size={15}/></button></div>}

      <div className="admin-booking-stats" aria-label="Booking statistics">
        {[
          { label: 'Total Bookings', key: 'total', icon: CalendarDays, tone: 'blue' },
          { label: 'Pending', key: 'pending', icon: Clock3, tone: 'orange' },
          { label: 'Confirmed', key: 'confirmed', icon: CircleCheck, tone: 'green' },
          { label: 'Cancelled', key: 'cancelled', icon: CircleX, tone: 'red' },
          { label: 'Completed', key: 'completed', icon: BadgeCheck, tone: 'purple' },
        ].map(({ label, key, icon: Icon, tone }) => (
          <article className="admin-booking-stat" key={key}>
            <span className={`admin-booking-stat-icon ${tone}`}><Icon size={20}/></span>
            <div className="admin-booking-stat-copy">
              <strong>{summary ? Number(summary[key] || 0).toLocaleString() : <span className="admin-booking-stat-skeleton"/>}</strong>
              <span>{label}</span>
            </div>
          </article>
        ))}
      </div>

      <nav className="admin-booking-tabs" aria-label="Booking status tabs">
        {tabs.map(({ id, label, icon: Icon, summaryKey }) => (
          <button key={id} type="button" className={activeTab === id ? 'active' : ''} aria-current={activeTab === id ? 'page' : undefined} onClick={() => selectTab(id)}>
            <Icon size={15}/><span>{label}</span>
            {summary && <span className="admin-booking-tab-count">{Number(summary[summaryKey] || 0).toLocaleString()}</span>}
          </button>
        ))}
      </nav>

      <form className="admin-booking-filters" onSubmit={applyFilters}>
        <label className="admin-booking-search-field">
          <span>Booking ID</span>
          <span className="admin-booking-input-wrap"><Search size={16}/><input aria-label="Search by booking ID" placeholder="e.g. BK-000021" value={filters.bookingId} onChange={(event) => setFilters({ ...filters, bookingId: event.target.value })}/></span>
        </label>
        <label className="admin-booking-search-field">
          <span>Customer</span>
          <span className="admin-booking-input-wrap"><Search size={16}/><input aria-label="Search by customer name" placeholder="Search customer..." value={filters.customerName} onChange={(event) => setFilters({ ...filters, customerName: event.target.value })}/></span>
        </label>
        <label className="admin-booking-search-field">
          <span>Provider</span>
          <span className="admin-booking-input-wrap"><Search size={16}/><input aria-label="Search by provider name" placeholder="Search provider..." value={filters.providerName} onChange={(event) => setFilters({ ...filters, providerName: event.target.value })}/></span>
        </label>
        <label>
          <span>Event / Service</span>
          <span className="admin-booking-select-wrap">
            <select aria-label="Filter by event or service" value={filters.eventOrService} onChange={(event) => setFilters({ ...filters, eventOrService: event.target.value })}>
              <option value="">All Events / Services</option>
              {filterOptions.events.length > 0 && <optgroup label="Events">
                {filterOptions.events.map((event) => <option key={`event-${event.id}`} value={`event:${event.id}`}>{event.name}</option>)}
              </optgroup>}
              {filterOptions.services.length > 0 && <optgroup label="Services">
                {filterOptions.services.map((service) => <option key={`service-${service.id}`} value={`service:${service.id}`}>{service.name}</option>)}
              </optgroup>}
              {filterOptions.serviceDescriptions.length > 0 && <optgroup label="Other services">
                {filterOptions.serviceDescriptions.map((description) => <option key={`description-${description}`} value={`description:${description}`}>{description}</option>)}
              </optgroup>}
            </select><ChevronDown size={15}/>
          </span>
        </label>
        <label>
          <span>Booking Status</span>
          <span className="admin-booking-select-wrap">
            <select aria-label="Filter by booking status" value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })}>
              <option value="">All Statuses</option>
              {bookingStatuses.map((value) => <option key={value} value={value}>{statusOptionLabel(value)}</option>)}
            </select><ChevronDown size={15}/>
          </span>
        </label>
        <label>
          <span>Payment</span>
          <span className="admin-booking-select-wrap">
            <select aria-label="Filter by payment status" value={filters.paymentStatus} onChange={(event) => setFilters({ ...filters, paymentStatus: event.target.value })}>
              <option value="">All Payments</option>
              {paymentStatuses.map((value) => <option key={value} value={value}>{value.replaceAll('_', ' ')}</option>)}
            </select><ChevronDown size={15}/>
          </span>
        </label>
        <label>
          <span>Booking Date</span>
          <span className="admin-booking-input-wrap"><CalendarRange size={15}/><input aria-label="Filter by booking date" type="date" value={filters.bookingDate} onChange={(event) => setFilters({ ...filters, bookingDate: event.target.value })}/></span>
        </label>
        <label>
          <span>Event date from</span>
          <input aria-label="Event date from" type="date" value={filters.dateFrom} onChange={(event) => setFilters({ ...filters, dateFrom: event.target.value })}/>
        </label>
        <label>
          <span>Event date to</span>
          <input aria-label="Event date to" type="date" value={filters.dateTo} onChange={(event) => setFilters({ ...filters, dateTo: event.target.value })}/>
        </label>
        <div className="admin-booking-filter-actions">
          <button className="admin-booking-button primary" type="submit"><Search size={16}/> Search</button>
          <button className="admin-booking-button light" type="button" onClick={clearFilters}><FilterX size={16}/> Clear Filters</button>
        </div>
      </form>

      <div className="admin-booking-table-card">
        <div className="admin-booking-table-topline">
          <strong>{activeTab === 'all' ? 'All Bookings' : tabs.find((tab) => tab.id === activeTab)?.label}</strong>
          <span>{loading ? 'Loading…' : `${pagination.total.toLocaleString()} matching bookings`}</span>
        </div>
        <div className="admin-booking-table-scroll">
          <table className="admin-booking-table">
            <thead><tr>
              <th>#</th>
              <th><button type="button" onClick={() => sort('id')}>Booking ID <span>{sortBy === 'id' ? (sortDirection === 'asc' ? '↑' : '↓') : ''}</span></button></th>
              <th><button type="button" onClick={() => sort('customer_name')}>Customer <span>{sortBy === 'customer_name' ? (sortDirection === 'asc' ? '↑' : '↓') : ''}</span></button></th>
              <th><button type="button" onClick={() => sort('event_title')}>Event / Service <span>{sortBy === 'event_title' ? (sortDirection === 'asc' ? '↑' : '↓') : ''}</span></button></th>
              <th><button type="button" onClick={() => sort('vendor_name')}>Provider <span>{sortBy === 'vendor_name' ? (sortDirection === 'asc' ? '↑' : '↓') : ''}</span></button></th>
              <th><button type="button" onClick={() => sort('created_at')}>Booking Date <span>{sortBy === 'created_at' ? (sortDirection === 'asc' ? '↑' : '↓') : ''}</span></button></th>
              <th><button type="button" onClick={() => sort('scheduled_date')}>Event Date <span>{sortBy === 'scheduled_date' ? (sortDirection === 'asc' ? '↑' : '↓') : ''}</span></button></th>
              <th><button type="button" onClick={() => sort('quoted_amount')}>Amount <span>{sortBy === 'quoted_amount' ? (sortDirection === 'asc' ? '↑' : '↓') : ''}</span></button></th>
              <th>Payment</th><th>Status</th><th>Actions</th>
            </tr></thead>
            <tbody>
              {loading ? <tr><td colSpan="11"><div className="admin-booking-loading"><span className="admin-booking-spinner"/>Loading bookings…</div></td></tr>
                : error && bookings.length === 0 ? <tr><td colSpan="11"><div className="admin-booking-empty"><strong>Bookings could not be loaded</strong><span>Check your connection and try again.</span><button type="button" onClick={() => loadBookings(pagination.page)}>Retry</button></div></td></tr>
                  : bookings.length === 0 ? <tr><td colSpan="11"><div className="admin-booking-empty"><strong>No bookings found</strong><span>Try adjusting your search or filters.</span><button type="button" onClick={clearFilters}>Clear filters</button></div></td></tr>
                    : bookings.map((booking, index) => (
                      <tr key={booking.id}>
                        <td>{(pagination.page - 1) * pagination.pageSize + index + 1}</td>
                        <td><strong className="admin-booking-reference">{booking.reference}</strong></td>
                        <td>
                          <div className="admin-booking-person"><BookingAvatar name={booking.customer_name} src={booking.customer_avatar}/><span><strong>{booking.customer_name || 'Customer'}</strong><small>{booking.customer_email}</small></span></div>
                        </td>
                        <td>
                          <div className="admin-booking-item">
                            {booking.event_image
                              ? <img className="admin-booking-thumbnail" src={booking.event_image} alt="" loading="lazy" onError={(event) => { event.currentTarget.style.visibility = 'hidden'; }}/>
                              : <span className="admin-booking-thumbnail placeholder"><CalendarDays size={16}/></span>}
                            <span><strong>{booking.event_title || 'Event'}</strong><small>{booking.service_title || booking.service_description || booking.category_name || '—'}</small></span>
                          </div>
                        </td>
                        <td><div className="admin-booking-person compact"><BookingAvatar name={booking.vendor_name} src={booking.vendor_avatar}/><span><strong>{booking.vendor_name || 'Provider'}</strong><small>{booking.vendor_contact_name || booking.vendor_email || '—'}</small></span></div></td>
                        <td>{formatDate(booking.created_at, true)}</td>
                        <td>{formatDate(booking.scheduled_date || booking.event_start_date, true)}</td>
                        <td className="admin-booking-amount">{formatAmount(booking.quoted_amount, booking.currency)}</td>
                        <td><StatusBadge value={booking.payment_status} payment/></td>
                        <td><StatusBadge value={booking.status}/></td>
                        <td>
                          <div className="admin-booking-row-actions">
                            <button className="admin-booking-icon-button" type="button" aria-label={`View booking ${booking.reference}`} title="View details" onClick={() => openDetails(booking)}><Eye size={16}/></button>
                            {Number(booking.payment_count) > 0 && <button className="admin-booking-icon-button" type="button" aria-label={`View payments for ${booking.reference}`} title="View payment details" onClick={() => openDetails(booking, true)}><CreditCard size={16}/></button>}
                            {actionOptions(booking).map(([action, label, disabled]) => (
                              <button
                                key={action}
                                className={`admin-booking-action-button ${['cancelled', 'rejected'].includes(action) ? 'danger' : action === 'accepted' ? 'success' : ''}`}
                                type="button"
                                aria-label={`${label} booking ${booking.reference}`}
                                disabled={busy || disabled}
                                title={disabled ? 'A booking cannot be completed before its scheduled date.' : label}
                                onClick={() => openAction(booking, action)}
                              >{action === 'accepted' ? <Check size={14}/> : action === 'cancelled' || action === 'rejected' ? <X size={14}/> : action === 'completed' ? <BadgeCheck size={14}/> : <CalendarRange size={14}/>}</button>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ))}
            </tbody>
          </table>
        </div>
        <div className="admin-booking-pagination">
          <div className="admin-booking-page-size">
            <span>Rows per page</span>
            <select aria-label="Rows per page" value={pagination.pageSize} onChange={(event) => setPagination((current) => ({ ...current, pageSize: Number(event.target.value), page: 1 }))}>
              {[5, 10, 20, 50].map((size) => <option key={size} value={size}>{size}</option>)}
            </select>
            <span>Showing {pagination.total ? ((pagination.page - 1) * pagination.pageSize) + 1 : 0}–{Math.min(pagination.page * pagination.pageSize, pagination.total)} of {pagination.total.toLocaleString()}</span>
          </div>
          <div className="admin-booking-page-controls">
            <span>Page {pagination.page} of {pageCount}</span>
            <button type="button" className="admin-booking-icon-button" disabled={pagination.page <= 1 || loading} onClick={() => loadBookings(pagination.page - 1)} aria-label="Previous page"><ChevronLeft size={17}/></button>
            <button type="button" className="admin-booking-icon-button" disabled={pagination.page >= pageCount || loading} onClick={() => loadBookings(pagination.page + 1)} aria-label="Next page"><ChevronRight size={17}/></button>
          </div>
        </div>
      </div>

      {modal?.kind === 'details' && (
        <Modal title={`Booking Details · ${modal.booking.reference}`} onClose={() => setModal(null)} wide footer={
          <>
            <span className="admin-booking-modal-foot-note">Booking and payment history are read-only.</span>
            <button className="admin-booking-button secondary" type="button" onClick={() => setModal(null)}>Close</button>
          </>
        }>
          {error && <div className="admin-booking-alert error" role="alert">{error}</div>}
          {!detail ? <div className="admin-booking-loading"><span className="admin-booking-spinner"/>Loading booking details…</div> : (
            <div className="admin-booking-detail-grid">
              <section className="admin-booking-detail-card">
                <h3><CalendarDays size={16}/> Booking Information</h3>
                <dl>
                  <div><dt>Booking ID</dt><dd>{detail.reference}</dd></div>
                  <div><dt>Status</dt><dd><StatusBadge value={detail.status}/></dd></div>
                  <div><dt>Booked</dt><dd>{formatDate(detail.created_at)}</dd></div>
                  {detail.updated_at && <div><dt>Updated</dt><dd>{formatDate(detail.updated_at)}</dd></div>}
                </dl>
              </section>
              <section className="admin-booking-detail-card">
                <h3><CircleCheck size={16}/> Customer Information</h3>
                <div className="admin-booking-detail-person"><BookingAvatar name={detail.customer_name} src={detail.customer_avatar}/><div><strong>{detail.customer_name || 'Customer'}</strong><span>{detail.customer_email || '—'}</span><span>{detail.customer_phone || 'Phone not provided'}</span></div></div>
              </section>
              <section className="admin-booking-detail-card">
                <h3><CalendarRange size={16}/> Event Information</h3>
                <div className="admin-booking-detail-event">
                  {detail.event_image && <img src={detail.event_image} alt="" onError={(event) => { event.currentTarget.style.display = 'none'; }}/>}
                  <strong>{detail.event_title || detail.service_title || 'Booking'}</strong>
                  <span>{detail.service_title || detail.service_description || detail.category_name || '—'}</span>
                </div>
                <dl>
                  <div><dt>Provider</dt><dd>{detail.vendor_name || '—'}</dd></div>
                  {detail.vendor_contact_name && <div><dt>Contact</dt><dd>{detail.vendor_contact_name}</dd></div>}
                  {detail.vendor_email && <div><dt>Email</dt><dd>{detail.vendor_email}</dd></div>}
                  {detail.vendor_phone && <div><dt>Phone</dt><dd>{detail.vendor_phone}</dd></div>}
                  {detail.event_type && <div><dt>Event type</dt><dd>{detail.event_type}</dd></div>}
                  {detail.category_name && <div><dt>Category</dt><dd>{detail.category_name}</dd></div>}
                  <div><dt>Date</dt><dd>{formatDate(detail.scheduled_date || detail.event_start_date)}</dd></div>
                  <div><dt>Location</dt><dd><MapPin size={13}/>{[detail.event_venue, detail.event_city].filter(Boolean).join(', ') || '—'}</dd></div>
                </dl>
              </section>
              <section className="admin-booking-detail-card" id="booking-payment-information" ref={paymentSectionRef}>
                <h3><CircleDollarSign size={16}/> Payment Information</h3>
                <dl>
                  <div><dt>Booking amount</dt><dd>{formatAmount(detail.quoted_amount, detail.currency)}</dd></div>
                  <div><dt>Payment status</dt><dd><StatusBadge value={detail.payment_status} payment/></dd></div>
                </dl>
                {detail.payments?.length ? detail.payments.map((payment) => (
                  <div className="admin-booking-payment-record" key={payment.id}>
                    <strong>{formatAmount(payment.amount, payment.currency)} · {payment.status.replaceAll('_', ' ')}</strong>
                    <span>{payment.payment_method || payment.provider || 'Payment method unavailable'}</span>
                    {payment.provider_reference && <span>Reference: {payment.provider_reference}</span>}
                    {payment.verified_at && <span>Paid: {formatDate(payment.verified_at)}</span>}
                  </div>
                )) : <p className="admin-booking-detail-empty">No payment records.</p>}
                {detail.refunds?.length > 0 && <div className="admin-booking-refund-list">
                  <strong>Refunds</strong>
                  {detail.refunds.map((refund) => <span key={refund.id}>{formatAmount(refund.amount, refund.currency)} · {refund.status.replaceAll('_', ' ')}{refund.reason ? ` · ${refund.reason}` : ''}</span>)}
                </div>}
              </section>
              {(detail.moderation_reason || detail.history?.length > 0) && <section className="admin-booking-detail-card admin-booking-history-card">
                <h3><Clock3 size={16}/> Booking History</h3>
                {detail.moderation_reason && <p className="admin-booking-reason"><strong>Latest reason:</strong> {detail.moderation_reason}</p>}
                {detail.history?.map((entry) => <p key={entry.id}>{formatDate(entry.created_at)} · {entry.from_status || 'Created'} → {entry.to_status || entry.action}{entry.reason ? ` · ${entry.reason}` : ''}</p>)}
              </section>}
            </div>
          )}
        </Modal>
      )}

      {modal && modal.kind !== 'details' && (
        <Modal title={actionTitle} onClose={() => !busy && setModal(null)} footer={
          <>
            <button className="admin-booking-button secondary" type="button" disabled={busy} onClick={() => setModal(null)}>Keep booking</button>
            <button className="admin-booking-button primary" type="submit" form="admin-booking-action" disabled={busy}>
              {busy && <span className="admin-booking-button-spinner"/>}{busy ? 'Saving…' : modal.kind === 'reschedule' ? 'Reschedule booking' : 'Confirm action'}
            </button>
          </>
        }>
          <form id="admin-booking-action" onSubmit={submitAction}>
            <p className="admin-booking-action-summary"><strong>{modal.booking.reference}</strong> · {modal.booking.event_title}</p>
            {modal.kind === 'reschedule' && <label className="admin-booking-form-field"><span>New scheduled date and time</span><input type="datetime-local" required value={scheduledDate} onChange={(event) => setScheduledDate(event.target.value)}/></label>}
            {modal.kind === 'reschedule' && <p className="admin-booking-form-hint">Rescheduling is subject to booking policy and provider availability.</p>}
            {['cancelled', 'rejected'].includes(modal.kind) && <p className="admin-booking-form-hint">This preserves the booking and payment history. No refund will be issued automatically.</p>}
            <label className="admin-booking-form-field"><span>{reasonRequired ? 'Reason (required)' : 'Reason (optional)'}</span><textarea required={reasonRequired} minLength={reasonRequired ? 5 : undefined} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)}/></label>
            {error && <div className="admin-booking-alert error" role="alert">{error}</div>}
          </form>
        </Modal>
      )}
    </section>
  );
}
