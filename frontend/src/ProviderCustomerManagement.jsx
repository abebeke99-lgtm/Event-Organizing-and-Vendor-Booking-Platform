import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  CalendarDays,
  ChartNoAxesCombined,
  CircleCheck,
  CreditCard,
  Download,
  Mail,
  MessageCircle,
  Phone,
  Search,
  Star,
  Trash2,
  UserPlus,
  UsersRound,
  X,
} from 'lucide-react';
import './providerCustomerManagement.css';

const PAGE_SIZE = 5;

function displayName(customer) {
  const name = typeof customer === 'string' ? customer : customer?.name;
  return name?.trim() || 'Name not provided';
}

function initials(name) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || '?';
}

function formatCurrency(value, currency) {
  if (value == null || !currency) return 'Mixed currencies';
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(Number(value));
  } catch {
    return `${currency} ${Number(value).toLocaleString()}`;
  }
}

function formatBookedValue(customer) {
  return customer.activeBookings === 0
    ? '—'
    : formatCurrency(customer.totalSpend, customer.currency);
}

function formatDate(value) {
  if (!value) return 'No booking yet';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Date unavailable'
    : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date);
}

function csvCell(value) {
  return `"${String(value ?? '').replaceAll('"', '""')}"`;
}

function exportCustomers(customers) {
  const headings = ['Customer', 'Email', 'Phone', 'Registered', 'Account status', 'Email verified', 'Bookings', 'Booked value', 'Last booking', 'Rating'];
  const rows = customers.map((customer) => [
    displayName(customer),
    customer.email,
    customer.phone,
    formatDate(customer.registeredAt),
    customer.status,
    customer.emailVerified ? 'Verified' : 'Unverified',
    customer.totalBookings,
    formatBookedValue(customer),
    formatDate(customer.lastBooking),
    customer.averageRating || '',
  ]);
  const csv = [headings, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'eventhub-customers.csv';
  anchor.click();
  URL.revokeObjectURL(url);
}

function CustomerAvatar({ name, src }) {
  const [imageAvailable, setImageAvailable] = useState(Boolean(src));
  useEffect(() => setImageAvailable(Boolean(src)), [src]);
  return <span className="provider-customer-avatar" aria-hidden="true">
    {imageAvailable && src
      ? <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setImageAvailable(false)} />
      : initials(displayName({ name }))}
  </span>;
}

function LoadingRows() {
  return <div className="provider-customer-loading" role="status" aria-label="Loading customers" aria-busy="true">
    {Array.from({ length: PAGE_SIZE }, (_, index) => <div className="provider-customer-skeleton-row" key={index}><i/><i/><i/><i/></div>)}
  </div>;
}

function CustomerGrowthChart({ growth }) {
  const maximum = Math.max(1, ...growth.map((item) => Number(item.customers) || 0));
  return <div className="provider-customer-growth-chart" role="img" aria-label="Customer registrations over the last 12 months">
    {growth.map((item) => {
      const count = Number(item.customers) || 0;
      const month = new Date(`${item.month}-01T00:00:00.000Z`);
      const label = Number.isNaN(month.getTime())
        ? item.month
        : new Intl.DateTimeFormat(undefined, { month: 'short' }).format(month);
      return <div className="provider-customer-growth-month" key={item.month} title={`${label}: ${count} customers`}>
        <span>{count}</span>
        <div><i style={{ height: `${Math.max(4, (count / maximum) * 100)}%` }} /></div>
        <small>{label}</small>
      </div>;
    })}
  </div>;
}

function paymentStatusLabel(status) {
  if (status === 'paid') return 'Successful';
  if (status === 'authorized' || status === 'refund_pending') return 'Pending';
  return status.replaceAll('_', ' ');
}

