import { useCallback, useEffect, useRef, useState } from 'react';
import { Archive, ArrowLeft, ArrowRight, ArrowUp, CalendarDays, Check, ChevronDown, Copy, Download, Eye, ImagePlus, MapPin, Pencil, Plus, RefreshCw, RotateCcw, Search, Users, WalletCards, X } from 'lucide-react';
import { translateText, useLanguage } from './language.js';
import './providerEventManagement.css';

const TABS = [
  ['all', 'All events'],
  ['upcoming', 'Upcoming'],
  ['ongoing', 'Ongoing'],
  ['completed', 'Completed'],
  ['drafts', 'Drafts'],
  ['cancelled', 'Cancelled'],
  ['archived', 'Archived'],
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
  ticketTypes: [],
  currency: 'ETB',
  coverImageUrl: '',
  galleryImages: [],
};

function messageFrom(error, fallback) {
  return error?.response?.data?.error || error?.response?.data?.message || error?.message || fallback;
}

function dateLabel(value, language = 'en') {
  if (!value) return translateText('Date not set', language);
  const date = new Date(String(value).replace(' ', 'T'));
  const locale = language === 'am' ? 'am-ET' : 'en-ET';
  return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function dateInput(value) {
  if (!value) return '';
  const date = new Date(String(value).replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return '';
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function money(value, currency = 'ETB', language = 'en') {
  try {
    const locale = language === 'am' ? 'am-ET' : 'en-ET';
    return new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: 2 }).format(Number(value || 0));
  } catch {
    return `${currency} ${Number(value || 0).toLocaleString()}`;
  }
}

function summaryRevenueLabel(revenueByCurrency = {}, language = 'en') {
  const entries = Object.entries(revenueByCurrency);
  return entries.length
    ? entries.map(([currency, amount]) => money(amount, currency, language)).join(' · ')
    : money(0, 'ETB', language);
}

function providerImagePreview(url) {
  return String(url || '').replace(
    /^\/api\/platform\/events\/(\d+)\/media\/(\d+)$/,
    '/provider/events/$1/media/$2',
  );
}

function getForm(event) {
  const ticketTypes = Array.isArray(event?.ticketTypes)
    ? event.ticketTypes
    : event?.ticketPrice !== null && event?.ticketPrice !== undefined && event?.capacity
      ? [{
        name: 'General Admission',
        description: '',
        price: event.ticketPrice,
        capacity: event.capacity,
        status: 'active',
      }]
      : [];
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
    ticketTypes: ticketTypes.map((ticket, index) => ({
      key: `ticket-${ticket.id || index}`,
      ...(ticket.id ? { id: Number(ticket.id) } : {}),
      name: ticket.name || '',
      description: ticket.description || '',
      price: ticket.price ?? '',
      capacity: ticket.capacity ?? '',
      salesStart: dateInput(ticket.salesStart),
      salesEnd: dateInput(ticket.salesEnd),
      status: ticket.status || 'active',
    })),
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
    const activeCapacity = form.ticketTypes
      .filter((ticket) => ticket.status === 'active')
      .reduce((total, ticket) => total + (Number(ticket.capacity) || 0), 0);
    if (form.capacity !== '' && activeCapacity > Number(form.capacity)) errors.ticketTypes = 'Ticket type capacity cannot exceed event capacity.';
    for (const ticket of form.ticketTypes) {
      if (!ticket.name.trim()) errors.ticketTypes = 'Give each ticket type a name.';
      else if (!Number.isFinite(Number(ticket.price)) || Number(ticket.price) < 0) errors.ticketTypes = 'Ticket prices must be zero or more.';
      else if (!Number.isInteger(Number(ticket.capacity)) || Number(ticket.capacity) < 1) errors.ticketTypes = 'Each ticket type needs a positive capacity.';
      else if (ticket.salesStart && ticket.salesEnd && Date.parse(ticket.salesEnd) < Date.parse(ticket.salesStart)) errors.ticketTypes = 'Ticket sales must end after they start.';
    }
  }
  return errors;
}

function StatusBadge({ status }) {
  const language = useLanguage();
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
    archived: 'Archived',
  };
  return <span className={`provider-event-status ${status}`}>{translateText(labels[status] || status, language)}</span>;
}

function EventSkeleton() {
  const language = useLanguage();
  return <div className="provider-event-skeleton" aria-label={translateText('Loading events', language)}>
    <div/><div/><div/><div/><div/>
  </div>;
}

