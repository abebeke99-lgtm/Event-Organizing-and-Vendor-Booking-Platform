import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Mail,
  MailCheck,
  MessageCircleMore,
  RefreshCw,
  Reply,
  Search,
  Send,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import apiClient from './api/axios.js';
import './adminCommunication.css';

const tabs = [
  { id: 'all', label: 'All Messages' },
  { id: 'customer', label: 'Customer Messages' },
  { id: 'vendor', label: 'Provider Messages' },
  { id: 'contact', label: 'Contact Inquiries' },
  { id: 'support', label: 'Support Requests' },
  { id: 'sent', label: 'Sent Messages' },
];

function errorText(error) {
  return error.response?.data?.error || error.message || 'The request could not be completed.';
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(String(value).replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

function formatTime(value) {
  if (!value) return '';
  const date = new Date(String(value).replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date);
}

function roleFor(row) {
  if (row.inquiry_type === 'vendor_support') return 'Provider';
  if (row.inquiry_type === 'event_booking_support') return 'Customer';
  if (row.inquiry_type === 'general_inquiry') return 'Contact';
  if (row.user_name) return 'Customer';
  return 'Customer';
}

function categoryFor(row) {
  if (row.inquiry_type === 'vendor_support') return 'Provider';
  if (row.inquiry_type === 'event_booking_support') return 'Booking';
  if (row.inquiry_type === 'event_inquiry') return 'Events';
  if (row.inquiry_type === 'payment_support') return 'Payment';
  if (row.inquiry_type === 'account_support') return 'Support';
  return 'General';
}

export default function AdminCommunication({ canManage = false }) {
  const [rows, setRows] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 20, total: 0 });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [activeTab, setActiveTab] = useState('all');
  const [query, setQuery] = useState('');
  const [role, setRole] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState('');
  const [priority, setPriority] = useState('');
  const [dateRange, setDateRange] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [replyOpen, setReplyOpen] = useState(false);
  const [reply, setReply] = useState('');

  const load = useCallback(async (page = 1) => {
    setLoading(true);
    setError('');
    try {
      const response = await apiClient.get('/admin/contact', {
        params: {
          page,
          pageSize: pagination.pageSize,
          archived: 'active',
          ...(query ? { q: query } : {}),
          ...(status ? { status } : {}),
        },
      });
      const data = response.data.data || [];
      setRows(data);
      setPagination(response.data.pagination || { page, pageSize: pagination.pageSize, total: data.length });
      setSelectedId((current) => current && data.some((row) => row.id === current) ? current : (data[0]?.id || null));
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setLoading(false);
    }
  }, [pagination.pageSize, query, status]);

  useEffect(() => { load(1); }, [load]);

  const selected = rows.find((row) => row.id === selectedId) || null;
  const unread = rows.filter((row) => row.read_status === 'unread').length;
  const pending = rows.filter((row) => ['new', 'reviewed', 'in_progress'].includes(row.status)).length;
  const resolved = rows.filter((row) => ['resolved', 'closed'].includes(row.status)).length;
  const sent = rows.filter((row) => row.admin_reply).length;
  const support = rows.filter((row) => row.inquiry_type === 'vendor_support' || row.inquiry_type === 'account_support').length;

  const visibleRows = rows.filter((row) => {
    if (activeTab === 'customer' && roleFor(row) !== 'Customer') return false;
    if (activeTab === 'vendor' && roleFor(row) !== 'Provider') return false;
    if (activeTab === 'contact' && row.inquiry_type !== 'general_inquiry') return false;
    if (activeTab === 'support' && row.inquiry_type !== 'vendor_support' && row.inquiry_type !== 'account_support') return false;
    if (activeTab === 'sent' && !row.admin_reply) return false;
    if (role && roleFor(row).toLowerCase() !== role) return false;
    if (category && categoryFor(row).toLowerCase() !== category) return false;
    if (priority === 'unread' && row.read_status !== 'unread') return false;
    if (priority === 'read' && row.read_status !== 'read') return false;
    return true;
  });

  async function markRead(row, read = true) {
    if (!canManage) return;
    setBusy(true);
    setError('');
    try {
      await apiClient.patch(`/admin/contact/${row.id}/read`, { read });
      setNotice(read ? 'Message marked as read.' : 'Message marked as unread.');
      await load(pagination.page);
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setBusy(false);
    }
  }

  async function resolveRow(row) {
    if (!canManage) return;
    setBusy(true);
    setError('');
    try {
      await apiClient.patch(`/admin/contact/${row.id}/status`, {
        status: 'resolved',
        admin_reply: row.admin_reply || '',
      });
      setNotice('Message resolved.');
      await load(pagination.page);
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setBusy(false);
    }
  }

  async function sendReply() {
    if (!selected || !reply.trim() || !canManage) return;
    setBusy(true);
    setError('');
    try {
      await apiClient.patch(`/admin/contact/${selected.id}/status`, {
        status: 'replied',
        admin_reply: reply.trim(),
      });
      setNotice('Reply sent.');
      setReplyOpen(false);
      setReply('');
      await load(pagination.page);
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setBusy(false);
    }
  }

  function clearFilters() {
    setQuery('');
    setRole('');
    setCategory('');
    setStatus('');
    setPriority('');
    setDateRange('');
  }

  return (
    <section className="admin-communication">
      <header className="admin-communication-heading">
        <div>
          <span className="admin-communication-title-icon"><MessageCircleMore size={24} /></span>
          <div>
            <h2>Communication</h2>
            <p>Manage customer messages, provider inquiries, support requests, and platform communication.</p>
          </div>
        </div>
        <div className="admin-communication-heading-actions">
          <button type="button" className="button admin-communication-primary" onClick={() => setReplyOpen(true)} disabled={!selected}><Send size={15} /> Compose Message</button>
          <button type="button" className="admin-communication-refresh" onClick={() => load(pagination.page)} disabled={loading}><RefreshCw size={15} /> Refresh</button>
        </div>
      </header>

      {notice && <div className="alert success" role="status">{notice}</div>}
      {error && <div className="alert error" role="alert">{error}</div>}

      <div className="admin-communication-stats">
        <article><span className="admin-communication-stat-icon blue"><Mail size={20} /></span><div><strong>{pagination.total}</strong><small>Total Messages</small></div></article>
        <article><span className="admin-communication-stat-icon green"><MailCheck size={20} /></span><div><strong>{unread}</strong><small>Unread Messages</small></div></article>
        <article><span className="admin-communication-stat-icon amber"><Clock3 size={20} /></span><div><strong>{pending}</strong><small>Pending Replies</small></div></article>
        <article><span className="admin-communication-stat-icon purple"><Check size={20} /></span><div><strong>{resolved}</strong><small>Resolved Conversations</small></div></article>
        <article><span className="admin-communication-stat-icon teal"><UserRound size={20} /></span><div><strong>{support}</strong><small>Open Support Requests</small></div></article>
      </div>

      <nav className="admin-communication-tabs" aria-label="Communication sections">
        {tabs.map((tab) => (
          <button type="button" key={tab.id} className={activeTab === tab.id ? 'active' : ''} onClick={() => setActiveTab(tab.id)}>
            {tab.id === 'all' && <MessageCircleMore size={15} />}
            {tab.id === 'customer' && <UserRound size={15} />}
            {tab.id === 'vendor' && <Users size={15} />}
            {tab.id === 'contact' && <Mail size={15} />}
            {tab.id === 'support' && <Clock3 size={15} />}
            {tab.id === 'sent' && <Send size={15} />}
            {tab.label}
          </button>
        ))}
      </nav>

      <form className="admin-communication-filters" onSubmit={(event) => { event.preventDefault(); load(1); }}>
        <label className="admin-communication-search"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search by name, email, or subject..." aria-label="Search messages" /></label>
        <select value={role} onChange={(event) => setRole(event.target.value)}><option value="">All Roles</option><option value="customer">Customer</option><option value="vendor">Provider</option><option value="contact">Contact</option></select>
        <select value={category} onChange={(event) => setCategory(event.target.value)}><option value="">All Categories</option><option value="booking">Booking</option><option value="vendor">Provider</option><option value="payment">Payment</option><option value="events">Events</option><option value="general">General</option></select>
        <select value={status} onChange={(event) => setStatus(event.target.value)}><option value="">All Status</option><option value="new">New</option><option value="reviewed">Reviewed</option><option value="in_progress">In Progress</option><option value="replied">Replied</option><option value="resolved">Resolved</option><option value="closed">Closed</option></select>
        <select value={priority} onChange={(event) => setPriority(event.target.value)}><option value="">All Priority</option><option value="unread">Unread</option><option value="read">Read</option></select>
        <select value={dateRange} onChange={(event) => setDateRange(event.target.value)}><option value="">Select Date Range</option><option value="today">Today</option><option value="week">This week</option></select>
        <button type="button" className="admin-communication-clear" onClick={clearFilters}><X size={14} /> Clear Filters</button>
        <button type="submit" className="admin-communication-refresh"><RefreshCw size={14} /> Refresh</button>
      </form>

      <div className="admin-communication-table-wrap">
        <table className="admin-communication-table">
          <thead><tr><th><input type="checkbox" aria-label="Select all messages" /></th><th>Sender</th><th>Role</th><th>Subject</th><th>Category</th><th>Received Date</th><th>Priority</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>
            {loading ? (
              <tr><td colSpan="9"><div className="admin-communication-empty">Loading messages...</div></td></tr>
            ) : visibleRows.length === 0 ? (
              <tr><td colSpan="9"><div className="admin-communication-empty">No messages found.</div></td></tr>
            ) : visibleRows.map((row) => {
              const rowRole = roleFor(row);
              return (
                <tr key={row.id} className={selectedId === row.id ? 'selected' : ''} onClick={() => setSelectedId(row.id)}>
                  <td><input type="checkbox" aria-label={`Select ${row.full_name}`} onClick={(event) => event.stopPropagation()} /></td>
                  <td><div className="admin-communication-sender"><span className="admin-communication-avatar">{row.full_name?.charAt(0)?.toUpperCase() || '?'}</span><div><strong>{row.full_name || 'Unknown sender'}</strong><small>{row.email}</small></div></div></td>
                  <td><span className={`admin-communication-role ${rowRole.toLowerCase()}`}>{rowRole}</span></td>
                  <td><strong className="admin-communication-subject">{row.subject || 'General inquiry'}</strong></td>
                  <td><span className="admin-communication-category">{categoryFor(row)}</span></td>
                  <td><strong>{formatDate(row.created_at)}</strong><small>{formatTime(row.created_at)}</small></td>
                  <td><span className={`admin-communication-priority ${row.read_status === 'unread' ? 'high' : 'low'}`}>{row.read_status === 'unread' ? 'High' : 'Low'}</span></td>
                  <td><span className={`admin-communication-status ${row.status}`}>{row.status === 'new' ? 'Unread' : row.status === 'in_progress' ? 'Read' : row.status?.replaceAll('_', ' ') || 'New'}</span></td>
                  <td><div className="admin-communication-row-actions" onClick={(event) => event.stopPropagation()}><button type="button" onClick={() => setSelectedId(row.id)} aria-label="View message"><Search size={14} /></button><button type="button" onClick={() => { setSelectedId(row.id); setReplyOpen(true); }} aria-label="Reply"><Reply size={14} /></button><button type="button" onClick={() => markRead(row, row.read_status !== 'read')} aria-label="Mark read"><Check size={14} /></button><button type="button" onClick={() => resolveRow(row)} aria-label="Resolve"><X size={14} /></button></div></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <footer className="admin-communication-pagination">
        <span>Showing {visibleRows.length ? 1 : 0} to {visibleRows.length} of {pagination.total} messages</span>
        <div><button type="button" disabled={pagination.page <= 1} onClick={() => load(pagination.page - 1)}><ChevronLeft size={15} /></button><strong>{pagination.page}</strong><button type="button" disabled={pagination.page * pagination.pageSize >= pagination.total} onClick={() => load(pagination.page + 1)}><ChevronRight size={15} /></button></div>
      </footer>

      {selected && (
        <aside className="admin-communication-details" aria-label="Message details">
          <header><h3><Mail size={16} /> Message Details</h3><button type="button" onClick={() => setSelectedId(null)} aria-label="Close message details"><X size={16} /></button></header>
          <div className="admin-communication-details-content">
            <div className="admin-communication-person"><span className="admin-communication-avatar large">{selected.full_name?.charAt(0)?.toUpperCase() || '?'}</span><div><strong>{selected.full_name}</strong><small>{selected.email}</small></div><span className={`admin-communication-role ${roleFor(selected).toLowerCase()}`}>{roleFor(selected)}</span></div>
            <dl><div><dt>Priority:</dt><dd><span className={`admin-communication-priority ${selected.read_status === 'unread' ? 'high' : 'low'}`}>{selected.read_status === 'unread' ? 'High' : 'Low'}</span></dd></div><div><dt>Status:</dt><dd><span className={`admin-communication-status ${selected.status}`}>{selected.status === 'new' ? 'Unread' : selected.status?.replaceAll('_', ' ')}</span></dd></div><div><dt>Date:</dt><dd>{formatDate(selected.created_at)}, {formatTime(selected.created_at)}</dd></div></dl>
            <h4>Subject: {selected.subject || 'General inquiry'}</h4>
            <div className="admin-communication-message">{selected.message}</div>
            {selected.admin_reply && <div className="admin-communication-reply-preview"><strong>Reply:</strong><p>{selected.admin_reply}</p></div>}
            <div className="admin-communication-details-actions">
              <button type="button" className="reply" onClick={() => { setReply(selected.admin_reply || ''); setReplyOpen(true); }} disabled={!canManage}><Send size={13} /> Reply</button>
              <button type="button" onClick={() => markRead(selected, true)} disabled={!canManage || selected.read_status === 'read'}><Check size={13} /> Mark as Read</button>
              <button type="button" onClick={() => resolveRow(selected)} disabled={!canManage || ['resolved', 'closed'].includes(selected.status)}><Check size={13} /> Resolve</button>
              <button type="button" onClick={() => setSelectedId(null)}><X size={13} /> Close</button>
            </div>
          </div>
        </aside>
      )}

      {replyOpen && selected && (
        <div className="admin-communication-overlay" onMouseDown={(event) => event.target === event.currentTarget && !busy && setReplyOpen(false)}>
          <section className="admin-communication-compose" role="dialog" aria-modal="true" aria-label="Compose reply">
            <header><h3>Reply to {selected.full_name}</h3><button type="button" onClick={() => setReplyOpen(false)} disabled={busy}><X size={16} /></button></header>
            <textarea value={reply} onChange={(event) => setReply(event.target.value)} placeholder="Write a response..." />
            <footer><button type="button" onClick={() => setReplyOpen(false)} disabled={busy}>Cancel</button><button type="button" className="reply" onClick={sendReply} disabled={busy || !reply.trim()}><Send size={14} /> Send Reply</button></footer>
          </section>
        </div>
      )}
    </section>
  );
}
