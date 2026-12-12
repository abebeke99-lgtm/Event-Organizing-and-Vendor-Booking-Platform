import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  CalendarRange,
  CircleDollarSign,
  Clock3,
  CreditCard,
  Database,
  Download,
  FileText,
  Landmark,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
  WalletCards,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import apiClient from './api/axios.js';
import { hasAdminPermission } from './adminNavigation.js';
import AdminFinancialTransactions from './AdminFinancialTransactions.jsx';
import AdminBankTransfers from './AdminBankTransfers.jsx';
import { translateText, useLanguage } from './language.js';
import './adminFinancialManagement.css';

const MANAGEMENT_TABS = [
  { id: 'overview', label: 'Overview', icon: BarChart3 },
  { id: 'revenue', label: 'Revenue Analytics', icon: TrendingUp },
  { id: 'transactions', label: 'Payment Transactions', icon: CreditCard },
  { id: 'transfers', label: 'Bank Transfers', icon: Landmark },
  { id: 'commissions', label: 'Commission Management', icon: CircleDollarSign },
  { id: 'payouts', label: 'Provider Payouts', icon: WalletCards },
  { id: 'refunds', label: 'Refund Management', icon: RefreshCw },
  { id: 'reports', label: 'Financial Reports', icon: FileText },
];

const RANGE_OPTIONS = [
  ['today', 'Today'],
  ['7days', 'Last 7 days'],
  ['30days', 'Last 30 days'],
  ['90days', 'Last 90 days'],
  ['monthly', 'This month'],
  ['yearly', 'This year'],
  ['custom', 'Custom range'],
];

const REPORT_PERIODS = {
  today: 'today',
  '7days': 'last7',
  '30days': 'last30',
  '90days': 'last90',
  monthly: 'monthly',
  yearly: 'yearly',
  custom: 'custom',
};

const CAPTURED_PAYMENT_STATUSES = new Set([
  'paid', 'successful', 'refunded', 'partially_refunded', 'refund_pending',
]);

