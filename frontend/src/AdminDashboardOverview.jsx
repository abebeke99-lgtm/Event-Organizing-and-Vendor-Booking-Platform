import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  CalendarDays,
  ClipboardList,
  Database,
  DollarSign,
  ExternalLink,
  Monitor,
  RefreshCw,
  Server,
  Users,
} from 'lucide-react';
import apiClient from './api/axios.js';
import { hasAdminPermission } from './adminNavigation.js';

const RANGE_OPTIONS = [
  ['7days', 'Last 7 days'],
  ['30days', 'Last 30 days'],
  ['90days', 'Last 90 days'],
  ['year', 'This year'],
];
const REFRESH_INTERVAL_MS = 60_000;
const REQUEST_TIMEOUT_MS = 10_000;
const STATUS_ICONS = { backend: Server, database: Database, frontend: Monitor };
const STATUS_LABELS = {
  backend: 'Backend Connection',
  database: 'Database Connection',
  frontend: 'Frontend Connection',
};
const KPI_CONFIG = [
  { key: 'events', label: 'Total Events', icon: CalendarDays, target: 'events', color: 'var(--theme-primary)' },
  { key: 'bookings', label: 'Total Bookings', icon: ClipboardList, target: 'bookings', color: 'var(--theme-success)' },
  { key: 'users', label: 'Total Users', icon: Users, target: 'users', color: 'var(--theme-primary)' },
  { key: 'revenue', label: 'Total Revenue', icon: DollarSign, target: 'financial-reports', color: 'var(--theme-warning-dark)' },
];

function safeTimezone(timezone) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone }).format();
    return timezone;
  } catch {
    return 'UTC';
  }
}

function formatCompact(value) {
  const numeric = Number(value);
  return new Intl.NumberFormat(undefined, {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(Number.isFinite(numeric) ? numeric : 0);
}

function formatCurrency(value, currency) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || !/^[A-Z]{3}$/.test(String(currency || ''))) return '—';
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      notation: 'compact',
      maximumFractionDigits: 2,
    }).format(numeric);
  } catch {
    return `${currency} ${formatCompact(numeric)}`;
  }
}

function formatTimestamp(value, timezone) {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Not checked yet';
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: safeTimezone(timezone),
  }).format(new Date(value));
}

function formatPeriod(value) {
  const match = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(String(value || ''));
  if (!match) return String(value || '');
  const [, year, month, day] = match;
  return day ? `${month}/${day}` : `${month}/${year}`;
}

function formatRelativeTime(value) {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return 'Time unavailable';
  const seconds = Math.round((timestamp - Date.now()) / 1000);
  const units = [
    ['year', 31_536_000],
    ['month', 2_592_000],
    ['week', 604_800],
    ['day', 86_400],
    ['hour', 3_600],
    ['minute', 60],
  ];
  const [unit, divisor] = units.find(([, size]) => Math.abs(seconds) >= size) || ['second', 1];
  return new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(Math.round(seconds / divisor), unit);
}

function activityStatus(status) {
  const value = String(status || '').toLowerCase();
  if (['completed', 'success', 'paid', 'verified', 'active', 'published', 'accepted'].includes(value)) {
    return { label: 'Success', state: 'success' };
  }
  if (['pending', 'requested', 'under_review', 'warning', 'quoted'].includes(value)) {
    return { label: 'Warning', state: 'warning' };
  }
  if (['rejected', 'failed', 'error', 'cancelled'].includes(value)) {
    return { label: 'Error', state: 'error' };
  }
  return { label: 'Info', state: 'info' };
}

function Sparkline({ values, color }) {
  const points = (Array.isArray(values) ? values : []).map(Number).filter(Number.isFinite);
  if (!points.length) return <span className="overview-sparkline-empty" aria-hidden="true"/>;
  const max = Math.max(...points, 1);
  const min = Math.min(...points, 0);
  const span = max - min || 1;
  const coordinates = points.map((point, index) => {
    const x = points.length === 1 ? 60 : (index / (points.length - 1)) * 120;
    const y = 28 - ((point - min) / span) * 23;
    return `${x},${y}`;
  }).join(' ');
  return <svg className="overview-sparkline" viewBox="0 0 120 32" role="img" aria-label="Recent trend">
    <polyline points={coordinates} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>;
}

