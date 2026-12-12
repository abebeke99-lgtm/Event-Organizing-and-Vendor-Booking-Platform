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
import { translateText, useLanguage } from './language.js';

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

function ChartTooltip({ active, payload, label, currency, t }) {
  if (!active || !payload?.length) return null;
  return <div className="provider-finance-tooltip">
    <strong>{label}</strong>
    {payload.map((item) => <span key={item.dataKey}>{t(item.name)}: {money(item.value, currency)}</span>)}
  </div>;
}

export default function ProviderFinancialManagement({ api, onNavigate }) {
  const language = useLanguage();
  const t = (value) => translateText(value, language);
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
  const [transferSummary, setTransferSummary] = useState(null);
  const [transferRows, setTransferRows] = useState([]);
  const [transferPagination, setTransferPagination] = useState({ page: 1, pageSize: 10, total: 0, totalPages: 1 });
  const [transferPage, setTransferPage] = useState(1);
  const [transferStatus, setTransferStatus] = useState('all');
  const [transferLoading, setTransferLoading] = useState(false);
  const [transferError, setTransferError] = useState('');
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
    if (activeTab !== 'overview') return undefined;
    const controller = new AbortController();
    const params = queryString({
      from, to, currency, status: transferStatus, page: transferPage, pageSize: 10,
    });
    setTransferLoading(true);
    setTransferError('');
    api(`/provider/financial-management/transfers?${params}`, { signal: controller.signal })
      .then((response) => {
        setTransferRows(Array.isArray(response?.data) ? response.data : []);
        setTransferSummary(response?.summary || null);
        setTransferPagination(response?.pagination || { page: transferPage, pageSize: 10, total: 0, totalPages: 1 });
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setTransferRows([]);
          setTransferSummary(null);
          setTransferError(apiError(error, 'Transfer history could not be loaded.'));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setTransferLoading(false);
      });
    return () => controller.abort();
  }, [activeTab, api, currency, from, reload, to, transferPage, transferStatus]);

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

  async function exportTransfers() {
    setExporting(true);
    setTransferError('');
    try {
      const filters = { from, to, currency, status: transferStatus, page: 1, pageSize: 50 };
      const first = await api(`/provider/financial-management/transfers?${queryString(filters)}`);
      const total = Number(first?.pagination?.total || 0);
      if (total > 10000) throw new Error('More than 10,000 transfers match. Narrow the date range before exporting.');
      const allRows = [...(Array.isArray(first?.data) ? first.data : [])];
      const pages = Number(first?.pagination?.totalPages || 1);
      for (let exportPage = 2; exportPage <= pages; exportPage += 1) {
        const response = await api(`/provider/financial-management/transfers?${queryString({ ...filters, page: exportPage })}`);
        if (!Array.isArray(response?.data)) throw new Error('A transfer page could not be loaded for export.');
        allRows.push(...response.data);
      }
      const headings = ['Reference', 'Date', 'Sender account', 'Receiver account', 'Sender', 'Receiver', 'Amount', 'Currency', 'Status'];
      const lines = [
        ['EventHub', 'Provider bank transfer statement'],
        ['Date range', `${from} to ${to}`],
        ['Currency', currency],
        [],
        headings,
        ...allRows.map((row) => [
          row.reference, row.date, row.fromAccount, row.toAccount, row.sender, row.receiver,
          row.amount, row.currency, row.status,
        ]),
      ].map((line) => line.map(safeCsv).join(',')).join('\r\n');
      const url = URL.createObjectURL(new Blob([`\uFEFF${lines}`], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `eventhub-provider-transfers-${from}-to-${to}.csv`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice(`${allRows.length.toLocaleString()} transfers exported.`);
    } catch (error) {
      setTransferError(`Transfer export failed: ${apiError(error, 'Transfers could not be exported.')}`);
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
  const completedPaymentCount = paymentStatusData
    .filter((item) => ['paid', 'partially_refunded', 'refunded'].includes(item.status))
    .reduce((total, item) => total + item.count, 0);
  const failedPaymentCount = paymentStatusData
    .filter((item) => ['failed', 'cancelled'].includes(item.status))
    .reduce((total, item) => total + item.count, 0);

  return <section className="provider-finance" aria-labelledby="provider-finance-title">
    <header className="provider-finance-hero">
      <div className="provider-finance-hero-icon"><CreditCard size={30}/></div>
      <div className="provider-finance-hero-copy">
        <p>EVENTHUB FINANCE</p>
        <h1 id="provider-finance-title">{t('Finance & Business Management')}</h1>
        <span>{t('Review verified payments, revenue performance, and available business finance tools.')}</span>
      </div>
      <div className="provider-finance-hero-actions">
        <label><CalendarDays size={16}/><span className="sr-only">{t('Date range')}</span>
          <select aria-label={t('Select date range')} value={`${from}|${to}`} onChange={(event) => {
            const [nextFrom, nextTo] = event.target.value.split('|');
            setFrom(nextFrom);
            setTo(nextTo);
            setPage(1);
            setRefundPage(1);
          }} disabled={exporting}>
            <option value={`${thirtyDaysAgo}|${today}`}>{t('Last 30 days')}</option>
            <option value={`${localDate(new Date(Date.now() - 89 * 86400000))}|${today}`}>{t('Last 90 days')}</option>
            <option value={`${localDate(new Date(Date.now() - 364 * 86400000))}|${today}`}>{t('Last 12 months')}</option>
            <option value={`${from}|${to}`}>{t('Custom range')}</option>
          </select>
        </label>
        <button type="button" className="provider-finance-export" onClick={exportTransactions} disabled={exporting || transactionsLoading}><ArrowDownToLine size={16}/>{exporting ? t('Preparing…') : t('Export payments')}</button>
      </div>
    </header>

    <div className="provider-finance-date-filters">
      <label>{t('From')} <input type="date" aria-label={t('From date')} value={from} max={to} disabled={exporting} onChange={(event) => { setFrom(event.target.value); setPage(1); setRefundPage(1); }}/></label>
      <label>{t('To')} <input type="date" aria-label={t('To date')} value={to} min={from} disabled={exporting} onChange={(event) => { setTo(event.target.value); setPage(1); setRefundPage(1); }}/></label>
      {summary?.currencyOptions?.length > 1 && <label>{t('Currency')} <select aria-label={t('Currency')} value={currency} disabled={exporting} onChange={(event) => { setCurrency(event.target.value); setPage(1); }}>{summary.currencyOptions.map((option) => <option key={option}>{option}</option>)}</select></label>}
      {summaryError && <button type="button" className="provider-finance-retry" onClick={() => setReload((value) => value + 1)}>{t('Retry')}</button>}
    </div>

    {summaryError && <div className="provider-finance-error" role="alert"><AlertCircle size={17}/>{summaryError}<button type="button" onClick={() => setReload((value) => value + 1)}>{t('Retry')}</button></div>}
    {notice && <p className="provider-finance-notice" role="status">{notice}</p>}

    <div className="provider-finance-stats">
      <StatCard icon={Banknote} label={t('Total Revenue')} value={summaryLoading ? t('Loading…') : summaryError ? t('Unavailable') : money(summary?.totalRevenue, currency)} caption={t('All-time verified successful payments before refunds')} tone="blue" unavailable={Boolean(summaryError)}/>
      <StatCard icon={CalendarDays} label={t('Monthly Revenue')} value={summaryLoading ? t('Loading…') : summaryError ? t('Unavailable') : money(summary?.monthlyRevenue, currency)} caption={t('Current calendar month · selected currency')} tone="green" unavailable={Boolean(summaryError)}/>
      <StatCard icon={Banknote} label={t('Gross Revenue')} value={summaryLoading ? t('Loading…') : summaryError ? t('Unavailable') : money(summary?.grossRevenue, currency)} caption={t('Selected date range before confirmed refunds')} tone="blue" unavailable={Boolean(summaryError)}/>
      <StatCard icon={WalletCards} label={t('Net Revenue')} value={summaryLoading ? t('Loading…') : summaryError ? t('Unavailable') : money(summary?.netEarnings, currency)} caption={t('Selected-range payments less confirmed refunds')} tone="green" unavailable={Boolean(summaryError)}/>
      <StatCard icon={CreditCard} label={t('Total Payments')} value={summaryLoading ? t('Loading…') : summaryError ? t('Unavailable') : Number(summary?.totalPayments || 0).toLocaleString()} caption={t('All recorded payment statuses')} tone="orange" unavailable={Boolean(summaryError)}/>
      <StatCard icon={Clock3} label={t('Pending Payments')} value={summaryLoading ? t('Loading…') : summaryError ? t('Unavailable') : Number(pendingCount).toLocaleString()} caption={`${money(summary?.pendingPayments, currency)} ${t('pending or authorized')}`} tone="orange" unavailable={Boolean(summaryError)}/>
      <StatCard icon={CheckCircle2} label={t('Completed Payments')} value={summaryLoading ? t('Loading…') : summaryError ? t('Unavailable') : completedPaymentCount.toLocaleString()} caption={t('Verified completed payments')} tone="green" unavailable={Boolean(summaryError)}/>
      <StatCard icon={AlertCircle} label={t('Failed Payments')} value={summaryLoading ? t('Loading…') : summaryError ? t('Unavailable') : failedPaymentCount.toLocaleString()} caption={t('Failed or cancelled payments')} tone="orange" unavailable={Boolean(summaryError)}/>
      <StatCard icon={WalletCards} label={t('Total Refunds')} value={summaryLoading ? t('Loading…') : summaryError ? t('Unavailable') : money(summary?.refunded, currency)} caption={t('Confirmed refunds on selected-range payments')} tone="blue" unavailable={Boolean(summaryError)}/>
      <StatCard icon={WalletCards} label={t('Available Balance')} value={transferLoading ? t('Loading…') : transferError ? t('Unavailable') : money(transferSummary?.currentBalance, currency)} caption={t('Net completed transfers only; excludes unsettled payments')} tone="orange" unavailable={Boolean(transferError)}/>
      <StatCard icon={Banknote} label={t('Transferred to Provider')} value={transferLoading ? t('Loading…') : transferError ? t('Unavailable') : money(transferSummary?.totalReceived, currency)} caption={t('Completed transfers received in this date range')} tone="green" unavailable={Boolean(transferError)}/>
      <StatCard icon={WalletCards} label={t('Total Transferred')} value={transferLoading ? t('Loading…') : transferError ? t('Unavailable') : money(transferSummary?.totalTransferred, currency)} caption={t('Completed transfers sent in this date range')} tone="blue" unavailable={Boolean(transferError)}/>
      <StatCard icon={Clock3} label={t('Pending Transfers')} value={transferLoading ? t('Loading…') : transferError ? t('Unavailable') : money(transferSummary?.totalPending, currency)} caption={t('Transfers awaiting an administrator decision')} tone="orange" unavailable={Boolean(transferError)}/>
    </div>

    <nav className="provider-finance-tabs" role="tablist" aria-label={t('Finance and business management sections')}>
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
      >{tab === 'refunds' ? `${t(label)} (${refundPagination.total})` : t(label)}</button>)}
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
              <div><h2>{t('Earnings Overview')}</h2><p>{t('Verified net payments')} · {currency}</p></div>
              <label><span className="sr-only">{t('Chart interval')}</span><select aria-label={t('Chart interval')} value={granularity} onChange={(event) => setGranularity(event.target.value)}><option value="day">{t('Daily')}</option><option value="week">{t('Weekly')}</option><option value="month">{t('Monthly')}</option><option value="year">{t('Annual')}</option></select></label>
            </div>
            {summaryLoading ? <div className="provider-finance-chart-skeleton" aria-label={t('Loading earnings chart')}/> : chartData.length
              ? <div className="provider-finance-line-chart"><ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData} margin={{ top: 12, right: 12, left: 2, bottom: 3 }}>
                  <CartesianGrid stroke="var(--theme-border)" vertical={false}/>
                  <XAxis dataKey="label" tick={{ fontSize: 10, fill: 'var(--theme-muted)' }} minTickGap={24}/>
                  <YAxis tick={{ fontSize: 10, fill: 'var(--theme-muted)' }} width={48}/>
                  <Tooltip content={<ChartTooltip currency={currency} t={t}/>}/>
                  <Line type="monotone" dataKey="netEarnings" name={t('Net earnings')} stroke="var(--theme-primary)" strokeWidth={3} dot={{ r: 3, fill: 'var(--theme-primary)' }}/>
                  <Line type="monotone" dataKey="refunded" name={t('Refunded')} stroke="var(--theme-warning-dark)" strokeWidth={2} dot={false}/>
                </LineChart>
              </ResponsiveContainer></div>
              : <div className="provider-finance-chart-empty">{summaryError ? t('Earnings are unavailable.') : t('No payment activity in this date range.')}</div>}
          </section>

          <section className="provider-finance-panel provider-finance-service-chart">
            <div className="provider-finance-panel-heading"><div><h2>{t('Revenue by Service')}</h2><p>{t('Captured payments after confirmed refunds')}</p></div></div>
            {summaryLoading ? <div className="provider-finance-chart-skeleton" aria-label={t('Loading service revenue')}/> : serviceData.length
              ? <div className="provider-finance-donut-wrap">
                <div className="provider-finance-donut"><ResponsiveContainer width="100%" height="100%">
                  <PieChart><Pie data={serviceData} dataKey="amount" nameKey="service" innerRadius="62%" outerRadius="92%" paddingAngle={2}>
                    {serviceData.map((item, index) => <Cell key={`${item.service}-${index}`} fill={COLORS[index % COLORS.length]}/>)}
                  </Pie><Tooltip formatter={(value) => money(value, currency)}/></PieChart>
                </ResponsiveContainer><span><strong>{money(summary?.netEarnings, currency)}</strong><small>{t('Total')}</small></span></div>
                <ul>{serviceData.slice(0, 5).map((item, index) => <li key={`${item.service}-${index}`}><i style={{ backgroundColor: COLORS[index % COLORS.length] }}/><span>{item.service}</span><strong>{money(item.amount, currency)}</strong></li>)}</ul>
              </div>
              : <div className="provider-finance-chart-empty">{t('No service revenue to display.')}</div>}
          </section>
        </div>
        <section className="provider-finance-panel provider-finance-status-panel">
          <div className="provider-finance-panel-heading"><div><h2>{t('Payment status distribution')}</h2><p>{t('Payment counts for {currency} in the selected date range.').replace('{currency}', currency)}</p></div></div>
          {paymentStatusData.length ? <div className="provider-finance-status-content">
            <div className="provider-finance-status-chart"><ResponsiveContainer width="100%" height="100%">
              <PieChart><Pie data={paymentStatusData} dataKey="count" nameKey="status" innerRadius="58%" outerRadius="84%" paddingAngle={2}>
                {paymentStatusData.map((item, index) => <Cell key={item.status} fill={COLORS[index % COLORS.length]}/>)}
              </Pie><Tooltip formatter={(value, name) => [Number(value).toLocaleString(), t(String(name).replaceAll('_', ' '))]}/></PieChart>
            </ResponsiveContainer></div>
            <ul>{paymentStatusData.map((item, index) => <li key={item.status}><i style={{ backgroundColor: COLORS[index % COLORS.length] }}/><span>{t(item.status.replaceAll('_', ' '))}</span><strong>{Number(item.count).toLocaleString()}</strong></li>)}</ul>
          </div> : <div className="provider-finance-chart-empty">{summaryLoading ? t('Loading payment status…') : summaryError ? t('Payment statuses are unavailable.') : t('No payment activity in this date range.')}</div>}
        </section>
        <section className="provider-finance-panel provider-finance-transactions">
          <div className="provider-finance-panel-heading">
            <div><h2>{t('Bank Account Transfers')}</h2><p>{t('Transfers recorded for your provider account. This view is read-only.')}</p></div>
            <button type="button" className="provider-finance-export" onClick={exportTransfers} disabled={exporting || transferLoading}><ArrowDownToLine size={15}/>{t('Download statement')}</button>
          </div>
          <div className="provider-finance-table-toolbar">
            <label><span className="sr-only">{t('Filter transfer status')}</span><select aria-label={t('Filter transfer status')} value={transferStatus} disabled={exporting} onChange={(event) => { setTransferStatus(event.target.value); setTransferPage(1); }}>
              {['all', 'pending', 'completed', 'rejected', 'failed', 'cancelled'].map((value) => <option value={value} key={value}>{value === 'all' ? t('All transfer statuses') : t(value[0].toUpperCase() + value.slice(1))}</option>)}
            </select></label>
            {transferError && <button type="button" className="provider-finance-retry" onClick={() => setReload((value) => value + 1)}>Retry</button>}
          </div>
          {transferError && <div className="provider-finance-error" role="alert">{transferError}</div>}
          <div className="provider-finance-table-scroll">
            <table className="provider-finance-table">
              <thead><tr><th>{t('Date')}</th><th>{t('Sender Account')}</th><th>{t('Receiver Account')}</th><th>{t('Amount')}</th><th>{t('Reference')}</th><th>{t('Status')}</th></tr></thead>
              <tbody>
                {transferLoading ? <tr><td colSpan="6"><div className="provider-finance-table-skeleton" aria-label="Loading transfers"/></td></tr>
                  : transferRows.length ? transferRows.map((row) => <tr key={row.id}>
                    <td data-label="Date">{dateLabel(row.date)}</td>
                    <td data-label="Sender account">{row.fromAccount}<small>{row.sender}</small></td>
                    <td data-label="Receiver account">{row.toAccount}<small>{row.receiver}</small></td>
                    <td data-label="Amount">{money(row.amount, row.currency)}</td>
                    <td data-label="Reference"><strong>{row.reference}</strong></td>
                    <td data-label="Status"><span className={`provider-finance-status ${row.status}`}>{row.status}</span></td>
                  </tr>) : <tr><td colSpan="6" className="provider-finance-empty">{transferError ? t('Transfer records are unavailable.') : t('No transfers match these filters.')}</td></tr>}
              </tbody>
            </table>
          </div>
          <footer className="provider-finance-table-footer">
            <span>{t('Showing {start}–{end} of {total} transfers').replace('{start}', String(transferRows.length ? (transferPage - 1) * transferPagination.pageSize + 1 : 0)).replace('{end}', String(Math.min(transferPage * transferPagination.pageSize, transferPagination.total))).replace('{total}', String(transferPagination.total))}</span>
            <div><button type="button" aria-label="Previous transfer page" disabled={transferPage <= 1 || transferLoading || exporting} onClick={() => setTransferPage((value) => value - 1)}>‹</button><strong>{transferPage}</strong><button type="button" aria-label="Next transfer page" disabled={transferPage >= transferPagination.totalPages || transferLoading || exporting} onClick={() => setTransferPage((value) => value + 1)}>›</button></div>
          </footer>
        </section>
        </>}

        {activeTab === 'transactions' && <section className="provider-finance-panel provider-finance-transactions">
            <div className="provider-finance-table-toolbar">
              <label className="provider-finance-search"><Search size={16}/><span className="sr-only">{t('Search transactions')}</span><input aria-label={t('Search transactions')} value={search} disabled={exporting} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder={t('Search reference, event, service, customer…')}/></label>
              <label><span className="sr-only">{t('Payment status')}</span><select aria-label={t('Filter by payment status')} value={status} disabled={exporting} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>{PAYMENT_STATUSES.map((value) => <option value={value} key={value}>{t(paymentStatusLabel(value))}</option>)}</select></label>
              <label><span className="sr-only">{t('Payment method')}</span><select aria-label={t('Filter by payment method')} value={method} disabled={exporting} onChange={(event) => { setMethod(event.target.value); setPage(1); }}><option value="all">{t('All methods')}</option>{methodOptions.map((value) => <option value={value} key={value}>{value}</option>)}</select></label>
            </div>
            {transactionsError && <div className="provider-finance-error" role="alert">{transactionsError}<button type="button" onClick={() => setReload((value) => value + 1)}>{t('Retry')}</button></div>}
            <div className="provider-finance-table-scroll">
              <table className="provider-finance-table">
                <thead><tr><th>{t('Transaction ID')}</th><th>{t('Date')}</th><th>{t('Booking / Event')}</th><th>{t('Customer')}</th><th>{t('Amount')}</th><th>{t('Fee')}</th><th>{t('Net')}</th><th>{t('Method')}</th><th>{t('Status')}</th><th>{t('Details')}</th></tr></thead>
                <tbody>
                  {transactionsLoading ? <tr><td colSpan="10"><div className="provider-finance-table-skeleton" aria-label={t('Loading transactions')}/></td></tr>
                    : rows.length ? rows.map((row) => <tr key={row.id}>
                      <td data-label="Transaction ID"><strong>{row.reference}</strong></td>
                      <td data-label="Date">{dateLabel(row.date)}</td>
                      <td data-label="Booking / Event"><strong>{row.bookingReference}</strong><small>{row.booking || row.service}</small></td>
                      <td data-label="Customer">{row.customer || '—'}</td>
                      <td data-label="Amount">{money(row.amount, row.currency)}</td>
                      <td data-label={t('Fee')}><span className="provider-finance-unrecorded">{t('Not recorded')}</span></td>
                      <td data-label={t('Net')}>{money(Math.max(0, row.amount - row.refunded), row.currency)}{row.refunded > 0 && <small>{money(row.refunded, row.currency)} {t('refunded')}</small>}</td>
                      <td data-label="Method">{row.method || '—'}</td>
                      <td data-label={t('Status')}><span className={`provider-finance-status ${row.status}`}>{t(row.status.replaceAll('_', ' '))}</span></td>
                      <td data-label={t('Details')}><button type="button" className="provider-finance-detail-button" onClick={() => setSelectedTransaction(row)} aria-label={`${t('View transaction')} ${row.reference}`}><Eye size={15}/><span>{t('Details')}</span></button></td>
                    </tr>) : <tr><td colSpan="10" className="provider-finance-empty">{transactionsError ? t('Transactions are unavailable.') : t('No transactions match these filters.')}</td></tr>}
                </tbody>
              </table>
            </div>
            <footer className="provider-finance-table-footer">
              <span>{t('Showing {start}–{end} of {total} transactions').replace('{start}', String(rows.length ? (page - 1) * pagination.pageSize + 1 : 0)).replace('{end}', String(Math.min(page * pagination.pageSize, pagination.total))).replace('{total}', String(pagination.total))}</span>
              <div><button type="button" aria-label="Previous page" disabled={page <= 1 || transactionsLoading || exporting} onClick={() => setPage((value) => value - 1)}>‹</button><strong>{page}</strong><button type="button" aria-label="Next page" disabled={page >= pagination.totalPages || transactionsLoading || exporting} onClick={() => setPage((value) => value + 1)}>›</button></div>
            </footer>
            <p className="provider-finance-footnote"><Info size={15}/>{t('Amounts reflect provider-confirmed payment records. Payment statuses are read-only; payment details and refund status are recorded in the existing payment ledger.')}</p>
        </section>}

        {activeTab === 'refunds' && <section className="provider-finance-panel provider-finance-transactions">
          <div className="provider-finance-panel-heading"><div><h2>{t('Refund history')}</h2><p>{t('Provider-scoped refund requests and confirmed processing statuses. Refund decisions are restricted to authorized administrators.')}</p></div></div>
          <div className="provider-finance-table-toolbar">
            <label><span className="sr-only">{t('Filter by refund status')}</span><select aria-label={t('Filter by refund status')} value={refundStatus} disabled={exporting} onChange={(event) => { setRefundStatus(event.target.value); setRefundPage(1); }}>{REFUND_STATUSES.map((value) => <option value={value} key={value}>{value === 'all' ? t('All refund statuses') : t(value)}</option>)}</select></label>
          </div>
          {refundError && <div className="provider-finance-error" role="alert">{refundError}<button type="button" onClick={() => setReload((value) => value + 1)}>{t('Retry')}</button></div>}
          <div className="provider-finance-table-scroll">
            <table className="provider-finance-table">
              <thead><tr><th>{t('Refund ID')}</th><th>{t('Requested')}</th><th>{t('Payment')}</th><th>{t('Event / Service')}</th><th>{t('Amount')}</th><th>{t('Status')}</th><th>{t('Processed')}</th></tr></thead>
              <tbody>
                {refundLoading ? <tr><td colSpan="7"><div className="provider-finance-table-skeleton" aria-label={t('Loading refund history')}/></td></tr>
                  : refundRows.length ? refundRows.map((row) => <tr key={row.id}>
                    <td data-label={t('Refund ID')}><strong>RF-{row.id}</strong></td>
                    <td data-label="Requested">{dateLabel(row.createdAt)}</td>
                    <td data-label={t('Payment')}><strong>{row.paymentReference}</strong><small>{row.method || t('Payment provider not recorded')}</small></td>
                    <td data-label="Event / Service"><strong>{row.event || '—'}</strong><small>{row.service || '—'}</small></td>
                    <td data-label="Amount">{money(row.amount, row.currency)}</td>
                    <td data-label={t('Status')}><span className={`provider-finance-status ${row.status}`}>{t(row.status)}</span></td>
                    <td data-label={t('Processed')}>{dateLabel(row.processedAt || row.decidedAt)}</td>
                  </tr>) : <tr><td colSpan="7" className="provider-finance-empty">{refundError ? t('Refund history is unavailable.') : t('No refunds match these filters.')}</td></tr>}
              </tbody>
            </table>
          </div>
          <footer className="provider-finance-table-footer">
            <span>{t('Showing {start}–{end} of {total} refunds').replace('{start}', String(refundRows.length ? (refundPage - 1) * refundPagination.pageSize + 1 : 0)).replace('{end}', String(Math.min(refundPage * refundPagination.pageSize, refundPagination.total))).replace('{total}', String(refundPagination.total))}</span>
            <div><button type="button" aria-label="Previous refund page" disabled={refundPage <= 1 || refundLoading} onClick={() => setRefundPage((value) => value - 1)}>‹</button><strong>{refundPage}</strong><button type="button" aria-label="Next refund page" disabled={refundPage >= refundPagination.totalPages || refundLoading} onClick={() => setRefundPage((value) => value + 1)}>›</button></div>
          </footer>
          <p className="provider-finance-footnote"><Info size={15}/>{t('This workspace is read-only for refund decisions. A refund is successful only after confirmation from the existing payment provider.')}</p>
        </section>}

        {activeTab === 'revenue' && <section className="provider-finance-panel provider-finance-revenue-breakdown">
          <div className="provider-finance-revenue-breakdowns">
            <section><h3>{t('Event revenue')}</h3>{eventRevenue.length ? <div className="provider-finance-revenue-list">{eventRevenue.map((item) => <article key={item.event}><span>{item.event}</span><strong>{money(item.amount, currency)}</strong></article>)}
              </div> : <div className="provider-finance-chart-empty">{summaryLoading ? t('Loading event revenue…') : summaryError ? t('Event revenue is unavailable.') : t('No event revenue in this date range.')}</div>}</section>
            <section><h3>{t('Product revenue')}</h3>{summary?.byProduct?.length ? <div className="provider-finance-revenue-list">{summary.byProduct.map((item) => <article key={item.product}><span>{item.product}</span><strong>{money(item.amount, currency)}</strong></article>)}
              </div> : <div className="provider-finance-chart-empty">{summaryLoading ? t('Loading product revenue…') : summaryError ? t('Product revenue is unavailable.') : t('No verified product payments in this date range.')}</div>}</section>
          </div>
          <div className="provider-finance-product-revenue-note"><Info size={16}/><span>{t('Product revenue includes provider-confirmed payments linked to product orders; pending orders are excluded.')}</span><button type="button" onClick={() => onNavigate?.('product-payments')}>{t('Open product payment records')}</button></div>
        </section>}

        {activeTab === 'commissions' && <section className="provider-finance-panel provider-finance-unavailable">
          <ShieldAlert size={25}/><h3>{t('Commission records are not configured')}</h3>
          <p>{t('The existing finance schema does not record commission rates, per-transaction fees, or a commission ledger. This view does not infer a rate or calculate commissions from payment totals.')}</p>
        </section>}

        {activeTab === 'payouts' && <section className="provider-finance-panel provider-finance-unavailable">
          <ShieldAlert size={25}/><h3>{t('Payout management is not configured')}</h3>
          <p>{t('No payout ledger, provider payout account, or verified payout integration is available. Requests, approvals, balances, and payout history cannot be safely shown or changed.')}</p>
        </section>}

        {activeTab === 'business' && <section className="provider-finance-panel provider-finance-business-links">
          <div className="provider-finance-panel-heading"><div><h2><Building2 size={18}/> {t('Business management')}</h2><p>{t('Open the existing provider workspaces for your business information and operations.')}</p></div></div>
          <div className="provider-finance-business-actions">
            <button type="button" onClick={() => onNavigate?.('profile')}><Building2 size={16}/>{t('Business profile &amp; information')}</button>
            <button type="button" onClick={() => onNavigate?.('reports')}><ChartNoAxesCombined size={16}/>{t('Business performance')}</button>
            <button type="button" onClick={() => onNavigate?.('services')}><BriefcaseBusiness size={16}/>{t('Business services')}</button>
            <button type="button" onClick={() => onNavigate?.('products')}><Package size={16}/>{t('Business products')}</button>
            <button type="button" onClick={() => onNavigate?.('verification')}><ShieldAlert size={16}/>{t('Business verification status')}</button>
          </div>
          <p className="provider-finance-footnote"><Info size={15}/>{t('These links open the existing provider workspaces and retain their current permissions and ownership checks.')}</p>
        </section>}

      </div>

      {activeTab === 'overview' && <aside className="provider-finance-sidebar">
        <section className="provider-finance-panel provider-finance-payout-settings">
          <div className="provider-finance-panel-heading"><div><h2><Banknote size={18}/> {t('Payout Settings')}</h2><p>{t('Bank transfer details and payout rules')}</p></div></div>
          <div className="provider-finance-unconfigured"><span><ShieldAlert size={20}/></span><div><strong>{t('Not configured')}</strong><small>{t('No payout account is linked to this provider.')}</small></div></div>
          <div className="provider-finance-sidebar-rule"><span>{t('Minimum payout threshold')}</span><strong>{t('Not configured')}</strong></div>
          <button type="button" className="provider-finance-request-payout" disabled title={t('Payout requests are not supported by the current backend')}><WalletCards size={16}/> {t('Request Payout')}</button>
          <p className="provider-finance-sidebar-note">{t('Payout requests are unavailable until an approved payout provider and workflow are configured.')}</p>
        </section>

        <section className="provider-finance-panel provider-finance-recent">
          <div className="provider-finance-panel-heading"><div><h2><Clock3 size={18}/> {t('Recent Payments')}</h2></div><button type="button" onClick={() => changeTab('transactions')}>{t('View all')} →</button></div>
          {transactionsLoading ? <div className="provider-finance-recent-skeleton"/> : rows.slice(0, 3).map((row) => <article key={row.id}>
            <span className={`provider-finance-recent-icon ${row.status}`}>{row.status === 'paid' ? <CheckCircle2 size={16}/> : <Clock3 size={16}/>}</span>
            <div><strong>{row.status.replaceAll('_', ' ')}</strong><small>{row.reference} · {dateLabel(row.date)}</small></div>
            <b>{money(row.amount, row.currency)}</b>
          </article>)}
          {!transactionsLoading && !rows.length && <p className="provider-finance-recent-empty">{t('No recent payment records.')}</p>}
        </section>
      </aside>}
    </div>
    {selectedTransaction && <div className="provider-finance-dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedTransaction(null); }}>
      <section className="provider-finance-dialog" role="dialog" aria-modal="true" aria-labelledby="provider-finance-detail-title">
        <header><div><p>{t('PAYMENT RECORD')}</p><h2 id="provider-finance-detail-title">{selectedTransaction.reference}</h2></div><button type="button" aria-label={t('Close transaction details')} onClick={() => setSelectedTransaction(null)}><X size={18}/></button></header>
        {transactionDetailsLoading ? <div className="provider-finance-chart-skeleton" aria-label={t('Loading transaction details')}/> : transactionDetailsError
          ? <div className="provider-finance-error" role="alert">{transactionDetailsError}</div>
          : transactionDetails && <>
            <dl className="provider-finance-detail-grid">
              <div><dt>{t('Status')}</dt><dd><span className={`provider-finance-status ${transactionDetails.status}`}>{t(transactionDetails.status.replaceAll('_', ' '))}</span></dd></div>
              <div><dt>{t('Provider / Method')}</dt><dd>{transactionDetails.method || t('Not recorded')}</dd></div>
              <div><dt>{t('Booking')}</dt><dd>{transactionDetails.bookingReference}</dd></div>
              <div><dt>{t('Event')}</dt><dd>{transactionDetails.event || '—'}</dd></div>
              <div><dt>{t('Service')}</dt><dd>{transactionDetails.service || '—'}</dd></div>
              <div><dt>{t('Customer')}</dt><dd>{transactionDetails.customer || '—'}</dd></div>
              <div><dt>{t('Gross amount')}</dt><dd>{money(transactionDetails.amount, transactionDetails.currency)}</dd></div>
              <div><dt>{t('Confirmed refunds')}</dt><dd>{money(transactionDetails.refunded, transactionDetails.currency)}</dd></div>
              <div><dt>{t('Net amount')}</dt><dd>{money(Math.max(0, transactionDetails.amount - transactionDetails.refunded), transactionDetails.currency)}</dd></div>
              <div><dt>{t('Created')}</dt><dd>{dateLabel(transactionDetails.date)}</dd></div>
            </dl>
            <section><h3>{t('Refund history')}</h3>{transactionDetails.refunds?.length
              ? transactionDetails.refunds.map((refund) => <article className="provider-finance-history-row" key={refund.id}><span>RF-{refund.id} · {t(refund.status)}</span><strong>{money(refund.amount, refund.currency)}</strong><small>{dateLabel(refund.createdAt)}</small></article>)
              : <p className="provider-finance-dialog-empty">{t('No refund requests recorded.')}</p>}</section>
            <section><h3>{t('Payment activity')}</h3>{transactionDetails.history?.length
              ? transactionDetails.history.map((item, index) => <article className="provider-finance-history-row" key={`${item.action}-${item.createdAt}-${index}`}><span>{item.action.replaceAll('_', ' ')}{item.fromStatus && item.toStatus ? ` · ${item.fromStatus} → ${item.toStatus}` : ''}</span><small>{dateLabel(item.createdAt)}</small></article>)
              : <p className="provider-finance-dialog-empty">{t('No payment history entries.')}</p>}</section>
          </>}
      </section>
    </div>}
  </section>;
}
