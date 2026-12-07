import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Bell,
  CalendarDays,
  CalendarRange,
  CheckCircle2,
  ClipboardCheck,
  CreditCard,
  Heart,
  MapPin,
  MessageSquare,
  Megaphone,
  Sparkles,
  Zap,
} from 'lucide-react';
import apiClient from '../../../api/axios.js';
import { formatCustomerMoney } from '../../../customerMoney.js';
import './CustomerDashboardOverview.css';

function firstName(user) {
  return String(user?.name || user?.full_name || '').trim().split(/\s+/)[0] || 'there';
}

function formatDate(value) {
  if (!value) return 'Date to be confirmed';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Date to be confirmed'
    : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date);
}

function timeAgo(value) {
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return '';
  const minutes = Math.round((timestamp - Date.now()) / 60000);
  const units = [
    ['year', 525600],
    ['month', 43200],
    ['day', 1440],
    ['hour', 60],
    ['minute', 1],
  ];
  const [unit, size] = units.find(([, unitSize]) => Math.abs(minutes) >= unitSize) || units[4];
  return new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(
    Math.round(minutes / size),
    unit,
  );
}

function resolveImageUrl(path) {
  const baseUrl = apiClient.defaults.baseURL;
  return path?.startsWith('/api/') && baseUrl && !baseUrl.startsWith('/')
    ? new URL(path, baseUrl).toString()
    : path;
}

function DashboardImage({ src, alt, className, fallback }) {
  const [failed, setFailed] = useState(!src);
  useEffect(() => setFailed(!src), [src]);
  return src && !failed
    ? <img className={className} src={resolveImageUrl(src)} alt={alt} loading="lazy" onError={() => setFailed(true)} />
    : <div className={`${className} eventhub-dashboard-image-fallback`} role="img" aria-label={alt || 'Image unavailable'}>{fallback}</div>;
}

function SectionTitle({ icon: Icon, children, action }) {
  return <div className="eventhub-dashboard-section-title">
    <h2><Icon size={18}/>{children}</h2>
    {action}
  </div>;
}

function DashboardSkeleton() {
  return <div className="eventhub-dashboard-overview" aria-label="Loading dashboard" aria-busy="true">
    <div className="eventhub-dashboard-skeleton eventhub-dashboard-welcome-skeleton"/>
    <div className="eventhub-dashboard-stats">
      {Array.from({ length: 4 }, (_, index) => <div className="eventhub-dashboard-skeleton eventhub-dashboard-stat-skeleton" key={index}/>)}
    </div>
    <div className="eventhub-dashboard-main-grid">
      {Array.from({ length: 2 }, (_, index) => <div className="eventhub-dashboard-skeleton eventhub-dashboard-panel-skeleton" key={index}/>)}
    </div>
    <div className="eventhub-dashboard-skeleton eventhub-dashboard-panel-skeleton"/>
    <div className="eventhub-dashboard-skeleton eventhub-dashboard-panel-skeleton"/>
  </div>;
}

function EmptyState({ children, action }) {
  return <div className="eventhub-dashboard-empty">
    <p>{children}</p>
    {action}
  </div>;
}

function pendingPaymentsLabel(payments) {
  if (!payments.length) return formatCustomerMoney(0, 'ETB');
  return payments
    .map(({ amount, currency }) => formatCustomerMoney(amount, currency))
    .join(' · ');
}

function activityIcon(type) {
  if (type === 'payment') return CreditCard;
  if (type === 'message') return MessageSquare;
  return CheckCircle2;
}

