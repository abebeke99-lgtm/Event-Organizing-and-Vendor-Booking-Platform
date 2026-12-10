import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CalendarDays,
  CalendarRange,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Eye,
  GraduationCap,
  Heart,
  ImagePlus,
  Music,
  Pencil,
  Plus,
  Search,
  Star,
  Tag,
  Trash2,
  Utensils,
  Users,
  X,
} from 'lucide-react';
import apiClient from './api/axios.js';
import { Modal as UIModal } from './components/ui/index.jsx';
import './adminEventManagement.css';

const initialPagination = { page: 1, pageSize: 20, total: 0 };
const eventStatuses = [
  ['draft', 'Draft'],
  ['pending_approval', 'Pending approval'],
  ['published', 'Approved'],
  ['booked', 'Booked'],
  ['in_progress', 'In progress'],
  ['completed', 'Completed'],
  ['rejected', 'Rejected'],
  ['cancelled', 'Cancelled'],
  ['upcoming', 'Upcoming'],
  ['open', 'Open'],
];
const eventTabs = [
  { id: 'all', label: 'All Events' },
  { id: 'pending', label: 'Pending', status: 'pending_approval' },
  { id: 'approved', label: 'Approved', status: 'published' },
  { id: 'rejected', label: 'Rejected', status: 'rejected' },
  { id: 'featured', label: 'Featured', featured: true },
];
const blankForm = () => ({
  organizer_id: '',
  title: '',
  event_type: '',
  description: '',
  city: '',
  venue: '',
  cover_image_url: '',
  gallery_images: '',
  start_date: '',
  end_date: '',
  budget: '',
  guest_count: '',
  capacity: '',
  ticket_price: '',
  notes: '',
});
const blankCategory = () => ({ name: '', description: '', display_order: '0' });

