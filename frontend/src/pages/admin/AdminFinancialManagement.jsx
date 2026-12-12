import { useEffect, useState } from 'react';
import { useLanguage } from '../language.js';
import { translate } from '../App.jsx';
import apiClient from '../../../api/axios.js';
import { Email, Shield, TrendingUp, Refresh, Hourglass, CheckCircle, XCircle, FileText, Download } from 'lucide-react';
import { z } from 'zod';
import './AdminFinancialManagement.css';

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
  return <div className="admin-financial-skeleton" aria-label="Loading financial data" aria-busy="true">
    <div className="admin-financial-skeleton-header"/>
    <div className="admin-financial-skeleton-cards">
      {Array.from({ length: 4 }, (_, index) => <div key={index} className="admin-financial-skeleton-card"/></div>}
    </div>
    <div className="admin-financial-skeleton-table"/>
  </div>;
}

function EmptyState({ children }) {
  return <div className="admin-financial-empty">{children}</div>;
}

export default function AdminFinancialManagement() {
  const language = useLanguage();
  const t = (key, lang) => translate(key, lang);
  const [languageCode, setLanguageCode] = useState(language);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [filters, setFilters] = useState({});
  const [selectedTab, setSelectedTab] = useState('overview');

  useEffect(() => {
    const controller = new AbortController();
    async function loadData() {
      setLoading(true);
      setError('');
      try {
        const response = await apiClient.get('/api/bank-transfers', {
          signal: controller.signal,
        });
        setData(response.data?.data || []);
      } catch (requestError) {
        setError(requestError.message || 'Could not load financial data.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    loadData();
    return () => controller.abort();
  }, []);

  const currency = languageCode === 'am' ? 'ETB' : 'ETB';

  if (loading) return <DashboardSkeleton/>;

  if (error) return <div className="admin-financial-error" role="alert">
    <span className="lucide-x" size={24}/><span>{error}</span>
    <button onClick={() => setPage((p) => p + 1)}>Retry</button>
  </div>;

  const totalReceived = data?.reduce((sum, t) => t.status === 'completed' ? sum + t.amount : sum, 0) || 0;
  const totalTransferred = data?.reduce((sum, t) => sum + t.amount, 0) || 0;
  const totalPending = data?.filter(t => t.status === 'pending').reduce((sum, t) => sum + t.amount, 0) || 0;
  const totalSuccessful = data?.filter(t => t.status === 'completed').length || 0;
  const totalFailed = data?.filter(t => t.status === 'failed').length || 0;

  const cards = [
    { label: t('Total Received', languageCode), value: formatMoney(totalReceived, currency), icon: <TrendingUp size={16}/> },
    { label: t('Total Transferred', languageCode), value: formatMoney(totalTransferred, currency), icon: <Refresh size={16}/> },
    { label: t('Total Pending', languageCode), value: formatMoney(totalPending, currency), icon: <Hourglass size={16}/> },
    { label: t('Total Successful', languageCode), value: totalSuccessful, icon: <CheckCircle size={16}/> },
  ];

  return <section className="admin-financial-management">
    <header className="admin-financial-header">
      <h1>{t('Financial Management', languageCode)}</h1>
      <p>{t('Full financial visibility and management controls.', languageCode)}</p>
    </header>

    <section className="admin-financial-cards">
      {cards.map((card, index) => (
        <div key={index} className="admin-financial-card">
          <div className="admin-financial-card-label">{card.label}</div>
          <div className="admin-financial-card-value">{card.value}</div>
          <div className="admin-financial-card-icon">{card.icon}</div>
        </div>
      ))}
    </section>

    <section className="admin-financial-content">
      <div className="admin-financial-filters">
        <select onChange={(e) => setSelectedTab(e.target.value)} className="admin-financial-tab-select">
          <option value="overview">{t('Overview', languageCode)}</option>
          <option value="transactions">{t('Transactions', languageCode)}</option>
          <option value="transfers">{t('Transfers', languageCode)}</option>
          <option value="reports">{t('Reports', languageCode)}</option>
        </select>
      </div>

      {selectedTab === 'overview' && <OverviewSection data={data} currency={currency} languageCode={languageCode} t={t} />}
      {selectedTab === 'transactions' && <TransactionsSection apiClient={apiClient} languageCode={languageCode} t={t} onPageChange={setPage} onPageSize={setPageSize} />}
      {selectedTab === 'transfers' && <TransfersSection data={data} currency={currency} languageCode={languageCode} t={t} />}
      {selectedTab === 'reports' && <ReportsSection apiClient={apiClient} languageCode={languageCode} t={t} />}
    </section>
  </section>;
}

function OverviewSection({ data, currency, languageCode, t }) {
  const totalReceived = data?.reduce((sum, t) => t.status === 'completed' ? sum + t.amount : sum, 0) || 0;
  const totalTransferred = data?.reduce((sum, t) => sum + t.amount, 0) || 0;
  const totalPending = data?.filter(t => t.status === 'pending').reduce((sum, t) => sum + t.amount, 0) || 0;
  const totalSuccessful = data?.filter(t => t.status === 'completed').length || 0;
  const totalFailed = data?.filter(t => t.status === 'failed').length || 0;

  const monthlySummary = data?.reduce((acc, t) => {
    const month = t.created_at ? t.created_at.slice(0, 7) : 'unknown';
    acc[month] = (acc[month] || 0) + t.amount;
    return acc;
  }, {}) || {};

  const yearlySummary = data?.reduce((acc, t) => {
    const year = t.created_at ? t.created_at.slice(0, 4) : 'unknown';
    acc[year] = (acc[year] || 0) + t.amount;
    return acc;
  }, {}) || {};

  return (
    <div className="admin-financial-overview">
      <div className="admin-financial-stats-row">
        <div className="admin-financial-stat">
          <strong>{formatMoney(totalReceived, currency)}</strong>
          <span>{t('Total Received', languageCode)}</span>
        </div>
        <div className="admin-financial-stat">
          <strong>{formatMoney(totalTransferred, currency)}</strong>
          <span>{t('Total Transferred', languageCode)}</span>
        </div>
      </div>

      <div className="admin-financial-stats-row">
        <div className="admin-financial-stat">
          <strong>{formatMoney(totalPending, currency)}</strong>
          <span>{t('Total Pending', languageCode)}</span>
        </div>
        <div className="admin-financial-stat">
          <strong>{totalSuccessful}</strong>
          <span>{t('Total Successful', languageCode)}</span>
        </div>
      </div>

      <div className="admin-financial-stats-row">
        <div className="admin-financial-stat">
          <strong>{totalFailed}</strong>
          <span>{t('Total Failed', languageCode)}</span>
        </div>
        <div className="admin-financial-stat">
          <strong>{data?.length || 0}</strong>
          <span>{t('Total Transactions', languageCode)}</span>
        </div>
      </div>

      {Object.keys(monthlySummary).length > 0 && (
        <div className="admin-financial-monthly-summary">
          <h3>{t('Monthly Summary', languageCode)}</h3>
          <ul>
            {Object.entries(monthlySummary).slice(0, 12).map(([month, amount]) => (
              <li key={month}>
                <span>{month}</span>
                <span>{formatMoney(amount, currency)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {Object.keys(yearlySummary).length > 0 && (
        <div className="admin-financial-yearly-summary">
          <h3>{t('Yearly Summary', languageCode)}</h3>
          <ul>
            {Object.entries(yearlySummary).slice(0, 5).map(([year, amount]) => (
              <li key={year}>
                <span>{year}</span>
                <span>{formatMoney(amount, currency)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function TransfersSection({ data, currency, languageCode, t }) {
  const completedTransfers = data?.filter(t => t.status === 'completed') || [];
  const pendingTransfers = data?.filter(t => t.status === 'pending') || [];
  const failedTransfers = data?.filter(t => t.status === 'failed') || [];

  return (
    <div className="admin-financial-transfers">
      <h3>{t('Transfer History', languageCode)}</h3>

      <div className="admin-financial-transfer-statuses">
        <div className="admin-financial-transfer-status completed">
          <span>{t('Completed', languageCode)}</span>
          <strong>{completedTransfers.length}</strong>
        </div>
        <div className="admin-financial-transfer-status pending">
          <span>{t('Pending', languageCode)}</span>
          <strong>{pendingTransfers.length}</strong>
        </div>
        <div className="admin-financial-transfer-status failed">
          <span>{t('Failed', languageCode)}</span>
          <strong>{failedTransfers.length}</strong>
        </div>
      </div>

      {completedTransfers.length > 0 && (
        <div className="admin-financial-transfer-table">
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
              {completedTransfers.slice(0, 10).map((t) => (
                <tr key={t.id}>
                  <td>{t.date ? t.date.slice(0, 10) : '-'}</td>
                  <td>{t.from_account}</td>
                  <td>{t.to_account}</td>
                  <td>{formatMoney(t.amount, currency)}</td>
                  <td><span className="status-badge status-completed">{t('Completed', languageCode)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pendingTransfers.length > 0 && (
        <div className="admin-financial-pending-transfers">
          <p>{t('Pending transfers awaiting approval', languageCode)}</p>
          {pendingTransfers.slice(0, 5).map((t) => (
            <div key={t.id} className="admin-financial-pending-transfer">
              <span>{t.from_account} → {t.to_account}</span>
              <span>{formatMoney(t.amount, currency)}</span>
              <span>{t.status}</span>
            </div>
          ))}
        </div>
      )}

      {failedTransfers.length > 0 && (
        <div className="admin-financial-failed-transfers">
          <p>{t('Failed transfers', languageCode)}</p>
          {failedTransfers.slice(0, 5).map((t) => (
            <div key={t.id} className="admin-financial-failed-transfer">
              <span>{t.from_account} → {t.to_account}</span>
              <span>{formatMoney(t.amount, currency)}</span>
              <span>{t.status}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ReportsSection({ apiClient, languageCode, t }) {
  const [reportsData, setReportsData] = useState(null);
  const [loadingReports, setLoadingReports] = useState(true);
  const [errorReports, setErrorReports] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    async function loadReports() {
      setLoadingReports(true);
      setErrorReports('');
      try {
        const response = await apiClient.get('/api/admin/payments/report', {
          params: { dateFrom: new Date().getFullYear() - 12, dateTo: new Date().getFullYear() },
          signal: controller.signal,
        });
        setReportsData(response.data?.data);
      } catch (requestError) {
        setErrorReports(requestError.message || 'Could not load reports.');
      } finally {
        if (!controller.signal.aborted) setLoadingReports(false);
      }
    }
    loadReports();
    return () => controller.abort();
  }, []);

  if (loadingReports) return <p>{t('Loading reports', languageCode)}</p>;
  if (errorReports) return <p>{t('Could not load reports', languageCode)}</p>;

  return (
    <div className="admin-financial-reports">
      <h3>{t('Financial Reports', languageCode)}</h3>
      {reportsData && (
        <div className="admin-financial-report-data">
          <p>{t('Total Received: ', languageCode)}{formatMoney(reportsData.totalReceived || 0, currency)}</p>
          <p>{t('Total Transferred: ', languageCode)}{formatMoney(reportsData.totalTransferred || 0, currency)}</p>
          <p>{t('Total Customer Payments: ', languageCode)}{reportsData.totalCustomerPayments || 0}</p>
          <p>{t('Total Provider Payments: ', languageCode)}{reportsData.totalProviderPayments || 0}</p>
        </div>
      )}
    </div>
  );
}