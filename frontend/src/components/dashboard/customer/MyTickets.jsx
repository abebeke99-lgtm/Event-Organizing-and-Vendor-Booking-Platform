import { useEffect, useState, useRef } from 'react';
import apiClient from '../../../api/axios.js';
import { translate, useLanguage } from '../../../language.js';

const formatDate = (value) => {
  if (!value) return 'Date not set';
  const date = new Date(String(value).replace(' ', 'T'));
  return Number.isNaN(date.getTime())
    ? String(value)
    : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
};

function LoadingTickets() {
  return <section className="dashboard-skeleton" aria-label="Loading tickets" aria-busy="true"><div className="dashboard-skeleton-table"/></section>;
}

function EmptyTickets() {
  return (
    <section className="empty" role="status">
      <strong>No tickets found</strong>
    </section>
  );
}

function TicketStatusBadge({ status, paymentStatus }) {
  const normalizedStatus = (status || '').toLowerCase().replaceAll('_', '-');
  const normalizedPayment = (paymentStatus || '').toLowerCase().replaceAll('_', '-');

  if (normalizedStatus === 'confirmed' && normalizedPayment === 'paid') {
    return <span className="pill confirmed">Confirmed & Paid</span>;
  }
  if (normalizedStatus === 'under_review' || normalizedPayment === 'unpaid' || normalizedPayment === 'pending') {
    return <span className="pill pending">Payment Due</span>;
  }
  if (normalizedStatus === 'requested') {
    return <span className="pill requested">Requested</span>;
  }
  return <span className="pill">{String(status || paymentStatus || '').replaceAll('_', ' ')}</span>;
}

function mapTicket(row) {
  return {
    id: Number(row.id),
    reference: row.booking_reference || '—',
    eventTitle: row.event_title || '—',
    startDate: row.start_date || row.eventDate || '—',
    location: row.city || row.venue || '—',
    ticketName: row.ticket_name || '—',
    quantity: Number(row.quantity) || 1,
    unitPrice: Number(row.unit_price) || 0,
    totalAmount: Number(row.total_amount) || 0,
    paymentStatus: row.payment_status || '—',
    bookingStatus: row.booking_status || '—',
  };
}

export function MyTickets({ userId }) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const [tickets, setTickets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const requestId = useRef(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const id = requestId.current + 1;
    requestId.current = id;

    apiClient.get('/ticket-bookings/mine').then((response) => {
      if (active && response?.data) {
        setTickets(response.data.map(mapTicket));
      }
    }).catch((issue) => {
      if (active) setError(issue.message || 'Failed to load tickets.');
    }).finally(() => {
      if (active) setLoading(false);
    });

    return () => { active = false; };
  }, [userId]);

  function handleDetail(id) {
    window.dispatchEvent(new Event('eventhub:navigate', { detail: { path: `/customer/bookings/${id}` } }));
  }

  if (loading) return <LoadingTickets />;
  if (error && tickets.length === 0) {
    return (
      <section className="dashboard-error-card" role="alert">
        <strong>Failed to load tickets</strong>
        <p>{error}</p>
        <button className="button secondary" type="button" onClick={() => setError('')}>Retry</button>
      </section>
    );
  }
  if (tickets.length === 0) return <EmptyTickets />;

  const confirmedTickets = tickets.filter(
    (t) => String(t.bookingStatus).toLowerCase() === 'confirmed'
  );
  const paymentDueTickets = tickets.filter(
    (t) =>
      String(t.bookingStatus).toLowerCase() !== 'confirmed' &&
      (String(t.paymentStatus).toLowerCase() === 'unpaid' ||
        String(t.paymentStatus).toLowerCase() === 'pending')
  );

  return (
    <div className="customer-tickets-management">
      <header className="page-header">
        <h2>My Tickets</h2>
        <p>Your event tickets and bookings</p>
      </header>

      <section className="panel dashboard-filter" aria-label="Tickets filters">
        <div className="dashboard-filter-row">
          <div className="field">
            <label>{t('statusFilter')}</label>
            <select>
              <option value="">{t('showAll')}</option>
              <option value="confirmed">{t('confirmedTickets')}</option>
              <option value="payment-due">{t('paymentDueTickets')}</option>
            </select>
          </div>
        </div>
      </section>

      <section className="panel dashboard-table">
        <table>
          <thead>
            <tr>
              <th>{t('event')}</th>
              <th>{t('bookingRef')}</th>
              <th>{t('eventDate')}</th>
              <th>{t('ticketStatus')}</th>
              <th>{t('paymentStatus')}</th>
              <th>{t('actions')}</th>
            </tr>
          </thead>
          <tbody>
            {tickets.length > 0 ? (
              <>
                {confirmedTickets.map((ticket) => (
                  <tr key={ticket.id}>
                    <td>{ticket.eventTitle}</td>
                    <td>{ticket.reference}</td>
                    <td>{formatDate(ticket.startDate)}</td>
                    <td><span className="pill confirmed">Confirmed</span></td>
                    <td><span className="pill paid">Paid</span></td>
                    <td>
                      <button className="button tiny" onClick={() => handleDetail(ticket.id)}>
                        Details
                      </button>
                    </td>
                  </tr>
                ))}
                {paymentDueTickets.map((ticket) => (
                  <tr key={ticket.id}>
                    <td>{ticket.eventTitle}</td>
                    <td>{ticket.reference}</td>
                    <td>{formatDate(ticket.startDate)}</td>
                    <td><span className="pill pending">Payment Due</span></td>
                    <td><span className="pill unpaid">{String(ticket.paymentStatus).replaceAll('_', ' ')}</span></td>
                    <td>
                      <button className="button tiny" onClick={() => handleDetail(ticket.id)}>
                        Details
                      </button>
                    </td>
                  </tr>
                ))}
              </>
            ) : (
              <tbody>
                <tr>
                  <td colSpan={6} className="empty">
                    {confirmedTickets.length === 0 ? <p>{t('noConfirmedTickets')}</p> : ''}
                    {paymentDueTickets.length === 0 ? <p>{t('noPaymentDueTickets')}</p> : ''}
                  </td>
                </tr>
              </tbody>
            )}
          </tbody>
        </table>
      </section>

      {error && <div className="dashboard-error-card" role="alert"><strong>Error:</strong> {error}</div>}
    </div>
  );
}
