import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleDollarSign,
  Clock3,
  Mail,
  MapPin,
  MessageSquare,
  Phone,
  Search,
  X,
  XCircle,
} from 'lucide-react';
import apiClient from '../../../api/axios.js';
import './ProviderBookingManagement.css';

const TABS = [
  { id: 'requests', label: 'Requests', stat: 'new_requests' },
  { id: 'confirmed', label: 'Confirmed', stat: 'confirmed' },
  { id: 'completed', label: 'Completed', stat: 'completed' },
  { id: 'cancelled', label: 'Cancelled', stat: 'cancelled' },
];

const PAYMENT_LABELS = {
  paid: 'Paid',
  pending: 'Pending',
  authorized: 'Authorized',
  failed: 'Failed',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
  partially_refunded: 'Partially refunded',
  refund_pending: 'Refund pending',
  unpaid: 'Unpaid',
};

function dateOnly(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function formatDate(value, options = { dateStyle: 'medium', timeStyle: 'short' }) {
  if (!value) return 'Date to be confirmed';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Date to be confirmed'
    : new Intl.DateTimeFormat(undefined, options).format(date);
}

function money(value, currency) {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(Number(value) || 0);
  } catch {
    return `${currency || ''} ${Number(value || 0).toLocaleString()}`.trim();
  }
}

function statusLabel(status = '') {
  return status.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function Skeleton() {
  return <section className="provider-bookings" aria-label="Loading bookings" aria-busy="true">
    <div className="provider-booking-skeleton provider-booking-heading-skeleton"/>
    <div className="provider-booking-stats">
      {Array.from({ length: 4 }, (_, index) => <div className="provider-booking-skeleton provider-booking-stat-skeleton" key={index}/>)}
    </div>
    <div className="provider-booking-skeleton provider-booking-table-skeleton"/>
    <div className="provider-booking-skeleton provider-booking-calendar-skeleton"/>
  </section>;
}

function BookingCalendar({ month, calendar, onMonthChange, onSelectDate }) {
  const monthStart = new Date(month.getFullYear(), month.getMonth(), 1);
  const offset = monthStart.getDay();
  const start = new Date(monthStart.getFullYear(), monthStart.getMonth(), 1 - offset);
  const days = Array.from({ length: 42 }, (_, index) =>
    new Date(start.getFullYear(), start.getMonth(), start.getDate() + index));
  const calendarMap = new Map(calendar.map((entry) => [entry.date, entry]));

  return <section className="provider-booking-calendar">
    <div className="provider-booking-calendar-header">
      <h2><CalendarDays size={18}/>Booking Calendar</h2>
      <div className="provider-booking-calendar-controls">
        <span className="provider-booking-calendar-legend"><i className="booked"/>Booked <i className="blocked"/>Blocked</span>
        <button type="button" aria-label="Previous month" onClick={() => onMonthChange(-1)}><ArrowLeft size={16}/></button>
        <strong>{new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(month)}</strong>
        <button type="button" aria-label="Next month" onClick={() => onMonthChange(1)}><ArrowRight size={16}/></button>
      </div>
    </div>
    <div className="provider-booking-calendar-grid">
      {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => <strong className="provider-booking-weekday" key={day}>{day}</strong>)}
      {days.map((day) => {
        const key = dateOnly(day);
        const schedule = calendarMap.get(key);
        return <button
          className={`provider-booking-calendar-day ${day.getMonth() !== month.getMonth() ? 'outside-month' : ''} ${schedule ? schedule.status : ''}`}
          key={key}
          type="button"
          title={schedule?.bookings?.map((booking) => `${booking.reference} · ${booking.service}`).join('\n') || schedule?.note || ''}
          onClick={() => schedule?.bookings?.[0] && onSelectDate(schedule.bookings[0].id)}
          aria-label={`${formatDate(day, { dateStyle: 'full' })}${schedule ? `, ${schedule.status}` : ''}`}
        >
          <span>{day.getDate()}</span>
          {schedule && <small>{schedule.status === 'blocked' ? 'Blocked' : `${schedule.bookings.length} booked`}</small>}
        </button>;
      })}
    </div>
    <p className="provider-booking-calendar-note">Calendar dates are checked before a booking is accepted or rescheduled.</p>
  </section>;
}