function KpiCard({ config, metric, currency, onNavigate }) {
  const Icon = config.icon;
  const change = metric?.changePercent;
  const trendClass = change === null || change === undefined ? 'neutral' : change >= 0 ? 'positive' : 'negative';
  const TrendIcon = change === null || change === undefined ? null : change >= 0 ? ArrowUpRight : ArrowDownRight;
  const value = config.key === 'revenue'
    ? formatCurrency(metric?.value, currency)
    : formatCompact(metric?.value);

  return <button
    type="button"
    className="overview-kpi-card"
    style={{ '--overview-kpi-color': config.color }}
    onClick={() => onNavigate(config.target)}
    aria-label={`${config.label}: ${value}. Open ${config.target}.`}
  >
    <span className="overview-kpi-top">
      <span className="overview-kpi-label">{config.label}</span>
      <span className="overview-kpi-icon" aria-hidden="true"><Icon size={19}/></span>
    </span>
    <strong className="overview-kpi-value">{value}</strong>
    <span className="overview-kpi-foot">
      <span className={`overview-kpi-trend ${trendClass}`} title="Change compares activity in this range with the previous period of the same length">
        {TrendIcon && <TrendIcon size={14} aria-hidden="true"/>}
        {change === null || change === undefined ? '—' : `${Math.abs(change).toLocaleString()}%`}
        <span>vs previous period</span>
      </span>
      <Sparkline values={metric?.sparkline} color={config.color}/>
    </span>
    <span className="overview-kpi-detail">All-time total · trend for selected range</span>
  </button>;
}

function StatusTile({ type, status, lastCheck, timezone, detail }) {
  const Icon = STATUS_ICONS[type];
  const checked = status === 'connected';
  const label = checked ? 'Connected' : status === 'checking' ? 'Checking…' : status === 'unknown' ? 'Unavailable' : 'Disconnected';
  return <article
    className={`overview-status-tile is-${status}`}
    title={detail || `${STATUS_LABELS[type]} status from the latest health check.`}
    aria-label={`${STATUS_LABELS[type]}: ${label}`}
  >
    <span className="overview-status-icon" aria-hidden="true"><Icon size={18}/></span>
    <span className="overview-status-copy">
      <strong>{STATUS_LABELS[type]}</strong>
      <span className="overview-status-value"><i aria-hidden="true"/>{label}</span>
      {detail && <p className="overview-status-detail">{detail}</p>}
      <small>Last check: {formatTimestamp(lastCheck, timezone)}</small>
    </span>
  </article>;
}

function SystemStatusCard({ statusItems, timezone }) {
  return <section className="overview-panel overview-system-status" aria-labelledby="overview-status-title">
    <div className="overview-section-heading">
      <div><h2 id="overview-status-title">System Status</h2><p>Live application connectivity checks</p></div>
      <span className={`overview-overall-badge is-${statusItems.overall === 'All Systems Operational' ? 'healthy' : statusItems.overall === 'Outage' ? 'outage' : 'degraded'}`}>
        <i aria-hidden="true"/>{statusItems.overall}
      </span>
    </div>
    <div className="overview-status-grid">
      {['backend', 'database', 'frontend'].map((type) => <StatusTile
        key={type}
        type={type}
        {...statusItems[type]}
        timezone={timezone}
      />)}
    </div>
    {statusItems.database.latencyMs !== undefined && <small className="overview-status-note">Database probe: {statusItems.database.latencyMs} ms. Database provider and mode are reported by the backend.</small>}
  </section>;
}

