import { useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  BellRing,
  BriefcaseBusiness,
  CalendarDays,
  Check,
  CircleDollarSign,
  Clock3,
  Star,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import apiClient from '../../../api/axios.js';
import './ProviderDashboardOverview.css';

const STATUS_COLORS = {
  accepted: '#2f80ed',
  confirmed: '#2f80ed',
  requested: '#ff9c2a',
  under_review: '#ff9c2a',
  quoted: '#ff9c2a',
  completed: '#39c99a',
  rejected: '#aeb9ca',
  cancelled: '#aeb9ca',
};

function firstName(user) {
  return String(user?.name || user?.full_name || '').trim().split(/\s+/)[0] || 'there';
}

function formatMoney(value, currency) {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(Number(value) || 0);
  } catch {
    return `${currency} ${Number(value || 0).toLocaleString()}`;
  }
}

function formatDate(value, options = { dateStyle: 'medium' }) {
  if (!value) return 'Date not set';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Date not set'
    : new Intl.DateTimeFormat(undefined, options).format(date);
}

function timeAgo(value) {
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return '';
  const minutes = Math.round((timestamp - Date.now()) / 60000);
  const units = [['year', 525600], ['month', 43200], ['day', 1440], ['hour', 60], ['minute', 1]];
  const [unit, size] = units.find(([, unitSize]) => Math.abs(minutes) >= unitSize) || units[4];
  return new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(
    Math.round(minutes / size),
    unit,
  );
}

function DashboardSkeleton() {
  return <section className="provider-overview" aria-label="Loading provider dashboard" aria-busy="true">
    <div className="provider-overview-skeleton provider-overview-welcome-skeleton"/>
    <div className="provider-overview-stats">
      {Array.from({ length: 4 }, (_, index) => <div className="provider-overview-skeleton provider-overview-stat-skeleton" key={index}/>)}
    </div>
    <div className="provider-overview-grid">
      {Array.from({ length: 6 }, (_, index) => <div className="provider-overview-skeleton provider-overview-panel-skeleton" key={index}/>)}
    </div>
  </section>;
}

function SectionTitle({ icon: Icon, children, action }) {
  return <div className="provider-overview-section-title">
    <h2><Icon size={18}/>{children}</h2>
    {action}
  </div>;
}

function EmptyState({ children }) {
  return <p className="provider-overview-empty">{children}</p>;
}