function StatusPill({ status, kind = 'booking' }) {
  const value = kind === 'payment' ? (status || 'unpaid') : (status || 'unknown');
  return <span className={`provider-booking-pill provider-booking-pill-${kind}-${value.replaceAll('_', '-')}`}>
    {kind === 'payment' ? (PAYMENT_LABELS[value] || statusLabel(value)) : statusLabel(value)}
  </span>;
}

function BookingDrawer({ booking, loading, onClose, onAction, busy, onMessage }) {
  const [dialog, setDialog] = useState('');
  const [reason, setReason] = useState('');
  const [scheduledDate, setScheduledDate] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    setDialog('');
    setReason('');
    setScheduledDate('');
    setMessage('');
  }, [booking?.id]);

  const canAccept = booking && ['requested', 'under_review', 'quoted'].includes(booking.status);
  const canComplete = booking && ['accepted', 'confirmed', 'in_progress'].includes(booking.status);
  const canCancel = booking && ['requested', 'under_review', 'quoted', 'accepted', 'confirmed', 'in_progress'].includes(booking.status);

  async function submitReasonAction(event, action) {
    event.preventDefault();
    const success = await onAction(action, {
      ...(action === 'reschedule' ? { scheduledDate } : {}),
      reason,
    });
    if (success) setDialog('');
  }

  async function submitMessage(event) {
    event.preventDefault();
    if (await onMessage(booking.id, message)) {
      setMessage('');
      setDialog('');
    }
  }

  return <aside className={`provider-booking-drawer ${!booking && !loading ? 'is-empty' : ''}`} aria-label="Booking details">
      <header className="provider-booking-drawer-header">
        <div><p>BOOKING DETAILS</p><h2>{booking?.reference || (loading ? 'Loading booking' : 'No booking selected')}</h2></div>
        {booking && <button type="button" aria-label="Close booking details" onClick={onClose}><X size={20}/></button>}
      </header>
      {loading ? <div className="provider-booking-drawer-loading" aria-label="Loading booking details"/> : !booking
        ? <div className="provider-booking-detail-empty"><CalendarDays size={26}/><strong>Select a booking</strong><span>Choose a row to view its customer, timeline, payment, and available actions.</span></div>
        : <>
        <div className="provider-booking-drawer-intro">
          <div className="provider-booking-event-icon"><CalendarDays size={22}/></div>
          <div><strong>{booking.event}</strong><span>{booking.service}</span><small>{formatDate(booking.eventDate)}</small></div>
          <StatusPill status={booking.status}/>
        </div>
        <section className="provider-booking-detail-section">
          <h3>Customer Information{!['cancelled', 'rejected', 'completed'].includes(booking.status) && <button className="provider-booking-message-shortcut" type="button" onClick={() => setDialog('message')}><MessageSquare size={13}/>Message</button>}</h3>
          <strong>{booking.customer}</strong>
          {booking.customerEmail && <a href={`mailto:${booking.customerEmail}`}><Mail size={15}/>{booking.customerEmail}</a>}
          {booking.customerPhone && <a href={`tel:${booking.customerPhone}`}><Phone size={15}/>{booking.customerPhone}</a>}
          {booking.location && <span><MapPin size={15}/>{booking.location}</span>}
        </section>
        <section className="provider-booking-detail-section">
          <h3>Status Timeline</h3>
          <ol className="provider-booking-timeline">
            {booking.timeline?.map((entry) => <li className={entry.completed ? 'complete' : ''} key={entry.key}>
              <span>{entry.completed ? <Check size={12}/> : null}</span>
              <div><strong>{entry.label}</strong><small>{entry.at ? formatDate(entry.at) : 'Pending'}</small></div>
            </li>)}
          </ol>
        </section>
        <section className="provider-booking-detail-section provider-booking-payment">
          <h3>Payment Information <StatusPill kind="payment" status={booking.payment?.status || booking.paymentStatus}/></h3>
          {booking.payment ? <>
            <p><span>Transaction ID</span><strong>{booking.payment.reference || `#${booking.payment.id}`}</strong></p>
            <p><span>Amount</span><strong>{money(booking.payment.amount, booking.payment.currency)}</strong></p>
            <p><span>Method</span><strong>{booking.payment.method || booking.payment.provider || 'Not recorded'}</strong></p>
          </> : <p className="provider-booking-detail-muted">No payment has been recorded.</p>}
        </section>
        <section className="provider-booking-detail-section">
          <h3>Event Notes</h3>
          <p className="provider-booking-notes">{booking.notes || 'No additional notes were provided.'}</p>
          {booking.reason && <p className="provider-booking-reason">Latest update: {booking.reason}</p>}
        </section>
        {dialog === 'decline' && <form className="provider-booking-action-form" onSubmit={(event) => submitReasonAction(event, 'decline')}>
          <label>Reason for declining<textarea required minLength="5" maxLength="500" value={reason} onChange={(event) => setReason(event.target.value)} /></label>
          <div><button className="button danger small" disabled={busy}>Confirm decline</button><button className="button secondary small" type="button" onClick={() => setDialog('')}>Back</button></div>
        </form>}
        {dialog === 'reschedule' && <form className="provider-booking-action-form" onSubmit={(event) => submitReasonAction(event, 'reschedule')}>
          <label>Proposed date and time<input required type="datetime-local" value={scheduledDate} onChange={(event) => setScheduledDate(event.target.value)} /></label>
          <label>Reason<textarea required minLength="5" maxLength="500" value={reason} onChange={(event) => setReason(event.target.value)} /></label>
          <div><button className="button small" disabled={busy}>Propose date</button><button className="button secondary small" type="button" onClick={() => setDialog('')}>Back</button></div>
        </form>}
        {dialog === 'cancel' && <form className="provider-booking-action-form" onSubmit={(event) => submitReasonAction(event, 'cancel')}>
          <p>Cancellation follows the configured booking cutoff policy.</p>
          <label>Reason for cancellation<textarea required minLength="5" maxLength="500" value={reason} onChange={(event) => setReason(event.target.value)} /></label>
          <div><button className="button danger small" disabled={busy}>Confirm cancellation</button><button className="button secondary small" type="button" onClick={() => setDialog('')}>Back</button></div>
        </form>}
        {dialog === 'message' && <form className="provider-booking-action-form" onSubmit={submitMessage}>
          <label>Message customer<textarea required maxLength="4000" value={message} onChange={(event) => setMessage(event.target.value)} /></label>
          <div><button className="button small" disabled={busy}>Send message</button><button className="button secondary small" type="button" onClick={() => setDialog('')}>Back</button></div>
        </form>}
        {!dialog && <section className="provider-booking-detail-section provider-booking-actions">
          <h3>Actions</h3>
          <div>
            {canAccept && <button className="accept" type="button" disabled={busy} onClick={() => onAction('accept')}><Check size={15}/>Accept</button>}
            {canAccept && <button className="decline" type="button" disabled={busy} onClick={() => setDialog('decline')}><X size={15}/>Decline</button>}
            {canCancel && <button type="button" disabled={busy} onClick={() => setDialog('reschedule')}><CalendarDays size={15}/>Propose new date</button>}
            {canComplete && <button className="accept" type="button" disabled={busy} onClick={() => onAction('complete')}><CheckCircle2 size={15}/>Mark as completed</button>}
            {!['cancelled', 'rejected', 'completed'].includes(booking.status) && <button type="button" disabled={busy} onClick={() => setDialog('message')}><MessageSquare size={15}/>Message customer</button>}
            {canCancel && <button className="decline" type="button" disabled={busy} onClick={() => setDialog('cancel')}><XCircle size={15}/>Cancel booking</button>}
          </div>
        </section>}
      </>}
    </aside>
}