function PlatformAnalytics({ series, range, onRangeChange, currency, timezone, canViewRevenue }) {
  const [visibleSeries, setVisibleSeries] = useState({ events: true, bookings: true, revenue: true });
  const toggles = [
    ['events', 'Events', 'var(--theme-primary)'],
    ['bookings', 'Bookings', 'var(--theme-success)'],
    ...(canViewRevenue ? [['revenue', 'Revenue', 'var(--theme-warning-dark)']] : []),
  ];
  const hasData = series.some((row) => Number(row.events) || Number(row.bookings) || (canViewRevenue && Number(row.revenue)));

  function toggleSeries(key) {
    setVisibleSeries((current) => ({ ...current, [key]: !current[key] }));
  }

  return <section className="overview-panel overview-analytics" aria-labelledby="overview-analytics-title">
    <div className="overview-section-heading">
      <div><h2 id="overview-analytics-title">Platform Analytics</h2><p>Events, bookings, and paid revenue over time</p></div>
      <label className="overview-range-select"><span className="sr-only">Analytics time range</span>
        <select value={range} onChange={(event) => onRangeChange(event.target.value)}>
          {RANGE_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
    </div>
    <div className="overview-chart-legend" role="group" aria-label="Toggle analytics series">
      {toggles.map(([key, label, color]) => <button
        key={key}
        type="button"
        className={visibleSeries[key] ? 'is-visible' : ''}
        aria-pressed={visibleSeries[key]}
        onClick={() => toggleSeries(key)}
      ><i style={{ '--legend-color': color }} aria-hidden="true"/>{label}</button>)}
    </div>
    {hasData ? <div className="overview-chart-wrap" role="img" aria-label={`Platform analytics from ${series[0]?.period || ''} to ${series[series.length - 1]?.period || ''}. Events and bookings are counts; revenue is ${currency}.`}>
      <p className="sr-only">The chart plots daily or monthly events, bookings, and paid revenue. Use the legend buttons to show or hide each series.</p>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={series} margin={{ top: 10, right: 12, bottom: 4, left: -18 }}>
          <defs>
            <linearGradient id="overview-events-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--theme-primary)" stopOpacity={0.24}/><stop offset="95%" stopColor="var(--theme-primary)" stopOpacity={0.01}/></linearGradient>
            <linearGradient id="overview-bookings-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--theme-success)" stopOpacity={0.2}/><stop offset="95%" stopColor="var(--theme-success)" stopOpacity={0.01}/></linearGradient>
            <linearGradient id="overview-revenue-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--theme-warning-dark)" stopOpacity={0.2}/><stop offset="95%" stopColor="var(--theme-warning-dark)" stopOpacity={0.01}/></linearGradient>
          </defs>
          <CartesianGrid stroke="var(--theme-border)" strokeDasharray="4 5" vertical={false}/>
          <XAxis dataKey="period" tickFormatter={formatPeriod} minTickGap={22} tickLine={false} axisLine={false} tick={{ fill: 'var(--theme-muted)', fontSize: 11 }}/>
          <YAxis yAxisId="count" allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: 'var(--theme-muted)', fontSize: 11 }}/>
          {canViewRevenue && <YAxis yAxisId="revenue" orientation="right" tickLine={false} axisLine={false} tickFormatter={(value) => formatCompact(value)} tick={{ fill: 'var(--theme-muted)', fontSize: 11 }}/>}
          <Tooltip
            labelFormatter={(value) => formatPeriod(value)}
            formatter={(value, name) => [name === 'Revenue' ? formatCurrency(value, currency) : Number(value).toLocaleString(), name]}
            contentStyle={{ background: 'var(--theme-white)', border: '1px solid var(--theme-border)', borderRadius: 10, color: 'var(--theme-text)' }}
          />
          {visibleSeries.events && <Area yAxisId="count" type="monotone" dataKey="events" name="Events" stroke="var(--theme-primary)" strokeWidth={2.5} fill="url(#overview-events-fill)" dot={false} activeDot={{ r: 4 }}/>}
          {visibleSeries.bookings && <Area yAxisId="count" type="monotone" dataKey="bookings" name="Bookings" stroke="var(--theme-success)" strokeWidth={2.5} fill="url(#overview-bookings-fill)" dot={false} activeDot={{ r: 4 }}/>}
          {canViewRevenue && visibleSeries.revenue && <Area yAxisId="revenue" type="monotone" dataKey="revenue" name="Revenue" stroke="var(--theme-warning-dark)" strokeWidth={2.5} fill="url(#overview-revenue-fill)" dot={false} activeDot={{ r: 4 }}/>}
        </AreaChart>
      </ResponsiveContainer>
    </div> : <div className="overview-empty-state"><Activity size={18}/><span>No data for this period</span></div>}
    <small className="overview-chart-timezone">Reporting timezone: {timezone}</small>
  </section>;
}

