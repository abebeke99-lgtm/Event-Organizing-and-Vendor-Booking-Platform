import { useEffect, useState } from 'react';
import './providerEventWorkspace.css';

const emptyGuestForm = {
  fullName: '',
  email: '',
  phone: '',
  invitedPartySize: '1',
  notes: '',
  dietaryRequirements: '',
};

function EmptyState({ children }) {
  return <div className="empty panel"><strong>{children}</strong></div>;
}

export default function EventGuestManagement({ api, events = [] }) {
  const [selectedEventId, setSelectedEventId] = useState('');
  const [resource, setResource] = useState(null);
  const [guestForm, setGuestForm] = useState(emptyGuestForm);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const eventId = events.some((event) => String(event.id) === selectedEventId)
    ? selectedEventId
    : String(events[0]?.id || '');

  useEffect(() => {
    if (eventId && eventId !== selectedEventId) setSelectedEventId(eventId);
  }, [eventId, selectedEventId]);

  useEffect(() => {
    let active = true;
    if (!eventId) {
      setResource(null);
      setLoading(false);
      return () => { active = false; };
    }
    setLoading(true);
    setError('');
    api(`/platform/event-planning/events/${eventId}/guests`)
      .then((response) => {
        if (active) setResource(response.data);
      })
      .catch((issue) => {
        if (active) setError(issue.message || 'Guest list could not be loaded.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [api, eventId, refreshKey]);

  async function saveGuest(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await api(`/platform/event-planning/events/${eventId}/guests`, {
        method: 'POST',
        body: JSON.stringify({ ...guestForm, invitedPartySize: Number(guestForm.invitedPartySize) }),
      });
      setGuestForm(emptyGuestForm);
      setNotice(response.warning || 'Guest invitation saved and email sent.');
      setRefreshKey((key) => key + 1);
    } catch (issue) {
      setError(issue.message || 'Guest invitation could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  async function mutateGuest(action, successMessage) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await action();
      setNotice(response?.warning || successMessage);
      setRefreshKey((key) => key + 1);
    } catch (issue) {
      setError(issue.message || 'The guest list could not be updated.');
    } finally {
      setBusy(false);
    }
  }

  return <section className="organizer-shell organizer-workspace">
    <div className="page-heading organizer-workspace-heading">
      <div>
        <p className="eyebrow">EVENT PLANNING</p>
        <h2>Guest list and RSVPs</h2>
        <p className="muted">Invite event guests, track confirmed attendance, and resend failed invitations.</p>
      </div>
    </div>
    {error && <div className="alert error" role="alert">{error}</div>}
    {notice && <div className="alert success" role="status">{notice}</div>}
    {events.length
      ? <label className="organizer-compact-field"><span>Event</span>
        <select value={eventId} onChange={(event) => setSelectedEventId(event.target.value)}>
          {events.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
      </label>
      : <EmptyState>Create an event before inviting guests.</EmptyState>}
    {eventId && <>
      {loading ? <div className="loading" role="status">Loading guest list…</div> : <>
        <div className="metric-grid">
          <article className="metric-card"><p>Invited</p><strong>{resource?.summary?.total || 0}</strong></article>
          <article className="metric-card"><p>Awaiting response</p><strong>{resource?.summary?.invited || 0}</strong></article>
          <article className="metric-card"><p>Attending</p><strong>{resource?.summary?.attending || 0}</strong></article>
          <article className="metric-card"><p>Confirmed guest count</p><strong>{resource?.summary?.attendee_count || 0}</strong></article>
        </div>
        <form className="panel organizer-form" onSubmit={saveGuest}>
          <h3>Invite a guest</h3>
          <div className="organizer-inline-fields">
            <label className="field"><span>Full name</span><input required minLength="2" maxLength="160" value={guestForm.fullName} onChange={(event) => setGuestForm((current) => ({ ...current, fullName: event.target.value }))}/></label>
            <label className="field"><span>Email</span><input required type="email" maxLength="254" value={guestForm.email} onChange={(event) => setGuestForm((current) => ({ ...current, email: event.target.value }))}/></label>
          </div>
          <div className="organizer-inline-fields">
            <label className="field"><span>Phone (optional)</span><input maxLength="32" value={guestForm.phone} onChange={(event) => setGuestForm((current) => ({ ...current, phone: event.target.value }))}/></label>
            <label className="field"><span>Invited party size</span><input required type="number" min="1" max="20" value={guestForm.invitedPartySize} onChange={(event) => setGuestForm((current) => ({ ...current, invitedPartySize: event.target.value }))}/></label>
          </div>
          <div className="organizer-inline-fields">
            <label className="field"><span>Dietary requirements</span><input maxLength="500" value={guestForm.dietaryRequirements} onChange={(event) => setGuestForm((current) => ({ ...current, dietaryRequirements: event.target.value }))}/></label>
            <label className="field"><span>Organizer notes</span><input maxLength="1000" value={guestForm.notes} onChange={(event) => setGuestForm((current) => ({ ...current, notes: event.target.value }))}/></label>
          </div>
          <button className="button" disabled={busy}>{busy ? 'Saving…' : 'Add guest and send invitation'}</button>
        </form>
        <section className="panel">
          <h3>Guests</h3>
          {(resource?.guests || []).map((guest) => <article className="list-card" key={guest.id}>
            <div>
              <strong>{guest.fullName}</strong>
              <small>{guest.email}{guest.phone ? ` · ${guest.phone}` : ''}</small>
              <small>{guest.status === 'attending' ? `${guest.attendingPartySize} attending` : guest.status} · invitation {guest.invitationDeliveryStatus}</small>
              {guest.dietaryRequirements && <small>Dietary: {guest.dietaryRequirements}</small>}
            </div>
            <div className="organizer-market-actions">
              {guest.invitationDeliveryStatus !== 'sent' && <button className="button secondary small" type="button" disabled={busy}
                onClick={() => mutateGuest(
                  () => api(`/platform/event-planning/events/${eventId}/guests/${guest.id}/resend`, { method: 'POST' }),
                  'Invitation email sent.',
                )}>Retry invite</button>}
              <button className="icon-button" type="button" aria-label={`Remove ${guest.fullName}`} disabled={busy}
                onClick={() => mutateGuest(
                  () => api(`/platform/event-planning/events/${eventId}/guests/${guest.id}`, { method: 'DELETE' }),
                  'Guest removed from the event.',
                )}>Remove</button>
            </div>
          </article>)}
          {!resource?.guests?.length && <EmptyState>No guests invited yet.</EmptyState>}
        </section>
      </>}
    </>}
  </section>;
}
