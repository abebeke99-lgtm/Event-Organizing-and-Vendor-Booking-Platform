import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDownToLine,
  Banknote,
  CalendarDays,
  CheckCircle2,
  Clock3,
  CreditCard,
  Info,
  Search,
  ShieldAlert,
  WalletCards,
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

const COLORS = ['#1672e8', '#f59a23', '#23ba88', '#a16cf2', '#22a6c7', '#e76478', '#6b7b91', '#86a82a'];
const PAYMENT_STATUSES = ['all', 'paid', 'pending', 'authorized', 'partially_refunded', 'refunded', 'refund_pending', 'failed', 'cancelled'];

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

export default function ProviderFinancialManagement({ api }) {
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
  const [status, setStatus] = useState('all');
  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] = useState('transactions');
  const [transactionsLoading, setTransactionsLoading] = useState(true);
  const [transactionsError, setTransactionsError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);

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
        if (!controller.signal.aborted) setSummaryError(apiError(error, 'Financial summary could not be loaded.'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setSummaryLoading(false);
      });
    return () => controller.abort();
  }, [api, currency, from, granularity, reload, to]);

  useEffect(() => {
    if (activeTab !== 'transactions') return undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const params = queryString({ from, to, currency, status, search, page, pageSize: 10 });
      setTransactionsLoading(true);
      setTransactionsError('');
      api(`/provider/financial-management/transactions?${params}`, { signal: controller.signal })
        .then((response) => {
          setRows(response?.data || []);
          setPagination(response?.pagination || { page, pageSize: 10, total: 0, totalPages: 1 });
        })
        .catch((error) => {
          if (!controller.signal.aborted) setTransactionsError(apiError(error, 'Transactions could not be loaded.'));
        })
        .finally(() => {
          if (!controller.signal.aborted) setTransactionsLoading(false);
        });
    }, search ? 250 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [activeTab, api, currency, from, page, reload, search, status, to]);

  function exportTransactions() {
    if (!rows.length) return;
    const headings = ['Transaction ID', 'Date', 'Booking Reference', 'Event', 'Service', 'Customer', 'Amount', 'Refunded', 'Currency', 'Method', 'Status'];
    const content = [
      headings,
      ...rows.map((row) => [
        row.reference, row.date, row.bookingReference, row.booking, row.service, row.customer,
        row.amount, row.refunded, row.currency, row.method, row.status,
      ]),
    ].map((line) => line.map(safeCsv).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([`\uFEFF${content}`], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `provider-transactions-page-${page}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    setNotice('Current transaction page exported.');
  }

  const chartData = (summary?.trend || []).map((item) => ({
    ...item,
    label: dateLabel(item.period),
  }));
  const serviceData = summary?.byService || [];

  return <section className="provider-finance" aria-labelledby="provider-finance-title">
    <header className="provider-finance-hero">
      <div className="provider-finance-hero-icon"><CreditCard size={30}/></div>
      <div className="provider-finance-hero-copy">
        <p>PROVIDER DASHBOARD</p>
        <h1 id="provider-finance-title">Financial Management</h1>
        <span>Track verified earnings, review transactions, and check payout availability.</span>
      </div>
      <div className="provider-finance-hero-actions">
        <label><CalendarDays size={16}/><span className="sr-only">Date range</span>
          <select aria-label="Select date range" value={`${from}|${to}`} onChange={(event) => {
            const [nextFrom, nextTo] = event.target.value.split('|');
            setFrom(nextFrom);
            setTo(nextTo);
            setPage(1);
          }}>
            <option value={`${thirtyDaysAgo}|${today}`}>Last 30 days</option>
            <option value={`${localDate(new Date(Date.now() - 89 * 86400000))}|${today}`}>Last 90 days</option>
            <option value={`${localDate(new Date(Date.now() - 364 * 86400000))}|${today}`}>Last 12 months</option>
            <option value={`${from}|${to}`}>Custom range</option>
          </select>
        </label>
        <button type="button" className="provider-finance-export" onClick={exportTransactions} disabled={!rows.length || transactionsLoading}><ArrowDownToLine size={16}/> Export</button>
      </div>
    </header>

    <div className="provider-finance-date-filters">
      <label>From <input type="date" aria-label="From date" value={from} max={to} onChange={(event) => { setFrom(event.target.value); setPage(1); }}/></label>
      <label>To <input type="date" aria-label="To date" value={to} min={from} onChange={(event) => { setTo(event.target.value); setPage(1); }}/></label>
      {summary?.currencyOptions?.length > 1 && <label>Currency <select aria-label="Currency" value={currency} onChange={(event) => { setCurrency(event.target.value); setPage(1); }}>{summary.currencyOptions.map((option) => <option key={option}>{option}</option>)}</select></label>}
      {summaryError && <button type="button" className="provider-finance-retry" onClick={() => setReload((value) => value + 1)}>Retry</button>}
    </div>

    {summaryError && <div className="provider-finance-error" role="alert"><AlertCircle size={17}/>{summaryError}<button type="button" onClick={() => setReload((value) => value + 1)}>Retry</button></div>}
    {notice && <p className="provider-finance-notice" role="status">{notice}</p>}

    <div className="provider-finance-stats">
      <StatCard icon={Banknote} label="Total Earnings" value={summaryLoading ? 'Loading…' : money(summary?.netEarnings, currency)} caption={`${summary?.paidCount || 0} paid transactions, net of confirmed refunds`} tone="blue"/>
      <StatCard icon={WalletCards} label="Available Balance" value="Not configured" caption="No payout balance ledger is available" tone="green" unavailable/>
      <StatCard icon={Clock3} label="Pending Payouts" value="Not configured" caption={summary ? `${money(summary.pendingPayments, currency)} pending payment records` : 'Payout processing is not configured'} tone="orange" unavailable/>
      <StatCard icon={ShieldAlert} label="Platform Fees Paid" value="Not recorded" caption="No commission or fee ledger exists" tone="purple" unavailable/>
    </div>

    <div className="provider-finance-main-grid">
      <div className="provider-finance-primary-column">
        <div className="provider-finance-chart-grid">
          <section className="provider-finance-panel provider-finance-earnings-chart">
            <div className="provider-finance-panel-heading">
              <div><h2>Earnings Overview</h2><p>Verified net payments · {currency}</p></div>
              <label><span className="sr-only">Chart interval</span><select value={granularity} onChange={(event) => setGranularity(event.target.value)}><option value="day">Daily</option><option value="week">Weekly</option><option value="month">Monthly</option></select></label>
            </div>
            {summaryLoading ? <div className="provider-finance-chart-skeleton" aria-label="Loading earnings chart"/> : chartData.length
              ? <div className="provider-finance-line-chart"><ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData} margin={{ top: 12, right: 12, left: 2, bottom: 3 }}>
                  <CartesianGrid stroke="#e9eef6" vertical={false}/>
                  <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#77859a' }} minTickGap={24}/>
                  <YAxis tick={{ fontSize: 10, fill: '#77859a' }} width={48}/>
                  <Tooltip content={<ChartTooltip currency={currency}/>}/>
                  <Line type="monotone" dataKey="netEarnings" name="Net earnings" stroke="#1b73e8" strokeWidth={3} dot={{ r: 3, fill: '#1b73e8' }}/>
                  <Line type="monotone" dataKey="refunded" name="Refunded" stroke="#f59a23" strokeWidth={2} dot={false}/>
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

        <section className="provider-finance-panel provider-finance-transactions">
          <nav className="provider-finance-tabs" aria-label="Financial records">
            <button type="button" className={activeTab === 'transactions' ? 'active' : ''} onClick={() => setActiveTab('transactions')}>Transactions ({pagination.total})</button>
            <button type="button" className={activeTab === 'payouts' ? 'active' : ''} onClick={() => setActiveTab('payouts')}>Payouts</button>
            <button type="button" className={activeTab === 'invoices' ? 'active' : ''} onClick={() => setActiveTab('invoices')}>Invoices</button>
          </nav>
          {activeTab === 'transactions' ? <>
            <div className="provider-finance-table-toolbar">
              <label className="provider-finance-search"><Search size={16}/><span className="sr-only">Search transactions</span><input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search reference, event, service, customer…"/></label>
              <label><span className="sr-only">Payment status</span><select aria-label="Filter by payment status" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>{PAYMENT_STATUSES.map((value) => <option value={value} key={value}>{value === 'all' ? 'All statuses' : value.replaceAll('_', ' ')}</option>)}</select></label>
            </div>
            {transactionsError && <div className="provider-finance-error" role="alert">{transactionsError}<button type="button" onClick={() => setReload((value) => value + 1)}>Retry</button></div>}
            <div className="provider-finance-table-scroll">
              <table className="provider-finance-table">
                <thead><tr><th>Transaction ID</th><th>Date</th><th>Booking / Event</th><th>Customer</th><th>Gross</th><th>Fee</th><th>Net</th><th>Status</th></tr></thead>
                <tbody>
                  {transactionsLoading ? <tr><td colSpan="8"><div className="provider-finance-table-skeleton" aria-label="Loading transactions"/></td></tr>
                    : rows.length ? rows.map((row) => <tr key={row.id}>
                      <td data-label="Transaction ID"><strong>{row.reference}</strong></td>
                      <td data-label="Date">{dateLabel(row.date)}</td>
                      <td data-label="Booking / Event"><strong>{row.bookingReference}</strong><small>{row.booking || row.service}</small></td>
                      <td data-label="Customer">{row.customer || '—'}</td>
                      <td data-label="Gross">{money(row.amount, row.currency)}</td>
                      <td data-label="Fee"><span className="provider-finance-unrecorded">Not recorded</span></td>
                      <td data-label="Net">{money(Math.max(0, row.amount - row.refunded), row.currency)}{row.refunded > 0 && <small>{money(row.refunded, row.currency)} refunded</small>}</td>
                      <td data-label="Status"><span className={`provider-finance-status ${row.status}`}>{row.status.replaceAll('_', ' ')}</span></td>
                    </tr>) : <tr><td colSpan="8" className="provider-finance-empty">{transactionsError ? 'Transactions are unavailable.' : 'No transactions match these filters.'}</td></tr>}
                </tbody>
              </table>
            </div>
            <footer className="provider-finance-table-footer">
              <span>Showing {rows.length ? (page - 1) * pagination.pageSize + 1 : 0}–{Math.min(page * pagination.pageSize, pagination.total)} of {pagination.total} transactions</span>
              <div><button type="button" aria-label="Previous page" disabled={page <= 1 || transactionsLoading} onClick={() => setPage((value) => value - 1)}>‹</button><strong>{page}</strong><button type="button" aria-label="Next page" disabled={page >= pagination.totalPages || transactionsLoading} onClick={() => setPage((value) => value + 1)}>›</button></div>
            </footer>
            <p className="provider-finance-footnote"><Info size={15}/> Amounts reflect verified payment records. Fees, commissions, invoices, and payouts are not recorded by the current platform.</p>
          </> : activeTab === 'payouts'
            ? <div className="provider-finance-unavailable"><ShieldAlert size={25}/><h3>Payout processing is not configured</h3><p>There is no payout ledger or provider-confirmed payout integration, so no payout history or available balance can be verified.</p></div>
            : <div className="provider-finance-unavailable"><Info size={25}/><h3>Invoices are not available</h3><p>The current payment records do not include provider invoices or downloadable invoice documents.</p></div>}
        </section>
      </div>

      <aside className="provider-finance-sidebar">
        <section className="provider-finance-panel provider-finance-payout-settings">
          <div className="provider-finance-panel-heading"><div><h2><Banknote size={18}/> Payout Settings</h2><p>Bank transfer details and payout rules</p></div></div>
          <div className="provider-finance-unconfigured"><span><ShieldAlert size={20}/></span><div><strong>Not configured</strong><small>No payout account is linked to this provider.</small></div></div>
          <div className="provider-finance-sidebar-rule"><span>Minimum payout threshold</span><strong>Not configured</strong></div>
          <button type="button" className="provider-finance-request-payout" disabled title="Payout requests are not supported by the current backend"><WalletCards size={16}/> Request Payout</button>
          <p className="provider-finance-sidebar-note">Payout requests are unavailable until an approved payout provider and workflow are configured.</p>
        </section>

        <section className="provider-finance-panel provider-finance-recent">
          <div className="provider-finance-panel-heading"><div><h2><Clock3 size={18}/> Recent Payments</h2></div><button type="button" onClick={() => setActiveTab('transactions')}>View all →</button></div>
          {transactionsLoading ? <div className="provider-finance-recent-skeleton"/> : rows.slice(0, 3).map((row) => <article key={row.id}>
            <span className={`provider-finance-recent-icon ${row.status}`}>{row.status === 'paid' ? <CheckCircle2 size={16}/> : <Clock3 size={16}/>}</span>
            <div><strong>{row.status.replaceAll('_', ' ')}</strong><small>{row.reference} · {dateLabel(row.date)}</small></div>
            <b>{money(row.amount, row.currency)}</b>
          </article>)}
          {!transactionsLoading && !rows.length && <p className="provider-finance-recent-empty">No recent payment records.</p>}
        </section>
      </aside>
    </div>
  </section>;
}