function statusLabel(status) {
  return String(status || '').replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export default function ProviderDashboardOverview({
  user,
  hasServiceCapability,
  hasEventCapability,
  onNavigate,
}) {
  const [range, setRange] = useState('7d');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [actionId, setActionId] = useState(null);
  const [actionError, setActionError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    async function loadOverview() {
      setLoading(true);
      setError('');
      try {
        const response = await apiClient.get('/provider/dashboard/overview', {
          params: { range },
          signal: controller.signal,
        });
        setData(response.data?.data || null);
      } catch (requestError) {
        if (requestError.name !== 'CanceledError' && requestError.code !== 'ERR_CANCELED') {
          setError(requestError.message || 'We could not load your dashboard. Please try again.');
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    loadOverview();
    return () => controller.abort();
  }, [range, refreshKey]);

  async function updateBookingStatus(bookingId, status) {
    setActionId(bookingId);
    setActionError('');
    try {
      await apiClient.patch(`/platform/bookings/${bookingId}/status`, {
        status,
        ...(status === 'rejected' ? { reason: 'Unable to accommodate this request.' } : {}),
      });
      setRefreshKey((current) => current + 1);
    } catch (requestError) {
      setActionError(requestError.message || 'The booking could not be updated. Please retry.');
    } finally {
      setActionId(null);
    }
  }

  if (loading) return <DashboardSkeleton/>;
  if (error) return <section className="provider-overview-error" role="alert">
    <Activity size={25}/>
    <h1>Your dashboard could not be loaded</h1>
    <p>{error}</p>
    <button className="button" type="button" onClick={() => setRefreshKey((current) => current + 1)}>Retry</button>
  </section>;

  const stats = data?.stats || {};
  const currency = data?.currency || 'ETB';
  const requests = data?.pendingRequests || [];
  const events = data?.upcomingEvents || [];
  const reviews = data?.reviews || [];
  const activity = data?.activity || [];
  const statusRows = data?.bookingsByStatus || [];
  const totalStatusBookings = statusRows.reduce((total, row) => total + row.count, 0);
  const statCards = [
    { label: 'Total Bookings', value: stats.totalBookings ?? 0, note: 'Bookings across your services', icon: CalendarDays, color: 'blue' },
    { label: 'Pending Requests', value: stats.pendingRequests ?? 0, note: 'Requests awaiting your response', icon: BellRing, color: 'orange' },
    { label: 'Revenue This Month', value: formatMoney(stats.revenueThisMonth, currency), note: 'Paid bookings this month', icon: CircleDollarSign, color: 'green' },
    { label: 'Average Rating', value: Number(stats.averageRating || 0).toFixed(1), note: 'From published customer reviews', icon: Star, color: 'purple' },
  ];

  return <section className="provider-overview">
    <header className="provider-overview-welcome">
      <div>
        <p className="provider-overview-eyebrow">PROVIDER DASHBOARD</p>
        <h1>Welcome back, {firstName(user)}!</h1>
        <p>Manage your services, bookings and grow your business.</p>
      </div>
    </header>

    <section className="provider-overview-stats" aria-label="Business summary">
      {statCards.map(({ label, value, note, icon: Icon, color }) => <article className={`provider-overview-stat provider-overview-stat-${color}`} key={label}>
        <span className="provider-overview-stat-icon"><Icon size={21}/></span>
        <div><strong>{value}</strong><span>{label}</span><small>{note}</small></div>
      </article>)}
    </section>

    <div className="provider-overview-grid">
      <section className="provider-overview-panel provider-overview-revenue">
        <SectionTitle icon={TrendingUp}>Revenue Overview</SectionTitle>
        <div className="provider-overview-toolbar">
          <span className="provider-overview-legend"><i className="revenue-dot"/>Revenue <i className="bookings-dot"/>Bookings</span>
          <div className="provider-overview-range" aria-label="Revenue chart range">
            {['7d', '30d', '12m'].map((option) => <button
              type="button"
              key={option}
              className={range === option ? 'selected' : ''}
              aria-pressed={range === option}
              onClick={() => setRange(option)}
            >{option}</button>)}
          </div>
        </div>
        {data?.revenue?.length ? <div className="provider-overview-chart">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data.revenue} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid stroke="#e9eef5" strokeDasharray="3 3" vertical={false}/>
              <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fill: '#718099', fontSize: 11 }}/>
              <YAxis yAxisId="revenue" axisLine={false} tickLine={false} tick={{ fill: '#718099', fontSize: 10 }} tickFormatter={(value) => Number(value).toLocaleString()}/>
              <YAxis yAxisId="bookings" orientation="right" hide allowDecimals={false}/>
              <Tooltip formatter={(value, name) => name === 'Revenue' ? formatMoney(value, currency) : [value, name]}/>
              <Bar yAxisId="bookings" dataKey="bookings" name="Bookings" fill="#9a7cf5" radius={[4, 4, 0, 0]} maxBarSize={28}/>
              <Area yAxisId="revenue" dataKey="revenue" name="Revenue" type="monotone" stroke="#1678f2" strokeWidth={3} fill="#1678f2" fillOpacity={0.1} dot={{ r: 3, fill: '#1678f2' }}/>
            </ComposedChart>
          </ResponsiveContainer>
        </div> : <EmptyState>No paid revenue is available for this period.</EmptyState>}
      </section>

      <section className="provider-overview-panel">
        <SectionTitle icon={BriefcaseBusiness}>Bookings by Status</SectionTitle>
        {statusRows.length ? <div className="provider-overview-status">
          <div className="provider-overview-donut">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={statusRows} dataKey="count" nameKey="status" innerRadius="62%" outerRadius="88%" paddingAngle={2} stroke="none">
                  {statusRows.map((row) => <Cell key={row.status} fill={STATUS_COLORS[row.status] || '#aeb9ca'}/>)}
                </Pie>
                <Tooltip formatter={(value, name) => [value, statusLabel(name)]}/>
              </PieChart>
            </ResponsiveContainer>
            <span><strong>{totalStatusBookings}</strong><small>Total</small></span>
          </div>
          <ul className="provider-overview-status-list">
            {statusRows.map((row) => <li key={row.status}>
              <span><i style={{ backgroundColor: STATUS_COLORS[row.status] || '#aeb9ca' }}/>{statusLabel(row.status)}</span>
              <strong>{row.count}</strong>
            </li>)}
          </ul>
        </div> : <EmptyState>No bookings to summarize yet.</EmptyState>}
      </section>

      <section className="provider-overview-panel">
        <SectionTitle icon={BellRing} action={hasServiceCapability && <button className="provider-overview-link" type="button" onClick={() => onNavigate('services', 'requests')}>View all <ArrowRight size={14}/></button>}>
          Pending Booking Requests
        </SectionTitle>
        {actionError && <p className="provider-overview-action-error" role="alert">{actionError}</p>}
        {requests.length ? <div className="provider-overview-request-list">
          {requests.map((request) => <article className="provider-overview-request" key={request.id}>
            <span className="provider-overview-request-icon"><CalendarDays size={18}/></span>
            <div className="provider-overview-request-copy">
              <strong>{request.service}</strong>
              <small>{request.event} · {formatDate(request.eventDate)} · {request.customer}</small>
            </div>
            <strong className="provider-overview-request-amount">{formatMoney(request.amount, request.currency)}</strong>
            <div className="provider-overview-request-actions">
              <button className="provider-overview-accept" type="button" disabled={actionId !== null} onClick={() => updateBookingStatus(request.id, 'accepted')} aria-label={`Accept booking from ${request.customer}`}>
                <Check size={15}/>Accept
              </button>
              <button className="provider-overview-decline" type="button" disabled={actionId !== null} onClick={() => updateBookingStatus(request.id, 'rejected')} aria-label={`Decline booking from ${request.customer}`}>
                <X size={15}/>Decline
              </button>
            </div>
          </article>)}
        </div> : <EmptyState>No pending booking requests.</EmptyState>}
      </section>

      <section className="provider-overview-panel">
        <SectionTitle icon={CalendarDays} action={hasEventCapability && <button className="provider-overview-link" type="button" onClick={() => onNavigate('events', 'events')}>View all <ArrowRight size={14}/></button>}>
          Upcoming Events
        </SectionTitle>
        {events.length ? <div className="provider-overview-event-list">
          {events.slice(0, 5).map((event) => <article className="provider-overview-event" key={event.id}>
            <span className="provider-overview-event-icon"><CalendarDays size={17}/></span>
            <div><strong>{event.title}</strong><small>{formatDate(event.startDate)}{event.location ? ` · ${event.location}` : ''}</small></div>
            <span className="provider-overview-upcoming">Upcoming</span>
          </article>)}
        </div> : <EmptyState>No upcoming events yet.</EmptyState>}
      </section>

      <section className="provider-overview-panel">
        <SectionTitle icon={Star} action={hasServiceCapability && <button className="provider-overview-link" type="button" onClick={() => onNavigate('services', 'reviews')}>View all <ArrowRight size={14}/></button>}>
          Recent Reviews
        </SectionTitle>
        {reviews.length ? <div className="provider-overview-review-list">
          {reviews.slice(0, 4).map((review) => <article className="provider-overview-review" key={review.id}>
            <div className="provider-overview-review-avatar"><Users size={18}/></div>
            <div className="provider-overview-review-copy">
              <div><strong>{review.customer}</strong><span className="provider-overview-stars" aria-label={`${review.rating} out of 5 stars`}>{'★'.repeat(Math.max(0, Math.min(5, review.rating)))}</span></div>
              <p>{review.comment || `Reviewed ${review.service}.`}</p>
            </div>
            <time>{formatDate(review.createdAt)}</time>
          </article>)}
        </div> : <EmptyState>No reviews have been published yet.</EmptyState>}
      </section>

      <section className="provider-overview-panel">
        <SectionTitle icon={Activity} action={<span className="provider-overview-link provider-overview-static-link">Recent</span>}>
          Recent Activity
        </SectionTitle>
        {activity.length ? <ol className="provider-overview-activity">
          {activity.map((entry) => <li key={entry.id}>
            <span className="provider-overview-activity-icon">{entry.type === 'payment' ? <CircleDollarSign size={16}/> : entry.type === 'review' ? <Star size={16}/> : <BellRing size={16}/>}</span>
            <div><strong>{entry.title}</strong><p>{entry.description}</p><time><Clock3 size={12}/>{timeAgo(entry.createdAt)}</time></div>
          </li>)}
        </ol> : <EmptyState>New bookings, payments and reviews will appear here.</EmptyState>}
      </section>
    </div>
  </section>;
}
