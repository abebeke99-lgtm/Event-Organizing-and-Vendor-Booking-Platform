import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDownToLine,
  Banknote,
  Building2,
  BriefcaseBusiness,
  CalendarDays,
  ChartNoAxesCombined,
  CheckCircle2,
  Clock3,
  CreditCard,
  Eye,
  Info,
  Package,
  Search,
  ShieldAlert,
  WalletCards,
  X,
} from 'lucide-react';
import {
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import './providerFinancialManagement.css';

const COLORS = ['var(--theme-primary)', 'var(--theme-primary-hover)', 'var(--theme-success)', 'var(--theme-muted)', 'var(--theme-primary-light)', 'var(--theme-warning-dark)', 'var(--theme-danger)', 'var(--theme-border)'];
const PAYMENT_STATUSES = ['all', 'paid', 'pending', 'authorized', 'partially_refunded', 'refunded', 'refund_pending', 'failed', 'cancelled'];
const REFUND_STATUSES = ['all', 'pending', 'processing', 'succeeded', 'failed', 'rejected'];
const FINANCE_TABS = Object.freeze([
  ['overview', 'Financial overview'],
  ['transactions', 'Payment management'],
  ['revenue', 'Revenue management'],
  ['refunds', 'Refund management'],
  ['commissions', 'Commission management'],
  ['payouts', 'Payout management'],
  ['business', 'Business management'],
]);

function isFinanceTab(value) {
  return FINANCE_TABS.some(([tab]) => tab === value);
}

function localDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function dateLabel(value) {
  if (!value) return '—';
  const dateValue = String(value).replace(' ', 'T');
  const parsed = new Date(/^\d{4}-\d{2}-\d{2}$/.test(dateValue) ? `${dateValue}T12:00:00` : dateValue);
  return Number.isNaN(parsed.getTime()) ? String(value) : new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(parsed);
}

function money(value, currency = 'ETB') {
  try {
    return new Intl.NumberFormat('en-ET', {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(Number(value || 0));
  } catch {
    return `${currency} ${Number(value || 0).toLocaleString()}`;
  }
}

function apiError(error, fallback) {
  return error?.response?.data?.error || error?.response?.data?.message || error?.message || fallback;
}

function paymentStatusLabel(status) {
  if (status === 'all') return 'All transactions';
  if (status === 'paid') return 'Successful payments';
  const labels = {
    pending: 'Pending payments',
    authorized: 'Authorized payments',
    partially_refunded: 'Partially refunded',
    refunded: 'Refunded',
    refund_pending: 'Refund pending',
    failed: 'Failed payments',
    cancelled: 'Cancelled',
  };
  return labels[status] || status.replaceAll('_', ' ');
}

function queryString(values) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== '' && value !== undefined && value !== null) params.set(key, String(value));
  }
  return params.toString();
}

function safeCsv(value) {
  const text = String(value ?? '');
  const protectedText = /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${protectedText.replaceAll('"', '""')}"`;
}

function StatCard({ icon: Icon, label, value, caption, tone, unavailable = false }) {
  return <article className={`provider-finance-stat ${tone}${unavailable ? ' is-unavailable' : ''}`}>
    <span className="provider-finance-stat-icon"><Icon size={20}/></span>
    <div><p>{label}</p><strong>{value}</strong><small>{caption}</small></div>
  </article>;
}

function ChartTooltip({ active, payload, label, currency }) {
  if (!active || !payload?.length) return null;
  return <div className="provider-finance-tooltip">
    <strong>{label}</strong>
    {payload.map((item) => <span key={item.dataKey}>{item.name}: {money(item.value, currency)}</span>)}
  </div>;
}

