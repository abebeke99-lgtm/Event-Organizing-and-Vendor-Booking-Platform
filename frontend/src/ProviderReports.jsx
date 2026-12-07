import { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  CalendarDays,
  Download,
  FileText,
  MessageCircle,
  Search,
  ShoppingCart,
  Star,
  UsersRound,
} from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import './providerReports.css';

const TABS = [
  ['sales', 'Sales', BarChart3],
  ['bookings', 'Bookings', CalendarDays],
  ['services', 'Services Performance', Star],
  ['customers', 'Customers', UsersRound],
  ['reviews', 'Reviews', MessageCircle],
];
const COLORS = ['#1472e8', '#f59a23', '#31c18a', '#a16ef2', '#22a6c7', '#e76478', '#85a735'];
const BOOKING_STATUSES = ['requested', 'under_review', 'quoted', 'accepted', 'confirmed', 'in_progress', 'completed', 'rejected', 'cancelled'];

function localDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function shiftDate(value, days) {
  const date = new Date(`${value}T12:00:00`);
  date.setDate(date.getDate() + days);
  return localDate(date);
}

function dayDistance(from, to) {
  return Math.round((new Date(`${to}T12:00:00`) - new Date(`${from}T12:00:00`)) / 86400000);
}

function money(value, currency = 'ETB') {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 0 }).format(Number(value || 0));
  } catch {
    return `${currency} ${Number(value || 0).toLocaleString()}`;
  }
}

function dateLabel(value, options = { month: 'short', day: 'numeric' }) {
  if (!value) return '—';
  const normalized = String(value).slice(0, 10);
  const date = new Date(`${normalized}T12:00:00`);
  return Number.isNaN(date.getTime()) ? normalized : new Intl.DateTimeFormat(undefined, options).format(date);
}

function getError(error, fallback) {
  return error?.response?.data?.error || error?.response?.data?.message || error?.message || fallback;
}

function query(values) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== '' && value !== undefined && value !== null) params.set(key, String(value));
  }
  return params.toString();
}