function RecentActivity({ items, canViewAudit, onNavigate }) {
  return <section className="overview-panel overview-activity" aria-labelledby="overview-activity-title">
    <div className="overview-section-heading">
      <div><h2 id="overview-activity-title">Recent Activity</h2><p>Latest platform and administrator activity</p></div>
      {canViewAudit && <button className="overview-text-link" type="button" onClick={() => onNavigate('audit-logs')}>View all</button>}
    </div>
    {items.length ? <ol className="overview-activity-list">
      {items.slice(0, 10).map((item) => {
        const status = activityStatus(item.status);
        return <li key={`${item.type}-${item.id}`}>
          <span className="overview-activity-icon" aria-hidden="true"><Activity size={16}/></span>
          <span className="overview-activity-copy">
            <strong>{item.title}</strong>
            <small>{item.type?.replaceAll('_', ' ') || 'Activity'}</small>
          </span>
          <time dateTime={item.created_at} title={formatTimestamp(item.created_at, 'UTC')}>{formatRelativeTime(item.created_at)}</time>
          <span className={`overview-activity-status status-${status.state}`}>{status.label}</span>
        </li>;
      })}
    </ol> : <div className="overview-empty-state">No activity yet</div>}
  </section>;
}

function PromoBanner({ promo }) {
  const imageUrl = typeof promo?.imageUrl === 'string' && /^https:\/\//i.test(promo.imageUrl) ? promo.imageUrl : '';
  const buttonUrl = typeof promo?.buttonUrl === 'string' ? promo.buttonUrl : '';
  const external = /^https:\/\//i.test(buttonUrl);
  const internal = buttonUrl.startsWith('/') && !buttonUrl.startsWith('//') && !buttonUrl.includes('\\');
  const content = <div className="overview-promo-content">
    {promo?.logoUrl && /^https:\/\//i.test(promo.logoUrl) && <img className="overview-promo-logo" src={promo.logoUrl} alt=""/>}
    <span className="overview-promo-eyebrow">{promo?.platformName || 'Platform'}</span>
    <h2>{promo?.title || promo?.platformName || 'Platform'}</h2>
    <p>{promo?.description || promo?.platformDescription || ''}</p>
    {(external || internal) && promo?.buttonLabel && <a
      className="overview-promo-button"
      href={buttonUrl}
      target={external ? '_blank' : undefined}
      rel={external ? 'noreferrer' : undefined}
    >{promo.buttonLabel}<ExternalLink size={15}/></a>}
  </div>;
  return <section
    className={`overview-promo${imageUrl ? ' has-image' : ''}`}
    aria-label={`${promo?.platformName || 'Platform'} information`}
    style={imageUrl ? { '--overview-promo-image': `url("${imageUrl.replaceAll('"', '%22')}")` } : undefined}
  >{content}</section>;
}

function DashboardLoading({ statusItems, timezone }) {
  return <div className="admin-dashboard-overview overview-loading" aria-label="Loading dashboard" aria-busy="true">
    <div className="overview-loading-heading"/>
    <div className="overview-kpi-grid">{Array.from({ length: 4 }, (_, index) => <div className="overview-skeleton-card" key={index}/>)}</div>
    <div className="overview-main-grid"><div className="overview-skeleton-card overview-skeleton-chart"/><SystemStatusCard statusItems={statusItems} timezone={timezone}/></div>
    <div className="overview-main-grid"><div className="overview-skeleton-card overview-skeleton-activity"/><div className="overview-skeleton-card overview-skeleton-promo"/></div>
  </div>;
}

function healthFromResponse(response) {
  const payload = response?.data;
  const backendConnected = typeof payload?.backend?.connected === 'boolean'
    ? payload.backend.connected
    : response?.status >= 200 && response?.status < 500 && payload?.status === 'ok';
  const databaseConnected = typeof payload?.databaseConnection?.connected === 'boolean'
    ? payload.databaseConnection.connected
    : null;
  const checkedAt = payload?.timestamp || new Date().toISOString();
  return {
    backend: {
      status: backendConnected ? 'connected' : 'disconnected',
      lastCheck: checkedAt,
      detail: backendConnected ? 'The API responded to the health check.' : 'The API health check reported a backend failure.',
    },
    database: {
      status: databaseConnected === true ? 'connected' : databaseConnected === false ? 'disconnected' : 'unknown',
      lastCheck: checkedAt,
      detail: payload?.databaseConnection?.provider
        ? `Provider: ${payload.databaseConnection.provider}; mode: ${payload.databaseConnection.environmentMode || 'unknown'}.`
        : 'No database connectivity result was returned by the backend.',
      latencyMs: payload?.databaseConnection?.latencyMs,
    },
  };
}

function describeRequestError(error) {
  if (error?.status === 401) return 'Your administrator session has expired. Sign in again to view this dashboard.';
  if (error?.status === 403) return 'Your account does not have permission to view the dashboard.';
  if (error?.status >= 500) return 'The dashboard service encountered a server error. Please retry.';
  return error?.message || 'Dashboard data could not be loaded. Please retry.';
}

export default function AdminDashboardOverview({ onNavigate, authSessionState }) {
  const [range, setRange] = useState('30days');
  const [data, setData] = useState(null);
  const [health, setHealth] = useState({
    backend: { status: 'checking', lastCheck: null },
    database: { status: 'checking', lastCheck: null },
  });
  const [frontendStatus, setFrontendStatus] = useState(() => ({
    status: 'connected',
    lastCheck: new Date().toISOString(),
    detail: 'The dashboard frontend initialized and is running.',
  }));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const manualRefreshRef = useRef(false);
  const activeRequestRef = useRef(null);
  const isAuthenticated = authSessionState?.status === 'authenticated';
  const adminUser = authSessionState?.user;
  const timezone = safeTimezone(data?.meta?.timezone || 'UTC');
  const canViewRevenue = hasAdminPermission(adminUser, 'payments.view');
  const canViewAudit = hasAdminPermission(adminUser, 'audit.view');
  const canReviewProviderVerifications = hasAdminPermission(adminUser, 'vendors.approve');
  const metrics = useMemo(
    () => KPI_CONFIG.filter(({ key }) => key !== 'revenue' || canViewRevenue),
    [canViewRevenue],
  );
  const series = useMemo(() => {
    const rows = Array.isArray(data?.analytics?.series) ? data.analytics.series : [];
    return canViewRevenue ? rows : rows.map(({ revenue: _revenue, ...row }) => row);
  }, [canViewRevenue, data]);
  const latestUpdated = data?.meta?.lastUpdated;

  const refresh = useCallback(() => {
    manualRefreshRef.current = true;
    setRefreshKey((current) => current + 1);
  }, []);

  useEffect(() => {
    if (!isAuthenticated) {
      setLoading(false);
      setError('Sign in as an administrator to view this dashboard.');
      return undefined;
    }

    if (activeRequestRef.current && !activeRequestRef.current.signal.aborted) {
      return undefined;
    }
    const controller = new AbortController();
    activeRequestRef.current = controller;
    let timedOut = false;
    const forceRefresh = manualRefreshRef.current;
    manualRefreshRef.current = false;
    const timeout = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, REQUEST_TIMEOUT_MS);
    setLoading(true);
    setError('');
    const frontendCheckedAt = new Date().toISOString();
    setFrontendStatus({
      status: 'connected',
      lastCheck: frontendCheckedAt,
      detail: 'The dashboard frontend initialized and is running.',
    });
    setHealth((current) => ({
      backend: current.backend.status === 'checking' ? current.backend : { ...current.backend, detail: 'Checking API health…' },
      database: current.database.status === 'checking' ? current.database : { ...current.database, detail: 'Checking database health…' },
    }));

    const query = new URLSearchParams({ range, ...(forceRefresh ? { refresh: '1' } : {}) });
    const healthRequest = apiClient.get('/health', {
      signal: controller.signal,
      validateStatus: () => true,
    });
    const frontendRequest = apiClient.post('/admin/dashboard/heartbeat', {}, { signal: controller.signal });
    const dashboardRequest = frontendRequest
      .catch(() => undefined)
      .then(() => apiClient.get(`/admin/dashboard/overview?${query}`, { signal: controller.signal }));
    const requests = [healthRequest, frontendRequest, dashboardRequest];

    Promise.allSettled(requests).then(([healthResult, frontendResult, dashboardResult]) => {
      if (controller.signal.aborted && !timedOut) return;
      if (healthResult.status === 'fulfilled') {
        setHealth(healthFromResponse(healthResult.value));
      } else {
        const checkedAt = new Date().toISOString();
        setHealth({
          backend: { status: 'disconnected', lastCheck: checkedAt, detail: 'The API health endpoint could not be reached.' },
          database: { status: 'unknown', lastCheck: checkedAt, detail: 'Database status is unavailable because the API could not be reached.' },
        });
      }

      if (frontendResult.status === 'fulfilled' && frontendResult.value.data?.data?.status === 'connected') {
        const heartbeat = frontendResult.value.data.data;
        setFrontendStatus({ status: 'connected', lastCheck: heartbeat.lastCheck, detail: 'The initialized dashboard sent an authenticated frontend heartbeat.' });
      }

      if (dashboardResult.status === 'rejected') {
        if (timedOut) setError(`The dashboard request timed out after ${REQUEST_TIMEOUT_MS / 1000} seconds. Please retry.`);
        else setError(describeRequestError(dashboardResult.reason));
        return;
      }
      const payload = dashboardResult.value.data?.data;
      if (!payload || typeof payload !== 'object') {
        setError('The dashboard returned an invalid response. Please retry.');
        return;
      }
      setData(payload);
    }).catch((issue) => {
      if (!controller.signal.aborted) setError(describeRequestError(issue));
    }).finally(() => {
      window.clearTimeout(timeout);
      if (activeRequestRef.current === controller) activeRequestRef.current = null;
      if (!controller.signal.aborted || timedOut) setLoading(false);
    });

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
      if (activeRequestRef.current === controller) activeRequestRef.current = null;
    };
  }, [isAuthenticated, range, refreshKey]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') setRefreshKey((current) => current + 1);
    }, REFRESH_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, []);

  const statusItems = useMemo(() => {
    const backendStatus = health.backend.status;
    const databaseStatus = health.database.status;
    const overall = backendStatus === 'disconnected'
      ? 'Outage'
      : backendStatus === 'connected' && databaseStatus === 'connected' && frontendStatus.status === 'connected'
        ? 'All Systems Operational'
        : 'Degraded';
    return { overall, backend: health.backend, database: health.database, frontend: frontendStatus };
  }, [frontendStatus, health]);

  if (loading && !data) return <DashboardLoading statusItems={statusItems} timezone={timezone}/>;

  const displayName = adminUser?.full_name || adminUser?.name || adminUser?.email || 'Administrator';
  const currency = data?.meta?.currency || 'ETB';
  const lastUpdated = formatTimestamp(latestUpdated, timezone);
  const revenueSeries = canViewRevenue ? series : [];

  return <div className="admin-dashboard-overview" aria-busy={loading}>
    <header className="overview-page-heading">
      <div>
        <span className="overview-eyebrow">Administrator Dashboard</span>
        <h1>Admin Dashboard Overview</h1>
        <p>Welcome back, {displayName}. Here’s what’s happening with your platform.</p>
      </div>
      <div className="overview-refresh-area">
        {canReviewProviderVerifications && <button type="button" className="overview-text-link" onClick={() => onNavigate('verification-requests')}>Pending provider verifications</button>}
        <span>Last updated: <time dateTime={latestUpdated || undefined}>{lastUpdated}</time></span>
        <button type="button" className="overview-refresh-button" onClick={refresh} disabled={loading} aria-label="Refresh dashboard data">
          <RefreshCw size={16} className={loading ? 'is-spinning' : ''} aria-hidden="true"/>
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>
    </header>

    {error && <div className="overview-error-banner" role="alert">
      <span>{error}</span>
      <button type="button" onClick={refresh}>Retry</button>
    </div>}

    {!data ? <>
      <div className="overview-error-panel" role="alert">
        <strong>Dashboard data is unavailable</strong>
        <p>{error || 'No dashboard response was received.'}</p>
        <button type="button" className="overview-refresh-button" onClick={refresh}>Retry</button>
      </div>
      <SystemStatusCard statusItems={statusItems} timezone={timezone}/>
    </> : <>
      <section className="overview-kpi-grid" aria-label="Platform key performance indicators">
        {metrics.map((config) => <KpiCard
          key={config.key}
          config={config}
          metric={data.kpis?.[config.key]}
          currency={currency}
          onNavigate={onNavigate}
        />)}
      </section>

      <div className="overview-main-grid">
        <PlatformAnalytics
          series={revenueSeries}
          range={range}
          onRangeChange={setRange}
          currency={currency}
          timezone={timezone}
          canViewRevenue={canViewRevenue}
        />
        <SystemStatusCard statusItems={statusItems} timezone={timezone}/>
      </div>

      <div className="overview-main-grid overview-bottom-grid">
        <RecentActivity
          items={Array.isArray(data.recentActivity) ? data.recentActivity : []}
          canViewAudit={canViewAudit}
          onNavigate={onNavigate}
        />
        <PromoBanner promo={data.promo}/>
      </div>

      <div className="overview-meta" aria-label="Dashboard reporting details">
        <span>Reporting currency: {currency}</span>
        <span>Timezone: {timezone}</span>
        {data.meta?.appVersion && <span>App version: {data.meta.appVersion}</span>}
        {data.meta?.environment && <span>Environment: {data.meta.environment}</span>}
      </div>
    </>}
  </div>;
}
