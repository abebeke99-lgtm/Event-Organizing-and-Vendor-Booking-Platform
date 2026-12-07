import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Clock3,
  FileText,
  Headphones,
  HelpCircle,
  LifeBuoy,
  LockKeyhole,
  Mail,
  MessageCircle,
  Paperclip,
  Plus,
  Search,
  Send,
  Ticket,
  X,
} from 'lucide-react';
import apiClient from './api/axios.js';
import './customerSupport.css';

const ticketCategories = [
  { value: 'bookings', label: 'Bookings' },
  { value: 'services', label: 'Services' },
  { value: 'payments', label: 'Payments' },
  { value: 'account', label: 'Account' },
  { value: 'events', label: 'Events' },
  { value: 'other', label: 'Other' },
];
const ticketStatuses = [
  { value: 'open', label: 'Open', icon: Ticket },
  { value: 'in_progress', label: 'In Progress', icon: Clock3 },
  { value: 'resolved', label: 'Resolved', icon: CheckCircle2 },
  { value: 'closed', label: 'Closed', icon: LockKeyhole },
];
const allowedAttachmentTypes = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);
const maxAttachmentBytes = 5 * 1024 * 1024;
const initialForm = { category: '', bookingId: '', subject: '', description: '' };

function errorText(error) {
  return error.response?.data?.error || error.message || 'Support could not be loaded. Please try again.';
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(String(value).replace(' ', 'T'));
  return Number.isNaN(date.getTime())
    ? String(value)
    : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function titleCase(value) {
  return String(value || '').replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function SupportSkeleton() {
  return (
    <div className="customer-support-skeleton" aria-label="Loading support" aria-busy="true">
      <div className="support-skeleton-summary">
        <span/><span/><span/>
      </div>
      <div className="support-skeleton-content">
        <span/><span/>
      </div>
    </div>
  );
}

function getTicketCounts(counts = {}) {
  return Object.fromEntries(ticketStatuses.map(({ value }) => [value, Number(counts[value] || 0)]));
}

function AttachmentLink({ ticketId, attachment, supportBasePath }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    setError('');
    try {
      const response = await apiClient.get(
        `${supportBasePath}/tickets/${ticketId}/attachments/${attachment.id}`,
        { responseType: 'blob' },
      );
      const url = URL.createObjectURL(response.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = attachment.original_name;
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

  return (
    <span className="support-attachment-item">
      <button className="support-attachment-link" type="button" disabled={busy} onClick={download}>
        <Paperclip size={14}/>{attachment.original_name}
      </button>
      {error && <span role="alert">{error}</span>}
    </span>
  );
}

function TicketDetails({ ticket, loading, error, onClose, onRefresh, onTicketChanged, onNotice, supportBasePath, mode }) {
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const active = ['open', 'in_progress'].includes(ticket?.status);

  async function submitReply(event) {
    event.preventDefault();
    const message = reply.trim();
    if (message.length < 5) return;
    setBusy(true);
    try {
      await apiClient.post(`${supportBasePath}/tickets/${ticket.id}/reply`, { message });
      setReply('');
      await onRefresh(ticket.id);
      await onTicketChanged();
      onNotice('Your reply was sent to EventHub Support.');
    } catch (issue) {
      onNotice('', errorText(issue));
    } finally {
      setBusy(false);
    }
  }

  async function changeStatus(action) {
    setBusy(true);
    try {
      await apiClient.post(`${supportBasePath}/tickets/${ticket.id}/${action}`);
      await onRefresh(ticket.id);
      await onTicketChanged();
      onNotice(action === 'close' ? 'Ticket closed.' : 'Ticket reopened.');
    } catch (issue) {
      onNotice('', errorText(issue));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="support-dialog-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section
        className="support-ticket-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="support-ticket-dialog-title"
        onKeyDown={(event) => event.key === 'Escape' && onClose()}
      >
        <header className="support-dialog-header">
          <div>
            <p className="eyebrow">MY SUPPORT TICKETS</p>
            <h2 id="support-ticket-dialog-title">{ticket?.reference || 'Ticket details'}</h2>
          </div>
          <button type="button" className="support-icon-button" aria-label="Close ticket details" onClick={onClose}><X size={19}/></button>
        </header>
        {loading ? <div className="support-detail-skeleton" role="status">Loading ticket conversation…</div>
          : error ? <div className="support-alert error" role="alert">{error}<button type="button" onClick={() => onRefresh(ticket?.id)}>Retry</button></div>
            : ticket && <>
              <div className="support-ticket-summary">
                <span className={`support-status-badge ${ticket.status}`}>{titleCase(ticket.status)}</span>
                <h3>{ticket.subject}</h3>
                <p>{ticket.categoryLabel || titleCase(ticket.category)} · {ticket.priority} priority · Updated {formatDate(ticket.lastUpdated)}</p>
                {ticket.bookingTitle && <p>Related event: {ticket.bookingTitle}</p>}
              </div>
              <div className="support-thread" aria-label="Ticket conversation">
                <article className={`support-thread-message ${mode}`}>
                  <div className="support-thread-author"><strong>You</strong><time>{formatDate(ticket.createdAt)}</time></div>
                  <p>{ticket.description}</p>
                </article>
                {(ticket.messages || []).map((message) => (
                  <article className={`support-thread-message ${message.senderRole}`} key={message.id}>
                    <div className="support-thread-author">
                      <strong>{message.senderRole === 'admin' ? message.senderName || 'EventHub Support' : 'You'}</strong>
                      <time>{formatDate(message.created_at)}</time>
                    </div>
                    <p>{message.message}</p>
                  </article>
                ))}
              </div>
              {ticket.attachments?.length > 0 && <div className="support-detail-attachments">
                <h3>Attachments</h3>
                {ticket.attachments.map((attachment) => <AttachmentLink key={attachment.id} ticketId={ticket.id} attachment={attachment} supportBasePath={supportBasePath}/>)}
              </div>}
              <section className="support-ticket-timeline" aria-label="Ticket status timeline">
                <h3>Status timeline</h3>
                {ticket.timeline?.length ? ticket.timeline.map((entry) => (
                  <div className="support-timeline-entry" key={entry.id}>
                    <span className="support-timeline-dot"/>
                    <p><strong>{titleCase(entry.action)}</strong><time>{formatDate(entry.created_at)}</time></p>
                    {entry.from_status && <small>{titleCase(entry.from_status)} → {titleCase(entry.to_status || entry.from_status)}</small>}
                  </div>
                )) : <p className="support-muted">No status updates yet.</p>}
              </section>
              {active ? <form className="support-reply-form" onSubmit={submitReply}>
                <label htmlFor="support-ticket-reply">Reply to support</label>
                <textarea
                  id="support-ticket-reply"
                  required
                  minLength={5}
                  maxLength={4000}
                  value={reply}
                  onChange={(event) => setReply(event.target.value)}
                  placeholder="Add a message to this conversation…"
                />
                <div className="support-dialog-actions">
                  <button className="button secondary" type="button" disabled={busy} onClick={() => changeStatus('close')}>Close ticket</button>
                  <button className="button" type="submit" disabled={busy || reply.trim().length < 5}>
                    <Send size={15}/>{busy ? 'Sending…' : 'Send reply'}
                  </button>
                </div>
              </form> : <div className="support-dialog-actions support-reopen-actions">
                <p>This ticket is {ticket.status}. Reopen it to continue the conversation.</p>
                <button className="button" type="button" disabled={busy} onClick={() => changeStatus('reopen')}>Reopen ticket</button>
              </div>}
            </>}
      </section>
    </div>
  );
}

export default function CustomerSupportWorkspace({ mode = 'customer' }) {
  const isProvider = mode === 'provider';
  const supportBasePath = isProvider ? '/provider/support' : '/customer/support';
  const [tickets, setTickets] = useState([]);
  const [counts, setCounts] = useState(getTicketCounts());
  const [bookings, setBookings] = useState([]);
  const [faqs, setFaqs] = useState([]);
  const [contact, setContact] = useState({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');
  const [faqCategory, setFaqCategory] = useState('All');
  const [activeTicket, setActiveTicket] = useState(null);
  const [ticketLoading, setTicketLoading] = useState(false);
  const [ticketError, setTicketError] = useState('');
  const [form, setForm] = useState(initialForm);
  const [files, setFiles] = useState([]);
  const formRef = useRef(null);
  const categoryRef = useRef(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [ticketResponse, faqResponse, contactResponse] = await Promise.all([
        apiClient.get(`${supportBasePath}/tickets`),
        apiClient.get(`${supportBasePath}/faqs`),
        apiClient.get('/contact'),
      ]);
      setTickets(Array.isArray(ticketResponse.data?.data) ? ticketResponse.data.data : []);
      setCounts(getTicketCounts(ticketResponse.data?.counts));
      setBookings(Array.isArray(ticketResponse.data?.bookings) ? ticketResponse.data.bookings : []);
      setFaqs(Array.isArray(faqResponse.data?.data) ? faqResponse.data.data : []);
      setContact(contactResponse.data?.data?.contact || {});
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setLoading(false);
    }
  }, [supportBasePath]);

  useEffect(() => { void loadData();   }, [loadData, supportBasePath]);

  const visibleFaqs = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return faqs.filter((faq) => (
      (faqCategory === 'All' || faq.category === faqCategory)
      && (!normalizedQuery || `${faq.question} ${faq.answer} ${faq.category}`.toLowerCase().includes(normalizedQuery))
    ));
  }, [faqCategory, faqs, query]);

  async function refreshTicket(id) {
    setTicketError('');
    try {
      const response = await apiClient.get(`${supportBasePath}/tickets/${id}`);
      setActiveTicket(response.data?.data || null);
    } catch (issue) {
      setTicketError(errorText(issue));
    }
  }

  async function openTicket(ticket) {
    setActiveTicket(ticket);
    setTicketLoading(true);
    setTicketError('');
    try {
      const response = await apiClient.get(`${supportBasePath}/tickets/${ticket.id}`);
      setActiveTicket(response.data?.data || ticket);
    } catch (issue) {
      setTicketError(errorText(issue));
    } finally {
      setTicketLoading(false);
    }
  }

  function setFeedback(successMessage, errorMessage = '') {
    setNotice(successMessage);
    setError(errorMessage);
  }

  function focusNewTicket() {
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    categoryRef.current?.focus({ preventScroll: true });
  }

  function selectFiles(event) {
    const selected = [...(event.target.files || [])];
    const invalid = selected.find((file) => !allowedAttachmentTypes.has(file.type) || file.size > maxAttachmentBytes);
    if (selected.length > 4) {
      setError('Choose up to four attachments.');
      setFiles([]);
      event.target.value = '';
      return;
    }
    if (invalid) {
      setError(invalid.size > maxAttachmentBytes
        ? 'Each attachment must be 5 MB or smaller.'
        : 'Attach only PDF, JPEG, PNG, or WebP files.');
      setFiles([]);
      event.target.value = '';
      return;
    }
    setError('');
    setFiles(selected);
  }

  async function createTicket(event) {
    event.preventDefault();
    const formElement = event.currentTarget;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const body = new FormData();
      body.append('category', form.category);
      if (form.bookingId) body.append('bookingId', form.bookingId);
      body.append('subject', form.subject);
      body.append('description', form.description);
      files.forEach((file) => body.append('attachments', file));
      const response = await apiClient.post(`${supportBasePath}/tickets`, body);
      setForm(initialForm);
      setFiles([]);
      formElement.reset();
      setNotice(`Ticket ${response.data?.data?.reference || ''} submitted. Support will follow up here.`.trim());
      await loadData();
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setBusy(false);
    }
  }

  const statusCounts = getTicketCounts(counts);
  const faqCategories = ['All', ...ticketCategories.filter(({ label }) => faqs.some((faq) => faq.category === label)).map(({ label }) => label)];

  return (
    <section className={`customer-workspace customer-support-workspace ${isProvider ? 'provider-support-workspace' : ''}`}>
      <header className="customer-support-hero">
        {isProvider && <span className="provider-support-title-icon" aria-hidden="true"><Headphones size={27}/></span>}
        <div>
          <p className="eyebrow">HELP AND SUPPORT</p>
          <h1>Support</h1>
          <p>{isProvider
            ? 'Get help, find answers and manage your support tickets.'
            : 'Find answers, get help from our team, and track your requests.'}</p>
        </div>
        {!isProvider && <div className="customer-support-hero-art" aria-hidden="true"><Headphones size={60}/><span><MessageCircle size={18}/></span></div>}
        <button className="button customer-support-new-ticket" type="button" onClick={focusNewTicket}><Plus size={18}/>New Ticket</button>
      </header>

      {notice && <div className="support-alert success" role="status">{notice}<button type="button" aria-label="Dismiss message" onClick={() => setNotice('')}><X size={15}/></button></div>}
      {error && <div className="support-alert error" role="alert">{error}<button className="support-retry" type="button" onClick={() => loadData()}>Retry</button><button type="button" aria-label="Dismiss error" onClick={() => setError('')}><X size={15}/></button></div>}

      {loading ? <SupportSkeleton /> : <>
        <div className="customer-support-summary">
          <section className="support-summary-card support-help-card">
            <span className="support-summary-icon"><Search size={20}/></span>
            <div className="support-summary-copy">
              <h2>Help Center</h2>
              <p>Search common questions and answers.</p>
              <label className="support-search-box">
                <Search size={17}/>
                <input aria-label="Search Help Center FAQs" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search FAQs…"/>
              </label>
            </div>
          </section>
          <section className="support-summary-card support-contact-card">
            <span className="support-summary-icon contact"><Mail size={20}/></span>
            <div className="support-summary-copy">
              <h2>Contact Support</h2>
              {contact.email
                ? <a href={`mailto:${contact.email}`}>{contact.email}</a>
                : <span className="support-muted">Email contact unavailable</span>}
              {contact.phone
                ? <a href={`tel:${String(contact.phone).replace(/[^\d+]/g, '')}`}>{contact.phone}</a>
                : <span className="support-muted">Phone contact unavailable</span>}
            </div>
          </section>
          <section className="support-summary-card support-counts-card" aria-label="Ticket status counts">
            {ticketStatuses.map(({ value, label, icon: Icon }) => (
              <div className={`support-count support-count-${value}`} key={value}>
                <Icon size={20}/>
                <strong>{statusCounts[value]}</strong>
                <span>{label}</span>
              </div>
            ))}
          </section>
        </div>

        <div className="customer-support-layout">
          <div className="customer-support-primary">
            <section className="panel support-faq-panel">
              <div className="support-section-heading">
                <h2><HelpCircle size={20}/>Frequently Asked Questions</h2>
                <span>{visibleFaqs.length} {visibleFaqs.length === 1 ? 'answer' : 'answers'}</span>
              </div>
              <label className="support-search-box support-faq-search">
                <Search size={17}/>
                <input aria-label="Search frequently asked questions" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search FAQs…"/>
              </label>
              <div className="support-faq-browser">
                <nav className="support-faq-categories" aria-label="FAQ categories">
                  {faqCategories.map((category) => {
                    const count = category === 'All' ? faqs.length : faqs.filter((faq) => faq.category === category).length;
                    return <button
                      type="button"
                      className={faqCategory === category ? 'active' : ''}
                      aria-pressed={faqCategory === category}
                      key={category}
                      onClick={() => setFaqCategory(category)}
                    >{category}<span>{count}</span></button>;
                  })}
                </nav>
                <div className="support-faq-list">
                  {visibleFaqs.map((faq) => (
                    <details className="support-faq-item" key={faq.id}>
                      <summary><span>{faq.question}</span><ChevronDown size={17}/></summary>
                      <p>{faq.answer}</p>
                    </details>
                  ))}
                  {!visibleFaqs.length && <div className="support-inline-empty" role="status">
                    <strong>No matching answers</strong>
                    <span>Try a different search or ask our team by creating a ticket.</span>
                  </div>}
                </div>
              </div>
            </section>

            <section className="panel support-tickets-panel">
              <div className="support-section-heading">
                <h2><Ticket size={20}/>My Tickets</h2>
                <span>{tickets.length} {tickets.length === 1 ? 'ticket' : 'tickets'}</span>
              </div>
              {tickets.length ? <div className="support-table-wrap">
                <table className="support-ticket-table">
                  <thead><tr>
                    <th scope="col">Ticket ID</th><th scope="col">Subject</th><th scope="col">Category</th>
                    <th scope="col">Priority</th><th scope="col">Status</th><th scope="col">Last updated</th><th scope="col">View</th>
                  </tr></thead>
                  <tbody>{tickets.map((ticket) => (
                    <tr key={ticket.id}>
                      <td><strong>{ticket.reference}</strong></td>
                      <td className="support-ticket-subject">{ticket.subject}</td>
                      <td>{titleCase(ticket.category)}</td>
                      <td><span className={`support-priority-badge ${ticket.priority}`}>{titleCase(ticket.priority)}</span></td>
                      <td><span className={`support-status-badge ${ticket.status}`}>{titleCase(ticket.status)}</span></td>
                      <td>{formatDate(ticket.lastUpdated)}</td>
                      <td><button className="support-view-ticket" type="button" onClick={() => openTicket(ticket)}><FileText size={15}/>View</button></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div> : <div className="support-inline-empty">
                <strong>You have no support tickets yet</strong>
                <span>Create a ticket and our support team will respond in your ticket conversation.</span>
                <button className="button secondary" type="button" onClick={focusNewTicket}>Create your first ticket</button>
              </div>}
            </section>
          </div>

          <form className="panel support-new-ticket-panel" ref={formRef} onSubmit={createTicket}>
            <header><span><LifeBuoy size={19}/></span><h2>New Ticket</h2></header>
            <div className="support-ticket-form-fields">
              <label className="field">
                <span>Category <b aria-hidden="true">*</b></span>
                <select ref={categoryRef} required value={form.category} onChange={(event) => setForm((current) => ({ ...current, category: event.target.value }))}>
                  <option value="" disabled>Select a category</option>
                  {ticketCategories.map(({ value, label }) => <option value={value} key={value}>{label}</option>)}
                </select>
              </label>
              <label className="field">
                <span>Related Booking <small>(optional)</small></span>
                <select value={form.bookingId} onChange={(event) => setForm((current) => ({ ...current, bookingId: event.target.value }))}>
                  <option value="">Select a booking</option>
                  {bookings.map((booking) => <option value={booking.id} key={booking.id}>{booking.title} · {booking.vendorName}</option>)}
                </select>
              </label>
              <label className="field">
                <span>Subject <b aria-hidden="true">*</b></span>
                <input required minLength={3} maxLength={180} value={form.subject} onChange={(event) => setForm((current) => ({ ...current, subject: event.target.value }))} placeholder="Enter ticket subject…"/>
              </label>
              <label className="field">
                <span>Description <b aria-hidden="true">*</b></span>
                <textarea required minLength={10} maxLength={10_000} value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} placeholder="Describe your issue in detail…"/>
              </label>
              <label className="field support-file-field">
                <span>Attachments <small>(optional)</small></span>
                <input type="file" accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf" multiple onChange={selectFiles}/>
                <small>Images or PDF · Up to 4 files · Max 5 MB each</small>
                {files.length > 0 && <span className="support-selected-files">{files.map((file) => file.name).join(', ')}</span>}
              </label>
            </div>
            <div className="support-form-actions">
              <button className="button secondary" type="reset" disabled={busy} onClick={() => { setForm(initialForm); setFiles([]); setError(''); }}>Clear</button>
              <button className="button" type="submit" disabled={busy || !form.category || form.subject.trim().length < 3 || form.description.trim().length < 10}>
                <Send size={15}/>{busy ? 'Submitting…' : 'Submit Ticket'}
              </button>
            </div>
          </form>
        </div>
      </>}

      {activeTicket && <TicketDetails
        ticket={activeTicket}
        loading={ticketLoading}
        error={ticketError}
        onClose={() => { setActiveTicket(null); setTicketError(''); }}
        onRefresh={refreshTicket}
        onTicketChanged={loadData}
        onNotice={setFeedback}
        supportBasePath={supportBasePath}
        mode={mode}
      />}
    </section>
  );
}