function localDateValue(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function resolveDateBounds(range, startDate, endDate) {
  if (range === 'custom') return { dateFrom: startDate, dateTo: endDate };
  const today = new Date();
  const from = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (range === '7days') from.setDate(from.getDate() - 6);
  else if (range === '30days') from.setDate(from.getDate() - 29);
  else if (range === '90days') from.setDate(from.getDate() - 89);
  else if (range === 'monthly') from.setDate(1);
  else if (range === 'yearly') from.setMonth(0, 1);
  return { dateFrom: localDateValue(from), dateTo: localDateValue(today) };
}

function reportParams(range, startDate, endDate) {
  const params = { report: 'revenue', period: REPORT_PERIODS[range] || 'last30' };
  if (range === 'custom' && startDate && endDate) {
    params.startDate = startDate;
    params.endDate = endDate;
  }
  return params;
}

function safeNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function formatAmount(amount, currency) {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(amount)} ${currency}`;
  }
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(String(value).replace(' ', 'T'));
  return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function formatStatus(value) {
  return String(value || 'unknown').replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function currencyTotals(rows, acceptedStatuses) {
  const result = new Map();
  for (const row of rows || []) {
    if (!acceptedStatuses.has(String(row.status || '').toLowerCase())) continue;
    const currency = String(row.currency || '').trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) continue;
    const current = result.get(currency) || { amount: 0, count: 0 };
    current.amount += safeNumber(row.amount);
    current.count += safeNumber(row.count);
    result.set(currency, current);
  }
  return result;
}

function totalsByCurrency(rows, valueKey) {
  const result = new Map();
  for (const row of rows || []) {
    const currency = String(row.currency || '').trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) continue;
    const current = result.get(currency) || { amount: 0, count: 0 };
    current.amount += safeNumber(row[valueKey]);
    current.count += safeNumber(row.count);
    result.set(currency, current);
  }
  return result;
}

function describeTotals(totals, { includeCount = false, empty = 'No recorded activity', t = (value) => value } = {}) {
  const entries = [...totals.entries()].sort(([left], [right]) => left.localeCompare(right));
  if (!entries.length) return <span className="financial-card-empty">{t(empty)}</span>;
  return (
    <div className="financial-amount-list">
      {entries.slice(0, 3).map(([currency, value]) => (
        <span key={currency}>
          <strong>{formatAmount(value.amount, currency)}</strong>
          {includeCount && <small>{t('{count} transactions').replace('{count}', new Intl.NumberFormat().format(value.count))}</small>}
        </span>
      ))}
      {entries.length > 3 && <small>{t('{count} additional currencies').replace('{count}', String(entries.length - 3))}</small>}
    </div>
  );
}

function periodBucket(label, granularity) {
  const date = new Date(`${String(label).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return String(label);
  if (granularity === 'yearly') return String(date.getUTCFullYear());
  if (granularity === 'monthly') return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
  if (granularity === 'weekly') {
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    return date.toISOString().slice(0, 10);
  }
  return date.toISOString().slice(0, 10);
}

function aggregateRevenue(rows, granularity, currency) {
  const grouped = new Map();
  for (const row of rows || []) {
    if (currency && row.currency !== currency) continue;
    const period = periodBucket(row.label, granularity);
    const current = grouped.get(period) || { period, grossPayments: 0, refunds: 0, netRevenue: 0 };
    current.grossPayments += safeNumber(row.grossPayments);
    current.refunds += safeNumber(row.refunds);
    current.netRevenue += safeNumber(row.value);
    grouped.set(period, current);
  }
  return [...grouped.values()].sort((left, right) => left.period.localeCompare(right.period));
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function makeActivityRows(payments, refunds) {
  return [
    ...(payments || []).map((payment) => ({
      id: `payment-${payment.id}`,
      type: ['paid', 'successful'].includes(payment.status) ? 'Successful payment' : 'Payment request',
      reference: payment.provider_reference || `Payment #${payment.id}`,
      customer: payment.customer_name || 'Customer not recorded',
      amount: safeNumber(payment.amount),
      currency: payment.currency,
      date: payment.created_at,
      status: payment.status,
    })),
    ...(refunds || []).map((refund) => ({
      id: `refund-${refund.id}`,
      type: refund.status === 'succeeded' ? 'Completed refund' : 'Refund request',
      reference: `Refund #${refund.id} · ${refund.booking_reference || `Payment #${refund.payment_id}`}`,
      customer: refund.customer_name || 'Customer not recorded',
      amount: safeNumber(refund.amount),
      currency: refund.currency,
      date: refund.created_at,
      status: refund.status,
    })),
  ].sort((left, right) => new Date(right.date || 0).getTime() - new Date(left.date || 0).getTime()).slice(0, 10);
}

export default function AdminFinancialManagement({
  user,
  initialTab = 'overview',
  reportsContent = null,
}) {
  const language = useLanguage();
  const t = (value) => translateText(value, language);
  const [activeTab, setActiveTab] = useState(() => (
    MANAGEMENT_TABS.some(({ id }) => id === initialTab) ? initialTab : 'overview'
  ));
  const [range, setRange] = useState('30days');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [summary, setSummary] = useState(null);
  const [ledgerOverview, setLedgerOverview] = useState(null);
  const [ledgerOverviewError, setLedgerOverviewError] = useState('');
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [summaryError, setSummaryError] = useState('');
  const [activities, setActivities] = useState([]);
  const [activityLoading, setActivityLoading] = useState(true);
  const [activityError, setActivityError] = useState('');
  const [revenue, setRevenue] = useState(null);
  const [revenueLoading, setRevenueLoading] = useState(false);
  const [revenueError, setRevenueError] = useState('');
  const [granularity, setGranularity] = useState('daily');
  const [selectedCurrency, setSelectedCurrency] = useState('');
  const [lastUpdated, setLastUpdated] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');

  const canViewPayments = hasAdminPermission(user, 'payments.view');
  const canViewReports = hasAdminPermission(user, 'reports.view');
  const canExportPayments = hasAdminPermission(user, 'payments.export');
  const canExportReports = hasAdminPermission(user, 'reports.export');
  const dateBounds = useMemo(
    () => resolveDateBounds(range, startDate, endDate),
    [range, startDate, endDate],
  );
  const validRange = range !== 'custom'
    || Boolean(dateBounds.dateFrom && dateBounds.dateTo && dateBounds.dateFrom <= dateBounds.dateTo);
  const currencies = useMemo(
    () => [...new Set((revenue?.chartData || []).map((item) => item.currency).filter(Boolean))].sort(),
    [revenue],
  );
  const chartData = useMemo(
    () => aggregateRevenue(revenue?.chartData, granularity, selectedCurrency),
    [granularity, revenue, selectedCurrency],
  );
  const chartTotal = chartData.reduce((total, row) => total + row.netRevenue, 0);
  const paymentRows = summary?.payments || [];
  const refundRows = summary?.refunds || [];
  const successfulPayments = currencyTotals(paymentRows, CAPTURED_PAYMENT_STATUSES);
  const pendingPayments = currencyTotals(paymentRows, new Set(['pending', 'authorized']));
  const completedRefundCounts = currencyTotals(summary?.processedRefunds, new Set(['succeeded']));
  const completedRefunds = new Map((summary?.revenueTotals || []).map((item) => [
    item.currency,
    {
      amount: safeNumber(item.refunds),
      count: completedRefundCounts.get(item.currency)?.count || 0,
    },
  ]));
  const receivedByCurrency = totalsByCurrency(ledgerOverview?.paymentsByCurrency, 'received');
  const transferredByCurrency = totalsByCurrency(
    (ledgerOverview?.transferTotals || []).filter((item) => item.status === 'completed'),
    'amount',
  );
  const transferRows = ledgerOverview?.transferTotals || [];
  const paymentCounts = ledgerOverview?.paymentsByCurrency || [];
  const countRows = (rows, key) => rows.reduce((total, row) => total + safeNumber(row[key]), 0);
  const paymentCountByStatus = (status) => countRows(
    ledgerOverview?.paymentStatuses?.filter((item) => item.status === status) || [],
    'count',
  );
  const transferCountByStatus = (status) => countRows(
    transferRows.filter((item) => item.status === status),
    'count',
  );
  const netRevenue = new Map((summary?.revenueTotals || []).map((item) => [
    item.currency,
    { amount: safeNumber(item.netRevenue), count: 0 },
  ]));
  useEffect(() => {
    if (!canViewReports || !canViewPayments) {
      setSummary(null);
      setSummaryLoading(false);
      setSummaryError('Financial summary access requires both Reports and Payment view permissions.');
      return undefined;
    }
    if (!validRange) {
      setSummary(null);
      setSummaryLoading(false);
      setSummaryError(range === 'custom' ? 'Choose a valid start and end date.' : '');
      return undefined;
    }
    const controller = new AbortController();
    setSummaryLoading(true);
    setSummaryError('');
    Promise.all([
      apiClient.get('/admin/payments/report', { params: dateBounds, signal: controller.signal }),
      apiClient.get('/admin/reports', {
        params: reportParams(range, startDate, endDate),
        signal: controller.signal,
      }),
    ]).then(([paymentResponse, revenueResponse]) => {
      const data = paymentResponse.data?.data;
      const revenueTotals = revenueResponse.data?.summary;
      if (!Array.isArray(data?.payments) || !Array.isArray(data?.refunds)
        || !Array.isArray(data?.processedRefunds) || !Array.isArray(revenueTotals)) {
        throw new Error('The financial summary response was invalid.');
      }
      setSummary({ ...data, revenueTotals });
      setLastUpdated(new Date().toLocaleString());
    }).catch((issue) => {
      if (issue.name === 'AbortError' || issue.code === 'ERR_CANCELED') return;
      setSummary(null);
      setSummaryError(issue.response?.data?.error || issue.message || 'Financial summary could not be loaded.');
    }).finally(() => {
      if (!controller.signal.aborted) setSummaryLoading(false);
    });
    return () => controller.abort();
  }, [canViewPayments, canViewReports, dateBounds, endDate, refreshKey, startDate, validRange, range]);

  useEffect(() => {
    if (!canViewPayments) {
      setActivities([]);
      setActivityLoading(false);
      setActivityError('Payment activity access is not available for this account.');
      return undefined;
    }
    if (!validRange) {
      setActivities([]);
      setActivityLoading(false);
      return undefined;
    }
    const controller = new AbortController();
    const params = { page: 1, pageSize: 5, ...dateBounds };
    setActivityLoading(true);
    setActivityError('');
    Promise.allSettled([
      apiClient.get('/admin/payments', { params, signal: controller.signal }),
      apiClient.get('/admin/refunds', { params, signal: controller.signal }),
    ]).then(([paymentResult, refundResult]) => {
      if (controller.signal.aborted) return;
      const paymentData = paymentResult.status === 'fulfilled' ? paymentResult.value.data?.data : null;
      const refundData = refundResult.status === 'fulfilled' ? refundResult.value.data?.data : null;
      setActivities([
        ...(Array.isArray(paymentData) ? paymentData.map((item) => ({ ...item, activityKind: 'payment' })) : []),
        ...(Array.isArray(refundData) ? refundData.map((item) => ({ ...item, activityKind: 'refund' })) : []),
      ].sort((left, right) => new Date(right.created_at || 0).getTime() - new Date(left.created_at || 0).getTime()).slice(0, 10));
      const issues = [paymentResult, refundResult]
        .filter((result) => result.status === 'rejected')
        .map((result) => result.reason?.response?.data?.error || result.reason?.message)
        .filter(Boolean);
      if (issues.length) setActivityError(issues.join(' '));
    }).finally(() => {
      if (!controller.signal.aborted) setActivityLoading(false);
    });
    return () => controller.abort();
  }, [canViewPayments, dateBounds, refreshKey, validRange]);

  useEffect(() => {
    if (!canViewPayments) {
      setLedgerOverview(null);
      setLedgerOverviewError('');
      return undefined;
    }
    const controller = new AbortController();
    setLedgerOverviewError('');
    apiClient.get('/admin/financial/overview', { signal: controller.signal })
      .then((response) => {
        if (!Array.isArray(response.data?.data?.paymentsByCurrency)
          || !Array.isArray(response.data?.data?.transferTotals)) {
          throw new Error('The financial ledger summary response was invalid.');
        }
        setLedgerOverview(response.data.data);
      })
      .catch((issue) => {
        if (issue.name === 'AbortError' || issue.code === 'ERR_CANCELED') return;
        setLedgerOverview(null);
        setLedgerOverviewError(issue.response?.data?.error || issue.message || 'Financial ledger totals could not be loaded.');
      });
    return () => controller.abort();
  }, [canViewPayments, refreshKey]);

  useEffect(() => {
    if (!canViewReports || !canViewPayments || activeTab !== 'revenue') {
      setRevenue(null);
      setRevenueLoading(false);
      setRevenueError('');
      return undefined;
    }
    if (!validRange) {
      setRevenue(null);
      setRevenueLoading(false);
      setRevenueError(range === 'custom' ? 'Choose a valid start and end date.' : '');
      return undefined;
    }
    const controller = new AbortController();
    setRevenueLoading(true);
    setRevenueError('');
    apiClient.get('/admin/reports', {
      params: reportParams(range, startDate, endDate),
      signal: controller.signal,
    }).then((response) => {
      if (!Array.isArray(response.data?.chartData)) {
        throw new Error('The revenue chart response was invalid.');
      }
      setRevenue(response.data);
      const available = [...new Set(response.data.chartData.map((item) => item.currency).filter(Boolean))];
      setSelectedCurrency((current) => (
        current && available.includes(current)
          ? current
          : available.includes(response.data.configuredCurrency)
            ? response.data.configuredCurrency
            : available[0] || ''
      ));
    }).catch((issue) => {
      if (issue.name === 'AbortError' || issue.code === 'ERR_CANCELED') return;
      setRevenue(null);
      setRevenueError(issue.response?.data?.error || issue.message || 'Revenue analytics could not be loaded.');
    }).finally(() => {
      if (!controller.signal.aborted) setRevenueLoading(false);
    });
    return () => controller.abort();
  }, [activeTab, canViewPayments, canViewReports, endDate, range, refreshKey, startDate, validRange]);

  useEffect(() => {
    if (MANAGEMENT_TABS.some(({ id }) => id === initialTab)) setActiveTab(initialTab);
  }, [initialTab]);

  const refresh = useCallback(() => setRefreshKey((value) => value + 1), []);

  async function exportFinancialReport() {
    if (exporting) return;
    setExporting(true);
    setExportError('');
    try {
      const tabEndpoint = activeTab === 'transactions'
        ? '/admin/payments/export'
        : activeTab === 'refunds' ? '/admin/refunds/export'
          : activeTab === 'transfers' ? '/bank-transfers/export' : null;
      if (tabEndpoint && canExportPayments) {
        const response = await apiClient.get(tabEndpoint, {
          params: dateBounds,
          responseType: 'blob',
        });
        downloadBlob(response.data, activeTab === 'refunds' ? 'refund-report.csv'
          : activeTab === 'transfers' ? 'bank-transfers.csv' : 'payment-report.csv');
      } else {
        const response = await apiClient.get('/admin/reports/export', {
          params: reportParams(range, startDate, endDate),
          responseType: 'blob',
        });
        downloadBlob(response.data, 'revenue-report.csv');
      }
    } catch (issue) {
      setExportError(issue.response?.data?.error || issue.message || 'The financial report could not be exported.');
    } finally {
      setExporting(false);
    }
  }

  const totals = [
    {
      title: 'Total Revenue',
      icon: TrendingUp,
      detail: 'Captured payments minus confirmed refunds',
      content: describeTotals(netRevenue, { empty: summary ? 'No captured revenue in this period' : 'Summary unavailable', t }),
      unavailable: false,
    },
    {
      title: 'Total Payments',
      icon: CreditCard,
      detail: `${[...successfulPayments.values()].reduce((count, item) => count + item.count, 0)} successful transactions`,
      content: describeTotals(successfulPayments, { includeCount: true, empty: summary ? 'No successful payments in this period' : 'Summary unavailable', t }),
      unavailable: false,
    },
    {
      title: 'Pending Payments',
      icon: Clock3,
      detail: `${[...pendingPayments.values()].reduce((count, item) => count + item.count, 0)} pending or authorized`,
      content: describeTotals(pendingPayments, { includeCount: true, empty: summary ? 'No pending payments in this period' : 'Summary unavailable', t }),
      unavailable: false,
    },
    {
      title: 'Platform Commission',
      icon: CircleDollarSign,
      detail: 'No persisted commission ledger or rate is available',
      content: <span className="financial-unavailable-value">Not available</span>,
      unavailable: true,
    },
    {
      title: 'Provider Payouts',
      icon: WalletCards,
      detail: 'No administrator payout records or workflow are available',
      content: <span className="financial-unavailable-value">Not available</span>,
      unavailable: true,
    },
    {
      title: 'Refunds',
      icon: RefreshCw,
      detail: `${[...completedRefunds.values()].reduce((count, item) => count + item.count, 0)} confirmed refunds`,
      content: describeTotals(completedRefunds, { includeCount: true, empty: summary ? 'No confirmed refunds in this period' : 'Summary unavailable', t }),
      unavailable: false,
    },
  ];

  const revenueActivities = useMemo(() => makeActivityRows(
    activities.filter((row) => row.activityKind === 'payment'),
    activities.filter((row) => row.activityKind === 'refund'),
  ), [activities]);

  return (
    <section className="admin-financial-management" aria-labelledby="financial-management-title">
      <header className="financial-page-heading">
        <div className="financial-title">
          <span className="financial-title-icon" aria-hidden="true"><Landmark size={20}/></span>
          <div>
            <p className="eyebrow">{t('Administrator Dashboard')}</p>
            <h1 id="financial-management-title">{t('Financial Management')}</h1>
            <p className="muted">{t('Monitor platform revenue, payments, transactions, commissions, refunds, and financial performance.')}</p>
          </div>
        </div>
        <div className="financial-header-actions">
          <div className="financial-date-filter">
            <CalendarRange size={16} aria-hidden="true"/>
            <label className="sr-only" htmlFor="financial-date-range">{t('Financial date range')}</label>
            <select id="financial-date-range" value={range} onChange={(event) => setRange(event.target.value)}>
              {RANGE_OPTIONS.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
            </select>
          </div>
          {range === 'custom' && (
            <div className="financial-custom-range">
              <label><span>{t('From')}</span><input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)}/></label>
              <label><span>{t('To')}</span><input type="date" min={startDate || undefined} value={endDate} onChange={(event) => setEndDate(event.target.value)}/></label>
            </div>
          )}
          <button className="button secondary" type="button" onClick={refresh} disabled={summaryLoading || activityLoading || revenueLoading}>
            <RefreshCw size={15} aria-hidden="true"/> {t('Refresh')}
          </button>
          <button
            className="button"
            type="button"
            onClick={() => void exportFinancialReport()}
            disabled={exporting || !validRange
              || (['transactions', 'refunds', 'transfers'].includes(activeTab)
                ? !canExportPayments
                : !canExportReports || !canExportPayments)}
            title={!canExportPayments ? 'Your account cannot export financial records.' : undefined}
          >
            <Download size={15} aria-hidden="true"/> {exporting ? t('Exporting…') : t('Export Financial Report')}
          </button>
        </div>
      </header>

      <div className="financial-update-line" aria-live="polite">
        {summaryLoading ? 'Updating financial data…' : lastUpdated ? `Last updated ${lastUpdated}` : 'Financial update time unavailable'}
      </div>
      {exportError && <div className="alert error" role="alert">{exportError}</div>}
      {!validRange && <div className="alert error" role="alert">{t('Select a valid custom date range to view financial records.')}</div>}

      <nav className="financial-tabs" role="tablist" aria-label={t('Financial management sections')}>
        {MANAGEMENT_TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            className={`financial-tab ${activeTab === id ? 'is-active' : ''}`}
            type="button"
            role="tab"
            id={`financial-tab-${id}`}
            aria-selected={activeTab === id}
            aria-controls="financial-tab-panel"
            onClick={() => setActiveTab(id)}
          >
            <Icon size={15} aria-hidden="true"/><span>{t(label)}</span>
          </button>
        ))}
      </nav>

      <div className="financial-tab-panel" id="financial-tab-panel" role="tabpanel" aria-labelledby={`financial-tab-${activeTab}`}>
        {activeTab === 'overview' && (
          <div className="financial-overview">
            {summaryError && <div className="alert error" role="alert">{summaryError}</div>}
            <div className="financial-summary-grid">
              {totals.map(({ title, icon: Icon, detail, content, unavailable }) => (
                <article className={`financial-summary-card ${unavailable ? 'is-unavailable' : ''}`} key={title}>
                  <div className="financial-summary-heading"><span>{title}</span><span className="financial-summary-icon"><Icon size={17} aria-hidden="true"/></span></div>
                  {summaryLoading ? <span className="financial-skeleton" aria-label={`Loading ${title}`}/> : content}
                  <small>{t(detail)}</small>
                  {!unavailable && <small className="financial-comparison-note">{t('Previous-period comparison is not provided by the available API.')}</small>}
                </article>
              ))}
            </div>
            <section className="panel financial-activity-panel">
              <div className="financial-section-heading">
                <div><h2>{t('Complete financial totals')}</h2><p>{t('Verified payment and completed transfer records, grouped by currency.')}</p></div>
                <Landmark size={18} aria-hidden="true"/>
              </div>
              {ledgerOverviewError && <div className="alert error" role="alert">{ledgerOverviewError}</div>}
              <div className="financial-summary-grid">
                <article className="financial-summary-card"><div className="financial-summary-heading"><span>{t('Total Received')}</span></div>{describeTotals(receivedByCurrency, { empty: ledgerOverview ? 'No recorded activity' : 'Summary unavailable', t })}</article>
                <article className="financial-summary-card"><div className="financial-summary-heading"><span>{t('Total Transferred')}</span></div>{describeTotals(transferredByCurrency, { empty: ledgerOverview ? 'No recorded activity' : 'Summary unavailable', t })}</article>
                <article className="financial-summary-card"><div className="financial-summary-heading"><span>{t('Total Customer Payments')}</span></div><strong>{new Intl.NumberFormat().format(countRows(paymentCounts, 'customer_payment_count'))}</strong></article>
                <article className="financial-summary-card"><div className="financial-summary-heading"><span>{t('Total Provider Payments')}</span></div><strong>{new Intl.NumberFormat().format(countRows(paymentCounts, 'provider_payment_count'))}</strong></article>
                <article className="financial-summary-card"><div className="financial-summary-heading"><span>{t('Total Pending Transactions')}</span></div><strong>{new Intl.NumberFormat().format(paymentCountByStatus('pending') + paymentCountByStatus('authorized') + paymentCountByStatus('refund_pending') + transferCountByStatus('pending'))}</strong></article>
                <article className="financial-summary-card"><div className="financial-summary-heading"><span>{t('Total Successful Transactions')}</span></div><strong>{new Intl.NumberFormat().format(paymentCountByStatus('paid') + paymentCountByStatus('partially_refunded') + paymentCountByStatus('refunded') + transferCountByStatus('completed'))}</strong></article>
                <article className="financial-summary-card"><div className="financial-summary-heading"><span>{t('Total Failed Transactions')}</span></div><strong>{new Intl.NumberFormat().format(paymentCountByStatus('failed') + paymentCountByStatus('cancelled') + transferCountByStatus('failed'))}</strong></article>
              </div>
              <p className="financial-footnote"><Database size={14} aria-hidden="true"/>{t('Amounts are not combined across different currencies. Account-level balances are shown in Bank Transfers.')}</p>
            </section>
            <section className="panel financial-activity-panel">
              <div className="financial-section-heading">
                <div><h2>{t('Recent Financial Activities')}</h2><p>{t('Latest payment and refund records in the selected date range.')}</p></div>
                <Activity size={18} aria-hidden="true"/>
              </div>
              {activityError && <div className="alert error" role="alert">{activityError}</div>}
              <div className="financial-table-scroll">
                <table className="financial-activity-table">
                  <thead><tr><th>{t('Activity')}</th><th>{t('Reference')}</th><th>{t('Customer')}</th><th>{t('Amount')}</th><th>{t('Date')}</th><th>{t('Status')}</th></tr></thead>
                  <tbody>
                    {activityLoading
                      ? <tr><td colSpan="6">{t('Loading recent financial activity…')}</td></tr>
                      : revenueActivities.length
                        ? revenueActivities.map((row) => (
                          <tr key={row.id}>
                            <td>{t(row.type)}</td><td>{row.reference}</td><td>{row.customer}</td>
                            <td>{formatAmount(row.amount, row.currency || 'ETB')}</td><td>{formatDate(row.date)}</td>
                            <td><span className={`financial-status status-${row.status}`}>{t(formatStatus(row.status))}</span></td>
                          </tr>
                        ))
                        : <tr><td colSpan="6" className="financial-empty-state">{activityError ? t('Activity is unavailable.') : t('No financial activity for this date range.')}</td></tr>}
                  </tbody>
                </table>
              </div>
              <p className="financial-footnote"><Database size={14} aria-hidden="true"/>{t('Commission and payout activity is not included because the backend has no corresponding records.')}</p>
            </section>
          </div>
        )}

        {activeTab === 'revenue' && (
          <section className="panel financial-revenue-panel">
            <div className="financial-section-heading">
              <div><h2>{t('Revenue Analytics')}</h2><p>{t('Captured payments adjusted for provider-confirmed refunds. Amounts remain separated by currency.')}</p></div>
              <TrendingUp size={18} aria-hidden="true"/>
            </div>
            {!canViewReports || !canViewPayments
              ? <div className="financial-unavailable-panel"><ShieldAlert size={18}/><span>{t('Revenue analytics requires both Reports and Payment view permissions.')}</span></div>
              : <>
                <div className="financial-chart-toolbar">
                  <div className="financial-granularity-controls" role="group" aria-label={t('Revenue chart interval')}>
                    {['daily', 'weekly', 'monthly', 'yearly'].map((value) => (
                      <button key={value} type="button" className={granularity === value ? 'is-active' : ''} onClick={() => setGranularity(value)}>
                        {t(value[0].toUpperCase() + value.slice(1))}
                      </button>
                    ))}
                  </div>
                  {currencies.length > 1 && <label className="financial-currency-filter"><span>{t('Currency')}</span>
                    <select value={selectedCurrency} onChange={(event) => setSelectedCurrency(event.target.value)}>
                      {currencies.map((currency) => <option value={currency} key={currency}>{currency}</option>)}
                    </select>
                  </label>}
                  {selectedCurrency && <div className="financial-chart-total"><small>{t('Net revenue')} · {selectedCurrency}</small><strong>{formatAmount(chartTotal, selectedCurrency)}</strong></div>}
                </div>
                {revenueError && <div className="alert error" role="alert">{revenueError}</div>}
                <div className="financial-chart-area">
                  {revenueLoading
                    ? <div className="financial-chart-empty">{t('Loading revenue analytics…')}</div>
                    : chartData.length
                      ? <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={chartData} margin={{ top: 12, right: 12, left: 4, bottom: 4 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="var(--theme-border)"/>
                          <XAxis dataKey="period" minTickGap={24} tick={{ fill: 'var(--theme-muted)', fontSize: 10 }}/>
                          <YAxis tick={{ fill: 'var(--theme-muted)', fontSize: 10 }}/>
                          <Tooltip formatter={(value, name) => [selectedCurrency ? formatAmount(safeNumber(value), selectedCurrency) : value, formatStatus(name)]}/>
                          <Line type="monotone" dataKey="grossPayments" name={t('Captured payments')} stroke="var(--theme-primary)" strokeWidth={2.5} dot={false}/>
                          <Line type="monotone" dataKey="refunds" name={t('Confirmed refunds')} stroke="var(--theme-warning-dark)" strokeWidth={2} dot={false}/>
                          <Line type="monotone" dataKey="netRevenue" name={t('Net revenue')} stroke="var(--theme-success)" strokeWidth={2.5} dot={false}/>
                        </LineChart>
                      </ResponsiveContainer>
                      : <div className="financial-chart-empty">{revenue ? t('No recognized-currency revenue exists for this range.') : t('Revenue data is unavailable.')}</div>}
                </div>
                <div className="financial-trend-limitations">
                  <span><CircleDollarSign size={15}/>{t('Platform commission trend unavailable: no commission ledger is recorded.')}</span>
                  <span><WalletCards size={15}/>{t('Provider payout trend unavailable: no administrator payout workflow exists.')}</span>
                </div>
              </>}
          </section>
        )}

        {activeTab === 'transactions' && (validRange
          ? <AdminFinancialTransactions key={`payments-${refreshKey}`} mode="payments" dateFrom={dateBounds.dateFrom} dateTo={dateBounds.dateTo} canExport={canExportPayments}/>
          : <div className="alert error" role="alert">{t('Choose a valid date range to view transactions.')}</div>)}
        {activeTab === 'refunds' && (validRange
          ? <AdminFinancialTransactions key={`refunds-${refreshKey}`} mode="refunds" dateFrom={dateBounds.dateFrom} dateTo={dateBounds.dateTo} canManageRefunds={hasAdminPermission(user, 'payments.refund')} canExport={canExportPayments}/>
          : <div className="alert error" role="alert">{t('Choose a valid date range to view refunds.')}</div>)}
        {activeTab === 'transfers' && canViewPayments && <AdminBankTransfers user={user}/>}
        {activeTab === 'commissions' && (
          <section className="panel financial-unavailable-panel">
            <ShieldAlert size={21} aria-hidden="true"/>
            <div><h2>{t('Commission Management unavailable')}</h2>
              <p>{t('The existing PostgreSQL schema and APIs do not store commission rates, per-booking commission calculations, or a commission history. No values or editing controls are shown.')}</p>
              <p>{t('Adding commission accounting requires an approved business rule and an additive database/API design; this page does not infer a rate from payment amounts.')}</p>
            </div>
          </section>
        )}
        {activeTab === 'payouts' && (
          <section className="panel financial-unavailable-panel">
            <ShieldAlert size={21} aria-hidden="true"/>
            <div><h2>{t('Provider Payouts unavailable')}</h2>
              <p>{t('The existing backend has no administrator payout records, payout states, or provider-confirmed payout API. No approve, reject, or completion actions are offered.')}</p>
              <p>{t('Provider earnings summaries do not prove a payout was made and are not presented as payout history.')}</p>
            </div>
          </section>
        )}
        {activeTab === 'reports' && (
          <section className="financial-reports-content">
            {reportsContent || (
              <div className="panel financial-unavailable-panel"><FileText size={20}/><span>{t('Financial report service is unavailable.')}</span></div>
            )}
          </section>
        )}
      </div>
    </section>
  );
}