export default function ProviderBookingManagement() {
  const [tab, setTab] = useState('requests');
  const [search, setSearch] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [paymentStatus, setPaymentStatus] = useState('');
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState('date');
  const [order, setOrder] = useState('asc');
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [selectedId, setSelectedId] = useState(null);
  const [selectedBooking, setSelectedBooking] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [toast, setToast] = useState('');
  const [toastType, setToastType] = useState('success');

  function showToast(message, type = 'success') {
    setToast(message);
    setToastType(type);
  }

  const calendarRange = useMemo(() => ({
    calendarFrom: dateOnly(new Date(month.getFullYear(), month.getMonth(), 1)),
    calendarTo: dateOnly(new Date(month.getFullYear(), month.getMonth() + 1, 0)),
  }), [month]);

  const loadBookings = useCallback(async (signal) => {
    setLoading(true);
    setError('');
    try {
      const response = await apiClient.get('/provider/bookings', {
        params: {
          status: tab,
          search,
          serviceId,
          from,
          to,
          paymentStatus,
          page,
          pageSize: 5,
          sort,
          order,
          ...calendarRange,
        },
        signal,
      });
      setData(response.data?.data || null);
    } catch (requestError) {
      if (requestError.name !== 'CanceledError' && requestError.code !== 'ERR_CANCELED') {
        setError(requestError.message || 'Bookings could not be loaded. Please try again.');
      }
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [calendarRange, from, order, page, paymentStatus, search, serviceId, sort, tab]);

  useEffect(() => {
    const controller = new AbortController();
    loadBookings(controller.signal);
    return () => controller.abort();
  }, [loadBookings, refreshKey]);

  useEffect(() => {
    if (!selectedId) return undefined;
    const controller = new AbortController();
    setDetailLoading(true);
    apiClient.get(`/provider/bookings/${selectedId}`, { signal: controller.signal })
      .then((response) => setSelectedBooking(response.data?.data || null))
      .catch((requestError) => {
        if (requestError.name !== 'CanceledError' && requestError.code !== 'ERR_CANCELED') {
          showToast(requestError.message || 'Booking details could not be loaded.', 'error');
          setSelectedId(null);
      }})
      .finally(() => {
        if (!controller.signal.aborted) setDetailLoading(false);
      });
    return () => controller.abort();
  }, [selectedId, refreshKey]);

  useEffect(() => {
    if (!toast) return undefined;
    const timeout = setTimeout(() => setToast(''), 4500);
    return () => clearTimeout(timeout);
  }, [toast]);

  function changeFilter(update) {
    setPage(1);
    update();
  }

  async function performAction(action, body = {}) {
    if (!selectedBooking) return false;
    setActionBusy(true);
    try {
      const response = await apiClient.post(`/provider/bookings/${selectedBooking.id}/${action}`, body);
      showToast(action === 'accept' ? 'Booking accepted.' : action === 'decline' ? 'Booking declined.'
        : action === 'complete' ? 'Booking marked as completed.' : action === 'cancel' ? 'Booking cancelled.'
          : 'New date proposed.');
      setRefreshKey((current) => current + 1);
      const next = response.data?.data;
      if (next && selectedBooking) setSelectedBooking((current) => current ? { ...current, status: next.status, eventDate: next.scheduledDate || current.eventDate } : current);
      return true;
    } catch (requestError) {
      showToast(requestError.message || 'The booking update failed.', 'error');
      return false;
    } finally {
      setActionBusy(false);
    }
  }

  async function sendMessage(bookingId, body) {
    setActionBusy(true);
    try {
      await apiClient.post('/vendor/messages', { bookingId, body });
      showToast('Message sent to customer.');
      return true;
    } catch (requestError) {
      showToast(requestError.message || 'The message could not be sent.', 'error');
      return false;
    } finally {
      setActionBusy(false);
    }
  }

  const bookings = data?.bookings || [];
  const pagination = data?.pagination || { page: 1, pageSize: 10, total: 0, totalPages: 0 };
  const stats = data?.stats || {};
  const statCards = [
    { key: 'new_requests', label: 'New Requests', value: stats.new_requests || 0, color: 'blue', icon: CalendarDays },
    { key: 'confirmed', label: 'Confirmed', value: stats.confirmed || 0, color: 'green', icon: CheckCircle2 },
    { key: 'completed', label: 'Completed', value: stats.completed || 0, color: 'purple', icon: Check },
    { key: 'cancelled', label: 'Cancelled', value: stats.cancelled || 0, color: 'red', icon: XCircle },
  ];

  if (loading && !data) return <Skeleton/>;
  if (error && !data) return <section className="provider-booking-error" role="alert">
    <XCircle size={25}/><h1>Bookings could not be loaded</h1><p>{error}</p>
    <button className="button" type="button" onClick={() => setRefreshKey((current) => current + 1)}>Retry</button>
  </section>;

  return <section className="provider-bookings">
    {toast && <div className={`provider-booking-toast ${toastType}`} role={toastType === 'error' ? 'alert' : 'status'}>{toast}<button type="button" aria-label="Dismiss notification" onClick={() => setToast('')}><X size={15}/></button></div>}
    <div className="provider-booking-main">
    <header className="provider-booking-heading">
      <div className="provider-booking-title">
        <span className="provider-booking-title-icon"><CalendarDays size={23}/></span>
        <div><h1>Booking Management</h1><span>Manage incoming and existing bookings for your services.</span></div>
      </div>
      <button className="button secondary" type="button" onClick={() => document.getElementById('provider-booking-calendar')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })}>
        <CalendarDays size={16}/>View Calendar<ChevronDown size={14}/>
      </button>
    </header>
    <section className="provider-booking-stats" aria-label="Booking totals">
      {statCards.map(({ key, label, value, color, icon: Icon }) => <article className={`provider-booking-stat ${color}`} key={key}>
        <span><Icon size={20}/></span><strong>{value.toLocaleString()}</strong><small>{label}</small>
      </article>)}
    </section>
    <nav className="provider-booking-tabs" aria-label="Booking status">
      {TABS.map(({ id, label, stat }) => <button
        type="button"
        className={tab === id ? 'selected' : ''}
        aria-current={tab === id ? 'page' : undefined}
        key={id}
        onClick={() => changeFilter(() => { setTab(id); setPage(1); })}
      >{label} ({stats[stat] || 0}){id === 'requests' && stats.new_requests > 0 && <span aria-label={`${stats.new_requests} new requests`}>•</span>}</button>)}
    </nav>
    <section className="provider-booking-filter-panel" aria-label="Booking filters">
      <label className="provider-booking-search"><Search size={16}/><input aria-label="Search reference or customer" value={search} onChange={(event) => changeFilter(() => setSearch(event.target.value))} placeholder="Search by reference or customer..."/></label>
      <label><span className="sr-only">Service</span><select aria-label="Filter by service" value={serviceId} onChange={(event) => changeFilter(() => setServiceId(event.target.value))}>
        <option value="">All Services</option>{(data?.services || []).map((service) => <option value={service.id} key={service.id}>{service.title}</option>)}
      </select></label>
      <label className="provider-booking-date-filter"><span className="sr-only">From date</span><input aria-label="From date" type="date" value={from} onChange={(event) => changeFilter(() => setFrom(event.target.value))}/><span>–</span><span className="sr-only">To date</span><input aria-label="To date" type="date" value={to} onChange={(event) => changeFilter(() => setTo(event.target.value))}/></label>
      <label><span className="sr-only">Payment status</span><select aria-label="Filter by payment status" value={paymentStatus} onChange={(event) => changeFilter(() => setPaymentStatus(event.target.value))}>
        <option value="">All Payments</option>{Object.entries(PAYMENT_LABELS).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
      </select></label>
      <label className="provider-booking-sort"><span className="sr-only">Sort bookings</span><select aria-label="Sort bookings" value={`${sort}:${order}`} onChange={(event) => {
        const [nextSort, nextOrder] = event.target.value.split(':');
        setSort(nextSort);
        setOrder(nextOrder);
      }}>
        <option value="date:asc">Date: earliest</option><option value="date:desc">Date: latest</option><option value="created:desc">Newest first</option><option value="amount:desc">Amount: high to low</option><option value="customer:asc">Customer: A–Z</option>
      </select><ArrowDown size={14}/></label>
    </section>
    {error && <div className="provider-booking-inline-error" role="alert">{error}<button className="button secondary small" type="button" onClick={() => setRefreshKey((current) => current + 1)}>Retry</button></div>}
    <div className="provider-booking-table-wrap">
      {bookings.length ? <table className="provider-booking-table">
        <thead><tr><th>Reference</th><th>Customer</th><th>Service</th><th>Event date</th><th>Amount</th><th>Payment status</th><th>Booking status</th><th>Actions</th></tr></thead>
        <tbody>{bookings.map((booking) => <tr key={booking.id} onClick={() => { setSelectedBooking(null); setSelectedId(booking.id); }}>
          <td data-label="Reference"><button className="provider-booking-reference" type="button" onClick={(event) => { event.stopPropagation(); setSelectedBooking(null); setSelectedId(booking.id); }}>{booking.reference}</button></td>
          <td data-label="Customer">{booking.customer}</td>
          <td data-label="Service">{booking.service}</td>
          <td data-label="Event date">{formatDate(booking.eventDate)}</td>
          <td data-label="Amount">{money(booking.amount, booking.currency)}</td>
          <td data-label="Payment status"><StatusPill kind="payment" status={booking.paymentStatus}/></td>
          <td data-label="Booking status"><StatusPill status={booking.status}/></td>
          <td data-label="Actions"><button className="provider-booking-row-action" type="button" aria-label={`View ${booking.reference}`} onClick={(event) => { event.stopPropagation(); setSelectedBooking(null); setSelectedId(booking.id); }}>•••</button></td>
        </tr>)}</tbody>
      </table> : <div className="provider-booking-empty">
        <CalendarDays size={24}/><h2>No {tab} bookings found</h2>
        <p>{search || serviceId || from || to || paymentStatus ? 'Try adjusting your filters.' : 'Bookings in this category will appear here when available.'}</p>
      </div>}
      {bookings.length > 0 && <div className="provider-booking-pagination">
        <span>Showing {Math.min((page - 1) * pagination.pageSize + 1, pagination.total)}–{Math.min(page * pagination.pageSize, pagination.total)} of {pagination.total} bookings</span>
        <div><button type="button" aria-label="Previous page" disabled={page <= 1} onClick={() => setPage((current) => current - 1)}><ArrowLeft size={16}/></button><strong>{page} / {Math.max(pagination.totalPages, 1)}</strong><button type="button" aria-label="Next page" disabled={page >= pagination.totalPages} onClick={() => setPage((current) => current + 1)}><ArrowRight size={16}/></button></div>
      </div>}
    </div>
    <div className="provider-booking-calendar-row" id="provider-booking-calendar">
      <BookingCalendar
        month={month}
        calendar={data?.calendar || []}
        onMonthChange={(direction) => setMonth((current) => new Date(current.getFullYear(), current.getMonth() + direction, 1))}
        onSelectDate={(id) => { setSelectedBooking(null); setSelectedId(id); }}
      />
      <aside className="provider-booking-availability">
        <CheckCircle2 size={24}/>
        <strong>Availability protected</strong>
        <span>Double-booking conflicts are checked before a booking is accepted or rescheduled.</span>
      </aside>
    </div>
    </div>
    <BookingDrawer
      booking={selectedId ? selectedBooking : null}
      loading={detailLoading}
      onClose={() => { setSelectedId(null); setSelectedBooking(null); }}
      onAction={performAction}
      onMessage={sendMessage}
      busy={actionBusy}
    />
  </section>;
}
