import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Download,
  Mail,
  MessageCircle,
  Phone,
  Repeat2,
  Search,
  Star,
  Trash2,
  UsersRound,
  WalletCards,
  X,
} from 'lucide-react';
import './providerCustomerManagement.css';

const PAGE_SIZE = 5;

function displayName(customer) {
  return customer?.name?.trim() || 'Name not provided';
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
  const headings = ['Customer', 'Email', 'Phone', 'Bookings', 'Booked value', 'Last booking', 'Rating'];
  const rows = customers.map((customer) => [
    displayName(customer),
    customer.email,
    customer.phone,
    customer.totalBookings,
    formatCurrency(customer.totalSpend, customer.currency),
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

function CustomerAvatar({ name }) {
  return <span className="provider-customer-avatar" aria-hidden="true">{initials(displayName({ name }))}</span>;
}

function LoadingRows() {
  return <div className="provider-customer-loading" role="status" aria-label="Loading customers" aria-busy="true">
    {Array.from({ length: PAGE_SIZE }, (_, index) => <div className="provider-customer-skeleton-row" key={index}><i/><i/><i/><i/></div>)}
  </div>;
}

export default function ProviderCustomerManagement({ api, onNavigate }) {
  const [customers, setCustomers] = useState([]);
  const [summary, setSummary] = useState(null);
  const [pagination, setPagination] = useState({ page: 1, total: 0, totalPages: 1 });
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [segment, setSegment] = useState('all');
  const [lastBooking, setLastBooking] = useState('all');
  const [sort, setSort] = useState('name');
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailTab, setDetailTab] = useState('overview');
  const [noteDraft, setNoteDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [savingNote, setSavingNote] = useState(false);
  const [deletingNoteId, setDeletingNoteId] = useState(null);
  const [error, setError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [notice, setNotice] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery(search.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({
      q: query,
      segment,
      lastBooking,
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
        setPagination(result.pagination || { page: 1, total: 0, totalPages: 1 });
        setSelectedId((current) => nextCustomers.some((customer) => customer.id === current)
          ? current
          : nextCustomers[0]?.id ?? null);
      })
      .catch((issue) => {
        if (!controller.signal.aborted && issue?.name !== 'AbortError') {
          setError(issue.message || 'Unable to load customers.');
          setCustomers([]);
          setSummary(null);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [api, lastBooking, page, query, retry, segment, sort]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return undefined;
    }
    const controller = new AbortController();
    setDetailLoading(true);
    setDetailError('');
    api(`/vendor/customers/${selectedId}`, { signal: controller.signal })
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
  }, [api, selectedId]);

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
    if (!selectedId) return;
    setDeletingNoteId(noteId);
    setDetailError('');
    try {
      await api(`/vendor/customers/${selectedId}/notes/${noteId}`, { method: 'DELETE' });
      setDetail((current) => current
        ? { ...current, notes: current.notes.filter((note) => note.id !== noteId) }
        : current);
    } catch (issue) {
      setDetailError(issue.message || 'Unable to delete this note.');
    } finally {
      setDeletingNoteId(null);
    }
  }

  const selectedCustomer = detail?.customer || customers.find((customer) => customer.id === selectedId);
  const summaryCurrency = summary?.currency;

  return <section className={`provider-customer-page ${selectedId ? 'has-selection' : ''}`}>
    {notice && <div className="provider-customer-notice" role="status">{notice}</div>}
    <header className="provider-customer-hero">
      <div>
        <p className="provider-customer-eyebrow">CUSTOMER RELATIONSHIPS</p>
        <h1>Customer Management</h1>
        <p>View and manage customers who have booked your services.</p>
      </div>
      <button type="button" className="provider-customer-export" onClick={() => exportCustomers(customers)} disabled={!customers.length}>
        <Download size={15}/>Export CSV
      </button>
    </header>

    {summary && <div className="provider-customer-stat-grid" aria-label="Customer summary">
      <article className="provider-customer-stat"><span className="provider-customer-stat-icon blue"><UsersRound size={19}/></span><div><span>Total Customers</span><strong>{summary.totalCustomers}</strong></div></article>
      <article className="provider-customer-stat"><span className="provider-customer-stat-icon green"><CalendarDays size={19}/></span><div><span>New This Month</span><strong>{summary.newThisMonth}</strong></div></article>
      <article className="provider-customer-stat"><span className="provider-customer-stat-icon purple"><Repeat2 size={19}/></span><div><span>Repeat Customers</span><strong>{summary.repeatCustomers}</strong></div></article>
      <article className="provider-customer-stat"><span className="provider-customer-stat-icon amber"><WalletCards size={19}/></span><div><span>Average Spend</span><strong>{formatCurrency(summary.averageSpend, summaryCurrency)}</strong></div></article>
    </div>}

    <div className="provider-customer-main">
      <section className="provider-customer-list" aria-label="Customer directory">
        <div className="provider-customer-toolbar">
          <label className="provider-customer-search">
            <Search size={16} aria-hidden="true"/>
            <span className="visually-hidden">Search customers by name, email or phone</span>
            <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by name, email or phone..." />
          </label>
          <label className="provider-customer-select"><span className="visually-hidden">Customer segment</span><select value={segment} onChange={(event) => { setSegment(event.target.value); setPage(1); }}><option value="all">Segment: All</option><option value="repeat">Repeat customers</option><option value="new">New this month</option></select></label>
          <label className="provider-customer-select"><span className="visually-hidden">Last booking</span><select value={lastBooking} onChange={(event) => { setLastBooking(event.target.value); setPage(1); }}><option value="all">Last Booking: All Dates</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option></select></label>
          <label className="provider-customer-select provider-customer-sort"><span className="visually-hidden">Sort customers</span><select value={sort} onChange={(event) => { setSort(event.target.value); setPage(1); }}><option value="name">Sort by: Name</option><option value="spend">Sort by: Spend</option><option value="last_booking">Sort by: Last Booking</option></select></label>
        </div>

        {error && <div className="provider-customer-error" role="alert"><p>{error}</p><button className="button secondary small" type="button" onClick={() => setRetry((value) => value + 1)}>Retry</button></div>}
        {loading ? <LoadingRows/> : !error && !customers.length
          ? <div className="provider-customer-empty"><UsersRound size={28}/><h2>{query ? 'No customers found' : 'No customers yet'}</h2><p>{query ? 'Try another search or clear the current filters.' : 'Customers appear here after they book one of your services.'}</p>{(query || segment !== 'all' || lastBooking !== 'all') && <button className="button secondary small" type="button" onClick={() => { setSearch(''); setQuery(''); setSegment('all'); setLastBooking('all'); }}>Clear filters</button>}</div>
          : !error && <div className="provider-customer-table-wrap">
            <table className="provider-customer-table">
              <thead><tr><th>Customer</th><th>Contact</th><th>Total Bookings</th><th>Booked Value</th><th>Last Booking</th><th>Rating</th><th>Actions</th></tr></thead>
              <tbody>{customers.map((customer) => <tr key={customer.id} className={selectedId === customer.id ? 'selected' : ''}>
                <td><button className="provider-customer-name" type="button" onClick={() => { setSelectedId(customer.id); setDetailTab('overview'); }}><CustomerAvatar name={customer.name}/><span>{displayName(customer)}{customer.totalBookings > 1 && <small className="provider-repeat-tag">Repeat</small>}</span></button></td>
                <td className="provider-customer-contact">{customer.email && <a href={`mailto:${customer.email}`}>{customer.email}</a>}{customer.phone && <a href={`tel:${customer.phone}`}>{customer.phone}</a>}</td>
                <td>{customer.totalBookings}</td>
                <td>{formatCurrency(customer.totalSpend, customer.currency)}</td>
                <td>{formatDate(customer.lastBooking)}</td>
                <td><span className="provider-customer-rating" aria-label={customer.averageRating ? `${customer.averageRating} out of 5` : 'No ratings'}><Star size={14} fill="currentColor"/>{customer.averageRating ? Number(customer.averageRating).toFixed(1) : '—'}</span><small className="provider-customer-rating-count">{customer.ratingCount ? `(${customer.ratingCount})` : ''}</small></td>
                <td><div className="provider-customer-row-actions"><button type="button" onClick={() => { setSelectedId(customer.id); setDetailTab('overview'); }}>View</button><button type="button" onClick={() => onNavigate('messages')}><MessageCircle size={13}/>Message</button></div></td>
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
                <CustomerAvatar name={selectedCustomer.name}/>
                <div><h3>{displayName(selectedCustomer)}</h3>{selectedCustomer.email && <a href={`mailto:${selectedCustomer.email}`}><Mail size={14}/>{selectedCustomer.email}</a>}{selectedCustomer.phone && <a href={`tel:${selectedCustomer.phone}`}><Phone size={14}/>{selectedCustomer.phone}</a>}</div>
                {selectedCustomer.totalBookings > 1 && <span className="provider-repeat-tag">Repeat</span>}
              </section>
              <nav className="provider-customer-detail-tabs" aria-label="Customer details">
                <button type="button" aria-current={detailTab === 'overview' ? 'page' : undefined} onClick={() => setDetailTab('overview')}>Overview</button>
                <button type="button" aria-current={detailTab === 'bookings' ? 'page' : undefined} onClick={() => setDetailTab('bookings')}>Bookings</button>
              </nav>
              {detailError && <p className="provider-customer-inline-error" role="alert">{detailError}</p>}
              {detailTab === 'overview' ? <>
                <div className="provider-customer-detail-stats">
                  <article><h3><CalendarDays size={15}/>Booking Summary</h3><p><strong>{selectedCustomer.totalBookings}</strong> Total Bookings</p><p><strong>{formatCurrency(selectedCustomer.totalSpend, selectedCustomer.currency)}</strong> Booked Value</p><p><strong>{formatDate(selectedCustomer.lastBooking)}</strong> Last Booking</p></article>
                  <article><h3><Star size={15}/>Rating Given</h3><strong className="provider-customer-large-rating">{selectedCustomer.averageRating ? Number(selectedCustomer.averageRating).toFixed(1) : '—'}</strong><p>{selectedCustomer.ratingCount ? `${selectedCustomer.ratingCount} review${selectedCustomer.ratingCount === 1 ? '' : 's'}` : 'No published reviews'}</p></article>
                </div>
                <section className="provider-customer-notes">
                  <div className="provider-customer-section-heading"><h3>Provider Notes</h3></div>
                  <form onSubmit={saveNote}><label><span className="visually-hidden">Add a private note about this customer</span><textarea maxLength="2000" value={noteDraft} onChange={(event) => setNoteDraft(event.target.value)} placeholder="Add a private note about this customer..."/></label><button type="submit" disabled={savingNote || !noteDraft.trim()}>{savingNote ? 'Saving…' : 'Add Note'}</button></form>
                  {(detail?.notes || []).map((note) => <article className="provider-customer-note" key={note.id}><p>{note.note}</p><small>{formatDate(note.createdAt)} · {note.author}</small><button type="button" aria-label="Delete provider note" disabled={deletingNoteId === note.id} onClick={() => deleteNote(note.id)}><Trash2 size={14}/></button></article>)}
                  {!detail?.notes?.length && <p className="provider-customer-no-notes">No private notes yet.</p>}
                </section>
              </> : <section className="provider-customer-bookings">
                {(detail?.bookings || []).map((booking) => <article key={booking.id}><div><strong>{booking.event || booking.service || 'Booking'}</strong><small>{booking.service} · {formatDate(booking.date)}</small></div><span>{formatCurrency(booking.amount, booking.currency)}</span><small className="provider-booking-status">{booking.status}</small></article>)}
                {!detail?.bookings?.length && <p className="provider-customer-no-notes">No bookings found.</p>}
              </section>}
              <footer className="provider-customer-detail-actions"><button type="button" onClick={() => onNavigate('messages')}><MessageCircle size={14}/>Message</button><button type="button" onClick={() => setDetailTab('bookings')}>View Bookings</button></footer>
            </div>}
      </aside>}
    </div>
  </section>;
}
