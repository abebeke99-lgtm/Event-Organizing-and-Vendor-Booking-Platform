import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, CalendarDays, Check, ChevronLeft, ChevronRight, Clock3, Copy, Eye, Heart, MapPin, Pencil, Plus, Table2, Users, WalletCards, X, XCircle } from 'lucide-react';
import { formatCustomerMoney as money } from './customerMoney.js';
import './customerEventsWorkspace.css';

const TABS = [
  ['upcoming', 'Upcoming'],
  ['past', 'Past'],
  ['drafts', 'Drafts'],
  ['cancelled', 'Cancelled'],
];
const EDITABLE_STATUSES = new Set(['draft', 'pending_approval', 'rejected']);
const EMPTY_FORM = {
  title: '',
  type: '',
  description: '',
  startDate: '',
  endDate: '',
  city: '',
  venue: '',
  guestCount: '',
  budget: '',
  capacity: '',
  coverImageUrl: '',
  servicesNeeded: [],
  notes: '',
};
const FORM_STEPS = ['Basic info', 'Date & location', 'Guests & budget', 'Services needed', 'Review'];

function messageFrom(issue, fallback) {
  return issue?.response?.data?.error || issue?.response?.data?.message || issue?.message || fallback;
}

function displayDate(value) {
  if (!value) return 'Date not set';
  const date = new Date(String(value).replace(' ', 'T'));
  return Number.isNaN(date.getTime())
    ? String(value)
    : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function statusPresentation(event) {
  const status = String(event.status || '').toLowerCase();
  if (status === 'cancelled') return { className: 'cancelled', label: 'Cancelled' };
  if (status === 'draft') return { className: 'draft', label: 'Draft' };
  if (status === 'pending_approval') return { className: 'pending', label: 'In review' };
  if (status === 'rejected') return { className: 'rejected', label: 'Needs changes' };
  if (status === 'completed' || status === 'past') return { className: 'past', label: 'Past' };
  return { className: 'upcoming', label: 'Upcoming' };
}

function inputDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).replace(' ', 'T').slice(0, 16);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function eventFormFrom(event = {}) {
  return {
    ...EMPTY_FORM,
    title: event.title || '',
    type: event.type || '',
    description: event.description || '',
    startDate: inputDate(event.startDate),
    endDate: inputDate(event.endDate),
    city: event.city || '',
    venue: event.venue || '',
    guestCount: event.guestCount ?? '',
    budget: event.budget ?? '',
    capacity: event.capacity ?? '',
    coverImageUrl: event.coverImageUrl || '',
    servicesNeeded: Array.isArray(event.servicesNeeded) ? event.servicesNeeded : [],
    notes: event.notes || '',
  };
}

function validateStep(step, form) {
  if (step === 0) {
    if (form.title.trim().length < 2) return { title: 'Enter an event title with at least 2 characters.' };
    if (form.type.trim().length < 2) return { type: 'Enter an event type with at least 2 characters.' };
  }
  if (step === 1) {
    if (!form.startDate) return { startDate: 'Choose a start date and time.' };
    if (!form.city.trim()) return { city: 'Enter a city or location.' };
    if (form.endDate && new Date(form.endDate) <= new Date(form.startDate)) {
      return { endDate: 'End date and time must be after the start.' };
    }
  }
  if (step === 2) {
    if (form.guestCount !== '' && (!Number.isInteger(Number(form.guestCount)) || Number(form.guestCount) < 1)) {
      return { guestCount: 'Guest count must be a positive whole number.' };
    }
    if (form.budget !== '' && (!Number.isFinite(Number(form.budget)) || Number(form.budget) < 0)) {
      return { budget: 'Budget must be zero or more.' };
    }
  }
  return {};
}

function Toast({ toast, onDismiss }) {
  if (!toast) return null;
  return <div className={`customer-events-toast ${toast.type}`} role={toast.type === 'error' ? 'alert' : 'status'}>
    <span>{toast.message}</span>
    <button type="button" aria-label="Dismiss message" onClick={onDismiss}><X size={16}/></button>
  </div>;
}

function EventSkeletons() {
  return <div className="customer-events-grid" aria-label="Loading events">
    {Array.from({ length: 3 }, (_, index) => <div className="customer-event-skeleton" key={index}>
      <div className="customer-event-skeleton-image"/>
      <div className="customer-event-skeleton-line"/>
      <div className="customer-event-skeleton-line short"/>
    </div>)}
  </div>;
}