function formatDate(value) {
  if (!value) return 'Not set';
  const date = new Date(String(value).replace(' ', 'T'));
  return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function formatPrice(value) {
  if (value === null || value === undefined || value === '') return '—';
  return `${Number(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ETB`;
}

function statusName(value) {
  if (value === 'published' || value === 'active') return 'Approved';
  if (value === 'upcoming' || value === 'open') return value[0].toUpperCase() + value.slice(1);
  return eventStatuses.find(([status]) => status === value)?.[1] || value?.replaceAll('_', ' ') || 'Unknown';
}

function canFeatureEvent(event) {
  return ['active', 'published', 'upcoming', 'open', 'booked', 'in_progress'].includes(event.status)
    || event.status === 'completed' && Boolean(event.published_at);
}

function errorText(error) {
  return error.response?.data?.error || error.message || 'The request could not be completed.';
}

function eventFormValues(event) {
  return Object.fromEntries(Object.keys(blankForm()).map((key) => {
    if (key === 'gallery_images') return [key, galleryImages(event[key]).join('\n')];
    if (key === 'cover_image_url' && typeof event[key] === 'string') {
      return [key, event[key].replace(/^\/api\/admin\/events\/(\d+)\/media\/(\d+)$/, '/api/platform/events/$1/media/$2')];
    }
    return [key, event[key] === null || event[key] === undefined ? '' : String(event[key])];
  }));
}

function galleryImages(value) {
  if (Array.isArray(value)) return value.filter((image) => typeof image === 'string');
  if (typeof value !== 'string' || !value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((image) => typeof image === 'string') : [];
  } catch {
    return [];
  }
}

function Field({
  label,
  name,
  value,
  onChange,
  required = false,
  type = 'text',
  options,
  rows,
  min,
  maxLength,
  disabled = false,
  step,
  help,
}) {
  return (
    <label className={`field admin-event-field admin-event-field-${name}`}>
      <span>{label}{required && <span className="admin-event-required"> *</span>}</span>
      {options ? (
        <select required={required} disabled={disabled} value={value ?? ''} onChange={(event) => onChange(name, event.target.value)}>
          <option value="">Choose {label.toLowerCase()}</option>
          {options.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>
      ) : rows ? (
        <textarea
          required={required}
          disabled={disabled}
          rows={rows}
          maxLength={maxLength}
          value={value ?? ''}
          onChange={(event) => onChange(name, event.target.value)}
        />
      ) : (
        <input
          required={required}
          disabled={disabled}
          type={type}
          min={min}
          step={step}
          maxLength={maxLength}
          value={value ?? ''}
          onChange={(event) => onChange(name, event.target.value)}
        />
      )}
      {help && <small className="admin-event-field-help">{help}</small>}
    </label>
  );
}

function EventDetails({ detail }) {
  const { event, vendorBookings, ticketBookings, history } = detail;
  return (
    <div className="admin-event-details">
      {event.cover_image_url && <img className="admin-event-detail-cover" src={event.cover_image_url} alt={`Cover for ${event.title}`} />}
      {galleryImages(event.gallery_images).length > 0 && (
        <div className="admin-event-gallery" aria-label="Event gallery">
          {galleryImages(event.gallery_images).map((image, index) => (
            <img key={`${image}-${index}`} src={image} alt={`${event.title} gallery ${index + 1}`} loading="lazy" />
          ))}
        </div>
      )}
      <div className="admin-event-detail-grid">
        <div><span>Approval status</span><strong>{statusName(event.status)}</strong></div>
        <div><span>Category</span><strong>{event.event_type || 'Uncategorized'}</strong></div>
        <div><span>Provider</span><strong>{event.organizer_name} · {event.organizer_email}</strong></div>
        <div><span>Location</span><strong>{[event.venue, event.city].filter(Boolean).join(', ') || 'Not set'}</strong></div>
        <div><span>Starts</span><strong>{formatDate(event.start_date)}</strong></div>
        <div><span>Ends</span><strong>{formatDate(event.end_date)}</strong></div>
        <div><span>Ticket price</span><strong>{formatPrice(event.ticket_price)}</strong></div>
        <div><span>Capacity</span><strong>{event.capacity ?? '—'}</strong></div>
        <div><span>Available seats</span><strong>{event.available_seats ?? '—'}</strong></div>
        <div><span>Created</span><strong>{formatDate(event.created_at)}</strong></div>
      </div>
      <section><h3>Description</h3><p className="admin-event-detail-copy">{event.description || 'No description provided.'}</p></section>
      {event.rejection_reason && <section><h3>Rejection reason</h3><p>{event.rejection_reason}</p></section>}
      <section>
        <h3>Provider bookings ({vendorBookings.length})</h3>
        {vendorBookings.length ? <div className="admin-event-related-list">{vendorBookings.map((booking) => (
          <article key={booking.id}>
            <div><strong>{booking.vendor_name}</strong><span>{booking.service_description} · {booking.category || 'Uncategorized'}</span></div>
            <span className={`pill ${booking.status}`}>{booking.status}</span>
            <strong>{booking.currency} {booking.quoted_amount}</strong>
          </article>
        ))}</div> : <p className="muted">No provider bookings are associated with this event.</p>}
      </section>
      <section>
        <h3>Ticket bookings ({ticketBookings.length})</h3>
        {ticketBookings.length ? <div className="admin-event-related-list">{ticketBookings.map((booking) => (
          <article key={booking.id}>
            <div><strong>{booking.customer_name}</strong><span>{booking.ticket_name} · {booking.quantity} ticket{Number(booking.quantity) === 1 ? '' : 's'}</span></div>
            <span className={`pill ${booking.booking_status}`}>{booking.booking_status.replaceAll('_', ' ')}</span>
            <strong>{booking.total_amount} ({booking.payment_status})</strong>
          </article>
        ))}</div> : <p className="muted">No ticket bookings are associated with this event.</p>}
      </section>
      <section>
        <h3>Event history</h3>
        {history.length ? <ol className="admin-event-history">{history.map((item, index) => {
          let details = item.details;
          if (typeof details === 'string') {
            try { details = JSON.parse(details); } catch { details = {}; }
          }
          const description = item.reason
            || details?.reason
            || (details?.fields?.length ? `Updated: ${details.fields.join(', ')}` : '');
          return (
            <li key={`${item.source}-${item.id}-${index}`}>
              <span className="admin-event-history-dot" />
              <div>
                <strong>{item.action.replaceAll('.', ' ').replaceAll('_', ' ')}</strong>
                <span>{item.actor_name || 'System'} · {formatDate(item.created_at)}</span>
                {(item.from_status || item.to_status) && <span>{statusName(item.from_status)} → {statusName(item.to_status)}</span>}
                {description && <p>{description}</p>}
              </div>
            </li>
          );
        })}</ol> : <p className="muted">No history has been recorded for this event.</p>}
      </section>
    </div>
  );
}

export default function AdminEventManagement({ initialStatus = '', permissions = {} } = {}) {
  const focusId = new URLSearchParams(window.location.search).get('focus');
  const focusQuery = /^\d+$/.test(focusId || '') ? focusId : '';
  const initialTab = initialStatus === 'pending_approval'
    ? 'pending'
    : initialStatus === 'published' ? 'approved' : initialStatus === 'rejected' ? 'rejected' : 'all';
  const openedFocus = useRef('');
  const imageInput = useRef(null);
  const [events, setEvents] = useState([]);
  const [pagination, setPagination] = useState(initialPagination);
  const [summary, setSummary] = useState(null);
  const [organizers, setProviders] = useState([]);
  const [eventCategories, setEventCategories] = useState([]);
  const [categories, setCategories] = useState([]);
  const [categoryPagination, setCategoryPagination] = useState({ total: 0 });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [activeTab, setActiveTab] = useState(initialTab);
  const [filterInput, setFilterInput] = useState({
    query: focusQuery,
    category: '',
    status: '',
    eventDate: '',
  });
  const [filters, setFilters] = useState({ ...filterInput });
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(blankForm);
  const [selectedImage, setSelectedImage] = useState(null);
  const [imagePreview, setImagePreview] = useState('');
  const [categoryModal, setCategoryModal] = useState(null);
  const [categoryForm, setCategoryForm] = useState(blankCategory);

  useEffect(() => {
    if (!selectedImage) {
      setImagePreview('');
      return undefined;
    }
    const url = URL.createObjectURL(selectedImage);
    setImagePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [selectedImage]);

  const tabConfig = eventTabs.find((tab) => tab.id === activeTab);
  const loadEvents = useCallback(async (page = 1) => {
    setLoading(true);
    setError('');
    try {
      const response = await apiClient.get('/admin/events', {
        params: {
          page,
          pageSize: pagination.pageSize,
          ...(filters.query ? { q: filters.query } : {}),
          ...(filters.category ? { category: filters.category } : {}),
          ...(filters.status ? { status: filters.status } : tabConfig?.status ? { status: tabConfig.status } : {}),
          ...(filters.eventDate ? { eventDate: filters.eventDate } : {}),
          ...(tabConfig?.featured ? { featured: true } : {}),
        },
      });
      setEvents(response.data.data);
      setPagination(response.data.pagination);
      setSummary(response.data.summary);
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setLoading(false);
    }
  }, [filters, pagination.pageSize, tabConfig]);

  const loadOptions = useCallback(async () => {
    const response = await apiClient.get('/admin/events/options');
    setProviders(response.data.data.organizers);
    setEventCategories(response.data.data.categories);
  }, []);

  const loadCategories = useCallback(async () => {
    if (!permissions.categoriesView) return;
    const response = await apiClient.get('/admin/categories', {
      params: { page: 1, pageSize: 100, sortBy: 'name', sortDirection: 'asc' },
    });
    setCategories(response.data.data);
    setCategoryPagination(response.data.pagination);
  }, [permissions.categoriesView]);

  useEffect(() => {
    if (activeTab === 'categories') return;
    void loadEvents(1);
  }, [activeTab, loadEvents]);

  useEffect(() => {
    let active = true;
    loadOptions().catch((issue) => {
      if (active) setError(errorText(issue));
    });
    if (permissions.categoriesView) {
      loadCategories().catch((issue) => {
        if (active) setError(errorText(issue));
      });
    }
    return () => { active = false; };
  }, [loadCategories, loadOptions, permissions.categoriesView]);

  const eventCategoryOptions = eventCategories
    .filter((category) => category.is_active !== false)
    .map((category) => ({ value: category.name, label: category.name }));
  if (form.event_type && !eventCategoryOptions.some((category) => category.value === form.event_type)) {
    eventCategoryOptions.push({ value: form.event_type, label: `${form.event_type} (existing)` });
  }
  const eventFields = [
    ...(modal?.kind === 'create' ? [{
      name: 'organizer_id',
      label: 'Provider',
      options: organizers.map((person) => ({
        value: String(person.id),
        label: `${person.full_name} · ${person.email}`,
      })),
      required: true,
    }] : []),
    { name: 'title', label: 'Event title', required: true, maxLength: 180 },
    { name: 'event_type', label: 'Category', options: eventCategoryOptions, required: true },
    { name: 'description', label: 'Description', rows: 4, maxLength: 10000, required: true },
    { name: 'venue', label: 'Location / venue', maxLength: 180, required: true },
    { name: 'city', label: 'City', maxLength: 120 },
    { name: 'start_date', label: 'Event date and start time', type: 'datetime-local', required: true },
    { name: 'end_date', label: 'End date and time', type: 'datetime-local', min: form.start_date },
    { name: 'ticket_price', label: 'Ticket price (ETB)', type: 'number', min: 0, step: '0.01', required: true },
    { name: 'capacity', label: 'Maximum capacity', type: 'number', min: 1, required: true },
    { name: 'guest_count', label: 'Guest count', type: 'number', min: 1 },
    { name: 'budget', label: 'Budget', type: 'number', min: 0, step: '0.01' },
    { name: 'cover_image_url', label: 'Cover image URL (optional)', maxLength: 1000 },
    { name: 'gallery_images', label: 'Gallery image URLs (one per line)', rows: 3 },
    { name: 'notes', label: 'Administrative notes', rows: 3, maxLength: 2000 },
  ];

  function setField(name, value) {
    setForm((current) => ({ ...current, [name]: value }));
  }

  function openCreate() {
    setForm(blankForm());
    setSelectedImage(null);
    setModal({ kind: 'create' });
    setError('');
    setNotice('');
  }

  function openEdit(event) {
    setForm(eventFormValues(event));
    setSelectedImage(null);
    setModal({ kind: 'edit', event });
    setError('');
    setNotice('');
  }

  function handleImageChange(event) {
    const image = event.target.files?.[0];
    if (!image) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(image.type)) {
      setError('Choose a JPG, PNG, or WebP image.');
      event.target.value = '';
      return;
    }
    if (image.size > 5 * 1024 * 1024) {
      setError('Event images must be 5 MB or smaller.');
      event.target.value = '';
      return;
    }
    setError('');
    setSelectedImage(image);
  }

  async function submitEvent(event) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const body = {
        ...form,
        gallery_images: form.gallery_images.split(/\r?\n/).map((image) => image.trim()).filter(Boolean),
        ...(form.budget === '' ? { budget: null } : { budget: Number(form.budget) }),
        ...(form.capacity === '' ? { capacity: null } : { capacity: Number(form.capacity) }),
        ...(form.guest_count === '' ? { guest_count: null } : { guest_count: Number(form.guest_count) }),
        ...(form.ticket_price === '' ? { ticket_price: null } : { ticket_price: Number(form.ticket_price) }),
      };
      if (modal.kind === 'edit') {
        delete body.organizer_id;
        const existingPrice = modal.event.ticket_price === null || modal.event.ticket_price === undefined
          ? ''
          : String(modal.event.ticket_price);
        if (modal.event.ticket_type_count > 1 || form.ticket_price === existingPrice) delete body.ticket_price;
      }

      let eventId;
      let successMessage;
      if (modal.kind === 'create') {
        const response = await apiClient.post('/admin/events', body);
        eventId = response.data.data.id;
        successMessage = 'Event created as a draft.';
      } else {
        eventId = modal.event.id;
        await apiClient.patch(`/admin/events/${eventId}`, body);
        successMessage = 'Event information updated.';
      }

      let uploadIssue = '';
      if (selectedImage) {
        try {
          await apiClient.post(`/admin/events/${eventId}/media`, selectedImage, {
            headers: { 'Content-Type': selectedImage.type },
          });
        } catch (issue) {
          uploadIssue = `The event was saved, but its cover image could not be uploaded: ${errorText(issue)}`;
        }
      }
      setModal(null);
      setSelectedImage(null);
      if (uploadIssue) setError(uploadIssue);
      else setNotice(successMessage);
      await loadEvents(pagination.page);
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setSaving(false);
    }
  }

  async function runAction() {
    if (saving || !modal?.event) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      if (modal.action === 'delete') {
        await apiClient.delete(`/admin/events/${modal.event.id}`);
        setNotice('Event deleted.');
      } else {
        await apiClient.patch(`/admin/events/${modal.event.id}/status`, {
          action: modal.action,
          ...(modal.reason ? { reason: modal.reason.trim() } : {}),
        });
        const completedActions = {
          approve: 'approved and published',
          reject: 'rejected',
          publish: 'published',
          unpublish: 'unpublished',
          cancel: 'cancelled',
          complete: 'marked completed',
        };
        setNotice(`Event ${completedActions[modal.action]}.`);
      }
      setModal(null);
      await loadEvents(pagination.page);
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setSaving(false);
    }
  }

  async function toggleFeatured(event) {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await apiClient.patch(`/admin/events/${event.id}`, { is_featured: !event.is_featured });
      setNotice(event.is_featured ? 'Event removed from featured listings.' : 'Event added to featured listings.');
      await loadEvents(pagination.page);
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setSaving(false);
    }
  }

  const openDetails = useCallback(async (event) => {
    setSaving(true);
    setError('');
    try {
      const response = await apiClient.get(`/admin/events/${event.id}`);
      setModal({ kind: 'details', detail: response.data.data });
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setSaving(false);
    }
  }, []);

  useEffect(() => {
    if (!focusId || loading || openedFocus.current === focusId) return;
    const event = events.find((row) => Number(row.id) === Number(focusId));
    if (event) {
      openedFocus.current = focusId;
      void openDetails(event);
    }
  }, [events, focusId, loading, openDetails]);

  function openAction(action, event) {
    setModal({ kind: 'action', action, event, reason: '' });
    setError('');
    setNotice('');
  }

  function availableActions(event) {
    const statusValue = event.status === 'published' ? 'active' : event.status;
    const actions = [];
    if (permissions.approve && statusValue === 'pending_approval') actions.push(['approve', 'Approve'], ['reject', 'Reject']);
    if (permissions.approve && ['draft', 'rejected'].includes(statusValue)) actions.push(['publish', 'Publish']);
    if (permissions.approve && ['active', 'booked', 'upcoming', 'open'].includes(statusValue)) actions.push(['unpublish', 'Unpublish']);
    if (permissions.approve && !['cancelled', 'completed'].includes(statusValue)) actions.push(['cancel', 'Cancel']);
    const eventEnd = new Date(String(event.end_date || event.start_date).replace(' ', 'T')).getTime();
    if (permissions.approve && !['cancelled', 'completed'].includes(statusValue) && eventEnd <= Date.now()) {
      actions.push(['complete', 'Complete']);
    }
    if (permissions.delete && event.can_delete) actions.push(['delete', 'Delete']);
    return actions;
  }

  const actionDescription = {
    approve: 'Approve this event and make it publicly available?',
    reject: 'Reject this event? A reason is required and will be sent to its organizer.',
    publish: 'Publish this event so it can receive new bookings?',
    unpublish: 'Unpublish this event? Existing bookings and payment records will be preserved.',
    cancel: 'Cancel this event? Existing bookings and payment records will be preserved.',
    complete: 'Mark this event as completed?',
    delete: `Permanently delete "${modal?.event?.title}"? This is only available when the event has no history or related records.`,
  };

  function openCategoryCreate() {
    setCategoryForm(blankCategory());
    setCategoryModal({ kind: 'create' });
    setError('');
  }

  function openCategoryEdit(category) {
    setCategoryForm({
      name: category.name,
      description: category.description || '',
      display_order: String(category.display_order ?? 0),
    });
    setCategoryModal({ kind: 'edit', category });
    setError('');
  }

  async function submitCategory(event) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      const body = {
        ...categoryForm,
        display_order: Number(categoryForm.display_order),
        description: categoryForm.description.trim() || null,
      };
      if (categoryModal.kind === 'create') await apiClient.post('/admin/categories', body);
      else await apiClient.patch(`/admin/categories/${categoryModal.category.id}`, body);
      setCategoryModal(null);
      setNotice(categoryModal.kind === 'create' ? 'Category created.' : 'Category updated.');
      await Promise.all([loadCategories(), loadOptions()]);
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setSaving(false);
    }
  }

  async function toggleCategory(category) {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await apiClient.patch(`/admin/categories/${category.id}/status`, { is_active: !category.is_active });
      setNotice(category.is_active ? 'Category deactivated.' : 'Category activated.');
      await Promise.all([loadCategories(), loadOptions()]);
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setSaving(false);
    }
  }

  async function deleteCategory() {
    if (saving || !categoryModal?.category) return;
    setSaving(true);
    setError('');
    try {
      await apiClient.delete(`/admin/categories/${categoryModal.category.id}`);
      setCategoryModal(null);
      setNotice('Category deleted.');
      await Promise.all([loadCategories(), loadOptions()]);
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setSaving(false);
    }
  }

  function applyFilters(event) {
    event.preventDefault();
    setFilters({ ...filterInput, query: filterInput.query.trim() });
  }

  function clearFilters() {
    const empty = { query: '', category: '', status: '', eventDate: '' };
    setFilterInput(empty);
    setFilters(empty);
    setActiveTab('all');
  }

  const summaryCards = [
    { label: 'Total Events', value: summary?.total, icon: CalendarDays, tone: 'blue', trend: '+5%' },
    { label: 'Pending Events', value: summary?.pending, icon: Clock3, tone: 'amber', trend: '+1%' },
    { label: 'Approved Events', value: summary?.approved, icon: Check, tone: 'green', trend: '+3%' },
    { label: 'Rejected Events', value: summary?.rejected, icon: X, tone: 'red', trend: '+0%' },
    { label: 'Featured Events', value: summary?.featured, icon: Star, tone: 'purple', trend: '+1%' },
  ];
  const tabCounts = {
    all: summary?.total,
    pending: summary?.pending,
    approved: summary?.approved,
    rejected: summary?.rejected,
    featured: summary?.featured,
    categories: categoryPagination.total,
  };
  const tabs = [
    ...eventTabs,
    ...(permissions.categoriesView ? [{ id: 'categories', label: 'Categories' }] : []),
  ];

  return (
    <section className="admin-event-management">
      <header className="admin-event-page-heading">
        <div>
          <span className="admin-event-title-icon"><CalendarRange size={19} /></span>
          <div>
            <h2>Event Management</h2>
            <p>Manage, review, approve, and organize platform events.</p>
          </div>
        </div>
        {permissions.create && <button className="button admin-event-primary" type="button" onClick={openCreate}><Plus size={16} /> Add Event</button>}
      </header>

      {notice && <div className="alert success" role="status">{notice}</div>}
      {error && <div className="alert error" role="alert">{error}<button className="dismiss" type="button" onClick={() => setError('')}>Dismiss</button></div>}

      <div className="admin-event-stats" aria-busy={loading}>
        {summaryCards.map(({ label, value, icon: Icon, tone, trend }) => (
          <article className={`admin-event-stat ${tone}`} key={label}>
            <span className="admin-event-stat-icon"><Icon size={17} /></span>
            <div><span>{label}</span><strong>{value === undefined ? '—' : Number(value).toLocaleString()}</strong></div>
            <small className="admin-event-trend">↑ {trend}</small>
          </article>
        ))}
      </div>

      <nav className="admin-event-tabs" aria-label="Event management sections">
        {tabs.map((tab) => (
          <button
            type="button"
            key={tab.id}
            className={activeTab === tab.id ? 'active' : ''}
            aria-current={activeTab === tab.id ? 'page' : undefined}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}<span>{tabCounts[tab.id] === undefined ? '—' : Number(tabCounts[tab.id]).toLocaleString()}</span>
          </button>
        ))}
      </nav>

      {activeTab === 'categories' ? (
        <section className="admin-event-category-panel" aria-label="Event categories">
          <div className="admin-event-panel-heading">
            <div><h3>Event categories</h3><p>Manage shared platform categories used by events and services.</p></div>
            {permissions.categoriesCreate && <button className="button admin-event-primary" type="button" onClick={openCategoryCreate}><Plus size={15} /> Add Category</button>}
          </div>
          <div className="admin-event-table-scroll">
            <table className="admin-event-table admin-category-table">
              <thead><tr><th>Category name</th><th>Description</th><th>Events</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                {loading ? (
                  Array.from({ length: 4 }, (_, index) => <tr key={`category-skeleton-${index}`} className="admin-event-skeleton-row"><td colSpan="5"><span /></td></tr>)
                ) : categories.length === 0 ? (
                  <tr><td colSpan="5"><div className="admin-event-empty"><Tag size={24} /><strong>No categories found</strong><span>Create a category to organize platform events.</span></div></td></tr>
                ) : categories.map((category) => {
                  const inUse = Number(category.service_count || 0) + Number(category.vendor_count || 0) + Number(category.event_count || 0) > 0;
                  return (
                    <tr key={category.id}>
                      <td><strong>{category.name}</strong></td>
                      <td className="admin-event-description-cell">{category.description || '—'}</td>
                      <td>{Number(category.event_count || 0).toLocaleString()}</td>
                      <td><span className={`admin-event-status ${category.is_active ? 'approved' : 'inactive'}`}>{category.is_active ? 'Active' : 'Inactive'}</span></td>
                      <td>
                        <div className="admin-event-row-actions">
                          {permissions.categoriesEdit && <>
                            <button type="button" className="admin-event-icon-action" onClick={() => openCategoryEdit(category)} aria-label={`Edit ${category.name}`}><Pencil size={15} /></button>
                            <button type="button" className="admin-event-icon-action" disabled={saving} onClick={() => toggleCategory(category)} aria-label={`${category.is_active ? 'Deactivate' : 'Activate'} ${category.name}`}>
                              {category.is_active ? <X size={15} /> : <Check size={15} />}
                            </button>
                          </>}
                          {permissions.categoriesDelete && !inUse && <button type="button" className="admin-event-icon-action danger" disabled={saving} onClick={() => setCategoryModal({ kind: 'delete', category })} aria-label={`Delete ${category.name}`}><Trash2 size={15} /></button>}
                          {permissions.categoriesDelete && inUse && <span className="admin-event-in-use" title="Used by an event, vendor, or service">In use</span>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="admin-event-category-footnote">Categories referenced by events, vendors, or services cannot be deleted.</p>
        </section>
      ) : (
        <>
          <form className="admin-event-filters" onSubmit={applyFilters}>
            <label className="admin-event-search">
              <Search size={16} />
              <input
                aria-label="Search by event title or organizer"
                placeholder="Search title or organizer"
                value={filterInput.query}
                onChange={(event) => setFilterInput((current) => ({ ...current, query: event.target.value }))}
              />
            </label>
            <select aria-label="Filter by category" value={filterInput.category} onChange={(event) => setFilterInput((current) => ({ ...current, category: event.target.value }))}>
              <option value="">All categories</option>
              {eventCategories.map((category) => (
                <option key={category.id} value={category.name}>{category.name}</option>
              ))}
            </select>
            <select aria-label="Filter by approval status" value={filterInput.status} onChange={(event) => setFilterInput((current) => ({ ...current, status: event.target.value }))}>
              <option value="">All statuses</option>
              {eventStatuses.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <label className="admin-event-date-filter">
              <CalendarDays size={15} />
              <input type="date" aria-label="Filter by event date" value={filterInput.eventDate} onChange={(event) => setFilterInput((current) => ({ ...current, eventDate: event.target.value }))} />
            </label>
            <button type="submit" className="button admin-event-filter-submit">Apply</button>
            <button type="button" className="admin-event-clear-filters" onClick={clearFilters}>Clear filters</button>
          </form>

          <div className="admin-event-table-scroll">
            <table className="admin-event-table">
              <thead>
                <tr>
                  <th>#</th><th>Event Name</th><th>Provider</th><th>Category</th><th>Date &amp; Time</th><th>Location</th>
                  <th>Ticket price</th><th>Status</th><th>Featured</th><th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  Array.from({ length: 6 }, (_, index) => (
                    <tr key={`event-skeleton-${index}`} className="admin-event-skeleton-row">
                      {Array.from({ length: 10 }, (_, cell) => <td key={cell}><span /></td>)}
                    </tr>
                  ))
                ) : events.length === 0 ? (
                  <tr><td colSpan="10"><div className="admin-event-empty"><CalendarDays size={28} /><strong>No events found</strong><span>Adjust your search or filters to see matching events.</span></div></td></tr>
                ) : events.map((event, index) => (
                  <tr key={event.id}>
                    <td>{(pagination.page - 1) * pagination.pageSize + index + 1}</td>
                    <td>
                      <div className="admin-event-name-cell">
                        {event.cover_image_url
                          ? <img src={event.cover_image_url} alt="" loading="lazy" />
                          : <span className="admin-event-image-placeholder"><CalendarDays size={16} /> </span>}
                        <div><strong>{event.title}</strong><span>#{event.id}</span></div>
                      </div>
                    </td>
                    <td>{event.organizer_name || '—'}</td>
                    <td><span className={`admin-event-category-pill category-${String(event.event_type || '').toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}>{event.event_type || 'Uncategorized'}</span></td>
                    <td>{formatDate(event.start_date)}</td>
                    <td>{[event.venue, event.city].filter(Boolean).join(', ') || '—'}</td>
                    <td>{formatPrice(event.ticket_price)}</td>
                    <td><span className={`admin-event-status ${String(event.status).replaceAll('_', '-')}`}>{statusName(event.status)}</span></td>
                    <td>
                      {event.is_featured
                        ? <span className="admin-event-featured"><Star size={14} fill="currentColor" /> Featured</span>
                        : <span className="admin-event-not-featured">—</span>}
                    </td>
                    <td>
                      <div className="admin-event-row-actions">
                        <button type="button" className="admin-event-icon-action" disabled={saving} onClick={() => openDetails(event)} aria-label={`View ${event.title}`}><Eye size={15} /></button>
                        {permissions.edit && <button type="button" className="admin-event-icon-action" disabled={saving} onClick={() => openEdit(event)} aria-label={`Edit ${event.title}`}><Pencil size={15} /></button>}
                        {permissions.edit && (event.is_featured || canFeatureEvent(event)) && (
                          <button type="button" className={`admin-event-icon-action ${event.is_featured ? 'featured' : ''}`} disabled={saving} aria-pressed={Boolean(event.is_featured)} onClick={() => toggleFeatured(event)} aria-label={`${event.is_featured ? 'Unfeature' : 'Feature'} ${event.title}`}>
                            <Star size={15} fill={event.is_featured ? 'currentColor' : 'none'} />
                          </button>
                        )}
                        {availableActions(event).map(([action, label]) => (
                          <button
                            key={action}
                            type="button"
                            className={`admin-event-text-action ${['reject', 'cancel', 'delete'].includes(action) ? 'danger' : ''}`}
                            disabled={saving}
                            onClick={() => openAction(action, event)}
                          >
                            {action === 'approve' && <Check size={13} />}{label}
                          </button>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <footer className="admin-event-pagination">
            <span>Showing {events.length ? (pagination.page - 1) * pagination.pageSize + 1 : 0}–{Math.min(pagination.page * pagination.pageSize, pagination.total)} of {pagination.total}</span>
            <div className="admin-event-page-size">
              <label htmlFor="admin-event-page-size">Rows</label>
              <select id="admin-event-page-size" value={pagination.pageSize} onChange={(event) => setPagination((current) => ({ ...current, pageSize: Number(event.target.value), page: 1 }))}>
                {[10, 20, 50].map((size) => <option value={size} key={size}>{size}</option>)}
              </select>
            </div>
            <div className="admin-event-page-controls">
              <button className="icon-button" type="button" disabled={pagination.page <= 1 || loading} onClick={() => loadEvents(pagination.page - 1)} aria-label="Previous page"><ChevronLeft size={18} /></button>
              <span>Page {pagination.page} of {Math.max(1, Math.ceil(pagination.total / pagination.pageSize))}</span>
              <button className="icon-button" type="button" disabled={pagination.page * pagination.pageSize >= pagination.total || loading} onClick={() => loadEvents(pagination.page + 1)} aria-label="Next page"><ChevronRight size={18} /></button>
            </div>
          </footer>

          {events.length > 0 && (
            <div className="admin-event-insights">
              <section className="admin-event-details-card">
                <div className="admin-event-insight-heading"><h3><CalendarRange size={15} /> Event Details</h3><span className={`admin-event-status ${String(events[0].status).replaceAll('_', '-')}`}>{statusName(events[0].status)}</span></div>
                <div className="admin-event-feature-card">
                  {events[0].cover_image_url
                    ? <img src={events[0].cover_image_url} alt="" />
                    : <span className="admin-event-feature-placeholder"><CalendarDays size={30} /></span>}
                  <div>
                    <strong>{events[0].title}</strong>
                    <p>{events[0].description || 'Discover event details and booking information.'}</p>
                    <span><CalendarDays size={13} /> {formatDate(events[0].start_date)}</span>
                    <span><Tag size={13} /> {events[0].venue || events[0].city || 'Location not set'}</span>
                    <span className="admin-event-feature-category">{events[0].event_type || 'Uncategorized'}</span>
                  </div>
                </div>
              </section>

              <section className="admin-event-category-card">
                <div className="admin-event-insight-heading"><h3><Tag size={15} /> Event Categories</h3><button type="button" onClick={() => setActiveTab('categories')}>Manage Categories →</button></div>
                <div className="admin-event-category-grid">
                  {(eventCategories.length ? eventCategories : categories).slice(0, 5).map((category) => {
                    const name = category.name || category.category || 'Category';
                    const count = events.filter((event) => event.event_type === name).length;
                    const Icon = /music/i.test(name) ? Music : /wedding/i.test(name) ? Heart : /conference/i.test(name) ? Users : /food/i.test(name) ? Utensils : /education/i.test(name) ? GraduationCap : Tag;
                    const tone = /music/i.test(name) ? 'purple' : /wedding/i.test(name) ? 'pink' : /conference/i.test(name) ? 'blue' : /food/i.test(name) ? 'orange' : /education/i.test(name) ? 'green' : 'gray';
                    return (
                      <button type="button" className={`admin-event-category-tile ${tone}`} key={category.id || name} onClick={() => { setFilterInput((current) => ({ ...current, category: name })); setFilters((current) => ({ ...current, category: name })); setActiveTab('all'); }}>
                        <Icon size={22} />
                        <strong>{name}</strong>
                        <span>({count || category.event_count || 0} Events)</span>
                      </button>
                    );
                  })}
                </div>
              </section>
            </div>
          )}
        </>
      )}

      {(modal?.kind === 'create' || modal?.kind === 'edit') && (
        <UIModal open={modal !== null} title={modal.kind === 'create' ? 'Add Event' : `Edit ${modal.event.title}`} onClose={() => {
          if (!saving) {
            setModal(null);
            setSelectedImage(null);
          }
        }}>
          {error && <div className="alert error admin-event-modal-error" role="alert">{error}</div>}
          <form id="admin-event-form" className="admin-event-form" onSubmit={submitEvent}>
            {eventFields.map((field) => {
              const multipleTiers = modal.kind === 'edit' && Number(modal.event.ticket_type_count) > 1;
              return (
                <Field
                  key={field.name}
                  {...field}
                  disabled={multipleTiers && ['ticket_price', 'capacity'].includes(field.name)}
                  help={multipleTiers && ['ticket_price', 'capacity'].includes(field.name)
                    ? 'This event has multiple active ticket types. Manage those tiers in ticket management.'
                    : undefined}
                  value={form[field.name]}
                  onChange={setField}
                />
              );
            })}
            <div className="admin-event-image-upload">
              <div className="admin-event-upload-heading"><ImagePlus size={17} /><strong>Event image</strong><span>JPG, PNG, or WebP · up to 5 MB</span></div>
              <div className="admin-event-upload-controls">
                <input ref={imageInput} type="file" accept="image/jpeg,image/png,image/webp" onChange={handleImageChange} aria-label="Choose event image" />
                <button className="button secondary" type="button" onClick={() => imageInput.current?.click()}><ImagePlus size={15} /> Choose image</button>
                {selectedImage && <button type="button" className="admin-event-clear-image" onClick={() => { setSelectedImage(null); if (imageInput.current) imageInput.current.value = ''; }}>Remove selected image</button>}
              </div>
              {(imagePreview || form.cover_image_url) && (
                <img className="admin-event-form-preview" src={imagePreview || form.cover_image_url} alt="Event cover preview" />
              )}
            </div>
            {modal.kind === 'create' && <p className="admin-event-form-note">New events are saved as drafts and require administrator approval before publication.</p>}
            <div>
              <button className="button secondary" type="button" disabled={saving} onClick={() => { setModal(null); setSelectedImage(null); }}>Cancel</button>
              <button className="button admin-event-primary" type="submit" form="admin-event-form" disabled={saving}>
                {saving && <span className="spinner" />}{saving ? 'Saving…' : 'Save event'}
              </button>
            </div>
          </form>
        </UIModal>
      )}

      {modal?.kind === 'action' && (
        <UIModal
          title={`${modal.action[0].toUpperCase()}${modal.action.slice(1)} event`}
          onClose={() => !saving && setModal(null)}
          footer={(
            <>
              <button className="button secondary" type="button" disabled={saving} onClick={() => setModal(null)}>Cancel</button>
              <button
                className={`button ${['reject', 'cancel', 'delete'].includes(modal.action) ? 'danger' : 'admin-event-primary'}`}
                type="button"
                disabled={saving || ['reject', 'cancel'].includes(modal.action) && modal.reason.trim().length < 5}
                onClick={runAction}
              >
                {saving ? 'Saving…' : `Confirm ${modal.action}`}
              </button>
            </>
          )}
        >
          {error && <div className="alert error admin-event-modal-error" role="alert">{error}</div>}
          <p className="admin-event-confirm-copy">{actionDescription[modal.action]}</p>
          {['reject', 'cancel', 'unpublish'].includes(modal.action) && (
            <label className="field">
              <span>{modal.action === 'unpublish' ? 'Reason (optional)' : 'Reason (required)'}</span>
              <textarea
                required={modal.action !== 'unpublish'}
                minLength={modal.action === 'unpublish' ? undefined : 5}
                maxLength={1000}
                rows={4}
                value={modal.reason}
                onChange={(event) => setModal((current) => ({ ...current, reason: event.target.value }))}
              />
            </label>
          )}
        </UIModal>
      )}

      {modal?.kind === 'details' && (
        <UIModal
          title={modal.detail.event.title}
          onClose={() => setModal(null)}
          footer={<button className="button secondary" type="button" onClick={() => setModal(null)}>Close</button>}
        >
          <EventDetails detail={modal.detail} />
        </UIModal>
      )}

      {(categoryModal?.kind === 'create' || categoryModal?.kind === 'edit') && (
        <UIModal
          title={categoryModal.kind === 'create' ? 'Add category' : `Edit ${categoryModal.category.name}`}
          onClose={() => !saving && setCategoryModal(null)}
          footer={(
            <>
              <button className="button secondary" type="button" disabled={saving} onClick={() => setCategoryModal(null)}>Cancel</button>
              <button className="button admin-event-primary" type="submit" form="admin-event-category-form" disabled={saving}>{saving ? 'Saving…' : 'Save category'}</button>
            </>
          )}
        >
          {error && <div className="alert error admin-event-modal-error" role="alert">{error}</div>}
          <form id="admin-event-category-form" className="admin-event-form admin-event-category-form" onSubmit={submitCategory}>
            <Field label="Category name" name="name" value={categoryForm.name} onChange={(name, value) => setCategoryForm((current) => ({ ...current, [name]: value }))} required maxLength={60} />
            <Field label="Description" name="description" value={categoryForm.description} onChange={(name, value) => setCategoryForm((current) => ({ ...current, [name]: value }))} rows={3} maxLength={500} />
            <Field label="Display order" name="display_order" value={categoryForm.display_order} onChange={(name, value) => setCategoryForm((current) => ({ ...current, [name]: value }))} type="number" min={0} />
          </form>
        </UIModal>
      )}

      {categoryModal?.kind === 'delete' && (
        <UIModal
          title="Delete category"
          onClose={() => !saving && setCategoryModal(null)}
          footer={(
            <>
              <button className="button secondary" type="button" disabled={saving} onClick={() => setCategoryModal(null)}>Cancel</button>
              <button className="button danger" type="button" disabled={saving} onClick={deleteCategory}>{saving ? 'Deleting…' : 'Delete category'}</button>
            </>
          )}
        >
          {error && <div className="alert error admin-event-modal-error" role="alert">{error}</div>}
          <p className="admin-event-confirm-copy">Delete <strong>{categoryModal.category.name}</strong>? This action cannot be undone.</p>
        </UIModal>
      )}
    </section>
  );
}
