import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import apiClient from './api/axios.js';
import { hasAdminPermission } from './adminNavigation.js';
import { formatUpcomingEventDate, parseDashboardDate } from './dashboardUtils.js';
import { translate, useLanguage } from './language.js';
import {
  BriefcaseBusiness,
  CalendarDays,
  ClipboardList,
  CreditCard,
  Database,
  DollarSign,
  Server,
  Store,
  Users,
} from 'lucide-react';

const presets = [
  ['today', 'Today'],
  ['7days', 'Last 7 Days'],
  ['30days', 'Last 30 Days'],
  ['90days', 'Last 90 Days'],
  ['monthly', 'Monthly'],
  ['yearly', 'Yearly'],
  ['custom', 'Custom Range'],
];
const supportedCurrencies = new Set(['ETB', 'EUR', 'USD']);

function isoDate(date) {
  return date.toISOString().slice(0, 10);
}

function dashboardQuery(range) {
  const params = new URLSearchParams({ range: range.range });
  if (range.range === 'custom') {
    params.set('from', range.from);
    params.set('to', range.to);
  }
  return params.toString();
}

function formatNumber(value) {
  const numericValue = Number(value ?? 0);
  return (Number.isFinite(numericValue) ? numericValue : 0).toLocaleString();
}

function formatMoney(value, currency) {
  const normalizedCurrency = String(currency ?? '').trim().toUpperCase();
  const amount = Number(value);
  if (!supportedCurrencies.has(normalizedCurrency) || !Number.isFinite(amount)) return '—';
  return `${normalizedCurrency} ${amount.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatPeriod(value) {
  return value.slice(5);
}

function formatStatus(value) {
  return String(value || 'unknown')
    .replaceAll('_', ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

const activityLabels = {
  customer_registration: 'Customer registration',
  provider_registration: 'Provider registration',
  provider_verification: 'Provider verification',
  event: 'Event',
  service: 'Service',
  booking: 'Booking',
  payment: 'Successful payment',
  admin_action: 'Administrative action',
};

function LoadingDashboard() {
  return <section className="dashboard-skeleton" aria-label="Loading dashboard data" aria-busy="true">
    <div className="dashboard-skeleton-heading"/>
    <div className="dashboard-skeleton-controls"/>
    <div className="dashboard-skeleton-metrics">
      {Array.from({ length: 7 }, (_, index) => <div className="dashboard-skeleton-card" key={index}/>)}
    </div>
    <div className="dashboard-skeleton-charts">
      <div className="dashboard-skeleton-chart"/>
      <div className="dashboard-skeleton-chart"/>
      <div className="dashboard-skeleton-chart"/>
    </div>
  </section>;
}

function MetricCard({ title, total, values, onClick, icon: Icon, formatMoney: showMoney }) {
  return <button type="button" className="metric-card dashboard-metric dashboard-metric-link" onClick={onClick}>
    <span className="dashboard-metric-heading">
      <span className="dashboard-metric-title">{title}</span>
      {Icon && <span className="dashboard-metric-icon" aria-hidden="true"><Icon size={17}/></span>}
    </span>
    <strong>{showMoney ? formatMoney(total, 'ETB') : formatNumber(total)}</strong>
    {values.length > 0 && <span className="dashboard-metric-details">
      {values.map(([label, value]) => <span key={label}><span>{label}</span><b>{formatNumber(value)}</b></span>)}
    </span>}
  </button>;
}

export default function AdminDashboardOverview({ onNavigate, authSessionState }) {
  const language = useLanguage();
  const [selectedPreset, setSelectedPreset] = useState('30days');
  const [customRange, setCustomRange] = useState(() => {
    const to = new Date();
    const from = new Date(to);
    from.setUTCDate(from.getUTCDate() - 29);
    return { from: isoDate(from), to: isoDate(to) };
  });
  const [customError, setCustomError] = useState('');
  const [appliedRange, setAppliedRange] = useState({ range: '30days' });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(authSessionState?.status === 'authenticated');
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [bookingSearch, setBookingSearch] = useState('');
  const [bookingStatus, setBookingStatus] = useState('');
  const [bookingPage, setBookingPage] = useState(1);
  const requestId = useRef(0);
  const query = useMemo(() => dashboardQuery(appliedRange), [appliedRange]);
  const today = isoDate(new Date());
  const revenueCurrencies = useMemo(
    () => [...new Set((data?.charts?.revenue || [])
      .map((row) => String(row.currency || '').trim().toUpperCase())
      .filter((currency) => supportedCurrencies.has(currency)))],
    [data],
  );
  const revenueChartData = useMemo(() => {
    const rowsByPeriod = new Map();
    for (const row of data?.charts?.revenue || []) {
      if (!rowsByPeriod.has(row.period)) rowsByPeriod.set(row.period, { period: row.period });
      if (supportedCurrencies.has(row.currency)) rowsByPeriod.get(row.period)[row.currency] = Number(row.total);
    }
    return [...rowsByPeriod.values()];
  }, [data]);
  const isAuthenticated = authSessionState?.status === 'authenticated';
  const canViewFinancials = hasAdminPermission(authSessionState?.user, 'payments.view');

  useEffect(() => {
    if (!isAuthenticated) {
      setLoading(false);
      return undefined;
    }
    const controller = new AbortController();
    const id = requestId.current + 1;
    requestId.current = id;
    let timedOut = false;
    setLoading(true);
    setError('');
    const timeout = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 10_000);

    apiClient.get(`/admin/dashboard/overview?${query}`, { signal: controller.signal })
      .then((response) => {
        if (!response.data?.data || typeof response.data.data !== 'object') {
          throw new Error('The dashboard returned an invalid response.');
        }
        setData(response.data.data);
      })
      .catch((issue) => {
        if (controller.signal.aborted && !timedOut) return;
        if (issue.status === 401) {
          setError('Your administrator session has expired. Redirecting to sign in.');
          window.dispatchEvent(new Event('eventhub:auth-invalidated'));
          return;
        }
        setError(timedOut
          ? 'The dashboard request timed out after 10 seconds. Please retry.'
          : issue.message || 'Dashboard data could not be loaded.');
      })
      .finally(() => {
        window.clearTimeout(timeout);
        if (requestId.current === id) setLoading(false);
      });

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [isAuthenticated, query, refreshKey]);

  useEffect(() => {
    const interval = window.setInterval(() => setRefreshKey((current) => current + 1), 60_000);
    return () => window.clearInterval(interval);
  }, []);

  function choosePreset(value) {
    setSelectedPreset(value);
    setCustomError('');
    if (value !== 'custom') setAppliedRange({ range: value });
  }

  function applyCustomRange(event) {
    event.preventDefault();
    if (!customRange.from || !customRange.to) {
      setCustomError('Choose both a start and end date.');
      return;
    }
    if (customRange.from > customRange.to) {
      setCustomError('The start date must be on or before the end date.');
      return;
    }
    if (customRange.from > today || customRange.to > today) {
      setCustomError('Dates cannot be in the future.');
      return;
    }
    setCustomError('');
    setSelectedPreset('custom');
    setAppliedRange({ range: 'custom', ...customRange });
  }

  if (!data && loading) return <LoadingDashboard/>;
  if (!data && error) return <section className="dashboard-error-card" role="alert">
    <strong>Dashboard data is unavailable</strong>
    <p>{error}</p>
    <button className="button" type="button" onClick={() => setRefreshKey((current) => current + 1)}>Retry</button>
  </section>;
  if (!data) return null;

  const numberOfRecords = (rows, key = 'total') => rows.some((row) => Number(row[key]) > 0);
  const systemCheckedAt = parseDashboardDate(data.systemStatus?.checkedAt);
  const etbRevenue = (data.revenue || []).find((row) => row.currency === 'ETB')?.total ?? 0;
  const metrics = [
    { title: 'Total Registered Users', total: data.users.total, icon: Users, values: [], target: 'users' },
    { title: 'Total Customers', total: data.users.customers, icon: Users, values: [], target: 'customers' },
    { title: 'Total Providers', total: data.users.providers, icon: Store, values: [
      ['Verified', data.vendors.verified],
    ], target: 'all-providers' },
    { title: 'Total Events', total: data.events.total, icon: CalendarDays, values: [
      ['Published', data.events.published],
    ], target: 'events' },
    { title: 'Total Services', total: data.services?.total || 0, icon: BriefcaseBusiness, values: [], target: 'categories' },
    { title: 'Total Bookings', total: data.bookings.total, icon: ClipboardList, values: [
      ['Pending', data.bookings.pending], ['Confirmed', data.bookings.confirmed], ['Completed', data.bookings.completed], ['Cancelled', data.bookings.cancelled],
    ], target: 'bookings' },
    ...(canViewFinancials ? [{ title: 'Total Payments', total: data.payments?.total || 0, icon: CreditCard, values: [
      ['Successful', data.payments?.successful], ['Pending / authorized', data.payments?.pendingAuthorized],
    ], target: 'payments' }] : []),
    ...(canViewFinancials ? [{ title: 'Total Revenue (ETB)', total: Number(etbRevenue), icon: DollarSign, values: [],
      target: 'financial-reports', formatMoney: true }] : []),
  ];
  const filteredRecentBookings = (data.recentBookings || []).filter((booking) => {
    const matchesStatus = !bookingStatus || booking.status === bookingStatus;
    const haystack = `${booking.reference || ''} ${booking.customer_name || ''} ${booking.event_title || ''} ${booking.provider_name || ''}`.toLowerCase();
    return matchesStatus && (!bookingSearch.trim() || haystack.includes(bookingSearch.trim().toLowerCase()));
  });
  const bookingPageSize = 5;
  const bookingPageCount = Math.max(1, Math.ceil(filteredRecentBookings.length / bookingPageSize));
  const safeBookingPage = Math.min(bookingPage, bookingPageCount);
  const pagedRecentBookings = filteredRecentBookings.slice(
    (safeBookingPage - 1) * bookingPageSize,
    safeBookingPage * bookingPageSize,
  );

  return <div className="admin-live-dashboard">
    <header className="welcome dashboard-live-heading">
      <div>
        <h2>Dashboard Overview</h2>
        <p className="muted">Monitor EventHub users, events, services, bookings, and revenue.</p>
      </div>
      <div className="dashboard-header-actions">
        <button type="button" className="button secondary" disabled={loading} onClick={() => setRefreshKey((current) => current + 1)}>Refresh</button>
      </div>
    </header>
    {error && <div className="dashboard-error-card dashboard-inline-error" role="alert">
      <div><strong>Dashboard refresh failed</strong><p>{error}</p></div>
      <button className="button secondary" type="button" onClick={() => setRefreshKey((current) => current + 1)}>Retry</button>
    </div>}
    <section className="panel dashboard-filter" aria-label="Dashboard date filters">
      <div className="dashboard-filter-heading">
        <div><strong>Dashboard date range</strong><span>Filters charts and recent activity</span></div>
        {loading && <span className="dashboard-refreshing" role="status">Refreshing…</span>}
      </div>
      <div className="dashboard-presets" role="group" aria-label="Date range presets">
        {presets.map(([value, label]) => <button
          type="button"
          key={value}
          className={`button secondary dashboard-preset ${selectedPreset === value ? 'selected' : ''}`}
          aria-pressed={selectedPreset === value}
          onClick={() => choosePreset(value)}
        >{label}</button>)}
      </div>
      {selectedPreset === 'custom' && <form className="dashboard-custom-range" onSubmit={applyCustomRange}>
        <label className="field"><span>From</span><input
          type="date"
          required
          max={today}
          value={customRange.from}
          onChange={(event) => setCustomRange((current) => ({ ...current, from: event.target.value }))}
        /></label>
        <label className="field"><span>To</span><input
          type="date"
          required
          min={customRange.from}
          max={today}
          value={customRange.to}
          onChange={(event) => setCustomRange((current) => ({ ...current, to: event.target.value }))}
        /></label>
        <button type="submit" className="button" disabled={loading}>Apply</button>
        {customError && <p className="dashboard-validation-error" role="alert">{customError}</p>}
      </form>}
    </section>
    <section className="dashboard-metrics" aria-label="Overview statistics">
      {metrics.map((metric) => <MetricCard
        key={metric.title}
        {...metric}
        onClick={() => onNavigate(metric.target)}
      />)}
    </section>
    <section className="panel dashboard-monitoring" aria-label="System monitoring">
      <div className="dashboard-section-heading"><div><h3>System monitoring</h3><p className="muted">Items that require administrator attention</p></div></div>
      <div className="dashboard-monitoring-grid">
        <button type="button" onClick={() => onNavigate('verification-requests')}><Store size={18}/><span><strong>{data.vendors.pending}</strong>Pending provider verifications</span></button>
        <button type="button" onClick={() => onNavigate('pending-events')}><CalendarDays size={18}/><span><strong>{data.events.pending}</strong>Pending event approvals</span></button>
        <button type="button" onClick={() => onNavigate('categories')}><BriefcaseBusiness size={18}/><span><strong>{data.services?.pending || 0}</strong>Pending service approvals</span></button>
      </div>
    </section>
    {canViewFinancials && <section className="panel dashboard-sales">
      <div className="dashboard-section-heading"><div><h3>Revenue</h3><p className="muted">Successful paid payments grouped by currency</p></div></div>
      {(data.revenue || []).length === 0
        ? <div className="empty"><strong>No revenue in this period</strong></div>
        : <div className="currency-totals">{data.revenue.map((row) => <div className="report-row" key={row.currency}>
          <span>{row.currency}</span><strong>{formatMoney(row.total, row.currency)}</strong>
        </div>)}</div>}
    </section>}
    <div className="dashboard-chart-grid dashboard-live-charts">
      <section className="panel dashboard-chart-card">
        <div className="dashboard-section-heading"><div><h3>Registrations over time</h3><p className="muted">New user registrations</p></div></div>
        {!numberOfRecords(data.charts.registrations) ? <div className="empty"><strong>No registrations in this period</strong></div>
          : <div className="dashboard-chart"><ResponsiveContainer width="100%" height="100%">
            <LineChart data={data.charts.registrations} margin={{ top: 12, right: 12, left: -14, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border, #e1e5ed)"/>
              <XAxis dataKey="period" tickFormatter={formatPeriod} minTickGap={20} tick={{ fill: 'var(--muted)', fontSize: 10 }}/>
              <YAxis allowDecimals={false} tick={{ fill: 'var(--muted)', fontSize: 10 }}/>
              <Tooltip labelFormatter={(value) => value} contentStyle={{ backgroundColor: 'var(--surface)', borderColor: 'var(--line)', color: 'var(--ink)' }}/>
              <Line type="monotone" dataKey="total" name="Registrations" stroke="#3478bd" strokeWidth={2.5} dot={false}/>
            </LineChart>
          </ResponsiveContainer></div>}
      </section>
      <section className="panel dashboard-chart-card">
        <div className="dashboard-section-heading"><div><h3>Bookings over time</h3><p className="muted">Bookings created in the selected period</p></div></div>
        {!numberOfRecords(data.charts.bookings) ? <div className="empty"><strong>No bookings in this period</strong></div>
          : <div className="dashboard-chart"><ResponsiveContainer width="100%" height="100%">
            <BarChart data={data.charts.bookings} margin={{ top: 12, right: 12, left: -14, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border, #e1e5ed)"/>
              <XAxis dataKey="period" tickFormatter={formatPeriod} minTickGap={20} tick={{ fill: 'var(--muted)', fontSize: 10 }}/>
              <YAxis allowDecimals={false} tick={{ fill: 'var(--muted)', fontSize: 10 }}/>
              <Tooltip labelFormatter={(value) => value} contentStyle={{ backgroundColor: 'var(--surface)', borderColor: 'var(--line)', color: 'var(--ink)' }}/>
              <Bar dataKey="total" name="Bookings" fill="#35a68a" radius={[4, 4, 0, 0]}/>
            </BarChart>
          </ResponsiveContainer></div>}
      </section>
      {canViewFinancials && <section className="panel dashboard-chart-card dashboard-revenue-chart">
        <div className="dashboard-section-heading"><div><h3>Revenue over time</h3><p className="muted">Paid payment totals remain separate by currency</p></div></div>
        {revenueCurrencies.length === 0 || !numberOfRecords(data.charts.revenue) ? <div className="empty"><strong>No revenue in this period</strong></div>
          : <div className="dashboard-chart"><ResponsiveContainer width="100%" height="100%">
            <LineChart data={revenueChartData} margin={{ top: 12, right: 16, left: 2, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border, #e1e5ed)"/>
              <XAxis dataKey="period" tickFormatter={formatPeriod} minTickGap={20} tick={{ fill: 'var(--muted)', fontSize: 10 }}/>
              <YAxis tick={{ fill: 'var(--muted)', fontSize: 10 }}/>
              <Tooltip
                labelFormatter={(value) => value}
                formatter={(value, name) => [formatMoney(value, name), `${name} revenue`]}
                contentStyle={{ backgroundColor: 'var(--surface)', borderColor: 'var(--line)', color: 'var(--ink)' }}
                labelStyle={{ color: 'var(--ink)' }}
              />
              <Legend/>
              {revenueCurrencies.map((currency, index) => <Line
                key={currency}
                type="monotone"
                dataKey={currency}
                name={currency}
                stroke={['#e3a343', '#8e6bd8', '#3478bd', '#35a68a'][index % 4]}
                strokeWidth={2.5}
                dot={false}
                connectNulls
              />)}
            </LineChart>
          </ResponsiveContainer></div>}
      </section>}
    </div>
    <section className="panel dashboard-recent dashboard-live-activity">
      <div className="dashboard-section-heading"><div><h3>Recent activity</h3><p className="muted">Recent registrations, marketplace activity, payments, and administrator actions</p></div></div>
      {data.recentActivity.length === 0 ? <div className="empty"><strong>No recent activity in this period</strong></div>
        : <div className="dashboard-list">{data.recentActivity.map((item) => {
          const createdAt = parseDashboardDate(item.created_at);
          return <article className="dashboard-list-row" key={`${item.type}-${item.id}`}>
            <div><strong>{item.title}</strong><span>{activityLabels[item.type] || 'Activity'}</span><time dateTime={createdAt ? item.created_at : undefined}>
              {createdAt?.toLocaleString() ?? translate('adminEventDateUnavailable', language)}
            </time></div>
            <span className={`pill ${item.status}`}>{formatStatus(item.status)}</span>
          </article>;
        })}</div>}
    </section>
    <section className="dashboard-chart-grid dashboard-live-secondary">
      <article className="panel dashboard-recent dashboard-bookings-panel">
        <div className="dashboard-section-heading"><div><h3>Recent bookings</h3><p className="muted">Latest genuine bookings</p></div></div>
        <div className="dashboard-table-controls">
          <label className="dashboard-table-search">
            <span>Search bookings</span>
            <input type="search" value={bookingSearch} onChange={(event) => { setBookingSearch(event.target.value); setBookingPage(1); }} placeholder="Reference, customer, event, or provider"/>
          </label>
          <label className="dashboard-table-filter">
            <span>Status</span>
            <select value={bookingStatus} onChange={(event) => { setBookingStatus(event.target.value); setBookingPage(1); }}>
              <option value="">All statuses</option>
              {['requested', 'quoted', 'under_review', 'accepted', 'confirmed', 'completed', 'cancelled', 'rejected'].map((status) => <option key={status} value={status}>{formatStatus(status)}</option>)}
            </select>
          </label>
        </div>
        {filteredRecentBookings.length === 0
          ? <div className="empty"><strong>No bookings found</strong></div>
          : <div className="table-wrap"><table>
            <thead><tr>
              <th>Booking Reference</th><th>Customer</th><th>Event</th><th>Provider</th>
              <th>Booking Date</th><th>Amount</th><th>Booking Status</th><th>Payment Status</th><th>Actions</th>
            </tr></thead>
            <tbody>{pagedRecentBookings.map((booking) => {
              const createdAt = parseDashboardDate(booking.created_at);
              return <tr key={booking.id}>
                <td>{booking.reference}</td>
                <td>{booking.customer_name || 'Customer'}</td>
                <td>{booking.event_title}</td>
                <td>{booking.provider_name}</td>
                <td>{createdAt?.toLocaleString() ?? translate('adminEventDateUnavailable', language)}</td>
                <td>{booking.currency ? formatMoney(booking.amount, booking.currency) : '—'}</td>
                <td><span className={`pill ${booking.status}`}>{formatStatus(booking.status)}</span></td>
                <td><span className={`pill ${booking.payment_status}`}>{formatStatus(booking.payment_status)}</span></td>
                <td><button className="button secondary small" type="button" onClick={() => onNavigate('bookings')}>View</button></td>
              </tr>;
            })}</tbody>
          </table></div>}
        {filteredRecentBookings.length > 0 && <nav className="dashboard-table-pagination" aria-label="Recent bookings pagination">
          <button type="button" className="button secondary small" disabled={safeBookingPage <= 1} onClick={() => setBookingPage((page) => Math.max(1, page - 1))}>Previous</button>
          <span>Page {safeBookingPage} of {bookingPageCount}</span>
          <button type="button" className="button secondary small" disabled={safeBookingPage >= bookingPageCount} onClick={() => setBookingPage((page) => Math.min(bookingPageCount, page + 1))}>Next</button>
        </nav>}
      </article>
      <article className="panel dashboard-recent">
        <div className="dashboard-section-heading"><div><h3>Upcoming events</h3><p className="muted">Next published and active events</p></div></div>
        {(data.upcomingEvents || []).length === 0
          ? <div className="empty"><strong>No upcoming events</strong></div>
          : <div className="dashboard-list">{data.upcomingEvents.map((event) => <button className="dashboard-list-row dashboard-event-link" type="button" key={event.id} onClick={() => onNavigate(`/events/${encodeURIComponent(event.id)}`)}>
            <div><strong>{event.title}</strong><time dateTime={event.start_date || undefined}>{formatUpcomingEventDate(event.start_date) || translate('adminEventDateUnavailable', language)}</time></div>
            <span className={`pill ${event.status}`}>{formatStatus(event.status)}</span>
          </button>)}</div>}
      </article>
      <article className="panel dashboard-system-status">
        <div className="dashboard-section-heading"><div><h3>System health</h3><p className="muted">Availability checks from the dashboard request</p></div></div>
        <div className="dashboard-status-row">
          <span className={`dashboard-status-dot ${data.systemStatus?.backend === 'operational' ? '' : 'unavailable'}`} aria-hidden="true"/>
          <Server size={17} aria-hidden="true"/>
          <div><strong>Backend {data.systemStatus?.backend === 'operational' ? 'available' : 'unavailable'}</strong></div>
        </div>
        <div className="dashboard-status-row">
          <span className={`dashboard-status-dot ${data.systemStatus?.database === 'connected' ? '' : 'unavailable'}`} aria-hidden="true"/>
          <Database size={17} aria-hidden="true"/>
          <div><strong>Database {data.systemStatus?.database === 'connected' ? 'connected' : 'unavailable'}</strong></div>
        </div>
        <small>Last successful health check: {systemCheckedAt?.toLocaleString() ?? translate('adminEventDateUnavailable', language)}</small>
      </article>
    </section>
  </div>;
}