export default function CustomerDashboardOverview({
  data,
  user,
  loading,
  error,
  onRetry,
  onNavigate,
  onNavigatePublic,
}) {
  if (loading) return <DashboardSkeleton/>;
  if (error) return <section className="eventhub-dashboard-error" role="alert">
    <Zap size={24}/>
    <h1>We couldn’t load your dashboard</h1>
    <p>{error}</p>
    <button className="button" type="button" onClick={onRetry}>Retry</button>
  </section>;

  const stats = data?.stats || {};
  const payments = Array.isArray(stats.pendingPayments) ? stats.pendingPayments : [];
  const events = Array.isArray(data?.upcomingEvents) ? data.upcomingEvents : [];
  const activity = Array.isArray(data?.activity) ? data.activity : [];
  const recommendations = Array.isArray(data?.recommendations) ? data.recommendations : [];
  const announcements = Array.isArray(data?.announcements) ? data.announcements : [];
  const statCards = [
    { label: 'Upcoming Events', value: stats.upcomingEvents ?? 0, note: 'Events on your calendar', icon: CalendarDays, color: 'blue', target: 'events' },
    { label: 'Active Bookings', value: stats.activeBookings ?? 0, note: 'Bookings in progress', icon: ClipboardCheck, color: 'green', target: 'bookings' },
    { label: 'Pending Payments', value: pendingPaymentsLabel(payments), note: 'Awaiting payment', icon: CreditCard, color: 'purple', target: 'payments' },
    { label: 'Saved Items', value: stats.savedItems ?? 0, note: 'Favorites and services', icon: Heart, color: 'pink', target: 'favorites' },
  ];

  return <section className="eventhub-dashboard-overview">
    <section className="eventhub-dashboard-welcome">
      <div>
        <p className="eventhub-dashboard-eyebrow">YOUR EVENT SPACE</p>
        <h1>Welcome back, {firstName(user)}</h1>
        <p>Plan your next celebration and keep everything in one place.</p>
        <button className="button eventhub-dashboard-discover" type="button" onClick={() => onNavigate('browse-events')}>
          Discover Events <ArrowRight size={17}/>
        </button>
      </div>
      <div className="eventhub-dashboard-brand" aria-label="EventHub: Plan. Book. Celebrate.">
        <strong>EventHub</strong>
        <span>Plan. Book. Celebrate.</span>
      </div>
    </section>

    <section className="eventhub-dashboard-stats" aria-label="Dashboard summary">
      {statCards.map(({ label, value, note, icon: Icon, color, target }) => <button
        className={`eventhub-dashboard-stat eventhub-dashboard-stat-${color}`}
        key={label}
        type="button"
        onClick={() => onNavigate(target)}
        aria-label={`${label}: ${value}`}
      >
        <span className="eventhub-dashboard-stat-icon"><Icon size={20}/></span>
        <span className="eventhub-dashboard-stat-copy">
          <strong>{value}</strong>
          <span>{label}</span>
          <small>{note}</small>
        </span>
      </button>)}
    </section>

    <div className="eventhub-dashboard-main-grid">
      <section className="eventhub-dashboard-panel">
        <SectionTitle icon={CalendarRange} action={<button className="eventhub-dashboard-link" type="button" onClick={() => onNavigate('events')}>View all <ArrowRight size={14}/></button>}>
          Upcoming Events
        </SectionTitle>
        {events.length ? <div className="eventhub-dashboard-event-list">
          {events.slice(0, 5).map((event) => <article className="eventhub-dashboard-event" key={event.id}>
            <DashboardImage className="eventhub-dashboard-event-image" src={event.imageUrl} alt="" fallback={<CalendarDays size={20}/>}/>
            <div className="eventhub-dashboard-event-copy">
              <strong>{event.title}</strong>
              <span><CalendarDays size={13}/>{formatDate(event.startDate)}</span>
              <span><MapPin size={13}/>{event.location || 'Location to be confirmed'}</span>
            </div>
            <span className={`eventhub-dashboard-status eventhub-dashboard-status-${String(event.status || 'planned').toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}>{String(event.status || 'Planned').replaceAll('_', ' ')}</span>
            <button className="button secondary small" type="button" onClick={() => onNavigate('events')}>View</button>
          </article>)}
        </div> : <EmptyState action={<button className="button secondary small" type="button" onClick={() => onNavigate('events')}>Create an event</button>}>
          No upcoming events yet. Create an event to start planning.
        </EmptyState>}
      </section>

      <section className="eventhub-dashboard-panel">
        <SectionTitle icon={Zap} action={<button className="eventhub-dashboard-link" type="button" onClick={() => onNavigate('bookings')}>View all <ArrowRight size={14}/></button>}>
          Recent Activity
        </SectionTitle>
        {activity.length ? <ol className="eventhub-dashboard-activity">
          {activity.slice(0, 5).map((item) => {
            const Icon = activityIcon(item.type);
            return <li key={item.id}>
              <span className={`eventhub-dashboard-activity-icon eventhub-dashboard-activity-${item.type}`}><Icon size={15}/></span>
              <div>
                <strong>{item.title}</strong>
                <p>{item.description}</p>
                <time dateTime={item.createdAt}>{timeAgo(item.createdAt)}</time>
              </div>
            </li>;
          })}
        </ol> : <EmptyState action={<button className="button secondary small" type="button" onClick={() => onNavigate('bookings')}>Explore bookings</button>}>
          Your bookings, payments, and messages will show up here.
        </EmptyState>}
      </section>
    </div>

    <div className="eventhub-dashboard-lower-grid">
      <section className="eventhub-dashboard-panel">
        <SectionTitle icon={Sparkles} action={<button className="eventhub-dashboard-link" type="button" onClick={() => onNavigate('services')}>Browse services <ArrowRight size={14}/></button>}>
          Recommended for You
        </SectionTitle>
        {recommendations.length ? <div className="eventhub-dashboard-recommendations">
          {recommendations.slice(0, 4).map((item) => <article className="eventhub-dashboard-recommendation" key={item.id}>
            <DashboardImage className="eventhub-dashboard-recommendation-image" src={item.imageUrl} alt="" fallback={<Sparkles size={22}/>}/>
            <div className="eventhub-dashboard-recommendation-copy">
              <strong>{item.title}</strong>
              <span>{item.vendorName}</span>
              <small>{[item.category, item.location].filter(Boolean).join(' · ') || 'Event service'}</small>
            </div>
            <button className="button secondary small" type="button" onClick={() => onNavigatePublic(`/services/${item.id}`)}>View details</button>
          </article>)}
        </div> : <EmptyState action={<button className="button secondary small" type="button" onClick={() => onNavigate('services')}>Discover services</button>}>
          Recommendations will appear as event services become available.
        </EmptyState>}
      </section>

      <section className="eventhub-dashboard-panel">
        <SectionTitle icon={Megaphone} action={<button className="eventhub-dashboard-link" type="button" onClick={() => onNavigate('updates')}>View all <ArrowRight size={14}/></button>}>
          Latest Announcements
        </SectionTitle>
        {announcements.length ? <div className="eventhub-dashboard-announcements">
          {announcements.slice(0, 2).map((post) => <article className="eventhub-dashboard-announcement" key={post.id}>
            <DashboardImage className="eventhub-dashboard-announcement-image" src={post.imageUrl} alt="" fallback={<Bell size={22}/>}/>
            <div className="eventhub-dashboard-announcement-copy">
              <span className="eventhub-dashboard-category">{post.category}</span>
              <h3>{post.title}</h3>
              <p>{post.description}</p>
              <time dateTime={post.publishedAt}>{formatDate(post.publishedAt)}</time>
            </div>
            {post.isFeatured && <span className="eventhub-dashboard-featured">Featured</span>}
          </article>)}
        </div> : <EmptyState action={<button className="button secondary small" type="button" onClick={() => onNavigate('updates')}>Browse updates</button>}>
          There are no announcements to show right now.
        </EmptyState>}
      </section>
    </div>
  </section>;
}
