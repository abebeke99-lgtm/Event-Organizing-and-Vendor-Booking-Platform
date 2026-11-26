import { useEffect, useState } from 'react';

const initialInvitation = { status: 'attending', attendingPartySize: 1 };

export default function GuestRsvpPage({ token, api }) {
  const [invitation, setInvitation] = useState(null);
  const [status, setStatus] = useState(initialInvitation.status);
  const [attendingPartySize, setAttendingPartySize] = useState(1);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    api(`/public/rsvp/${encodeURIComponent(token)}`)
      .then((response) => {
        if (!active) return;
        setInvitation(response.data);
        setStatus(response.data.status === 'declined' ? 'declined' : 'attending');
        setAttendingPartySize(response.data.attendingPartySize || 1);
      })
      .catch((issue) => {
        if (active) setError(issue.message || 'This invitation is unavailable or has expired.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [api, token]);

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await api(`/public/rsvp/${encodeURIComponent(token)}`, {
        method: 'PUT',
        body: JSON.stringify({
          status,
          ...(status === 'attending' ? { attendingPartySize: Number(attendingPartySize) } : {}),
        }),
      });
      setInvitation((current) => ({ ...current, ...response.data }));
      setNotice(status === 'attending' ? 'Your attendance has been confirmed.' : 'Your response has been recorded.');
    } catch (issue) {
      setError(issue.message || 'Your response could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <main className="page-shell"><div className="loading" role="status">Loading invitation…</div></main>;
  if (!invitation) return <main className="page-shell"><section className="panel" role="alert"><h1>Invitation unavailable</h1><p>{error}</p></section></main>;

  const eventDate = invitation.event.startDate
    ? new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'short', timeZone: 'Africa/Addis_Ababa' })
      .format(new Date(invitation.event.startDate))
    : 'To be confirmed';

  return <main className="page-shell">
    <section className="panel" style={{ maxWidth: 620, margin: '48px auto', padding: 28 }}>
      <p className="eyebrow">EVENTHUB · INVITATION</p>
      <h1>{invitation.event.title}</h1>
      <p>You are invited, {invitation.guestName}.</p>
      <dl>
        <div><dt>Date and time</dt><dd>{eventDate}</dd></div>
        <div><dt>Location</dt><dd>{[invitation.event.venue, invitation.event.city].filter(Boolean).join(', ') || 'To be confirmed'}</dd></div>
        <div><dt>Party size</dt><dd>Up to {invitation.invitedPartySize} {invitation.invitedPartySize === 1 ? 'guest' : 'guests'}</dd></div>
      </dl>
      {error && <p className="alert error" role="alert">{error}</p>}
      {notice && <p className="alert success" role="status">{notice}</p>}
      <form className="organizer-form" onSubmit={submit}>
        <label className="field"><span>Your response</span>
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="attending">Accept invitation</option>
            <option value="declined">Decline invitation</option>
          </select>
        </label>
        {status === 'attending' && <label className="field"><span>Number attending</span>
          <select value={attendingPartySize} onChange={(event) => setAttendingPartySize(event.target.value)}>
            {Array.from({ length: invitation.invitedPartySize }, (_, index) => index + 1)
              .map((count) => <option value={count} key={count}>{count}</option>)}
          </select>
        </label>}
        <button className="button" type="submit" disabled={saving}>
          {saving ? 'Saving…' : invitation.status === 'invited' ? 'Send RSVP' : 'Update RSVP'}
        </button>
      </form>
    </section>
  </main>;
}
