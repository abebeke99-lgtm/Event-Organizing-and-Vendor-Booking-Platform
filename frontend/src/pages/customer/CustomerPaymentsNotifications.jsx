import { useEffect, useState } from 'react';
import { useLanguage } from '../../language.js';
import { translate } from '../../App.jsx';
import apiClient from '../../api/axios.js';
import { CreditCard, Download, Shield, Clock, Bell, Trash, CheckCircle, XCircle } from 'lucide-react';
import './CustomerPaymentsNotifications.css';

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
  return <div className="customer-payments-skeleton" aria-label="Loading payment data" aria-busy="true">
    <div className="customer-payments-skeleton-header"/>
    <div className="customer-payments-skeleton-stats">
      {Array.from({ length: 4 }, (_, index) => <div key={index} className="customer-payments-skeleton-stat"/></div>}
    </div>
    <div className="customer-payments-skeleton-table"/>
  </div>;
}

function EmptyState({ children }) {
  return <div className="customer-payments-empty">{children}</div>;
}

export default function CustomerPaymentsNotifications({ user }) {
  const language = useLanguage();
  const t = (key, lang) => translate(key, lang);
  const [languageCode, setLanguageCode] = useState(language);
  const [payments, setPayments] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedPayment, setSelectedPayment] = useState(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [filterStatus, setFilterStatus] = useState('all');
  const [filterMethod, setFilterMethod] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    async function loadData() {
      setLoading(true);
      setError('');
      try {
        const [paymentsResp, notificationsResp] = await Promise.all([
          apiClient.get('/api/customer/payments', {
            params: { status: filterStatus, page, limit: pageSize },
            signal: controller.signal,
          }),
          apiClient.get('/api/customer/notifications', {
            signal: controller.signal,
          }),
        ]);
        setPayments(paymentsResp.data?.data?.rows || []);
        setNotifications(notificationsResp.data?.data || []);
      } catch (requestError) {
        setError(requestError.message || 'Could not load payment data.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    loadData();
    return () => controller.abort();
  }, [page, pageSize, filterStatus]);

  const currency = languageCode === 'am' ? 'ETB' : 'ETB';

  if (loading) return <DashboardSkeleton/>;

  if (error) return <div className="customer-payments-error" role="alert">
    <span className="lucide-x" size={24}/><span>{error}</span>
    <button>Retry</button>
  </div>;

  const totalPaid = payments.reduce((sum, p) => p.status === 'paid' ? sum + (p.amount || 0) : sum, 0);
  const totalPending = payments.filter(p => ['pending', 'authorized'].includes(p.status)).reduce((sum, p) => sum + (p.amount || 0), 0);
  const totalFailed = payments.filter(p => ['failed', 'cancelled'].includes(p.status)).reduce((sum, p) => sum + (p.amount || 0), 0);

  return <section className="customer-payments-notifications">
    <header className="customer-payments-header">
      <h1>{t('Payments & Financial Services', languageCode)}</h1>
      <p>{t('Send payments, view history, and manage notifications.', languageCode)}</p>
    </header>

    <section className="customer-payments-summary">
      <div className="customer-payments-stat">
        <strong>{formatMoney(totalPaid, currency)}</strong>
        <span>{t('Total Paid', languageCode)}</span>
      </div>
      <div className="customer-payments-stat">
        <strong>{formatMoney(totalPending, currency)}</strong>
        <span>{t('Pending', languageCode)}</span>
      </div>
      <div className="customer-payments-stat">
        <strong>{formatMoney(totalFailed, currency)}</strong>
        <span>{t('Failed', languageCode)}</span>
      </div>
      <div className="customer-payments-stat">
        <strong>{payments.length}</strong>
        <span>{t('Payment History', languageCode)}</span>
      </div>
    </section>

    <section className="customer-payments-filters">
      <select onChange={(e) => setFilterStatus(e.target.value)} className="customer-payments-filter-select">
        <option value="all">{t('All', languageCode)}</option>
        <option value="paid">{t('Paid', languageCode)}</option>
        <option value="pending">{t('Pending', languageCode)}</option>
        <option value="failed">{t('Failed', languageCode)}</option>
      </select>
      <select onChange={(e) => setFilterMethod(e.target.value)} className="customer-payments-filter-select">
        <option value="">{t('All Methods', languageCode)}</option>
        <option value="card">{t('Card', languageCode)}</option>
        <option value="bank">{t('Bank Transfer', languageCode)}</option>
      </select>
    </section>

    <section className="customer-payments-payments">
      <h3>{t('Payment History', languageCode)}</h3>

      {payments.length > 0 && (
        <div className="customer-payments-payments-table">
          <table>
            <thead>
              <tr>
                <th>{t('Date', languageCode)}</th>
                <th>{t('Reference', languageCode)}</th>
                <th>{t('Amount', languageCode)}</th>
                <th>{t('Method', languageCode)}</th>
                <th>{t('Status', languageCode)}</th>
                <th>{t('Action', languageCode)}</th>
              </tr>
            </thead>
            <tbody>
              {payments.slice(0, 10).map((p) => (
                <tr key={p.id}>
                  <td>{formatDate(p.created_at)}</td>
                  <td>{p.provider_reference || `PAY-${p.id}`}</td>
                  <td>{formatMoney(p.amount, currency)}</td>
                  <td>{p.payment_method || p.provider || '—'}</td>
                  <td>
                    <span className="status-badge">{((p.status || '').replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase()))}</span>
                  </td>
                  <td>
                    <button className="button secondary small" type="button">
                      {t('Receipt', languageCode)}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {payments.length === 0 && (
        <p>{t('No payments found.', languageCode)}</p>
      )}
    </section>

    <section className="customer-payments-notifications">
      <h3>{t('Notifications', languageCode)}</h3>

      {notifications.length > 0 && (
        <div className="customer-payments-notifications-list">
          {notifications.slice(0, 20).map((n) => (
            <div key={n.id} className="customer-payments-notification-item">
              <div className="customer-payments-notification-content">
                <strong>{n.title || n.type}</strong>
                <p>{n.message}</p>
                <small>{formatDate(n.createdAt)}</small>
              </div>
              {n.read ? null : (
                <button className="button tiny" type="button" onClick={() => {/* mark as read */}}>
                  {t('Mark as read', languageCode)}
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {notifications.length === 0 && (
        <p>{t('No notifications.', languageCode)}</p>
      )}
    </section>

    <section className="customer-payments-downloads">
      <h3>{t('Downloads', languageCode)}</h3>
      <div className="customer-payments-download-options">
        <button className="button secondary small" type="button">
          <Download size={16}/>{t('Download Receipt', languageCode)}
        </button>
        <button className="button secondary small" type="button">
          <Download size={16}/>{t('Download Transaction History', languageCode)}
        </button>
        <button className="button secondary small" type="button">
          <Download size={16}/>{t('Download Account Statement', languageCode)}
        </button>
      </div>
    </section>
  </section>;
}