function EventCover({ event }) {
  return event.coverImageUrl
    ? <img className="customer-event-cover" src={event.coverImageUrl} alt="" />
    : <div className="customer-event-cover customer-event-cover-empty" aria-hidden="true"><CalendarDays size={28}/></div>;
}

export default function CustomerEventsWorkspace({ api, onRefresh }) {
  const [status, setStatus] = useState('upcoming');
  const [page, setPage] = useState(1);
  const [view, setView] = useState('cards');
  const [events, setEvents] = useState([]);
  const [counts, setCounts] = useState({});
  const [pagination, setPagination] = useState({ page: 1, pageSize: 12, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [toast, setToast] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [step, setStep] = useState(0);
  const [fieldErrors, setFieldErrors] = useState({});
  const [servicesInput, setServicesInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState(null);
  const [detailId, setDetailId] = useState(null);
  const [detailError, setDetailError] = useState('');
  const [detailLoading, setDetailLoading] = useState(false);
  const [cancelEvent, setCancelEvent] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState('');

  const loadEvents = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const response = await api(`/customer/events?status=${status}&page=${page}&pageSize=12`);
      setEvents(response?.data || []);
      setCounts(response?.counts || {});
      setPagination(response?.pagination || { page, pageSize: 12, total: 0, totalPages: 1 });
    } catch (issue) {
      setLoadError(messageFrom(issue, 'Your events could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }, [api, page, status]);

  useEffect(() => {
    loadEvents();
  }, [loadEvents]);

  const loadDetail = useCallback(async (id) => {
    setDetailId(id);
    setDetail(null);
    setDetailError('');
    setDetailLoading(true);
    try {
      const response = await api(`/customer/events/${id}`);
      setDetail(response?.data);
    } catch (issue) {
      setDetailError(messageFrom(issue, 'Event details could not be loaded.'));
    } finally {
      setDetailLoading(false);
    }
  }, [api]);

  const visiblePageNumbers = useMemo(() => {
    const total = Math.max(1, pagination.totalPages);
    return Array.from({ length: Math.min(total, 5) }, (_, index) => {
      const start = Math.max(1, Math.min(page - 2, total - 4));
      return start + index;
    });
  }, [page, pagination.totalPages]);

  function showToast(type, message) {
    setToast({ type, message });
  }

  function openCreate(source) {
    setEditingEvent(null);
    setForm(source
      ? { ...eventFormFrom(source), title: `Copy of ${source.title}` }
      : { ...EMPTY_FORM });
    setStep(0);
    setFieldErrors({});
    setServicesInput('');
    setFormOpen(true);
    setDetailId(null);
  }

  function openEdit(event) {
    setEditingEvent(event);
    setForm(eventFormFrom(event));
    setStep(0);
    setFieldErrors({});
    setServicesInput('');
    setFormOpen(true);
    setDetailId(null);
  }

  function closeForm() {
    setFormOpen(false);
    setEditingEvent(null);
    setFieldErrors({});
  }

  function changeField(name, value) {
    setForm((current) => ({ ...current, [name]: value }));
    setFieldErrors((current) => ({ ...current, [name]: undefined }));
  }

  function addService() {
    const service = servicesInput.trim();
    if (!service || form.servicesNeeded.some((item) => item.toLowerCase() === service.toLowerCase())) return;
    setForm((current) => ({ ...current, servicesNeeded: [...current.servicesNeeded, service].slice(0, 20) }));
    setServicesInput('');
  }

  async function submitForm(event) {
    event.preventDefault();
    const errors = validateStep(step, form);
    if (Object.keys(errors).length) {
      setFieldErrors(errors);
      return;
    }
    if (step < FORM_STEPS.length - 1) {
      setStep((current) => current + 1);
      return;
    }

    setBusy(true);
    setFieldErrors({});
    try {
      const isEditing = Boolean(editingEvent);
      const body = {
        ...form,
        title: form.title.trim(),
        type: form.type.trim(),
        guestCount: form.guestCount === '' ? null : Number(form.guestCount),
        budget: form.budget === '' ? null : Number(form.budget),
        capacity: form.capacity === '' ? null : Number(form.capacity),
        endDate: form.endDate || null,
      };
      await api(editingEvent
        ? `/customer/events/${editingEvent.id}`
        : '/customer/events', {
        method: editingEvent ? 'PUT' : 'POST',
        body: JSON.stringify(body),
      });
      closeForm();
      if (isEditing) {
        await loadEvents();
      } else {
        setStatus('drafts');
        setPage(1);
      }
      onRefresh?.();
      showToast('success', isEditing ? 'Your event was updated.' : 'Your event was created as a draft.');
    } catch (issue) {
      showToast('error', messageFrom(issue, 'Your event could not be saved.'));
    } finally {
      setBusy(false);
    }
  }

  async function cancelSelectedEvent() {
    if (cancelReason.trim().length < 5) {
      setCancelError('Please enter a cancellation reason of at least 5 characters.');
      return;
    }
    setCancelError('');
    setBusy(true);
    try {
      await api(`/customer/events/${cancelEvent.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: cancelReason.trim() }),
      });
      setCancelEvent(null);
      setCancelReason('');
      if (detailId === cancelEvent.id) setDetailId(null);
      await loadEvents();
      onRefresh?.();
      showToast('success', 'Your event was cancelled.');
    } catch (issue) {
      showToast('error', messageFrom(issue, 'This event could not be cancelled.'));
    } finally {
      setBusy(false);
    }
  }

  function askToCancel(event) {
    setCancelEvent(event);
    setCancelReason('');
    setCancelError('');
  }

  function canCancel(event) {
    return !['cancelled', 'completed', 'past'].includes(String(event.status || '').toLowerCase());
  }

  function renderEventActions(event, compact = false) {
    const buttonClass = compact ? 'button secondary small' : 'customer-event-action';
    return <div className="customer-event-actions">
      <button className={`${buttonClass} ${compact ? '' : 'customer-event-action-primary'}`} type="button" onClick={() => loadDetail(event.id)}><Eye size={14}/> View</button>
      {EDITABLE_STATUSES.has(event.status) && <button className={buttonClass} type="button" onClick={() => openEdit(event)}><Pencil size={14}/> Edit</button>}
      {canCancel(event) && <button className={`${buttonClass} danger`} type="button" disabled={busy} onClick={() => askToCancel(event)}><XCircle size={14}/> Cancel</button>}
      <button className={buttonClass} type="button" onClick={() => openCreate(event)}><Copy size={14}/> Duplicate</button>
    </div>;
  }

  function renderFormStep() {
    if (step === 0) return <div className="customer-event-form-grid">
      <label className="customer-event-field">Event title<input autoFocus maxLength="180" value={form.title} onChange={(event) => changeField('title', event.target.value)} aria-invalid={Boolean(fieldErrors.title)}/>{fieldErrors.title && <small>{fieldErrors.title}</small>}</label>
      <label className="customer-event-field">Event type<input maxLength="80" placeholder="Wedding, conference, birthday..." value={form.type} onChange={(event) => changeField('type', event.target.value)} aria-invalid={Boolean(fieldErrors.type)}/>{fieldErrors.type && <small>{fieldErrors.type}</small>}</label>
      <label className="customer-event-field wide">Description<textarea rows="4" maxLength="10000" value={form.description} onChange={(event) => changeField('description', event.target.value)}/></label>
    </div>;
    if (step === 1) return <div className="customer-event-form-grid">
      <label className="customer-event-field">Start date and time<input type="datetime-local" value={form.startDate} onChange={(event) => changeField('startDate', event.target.value)} aria-invalid={Boolean(fieldErrors.startDate)}/>{fieldErrors.startDate && <small>{fieldErrors.startDate}</small>}</label>
      <label className="customer-event-field">End date and time<input type="datetime-local" value={form.endDate} onChange={(event) => changeField('endDate', event.target.value)} aria-invalid={Boolean(fieldErrors.endDate)}/>{fieldErrors.endDate && <small>{fieldErrors.endDate}</small>}</label>
      <label className="customer-event-field">City or location<input maxLength="120" value={form.city} onChange={(event) => changeField('city', event.target.value)} aria-invalid={Boolean(fieldErrors.city)}/>{fieldErrors.city && <small>{fieldErrors.city}</small>}</label>
      <label className="customer-event-field">Venue<input maxLength="180" value={form.venue} onChange={(event) => changeField('venue', event.target.value)}/></label>
      <label className="customer-event-field wide">Cover image URL<input type="url" maxLength="1000" placeholder="https://..." value={form.coverImageUrl} onChange={(event) => changeField('coverImageUrl', event.target.value)}/></label>
    </div>;
    if (step === 2) return <div className="customer-event-form-grid">
      <label className="customer-event-field">Expected guests<input type="number" min="1" max="100000" value={form.guestCount} onChange={(event) => changeField('guestCount', event.target.value)} aria-invalid={Boolean(fieldErrors.guestCount)}/>{fieldErrors.guestCount && <small>{fieldErrors.guestCount}</small>}</label>
      <label className="customer-event-field">Budget<input type="number" min="0" max="100000000" step="0.01" value={form.budget} onChange={(event) => changeField('budget', event.target.value)} aria-invalid={Boolean(fieldErrors.budget)}/>{fieldErrors.budget && <small>{fieldErrors.budget}</small>}</label>
      <label className="customer-event-field">Capacity<input type="number" min="1" max="1000000" value={form.capacity} onChange={(event) => changeField('capacity', event.target.value)}/></label>
    </div>;
    if (step === 3) return <div className="customer-event-services">
      <p>Add the services you may need. You can update this list at any time.</p>
      <div className="customer-event-service-entry">
        <input aria-label="Service needed" value={servicesInput} maxLength="80" onChange={(event) => setServicesInput(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addService(); } }} placeholder="e.g. Catering"/>
        <button className="button secondary" type="button" onClick={addService}>Add</button>
      </div>
      <div className="customer-event-service-tags">{form.servicesNeeded.map((service) => <span key={service}>{service}<button type="button" aria-label={`Remove ${service}`} onClick={() => setForm((current) => ({ ...current, servicesNeeded: current.servicesNeeded.filter((item) => item !== service) }))}><X size={13}/></button></span>)}</div>
      <label className="customer-event-field">Planning notes<textarea rows="3" maxLength="2000" value={form.notes} onChange={(event) => changeField('notes', event.target.value)}/></label>
    </div>;
    return <div className="customer-event-review">
      <EventCover event={{ coverImageUrl: form.coverImageUrl }}/>
      <div><h3>{form.title || 'Untitled event'}</h3><span>{form.type || 'Type not set'}</span><p>{displayDate(form.startDate)}{form.endDate ? ` – ${displayDate(form.endDate)}` : ''}</p><p>{[form.venue, form.city].filter(Boolean).join(', ') || 'Location not set'}</p><p>{form.guestCount || 'No'} guests · Budget {form.budget ? money(form.budget) : 'Not set'}</p><p>Services: {form.servicesNeeded.join(', ') || 'None selected'}</p><p>{form.description || 'No description added.'}</p></div>
    </div>;
  }

  if (detailId != null) {
    const data = detail;
    const event = data?.event;
    return <section className="customer-events-page">
      <Toast toast={toast} onDismiss={() => setToast(null)}/>
      <button className="customer-events-back" type="button" onClick={() => setDetailId(null)}><ArrowLeft size={17}/> Back to My Events</button>
      {detailLoading && <div className="customer-event-detail-skeleton" aria-label="Loading event details"><div/><div/><div/></div>}
      {detailError && <div className="customer-events-error" role="alert"><p>{detailError}</p><button className="button secondary" type="button" onClick={() => loadDetail(detailId)}>Retry</button></div>}
      {event && <div className="customer-event-detail">
        <div className="customer-event-detail-hero"><EventCover event={event}/><div><span className={`customer-event-status ${statusPresentation(event).className}`}>{statusPresentation(event).label}</span><h1>{event.title}</h1><p>{event.type} · {displayDate(event.startDate)}</p><p><MapPin size={16}/> {[event.venue, event.city].filter(Boolean).join(', ') || 'Location not set'}</p><div className="customer-event-detail-hero-actions">{renderEventActions(event, true)}</div></div></div>
        <section className="customer-event-detail-section"><h2>Event summary</h2><div className="customer-event-detail-facts"><span><Users size={17}/>{event.guestCount || 0} guests</span><span><WalletCards size={17}/>{money(event.budget || 0)}</span><span><CalendarDays size={17}/>{event.servicesNeeded?.length || 0} services planned</span></div><p>{event.description || 'No description added.'}</p>{event.servicesNeeded?.length > 0 && <p><strong>Services needed:</strong> {event.servicesNeeded.join(', ')}</p>}</section>
        <div className="customer-event-detail-columns">
          <section className="customer-event-detail-section"><h2>Linked bookings <span>{data.bookings?.length || 0}</span></h2>{data.bookings?.length ? data.bookings.map((booking) => <article className="customer-event-detail-row" key={booking.id}><div><strong>{booking.service_name}</strong><small>{booking.vendor_name || 'Provider'} · {displayDate(booking.created_at)}</small></div><span className={`customer-event-status ${booking.status}`}>{String(booking.status).replaceAll('_', ' ')}</span></article>) : <p className="customer-event-muted">No bookings are linked to this event yet.</p>}</section>
          <section className="customer-event-detail-section"><h2>Payment summary</h2>{data.paymentSummary?.length ? data.paymentSummary.map((payment) => <div className="customer-event-payment-row" key={payment.currency}><span>{payment.currency} paid</span><strong>{money(payment.paid, payment.currency)}</strong><span>Pending</span><strong>{money(payment.pending, payment.currency)}</strong></div>) : <p className="customer-event-muted">No payment records for this event yet.</p>}</section>
        </div>
        <div className="customer-event-detail-columns">
          <section className="customer-event-detail-section"><h2>Checklist & tasks <span>{data.tasks?.length || 0}</span></h2>{data.tasks?.length ? data.tasks.map((task) => <article className="customer-event-detail-row" key={task.id}><div><strong>{task.title}</strong><small>{task.details || 'No additional details'}{task.due_at ? ` · Due ${displayDate(task.due_at)}` : ''}</small></div><span className={`customer-event-status ${task.status}`}>{String(task.status).replaceAll('_', ' ')}</span></article>) : <p className="customer-event-muted">No planning tasks have been added to linked bookings.</p>}</section>
          <section className="customer-event-detail-section"><h2>Timeline</h2>{data.timeline?.length ? data.timeline.map((item) => <article className="customer-event-timeline-item" key={item.id}><span className="customer-event-timeline-dot"/><div><strong>{String(item.action).replaceAll('_', ' ')}</strong><small>{displayDate(item.created_at)}{item.actor_name ? ` · ${item.actor_name}` : ''}</small>{item.reason && <p>{item.reason}</p>}</div></article>) : <p className="customer-event-muted">No timeline updates yet.</p>}</section>
        </div>
      </div>}
    </section>;
  }

  return <section className="customer-events-page">
    <Toast toast={toast} onDismiss={() => setToast(null)}/>
    <header className="customer-events-hero">
      <div><h1>My Events</h1><p>Manage your events and track their progress.</p></div>
      <button className="button customer-events-primary" type="button" onClick={() => openCreate()}><Plus size={18}/> Create Event</button>
    </header>

    <div className="customer-events-toolbar">
      <nav className="customer-events-tabs" aria-label="Event status">
        {TABS.map(([key, label]) => <button className={status === key ? 'active' : ''} type="button" key={key} onClick={() => { setStatus(key); setPage(1); }}>
          <span className="customer-events-tab-label">{label}</span><span className="customer-events-tab-count">{counts[key] ?? 0}</span>
        </button>)}
      </nav>
      <div className="customer-events-view-toggle" aria-label="Choose event layout">
        <button type="button" className={view === 'cards' ? 'active' : ''} aria-label="Card view" onClick={() => setView('cards')}><CalendarDays size={16}/><span>Grid</span></button>
        <button type="button" className={view === 'table' ? 'active' : ''} aria-label="Table view" onClick={() => setView('table')}><Table2 size={16}/><span>Table</span></button>
      </div>
    </div>

    {loadError && <div className="customer-events-error" role="alert"><p>{loadError}</p><button className="button secondary" type="button" onClick={loadEvents}>Retry</button></div>}
    {loading && <EventSkeletons/>}
    {!loading && !loadError && events.length === 0 && <div className="customer-events-empty">
      <span><CalendarDays size={26}/></span><h2>{status === 'upcoming' && counts.drafts === 0 ? 'Create your first event' : `No ${status} events`}</h2>
      <p>{status === 'upcoming' && counts.drafts === 0 ? 'Start with the basics. You can add services, bookings, and tasks as you plan.' : 'Events in this section will appear here when available.'}</p>
      {status === 'upcoming' && <button className="button" type="button" onClick={() => openCreate()}><Plus size={16}/> Create your first event</button>}
    </div>}

    {!loading && !loadError && events.length > 0 && view === 'cards' && <div className="customer-events-grid">
      {events.map((event) => <article className="customer-event-card" key={event.id}>
        <div className="customer-event-card-image"><EventCover event={event}/><span className={`customer-event-status ${statusPresentation(event).className}`}>{statusPresentation(event).label}</span><span className="customer-event-favorite" aria-hidden="true"><Heart size={19}/></span></div>
        <div className="customer-event-card-body"><h2>{event.title}</h2>
          <p><Clock3 size={15}/>{displayDate(event.startDate)}</p><p><MapPin size={15}/>{event.location || event.city || 'Location not set'}</p>
          <div className="customer-event-card-metrics"><span><Users size={15}/>{event.guestCount ?? 0} guests</span><span><WalletCards size={15}/>{money(event.budget || 0)}</span></div>
          {renderEventActions(event)}
        </div>
      </article>)}
    </div>}

    {!loading && !loadError && events.length > 0 && view === 'table' && <div className="customer-events-table-wrap"><table className="customer-events-table">
      <thead><tr><th>Event</th><th>Date / time</th><th>Location</th><th>Guests</th><th>Budget</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>{events.map((event) => <tr key={event.id}><td><div className="customer-events-table-event"><EventCover event={event}/><div><strong>{event.title}</strong><small>{event.type}</small></div></div></td><td>{displayDate(event.startDate)}</td><td>{event.location || event.city || '—'}</td><td>{event.guestCount ?? 0}</td><td>{money(event.budget || 0)}</td><td><span className={`customer-event-status ${statusPresentation(event).className}`}>{statusPresentation(event).label}</span></td><td>{renderEventActions(event, true)}</td></tr>)}</tbody>
    </table></div>}

    {!loading && pagination.totalPages > 1 && <div className="customer-events-pagination">
      <button type="button" disabled={page <= 1} aria-label="Previous page" onClick={() => setPage((current) => current - 1)}><ChevronLeft size={17}/></button>
      {visiblePageNumbers.map((pageNumber) => <button type="button" className={page === pageNumber ? 'active' : ''} key={pageNumber} onClick={() => setPage(pageNumber)}>{pageNumber}</button>)}
      <button type="button" disabled={page >= pagination.totalPages} aria-label="Next page" onClick={() => setPage((current) => current + 1)}><ChevronRight size={17}/></button>
    </div>}

    {formOpen && <div className="customer-events-modal-backdrop" role="presentation">
      <section className="customer-events-form-modal" role="dialog" aria-modal="true" aria-labelledby="customer-event-form-title">
        <header><div><span className="customer-events-eyebrow">{editingEvent ? 'UPDATE YOUR EVENT' : 'START PLANNING'}</span><h2 id="customer-event-form-title">{editingEvent ? 'Edit event' : 'Create an event'}</h2></div><button type="button" aria-label="Close form" onClick={closeForm}><X size={19}/></button></header>
        <nav className="customer-event-stepper" aria-label="Event form steps">{FORM_STEPS.map((label, index) => <div key={label} className={index === step ? 'active' : index < step ? 'complete' : ''}><span>{index < step ? <Check size={14}/> : index + 1}</span><small>{label}</small></div>)}</nav>
        <form onSubmit={submitForm} noValidate>
          <div className="customer-event-form-content"><h3>{FORM_STEPS[step]}</h3>{renderFormStep()}</div>
          <footer><button className="button secondary" type="button" onClick={step === 0 ? closeForm : () => setStep((current) => current - 1)}>{step === 0 ? 'Cancel' : 'Back'}</button><button className="button" type="submit" disabled={busy}>{busy ? 'Saving…' : step === FORM_STEPS.length - 1 ? editingEvent ? 'Save changes' : 'Create Event' : 'Continue'}</button></footer>
        </form>
      </section>
    </div>}

    {cancelEvent && <div className="customer-events-modal-backdrop" role="presentation">
      <section className="customer-events-cancel-modal" role="dialog" aria-modal="true" aria-labelledby="customer-event-cancel-title">
        <header><div><span className="customer-events-eyebrow">CONFIRM CANCELLATION</span><h2 id="customer-event-cancel-title">Cancel {cancelEvent.title}?</h2></div><button type="button" aria-label="Close dialog" onClick={() => setCancelEvent(null)}><X size={19}/></button></header>
        <p>This action will mark the event as cancelled. Active bookings must be resolved first.</p>
        <label className="customer-event-field">Reason for cancellation<textarea rows="4" maxLength="500" value={cancelReason} onChange={(event) => { setCancelReason(event.target.value); setCancelError(''); }} aria-invalid={Boolean(cancelError)} placeholder="Tell us why you are cancelling this event."/></label>
        {cancelError && <small className="customer-event-inline-error">{cancelError}</small>}
        <footer><button className="button secondary" type="button" onClick={() => setCancelEvent(null)}>Keep event</button><button className="button danger" type="button" disabled={busy} onClick={cancelSelectedEvent}>{busy ? 'Cancelling…' : 'Confirm cancellation'}</button></footer>
      </section>
    </div>}
  </section>;
}