export default function ProviderFinancialManagement({ api, onNavigate }) {
  const today = useMemo(() => localDate(new Date()), []);
  const thirtyDaysAgo = useMemo(() => {
    const date = new Date();
    date.setDate(date.getDate() - 29);
    return localDate(date);
  }, []);
  const [from, setFrom] = useState(thirtyDaysAgo);
  const [to, setTo] = useState(today);
  const [currency, setCurrency] = useState('ETB');
  const [granularity, setGranularity] = useState('day');
  const [summary, setSummary] = useState(null);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [summaryError, setSummaryError] = useState('');
  const [rows, setRows] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 10, total: 0, totalPages: 1 });
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState(() => {
    const value = new URLSearchParams(window.location.search).get('status');
    return PAYMENT_STATUSES.includes(value) ? value : 'all';
  });
  const [method, setMethod] = useState('all');
  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] = useState(() => {
    const tab = new URLSearchParams(window.location.search).get('tab');
    return isFinanceTab(tab) ? tab : 'overview';
  });
  const [transactionsLoading, setTransactionsLoading] = useState(true);
  const [transactionsError, setTransactionsError] = useState('');
  const [refundRows, setRefundRows] = useState([]);
  const [refundPagination, setRefundPagination] = useState({ page: 1, pageSize: 10, total: 0, totalPages: 1 });
  const [refundStatus, setRefundStatus] = useState('all');
  const [refundPage, setRefundPage] = useState(1);
  const [refundLoading, setRefundLoading] = useState(false);
  const [refundError, setRefundError] = useState('');
  const [selectedTransaction, setSelectedTransaction] = useState(null);
  const [transactionDetails, setTransactionDetails] = useState(null);
  const [transactionDetailsLoading, setTransactionDetailsLoading] = useState(false);
  const [transactionDetailsError, setTransactionDetailsError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    function syncNavigationState() {
      const params = new URLSearchParams(window.location.search);
      const tab = params.get('tab');
      setActiveTab(isFinanceTab(tab) ? tab : 'overview');
      const nextStatus = params.get('status');
      if (PAYMENT_STATUSES.includes(nextStatus)) setStatus(nextStatus);
    }
    window.addEventListener('popstate', syncNavigationState);
    return () => window.removeEventListener('popstate', syncNavigationState);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const params = queryString({ from, to, currency, granularity });
    setSummaryLoading(true);
    setSummaryError('');
    api(`/provider/financial-management/summary?${params}`, { signal: controller.signal })
      .then((response) => {
        const nextSummary = response?.data;
        if (!nextSummary) throw new Error('Financial summary response was empty.');
        setSummary(nextSummary);
        const options = nextSummary.currencyOptions || [];
        if (options.length && !options.includes(currency)) {
          setCurrency(options.includes(nextSummary.defaultCurrency) ? nextSummary.defaultCurrency : options[0]);
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setSummary(null);
          setSummaryError(apiError(error, 'Financial summary could not be loaded.'));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setSummaryLoading(false);
      });
    return () => controller.abort();
  }, [api, currency, from, granularity, reload, to]);

  useEffect(() => {
    if (!['overview', 'transactions'].includes(activeTab)) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const params = queryString({ from, to, currency, status, method: method === 'all' ? '' : method, search, page, pageSize: 10 });
      setTransactionsLoading(true);
      setTransactionsError('');
      api(`/provider/financial-management/transactions?${params}`, { signal: controller.signal })
        .then((response) => {
          setRows(response?.data || []);
          setPagination(response?.pagination || { page, pageSize: 10, total: 0, totalPages: 1 });
        })
        .catch((error) => {
          if (!controller.signal.aborted) {
            setTransactionsError(apiError(error, 'Transactions could not be loaded.'));
            setRows([]);
            setPagination({ page, pageSize: 10, total: 0, totalPages: 1 });
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setTransactionsLoading(false);
        });
    }, search ? 250 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [activeTab, api, currency, from, method, page, reload, search, status, to]);

  useEffect(() => {
    if (activeTab !== 'refunds') return undefined;
    const controller = new AbortController();
    setRefundLoading(true);
    setRefundError('');
    const params = queryString({ from, to, status: refundStatus, page: refundPage, pageSize: 10 });
    api(`/provider/financial-management/refunds?${params}`, { signal: controller.signal })
      .then((response) => {
        setRefundRows(response?.data || []);
        setRefundPagination(response?.pagination || { page: refundPage, pageSize: 10, total: 0, totalPages: 1 });
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setRefundError(apiError(error, 'Refund history could not be loaded.'));
          setRefundRows([]);
          setRefundPagination({ page: refundPage, pageSize: 10, total: 0, totalPages: 1 });
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setRefundLoading(false);
      });
    return () => controller.abort();
  }, [activeTab, api, from, refundPage, refundStatus, reload, to]);

  useEffect(() => {
    if (!selectedTransaction) {
      setTransactionDetails(null);
      setTransactionDetailsError('');
      return undefined;
    }
    const controller = new AbortController();
    setTransactionDetailsLoading(true);
    setTransactionDetailsError('');
    api(`/provider/financial-management/transactions/${selectedTransaction.id}`, { signal: controller.signal })
      .then((response) => {
        if (!response?.data) throw new Error('Transaction details were empty.');
        setTransactionDetails(response.data);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setTransactionDetailsError(apiError(error, 'Transaction details could not be loaded.'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setTransactionDetailsLoading(false);
      });
    return () => controller.abort();
  }, [api, selectedTransaction]);

  function changeTab(tab) {
    if (!isFinanceTab(tab)) return;
    setActiveTab(tab);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', tab);
    window.history.pushState({}, '', `${url.pathname}${url.search}${url.hash}`);
    if (tab === 'transactions') setPage(1);
    if (tab === 'refunds') setRefundPage(1);
  }

  async function exportTransactions() {
    const exportFilters = { from, to, currency, status, method: method === 'all' ? '' : method, search };
    setExporting(true);
    setNotice('');
    try {
      const firstResponse = await api(`/provider/financial-management/transactions?${queryString({ ...exportFilters, page: 1, pageSize: 50 })}`);
      const firstPage = firstResponse?.data || [];
      const total = Number(firstResponse?.pagination?.total || 0);
      if (total > 10000) throw new Error('More than 10,000 transactions match. Narrow the date range or filters and export again.');
      const allRows = [...firstPage];
      const totalPages = Number(firstResponse?.pagination?.totalPages || 1);
      for (let exportPage = 2; exportPage <= totalPages; exportPage += 1) {
        const response = await api(`/provider/financial-management/transactions?${queryString({ ...exportFilters, page: exportPage, pageSize: 50 })}`);
        if (!Array.isArray(response?.data)) throw new Error('A transaction page could not be loaded for export.');
        allRows.push(...response.data);
      }
      if (!allRows.length) {
        setNotice('There are no transaction records to export for these filters.');
        return;
      }
    const headings = ['Transaction ID', 'Date', 'Booking Reference', 'Event', 'Service', 'Customer', 'Amount', 'Refunded', 'Currency', 'Method', 'Status'];
    const content = [
      ['EventHub', 'Provider payment transactions'],
      ['Date range', `${from} to ${to}`],
      ['Currency', currency],
      ['Payment status', status],
      ['Generated', new Date().toLocaleString()],
      [],
      headings,
      ...allRows.map((row) => [
        row.reference, row.date, row.bookingReference, row.booking, row.service, row.customer,
        row.amount, row.refunded, row.currency, row.method, row.status,
      ]),
    ].map((line) => line.map(safeCsv).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([`\uFEFF${content}`], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `eventhub-provider-transactions-${from}-to-${to}.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice(`${allRows.length.toLocaleString()} filtered transactions exported.`);
    } catch (error) {
      setNotice(`Transaction export failed: ${apiError(error, 'Transactions could not be exported.')}`);
    } finally {
      setExporting(false);
    }
  }

  const chartData = (summary?.trend || []).map((item) => ({
    ...item,
    label: dateLabel(item.period),
  }));
  const methodOptions = [...new Set(rows.map((row) => String(row.method || '').trim()).filter(Boolean))].sort();
  const serviceData = summary?.byService || [];
  const eventRevenue = summary?.byEvent || [];
  const paymentStatusData = summary?.paymentStatuses || [];
  const pendingCount = paymentStatusData
    .filter((item) => ['pending', 'authorized'].includes(item.status))
    .reduce((total, item) => total + item.count, 0);

  return <section className="provider-finance" aria-labelledby="provider-finance-title">
    <header className="provider-finance-hero">
      <div className="provider-finance-hero-icon"><CreditCard size={30}/></div>
      <div className="provider-finance-hero-copy">
        <p>EVENTHUB FINANCE</p>
        <h1 id="provider-finance-title">Finance &amp; Business Management</h1>
        <span>Review verified payments, revenue performance, and available business finance tools.</span>
      </div>
      <div className="provider-finance-hero-actions">
        <label><CalendarDays size={16}/><span className="sr-only">Date range</span>
          <select aria-label="Select date range" value={`${from}|${to}`} onChange={(event) => {
            const [nextFrom, nextTo] = event.target.value.split('|');
            setFrom(nextFrom);
            setTo(nextTo);
            setPage(1);
            setRefundPage(1);
          }} disabled={exporting}>
            <option value={`${thirtyDaysAgo}|${today}`}>Last 30 days</option>
            <option value={`${localDate(new Date(Date.now() - 89 * 86400000))}|${today}`}>Last 90 days</option>
            <option value={`${localDate(new Date(Date.now() - 364 * 86400000))}|${today}`}>Last 12 months</option>
            <option value={`${from}|${to}`}>Custom range</option>
          </select>
        </label>
        <button type="button" className="provider-finance-export" onClick={exportTransactions} disabled={exporting || transactionsLoading}><ArrowDownToLine size={16}/>{exporting ? 'Preparing…' : 'Export payments'}</button>
      </div>
    </header>

    <div className="provider-finance-date-filters">
      <label>From <input type="date" aria-label="From date" value={from} max={to} disabled={exporting} onChange={(event) => { setFrom(event.target.value); setPage(1); setRefundPage(1); }}/></label>
      <label>To <input type="date" aria-label="To date" value={to} min={from} disabled={exporting} onChange={(event) => { setTo(event.target.value); setPage(1); setRefundPage(1); }}/></label>
      {summary?.currencyOptions?.length > 1 && <label>Currency <select aria-label="Currency" value={currency} disabled={exporting} onChange={(event) => { setCurrency(event.target.value); setPage(1); }}>{summary.currencyOptions.map((option) => <option key={option}>{option}</option>)}</select></label>}
      {summaryError && <button type="button" className="provider-finance-retry" onClick={() => setReload((value) => value + 1)}>Retry</button>}
    </div>

    {summaryError && <div className="provider-finance-error" role="alert"><AlertCircle size={17}/>{summaryError}<button type="button" onClick={() => setReload((value) => value + 1)}>Retry</button></div>}
    {notice && <p className="provider-finance-notice" role="status">{notice}</p>}

    <div className="provider-finance-stats">
      <StatCard icon={Banknote} label="Total Revenue" value={summaryLoading ? 'Loading…' : summaryError ? 'Unavailable' : money(summary?.totalRevenue, currency)} caption="All-time verified successful payments before refunds" tone="blue" unavailable={Boolean(summaryError)}/>
      <StatCard icon={CalendarDays} label="Monthly Revenue" value={summaryLoading ? 'Loading…' : summaryError ? 'Unavailable' : money(summary?.monthlyRevenue, currency)} caption="Current calendar month · selected currency" tone="green" unavailable={Boolean(summaryError)}/>
      <StatCard icon={Banknote} label="Gross Revenue" value={summaryLoading ? 'Loading…' : summaryError ? 'Unavailable' : money(summary?.grossRevenue, currency)} caption="Selected date range before confirmed refunds" tone="blue" unavailable={Boolean(summaryError)}/>
      <StatCard icon={WalletCards} label="Net Revenue" value={summaryLoading ? 'Loading…' : summaryError ? 'Unavailable' : money(summary?.netEarnings, currency)} caption="Selected-range payments less confirmed refunds" tone="green" unavailable={Boolean(summaryError)}/>
      <StatCard icon={CreditCard} label="Total Payments" value={summaryLoading ? 'Loading…' : summaryError ? 'Unavailable' : Number(summary?.totalPayments || 0).toLocaleString()} caption="All recorded payment statuses" tone="orange" unavailable={Boolean(summaryError)}/>
      <StatCard icon={Clock3} label="Pending Payments" value={summaryLoading ? 'Loading…' : summaryError ? 'Unavailable' : Number(pendingCount).toLocaleString()} caption={`${money(summary?.pendingPayments, currency)} pending or authorized`} tone="orange" unavailable={Boolean(summaryError)}/>
      <StatCard icon={WalletCards} label="Total Refunds" value={summaryLoading ? 'Loading…' : summaryError ? 'Unavailable' : money(summary?.refunded, currency)} caption="Confirmed refunds on selected-range payments" tone="blue" unavailable={Boolean(summaryError)}/>
      <StatCard icon={WalletCards} label="Available Balance" value="Not configured" caption="No payout balance ledger is available" tone="orange" unavailable/>
    </div>

    <nav className="provider-finance-tabs" role="tablist" aria-label="Finance and business management sections">
      {FINANCE_TABS.map(([tab, label]) => <button
        type="button"
        role="tab"
        id={`provider-finance-tab-${tab}`}
        aria-controls="provider-finance-tabpanel"
        aria-selected={activeTab === tab}
        key={tab}
        className={activeTab === tab ? 'active' : ''}
        disabled={exporting}
        onClick={() => changeTab(tab)}
      >{tab === 'refunds' ? `${label} (${refundPagination.total})` : label}</button>)}
    </nav>

    <div
      className={`provider-finance-main-grid${activeTab === 'overview' ? '' : ' single'}`}
      role="tabpanel"
      id="provider-finance-tabpanel"
      aria-labelledby={`provider-finance-tab-${activeTab}`}
      tabIndex={0}
    >
      <div className="provider-finance-primary-column">
        {['overview', 'revenue'].includes(activeTab) && <>
        <div className="provider-finance-chart-grid">
          <section className="provider-finance-panel provider-finance-earnings-chart">
            <div className="provider-finance-panel-heading">
              <div><h2>Earnings Overview</h2><p>Verified net payments · {currency}</p></div>
              <label><span className="sr-only">Chart interval</span><select value={granularity} onChange={(event) => setGranularity(event.target.value)}><option value="day">Daily</option><option value="week">Weekly</option><option value="month">Monthly</option><option value="year">Annual</option></select></label>
            </div>
            {summaryLoading ? <div className="provider-finance-chart-skeleton" aria-label="Loading earnings chart"/> : chartData.length
              ? <div className="provider-finance-line-chart"><ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData} margin={{ top: 12, right: 12, left: 2, bottom: 3 }}>
                  <CartesianGrid stroke="var(--theme-border)" vertical={false}/>
                  <XAxis dataKey="label" tick={{ fontSize: 10, fill: 'var(--theme-muted)' }} minTickGap={24}/>
                  <YAxis tick={{ fontSize: 10, fill: 'var(--theme-muted)' }} width={48}/>
                  <Tooltip content={<ChartTooltip currency={currency}/>}/>
                  <Line type="monotone" dataKey="netEarnings" name="Net earnings" stroke="var(--theme-primary)" strokeWidth={3} dot={{ r: 3, fill: 'var(--theme-primary)' }}/>
                  <Line type="monotone" dataKey="refunded" name="Refunded" stroke="var(--theme-warning-dark)" strokeWidth={2} dot={false}/>
                </LineChart>
              </ResponsiveContainer></div>
              : <div className="provider-finance-chart-empty">{summaryError ? 'Earnings are unavailable.' : 'No payment activity in this date range.'}</div>}
          </section>

          <section className="provider-finance-panel provider-finance-service-chart">
            <div className="provider-finance-panel-heading"><div><h2>Revenue by Service</h2><p>Captured payments after confirmed refunds</p></div></div>
            {summaryLoading ? <div className="provider-finance-chart-skeleton" aria-label="Loading service revenue"/> : serviceData.length
              ? <div className="provider-finance-donut-wrap">
                <div className="provider-finance-donut"><ResponsiveContainer width="100%" height="100%">
                  <PieChart><Pie data={serviceData} dataKey="amount" nameKey="service" innerRadius="62%" outerRadius="92%" paddingAngle={2}>
                    {serviceData.map((item, index) => <Cell key={`${item.service}-${index}`} fill={COLORS[index % COLORS.length]}/>)}
                  </Pie><Tooltip formatter={(value) => money(value, currency)}/></PieChart>
                </ResponsiveContainer><span><strong>{money(summary?.netEarnings, currency)}</strong><small>Total</small></span></div>
                <ul>{serviceData.slice(0, 5).map((item, index) => <li key={`${item.service}-${index}`}><i style={{ backgroundColor: COLORS[index % COLORS.length] }}/><span>{item.service}</span><strong>{money(item.amount, currency)}</strong></li>)}</ul>
              </div>
              : <div className="provider-finance-chart-empty">No service revenue to display.</div>}
          </section>
        </div>
        <section className="provider-finance-panel provider-finance-status-panel">
          <div className="provider-finance-panel-heading"><div><h2>Payment status distribution</h2><p>Payment counts for {currency} in the selected date range.</p></div></div>
          {paymentStatusData.length ? <div className="provider-finance-status-content">
            <div className="provider-finance-status-chart"><ResponsiveContainer width="100%" height="100%">
              <PieChart><Pie data={paymentStatusData} dataKey="count" nameKey="status" innerRadius="58%" outerRadius="84%" paddingAngle={2}>
                {paymentStatusData.map((item, index) => <Cell key={item.status} fill={COLORS[index % COLORS.length]}/>)}
              </Pie><Tooltip formatter={(value, name) => [Number(value).toLocaleString(), String(name).replaceAll('_', ' ')]}/></PieChart>
            </ResponsiveContainer></div>
            <ul>{paymentStatusData.map((item, index) => <li key={item.status}><i style={{ backgroundColor: COLORS[index % COLORS.length] }}/><span>{item.status.replaceAll('_', ' ')}</span><strong>{Number(item.count).toLocaleString()}</strong></li>)}</ul>
          </div> : <div className="provider-finance-chart-empty">{summaryLoading ? 'Loading payment status…' : summaryError ? 'Payment statuses are unavailable.' : 'No payment activity in this date range.'}</div>}
        </section>
        </>}

        {activeTab === 'transactions' && <section className="provider-finance-panel provider-finance-transactions">
            <div className="provider-finance-table-toolbar">
              <label className="provider-finance-search"><Search size={16}/><span className="sr-only">Search transactions</span><input value={search} disabled={exporting} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search reference, event, service, customer…"/></label>
              <label><span className="sr-only">Payment status</span><select aria-label="Filter by payment status" value={status} disabled={exporting} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>{PAYMENT_STATUSES.map((value) => <option value={value} key={value}>{paymentStatusLabel(value)}</option>)}</select></label>
              <label><span className="sr-only">Payment method</span><select aria-label="Filter by payment method" value={method} disabled={exporting} onChange={(event) => { setMethod(event.target.value); setPage(1); }}><option value="all">All methods</option>{methodOptions.map((value) => <option value={value} key={value}>{value}</option>)}</select></label>
            </div>
            {transactionsError && <div className="provider-finance-error" role="alert">{transactionsError}<button type="button" onClick={() => setReload((value) => value + 1)}>Retry</button></div>}
            <div className="provider-finance-table-scroll">
              <table className="provider-finance-table">
                <thead><tr><th>Transaction ID</th><th>Date</th><th>Booking / Event</th><th>Customer</th><th>Amount</th><th>Fee</th><th>Net</th><th>Method</th><th>Status</th><th>Details</th></tr></thead>
                <tbody>
                  {transactionsLoading ? <tr><td colSpan="10"><div className="provider-finance-table-skeleton" aria-label="Loading transactions"/></td></tr>
                    : rows.length ? rows.map((row) => <tr key={row.id}>
                      <td data-label="Transaction ID"><strong>{row.reference}</strong></td>
                      <td data-label="Date">{dateLabel(row.date)}</td>
                      <td data-label="Booking / Event"><strong>{row.bookingReference}</strong><small>{row.booking || row.service}</small></td>
                      <td data-label="Customer">{row.customer || '—'}</td>
                      <td data-label="Amount">{money(row.amount, row.currency)}</td>
                      <td data-label="Fee"><span className="provider-finance-unrecorded">Not recorded</span></td>
                      <td data-label="Net">{money(Math.max(0, row.amount - row.refunded), row.currency)}{row.refunded > 0 && <small>{money(row.refunded, row.currency)} refunded</small>}</td>
                      <td data-label="Method">{row.method || '—'}</td>
                      <td data-label="Status"><span className={`provider-finance-status ${row.status}`}>{row.status.replaceAll('_', ' ')}</span></td>
                      <td data-label="Details"><button type="button" className="provider-finance-detail-button" onClick={() => setSelectedTransaction(row)} aria-label={`View transaction ${row.reference}`}><Eye size={15}/><span>Details</span></button></td>
                    </tr>) : <tr><td colSpan="10" className="provider-finance-empty">{transactionsError ? 'Transactions are unavailable.' : 'No transactions match these filters.'}</td></tr>}
                </tbody>
              </table>
            </div>
            <footer className="provider-finance-table-footer">
              <span>Showing {rows.length ? (page - 1) * pagination.pageSize + 1 : 0}–{Math.min(page * pagination.pageSize, pagination.total)} of {pagination.total} transactions</span>
              <div><button type="button" aria-label="Previous page" disabled={page <= 1 || transactionsLoading || exporting} onClick={() => setPage((value) => value - 1)}>‹</button><strong>{page}</strong><button type="button" aria-label="Next page" disabled={page >= pagination.totalPages || transactionsLoading || exporting} onClick={() => setPage((value) => value + 1)}>›</button></div>
            </footer>
            <p className="provider-finance-footnote"><Info size={15}/> Amounts reflect provider-confirmed payment records. Payment statuses are read-only; payment details and refund status are recorded in the existing payment ledger.</p>
        </section>}

        {activeTab === 'refunds' && <section className="provider-finance-panel provider-finance-transactions">
          <div className="provider-finance-panel-heading"><div><h2>Refund history</h2><p>Provider-scoped refund requests and confirmed processing statuses. Refund decisions are restricted to authorized administrators.</p></div></div>
          <div className="provider-finance-table-toolbar">
            <label><span className="sr-only">Filter by refund status</span><select aria-label="Filter by refund status" value={refundStatus} disabled={exporting} onChange={(event) => { setRefundStatus(event.target.value); setRefundPage(1); }}>{REFUND_STATUSES.map((value) => <option value={value} key={value}>{value === 'all' ? 'All refund statuses' : value}</option>)}</select></label>
          </div>
          {refundError && <div className="provider-finance-error" role="alert">{refundError}<button type="button" onClick={() => setReload((value) => value + 1)}>Retry</button></div>}
          <div className="provider-finance-table-scroll">
            <table className="provider-finance-table">
              <thead><tr><th>Refund ID</th><th>Requested</th><th>Payment</th><th>Event / Service</th><th>Amount</th><th>Status</th><th>Processed</th></tr></thead>
              <tbody>
                {refundLoading ? <tr><td colSpan="7"><div className="provider-finance-table-skeleton" aria-label="Loading refund history"/></td></tr>
                  : refundRows.length ? refundRows.map((row) => <tr key={row.id}>
                    <td data-label="Refund ID"><strong>RF-{row.id}</strong></td>
                    <td data-label="Requested">{dateLabel(row.createdAt)}</td>
                    <td data-label="Payment"><strong>{row.paymentReference}</strong><small>{row.method || 'Payment provider not recorded'}</small></td>
                    <td data-label="Event / Service"><strong>{row.event || '—'}</strong><small>{row.service || '—'}</small></td>
                    <td data-label="Amount">{money(row.amount, row.currency)}</td>
                    <td data-label="Status"><span className={`provider-finance-status ${row.status}`}>{row.status}</span></td>
                    <td data-label="Processed">{dateLabel(row.processedAt || row.decidedAt)}</td>
                  </tr>) : <tr><td colSpan="7" className="provider-finance-empty">{refundError ? 'Refund history is unavailable.' : 'No refunds match these filters.'}</td></tr>}
              </tbody>
            </table>
          </div>
          <footer className="provider-finance-table-footer">
            <span>Showing {refundRows.length ? (refundPage - 1) * refundPagination.pageSize + 1 : 0}–{Math.min(refundPage * refundPagination.pageSize, refundPagination.total)} of {refundPagination.total} refunds</span>
            <div><button type="button" aria-label="Previous refund page" disabled={refundPage <= 1 || refundLoading} onClick={() => setRefundPage((value) => value - 1)}>‹</button><strong>{refundPage}</strong><button type="button" aria-label="Next refund page" disabled={refundPage >= refundPagination.totalPages || refundLoading} onClick={() => setRefundPage((value) => value + 1)}>›</button></div>
          </footer>
          <p className="provider-finance-footnote"><Info size={15}/> This workspace is read-only for refund decisions. A refund is successful only after confirmation from the existing payment provider.</p>
        </section>}

        {activeTab === 'revenue' && <section className="provider-finance-panel provider-finance-revenue-breakdown">
          <div className="provider-finance-revenue-breakdowns">
            <section><h3>Event revenue</h3>{eventRevenue.length ? <div className="provider-finance-revenue-list">{eventRevenue.map((item) => <article key={item.event}><span>{item.event}</span><strong>{money(item.amount, currency)}</strong></article>)}
              </div> : <div className="provider-finance-chart-empty">{summaryLoading ? 'Loading event revenue…' : summaryError ? 'Event revenue is unavailable.' : 'No event revenue in this date range.'}</div>}</section>
            <section><h3>Product revenue</h3>{summary?.byProduct?.length ? <div className="provider-finance-revenue-list">{summary.byProduct.map((item) => <article key={item.product}><span>{item.product}</span><strong>{money(item.amount, currency)}</strong></article>)}
              </div> : <div className="provider-finance-chart-empty">{summaryLoading ? 'Loading product revenue…' : summaryError ? 'Product revenue is unavailable.' : 'No verified product payments in this date range.'}</div>}</section>
          </div>
          <div className="provider-finance-product-revenue-note"><Info size={16}/><span>Product revenue includes provider-confirmed payments linked to product orders; pending orders are excluded.</span><button type="button" onClick={() => onNavigate?.('product-payments')}>Open product payment records</button></div>
        </section>}

        {activeTab === 'commissions' && <section className="provider-finance-panel provider-finance-unavailable">
          <ShieldAlert size={25}/><h3>Commission records are not configured</h3>
          <p>The existing finance schema does not record commission rates, per-transaction fees, or a commission ledger. This view does not infer a rate or calculate commissions from payment totals.</p>
        </section>}

        {activeTab === 'payouts' && <section className="provider-finance-panel provider-finance-unavailable">
          <ShieldAlert size={25}/><h3>Payout management is not configured</h3>
          <p>No payout ledger, provider payout account, or verified payout integration is available. Requests, approvals, balances, and payout history cannot be safely shown or changed.</p>
        </section>}

        {activeTab === 'business' && <section className="provider-finance-panel provider-finance-business-links">
          <div className="provider-finance-panel-heading"><div><h2><Building2 size={18}/> Business management</h2><p>Open the existing provider workspaces for your business information and operations.</p></div></div>
          <div className="provider-finance-business-actions">
            <button type="button" onClick={() => onNavigate?.('profile')}><Building2 size={16}/>Business profile &amp; information</button>
            <button type="button" onClick={() => onNavigate?.('reports')}><ChartNoAxesCombined size={16}/>Business performance</button>
            <button type="button" onClick={() => onNavigate?.('services')}><BriefcaseBusiness size={16}/>Business services</button>
            <button type="button" onClick={() => onNavigate?.('products')}><Package size={16}/>Business products</button>
            <button type="button" onClick={() => onNavigate?.('verification')}><ShieldAlert size={16}/>Business verification status</button>
          </div>
          <p className="provider-finance-footnote"><Info size={15}/> These links open the existing provider workspaces and retain their current permissions and ownership checks.</p>
        </section>}

      </div>

      {activeTab === 'overview' && <aside className="provider-finance-sidebar">
        <section className="provider-finance-panel provider-finance-payout-settings">
          <div className="provider-finance-panel-heading"><div><h2><Banknote size={18}/> Payout Settings</h2><p>Bank transfer details and payout rules</p></div></div>
          <div className="provider-finance-unconfigured"><span><ShieldAlert size={20}/></span><div><strong>Not configured</strong><small>No payout account is linked to this provider.</small></div></div>
          <div className="provider-finance-sidebar-rule"><span>Minimum payout threshold</span><strong>Not configured</strong></div>
          <button type="button" className="provider-finance-request-payout" disabled title="Payout requests are not supported by the current backend"><WalletCards size={16}/> Request Payout</button>
          <p className="provider-finance-sidebar-note">Payout requests are unavailable until an approved payout provider and workflow are configured.</p>
        </section>

        <section className="provider-finance-panel provider-finance-recent">
          <div className="provider-finance-panel-heading"><div><h2><Clock3 size={18}/> Recent Payments</h2></div><button type="button" onClick={() => changeTab('transactions')}>View all →</button></div>
          {transactionsLoading ? <div className="provider-finance-recent-skeleton"/> : rows.slice(0, 3).map((row) => <article key={row.id}>
            <span className={`provider-finance-recent-icon ${row.status}`}>{row.status === 'paid' ? <CheckCircle2 size={16}/> : <Clock3 size={16}/>}</span>
            <div><strong>{row.status.replaceAll('_', ' ')}</strong><small>{row.reference} · {dateLabel(row.date)}</small></div>
            <b>{money(row.amount, row.currency)}</b>
          </article>)}
          {!transactionsLoading && !rows.length && <p className="provider-finance-recent-empty">No recent payment records.</p>}
        </section>
      </aside>}
    </div>
    {selectedTransaction && <div className="provider-finance-dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedTransaction(null); }}>
      <section className="provider-finance-dialog" role="dialog" aria-modal="true" aria-labelledby="provider-finance-detail-title">
        <header><div><p>PAYMENT RECORD</p><h2 id="provider-finance-detail-title">{selectedTransaction.reference}</h2></div><button type="button" aria-label="Close transaction details" onClick={() => setSelectedTransaction(null)}><X size={18}/></button></header>
        {transactionDetailsLoading ? <div className="provider-finance-chart-skeleton" aria-label="Loading transaction details"/> : transactionDetailsError
          ? <div className="provider-finance-error" role="alert">{transactionDetailsError}</div>
          : transactionDetails && <>
            <dl className="provider-finance-detail-grid">
              <div><dt>Status</dt><dd><span className={`provider-finance-status ${transactionDetails.status}`}>{transactionDetails.status.replaceAll('_', ' ')}</span></dd></div>
              <div><dt>Provider / Method</dt><dd>{transactionDetails.method || 'Not recorded'}</dd></div>
              <div><dt>Booking</dt><dd>{transactionDetails.bookingReference}</dd></div>
              <div><dt>Event</dt><dd>{transactionDetails.event || '—'}</dd></div>
              <div><dt>Service</dt><dd>{transactionDetails.service || '—'}</dd></div>
              <div><dt>Customer</dt><dd>{transactionDetails.customer || '—'}</dd></div>
              <div><dt>Gross amount</dt><dd>{money(transactionDetails.amount, transactionDetails.currency)}</dd></div>
              <div><dt>Confirmed refunds</dt><dd>{money(transactionDetails.refunded, transactionDetails.currency)}</dd></div>
              <div><dt>Net amount</dt><dd>{money(Math.max(0, transactionDetails.amount - transactionDetails.refunded), transactionDetails.currency)}</dd></div>
              <div><dt>Created</dt><dd>{dateLabel(transactionDetails.date)}</dd></div>
            </dl>
            <section><h3>Refund history</h3>{transactionDetails.refunds?.length
              ? transactionDetails.refunds.map((refund) => <article className="provider-finance-history-row" key={refund.id}><span>RF-{refund.id} · {refund.status}</span><strong>{money(refund.amount, refund.currency)}</strong><small>{dateLabel(refund.createdAt)}</small></article>)
              : <p className="provider-finance-dialog-empty">No refund requests recorded.</p>}</section>
            <section><h3>Payment activity</h3>{transactionDetails.history?.length
              ? transactionDetails.history.map((item, index) => <article className="provider-finance-history-row" key={`${item.action}-${item.createdAt}-${index}`}><span>{item.action.replaceAll('_', ' ')}{item.fromStatus && item.toStatus ? ` · ${item.fromStatus} → ${item.toStatus}` : ''}</span><small>{dateLabel(item.createdAt)}</small></article>)
              : <p className="provider-finance-dialog-empty">No payment history entries.</p>}</section>
          </>}
      </section>
    </div>}
  </section>;
}