export default function ProviderCustomerManagement({ api, onNavigate, canMessage = false, canViewPayments = false }) {
  const [customers, setCustomers] = useState([]);
  const [summary, setSummary] = useState(null);
  const [growth, setGrowth] = useState([]);
  const [recentActivities, setRecentActivities] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, total: 0, totalPages: 1 });
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [segment, setSegment] = useState('all');
  const [lastBooking, setLastBooking] = useState('all');
  const [status, setStatus] = useState('all');
  const [verification, setVerification] = useState('all');
  const [registeredFrom, setRegisteredFrom] = useState('');
  const [registeredTo, setRegisteredTo] = useState('');
  const [sort, setSort] = useState('newest');
  const [page, setPage] = useState(1);
  const [bookingPage, setBookingPage] = useState(1);
  const [paymentPage, setPaymentPage] = useState(1);
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailTab, setDetailTab] = useState('overview');
  const [noteDraft, setNoteDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [profileStatus, setProfileStatus] = useState('loading');
  const [profileError, setProfileError] = useState('');
  const [profileRetry, setProfileRetry] = useState(0);
  const [detailLoading, setDetailLoading] = useState(false);
  const [payments, setPayments] = useState(null);
  const [paymentsLoading, setPaymentsLoading] = useState(false);
  const [paymentsError, setPaymentsError] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [deletingNoteId, setDeletingNoteId] = useState(null);
  const [error, setError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [notice, setNotice] = useState('');
  const [retry, setRetry] = useState(0);
  const searchInputRef = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    setProfileStatus('loading');
    setProfileError('');
    api('/vendor/profile', { signal: controller.signal })
      .then((response) => {
        if (controller.signal.aborted) return;
        setProfileStatus(response?.profileRequired || !response?.data ? 'required' : 'ready');
      })
      .catch((issue) => {
        if (!controller.signal.aborted && issue?.name !== 'AbortError') {
          setProfileError(issue.message || 'Unable to verify your business profile.');
          setProfileStatus('error');
        }
      });
    return () => controller.abort();
  }, [api, profileRetry]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery(search.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (profileStatus !== 'ready') {
      setLoading(false);
      setError(profileStatus === 'error' ? profileError : '');
      setCustomers([]);
      setSummary(null);
      setGrowth([]);
      setRecentActivities([]);
      return undefined;
    }
    const controller = new AbortController();
    const params = new URLSearchParams({
      q: query,
      segment,
      lastBooking,
      status,
      verification,
      registeredFrom,
      registeredTo,
      sort,
      page: String(page),
      pageSize: String(PAGE_SIZE),
    });
    setLoading(true);
    setError('');
    api(`/vendor/customers?${params}`, { signal: controller.signal })
      .then((response) => {
        if (controller.signal.aborted) return;
        const result = response?.data || {};
        const nextCustomers = Array.isArray(result.customers) ? result.customers : [];
        setCustomers(nextCustomers);
        setSummary(result.summary || null);
        setGrowth(Array.isArray(result.growth) ? result.growth : []);
        setRecentActivities(Array.isArray(result.recentActivities) ? result.recentActivities : []);
        setPagination(result.pagination || { page: 1, total: 0, totalPages: 1 });
        setBookingPage(1);
        setPaymentPage(1);
        setSelectedId((current) => nextCustomers.some((customer) => customer.id === current)
          ? current
          : nextCustomers[0]?.id ?? null);
      })
      .catch((issue) => {
        if (!controller.signal.aborted && issue?.name !== 'AbortError') {
          setError(issue.message || 'Unable to load customers.');
          setCustomers([]);
          setSummary(null);
          setGrowth([]);
          setRecentActivities([]);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [api, lastBooking, page, profileError, profileStatus, query, registeredFrom, registeredTo, retry, segment, sort, status, verification]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return undefined;
    }
    const controller = new AbortController();
    setDetailLoading(true);
    setDetailError('');
    api(`/vendor/customers/${selectedId}?page=${bookingPage}&pageSize=10`, { signal: controller.signal })
      .then((response) => {
        if (!controller.signal.aborted) setDetail(response?.data || null);
      })
      .catch((issue) => {
        if (!controller.signal.aborted && issue?.name !== 'AbortError') {
          setDetailError(issue.message || 'Unable to load customer details.');
          setDetail(null);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setDetailLoading(false);
      });
    return () => controller.abort();
  }, [api, bookingPage, selectedId]);

  useEffect(() => {
    if (!selectedId || detailTab !== 'payments' || !canViewPayments) {
      setPayments(null);
      setPaymentsError('');
      return undefined;
    }
    const controller = new AbortController();
    setPaymentsLoading(true);
    setPaymentsError('');
    api(`/vendor/customers/${selectedId}/payments?page=${paymentPage}&pageSize=10`, { signal: controller.signal })
      .then((response) => {
        if (!controller.signal.aborted) setPayments(response?.data || null);
      })
      .catch((issue) => {
        if (!controller.signal.aborted && issue?.name !== 'AbortError') {
          setPaymentsError(issue.message || 'Unable to load payment history.');
          setPayments(null);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setPaymentsLoading(false);
      });
    return () => controller.abort();
  }, [api, canViewPayments, detailTab, paymentPage, selectedId]);

  const pageNumbers = useMemo(() => {
    const totalPages = pagination.totalPages || 1;
    const start = Math.max(1, Math.min(page - 1, totalPages - 2));
    return Array.from({ length: Math.min(3, totalPages) }, (_, index) => start + index);
  }, [page, pagination.totalPages]);

  async function saveNote(event) {
    event.preventDefault();
    if (!selectedId || !noteDraft.trim()) return;
    setSavingNote(true);
    setDetailError('');
    setNotice('');
    try {
      const response = await api(`/vendor/customers/${selectedId}/notes`, {
        method: 'POST',
        body: JSON.stringify({ note: noteDraft }),
      });
      setDetail((current) => current
        ? { ...current, notes: [response.data, ...(current.notes || [])] }
        : current);
      setNoteDraft('');
      setNotice('Note added.');
    } catch (issue) {
      setDetailError(issue.message || 'Unable to save this note.');
    } finally {
      setSavingNote(false);
    }
  }

  async function deleteNote(noteId) {
    if (!selectedId || !window.confirm('Delete this private customer note?')) return;
    setDeletingNoteId(noteId);
    setDetailError('');
    try {
      await api(`/vendor/customers/${selectedId}/notes/${noteId}`, { method: 'DELETE' });
      setDetail((current) => current
        ? { ...current, notes: current.notes.filter((note) => note.id !== noteId) }
        : current);
      setNotice('Note deleted.');
    } catch (issue) {
      setDetailError(issue.message || 'Unable to delete this note.');
    } finally {
      setDeletingNoteId(null);
    }
  }

  const selectedCustomer = detail?.customer || customers.find((customer) => customer.id === selectedId);
  const summaryCurrency = summary?.currency;
  const filtersActive = Boolean(query || segment !== 'all' || lastBooking !== 'all'
    || status !== 'all' || verification !== 'all' || registeredFrom || registeredTo);
  const clearFilters = () => {
    setSearch('');
    setQuery('');
    setSegment('all');
    setLastBooking('all');
    setStatus('all');
    setVerification('all');
    setRegisteredFrom('');
    setRegisteredTo('');
    setPage(1);
  };

  return <section className={`provider-customer-page ${selectedId ? 'has-selection' : ''}`}>
    {notice && <div className="provider-customer-notice" role="status">{notice}</div>}
    <header className="provider-customer-hero">
      <div className="provider-customer-hero-content">
        <span className="provider-customer-hero-icon" aria-hidden="true"><UsersRound size={28}/></span>
        <div className="provider-customer-hero-copy">
          <p className="provider-customer-eyebrow">CUSTOMER RELATIONSHIPS</p>
          <h1>Customer Management</h1>
          <p>View and manage customers who have booked your services.</p>
        </div>
      </div>
      <div className="provider-customer-hero-actions">
        <button type="button" className="provider-customer-secondary-action" onClick={() => onNavigate('requests')}>
          <CalendarDays size={15}/>Booking Requests
        </button>
        <button type="button" className="provider-customer-export" onClick={() => exportCustomers(customers)} disabled={!customers.length}>
          <Download size={15}/>Export CSV
        </button>
      </div>
    </header>

    {profileStatus === 'required'
      ? <div className="provider-customer-empty" role="status">
        <UsersRound size={28}/>
        <h2>Complete your business profile</h2>
        <p>Set up your business profile before viewing its customer directory.</p>
        <button className="button secondary small" type="button" onClick={() => onNavigate('profile')}>Open Business Profile</button>
      </div>
      : profileStatus === 'error'
        ? <div className="provider-customer-error" role="alert">
          <p>{profileError}</p>
          <button className="button secondary small" type="button" onClick={() => setProfileRetry((value) => value + 1)}>Retry</button>
        </div>
        : <>
    {summary && <div className="provider-customer-stat-grid" aria-label="Customer summary">
      <article className="provider-customer-stat"><span className="provider-customer-stat-icon purple"><UsersRound size={19}/></span><div><span>Total Customers</span><strong>{summary.totalCustomers}</strong></div></article>
      <article className="provider-customer-stat"><span className="provider-customer-stat-icon green"><CircleCheck size={19}/></span><div><span>Active Customers</span><strong>{summary.activeCustomers}</strong></div></article>
      <article className="provider-customer-stat"><span className="provider-customer-stat-icon blue"><UserPlus size={19}/></span><div><span>New Customers</span><strong>{summary.newCustomers}</strong></div></article>
      <article className="provider-customer-stat"><span className="provider-customer-stat-icon amber"><BadgeCheck size={19}/></span><div><span>Pending Verification</span><strong>{summary.pendingVerification}</strong></div></article>
      <article className="provider-customer-stat"><span className="provider-customer-stat-icon purple"><CalendarDays size={19}/></span><div><span>Total Customer Bookings</span><strong>{summary.totalBookings}</strong></div></article>
    </div>}

    <div className="provider-customer-insights">
      <section className="provider-customer-insight-card">
        <header><h2><ChartNoAxesCombined size={17}/>Customer Growth</h2><span>Registrations · last 12 months</span></header>
        {growth.length
          ? <CustomerGrowthChart growth={growth}/>
          : <p className="provider-customer-insight-empty">Registration trends will appear when customer records are available.</p>}
      </section>
      <section className="provider-customer-insight-card">
        <header><h2><Activity size={17}/>Recent Customer Activity</h2><span>Latest bookings</span></header>
        {recentActivities.length
          ? <ul className="provider-customer-activity-list">{recentActivities.map((activity) => (
            <li key={activity.bookingId}>
              <span className="provider-customer-activity-icon"><CalendarDays size={14}/></span>
              <div><strong>{activity.customer || 'Customer'}</strong><span>{activity.service || activity.event || 'Booking activity'}</span></div>
              <time dateTime={activity.createdAt}>{formatDate(activity.createdAt)}</time>
              <small>{activity.status}</small>
            </li>
          ))}</ul>
          : <p className="provider-customer-insight-empty">No recent booking activity.</p>}
      </section>
    </div>

    <div className="provider-customer-main">
      <section className="provider-customer-list" aria-label="Customer directory">
        <header className="provider-customer-directory-heading">
          <div><h2><UsersRound size={17}/>Customer Directory</h2><p>Search and manage customers who have booked your services.</p></div>
          <span>{pagination.total.toLocaleString()} customers</span>
        </header>
        <div className="provider-customer-toolbar">
          <label className="provider-customer-search">
            <Search size={16} aria-hidden="true"/>
            <span className="visually-hidden">Search customers by name, email or phone</span>
            <input ref={searchInputRef} type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by name, email or phone..." />
          </label>
          <label className="provider-customer-select"><span className="visually-hidden">Customer segment</span><select value={segment} onChange={(event) => { setSegment(event.target.value); setPage(1); }}><option value="all">Segment: All</option><option value="repeat">Repeat customers</option><option value="new">New this month</option></select></label>
          <label className="provider-customer-select"><span className="visually-hidden">Last booking</span><select value={lastBooking} onChange={(event) => { setLastBooking(event.target.value); setPage(1); }}><option value="all">Last Booking: All Dates</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option></select></label>
          <label className="provider-customer-select"><span className="visually-hidden">Account status</span><select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}><option value="all">Account: All</option><option value="active">Active</option><option value="pending">Pending</option><option value="suspended">Suspended</option></select></label>
          <label className="provider-customer-select"><span className="visually-hidden">Email verification</span><select value={verification} onChange={(event) => { setVerification(event.target.value); setPage(1); }}><option value="all">Verification: All</option><option value="verified">Verified</option><option value="unverified">Unverified</option></select></label>
          <label className="provider-customer-date"><span>Registered from</span><input aria-label="Registration start date" type="date" value={registeredFrom} max={registeredTo || undefined} onChange={(event) => { setRegisteredFrom(event.target.value); setPage(1); }}/></label>
          <label className="provider-customer-date"><span>Registered to</span><input aria-label="Registration end date" type="date" value={registeredTo} min={registeredFrom || undefined} onChange={(event) => { setRegisteredTo(event.target.value); setPage(1); }}/></label>
          <label className="provider-customer-select provider-customer-sort"><span className="visually-hidden">Sort customers</span><select value={sort} onChange={(event) => { setSort(event.target.value); setPage(1); }}><option value="name">Sort by: Name</option><option value="newest">Registration: Newest</option><option value="oldest">Registration: Oldest</option><option value="spend">Sort by: Spend</option><option value="last_booking">Sort by: Last Booking</option></select></label>
          <div className="provider-customer-toolbar-actions">
            <button type="button" onClick={() => searchInputRef.current?.focus()}><Search size={14}/>Search customers</button>
            <button type="button" onClick={clearFilters} disabled={!filtersActive}>Clear filters</button>
          </div>
        </div>

        {error && <div className="provider-customer-error" role="alert"><p>{error}</p><button className="button secondary small" type="button" onClick={() => setRetry((value) => value + 1)}>Retry</button></div>}
        {loading ? <LoadingRows/> : !error && !customers.length
          ? <div className="provider-customer-empty"><UsersRound size={28}/><h2>{filtersActive ? 'No customers found' : 'No customers yet'}</h2><p>{filtersActive ? 'Try adjusting your search or filters.' : 'Customers appear here after they book one of your services.'}</p>{filtersActive && <button className="button secondary small" type="button" onClick={clearFilters}>Clear filters</button>}</div>
          : !error && <div className="provider-customer-table-wrap">
            <table className="provider-customer-table">
              <thead><tr><th>Customer</th><th>Contact</th><th>Registered</th><th>Account</th><th>Verification</th><th>Total Bookings</th><th>Booked Value</th><th>Last Booking</th><th>Rating</th><th>Actions</th></tr></thead>
              <tbody>{customers.map((customer) => <tr key={customer.id} className={selectedId === customer.id ? 'selected' : ''}>
                <td><button className="provider-customer-name" type="button" onClick={() => { setSelectedId(customer.id); setBookingPage(1); setPaymentPage(1); setDetailTab('overview'); }}><CustomerAvatar name={customer.name} src={customer.profilePhotoUrl}/><span>{displayName(customer.name)}{customer.totalBookings > 1 && <small className="provider-repeat-tag">Repeat</small>}</span></button></td>
                <td className="provider-customer-contact">{customer.email && <a href={`mailto:${customer.email}`}>{customer.email}</a>}{customer.phone && <a href={`tel:${customer.phone}`}>{customer.phone}</a>}</td>
                <td>{formatDate(customer.registeredAt)}</td>
                <td><span className={`provider-customer-status is-${customer.status}`}>{customer.status}</span></td>
                <td><span className={`provider-customer-verified ${customer.emailVerified ? 'is-verified' : 'is-unverified'}`}>{customer.emailVerified ? 'Verified' : 'Unverified'}</span></td>
                <td>{customer.totalBookings}</td>
                <td>{formatBookedValue(customer)}</td>
                <td>{formatDate(customer.lastBooking)}</td>
                <td><span className="provider-customer-rating" aria-label={customer.averageRating ? `${customer.averageRating} out of 5` : 'No ratings'}><Star size={14} fill="currentColor"/>{customer.averageRating ? Number(customer.averageRating).toFixed(1) : '—'}</span><small className="provider-customer-rating-count">{customer.ratingCount ? `(${customer.ratingCount})` : ''}</small></td>
                <td><div className="provider-customer-row-actions"><button type="button" onClick={() => { setSelectedId(customer.id); setBookingPage(1); setPaymentPage(1); setDetailTab('overview'); }}>View</button>{canMessage && customer.activeBookings > 0 && <button type="button" onClick={() => onNavigate('messages')}><MessageCircle size={13}/>Message</button>}</div></td>
              </tr>)}</tbody>
            </table>
          </div>}

        {!loading && !error && customers.length > 0 && <footer className="provider-customer-pagination">
          <span>Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, pagination.total)} of {pagination.total} customers</span>
          <div>
            <button type="button" aria-label="Previous page" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}><ArrowLeft size={14}/></button>
            {pageNumbers.map((number) => <button type="button" key={number} aria-current={page === number ? 'page' : undefined} onClick={() => setPage(number)}>{number}</button>)}
            {pagination.totalPages > pageNumbers[pageNumbers.length - 1] && <span aria-hidden="true">…</span>}
            <button type="button" aria-label="Next page" disabled={page >= pagination.totalPages} onClick={() => setPage((value) => Math.min(pagination.totalPages, value + 1))}><ArrowRight size={14}/></button>
          </div>
        </footer>}
      </section>

      {selectedId && <aside className="provider-customer-detail" aria-labelledby="provider-customer-detail-title">
        <header className="provider-customer-detail-header"><h2 id="provider-customer-detail-title">Customer Details</h2><button type="button" aria-label="Close customer details" onClick={() => setSelectedId(null)}><X size={18}/></button></header>
        {detailLoading ? <div className="provider-customer-detail-loading" role="status" aria-label="Loading customer details"><i/><i/><i/></div>
          : detailError && !detail ? <div className="provider-customer-error" role="alert">{detailError}</div>
            : selectedCustomer && <div className="provider-customer-detail-content">
              <section className="provider-customer-profile">
                <CustomerAvatar name={selectedCustomer.name} src={selectedCustomer.profilePhotoUrl}/>
                <div><h3>{displayName(selectedCustomer.name)}</h3>{selectedCustomer.email && <a href={`mailto:${selectedCustomer.email}`}><Mail size={14}/>{selectedCustomer.email}</a>}{selectedCustomer.phone && <a href={`tel:${selectedCustomer.phone}`}><Phone size={14}/>{selectedCustomer.phone}</a>}{selectedCustomer.city && <span className="provider-customer-city">{selectedCustomer.city}</span>}</div>
                {selectedCustomer.totalBookings > 1 && <span className="provider-repeat-tag">Repeat</span>}
              </section>
              <nav className="provider-customer-detail-tabs" aria-label="Customer details">
                <button type="button" aria-current={detailTab === 'overview' ? 'page' : undefined} onClick={() => setDetailTab('overview')}>Overview</button>
                <button type="button" aria-current={detailTab === 'bookings' ? 'page' : undefined} onClick={() => setDetailTab('bookings')}>Bookings</button>
                {canViewPayments && <button type="button" aria-current={detailTab === 'payments' ? 'page' : undefined} onClick={() => setDetailTab('payments')}><CreditCard size={13}/>Payments</button>}
              </nav>
              {detailError && <p className="provider-customer-inline-error" role="alert">{detailError}</p>}
              {detailTab === 'overview' ? <>
                <div className="provider-customer-detail-stats">
                  <article><h3><CalendarDays size={15}/>Booking Summary</h3><p><strong>{selectedCustomer.totalBookings}</strong> Total Bookings</p><p><strong>{formatBookedValue(selectedCustomer)}</strong> Booked Value</p><p><strong>{formatDate(selectedCustomer.lastBooking)}</strong> Last Booking</p></article>
                  <article><h3><BadgeCheck size={15}/>Account</h3><p><strong className={`provider-customer-status is-${selectedCustomer.status}`}>{selectedCustomer.status}</strong> Account status</p><p><strong>{selectedCustomer.emailVerified ? 'Verified' : 'Unverified'}</strong> Email</p><p><strong>{formatDate(selectedCustomer.registeredAt)}</strong> Registered</p></article>
                </div>
                <section className="provider-customer-rating-summary"><h3><Star size={15}/>Rating given to you</h3><strong className="provider-customer-large-rating">{selectedCustomer.averageRating ? Number(selectedCustomer.averageRating).toFixed(1) : '—'}</strong><span>{selectedCustomer.ratingCount ? `${selectedCustomer.ratingCount} review${selectedCustomer.ratingCount === 1 ? '' : 's'}` : 'No published reviews'}</span></section>
                <section className="provider-customer-notes">
                  <div className="provider-customer-section-heading"><h3>Provider Notes</h3></div>
                  {selectedCustomer.activeBookings > 0
                    ? <form onSubmit={saveNote}><label><span className="visually-hidden">Add a private note about this customer</span><textarea maxLength="2000" value={noteDraft} onChange={(event) => setNoteDraft(event.target.value)} placeholder="Add a private note about this customer..."/></label><button type="submit" disabled={savingNote || !noteDraft.trim()}>{savingNote ? 'Saving…' : 'Add Note'}</button></form>
                    : <p className="provider-customer-no-notes">New notes require an active booking with this customer.</p>}
                  {(detail?.notes || []).map((note) => <article className="provider-customer-note" key={note.id}><p>{note.note}</p><small>{formatDate(note.createdAt)} · {note.author}</small><button type="button" aria-label="Delete provider note" disabled={deletingNoteId === note.id} onClick={() => deleteNote(note.id)}><Trash2 size={14}/></button></article>)}
                  {!detail?.notes?.length && <p className="provider-customer-no-notes">No private notes yet.</p>}
                </section>
              </> : detailTab === 'bookings' ? <section className="provider-customer-bookings">
                {(detail?.bookings || []).map((booking) => <article key={booking.id}><div><strong>{booking.event || booking.service || 'Booking'}</strong><small>{booking.service} · {formatDate(booking.date)}</small></div><span>{formatCurrency(booking.amount, booking.currency)}</span><small className="provider-booking-status">{booking.status}</small></article>)}
                {!detail?.bookings?.length && <p className="provider-customer-no-notes">No bookings found.</p>}
              </section> : null}
              {detailTab === 'bookings' && detail?.bookingsPagination?.totalPages > 1 && <nav className="provider-customer-booking-pagination" aria-label="Customer booking history pages">
                <span>Page {detail.bookingsPagination.page} of {detail.bookingsPagination.totalPages}</span>
                <button type="button" disabled={bookingPage <= 1} onClick={() => setBookingPage((current) => Math.max(1, current - 1))}>Previous</button>
                <button type="button" disabled={bookingPage >= detail.bookingsPagination.totalPages} onClick={() => setBookingPage((current) => Math.min(detail.bookingsPagination.totalPages, current + 1))}>Next</button>
              </nav>}
              {detailTab === 'payments' && canViewPayments && <section className="provider-customer-payments">
                {paymentsLoading ? <p role="status">Loading payment history…</p>
                  : paymentsError ? <p className="provider-customer-inline-error" role="alert">{paymentsError}</p>
                    : payments ? <>
                      <div className="provider-customer-payment-counts">
                        <article><span>Total</span><strong>{payments.summary.totalPayments}</strong></article>
                        <article><span>Successful</span><strong>{payments.summary.successfulPayments}</strong></article>
                        <article><span>Pending</span><strong>{payments.summary.pendingPayments}</strong></article>
                        <article><span>Failed / refunded</span><strong>{payments.summary.failedPayments} / {payments.summary.refundedPayments}</strong></article>
                      </div>
                      {payments.summary.totalsByCurrency.map((total) => <p className="provider-customer-payment-total" key={total.currency}>
                        {total.currency}: {formatCurrency(total.total, total.currency)} total · {formatCurrency(total.successful, total.currency)} successful
                      </p>)}
                      <div className="provider-customer-payment-list">
                        {payments.transactions.map((transaction) => <article key={transaction.id}>
                          <div><strong>{transaction.event || transaction.service || 'Booking payment'}</strong><small>{transaction.service} · {formatDate(transaction.date)}</small></div>
                          <span>{formatCurrency(transaction.amount, transaction.currency)}</span>
                          <small className={`provider-payment-status is-${transaction.status.replaceAll(' ', '-')}`}>{paymentStatusLabel(transaction.status)}</small>
                        </article>)}
                        {!payments.transactions.length && <p className="provider-customer-no-notes">No payment transactions found.</p>}
                      </div>
                      {payments.pagination.totalPages > 1 && <nav className="provider-customer-booking-pagination" aria-label="Customer payment history pages">
                        <span>Page {payments.pagination.page} of {payments.pagination.totalPages}</span>
                        <button type="button" disabled={paymentPage <= 1} onClick={() => setPaymentPage((current) => Math.max(1, current - 1))}>Previous</button>
                        <button type="button" disabled={paymentPage >= payments.pagination.totalPages} onClick={() => setPaymentPage((current) => Math.min(payments.pagination.totalPages, current + 1))}>Next</button>
                      </nav>}
                    </> : null}
              </section>}
              <footer className="provider-customer-detail-actions">{canMessage && selectedCustomer.activeBookings > 0 && <button type="button" onClick={() => onNavigate('messages')}><MessageCircle size={14}/>Message</button>}<button type="button" onClick={() => setDetailTab('bookings')}>View Bookings</button></footer>
            </div>}
      </aside>}
    </div>
    </>}
  </section>;
}
