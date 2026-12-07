import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ArrowUp, CalendarDays, Check, ChevronDown, Copy, Eye, ImagePlus, MapPin, Pencil, Plus, Search, Users, WalletCards, X } from 'lucide-react';
import './providerEventManagement.css';

const TABS = [
  ['upcoming', 'Upcoming'],
  ['ongoing', 'Ongoing'],
  ['completed', 'Completed'],
  ['drafts', 'Drafts'],
  ['cancelled', 'Cancelled'],
];
const STEPS = ['Basic info', 'Date, time and location', 'Capacity and pricing', 'Images', 'Review and publish'];
const EMPTY_FORM = {
  title: '',
  type: '',
  description: '',
  startDate: '',
  endDate: '',
  city: '',
  venue: '',
  capacity: '',
  guestCount: '',
  ticketPrice: '',
  currency: 'ETB',
  coverImageUrl: '',
  galleryImages: [],
};

function messageFrom(error, fallback) {
  return error?.response?.data?.error || error?.response?.data?.message || error?.message || fallback;
}

function dateLabel(value) {
  if (!value) return 'Date not set';
  const date = new Date(String(value).replace(' ', 'T'));
  return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function dateInput(value) {
  if (!value) return '';
  const date = new Date(String(value).replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return '';
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function money(value, currency = 'ETB') {
  try {
    return new Intl.NumberFormat('en-ET', { style: 'currency', currency, maximumFractionDigits: 2 }).format(Number(value || 0));
  } catch {
    return `${currency} ${Number(value || 0).toLocaleString()}`;
  }
}

function providerImagePreview(url) {
  return String(url || '').replace(
    /^\/api\/platform\/events\/(\d+)\/media\/(\d+)$/,
    '/provider/events/$1/media/$2',
  );
}

function getForm(event) {
  return {
    ...EMPTY_FORM,
    title: event?.title || '',
    type: event?.type || event?.category || '',
    description: event?.description || '',
    startDate: dateInput(event?.startDate),
    endDate: dateInput(event?.endDate),
    city: event?.city || '',
    venue: event?.venue || '',
    capacity: event?.capacity ?? '',
    guestCount: event?.guestCount ?? '',
    ticketPrice: event?.ticketPrice ?? '',
    currency: event?.currency || 'ETB',
    coverImageUrl: event?.coverImageUrl || '',
    galleryImages: (event?.galleryImages || []).map((url, index) => ({ key: `existing-${index}`, url, name: `Event image ${index + 1}` })),
  };
}

function validateStep(step, form, isEditing) {
  const errors = {};
  if (step === 0) {
    if (form.title.trim().length < 2) errors.title = 'Enter an event name with at least 2 characters.';
    if (form.type.trim().length < 2) errors.type = 'Choose a category with at least 2 characters.';
  }
  if (step === 1) {
    if (!form.startDate) errors.startDate = 'Choose a start date and time.';
    else if (!isEditing && !Number.isNaN(Date.parse(form.startDate)) && Date.parse(form.startDate) <= Date.now()) errors.startDate = 'A new event must start in the future.';
    if (!form.city.trim()) errors.city = 'Enter the event city.';
    if (form.endDate && Date.parse(form.endDate) <= Date.parse(form.startDate)) errors.endDate = 'End date and time must be after the start.';
  }
  if (step === 2) {
    if (form.capacity !== '' && (!Number.isInteger(Number(form.capacity)) || Number(form.capacity) < 1)) errors.capacity = 'Capacity must be a positive whole number.';
    if (form.ticketPrice !== '' && (!Number.isFinite(Number(form.ticketPrice)) || Number(form.ticketPrice) < 0)) errors.ticketPrice = 'Ticket price must be zero or more.';
  }
  return errors;
}

function StatusBadge({ status }) {
  const labels = {
    active: 'Published',
    published: 'Published',
    upcoming: 'Published',
    in_progress: 'Ongoing',
    completed: 'Completed',
    draft: 'Draft',
    pending_approval: 'In review',
    rejected: 'Needs changes',
    cancelled: 'Cancelled',
  };
  return <span className={`provider-event-status ${status}`}>{labels[status] || status}</span>;
}

function EventSkeleton() {
  return <div className="provider-event-skeleton" aria-label="Loading events">
    <div/><div/><div/><div/><div/>
  </div>;
}

function EventCalendar({ events, month, onMonthChange, onOpen }) {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const start = new Date(first.getFullYear(), first.getMonth(), first.getDate() - ((first.getDay() + 6) % 7));
  const days = Array.from({ length: 42 }, (_, index) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + index));
  const groups = new Map();
  for (const event of events) {
    const date = new Date(String(event.startDate || '').replace(' ', 'T'));
    if (Number.isNaN(date.getTime())) continue;
    const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
    groups.set(key, [...(groups.get(key) || []), event]);
  }
  return <section className="provider-event-calendar" aria-label="Events calendar">
    <div className="provider-event-calendar-head">
      <button type="button" className="provider-event-icon-button" aria-label="Previous month" onClick={() => onMonthChange(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><ArrowLeft size={17}/></button>
      <h2>{new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(month)}</h2>
      <button type="button" className="provider-event-icon-button" aria-label="Next month" onClick={() => onMonthChange(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><ArrowRight size={17}/></button>
    </div>
    <div className="provider-event-calendar-grid">
      {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => <strong key={day}>{day}</strong>)}
      {days.map((day) => {
        const key = `${day.getFullYear()}-${day.getMonth()}-${day.getDate()}`;
        return <article className={day.getMonth() === month.getMonth() ? '' : 'outside-month'} key={key}>
          <span>{day.getDate()}</span>
          {(groups.get(key) || []).map((event) => <button type="button" key={event.id} onClick={() => onOpen(event)}>{event.title}</button>)}
        </article>;
      })}
    </div>
  </section>;
}

export default function ProviderEventManagement({ api, onRefresh }) {
  const [status, setStatus] = useState('upcoming');
  const [events, setEvents] = useState([]);
  const [categoryOptions, setCategoryOptions] = useState([]);
  const [counts, setCounts] = useState({});
  const [pagination, setPagination] = useState({ page: 1, pageSize: 10, total: 0, totalPages: 1 });
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState({ search: '', category: '', from: '', to: '' });
  const [layout, setLayout] = useState('table');
  const [month, setMonth] = useState(() => new Date());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [toast, setToast] = useState(null);
  const [busy, setBusy] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const publishAfterSave = useRef(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [step, setStep] = useState(0);
  const [fieldErrors, setFieldErrors] = useState({});
  const [detail, setDetail] = useState(null);
  const [detailId, setDetailId] = useState(null);
  const [detailError, setDetailError] = useState('');
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailTab, setDetailTab] = useState('overview');
  const [cancelEvent, setCancelEvent] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState('');

  const loadEvents = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const query = new URLSearchParams({
        status,
        search: filters.search,
        category: filters.category,
        from: filters.from,
        to: filters.to,
        page: String(page),
        pageSize: '10',
      });
      const response = await api(`/provider/events?${query}`);
      setEvents(response?.data || []);
      setCategoryOptions(response?.categories || []);
      setCounts(response?.counts || {});
      setPagination(response?.pagination || { page, pageSize: 10, total: 0, totalPages: 1 });
    } catch (issue) {
      setLoadError(messageFrom(issue, 'Your events could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }, [api, filters, page, status]);

  useEffect(() => { loadEvents(); }, [loadEvents, refreshKey]);

  const showToast = (type, message) => setToast({ type, message });

  const loadDetail = useCallback(async (event) => {
    setDetailId(event.id);
    setDetail(null);
    setDetailError('');
    setDetailTab('overview');
    setDetailLoading(true);
    try {
      const response = await api(`/provider/events/${event.id}`);
      setDetail(response?.data || null);
    } catch (issue) {
      setDetailError(messageFrom(issue, 'Event details could not be loaded.'));
    } finally {
      setDetailLoading(false);
    }
  }, [api]);

  function openForm(event = null, duplicate = false) {
    setEditing(event && !duplicate ? event : null);
    publishAfterSave.current = false;
    const nextForm = getForm(event);
    if (duplicate) nextForm.title = `Copy of ${event.title}`.slice(0, 180);
    setForm(nextForm);
    setStep(0);
    setFieldErrors({});
    setFormOpen(true);
    setDetailId(null);
  }

  function updateField(key, value) {
    setForm((current) => ({ ...current, [key]: value }));
    setFieldErrors((current) => ({ ...current, [key]: undefined }));
  }

  function addImages(files) {
    const picked = [...files];
    const accepted = [];
    for (const file of picked) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
        showToast('error', `${file.name}: choose a JPG, PNG, or WebP image.`);
      } else if (file.size > 5 * 1024 * 1024) {
        showToast('error', `${file.name}: event images must be 5 MB or smaller.`);
      } else accepted.push({ key: `${file.name}-${file.lastModified}-${Math.random()}`, file, name: file.name });
    }
    if (form.galleryImages.length + accepted.length > 12) {
      showToast('error', 'An event can have up to 12 images.');
      return;
    }
    setForm((current) => ({ ...current, galleryImages: [...current.galleryImages, ...accepted] }));
    if (!form.coverImageUrl && accepted[0]) setForm((current) => ({ ...current, coverImageUrl: accepted[0].key }));
  }

  function reorderImage(index, direction) {
    setForm((current) => {
      const galleryImages = [...current.galleryImages];
      const target = index + direction;
      if (target < 0 || target >= galleryImages.length) return current;
      [galleryImages[index], galleryImages[target]] = [galleryImages[target], galleryImages[index]];
      return { ...current, galleryImages };
    });
  }

  async function saveEvent(event, shouldPublish = publishAfterSave.current) {
    event.preventDefault();
    const errors = validateStep(step, form, Boolean(editing));
    if (Object.keys(errors).length) {
      setFieldErrors(errors);
      return;
    }
    if (step < STEPS.length - 1) {
      setStep((current) => current + 1);
      return;
    }
    setBusy(true);
    setFieldErrors({});
    try {
      const payload = {
        title: form.title.trim(),
        type: form.type.trim(),
        description: form.description.trim(),
        startDate: form.startDate,
        endDate: form.endDate || null,
        city: form.city.trim(),
        venue: form.venue.trim(),
        capacity: form.capacity === '' ? null : Number(form.capacity),
        guestCount: form.guestCount === '' ? null : Number(form.guestCount),
        ticketPrice: form.ticketPrice === '' ? null : Number(form.ticketPrice),
        currency: form.currency,
        coverImageUrl: editing
          ? (form.galleryImages.find((image) => image.key === form.coverImageUrl)?.url || (form.coverImageUrl.startsWith('http') || form.coverImageUrl.startsWith('/api/') ? form.coverImageUrl : ''))
          : '',
        galleryImages: (editing ? form.galleryImages : [])
          .filter((image) => image.url)
          .map((image) => image.url),
      };
      const response = await api(editing ? `/provider/events/${editing.id}` : '/provider/events', {
        method: editing ? 'PUT' : 'POST',
        body: JSON.stringify(payload),
      });
      const savedEvent = response?.data;
      if (!savedEvent?.id) throw new Error('The event was saved but the server did not return its ID.');
      setEditing(savedEvent);
      const uploaded = [];
      for (const image of form.galleryImages.filter((item) => item.file)) {
        const media = await api(`/provider/events/${savedEvent.id}/media`, {
          method: 'POST',
          body: image.file,
          headers: { 'Content-Type': image.file.type },
        });
        const uploadedImage = { key: image.key, url: media?.data?.url };
        uploaded.push(uploadedImage);
        setForm((current) => ({
          ...current,
          galleryImages: current.galleryImages.map((item) => item.key === image.key
            ? { key: item.key, name: item.name, url: uploadedImage.url }
            : item),
        }));
      }
      const finalImages = form.galleryImages
        .filter((item) => item.url)
        .map((item) => ({ key: item.key, url: item.url }))
        .concat(uploaded);
      if (finalImages.length) {
        const coverUrl = finalImages.find((item) => item.key === form.coverImageUrl)?.url
          || form.coverImageUrl
          || finalImages[0].url;
        await api(`/provider/events/${savedEvent.id}/media/order`, {
          method: 'PUT',
          body: JSON.stringify({ imageUrls: finalImages.map((item) => item.url), coverImageUrl: coverUrl }),
        });
      }
      if (shouldPublish) {
        await api(`/provider/events/${savedEvent.id}/publish`, { method: 'POST' });
        setStatus('upcoming');
      } else if (!editing) {
        setStatus('drafts');
      }
      setFormOpen(false);
      showToast('success', shouldPublish ? 'Event published.' : editing ? 'Event changes saved.' : 'Event created as a draft.');
      setRefreshKey((current) => current + 1);
      onRefresh?.();
    } catch (issue) {
      showToast('error', messageFrom(issue, 'The event could not be saved.'));
    } finally {
      setBusy(false);
    }
  }

  async function eventAction(event, action, successMessage, body) {
    setBusy(true);
    try {
      await api(`/provider/events/${event.id}${action}`, {
        method: 'POST',
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      showToast('success', successMessage);
      setDetailId(null);
      if (action === '/duplicate' || action === '/unpublish') {
        setStatus('drafts');
        setPage(1);
      } else if (action === '/publish') {
        setStatus('upcoming');
        setPage(1);
      } else if (action === '/cancel') {
        setStatus('cancelled');
        setPage(1);
      }
      setRefreshKey((current) => current + 1);
      onRefresh?.();
      return true;
    } catch (issue) {
      showToast('error', messageFrom(issue, 'That event action could not be completed.'));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submitCancellation(event) {
    if (cancelReason.trim().length < 5) {
      setCancelError('Enter a cancellation reason between 5 and 500 characters.');
      return;
    }
    setCancelError('');
    if (await eventAction(event, '/cancel', 'Event cancelled. Affected customers have been notified.', { reason: cancelReason.trim() })) {
      setCancelEvent(null);
      setCancelReason('');
    }
  }

  const currentPage = pagination.page || page;
  const hasAnyEvents = Object.values(counts).some((count) => Number(count) > 0);

  return <section className="provider-event-management">
    <header className="provider-event-hero">
      <div>
        <p>PROVIDER WORKSPACE</p>
        <h1>Event Management</h1>
        <span>Manage the events you host on EventHub.</span>
      </div>
      <button type="button" className="provider-event-primary" onClick={() => openForm()}><Plus size={18}/> Create Event</button>
    </header>

    {toast && <div className={`provider-event-toast ${toast.type}`} role={toast.type === 'error' ? 'alert' : 'status'}>
      <span>{toast.message}</span><button type="button" aria-label="Dismiss notification" onClick={() => setToast(null)}><X size={17}/></button>
    </div>}

    <nav className="provider-event-tabs" aria-label="Event status">
      {TABS.map(([key, label]) => <button type="button" key={key} className={status === key ? 'active' : ''} aria-current={status === key ? 'page' : undefined} onClick={() => { setStatus(key); setPage(1); }}>
        {label}<span>{counts[key] ?? 0}</span>
      </button>)}
    </nav>

    <section className="provider-event-toolbar" aria-label="Filter events">
      <label className="provider-event-search"><Search size={16}/><input aria-label="Search events" placeholder="Search your events..." value={filters.search} onChange={(event) => { setFilters((current) => ({ ...current, search: event.target.value })); setPage(1); }}/></label>
      <label><span className="sr-only">Category</span><select aria-label="Filter by category" value={filters.category} onChange={(event) => { setFilters((current) => ({ ...current, category: event.target.value })); setPage(1); }}><option value="">All categories</option>{categoryOptions.map((category) => <option key={category}>{category}</option>)}</select></label>
      <label><span className="sr-only">From date</span><input aria-label="Start date filter" type="date" value={filters.from} onChange={(event) => { setFilters((current) => ({ ...current, from: event.target.value })); setPage(1); }}/></label>
      <label><span className="sr-only">To date</span><input aria-label="End date filter" type="date" value={filters.to} onChange={(event) => { setFilters((current) => ({ ...current, to: event.target.value })); setPage(1); }}/></label>
      <div className="provider-event-view-toggle" role="group" aria-label="Event layout">
        <button type="button" className={layout === 'table' ? 'active' : ''} aria-pressed={layout === 'table'} onClick={() => setLayout('table')}>Table</button>
        <button type="button" className={layout === 'calendar' ? 'active' : ''} aria-pressed={layout === 'calendar'} onClick={() => setLayout('calendar')}>Calendar</button>
      </div>
    </section>

    {loading ? <EventSkeleton/> : loadError ? <section className="provider-event-empty" role="alert">
      <h2>Events could not be loaded</h2><p>{loadError}</p><button type="button" className="provider-event-secondary" onClick={loadEvents}>Retry</button>
    </section> : !events.length ? <section className="provider-event-empty">
      <CalendarDays size={34}/><h2>{!hasAnyEvents ? 'Create your first event' : pagination.total === 0 && (filters.search || filters.category || filters.from || filters.to) ? 'No events match these filters' : 'No events in this status'}</h2>
      <p>{!hasAnyEvents ? 'Add your event details, capacity, and ticket information to get started.' : 'Try another status tab or adjust your filters.'}</p>
      {!hasAnyEvents && <button type="button" className="provider-event-primary" onClick={() => openForm()}><Plus size={17}/> Create Event</button>}
    </section> : layout === 'calendar'
      ? <EventCalendar events={events} month={month} onMonthChange={setMonth} onOpen={loadDetail}/>
      : <section className="provider-event-table-wrap">
        <table className="provider-event-table">
          <thead><tr><th>Event</th><th>Date / Time</th><th>Location</th><th>Capacity</th><th>Booked</th><th>Price</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>{events.map((event) => <tr key={event.id}>
            <td><button type="button" className="provider-event-row-link" onClick={() => loadDetail(event)}>{event.coverImageUrl ? <img src={providerImagePreview(event.coverImageUrl)} alt=""/> : <span className="provider-event-thumb"><CalendarDays size={18}/></span>}<span><strong>{event.title}</strong><small>{event.type}</small></span></button></td>
            <td>{dateLabel(event.startDate)}</td><td><MapPin size={14}/>{event.location || event.city || 'Location not set'}</td>
            <td>{event.capacity ?? '—'}</td><td>{event.bookedCount ?? event.bookingCount ?? 0}</td>
            <td>{money(event.ticketPrice, event.currency)}</td><td><StatusBadge status={event.status}/></td>
            <td><div className="provider-event-row-actions">
              <button type="button" aria-label={`View ${event.title}`} title="View" onClick={() => loadDetail(event)}><Eye size={16}/></button>
              <button type="button" aria-label={`Edit ${event.title}`} title="Edit" disabled={busy || ['completed', 'cancelled'].includes(event.status)} onClick={() => openForm(event)}><Pencil size={16}/></button>
              <button type="button" aria-label={`Duplicate ${event.title}`} title="Duplicate" disabled={busy} onClick={() => eventAction(event, '/duplicate', 'Draft copy created.') }><Copy size={16}/></button>
              <button type="button" className="provider-event-more" aria-label={`More actions for ${event.title}`} onClick={() => loadDetail(event)}><ChevronDown size={16}/></button>
            </div></td>
          </tr>)}</tbody>
        </table>
      </section>}

    {!loading && !loadError && events.length > 0 && <footer className="provider-event-pagination">
      <span>Showing {(currentPage - 1) * pagination.pageSize + 1}–{Math.min(currentPage * pagination.pageSize, pagination.total)} of {pagination.total} events</span>
      <div><button type="button" aria-label="Previous page" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}><ArrowLeft size={16}/></button><span>Page {currentPage} of {pagination.totalPages}</span><button type="button" aria-label="Next page" disabled={currentPage >= pagination.totalPages} onClick={() => setPage(currentPage + 1)}><ArrowRight size={16}/></button></div>
    </footer>}

    <aside className="provider-event-create-banner">
      <div><CalendarDays size={35}/><span><strong>Need to create a new event?</strong><small>Plan your next event and reach more attendees.</small></span></div>
      <button type="button" className="provider-event-secondary" onClick={() => openForm()}>Create Event <ArrowRight size={16}/></button>
    </aside>

    {formOpen && <div className="provider-event-overlay">
      <form className="provider-event-form" role="dialog" aria-modal="true" aria-labelledby="provider-event-form-title" onSubmit={saveEvent}>
        <header><div><p>STEP {step + 1} OF {STEPS.length}</p><h2 id="provider-event-form-title">{editing ? 'Edit event' : 'Create an event'}</h2></div><button type="button" className="provider-event-icon-button" aria-label="Close event form" disabled={busy} onClick={() => setFormOpen(false)}><X size={20}/></button></header>
        <nav className="provider-event-stepper" aria-label="Event form steps">{STEPS.map((label, index) => <button type="button" key={label} className={index === step ? 'active' : index < step ? 'complete' : ''} onClick={() => index < step && setStep(index)} aria-current={index === step ? 'step' : undefined}><span>{index < step ? <Check size={13}/> : index + 1}</span>{label}</button>)}</nav>
        {step === 0 && <section className="provider-event-form-fields">
          <label>Event name<input autoFocus required minLength="2" maxLength="180" value={form.title} onChange={(event) => updateField('title', event.target.value)}/>{fieldErrors.title && <small role="alert">{fieldErrors.title}</small>}</label>
          <label>Category<input required minLength="2" maxLength="80" placeholder="Wedding, conference, festival..." value={form.type} onChange={(event) => updateField('type', event.target.value)}/>{fieldErrors.type && <small role="alert">{fieldErrors.type}</small>}</label>
          <label className="wide">Description<textarea rows="4" maxLength="10000" value={form.description} onChange={(event) => updateField('description', event.target.value)}/></label>
        </section>}
        {step === 1 && <section className="provider-event-form-fields">
          <label>Start date and time<input type="datetime-local" required value={form.startDate} onChange={(event) => updateField('startDate', event.target.value)}/>{fieldErrors.startDate && <small role="alert">{fieldErrors.startDate}</small>}</label>
          <label>End date and time<input type="datetime-local" value={form.endDate} onChange={(event) => updateField('endDate', event.target.value)}/>{fieldErrors.endDate && <small role="alert">{fieldErrors.endDate}</small>}</label>
          <label>City<input required maxLength="120" value={form.city} onChange={(event) => updateField('city', event.target.value)}/>{fieldErrors.city && <small role="alert">{fieldErrors.city}</small>}</label>
          <label>Venue<input maxLength="180" value={form.venue} onChange={(event) => updateField('venue', event.target.value)}/></label>
        </section>}
        {step === 2 && <section className="provider-event-form-fields">
          <label>Capacity<input type="number" min="1" max="1000000" value={form.capacity} onChange={(event) => updateField('capacity', event.target.value)}/>{fieldErrors.capacity && <small role="alert">{fieldErrors.capacity}</small>}</label>
          <label>Expected attendees<input type="number" min="1" max="100000" value={form.guestCount} onChange={(event) => updateField('guestCount', event.target.value)}/></label>
          <label>Ticket price<input type="number" min="0" max="10000000" step="0.01" value={form.ticketPrice} onChange={(event) => updateField('ticketPrice', event.target.value)}/>{fieldErrors.ticketPrice && <small role="alert">{fieldErrors.ticketPrice}</small>}</label>
          <label>Currency<select value={form.currency} onChange={(event) => updateField('currency', event.target.value)}><option value="ETB">ETB — Ethiopian Birr</option><option value="USD">USD — US Dollar</option><option value="EUR">EUR — Euro</option></select></label>
        </section>}
        {step === 3 && <section className="provider-event-image-step">
          <label className="provider-event-upload"><ImagePlus size={25}/><strong>Add event images</strong><small>JPG, PNG, or WebP · up to 5 MB each · 12 images maximum</small><input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={busy} onChange={(event) => { addImages(event.target.files); event.target.value = ''; }}/></label>
          <div className="provider-event-image-list">{form.galleryImages.map((image, index) => {
            const src = image.url || '';
            const coverKey = form.galleryImages.find((item) => item.url === form.coverImageUrl)?.key || form.coverImageUrl;
            return <article key={image.key}>
              {src && <img src={providerImagePreview(src)} alt={image.name}/>}
              <span><strong>{image.name}</strong><small>{coverKey === image.key ? 'Cover image' : `Image ${index + 1}`}</small></span>
              <label><input type="radio" name="cover-image" checked={coverKey === image.key} onChange={() => updateField('coverImageUrl', image.key)}/> Cover</label>
              <button type="button" aria-label={`Move ${image.name} up`} disabled={index === 0} onClick={() => reorderImage(index, -1)}><ArrowUp size={15}/></button>
              <button type="button" aria-label={`Remove ${image.name}`} onClick={() => setForm((current) => {
                const galleryImages = current.galleryImages.filter((item) => item.key !== image.key);
                return { ...current, galleryImages, coverImageUrl: current.coverImageUrl === image.key ? (galleryImages[0]?.url || galleryImages[0]?.key || '') : current.coverImageUrl };
              })}><X size={15}/></button>
            </article>;
          })}</div>
        </section>}
        {step === 4 && <section className="provider-event-review">
          <div><span>Event</span><strong>{form.title || 'Untitled event'}</strong></div>
          <div><span>Category</span><strong>{form.type || 'Not set'}</strong></div>
          <div><span>Date and time</span><strong>{dateLabel(form.startDate)}</strong></div>
          <div><span>Location</span><strong>{[form.venue, form.city].filter(Boolean).join(', ') || 'Not set'}</strong></div>
          <div><span>Capacity</span><strong>{form.capacity || 'Not set'}</strong></div>
          <div><span>Ticket price</span><strong>{money(form.ticketPrice, form.currency)}</strong></div>
          <p>Save as a draft or publish when the event is ready.</p>
        </section>}
        <footer><button type="button" className="provider-event-secondary" disabled={busy} onClick={() => step === 0 ? setFormOpen(false) : setStep((current) => current - 1)}>{step === 0 ? 'Cancel' : 'Back'}</button>
          {step === STEPS.length - 1 && !['active', 'published', 'upcoming', 'open', 'booked', 'in_progress'].includes(editing?.status)
            && <button type="button" className="provider-event-secondary" disabled={busy} onClick={(event) => {
              publishAfterSave.current = false;
              saveEvent(event, false);
            }}>{busy ? 'Saving...' : 'Save as draft'}</button>}
          <button type="submit" className="provider-event-primary" disabled={busy} onClick={() => {
            publishAfterSave.current = step === STEPS.length - 1
              && !['active', 'published', 'upcoming', 'open', 'booked', 'in_progress'].includes(editing?.status);
          }}>
            {busy ? 'Saving...' : step === STEPS.length - 1 ? (editing && ['active', 'published', 'upcoming', 'open', 'booked', 'in_progress'].includes(editing.status) ? 'Save changes' : 'Save & Publish') : 'Continue'}
            {step < STEPS.length - 1 && <ArrowRight size={16}/>}
          </button>
        </footer>
      </form>
    </div>}

    {detailId && <div className="provider-event-drawer-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setDetailId(null)}>
      <aside className="provider-event-drawer" role="dialog" aria-modal="true" aria-labelledby="provider-event-detail-title">
        <header><h2 id="provider-event-detail-title">Event Details</h2><button type="button" className="provider-event-icon-button" aria-label="Close event details" onClick={() => setDetailId(null)}><X size={20}/></button></header>
        {detailLoading ? <EventSkeleton/> : detailError ? <div className="provider-event-empty" role="alert"><p>{detailError}</p><button type="button" className="provider-event-secondary" onClick={() => loadDetail({ id: detailId })}>Retry</button></div> : detail && <>
          {detail.event.coverImageUrl && <img className="provider-event-detail-cover" src={providerImagePreview(detail.event.coverImageUrl)} alt=""/>}
          <div className="provider-event-detail-title"><div><h3>{detail.event.title}</h3><p>{detail.event.description || detail.event.type}</p></div><StatusBadge status={detail.event.status}/></div>
          <div className="provider-event-detail-facts"><span><CalendarDays size={16}/>{dateLabel(detail.event.startDate)}</span><span><MapPin size={16}/>{detail.event.location || 'Location not set'}</span><span><Users size={16}/>{detail.event.bookedCount} / {detail.event.capacity ?? '—'} booked</span></div>
          <div className="provider-event-detail-stats"><div><WalletCards size={17}/><span>Revenue<strong>{money(detail.revenue.amount, detail.revenue.currency)}</strong></span></div><div><Users size={17}/><span>Bookings<strong>{detail.event.bookingCount}</strong></span></div></div>
          <nav className="provider-event-detail-tabs" aria-label="Event detail sections">{[['overview', 'Overview'], ['attendees', 'Attendees'], ['revenue', 'Revenue'], ['history', 'History']].map(([key, label]) => <button type="button" className={detailTab === key ? 'active' : ''} key={key} onClick={() => setDetailTab(key)}>{label}</button>)}</nav>
          <div className="provider-event-detail-content">
            {detailTab === 'overview' && <><p>{detail.event.description || 'No description added.'}</p><ul><li>Venue: {detail.event.venue || 'Not set'}</li><li>Category: {detail.event.type}</li><li>Ticket price: {money(detail.event.ticketPrice, detail.event.currency)}</li><li>Capacity: {detail.event.capacity ?? 'Not set'}</li></ul></>}
            {detailTab === 'attendees' && <div className="provider-event-attendees">{detail.attendees.map((attendee) => <article key={attendee.id}><div><strong>{attendee.attendeeName}</strong><small>{attendee.reference} · {attendee.ticket} × {attendee.quantity}</small></div><StatusBadge status={attendee.paymentStatus}/></article>)}{!detail.attendees.length && <p>No attendee bookings yet.</p>}</div>}
            {detailTab === 'revenue' && <div className="provider-event-revenue"><strong>{money(detail.revenue.amount, detail.revenue.currency)}</strong><span>Paid ticket revenue</span><p>{detail.revenue.paidOrders} paid orders · {detail.revenue.pendingOrders} pending</p></div>}
            {detailTab === 'history' && <ol className="provider-event-history">{detail.history.map((item) => <li key={item.id}><strong>{String(item.action).replaceAll('.', ' ')}</strong><span>{item.from_status ? `${item.from_status} → ${item.to_status}` : item.to_status}</span><small>{dateLabel(item.created_at)}{item.actor_name ? ` · ${item.actor_name}` : ''}</small>{item.reason && <p>{item.reason}</p>}</li>)}{!detail.history.length && <li>No edit history yet.</li>}</ol>}
          </div>
          <div className="provider-event-detail-actions">
            <button type="button" className="provider-event-secondary" disabled={busy || ['completed', 'cancelled'].includes(detail.event.status)} onClick={() => openForm(detail.event)}><Pencil size={15}/> Edit</button>
            <button type="button" className="provider-event-secondary" disabled={busy} onClick={() => eventAction(detail.event, '/duplicate', 'Draft copy created.')}><Copy size={15}/> Duplicate</button>
            {['draft', 'rejected', 'pending_approval'].includes(detail.event.status)
              ? <button type="button" className="provider-event-primary" disabled={busy} onClick={() => eventAction(detail.event, '/publish', 'Event published.')}><Check size={15}/> Publish</button>
              : ['active', 'published', 'upcoming', 'open', 'booked', 'in_progress'].includes(detail.event.status)
                ? <button type="button" className="provider-event-secondary" disabled={busy} onClick={() => eventAction(detail.event, '/unpublish', 'Event unpublished.')}><X size={15}/> Unpublish</button>
                : null}
            {!['cancelled', 'completed'].includes(detail.event.status) && <button type="button" className="provider-event-danger" disabled={busy} onClick={() => { setCancelEvent(detail.event); setCancelReason(''); setCancelError(''); }}>Cancel Event</button>}
          </div>
        </>}
      </aside>
    </div>}

    {cancelEvent && <div className="provider-event-overlay">
      <form className="provider-event-confirm" role="dialog" aria-modal="true" aria-labelledby="provider-event-cancel-title" onSubmit={(event) => { event.preventDefault(); submitCancellation(cancelEvent); }}>
        <h2 id="provider-event-cancel-title">Cancel {cancelEvent.title}?</h2>
        <p>Customers with bookings will be notified. Ticket refunds are not processed automatically.</p>
        <label>Reason<textarea required minLength="5" maxLength="500" rows="4" value={cancelReason} onChange={(event) => { setCancelReason(event.target.value); setCancelError(''); }}/></label>
        {cancelError && <p role="alert">{cancelError}</p>}
        <footer><button type="button" className="provider-event-secondary" disabled={busy} onClick={() => setCancelEvent(null)}>Keep event</button><button type="submit" className="provider-event-danger" disabled={busy}>{busy ? 'Cancelling...' : 'Cancel event'}</button></footer>
      </form>
    </div>}
  </section>;
}