function EventCalendar({ events, month, onMonthChange, onOpen }) {
  const language = useLanguage();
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
  return <section className="provider-event-calendar" aria-label={translateText('Events calendar', language)}>
    <div className="provider-event-calendar-head">
      <button type="button" className="provider-event-icon-button" aria-label={translateText('Previous month', language)} onClick={() => onMonthChange(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><ArrowLeft size={17}/></button>
      <h2>{new Intl.DateTimeFormat(language === 'am' ? 'am-ET' : 'en-ET', { month: 'long', year: 'numeric' }).format(month)}</h2>
      <button type="button" className="provider-event-icon-button" aria-label={translateText('Next month', language)} onClick={() => onMonthChange(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><ArrowRight size={17}/></button>
    </div>
    <div className="provider-event-calendar-grid">
      {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => <strong key={day}>{translateText(day, language)}</strong>)}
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

function getEventAnalytics(attendees) {
  const registeredTickets = attendees
    .filter((attendee) => attendee.bookingStatus === 'confirmed')
    .reduce((total, attendee) => total + attendee.quantity, 0);
  const checkedInTickets = attendees
    .filter((attendee) => attendee.bookingStatus === 'confirmed' && attendee.checkedInAt)
    .reduce((total, attendee) => total + attendee.quantity, 0);
  const checkedOutTickets = attendees
    .filter((attendee) => attendee.bookingStatus === 'confirmed' && attendee.checkedOutAt)
    .reduce((total, attendee) => total + attendee.quantity, 0);
  const pendingBookings = attendees.filter((attendee) => attendee.bookingStatus === 'pending_payment').length;
  const cancelledBookings = attendees.filter((attendee) => attendee.bookingStatus === 'cancelled').length;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(today);
    date.setDate(today.getDate() - (6 - index));
    return date;
  });
  const trend = days.map((date) => {
    const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
    const registrations = attendees
      .filter((attendee) => attendee.bookingStatus !== 'cancelled' && attendee.bookedAt)
      .filter((attendee) => {
        const bookedAt = new Date(attendee.bookedAt);
        return `${bookedAt.getFullYear()}-${bookedAt.getMonth()}-${bookedAt.getDate()}` === key;
      })
      .reduce((total, attendee) => total + attendee.quantity, 0);
    const checkIns = attendees
      .filter((attendee) => attendee.bookingStatus === 'confirmed' && attendee.checkedInAt)
      .filter((attendee) => {
        const checkedInAt = new Date(attendee.checkedInAt);
        return `${checkedInAt.getFullYear()}-${checkedInAt.getMonth()}-${checkedInAt.getDate()}` === key;
      })
      .reduce((total, attendee) => total + attendee.quantity, 0);
    return { date, registrations, checkIns };
  });
  return { registeredTickets, checkedInTickets, checkedOutTickets, pendingBookings, cancelledBookings, trend };
}

export default function ProviderEventManagement({ api, onRefresh, initialEventId, createOnOpen = false }) {
  const language = useLanguage();
  const t = (value) => translateText(value, language);
  const [status, setStatus] = useState('all');
  const [sort, setSort] = useState('date_asc');
  const [events, setEvents] = useState([]);
  const [categoryOptions, setCategoryOptions] = useState([]);
  const [counts, setCounts] = useState({});
  const [summary, setSummary] = useState({ total_events: 0, published_events: 0, attendees: 0, bookings: 0, revenue_by_currency: {} });
  const [pagination, setPagination] = useState({ page: 1, pageSize: 10, total: 0, totalPages: 1 });
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState({ search: '', category: '', from: '', to: '' });
  const [layout, setLayout] = useState('grid');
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
  const [archiveTarget, setArchiveTarget] = useState(null);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [attendeeSearch, setAttendeeSearch] = useState('');
  const [attendeeBookingStatus, setAttendeeBookingStatus] = useState('all');
  const autoCreateHandled = useRef(false);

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
        sort,
        page: String(page),
        pageSize: '10',
      });
      const response = await api(`/provider/events?${query}`);
      setEvents(response?.data || []);
      setCategoryOptions(response?.categories || []);
      setCounts(response?.counts || {});
      setSummary(response?.summary || { total_events: 0, published_events: 0, attendees: 0, bookings: 0, revenue_by_currency: {} });
      setPagination(response?.pagination || { page, pageSize: 10, total: 0, totalPages: 1 });
    } catch (issue) {
      setLoadError(messageFrom(issue, 'Your events could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }, [api, filters, page, sort, status]);

  useEffect(() => { loadEvents(); }, [loadEvents, refreshKey]);

  const showToast = (type, message) => setToast({ type, message: t(message) });

  const loadDetail = useCallback(async (event) => {
    setDetailId(event.id);
    setDetail(null);
    setDetailError('');
    setDetailTab('overview');
    setAttendeeSearch('');
    setAttendeeBookingStatus('all');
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

  useEffect(() => {
    if (!initialEventId || !/^\d+$/.test(String(initialEventId))) return;
    loadDetail({ id: Number(initialEventId) });
  }, [initialEventId, loadDetail]);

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

  useEffect(() => {
    if (!createOnOpen) {
      autoCreateHandled.current = false;
      return;
    }
    if (autoCreateHandled.current) return;
    autoCreateHandled.current = true;
    openForm();
  }, [createOnOpen]);

  function updateField(key, value) {
    setForm((current) => ({ ...current, [key]: value }));
    setFieldErrors((current) => ({ ...current, [key]: undefined }));
  }

  function updateTicketType(index, key, value) {
    setForm((current) => ({
      ...current,
      ticketTypes: current.ticketTypes.map((ticket, ticketIndex) => (
        ticketIndex === index ? { ...ticket, [key]: value } : ticket
      )),
    }));
    setFieldErrors((current) => ({ ...current, ticketTypes: undefined }));
  }

  function addTicketType() {
    setForm((current) => ({
      ...current,
      ticketTypes: [...current.ticketTypes, {
        key: `new-ticket-${Date.now()}-${current.ticketTypes.length}`,
        name: '',
        description: '',
        price: '',
        capacity: '',
        salesStart: '',
        salesEnd: '',
        status: 'active',
      }],
    }));
  }

  function addImages(files) {
    const picked = [...files];
    const accepted = [];
    for (const file of picked) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
        showToast('error', `${file.name}: ${t('Choose a JPG, PNG, or WebP image.')}`);
      } else if (file.size > 5 * 1024 * 1024) {
        showToast('error', `${file.name}: ${t('Event images must be 5 MB or smaller.')}`);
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
        ticketPrice: form.ticketTypes.filter((ticket) => ticket.status === 'active').length
          ? Math.min(...form.ticketTypes.filter((ticket) => ticket.status === 'active').map((ticket) => Number(ticket.price)))
          : null,
        currency: form.currency,
        ticketTypes: form.ticketTypes.map((ticket) => ({
          ...(ticket.id ? { id: ticket.id } : {}),
          name: ticket.name.trim(),
          description: ticket.description.trim(),
          price: Number(ticket.price),
          capacity: Number(ticket.capacity),
          salesStart: ticket.salesStart || null,
          salesEnd: ticket.salesEnd || null,
          status: ticket.status,
        })),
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
      const imagesToUpload = form.galleryImages.filter((item) => item.file);
      if (imagesToUpload.length) setUploadProgress({ completed: 0, total: imagesToUpload.length });
      for (const [index, image] of imagesToUpload.entries()) {
        setUploadProgress({ completed: index, total: imagesToUpload.length, fileName: image.name });
        const media = await api(`/provider/events/${savedEvent.id}/media`, {
          method: 'POST',
          body: image.file,
          headers: { 'Content-Type': image.file.type },
        });
        const uploadedImage = { key: image.key, url: media?.data?.url };
        uploaded.push(uploadedImage);
        setUploadProgress({ completed: index + 1, total: imagesToUpload.length, fileName: image.name });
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
        setStatus('drafts');
      } else if (!editing) {
        setStatus('drafts');
      }
      setFormOpen(false);
      showToast('success', shouldPublish
        ? 'Event submitted for administrator review.'
        : editing ? 'Event changes saved.' : 'Event created as a draft.');
      setRefreshKey((current) => current + 1);
      onRefresh?.();
    } catch (issue) {
      showToast('error', messageFrom(issue, 'The event could not be saved.'));
    } finally {
      setUploadProgress(null);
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
        setStatus('drafts');
        setPage(1);
      } else if (action === '/cancel') {
        setStatus('cancelled');
        setPage(1);
      } else if (action === '/restore') {
        setStatus('all');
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

  async function archiveEvent(event) {
    setBusy(true);
    try {
      await api(`/provider/events/${event.id}`, { method: 'DELETE' });
      setArchiveTarget(null);
      setDetailId(null);
      setStatus('all');
      setPage(1);
      showToast('success', 'Event archived. Its history and records have been retained.');
      setRefreshKey((current) => current + 1);
      onRefresh?.();
    } catch (issue) {
      showToast('error', messageFrom(issue, 'The event could not be archived.'));
    } finally {
      setBusy(false);
    }
  }

  async function exportAttendance(event) {
    setBusy(true);
    try {
      const csv = await api(`/provider/events/${event.id}/attendees/export`, { responseType: 'blob' });
      const downloadUrl = URL.createObjectURL(csv instanceof Blob ? csv : new Blob([csv], { type: 'text/csv' }));
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = `event-${event.id}-attendance.csv`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
    } catch (issue) {
      showToast('error', messageFrom(issue, 'The attendance report could not be exported.'));
    } finally {
      setBusy(false);
    }
  }

  async function updateAttendeeAttendance(event, attendee, action) {
    setBusy(true);
    try {
      await api(`/provider/events/${event.id}/attendees/${attendee.id}/${action}`, { method: 'POST' });
      showToast('success', action === 'check-in' ? 'Attendee checked in.' : 'Attendee checked out.');
      setRefreshKey((current) => current + 1);
      await loadDetail(event);
    } catch (issue) {
      showToast('error', messageFrom(issue, 'Attendee attendance could not be updated.'));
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
  const hasAnyEvents = Number(summary.total_events || 0) > 0 || Number(counts.archived || 0) > 0;
  const filteredAttendees = detail?.attendees?.filter((attendee) => {
    const searchText = `${attendee.attendeeName} ${attendee.reference} ${attendee.ticket}`.toLocaleLowerCase();
    const matchesSearch = searchText.includes(attendeeSearch.trim().toLocaleLowerCase());
    const matchesStatus = attendeeBookingStatus === 'all' || attendee.bookingStatus === attendeeBookingStatus;
    return matchesSearch && matchesStatus;
  }) || [];
  const analytics = detail ? getEventAnalytics(detail.attendees) : null;
  const maxTrendValue = Math.max(1, ...(analytics?.trend || []).flatMap((point) => [point.registrations, point.checkIns]));

  return <section className="provider-event-management">
    <header className="provider-event-hero">
      <div>
        <p>{t('PROVIDER WORKSPACE')}</p>
        <h1>{t('Event Management')}</h1>
        <span>{t('Manage the events you host on EventHub.')}</span>
      </div>
      <button type="button" className="provider-event-primary" onClick={() => openForm()}><Plus size={18}/> {t('Create Event')}</button>
    </header>

    {toast && <div className={`provider-event-toast ${toast.type}`} role={toast.type === 'error' ? 'alert' : 'status'}>
      <span>{toast.message}</span><button type="button" aria-label={t('Dismiss notification')} onClick={() => setToast(null)}><X size={17}/></button>
    </div>}

    <section className="provider-event-metrics" aria-label={t('Event performance')}>
      <article><span className="provider-event-metric-icon blue"><CalendarDays size={19}/></span><div><small>{t('Total events')}</small><strong>{summary.total_events}</strong></div></article>
      <article><span className="provider-event-metric-icon green"><Check size={19}/></span><div><small>{t('Published events')}</small><strong>{summary.published_events}</strong></div></article>
      <article><span className="provider-event-metric-icon purple"><CalendarDays size={19}/></span><div><small>{t('Upcoming Events')}</small><strong>{counts.upcoming || 0}</strong></div></article>
      <article><span className="provider-event-metric-icon amber"><Pencil size={19}/></span><div><small>{t('Draft Events')}</small><strong>{counts.drafts || 0}</strong></div></article>
      <article><span className="provider-event-metric-icon green"><Check size={19}/></span><div><small>{t('Completed Events')}</small><strong>{counts.completed || 0}</strong></div></article>
      <article><span className="provider-event-metric-icon amber"><X size={19}/></span><div><small>{t('Cancelled Events')}</small><strong>{counts.cancelled || 0}</strong></div></article>
    </section>

    <nav className="provider-event-tabs" aria-label={t('Event status')}>
      {TABS.map(([key, label]) => <button type="button" key={key} className={status === key ? 'active' : ''} aria-current={status === key ? 'page' : undefined} onClick={() => { setStatus(key); setPage(1); }}>
        {t(label)}<span>{key === 'all' ? summary.total_events || 0 : counts[key] ?? 0}</span>
      </button>)}
    </nav>

    <section className="provider-event-toolbar" aria-label={t('Filter events')}>
      <label className="provider-event-search"><Search size={16}/><input aria-label={t('Search events')} placeholder={t('Search your events...')} value={filters.search} onChange={(event) => { setFilters((current) => ({ ...current, search: event.target.value })); setPage(1); }}/></label>
      <label><span className="sr-only">{t('Category')}</span><select aria-label={t('Filter by category')} value={filters.category} onChange={(event) => { setFilters((current) => ({ ...current, category: event.target.value })); setPage(1); }}><option value="">{t('All categories')}</option>{categoryOptions.map((category) => <option key={category}>{category}</option>)}</select></label>
      <label><span className="sr-only">{t('From date')}</span><input aria-label={t('Start date filter')} type="date" value={filters.from} onChange={(event) => { setFilters((current) => ({ ...current, from: event.target.value })); setPage(1); }}/></label>
      <label><span className="sr-only">{t('To date')}</span><input aria-label={t('End date filter')} type="date" value={filters.to} onChange={(event) => { setFilters((current) => ({ ...current, to: event.target.value })); setPage(1); }}/></label>
      <label className="provider-event-sort"><span className="sr-only">{t('Sort events')}</span><select aria-label={t('Sort events')} value={sort} onChange={(event) => { setSort(event.target.value); setPage(1); }}>
        <option value="date_asc">{t('Date: earliest first')}</option><option value="date_desc">{t('Date: latest first')}</option>
        <option value="newest">{t('Recently created')}</option><option value="oldest">{t('Oldest created')}</option>
      </select></label>
      <div className="provider-event-view-toggle" role="group" aria-label={t('Event layout')}>
        <button type="button" className={layout === 'grid' ? 'active' : ''} aria-pressed={layout === 'grid'} onClick={() => setLayout('grid')}>{t('Cards')}</button>
        <button type="button" className={layout === 'table' ? 'active' : ''} aria-pressed={layout === 'table'} onClick={() => setLayout('table')}>{t('Table')}</button>
        <button type="button" className={layout === 'calendar' ? 'active' : ''} aria-pressed={layout === 'calendar'} onClick={() => setLayout('calendar')}>{t('Calendar')}</button>
      </div>
      <button type="button" className="provider-event-refresh" aria-label={t('Refresh events')} title={t('Refresh events')} disabled={loading} onClick={loadEvents}><RefreshCw size={16}/> {t('Refresh')}</button>
    </section>

    {loading ? <EventSkeleton/> : loadError ? <section className="provider-event-empty" role="alert">
      <h2>{t('Events could not be loaded')}</h2><p>{t(loadError)}</p><button type="button" className="provider-event-secondary" onClick={loadEvents}>{t('Retry')}</button>
    </section> : !events.length ? <section className="provider-event-empty">
      <CalendarDays size={34}/><h2>{t(!hasAnyEvents ? 'Create your first event' : pagination.total === 0 && (filters.search || filters.category || filters.from || filters.to) ? 'No events match these filters' : 'No events in this status')}</h2>
      <p>{t(!hasAnyEvents ? 'Add your event details, capacity, and ticket information to get started.' : 'Try another status tab or adjust your filters.')}</p>
      {!hasAnyEvents && <button type="button" className="provider-event-primary" onClick={() => openForm()}><Plus size={17}/> {t('Create Event')}</button>}
    </section> : layout === 'calendar'
      ? <EventCalendar events={events} month={month} onMonthChange={setMonth} onOpen={loadDetail}/>
      : layout === 'grid'
        ? <section className="provider-event-grid" aria-label={t('Your events')}>
          {events.map((event) => <article className="provider-event-card" key={event.id}>
            <button type="button" className="provider-event-card-cover" onClick={() => loadDetail(event)} aria-label={t(`View ${event.title}`)}>
              {event.coverImageUrl
                ? <img src={providerImagePreview(event.coverImageUrl)} alt=""/>
                : <span><CalendarDays size={28}/></span>}
              <StatusBadge status={event.archived ? 'archived' : event.status}/>
            </button>
            <div className="provider-event-card-body">
              <span className="provider-event-card-category">{event.type || t('Event')}</span>
              <button type="button" className="provider-event-card-title" onClick={() => loadDetail(event)}>{event.title}</button>
              <p><CalendarDays size={14}/>{dateLabel(event.startDate, language)}</p>
              <p><MapPin size={14}/>{event.location || event.city || t('Location not set')}</p>
              <div className="provider-event-card-stats">
                <span><Users size={14}/>{event.bookedCount ?? 0}{event.capacity ? ` / ${event.capacity}` : ''} {t('tickets')}</span>
                <strong>{event.ticketPrice === null ? t('No tickets') : money(event.ticketPrice, event.currency, language)}</strong>
              </div>
              <div className="provider-event-card-actions">
                <button type="button" onClick={() => loadDetail(event)}><Eye size={15}/> {t('Details')}</button>
                {event.archived
                  ? <button type="button" disabled={busy} onClick={() => eventAction(event, '/restore', 'Event restored.')}><RotateCcw size={15}/> {t('Restore')}</button>
                  : <>
                    <button type="button" disabled={busy || ['completed', 'cancelled'].includes(event.status)} onClick={() => openForm(event)}><Pencil size={15}/> {t('Edit')}</button>
                    {['draft', 'rejected'].includes(event.status) && <button type="button" disabled={busy} onClick={() => setArchiveTarget(event)}><Archive size={15}/> {t('Archive')}</button>}
                  </>}
                <button type="button" aria-label={t(`Duplicate ${event.title}`)} disabled={busy} onClick={() => eventAction(event, '/duplicate', 'Draft copy created.')}><Copy size={15}/></button>
              </div>
            </div>
          </article>)}
        </section>
      : <section className="provider-event-table-wrap">
        <table className="provider-event-table">
          <thead><tr><th>{t('Event')}</th><th>{t('Date / Time')}</th><th>{t('Location')}</th><th>{t('Capacity')}</th><th>{t('Booked')}</th><th>{t('Price')}</th><th>{t('Status')}</th><th>{t('Actions')}</th></tr></thead>
          <tbody>{events.map((event) => <tr key={event.id}>
            <td><button type="button" className="provider-event-row-link" onClick={() => loadDetail(event)}>{event.coverImageUrl ? <img src={providerImagePreview(event.coverImageUrl)} alt=""/> : <span className="provider-event-thumb"><CalendarDays size={18}/></span>}<span><strong>{event.title}</strong><small>{event.type}</small></span></button></td>
            <td>{dateLabel(event.startDate, language)}</td><td><MapPin size={14}/>{event.location || event.city || t('Location not set')}</td>
            <td>{event.capacity ?? '—'}</td><td>{event.bookedCount ?? event.bookingCount ?? 0}</td>
            <td>{event.ticketPrice === null ? t('No tickets') : money(event.ticketPrice, event.currency, language)}</td><td><StatusBadge status={event.archived ? 'archived' : event.status}/></td>
            <td><div className="provider-event-row-actions">
              <button type="button" aria-label={t(`View ${event.title}`)} title={t('View')} onClick={() => loadDetail(event)}><Eye size={16}/></button>
              {event.archived
                ? <button type="button" aria-label={t('Restore')} title={t('Restore')} disabled={busy} onClick={() => eventAction(event, '/restore', 'Event restored.')}><RotateCcw size={16}/></button>
                : <>
                  <button type="button" aria-label={t(`Edit ${event.title}`)} title={t('Edit')} disabled={busy || ['completed', 'cancelled'].includes(event.status)} onClick={() => openForm(event)}><Pencil size={16}/></button>
                  {['draft', 'rejected'].includes(event.status) && <button type="button" aria-label={t(`Archive ${event.title}`)} title={t('Archive')} disabled={busy} onClick={() => setArchiveTarget(event)}><Archive size={16}/></button>}
                </>}
              <button type="button" aria-label={t(`Duplicate ${event.title}`)} title={t('Duplicate')} disabled={busy} onClick={() => eventAction(event, '/duplicate', 'Draft copy created.') }><Copy size={16}/></button>
              <button type="button" className="provider-event-more" aria-label={t(`More actions for ${event.title}`)} title={t('More actions')} onClick={() => loadDetail(event)}><ChevronDown size={16}/></button>
            </div></td>
          </tr>)}</tbody>
        </table>
      </section>}

    {!loading && !loadError && events.length > 0 && <footer className="provider-event-pagination">
      <span>{t('Showing')} {(currentPage - 1) * pagination.pageSize + 1}–{Math.min(currentPage * pagination.pageSize, pagination.total)} {t('of')} {pagination.total} {t('events')}</span>
      <div><button type="button" aria-label={t('Previous page')} disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}><ArrowLeft size={16}/></button><span>{t('Page')} {currentPage} {t('of')} {pagination.totalPages}</span><button type="button" aria-label={t('Next page')} disabled={currentPage >= pagination.totalPages} onClick={() => setPage(currentPage + 1)}><ArrowRight size={16}/></button></div>
    </footer>}

    <aside className="provider-event-create-banner">
      <div><CalendarDays size={35}/><span><strong>{t('Need to create a new event?')}</strong><small>{t('Plan your next event and reach more attendees.')}</small></span></div>
      <button type="button" className="provider-event-secondary" onClick={() => openForm()}>{t('Create Event')} <ArrowRight size={16}/></button>
    </aside>

    {formOpen && <div className="provider-event-overlay">
      <form className="provider-event-form" role="dialog" aria-modal="true" aria-labelledby="provider-event-form-title" onSubmit={saveEvent}>
        <header><div><p>{t('STEP')} {step + 1} {t('OF')} {STEPS.length}</p><h2 id="provider-event-form-title">{t(editing ? 'Edit Event' : 'Create an event')}</h2></div><button type="button" className="provider-event-icon-button" aria-label={t('Close event form')} disabled={busy} onClick={() => setFormOpen(false)}><X size={20}/></button></header>
        <nav className="provider-event-stepper" aria-label={t('Event form steps')}>{STEPS.map((label, index) => <button type="button" key={label} className={index === step ? 'active' : index < step ? 'complete' : ''} onClick={() => index < step && setStep(index)} aria-current={index === step ? 'step' : undefined}><span>{index < step ? <Check size={13}/> : index + 1}</span>{t(label)}</button>)}</nav>
        {step === 0 && <section className="provider-event-form-fields">
          <label>{t('Event name')}<input autoFocus required minLength="2" maxLength="180" value={form.title} onChange={(event) => updateField('title', event.target.value)}/>{fieldErrors.title && <small role="alert">{t(fieldErrors.title)}</small>}</label>
          <label>{t('Category')}<input required minLength="2" maxLength="80" placeholder={t('Wedding, conference, festival...')} value={form.type} onChange={(event) => updateField('type', event.target.value)}/>{fieldErrors.type && <small role="alert">{t(fieldErrors.type)}</small>}</label>
          <label className="wide">{t('Description')}<textarea rows="4" maxLength="10000" value={form.description} onChange={(event) => updateField('description', event.target.value)}/></label>
        </section>}
        {step === 1 && <section className="provider-event-form-fields">
          <label>{t('Start date and time')}<input type="datetime-local" required value={form.startDate} onChange={(event) => updateField('startDate', event.target.value)}/>{fieldErrors.startDate && <small role="alert">{t(fieldErrors.startDate)}</small>}</label>
          <label>{t('End date and time')}<input type="datetime-local" value={form.endDate} onChange={(event) => updateField('endDate', event.target.value)}/>{fieldErrors.endDate && <small role="alert">{t(fieldErrors.endDate)}</small>}</label>
          <label>{t('City')}<input required maxLength="120" value={form.city} onChange={(event) => updateField('city', event.target.value)}/>{fieldErrors.city && <small role="alert">{t(fieldErrors.city)}</small>}</label>
          <label>{t('Venue')}<input maxLength="180" value={form.venue} onChange={(event) => updateField('venue', event.target.value)}/></label>
        </section>}
        {step === 2 && <section className="provider-event-form-fields provider-event-pricing-step">
          <label>{t('Capacity')}<input type="number" min="1" max="1000000" value={form.capacity} onChange={(event) => updateField('capacity', event.target.value)}/>{fieldErrors.capacity && <small role="alert">{t(fieldErrors.capacity)}</small>}</label>
          <label>{t('Expected attendees')}<input type="number" min="1" max="100000" value={form.guestCount} onChange={(event) => updateField('guestCount', event.target.value)}/></label>
          <label>{t('Currency')}<select value={form.currency} onChange={(event) => updateField('currency', event.target.value)}><option value="ETB">ETB — {t('Ethiopian Birr')}</option><option value="USD">USD — {t('US Dollar')}</option><option value="EUR">EUR — {t('Euro')}</option></select></label>
          <div className="provider-ticket-types">
            <div className="provider-ticket-types-heading"><div><strong>{t('Ticket types')}</strong><small>{t('Set a price and capacity for each ticket category.')}</small></div><button type="button" className="provider-event-secondary" onClick={addTicketType}><Plus size={15}/> {t('Add ticket type')}</button></div>
            {form.ticketTypes.map((ticket, index) => <fieldset className="provider-ticket-type" key={ticket.key}>
              <legend>{ticket.name || `${t('Ticket type')} ${index + 1}`}</legend>
              <label>{t('Ticket name')}<input required maxLength="120" value={ticket.name} onChange={(event) => updateTicketType(index, 'name', event.target.value)}/></label>
              <label>{t('Price')}<input type="number" min="0" max="10000000" step="0.01" value={ticket.price} onChange={(event) => updateTicketType(index, 'price', event.target.value)}/></label>
              <label>{t('Ticket capacity')}<input type="number" min="1" max="1000000" value={ticket.capacity} onChange={(event) => updateTicketType(index, 'capacity', event.target.value)}/></label>
              <label>{t('Sales start')}<input type="datetime-local" value={ticket.salesStart} onChange={(event) => updateTicketType(index, 'salesStart', event.target.value)}/></label>
              <label>{t('Sales end')}<input type="datetime-local" value={ticket.salesEnd} onChange={(event) => updateTicketType(index, 'salesEnd', event.target.value)}/></label>
              <label>{t('Status')}<select value={ticket.status} onChange={(event) => updateTicketType(index, 'status', event.target.value)}><option value="active">{t('Available for sale')}</option><option value="inactive">{t('Not for sale')}</option></select></label>
              <label className="wide">{t('Description')}<textarea rows="2" maxLength="500" value={ticket.description} onChange={(event) => updateTicketType(index, 'description', event.target.value)}/></label>
              <button type="button" className="provider-event-danger" aria-label={t('Remove ticket type')} onClick={() => setForm((current) => ({ ...current, ticketTypes: current.ticketTypes.filter((_, ticketIndex) => ticketIndex !== index) }))}><X size={14}/> {t('Remove')}</button>
            </fieldset>)}
            {fieldErrors.ticketTypes && <small className="provider-event-field-error" role="alert">{t(fieldErrors.ticketTypes)}</small>}
            {!form.ticketTypes.length && <p className="provider-event-ticket-hint">{t('Add a ticket type to accept event registrations. Existing bookings and ticket history are preserved when a type is removed.')}</p>}
          </div>
        </section>}
        {step === 3 && <section className="provider-event-image-step">
          <label className="provider-event-upload"><ImagePlus size={25}/><strong>{t('Add event images')}</strong><small>{t('JPG, PNG, or WebP · up to 5 MB each · 12 images maximum')}</small><input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={busy} onChange={(event) => { addImages(event.target.files); event.target.value = ''; }}/></label>
          {uploadProgress && <div className="provider-event-upload-progress" role="status"><span>{t('Uploading image')} {uploadProgress.completed + 1} {t('of')} {uploadProgress.total}{uploadProgress.fileName ? ` — ${uploadProgress.fileName}` : ''}</span><progress max={uploadProgress.total} value={uploadProgress.completed}/></div>}
          <div className="provider-event-image-list">{form.galleryImages.map((image, index) => {
            const src = image.url || '';
            const coverKey = form.galleryImages.find((item) => item.url === form.coverImageUrl)?.key || form.coverImageUrl;
            return <article key={image.key}>
              {src && <img src={providerImagePreview(src)} alt={image.name}/>}
              <span><strong>{image.name}</strong><small>{coverKey === image.key ? t('Cover image') : `${t('Image')} ${index + 1}`}</small></span>
              <label><input type="radio" name="cover-image" checked={coverKey === image.key} onChange={() => updateField('coverImageUrl', image.key)}/> {t('Cover')}</label>
              <button type="button" aria-label={t('Move image up')} disabled={index === 0} onClick={() => reorderImage(index, -1)}><ArrowUp size={15}/></button>
              <button type="button" aria-label={t('Remove image')} onClick={() => setForm((current) => {
                const galleryImages = current.galleryImages.filter((item) => item.key !== image.key);
                return { ...current, galleryImages, coverImageUrl: current.coverImageUrl === image.key ? (galleryImages[0]?.url || galleryImages[0]?.key || '') : current.coverImageUrl };
              })}><X size={15}/></button>
            </article>;
          })}</div>
        </section>}
        {step === 4 && <section className="provider-event-review">
          <div><span>{t('Event')}</span><strong>{form.title || t('Untitled event')}</strong></div>
          <div><span>{t('Category')}</span><strong>{form.type || t('Not set')}</strong></div>
          <div><span>{t('Date and time')}</span><strong>{dateLabel(form.startDate, language)}</strong></div>
          <div><span>{t('Location')}</span><strong>{[form.venue, form.city].filter(Boolean).join(', ') || t('Not set')}</strong></div>
          <div><span>{t('Capacity')}</span><strong>{form.capacity || t('Not set')}</strong></div>
          <div><span>{t('Starting ticket price')}</span><strong>{form.ticketTypes.some((ticket) => ticket.status === 'active') ? money(Math.min(...form.ticketTypes.filter((ticket) => ticket.status === 'active').map((ticket) => Number(ticket.price))), form.currency, language) : t('No ticket sales')}</strong></div>
          <div><span>{t('Ticket types')}</span><strong>{form.ticketTypes.filter((ticket) => ticket.status === 'active').length}</strong></div>
          <p>{t('Submitting sends this event to an administrator for review. It will not be public until approved.')}</p>
        </section>}
        <footer><button type="button" className="provider-event-secondary" disabled={busy} onClick={() => step === 0 ? setFormOpen(false) : setStep((current) => current - 1)}>{step === 0 ? t('Cancel') : t('Back')}</button>
          {step === STEPS.length - 1 && (!editing || ['draft', 'rejected'].includes(editing.status))
            && <button type="button" className="provider-event-secondary" disabled={busy} onClick={(event) => {
              publishAfterSave.current = false;
              saveEvent(event, false);
            }}>{busy ? t('Saving...') : t('Save as draft')}</button>}
          <button type="submit" className="provider-event-primary" disabled={busy} onClick={() => {
            publishAfterSave.current = step === STEPS.length - 1
              && (!editing || ['draft', 'rejected'].includes(editing.status));
          }}>
            {busy ? t('Saving...') : step === STEPS.length - 1 ? (editing && !['draft', 'rejected'].includes(editing.status) ? t('Save changes') : t('Submit for review')) : t('Continue')}
            {step < STEPS.length - 1 && <ArrowRight size={16}/>}
          </button>
        </footer>
      </form>
    </div>}

    {detailId && <div className="provider-event-drawer-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setDetailId(null)}>
      <aside className="provider-event-drawer" role="dialog" aria-modal="true" aria-labelledby="provider-event-detail-title">
        <header><h2 id="provider-event-detail-title">{t('Event Details')}</h2><button type="button" className="provider-event-icon-button" aria-label={t('Close event details')} onClick={() => setDetailId(null)}><X size={20}/></button></header>
        {detailLoading ? <EventSkeleton/> : detailError ? <div className="provider-event-empty" role="alert"><p>{t(detailError)}</p><button type="button" className="provider-event-secondary" onClick={() => loadDetail({ id: detailId })}>{t('Retry')}</button></div> : detail && <>
          {detail.event.coverImageUrl && <img className="provider-event-detail-cover" src={providerImagePreview(detail.event.coverImageUrl)} alt=""/>}
          <div className="provider-event-detail-title"><div><h3>{detail.event.title}</h3><p>{detail.event.description || detail.event.type}</p></div><StatusBadge status={detail.event.archived ? 'archived' : detail.event.status}/></div>
          <div className="provider-event-detail-facts"><span><CalendarDays size={16}/>{dateLabel(detail.event.startDate, language)}</span><span><MapPin size={16}/>{detail.event.location || t('Location not set')}</span><span><Users size={16}/>{detail.event.bookedCount} / {detail.event.capacity ?? '—'} {t('booked')}</span></div>
          <div className="provider-event-detail-stats"><div><WalletCards size={17}/><span>{t('Revenue')}<strong>{money(detail.revenue.amount, detail.revenue.currency, language)}</strong></span></div><div><Users size={17}/><span>{t('Bookings')}<strong>{detail.event.bookingCount}</strong></span></div></div>
          <nav className="provider-event-detail-tabs" aria-label={t('Event detail sections')}>{[['overview', 'Overview'], ['attendees', 'Event Attendance'], ['analytics', 'Event Analytics'], ['revenue', 'Revenue'], ['history', 'History']].map(([key, label]) => <button type="button" className={detailTab === key ? 'active' : ''} key={key} onClick={() => setDetailTab(key)}>{t(label)}</button>)}</nav>
          <div className="provider-event-detail-content">
            {detailTab === 'overview' && <><p>{detail.event.description || t('No description added.')}</p><ul><li>{t('Venue')}: {detail.event.venue || t('Not set')}</li><li>{t('Category')}: {detail.event.type}</li><li>{t('Starting ticket price')}: {detail.event.ticketPrice === null ? t('No ticket sales') : money(detail.event.ticketPrice, detail.event.currency, language)}</li><li>{t('Capacity')}: {detail.event.capacity ?? t('Not set')}</li><li>{t('Confirmed tickets')}: {detail.attendance.registeredTickets}</li><li>{t('Checked in')}: {detail.attendance.checkedInTickets}</li><li>{t('Checked out')}: {detail.attendance.checkedOutTickets}</li></ul></>}
            {detailTab === 'attendees' && <div className="provider-event-attendance-panel">
              <div className="provider-event-attendance-heading"><div><strong>{t('Attendance')}</strong><small>{detail.attendance.checkedInTickets} {t('of')} {detail.attendance.registeredTickets} {t('confirmed tickets checked in')}</small></div><button type="button" className="provider-event-secondary" disabled={busy} onClick={() => exportAttendance(detail.event)}><Download size={15}/> {t('Export CSV')}</button></div>
              <div className="provider-event-attendee-filters">
                <label className="provider-event-search"><Search size={16}/><input aria-label={t('Search attendees')} placeholder={t('Search name, booking reference, or ticket')} value={attendeeSearch} onChange={(event) => setAttendeeSearch(event.target.value)}/></label>
                <label><span className="sr-only">{t('Filter attendee booking status')}</span><select aria-label={t('Filter attendee booking status')} value={attendeeBookingStatus} onChange={(event) => setAttendeeBookingStatus(event.target.value)}>
                  <option value="all">{t('All booking statuses')}</option><option value="confirmed">{t('Confirmed')}</option><option value="pending_payment">{t('Pending payment')}</option><option value="cancelled">{t('Cancelled')}</option>
                </select></label>
              </div>
              <div className="provider-event-attendees">{filteredAttendees.map((attendee) => <article key={attendee.id}>
                <div><strong>{attendee.attendeeName}</strong><small>{attendee.reference} · {attendee.ticket} × {attendee.quantity} · {t(attendee.paymentStatus)}</small></div>
                <div className="provider-event-attendance-actions">
                  <span className={`provider-event-attendance-status ${attendee.attendanceStatus}`}>{t(attendee.attendanceStatus.replaceAll('_', ' '))}</span>
                  {attendee.bookingStatus === 'confirmed' && attendee.attendanceStatus === 'registered'
                    && <button type="button" className="provider-event-secondary small" disabled={busy} onClick={() => updateAttendeeAttendance(detail.event, attendee, 'check-in')}>{t('Check in')}</button>}
                  {attendee.bookingStatus === 'confirmed' && attendee.attendanceStatus === 'checked_in'
                    && <button type="button" className="provider-event-secondary small" disabled={busy} onClick={() => updateAttendeeAttendance(detail.event, attendee, 'check-out')}>{t('Check out')}</button>}
                </div>
              </article>)}{!filteredAttendees.length && <p>{detail.attendees.length ? t('No attendees match these filters.') : t('No attendee bookings yet.')}</p>}</div>
            </div>}
            {detailTab === 'analytics' && analytics && <section className="provider-event-analytics">
              <h3>{t('Event Analytics')}</h3>
              <div className="provider-event-analytics-metrics">
                <article><span>{t('Registered tickets')}</span><strong>{analytics.registeredTickets}</strong></article>
                <article><span>{t('Checked-in tickets')}</span><strong>{analytics.checkedInTickets}</strong></article>
                <article><span>{t('Checked-out tickets')}</span><strong>{analytics.checkedOutTickets}</strong></article>
                <article><span>{t('Pending bookings')}</span><strong>{analytics.pendingBookings}</strong></article>
                <article><span>{t('Cancelled bookings')}</span><strong>{analytics.cancelledBookings}</strong></article>
                <article><span>{t('Attendance rate')}</span><strong>{analytics.registeredTickets ? `${Math.round((analytics.checkedInTickets / analytics.registeredTickets) * 100)}%` : '0%'}</strong></article>
              </div>
              <h4>{t('Registration and attendance · last 7 days')}</h4>
              <div className="provider-event-trend" role="img" aria-label={t('Daily registrations and check-ins for the last 7 days')}>
                {analytics.trend.map((point) => <div className="provider-event-trend-day" key={point.date.toISOString()}>
                  <div className="provider-event-trend-bars">
                    <span className="registration" title={`${t('Registrations')}: ${point.registrations}`} style={{ height: `${Math.max(point.registrations ? 6 : 0, (point.registrations / maxTrendValue) * 100)}%` }}/>
                    <span className="check-in" title={`${t('Check-ins')}: ${point.checkIns}`} style={{ height: `${Math.max(point.checkIns ? 6 : 0, (point.checkIns / maxTrendValue) * 100)}%` }}/>
                  </div>
                  <small>{new Intl.DateTimeFormat(language === 'am' ? 'am-ET' : 'en-ET', { weekday: 'short' }).format(point.date)}</small>
                  <span>{point.registrations} / {point.checkIns}</span>
                </div>)}
              </div>
              <p className="provider-event-trend-legend"><span className="registration"/> {t('Registrations')} <span className="check-in"/> {t('Check-ins')}</p>
            </section>}
            {detailTab === 'revenue' && <div className="provider-event-revenue"><strong>{money(detail.revenue.amount, detail.revenue.currency, language)}</strong><span>{t('Paid ticket revenue')}</span><p>{detail.revenue.paidOrders} {t('paid orders')} · {detail.revenue.pendingOrders} {t('pending')}</p></div>}
            {detailTab === 'history' && <ol className="provider-event-history">{detail.history.map((item) => <li key={item.id}><strong>{t(String(item.action).replaceAll('.', ' '))}</strong><span>{item.from_status ? `${t(item.from_status)} → ${t(item.to_status)}` : t(item.to_status)}</span><small>{dateLabel(item.created_at, language)}{item.actor_name ? ` · ${item.actor_name}` : ''}</small>{item.reason && <p>{item.reason}</p>}</li>)}{!detail.history.length && <li>{t('No edit history yet.')}</li>}</ol>}
          </div>
          <div className="provider-event-detail-actions">
            {detail.event.archived
              ? <button type="button" className="provider-event-primary" disabled={busy} onClick={() => eventAction(detail.event, '/restore', 'Event restored.')}><RotateCcw size={15}/> {t('Restore')}</button>
              : <>
                <button type="button" className="provider-event-secondary" disabled={busy || ['completed', 'cancelled'].includes(detail.event.status)} onClick={() => openForm(detail.event)}><Pencil size={15}/> {t('Edit')}</button>
                <button type="button" className="provider-event-secondary" disabled={busy} onClick={() => eventAction(detail.event, '/duplicate', 'Draft copy created.')}><Copy size={15}/> {t('Duplicate')}</button>
                {['draft', 'rejected'].includes(detail.event.status)
                  ? <>
                    <button type="button" className="provider-event-primary" disabled={busy} onClick={() => eventAction(detail.event, '/publish', 'Event submitted for administrator review.')}><Check size={15}/> {t('Submit for review')}</button>
                    <button type="button" className="provider-event-danger" disabled={busy} onClick={() => setArchiveTarget(detail.event)}><Archive size={15}/> {t('Archive')}</button>
                  </>
                  : ['active', 'published', 'upcoming', 'open', 'booked', 'in_progress'].includes(detail.event.status)
                    ? <button type="button" className="provider-event-secondary" disabled={busy} onClick={() => eventAction(detail.event, '/unpublish', 'Event unpublished.')}><X size={15}/> {t('Unpublish')}</button>
                    : null}
                {!['cancelled', 'completed'].includes(detail.event.status) && <button type="button" className="provider-event-danger" disabled={busy} onClick={() => { setCancelEvent(detail.event); setCancelReason(''); setCancelError(''); }}>{t('Cancel Event')}</button>}
              </>}
          </div>
        </>}
      </aside>
    </div>}

    {archiveTarget && <div className="provider-event-overlay">
      <section className="provider-event-confirm" role="dialog" aria-modal="true" aria-labelledby="provider-event-archive-title">
        <h2 id="provider-event-archive-title">{t('Archive this event?')}</h2>
        <p>{t('The event will be hidden from active lists. Its history and records will be retained, and you can restore it later. Events with bookings cannot be archived.')}</p>
        <footer><button type="button" className="provider-event-secondary" disabled={busy} onClick={() => setArchiveTarget(null)}>{t('Keep event')}</button><button type="button" className="provider-event-danger" disabled={busy} onClick={() => archiveEvent(archiveTarget)}>{busy ? t('Archiving...') : t('Archive event')}</button></footer>
      </section>
    </div>}

    {cancelEvent && <div className="provider-event-overlay">
      <form className="provider-event-confirm" role="dialog" aria-modal="true" aria-labelledby="provider-event-cancel-title" onSubmit={(event) => { event.preventDefault(); submitCancellation(cancelEvent); }}>
        <h2 id="provider-event-cancel-title">{t('Cancel Event')} — {cancelEvent.title}?</h2>
        <p>{t('Customers with bookings will be notified. Ticket refunds are not processed automatically.')}</p>
        <label>{t('Reason')}<textarea required minLength="5" maxLength="500" rows="4" value={cancelReason} onChange={(event) => { setCancelReason(event.target.value); setCancelError(''); }}/></label>
        {cancelError && <p role="alert">{t(cancelError)}</p>}
        <footer><button type="button" className="provider-event-secondary" disabled={busy} onClick={() => setCancelEvent(null)}>{t('Keep event')}</button><button type="submit" className="provider-event-danger" disabled={busy}>{busy ? t('Cancelling...') : t('Cancel event')}</button></footer>
      </form>
    </div>}
  </section>;
}
