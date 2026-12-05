import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity, Archive, Bell, BellRing, CalendarDays, Check, CheckCheck, ChevronLeft,
  ChevronRight, CircleAlert, Clock3, Eye, Mail, Megaphone, Pencil, Plus, RotateCw,
  Search, Send, ShieldAlert, Trash2, Users, X,
} from 'lucide-react';
import apiClient from './api/axios.js';
import './adminNotifications.css';

const initialPagination = { page: 1, pageSize: 10, total: 0 };
const emptyFilters = {
  q: '', type: '', read: '', sender: '', deliveryStatus: '',
  dateFrom: '', dateTo: '', sortBy: 'created_at', sortDirection: 'desc',
};
const emptyCampaign = {
  title: '',
  message: '',
  notificationType: 'announcement',
  recipientType: 'all',
  recipientIds: [],
  channel: 'in_app',
  scheduledAt: '',
  isActive: true,
};
const notificationTypes = [
  ['user_registration', 'User registration'],
  ['provider_registration', 'Provider registration'],
  ['provider_verification', 'Provider verification'],
  ['vendor_verification', 'Provider verification'],
  ['booking', 'Booking'],
  ['payment', 'Payment'],
  ['refund', 'Refund'],
  ['complaint', 'Complaint'],
  ['announcement', 'Announcement'],
  ['system_alert', 'System alert'],
  ['system', 'System'],
];

