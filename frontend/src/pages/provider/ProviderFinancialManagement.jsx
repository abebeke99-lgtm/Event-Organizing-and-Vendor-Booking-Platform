import { useEffect, useState } from 'react';
import { useLanguage } from '../../language.js';
import { translate } from '../../App.jsx';
import apiClient from '../../api/axios.js';
import { Menu, TrendingUp, Refresh, Hourglass, CheckCircle, XCircle, FileText, Download, CreditCard } from 'lucide-react';
import './ProviderFinancialManagement.css';

function formatMoney(value, currency) {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: currency || 'ETB',
      maximumFractionDigits: 0,
    }).format(Number(value) || 0);
  } catch {
    return `${currency} ${Number(value || 0).toLocaleString()}`;
  }
}

function formatDate(value) {
  if (!value) return 'Date not set';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Date not set'
    : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date);
}

function DashboardSkeleton() {
  return <section className="provider-financial-skeleton" aria-label="Loading provider financial data" aria-busy="true">
    <div className="provider-financial-skeleton-stats">
      {Array.from({ length: 6 }, (_, index) => <div key={index} className="provider-financial-skeleton-stat"/></div>}
    </div>
    <div className="provider-financial-skeleton-table"/>
  </section>;
}

function EmptyState({ children }) {
  return <div className="provider-financial-empty">{children}</div>;
}

function statusLabel(status, languageCode, t) {
  return String(status || '').replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export default function ProviderFinancialManagement({ user, vendorProfile }) {
  const language = useLanguage();
  const t = (key, lang) => translate(key, lang);
  const [languageCode, setLanguageCode] = useState(language);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [filters, setFilters] = useState({ from: '', to: '', status: 'all' });

  useEffect(() => {
    const controller = new AbortController();
    async function loadData() {
      setLoading(true);
      setError('');
      try {
        const response = await apiClient.get('/api/provider/financial-management/summary', {
          params: { from: filters.from, to: filters.to, status: filters.status },
          signal: controller.signal,
        });
        setData(response.data?.data);
      } catch (requestError) {
        setError(requestError.message || 'Could not load financial data.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    loadData();
    return () => controller.abort();
  }, [filters.from, filters.to, filters.status, languageCode]);

  const currency = languageCode === 'am' ? 'ETB' : 'ETB';

  if (loading) return <DashboardSkeleton/>;

  if (error) return <div className="provider-financial-error" role="alert">
    <span className="lucide-x" size={24}/><span>{error}</span>
    <button onClick={() => setPage((p) => p + 1)}>Retry</button>
  </div>;

  const { totalRevenue, grossRevenue, netEarnings, monthlyRevenue, pendingPayments, refunded, paidCount, pendingCount, totalPayments, failedCount, paymentStatuses, trend, byService, byEvent, byProduct } = data || {};

  return <section className="provider-financial-management">
    <header className="provider-financial-header">
      <h1>{t('Financial Overview', languageCode)}</h1>
      <p>{t('View received money, transferred amounts, account-to-account transfers, balances, and downloadable statements.', languageCode)}</p>
    </header>

    <section className="provider-financial-stats">
      <div className="provider-financial-stat-card">
        <strong>{formatMoney(grossRevenue || 0, currency)}</strong>
        <span>{t('Total Received', languageCode)}</span>
      </div>
      <div className="provider-financial-stat-card">
        <strong>{formatMoney(netEarnings || 0, currency)}</strong>
        <span>{t('Net Earnings', languageCode)}</span>
      </div>
      <div className="provider-financial-stat-card">
        <strong>{formatMoney(pendingPayments || 0, currency)}</strong>
        <span>{t('Pending', languageCode)}</span>
      </div>
      <div className="provider-financial-stat-card">
        <strong>{formatMoney(refunded || 0, currency)}</strong>
        <span>{t('Refunded', languageCode)}</span>
      </div>
      <div className="provider-financial-stat-card">
        <strong>{paidCount || 0}</strong>
        <span>{t('Completed Payments', languageCode)}</span>
      </div>
      <div className="provider-financial-stat-card">
        <strong>{failedCount || 0}</strong>
        <span>{t('Failed Payments', languageCode)}</span>
      </div>
    </section>

    <section className="provider-financial-balance">
      <strong>{formatMoney((netEarnings || 0) + (refunded || 0), currency)}</strong>
      <span>{t('Current Balance', languageCode)}</span>
    </section>

    <section className="provider-financial-transfers">
      <h3>{t('Account Transfers', languageCode)}</h3>

      <div className="provider-financial-transfer-summary">
        <div className="provider-financial-transfer-item">
          <strong>{formatMoney(totalOutgoing || 0, currency)}</strong>
          <span>{t('Outgoing', languageCode)}</span>
        </div>
        <div className="provider-financial-transfer-item">
          <strong>{formatMoney(totalIncoming || 0, currency)}</strong>
          <span>{t('Incoming', languageCode)}</span>
        </div>
      </div>

      {data && data.transfers && data.transfers.length > 0 && (
        <div className="provider-financial-transfer-table">
          <table>
            <thead>
              <tr>
                <th>{t('Date', languageCode)}</th>
                <th>{t('Sender Account', languageCode)}</th>
                <th>{t('Receiver Account', languageCode)}</th>
                <th>{t('Amount', languageCode)}</th>
                <th>{t('Status', languageCode)}</th>
              </tr>
            </thead>
            <tbody>
              {data.transfers.slice(0, 10).map((t) => (
                <tr key={t.id}>
                  <td>{formatDate(t.date)}</td>
                  <td>{t.from_account || '—'}</td>
                  <td>{t.to_account || '—'}</td>
                  <td>{formatMoney(t.amount, currency)}</td>
                  <td><span className="status-badge">{statusLabel(t.status, languageCode, t)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data && data.transfers && data.transfers.length === 0 && (
        <p>{t('No transfers found.', languageCode)}</p>
      )}
    </section>

    <section className="provider-financial-downloads">
      <h3>{t('Download Statements', languageCode)}</h3>
      <div className="provider-financial-download-options">
        <button className="provider-financial-download-btn">
          <Download size={16}/>{t('Download Financial Statement', languageCode)}
        </button>
        <button className="provider-financial-download-btn">
          <Download size={16}/>{t('Download Transaction History', languageCode)}
        </button>
        <button className="provider-financial-download-btn">
          <Download size={16}/>{t('Download Account Statement', languageCode)}
        </button>
      </div>
    </section>

    <section className="provider-financial-trends">
      <h3>{t('Revenue Trends', languageCode)}</h3>
      {trend && trend.length > 0 && (
        <ul>
          {trend.slice(0, 12).map((row, index) => (
            <li key={index}>
              <span>{formatDate(row.period)}</span>
              <span>{formatMoney(row.netEarnings || 0, currency)}</span>
              <span>{formatMoney(row.refunded || 0, currency)}</span>
            </li>
          ))}
        </ul>
      )}

      {byService && byService.length > 0 && (
        <ul>
          {byService.slice(0, 8).map((row, index) => (
            <li key={index}>
              <span>{row.service || '—'}</span>
              <span>{formatMoney(row.net_earnings || 0, currency)}</span>
            </li>
          ))}
        </ul>
      )}

      {byEvent && byEvent.length > 0 && (
        <ul>
          {byEvent.slice(0, 8).map((row, index) => (
            <li key={index}>
              <span>{row.event || '—'}</span>
              <span>{formatMoney(row.net_earnings || 0, currency)}</span>
            </li>
          ))}
        </ul>
      )}

      {byProduct && byProduct.length > 0 && (
        <ul>
          {byProduct.slice(0, 8).map((row, index) => (
            <li key={index}>
              <span>{row.product || '—'}</span>
              <span>{formatMoney(row.net_earnings || 0, currency)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  </section>;
}