function csvCell(value) {
  const text = String(value ?? '');
  const safe = /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

function amountChange(current, previous) {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}

function totalBookings(statuses = {}) {
  return Object.values(statuses).reduce((total, count) => total + Number(count || 0), 0);
}

function Stat({ icon: Icon, label, value, note, change, tone, subdued = false }) {
  return <article className={`provider-reports-stat ${tone}${subdued ? ' subdued' : ''}`}>
    <span className="provider-reports-stat-icon"><Icon size={20}/></span>
    <div><p>{label}</p><strong>{value}</strong><small>{note}</small></div>
    {change !== undefined && change !== null && <span className={`provider-reports-change ${change >= 0 ? 'up' : 'down'}`}>{change >= 0 ? '↑' : '↓'} {Math.abs(change)}%</span>}
  </article>;
}

function LoadingPanel({ rows = 4 }) {
  return <div className="provider-reports-loading" aria-label="Loading report" aria-busy="true">
    {Array.from({ length: rows }, (_, index) => <i key={index}/>)}
  </div>;
}

function EmptyPanel({ children }) {
  return <div className="provider-reports-empty"><FileText size={22}/><p>{children}</p></div>;
}

function makeTrend(from, to, currentRows = [], previousRows = []) {
  const days = dayDistance(from, to) + 1;
  if (!Number.isInteger(days) || days < 1 || days > 366) return [];
  const previousTo = shiftDate(from, -1);
  const previousFrom = shiftDate(previousTo, -(days - 1));
  const current = new Map(currentRows.map((row) => [String(row.period).slice(0, 10), Number(row.netEarnings || 0)]));
  const previous = new Map(previousRows.map((row) => [String(row.period).slice(0, 10), Number(row.netEarnings || 0)]));
  return Array.from({ length: days }, (_, index) => {
    const date = shiftDate(from, index);
    const previousDate = shiftDate(previousFrom, index);
    return {
      date,
      label: dateLabel(date),
      revenue: current.get(date) || 0,
      previousRevenue: previous.get(previousDate) || 0,
    };
  });
}

function ReportTooltip({ active, payload, label, currency }) {
  if (!active || !payload?.length) return null;
  return <div className="provider-reports-tooltip"><strong>{label}</strong>{payload.map((item) => <span key={item.dataKey}>{item.name}: {money(item.value, currency)}</span>)}</div>;
}

export default function ProviderReports({ api, data, onNavigate }) {
  const today = useMemo(() => localDate(new Date()), []);
  const initialFrom = useMemo(() => shiftDate(localDate(new Date()), -29), []);
  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState(today);
  const [range, setRange] = useState('30');
  const [compare, setCompare] = useState(true);
  const [currency, setCurrency] = useState('ETB');
  const [activeTab, setActiveTab] = useState('sales');
  const [bookingStatus, setBookingStatus] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [reports, setReports] = useState(null);
  const [previousReports, setPreviousReports] = useState(null);
  const [financial, setFinancial] = useState(null);
  const [previousFinancial, setPreviousFinancial] = useState(null);
  const [transactions, setTransactions] = useState([]);
  const [financialError, setFinancialError] = useState('');
  const [transactionError, setTransactionError] = useState('');
  const [customers, setCustomers] = useState(null);
  const [reviews, setReviews] = useState([]);
  const [loading, setLoading] = useState(true);
  const [customerLoading, setCustomerLoading] = useState(false);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [error, setError] = useState('');
  const [comparisonError, setComparisonError] = useState('');
  const [customerError, setCustomerError] = useState('');
  const [reviewError, setReviewError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const services = data.services || [];
  const reportFilter = query({ dateFrom: from, dateTo: to, serviceId, status: bookingStatus });
  const rangeInvalid = dayDistance(from, to) < 0 || dayDistance(from, to) >= 366;

  function chooseRange(value) {
    setRange(value);
    const end = localDate(new Date());
    if (value === 'custom') return;
    const days = value === 'year' ? 365 : Number(value);
    setFrom(shiftDate(end, -(days - 1)));
    setTo(end);
  }

  useEffect(() => {
    const controller = new AbortController();
    if (rangeInvalid) {
      setReports(null);
      setFinancial(null);
      setTransactions([]);
      setLoading(false);
      setError('Select a valid report range of 12 months or less.');
      return () => controller.abort();
    }
    const financeQuery = query({ from, to, currency, granularity: 'day' });
    const transactionsQuery = query({ from, to, currency, status: 'paid', page: 1, pageSize: 50 });
    setLoading(true);
    setError('');
    setFinancialError('');
    setTransactionError('');
    Promise.allSettled([
      api(`/vendor/reports?${reportFilter}`, { signal: controller.signal }),
      api(`/provider/financial-management/summary?${financeQuery}`, { signal: controller.signal }),
      api(`/provider/financial-management/transactions?${transactionsQuery}`, { signal: controller.signal }),
    ]).then(([reportResult, financeResult, transactionResult]) => {
      if (reportResult.status === 'rejected') throw reportResult.reason;
      const reportResponse = reportResult.value;
      const financeResponse = financeResult.status === 'fulfilled' ? financeResult.value : null;
      const transactionResponse = transactionResult.status === 'fulfilled' ? transactionResult.value : null;
      if (!reportResponse?.data) throw new Error('Report data was incomplete.');
      setReports(reportResponse.data);
      if (financeResult.status === 'fulfilled' && financeResponse?.data) {
        setFinancial(financeResponse.data);
        const options = financeResponse.data.currencyOptions || [];
        if (options.length && !options.includes(currency)) {
          setCurrency(options.includes(financeResponse.data.defaultCurrency) ? financeResponse.data.defaultCurrency : options[0]);
        }
      } else {
        setFinancial(null);
        setFinancialError(financeResult.status === 'rejected'
          ? getError(financeResult.reason, 'Financial analytics are unavailable.')
          : 'Financial analytics response was incomplete.');
      }
      if (transactionResult.status === 'fulfilled' && Array.isArray(transactionResponse?.data)) {
        setTransactions(transactionResponse.data);
      } else {
        setTransactions([]);
        setTransactionError(transactionResult.status === 'rejected'
          ? getError(transactionResult.reason, 'Sales transactions are unavailable.')
          : 'Sales transactions response was incomplete.');
      }
    }).catch((issue) => {
      if (!controller.signal.aborted) setError(getError(issue, 'Reports could not be loaded.'));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [api, currency, from, rangeInvalid, reload, reportFilter, to]);

  useEffect(() => {
    if (!compare || !from || !to || rangeInvalid) {
      setPreviousReports(null);
      setPreviousFinancial(null);
      setComparisonError(rangeInvalid ? 'Comparison is unavailable for an invalid date range.' : '');
      return undefined;
    }
    const controller = new AbortController();
    const days = dayDistance(from, to) + 1;
    const previousTo = shiftDate(from, -1);
    const previousFrom = shiftDate(previousTo, -(days - 1));
    const previousReportQuery = query({ dateFrom: previousFrom, dateTo: previousTo, serviceId, status: bookingStatus });
    const previousFinanceQuery = query({ from: previousFrom, to: previousTo, currency, granularity: 'day' });
    setComparisonError('');
    Promise.allSettled([
      api(`/vendor/reports?${previousReportQuery}`, { signal: controller.signal }),
      api(`/provider/financial-management/summary?${previousFinanceQuery}`, { signal: controller.signal }),
    ]).then(([reportResult, financeResult]) => {
      if (reportResult.status === 'rejected') throw reportResult.reason;
      setPreviousReports(reportResult.value?.data || null);
      if (financeResult.status === 'fulfilled' && financeResult.value?.data) {
        setPreviousFinancial(financeResult.value.data);
      } else {
        setPreviousFinancial(null);
        setComparisonError(financeResult.status === 'rejected'
          ? getError(financeResult.reason, 'Previous-period financial comparison is unavailable.')
          : 'Previous-period financial comparison response was incomplete.');
      }
    }).catch((issue) => {
      if (!controller.signal.aborted) setComparisonError(getError(issue, 'Previous-period comparison is unavailable.'));
    });
    return () => controller.abort();
  }, [api, bookingStatus, compare, currency, from, rangeInvalid, serviceId, to, reload]);

  useEffect(() => {
    if (activeTab !== 'customers') return undefined;
    const controller = new AbortController();
    setCustomerLoading(true);
    setCustomerError('');
    api('/vendor/customers?page=1&pageSize=8&sort=spend', { signal: controller.signal })
      .then((response) => setCustomers(response?.data || null))
      .catch((issue) => {
        if (!controller.signal.aborted) setCustomerError(getError(issue, 'Customer report could not be loaded.'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setCustomerLoading(false);
      });
    return () => controller.abort();
  }, [activeTab, api, reload]);

  useEffect(() => {
    if (!['sales', 'reviews'].includes(activeTab)) return undefined;
    const controller = new AbortController();
    setReviewLoading(true);
    setReviewError('');
    api('/vendor/reviews', { signal: controller.signal })
      .then((response) => setReviews(response?.data || []))
      .catch((issue) => {
        if (!controller.signal.aborted) setReviewError(getError(issue, 'Reviews could not be loaded.'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setReviewLoading(false);
      });
    return () => controller.abort();
  }, [activeTab, api, reload]);

  const trend = useMemo(() => makeTrend(from, to, financial?.trend, compare ? previousFinancial?.trend : []), [
    compare, financial?.trend, from, previousFinancial?.trend, to,
  ]);
  const bookingTotal = totalBookings(reports?.bookingStatus);
  const previousBookingTotal = totalBookings(previousReports?.bookingStatus);
  const revenueChange = compare ? amountChange(Number(financial?.netEarnings), Number(previousFinancial?.netEarnings)) : null;
  const bookingChange = compare ? amountChange(bookingTotal, previousBookingTotal) : null;
  const averageOrder = Number(financial?.paidCount) ? Number(financial.netEarnings || 0) / Number(financial.paidCount) : 0;
  const previousAverage = Number(previousFinancial?.paidCount)
    ? Number(previousFinancial.netEarnings || 0) / Number(previousFinancial.paidCount)
    : 0;
  const averageChange = compare ? amountChange(averageOrder, previousAverage) : null;
  const servicePerformance = reports?.servicePerformance || [];
  const serviceChartData = financial?.byService || [];
  const ratedReviews = reviews.filter((review) => review.status === 'published');
  const reviewCount = ratedReviews.length;
  const averageRating = reviewCount ? ratedReviews.reduce((sum, review) => sum + Number(review.rating || 0), 0) / reviewCount : 0;
  const ratingDistribution = [5, 4, 3, 2, 1].map((rating) => ({
    rating,
    count: ratedReviews.filter((review) => Number(review.rating) === rating).length,
  }));
  const weekdayCounts = useMemo(() => {
    const values = new Map();
    for (const item of transactions) {
      const date = String(item.date || '').slice(0, 10);
      if (!date) continue;
      const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(new Date(`${date}T12:00:00`));
      values.set(weekday, (values.get(weekday) || 0) + 1);
    }
    return [...values.entries()].sort((left, right) => right[1] - left[1])[0] || null;
  }, [transactions]);

  function exportCsv() {
    const sales = transactions || [];
    if (!sales.length) {
      setNotice('There are no sales records to export for this range.');
      return;
    }
    const headings = ['Transaction ID', 'Date', 'Booking Reference', 'Event', 'Service', 'Customer', 'Amount', 'Currency', 'Status'];
    const lines = [
      headings,
      ...sales.map((item) => [
        item.reference, item.date, item.bookingReference, item.booking, item.service,
        item.customer, item.amount, item.currency, item.status,
      ]),
    ].map((line) => line.map(csvCell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([`\uFEFF${lines}`], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `provider-sales-${from}-to-${to}.csv`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice(`Exported ${sales.length} recorded sales transactions.`);
  }

  const reportOptions = [
    { value: '30', label: 'Last 30 Days' },
    { value: '90', label: 'Last 90 Days' },
    { value: 'year', label: 'Last 12 Months' },
    { value: 'custom', label: 'Custom Range' },
  ];

  return <section className="provider-reports" aria-labelledby="provider-reports-title">
    <header className="provider-reports-heading">
      <div className="provider-reports-title">
        <span><BarChart3 size={22}/></span>
        <div><h1 id="provider-reports-title">Reports</h1><p>Track business performance and download reports from recorded data.</p></div>
      </div>
      <div className="provider-reports-actions">
        <label className="provider-reports-range"><CalendarDays size={16}/><span className="sr-only">Report date range</span>
          <select value={range} onChange={(event) => chooseRange(event.target.value)}>{reportOptions.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}</select>
        </label>
        <label className="provider-reports-compare"><input type="checkbox" checked={compare} onChange={(event) => setCompare(event.target.checked)}/><span>vs Previous Period</span></label>
        <button type="button" onClick={exportCsv} disabled={loading || Boolean(transactionError)}><Download size={15}/>Export CSV</button>
        <button type="button" onClick={() => window.print()}><FileText size={15}/>Export PDF</button>
      </div>
    </header>

    <div className="provider-reports-date-filters">
      <label>From <input type="date" aria-label="Report start date" value={from} max={to} onChange={(event) => { setRange('custom'); setFrom(event.target.value); }}/></label>
      <label>To <input type="date" aria-label="Report end date" value={to} min={from} onChange={(event) => { setRange('custom'); setTo(event.target.value); }}/></label>
      {financial?.currencyOptions?.length > 1 && <label>Currency <select aria-label="Report currency" value={currency} onChange={(event) => setCurrency(event.target.value)}>{financial.currencyOptions.map((option) => <option value={option} key={option}>{option}</option>)}</select></label>}
      {notice && <span role="status">{notice}</span>}
    </div>

    {error && <div className="provider-reports-error" role="alert">{error}<button type="button" onClick={() => setReload((value) => value + 1)}>Retry</button></div>}
    {financialError && <div className="provider-reports-comparison-note" role="status">Financial analytics unavailable: {financialError}<button type="button" onClick={() => setReload((value) => value + 1)}>Retry</button></div>}
    {comparisonError && compare && <div className="provider-reports-comparison-note" role="status">{comparisonError}</div>}

    <nav className="provider-reports-tabs" aria-label="Report categories">
      {TABS.map(([key, label, Icon]) => <button type="button" className={activeTab === key ? 'active' : ''} aria-current={activeTab === key ? 'page' : undefined} key={key} onClick={() => setActiveTab(key)}><Icon size={16}/>{label}</button>)}
    </nav>

    <div className="provider-reports-stats">
      <Stat icon={ShoppingCart} label="Total Revenue" value={loading ? 'Loading…' : financialError ? 'Unavailable' : money(financial?.netEarnings, currency)} note={financialError || 'Verified paid transactions, less confirmed refunds'} change={revenueChange} tone="blue"/>
      <Stat icon={CalendarDays} label="Total Bookings" value={loading ? 'Loading…' : bookingTotal.toLocaleString()} note="Bookings in selected event-date range" change={bookingChange} tone="green"/>
      <Stat icon={BarChart3} label="Average Order Value" value={loading ? 'Loading…' : financialError ? 'Unavailable' : money(averageOrder, currency)} note={financialError || 'Average net amount per paid transaction'} change={averageChange} tone="purple"/>
      <Stat icon={FileText} label="Platform Fees" value="Not recorded" note="No commission or fee ledger is configured" tone="orange" subdued/>
    </div>

    {activeTab === 'sales' && <div className="provider-reports-content">
      <div className="provider-reports-charts">
        <section className="provider-reports-panel provider-reports-revenue-panel">
          <div className="provider-reports-panel-heading provider-reports-sales-heading"><h2><BarChart3 size={17}/> Revenue Trend</h2><div className="provider-reports-legend"><span><i className="current"/>This Period</span>{compare && <span><i className="previous"/>Previous Period</span>}</div></div>
          {loading ? <LoadingPanel rows={6}/> : financialError ? <EmptyPanel>Revenue trend is unavailable because financial analytics could not be loaded.</EmptyPanel> : trend.some((item) => item.revenue || item.previousRevenue)
            ? <div className="provider-reports-chart"><ResponsiveContainer width="100%" height="100%">
              <LineChart data={trend} margin={{ top: 10, right: 12, left: 3, bottom: 3 }}>
                <CartesianGrid stroke="#e9eef6" vertical={false}/>
                <XAxis dataKey="label" minTickGap={28} tick={{ fontSize: 10, fill: '#77859a' }}/>
                <YAxis width={47} tick={{ fontSize: 10, fill: '#77859a' }}/>
                <Tooltip content={<ReportTooltip currency={currency}/>}/>
                <Line type="monotone" dataKey="revenue" name="This Period" stroke="#1472e8" strokeWidth={2.6} dot={false}/>
                {compare && <Line type="monotone" dataKey="previousRevenue" name="Previous Period" stroke="#a8c8f7" strokeWidth={2} strokeDasharray="5 4" dot={false}/>}
              </LineChart>
            </ResponsiveContainer></div>
            : <EmptyPanel>No paid revenue in the selected date range.</EmptyPanel>}
        </section>

        <section className="provider-reports-panel provider-reports-service-panel">
          <div className="provider-reports-panel-heading"><h2><Star size={17}/> Revenue by Service</h2></div>
          {loading ? <LoadingPanel rows={5}/> : financialError ? <EmptyPanel>Service revenue is unavailable because financial analytics could not be loaded.</EmptyPanel> : serviceChartData.length
            ? <div className="provider-reports-donut-area">
              <div className="provider-reports-donut">
                <ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={serviceChartData} dataKey="amount" nameKey="service" innerRadius="60%" outerRadius="88%" paddingAngle={2}>
                  {serviceChartData.map((item, index) => <Cell key={`${item.service}-${index}`} fill={COLORS[index % COLORS.length]}/>)}
                </Pie><Tooltip formatter={(value) => money(value, currency)}/></PieChart></ResponsiveContainer>
                <span><b>{money(financial?.netEarnings, currency)}</b><small>Total</small></span>
              </div>
              <ul>{serviceChartData.slice(0, 5).map((item, index) => <li key={`${item.service}-${index}`}><i style={{ backgroundColor: COLORS[index % COLORS.length] }}/><span>{item.service}</span><b>{money(item.amount, currency)}</b></li>)}</ul>
            </div>
            : <EmptyPanel>No service revenue for this range.</EmptyPanel>}
        </section>
      </div>

      <div className="provider-reports-lower-grid">
        <section className="provider-reports-panel provider-reports-sales-table">
          <div className="provider-reports-panel-heading"><h2><FileText size={17}/> Recent Sales Details</h2><button type="button" onClick={() => onNavigate?.('payments')}>View all →</button></div>
          {loading ? <LoadingPanel rows={5}/> : transactionError ? <div className="provider-reports-error" role="alert">{transactionError}<button type="button" onClick={() => setReload((value) => value + 1)}>Retry</button></div> : transactions.length
            ? <div className="provider-reports-table-wrap"><table><thead><tr><th>Date</th><th>Booking Reference</th><th>Service</th><th>Customer</th><th>Amount</th><th>Status</th></tr></thead><tbody>
              {transactions.slice(0, 5).map((item) => <tr key={item.id}><td data-label="Date">{dateLabel(item.date, { month: 'short', day: 'numeric', year: 'numeric' })}</td><td data-label="Booking Reference"><strong>{item.bookingReference}</strong></td><td data-label="Service">{item.service}</td><td data-label="Customer">{item.customer || '—'}</td><td data-label="Amount">{money(item.amount, item.currency)}</td><td data-label="Status"><span className="provider-reports-status paid">{item.status}</span></td></tr>)}
            </tbody></table></div>
            : <EmptyPanel>No paid transactions in this date range.</EmptyPanel>}
        </section>
        <section className="provider-reports-panel provider-reports-insights">
          <div className="provider-reports-panel-heading"><h2><Star size={17}/> Key Insights</h2></div>
          <ul>
            <li><span className="insight-icon green">↗</span><p>{revenueChange === null ? 'No previous paid revenue is available for a percentage comparison.' : `Revenue ${revenueChange >= 0 ? 'increased' : 'decreased'} by ${Math.abs(revenueChange)}% compared with the previous period.`}</p></li>
            <li><span className="insight-icon blue"><CalendarDays size={16}/></span><p>{transactionError ? 'Sales date insight is unavailable.' : weekdayCounts ? `Most recorded sales in this sample were on ${weekdayCounts[0]} (${weekdayCounts[1]}).` : 'No sales dates are available for this period.'}</p></li>
            <li><span className="insight-icon purple"><Star size={16}/></span><p>{reviewLoading ? 'Loading review summary…' : reviewError ? 'Rating insight is unavailable.' : reviewCount ? `Average rating is ${averageRating.toFixed(1)} / 5 from ${reviewCount} reviews.` : 'No customer reviews have been recorded yet.'}</p></li>
          </ul>
          <p className="provider-reports-insight-note">Insights use the currently loaded records; no forecast or estimated fee values are shown.</p>
        </section>
      </div>
    </div>}

    {activeTab === 'bookings' && <section className="provider-reports-panel provider-reports-tab-content">
      <div className="provider-reports-panel-heading"><div><h2><CalendarDays size={17}/> Booking Outcomes</h2><p>Bookings matched to the selected date and service filters.</p></div>
        <label className="provider-reports-filter"><span>Status</span><select aria-label="Filter booking report by status" value={bookingStatus} onChange={(event) => setBookingStatus(event.target.value)}><option value="">All statuses</option>{BOOKING_STATUSES.map((value) => <option value={value} key={value}>{value.replaceAll('_', ' ')}</option>)}</select></label>
      </div>
      {loading ? <LoadingPanel rows={6}/> : Object.keys(reports?.bookingStatus || {}).length
        ? <div className="provider-reports-booking-chart"><ResponsiveContainer width="100%" height="100%"><ComposedChart data={Object.entries(reports.bookingStatus).map(([status, count]) => ({ status: status.replaceAll('_', ' '), count }))} margin={{ top: 16, right: 12, left: 0, bottom: 2 }}>
          <CartesianGrid stroke="#e9eef6" vertical={false}/><XAxis dataKey="status" tick={{ fontSize: 10, fill: '#77859a' }}/><YAxis allowDecimals={false} width={34} tick={{ fontSize: 10, fill: '#77859a' }}/><Tooltip/><Bar dataKey="count" name="Bookings" fill="#2278e8" radius={[5, 5, 0, 0]}/>
        </ComposedChart></ResponsiveContainer></div>
        : <EmptyPanel>No bookings match the selected filters.</EmptyPanel>}
      <div className="provider-reports-status-grid">{BOOKING_STATUSES.map((value) => <article key={value}><span>{value.replaceAll('_', ' ')}</span><strong>{reports?.bookingStatus?.[value] || 0}</strong></article>)}</div>
    </section>}

    {activeTab === 'services' && <section className="provider-reports-panel provider-reports-tab-content">
      <div className="provider-reports-panel-heading"><div><h2><Star size={17}/> Services Performance</h2><p>Booking volume and quoted value, shown separately by currency.</p></div>
        <label className="provider-reports-filter"><span>Service</span><select aria-label="Filter service performance" value={serviceId} onChange={(event) => setServiceId(event.target.value)}><option value="">All services</option>{services.map((service) => <option value={service.id} key={service.id}>{service.title}</option>)}</select></label>
      </div>
      {loading ? <LoadingPanel rows={5}/> : servicePerformance.length
        ? <div className="provider-reports-table-wrap"><table><thead><tr><th>Service</th><th>Bookings</th><th>Confirmed / completed</th><th>Quoted value</th><th>Currency</th></tr></thead><tbody>{servicePerformance.map((item, index) => <tr key={`${item.service}-${item.currency}-${index}`}><td data-label="Service"><strong>{item.service}</strong></td><td data-label="Bookings">{item.bookings}</td><td data-label="Confirmed / completed">{item.confirmedBookings}</td><td data-label="Quoted value">{money(item.quotedValue, item.currency)}</td><td data-label="Currency">{item.currency}</td></tr>)}</tbody></table></div>
        : <EmptyPanel>No service performance records match these filters.</EmptyPanel>}
    </section>}

    {activeTab === 'customers' && <section className="provider-reports-panel provider-reports-tab-content">
      <div className="provider-reports-panel-heading"><div><h2><UsersRound size={17}/> Customer Summary</h2><p>Customer totals are lifetime figures from your provider profile.</p></div></div>
      {customerError && <div className="provider-reports-error" role="alert">{customerError}<button type="button" onClick={() => setReload((value) => value + 1)}>Retry</button></div>}
      {customerLoading ? <LoadingPanel rows={5}/> : customers
        ? <>
          <div className="provider-reports-customer-stats"><article><span>Total Customers</span><strong>{customers.summary?.totalCustomers || 0}</strong></article><article><span>New This Month</span><strong>{customers.summary?.newThisMonth || 0}</strong></article><article><span>Repeat Customers</span><strong>{customers.summary?.repeatCustomers || 0}</strong></article><article><span>Average Spend</span><strong>{customers.summary?.averageSpend == null ? 'Mixed currencies' : money(customers.summary.averageSpend, customers.summary.currency || currency)}</strong></article></div>
          <div className="provider-reports-table-wrap"><table><thead><tr><th>Customer</th><th>Bookings</th><th>Booked Value</th><th>Last Booking</th><th>Rating</th></tr></thead><tbody>{customers.customers?.map((customer) => <tr key={customer.id}><td data-label="Customer"><strong>{customer.name || 'Name not provided'}</strong></td><td data-label="Bookings">{customer.totalBookings}</td><td data-label="Booked Value">{customer.totalSpend == null ? 'Mixed currencies' : money(customer.totalSpend, customer.currency || currency)}</td><td data-label="Last Booking">{dateLabel(customer.lastBooking, { month: 'short', day: 'numeric', year: 'numeric' })}</td><td data-label="Rating">{customer.ratingCount ? `${Number(customer.averageRating).toFixed(1)} / 5` : '—'}</td></tr>)}</tbody></table></div>
          {!customers.customers?.length && <EmptyPanel>No customer records yet.</EmptyPanel>}
        </>
        : <EmptyPanel>Customer report is not available.</EmptyPanel>}
    </section>}

    {activeTab === 'reviews' && <section className="provider-reports-panel provider-reports-tab-content">
      <div className="provider-reports-panel-heading"><div><h2><MessageCircle size={17}/> Reviews & Ratings</h2><p>Published and moderated customer feedback.</p></div></div>
      {reviewError && <div className="provider-reports-error" role="alert">{reviewError}<button type="button" onClick={() => setReload((value) => value + 1)}>Retry</button></div>}
      {reviewLoading ? <LoadingPanel rows={5}/> : reviews.length
        ? <div className="provider-reports-review-layout">
          <div className="provider-reports-rating-summary"><strong>{averageRating.toFixed(1)}<small> / 5</small></strong><span>{'★'.repeat(Math.round(averageRating))}{'☆'.repeat(5 - Math.round(averageRating))}</span><p>{reviewCount} published reviews</p>
            {ratingDistribution.map(({ rating, count }) => <div className="provider-reports-rating-row" key={rating}><span>{rating} stars</span><i><b style={{ width: `${reviewCount ? (count / reviewCount) * 100 : 0}%` }}/></i><small>{count}</small></div>)}
          </div>
          <div className="provider-reports-review-list">{reviews.slice(0, 12).map((review) => <article key={review.id}><div><strong>{review.customer || 'Customer'}</strong><span>{'★'.repeat(Number(review.rating))}{'☆'.repeat(5 - Number(review.rating))}</span></div><small>{dateLabel(review.createdAt, { month: 'short', day: 'numeric', year: 'numeric' })} · {review.status}</small><p>{review.comment || 'No written comment.'}</p></article>)}</div>
        </div>
        : <EmptyPanel>No customer reviews have been recorded yet.</EmptyPanel>}
    </section>}

    <p className="provider-reports-footnote">Revenue is based on verified payment records. Payouts, platform fees, and forecasts are not included because the current system does not record them.</p>
  </section>;
}