function errorText(error) {
  return error.response?.data?.error || error.message || 'The request could not be completed.';
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(String(value).replace(' ', 'T'));
  return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function toLocalDateTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (part) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function readableType(value) {
  return String(value || 'system').replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function SummaryCard({ icon: Icon, label, value, tone, loading }) {
  return (
    <article className={`notification-summary-card ${tone}`}>
      <span className="notification-summary-icon"><Icon size={18}/></span>
      <div>
        <small>{label}</small>
        {loading ? <span className="notification-count-skeleton"/> : <strong>{Number(value || 0).toLocaleString()}</strong>}
        <span className="notification-summary-caption">Current database count</span>
      </div>
    </article>
  );
}

function Modal({ title, children, onClose, footer, className = '' }) {
  return (
    <div className="overlay notification-modal-overlay" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className={`modal notification-modal ${className}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <div><h2>{title}</h2></div>
          <button className="icon-button" type="button" onClick={onClose} aria-label="Close dialog"><X size={18}/></button>
        </div>
        {children}
        {footer && <div className="modal-foot">{footer}</div>}
      </section>
    </div>
  );
}

export default function AdminNotifications({ canManage = false }) {
  const [rows, setRows] = useState([]);
  const [activity, setActivity] = useState([]);
  const [summary, setSummary] = useState({
    total: 0, unread: 0, notificationCount: 0, campaignCount: 0, announcements: 0, systemAlerts: 0,
  });
  const [activeView, setActiveView] = useState('notification');
  const [pagination, setPagination] = useState(initialPagination);
  const [draftFilters, setDraftFilters] = useState(emptyFilters);
  const [filters, setFilters] = useState(emptyFilters);
  const [channels, setChannels] = useState(['in_app']);
  const [recipients, setRecipients] = useState([]);
  const [recipientSearch, setRecipientSearch] = useState('');
  const [selected, setSelected] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [lastUpdated, setLastUpdated] = useState('');
  const [modal, setModal] = useState('');
  const [campaignId, setCampaignId] = useState(null);
  const [campaignForm, setCampaignForm] = useState(emptyCampaign);
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [detail, setDetail] = useState(null);
  const [archiveTarget, setArchiveTarget] = useState(null);

  const loadNotifications = useCallback(async (page = 1, signal) => {
    setLoading(true);
    setError('');
    try {
      const activeFilters = Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== ''));
      const response = await apiClient.get('/admin/notifications/management', {
        params: {
          ...activeFilters,
          kind: activeView,
          page,
          pageSize: pagination.pageSize,
        },
        signal,
      });
      if (!Array.isArray(response.data?.data)) throw new Error('The notification response was invalid.');
      setRows(response.data.data);
      setPagination(response.data.pagination || { ...initialPagination, page, pageSize: pagination.pageSize });
      const responseSummary = response.data.summary || {};
      setSummary({
        total: Number(responseSummary.total || 0),
        unread: Number(responseSummary.unread || 0),
        notificationCount: Number(responseSummary.notificationCount || 0),
        campaignCount: Number(responseSummary.campaignCount || 0),
        announcements: Number(responseSummary.announcements || 0),
        systemAlerts: Number(responseSummary.systemAlerts || 0),
      });
      setActivity(Array.isArray(response.data.recentActivity) ? response.data.recentActivity : []);
      setLastUpdated(new Date().toLocaleString());
      setSelected([]);
    } catch (issue) {
      if (!signal?.aborted && issue.code !== 'ERR_CANCELED' && issue.name !== 'AbortError') {
        setRows([]);
        setError(errorText(issue));
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [activeView, filters, pagination.pageSize]);

  useEffect(() => {
    const controller = new AbortController();
    void loadNotifications(1, controller.signal);
    return () => controller.abort();
  }, [loadNotifications]);

  useEffect(() => {
    let active = true;
    apiClient.get('/admin/notifications/options')
      .then((response) => {
        if (active) setChannels(Array.isArray(response.data?.data?.channels) ? response.data.data.channels : ['in_app']);
      })
      .catch((issue) => { if (active) setError(errorText(issue)); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!canManage || modal !== 'form' || campaignForm.recipientType !== 'selected') {
      setRecipients([]);
      return undefined;
    }
    if (!recipientSearch) return undefined;
    let active = true;
    apiClient.get('/admin/notifications/recipients', {
      params: { q: recipientSearch, type: undefined },
    }).then((response) => {
      if (active) {
        const found = Array.isArray(response.data?.data) ? response.data.data : [];
        setRecipients((current) => {
          const currentSelected = current.filter((recipient) => campaignForm.recipientIds.includes(recipient.id));
          const combined = new Map([...currentSelected, ...found].map((recipient) => [recipient.id, recipient]));
          return [...combined.values()];
        });
      }
    }).catch((issue) => { if (active) setError(errorText(issue)); });
    return () => { active = false; };
  }, [canManage, campaignForm.recipientType, modal, recipientSearch]);

  const pageCount = Math.max(1, Math.ceil(pagination.total / pagination.pageSize));
  const pageNumbers = useMemo(() => {
    const first = Math.max(1, Math.min(pagination.page - 2, pageCount - 4));
    return Array.from({ length: Math.min(pageCount, 5) }, (_, index) => first + index);
  }, [pagination.page, pageCount]);
  const selectedKeys = new Set(selected.map((item) => `${item.kind}:${item.id}`));
  const selectedOnlyNotifications = selected.length > 0 && selected.every((item) => item.kind === 'notification');
  const selectableRows = rows.filter((row) => row.can_archive);
  const allCurrentPageSelected = selectableRows.length > 0 && selectableRows.every((row) => selectedKeys.has(row.key));

  function applyFilters(event) {
    event.preventDefault();
    setFilters({ ...draftFilters });
    setPagination((current) => ({ ...current, page: 1 }));
    setSelected([]);
  }

  function changeDraftFilter(field, value) {
    setDraftFilters((current) => ({ ...current, [field]: value }));
  }

  function clearFilters() {
    setDraftFilters(emptyFilters);
    setFilters(emptyFilters);
    setPagination((current) => ({ ...current, page: 1 }));
    setSelected([]);
  }

  function openCreate() {
    setCampaignId(null);
    setCampaignForm(emptyCampaign);
    setRecipients([]);
    setRecipientSearch('');
    setIdempotencyKey('');
    setError('');
    setModal('form');
  }

  async function openEdit(row) {
    setBusy(true);
    setError('');
    try {
      const response = await apiClient.get(`/admin/notifications/campaigns/${row.id}`);
      const campaign = response.data.data;
      setCampaignId(campaign.id);
      setCampaignForm({
        title: campaign.title,
        message: campaign.message,
        notificationType: campaign.notification_type,
        recipientType: campaign.recipient_type,
        recipientIds: campaign.recipient_ids || [],
        channel: campaign.delivery_channel,
        scheduledAt: toLocalDateTime(campaign.scheduled_at),
        isActive: campaign.is_active,
      });
      setRecipients(campaign.recipients || []);
      setIdempotencyKey('');
      setModal('form');
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setBusy(false);
    }
  }

  async function openDetails(row) {
    setError('');
    setDetail({ row, loading: true, data: null });
    setModal('details');
    try {
      const url = row.kind === 'campaign'
        ? `/admin/notifications/campaigns/${row.id}`
        : `/admin/notifications/${row.id}/history`;
      const response = await apiClient.get(url);
      setDetail({
        row,
        loading: false,
        data: row.kind === 'campaign' ? response.data.data : { history: response.data.data || [] },
      });
    } catch (issue) {
      setDetail({ row, loading: false, data: null });
      setError(errorText(issue));
    }
  }

  function closeModal() {
    if (busy) return;
    setModal('');
    setDetail(null);
    setArchiveTarget(null);
    setError('');
  }

  function updateCampaignField(field, value) {
    setCampaignForm((current) => ({
      ...current,
      [field]: value,
      ...(field === 'recipientType' && value !== 'selected' ? { recipientIds: [] } : {}),
    }));
  }

  function toggleRecipient(id) {
    setCampaignForm((current) => ({
      ...current,
      recipientIds: current.recipientIds.includes(id)
        ? current.recipientIds.filter((recipientId) => recipientId !== id)
        : [...current.recipientIds, id],
    }));
  }

  async function submitCampaign(event) {
    event.preventDefault();
    if (!canManage || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    const payload = {
      title: campaignForm.title.trim(),
      message: campaignForm.message.trim(),
      notificationType: campaignForm.notificationType,
      recipientType: campaignForm.recipientType,
      recipientIds: campaignForm.recipientType === 'selected' ? campaignForm.recipientIds : [],
      channel: campaignForm.channel,
      scheduledAt: campaignForm.scheduledAt ? new Date(campaignForm.scheduledAt).toISOString() : null,
      isActive: campaignForm.isActive,
    };
    try {
      if (campaignId) {
        await apiClient.patch(`/admin/notifications/campaigns/${campaignId}`, payload);
        setNotice('Notification updated.');
      } else {
        const key = idempotencyKey || globalThis.crypto.randomUUID();
        if (!idempotencyKey) setIdempotencyKey(key);
        await apiClient.post('/admin/notifications/campaigns', { ...payload, idempotencyKey: key });
        setNotice(payload.scheduledAt ? 'Notification scheduled.' : 'Notification queued for delivery.');
      }
      setModal('');
      setCampaignId(null);
      setPagination((current) => ({ ...current, page: 1 }));
      setSelected([]);
      if (activeView === 'campaign') {
        await loadNotifications(1);
      } else {
        setActiveView('campaign');
      }
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setBusy(false);
    }
  }

  async function changeReadStatus(row) {
    if (!canManage || row.kind !== 'notification' || busy) return;
    setBusy(true);
    setError('');
    try {
      await apiClient.post(`/admin/notifications/${row.id}/${row.is_read ? 'unread' : 'read'}`);
      setNotice(row.is_read ? 'Notification marked unread.' : 'Notification marked read.');
      await loadNotifications(pagination.page);
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setBusy(false);
    }
  }

  async function markAllRead() {
    if (!canManage || busy || summary.unread === 0) return;
    setBusy(true);
    setError('');
    try {
      await apiClient.post('/admin/notifications/read-all');
      setNotice('All administrator inbox notifications have been marked as read.');
      await loadNotifications(pagination.page);
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setBusy(false);
    }
  }

  async function retryDelivery(row) {
    if (!canManage || busy || row.kind !== 'notification') return;
    setBusy(true);
    setError('');
    try {
      await apiClient.post(`/admin/notifications/${row.id}/retry`);
      setNotice('The email provider confirmed delivery.');
      await loadNotifications(pagination.page);
    } catch (issue) {
      setError(errorText(issue));
      await loadNotifications(pagination.page);
    } finally {
      setBusy(false);
    }
  }

  function requestArchive(row) {
    setArchiveTarget({ kind: row.kind, id: row.id, title: row.title });
    setModal('confirm-archive');
  }

  function requestBulkArchive() {
    if (!selected.length) return;
    setArchiveTarget({ kind: 'bulk', items: selected, title: `${selected.length} selected notification${selected.length === 1 ? '' : 's'}` });
    setModal('confirm-archive');
  }

  async function confirmArchive() {
    if (!archiveTarget || !canManage || busy) return;
    setBusy(true);
    setError('');
    try {
      if (archiveTarget.kind === 'bulk') {
        await apiClient.post('/admin/notifications/bulk', { action: 'archive', items: archiveTarget.items });
        setNotice(`${archiveTarget.items.length} selected record${archiveTarget.items.length === 1 ? '' : 's'} archived.`);
      } else if (archiveTarget.kind === 'campaign') {
        await apiClient.delete(`/admin/notifications/campaigns/${archiveTarget.id}`);
        setNotice('Notification campaign archived. Delivery records were preserved.');
      } else {
        await apiClient.delete(`/admin/notifications/${archiveTarget.id}`);
        setNotice('Notification archived. Its history was preserved.');
      }
      setModal('');
      setArchiveTarget(null);
      await loadNotifications(pagination.page);
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setBusy(false);
    }
  }

  async function bulkRead(action) {
    if (!canManage || !selectedOnlyNotifications || busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await apiClient.post('/admin/notifications/bulk', {
        action,
        items: selected,
      });
      setNotice(`${response.data.data.changed} notification${response.data.data.changed === 1 ? '' : 's'} updated.`);
      await loadNotifications(pagination.page);
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setBusy(false);
    }
  }

  function toggleSelected(row) {
    setSelected((current) => current.some((item) => item.kind === row.kind && item.id === row.id)
      ? current.filter((item) => item.kind !== row.kind || item.id !== row.id)
      : [...current, { kind: row.kind, id: row.id }]);
  }

  function toggleAllCurrentPage() {
    if (allCurrentPageSelected) {
      const currentKeys = new Set(selectableRows.map((row) => row.key));
      setSelected((current) => current.filter((item) => !currentKeys.has(`${item.kind}:${item.id}`)));
      return;
    }
    setSelected((current) => {
      const existing = new Set(current.map((item) => `${item.kind}:${item.id}`));
      return [...current, ...selectableRows.filter((row) => !existing.has(row.key)).map((row) => ({ kind: row.kind, id: row.id }))];
    });
  }

  const errorMessage = error && <div className="alert error notification-alert" role="alert">
    <span>{error}</span>
    <button className="button secondary" type="button" disabled={loading} onClick={() => void loadNotifications(pagination.page)}>
      Retry
    </button>
  </div>;

  return (
    <section className="page admin-notifications" aria-labelledby="admin-notifications-title">
      <header className="notification-page-heading">
        <div className="notification-page-title">
          <span className="notification-title-icon"><BellRing size={23}/></span>
          <div>
            <p className="notification-eyebrow">Administrator Dashboard</p>
            <h1 id="admin-notifications-title">Notifications</h1>
            <p>Administrator inbox, delivery history, and system announcements.</p>
          </div>
        </div>
        <div className="notification-heading-actions">
          <span className="notification-unread-badge"><Mail size={15}/>{summary.unread.toLocaleString()} unread</span>
          {canManage && <button className="button secondary" type="button" disabled={busy || summary.unread === 0} onClick={markAllRead}>
            <CheckCheck size={15}/> Mark all read
          </button>}
          {canManage && <button className="button notification-primary-button" type="button" onClick={openCreate}>
            <Plus size={16}/> New Notification
          </button>}
        </div>
      </header>
      <div className="notification-updated"><Clock3 size={13}/>{lastUpdated ? `Updated ${lastUpdated}` : 'Loading notification data'}</div>

      {errorMessage}
      {notice && <div className="alert success notification-alert" role="status">{notice}</div>}

      <div className="notification-summary-grid">
        <SummaryCard icon={Bell} label="Total Notifications" value={summary.total} tone="blue" loading={loading}/>
        <SummaryCard icon={Mail} label="Unread Messages" value={summary.unread} tone="green" loading={loading}/>
        <SummaryCard icon={Megaphone} label="Announcements" value={summary.announcements} tone="orange" loading={loading}/>
        <SummaryCard icon={ShieldAlert} label="System Alerts" value={summary.systemAlerts} tone="purple" loading={loading}/>
      </div>

      <div className="notification-view-tabs" role="tablist" aria-label="Notification views">
        <button
          id="notification-view-tab-notification"
          type="button"
          role="tab"
          aria-selected={activeView === 'notification'}
          aria-controls="notification-view-panel"
          className={activeView === 'notification' ? 'active' : ''}
          onClick={() => {
            setActiveView('notification');
            setPagination((current) => ({ ...current, page: 1 }));
            setSelected([]);
          }}
        >
          <Bell size={15}/> Notifications <span>{summary.notificationCount.toLocaleString()}</span>
        </button>
        {canManage && <button
          id="notification-view-tab-campaign"
          type="button"
          role="tab"
          aria-selected={activeView === 'campaign'}
          aria-controls="notification-view-panel"
          className={activeView === 'campaign' ? 'active' : ''}
          onClick={() => {
            setActiveView('campaign');
            setPagination((current) => ({ ...current, page: 1 }));
            setSelected([]);
          }}
        >
          <Megaphone size={15}/> Campaigns <span>{summary.campaignCount.toLocaleString()}</span>
        </button>}
      </div>

      <div
        id="notification-view-panel"
        role="tabpanel"
        aria-labelledby={`notification-view-tab-${activeView}`}
        className="notification-view-panel"
      >
      <form className="notification-filters" onSubmit={applyFilters}>
        <label className="notification-search">
          <Search size={16}/>
          <input value={draftFilters.q} maxLength="120" onChange={(event) => changeDraftFilter('q', event.target.value)} placeholder="Search title or message"/>
        </label>
        <label><span>Type</span>
          <select value={draftFilters.type} onChange={(event) => changeDraftFilter('type', event.target.value)}>
            <option value="">All types</option>
            {notificationTypes.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
          </select>
        </label>
        <label><span>Read status</span>
          <select value={draftFilters.read} onChange={(event) => changeDraftFilter('read', event.target.value)}>
            <option value="">All statuses</option><option value="false">Unread</option><option value="true">Read</option>
          </select>
        </label>
        <label><span>Delivery</span>
          <select value={draftFilters.deliveryStatus} onChange={(event) => changeDraftFilter('deliveryStatus', event.target.value)}>
            <option value="">All delivery</option><option value="delivered">Delivered</option>
            <option value="pending">Pending</option><option value="partial">Partial</option>
            <option value="failed">Failed</option><option value="cancelled">Cancelled</option>
          </select>
        </label>
        <label><span>Sender</span><input value={draftFilters.sender} maxLength="100" onChange={(event) => changeDraftFilter('sender', event.target.value)} placeholder="Search sender"/></label>
        <label><span>From</span><input type="date" value={draftFilters.dateFrom} onChange={(event) => changeDraftFilter('dateFrom', event.target.value)}/></label>
        <label><span>To</span><input type="date" value={draftFilters.dateTo} onChange={(event) => changeDraftFilter('dateTo', event.target.value)}/></label>
        <label><span>Sort by</span>
          <select value={`${draftFilters.sortBy}:${draftFilters.sortDirection}`} onChange={(event) => {
            const [sortBy, sortDirection] = event.target.value.split(':');
            setDraftFilters((current) => ({ ...current, sortBy, sortDirection }));
          }}>
            <option value="created_at:desc">Newest first</option><option value="created_at:asc">Oldest first</option>
            <option value="title:asc">Title A–Z</option><option value="delivery_status:asc">Delivery status</option>
          </select>
        </label>
        <button className="button notification-primary-button" type="submit"><Search size={15}/> Search</button>
        <button className="button secondary notification-clear-button" type="button" onClick={clearFilters}>Clear filters</button>
      </form>

      <div className="notification-workspace">
        <section className="notification-table-panel" aria-label={`${activeView === 'campaign' ? 'Campaign' : 'Notification'} management table`}>
          {canManage && <div className="notification-bulk-bar">
            <button type="button" className="button secondary small" onClick={toggleAllCurrentPage} disabled={loading || rows.length === 0}>
              {allCurrentPageSelected ? 'Deselect page' : 'Select page'}
            </button>
            <span>{selected.length} selected</span>
            <div className="notification-bulk-actions">
              <button type="button" disabled={!selectedOnlyNotifications || busy} onClick={() => void bulkRead('read')}><Check size={14}/> Mark read</button>
              <button type="button" disabled={!selectedOnlyNotifications || busy} onClick={() => void bulkRead('unread')}><Mail size={14}/> Mark unread</button>
              <button type="button" disabled={selected.length === 0 || busy} onClick={requestBulkArchive}><Archive size={14}/> Archive selected</button>
            </div>
          </div>}
          <div className="notification-table-wrap">
            <table className="notification-table">
              <thead><tr>
                <th><input type="checkbox" aria-label={`Select all ${activeView === 'campaign' ? 'campaigns' : 'notifications'} on this page`} checked={allCurrentPageSelected} onChange={toggleAllCurrentPage} disabled={!canManage || rows.length === 0}/></th>
                <th>#</th><th>Title &amp; Message</th><th>Type</th><th>Sender / Recipient</th>
                <th>Date &amp; Time</th><th>Delivery</th><th>Read</th><th>Actions</th>
              </tr></thead>
              <tbody>
                {loading
                  ? Array.from({ length: 6 }, (_, index) => <tr key={`loading-${index}`}><td colSpan="9"><span className="notification-row-skeleton"/></td></tr>)
                  : rows.length === 0
                    ? <tr><td className="notification-empty" colSpan="9">{error ? `${activeView === 'campaign' ? 'Campaigns' : 'Notifications'} could not be loaded.` : `No ${activeView === 'campaign' ? 'campaigns' : 'notifications'} match these filters.`}</td></tr>
                    : rows.map((row, index) => (
                      <tr key={row.key} className={!row.is_read ? 'notification-row-unread' : ''}>
                        <td><input
                          type="checkbox"
                          aria-label={`Select ${row.title}`}
                          checked={selectedKeys.has(row.key)}
                          onChange={() => toggleSelected(row)}
                          disabled={!canManage || (row.kind === 'notification' && !row.can_archive)}
                        /></td>
                        <td>{(pagination.page - 1) * pagination.pageSize + index + 1}</td>
                        <td className="notification-title-cell">
                          <strong>{row.title}</strong><small>{row.message}</small>
                          {row.kind === 'campaign' && <span className="notification-recipient-count"><Users size={12}/>{row.recipient_count} recipients</span>}
                        </td>
                        <td>
                          <span className={`notification-type-badge type-${row.notification_type}`}>{readableType(row.notification_type)}</span>
                          {row.kind === 'campaign' && <span className={`notification-active-status ${row.is_active ? 'active' : 'inactive'}`}>{row.is_active ? 'Active' : 'Inactive'}</span>}
                        </td>
                        <td><strong>{row.sender || 'System'}</strong><small>{row.kind === 'campaign' ? readableType(row.recipient) : row.recipient}</small></td>
                        <td>{formatDate(row.created_at)}{row.scheduled_at && row.campaign_status === 'scheduled' && <small className="notification-scheduled"><CalendarDays size={12}/> {formatDate(row.scheduled_at)}</small>}</td>
                        <td><span className={`notification-status delivery-${row.delivery_status}`}>{readableType(row.delivery_status)}</span></td>
                        <td><span className={`notification-status read-${row.is_read ? 'read' : 'unread'}`}>{row.is_read ? 'Read' : 'Unread'}</span></td>
                        <td><div className="notification-row-actions">
                          <button type="button" title="View notification" aria-label={`View ${row.title}`} onClick={() => void openDetails(row)}><Eye size={14}/></button>
                          {canManage && row.kind === 'campaign' && row.can_edit && <button type="button" title="Edit scheduled notification" aria-label={`Edit ${row.title}`} disabled={busy} onClick={() => void openEdit(row)}><Pencil size={14}/></button>}
                          {canManage && row.kind === 'notification' && row.can_archive && <button type="button" title={row.is_read ? 'Mark unread' : 'Mark read'} aria-label={`${row.is_read ? 'Mark unread' : 'Mark read'}: ${row.title}`} disabled={busy} onClick={() => void changeReadStatus(row)}>{row.is_read ? <Mail size={14}/> : <Check size={14}/>}</button>}
                          {canManage && row.kind === 'notification' && row.can_archive && row.delivery_channel === 'email' && row.delivery_status === 'failed' && <button type="button" title="Retry email" aria-label={`Retry ${row.title}`} disabled={busy} onClick={() => void retryDelivery(row)}><RotateCw size={14}/></button>}
                          {canManage && row.can_archive && <button type="button" className="notification-danger-action" title="Archive notification" aria-label={`Archive ${row.title}`} disabled={busy} onClick={() => requestArchive(row)}><Trash2 size={14}/></button>}
                        </div></td>
                      </tr>
                    ))}
              </tbody>
            </table>
          </div>
          <footer className="notification-pagination">
            <label>Rows per page
              <select value={pagination.pageSize} onChange={(event) => {
                setPagination((current) => ({ ...current, page: 1, pageSize: Number(event.target.value) }));
                setSelected([]);
              }}>
                {[10, 20, 50].map((size) => <option value={size} key={size}>{size}</option>)}
              </select>
            </label>
            <span>{pagination.total.toLocaleString()} records · Page {pagination.page} of {pageCount}</span>
            <div className="notification-page-buttons">
              <button type="button" aria-label="Previous page" disabled={loading || pagination.page <= 1} onClick={() => void loadNotifications(pagination.page - 1)}><ChevronLeft size={16}/></button>
              {pageNumbers.map((page) => <button type="button" key={page} className={page === pagination.page ? 'active' : ''} aria-current={page === pagination.page ? 'page' : undefined} onClick={() => void loadNotifications(page)} disabled={loading}>{page}</button>)}
              <button type="button" aria-label="Next page" disabled={loading || pagination.page >= pageCount} onClick={() => void loadNotifications(pagination.page + 1)}><ChevronRight size={16}/></button>
            </div>
          </footer>
        </section>

        <aside className="notification-activity-panel">
          <div className="notification-activity-heading"><div><Activity size={17}/><h2>Recent Activity</h2></div><span>Latest records</span></div>
          {activity.length === 0
            ? <p className="notification-activity-empty">No recent notification activity.</p>
            : <ol className="notification-activity-list">
              {activity.map((item, index) => (
                <li key={`${item.kind}-${item.action}-${item.created_at}-${index}`}>
                  <span className={`notification-activity-icon ${item.notification_type === 'announcement' ? 'announcement' : item.notification_type === 'system' || item.notification_type === 'system_alert' ? 'system' : ''}`}>
                    {item.notification_type === 'announcement' ? <Megaphone size={15}/> : item.notification_type === 'system' || item.notification_type === 'system_alert' ? <CircleAlert size={15}/> : <Bell size={15}/>}
                  </span>
                  <div><strong>{item.action.replaceAll('_', ' ')}</strong><span>{item.title}</span><small>{item.actor} · {formatDate(item.created_at)}</small></div>
                </li>
              ))}
            </ol>}
          <div className="notification-side-note">
            <BellRing size={19}/>
            <strong>Stay informed</strong>
            <p>Monitor delivery, read state, and announcements from one place.</p>
          </div>
        </aside>
      </div>
      </div>

      {modal === 'form' && (
        <Modal
          title={campaignId ? 'Edit Scheduled Notification' : 'Add New Notification'}
          onClose={closeModal}
          className="notification-form-modal"
          footer={(
            <>
              <button className="button secondary" type="button" onClick={closeModal} disabled={busy}>Cancel</button>
              <button className="button notification-primary-button" type="submit" form="notification-campaign-form" disabled={busy}>
                <Send size={15}/>{busy ? 'Saving…' : campaignId ? 'Save Changes' : 'Create Notification'}
              </button>
            </>
          )}
        >
          <form id="notification-campaign-form" className="notification-form" onSubmit={submitCampaign}>
            {errorMessage}
            <label><span>Notification title <b>*</b></span><input required minLength="3" maxLength="180" value={campaignForm.title} onChange={(event) => updateCampaignField('title', event.target.value)} placeholder="e.g. Scheduled maintenance"/></label>
            <label><span>Message <b>*</b></span><textarea required minLength="3" maxLength="5000" rows="4" value={campaignForm.message} onChange={(event) => updateCampaignField('message', event.target.value)} placeholder="Write the message for your recipients."/></label>
            <div className="notification-form-grid">
              <label><span>Notification type</span>
                <select value={campaignForm.notificationType} onChange={(event) => updateCampaignField('notificationType', event.target.value)}>
                  {notificationTypes.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
                </select>
              </label>
              <label><span>Delivery channel</span>
                <select value={campaignForm.channel} onChange={(event) => updateCampaignField('channel', event.target.value)}>
                  {channels.map((channel) => <option value={channel} key={channel}>{channel === 'in_app' ? 'In-app' : 'Email'}</option>)}
                </select>
              </label>
              <label><span>Send to</span>
                <select value={campaignForm.recipientType} onChange={(event) => updateCampaignField('recipientType', event.target.value)}>
                  <option value="all">All active users</option><option value="customers">Customers</option>
                  <option value="providers">Providers</option><option value="administrators">Administrators</option>
                  <option value="selected">Selected users</option>
                </select>
              </label>
              <label><span>Schedule date and time (optional)</span><input type="datetime-local" value={campaignForm.scheduledAt} onChange={(event) => updateCampaignField('scheduledAt', event.target.value)}/></label>
            </div>
            {campaignForm.recipientType === 'selected' && <div className="notification-recipient-picker">
              <label><span>Find active users</span><input value={recipientSearch} onChange={(event) => setRecipientSearch(event.target.value)} placeholder="Search by name or email"/></label>
              <div className="notification-recipient-results">
                {recipients.length === 0 ? <small>No active users found. Search to choose recipients.</small> : recipients.map((recipient) => (
                  <label key={recipient.id}><input
                    type="checkbox"
                    checked={campaignForm.recipientIds.includes(recipient.id)}
                    disabled={!campaignForm.recipientIds.includes(recipient.id) && campaignForm.recipientIds.length >= 100}
                    onChange={() => toggleRecipient(recipient.id)}
                  /><span>{recipient.name}</span></label>
                ))}
              </div>
              <small>{campaignForm.recipientIds.length} selected · select up to 100 users</small>
            </div>}
            <label className="notification-active-toggle"><input type="checkbox" checked={campaignForm.isActive} onChange={(event) => updateCampaignField('isActive', event.target.checked)}/><span>Active</span></label>
            <p className="notification-form-note">Email is offered only when configured. Scheduled campaigns are sent by the server worker; delivery status updates only after provider confirmation.</p>
          </form>
        </Modal>
      )}

      {modal === 'details' && detail && (
        <Modal title={detail.row.kind === 'campaign' ? 'Notification Details & History' : 'Notification Details'} onClose={closeModal} className="notification-details-modal">
          <div className="notification-detail-body">
            <div className="notification-detail-title"><span className="notification-title-icon"><Bell size={19}/></span><div><h3>{detail.row.title}</h3><span>{readableType(detail.row.notification_type)}</span></div></div>
            <p className="notification-detail-message">{detail.row.message}</p>
            <dl className="notification-detail-grid">
              <div><dt>Sender</dt><dd>{detail.row.sender || 'System'}</dd></div>
              <div><dt>Recipient</dt><dd>{detail.row.kind === 'campaign' ? readableType(detail.row.recipient) : detail.row.recipient}</dd></div>
              <div><dt>Created</dt><dd>{formatDate(detail.row.created_at)}</dd></div>
              <div><dt>Delivery</dt><dd>{readableType(detail.row.delivery_status)}</dd></div>
              <div><dt>Read status</dt><dd>{detail.row.is_read ? 'Read' : 'Unread'}</dd></div>
              {detail.row.scheduled_at && <div><dt>Scheduled</dt><dd>{formatDate(detail.row.scheduled_at)}</dd></div>}
            </dl>
            {detail.loading ? <p>Loading delivery history…</p> : detail.data && detail.row.kind === 'campaign' ? <>
              <h3 className="notification-subheading">Delivery summary</h3>
              <p>{detail.data.delivered_count} delivered · {detail.data.failed_count} failed · {detail.data.read_count} read of {detail.data.recipient_ids.length} recipients</p>
              <h3 className="notification-subheading">Delivery history</h3>
              {detail.data.deliveryHistory.length === 0 ? <p>No deliveries have been recorded yet.</p> : <ul className="notification-history-list">
                {detail.data.deliveryHistory.map((entry) => <li key={entry.id}>
                  <strong>{entry.recipient_name || 'Recipient'} · {readableType(entry.delivery_status)}</strong>
                  <span>{formatDate(entry.created_at)} · {entry.delivery_attempts} attempts{entry.read_at ? ` · Read ${formatDate(entry.read_at)}` : ''}</span>
                  {entry.last_delivery_error && <small>{entry.last_delivery_error}</small>}
                </li>)}
              </ul>}
              <h3 className="notification-subheading">Change history</h3>
              {detail.data.history.length === 0 ? <p>No changes recorded.</p> : <ul className="notification-history-list">
                {detail.data.history.map((entry) => <li key={entry.id}><strong>{entry.action.replaceAll('_', ' ')}</strong><span>{entry.actor_name || 'System'} · {formatDate(entry.created_at)}</span></li>)}
              </ul>}
            </> : detail.data ? <>
              <h3 className="notification-subheading">Delivery history</h3>
              {detail.data.history.length === 0 ? <p>No delivery or read actions have been recorded.</p> : <ul className="notification-history-list">
                {detail.data.history.map((entry) => <li key={entry.id}><strong>{entry.action.replaceAll('_', ' ')}</strong><span>{entry.actor_name || 'System'} · {formatDate(entry.created_at)}</span></li>)}
              </ul>}
            </> : <p>History could not be loaded.</p>}
          </div>
          <div className="modal-foot"><button className="button secondary" type="button" onClick={closeModal}>Close</button></div>
        </Modal>
      )}

      {modal === 'confirm-archive' && archiveTarget && (
        <Modal title="Archive notification" onClose={closeModal} className="notification-confirm-modal" footer={(
          <>
            <button className="button secondary" type="button" onClick={closeModal} disabled={busy}>Cancel</button>
            <button className="button notification-danger-button" type="button" onClick={() => void confirmArchive()} disabled={busy}><Archive size={15}/>{busy ? 'Archiving…' : 'Archive'}</button>
          </>
        )}>
          <p>Archive <strong>{archiveTarget.title}</strong>? This hides it from the management list while preserving delivery records and history.</p>
          {errorMessage}
        </Modal>
      )}
    </section>
  );
}
