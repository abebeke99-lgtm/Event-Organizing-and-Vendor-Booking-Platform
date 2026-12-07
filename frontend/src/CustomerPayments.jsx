import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  CreditCard,
  Download,
  Eye,
  FileText,
  Plus,
  Printer,
  RefreshCw,
  Search,
  WalletCards,
  X,
} from 'lucide-react';
import './customerPayments.css';

const PAGE_SIZE = 8;
const INITIAL_FILTERS = Object.freeze({
  status: 'all',
  method: '',
  dateFrom: '',
  dateTo: '',
  search: '',
});

function getErrorMessage(error) {
  return error?.response?.data?.error || error?.message || 'Payments could not be loaded.';
}

function displayStatus(status) {
  const normalized = String(status || '').toLowerCase();
  if (['paid'].includes(normalized)) return 'Paid';
  if (['pending', 'authorized', 'refund_pending'].includes(normalized)) return 'Pending';
  if (['partially_refunded', 'refunded'].includes(normalized)) return 'Refunded';
  return 'Failed';
}

function formatDate(value, dateOnly = false) {
  if (!value) return '—';
  const date = new Date(String(value).replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat(undefined, dateOnly
    ? { dateStyle: 'medium' }
    : { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function formatPaymentMoney(amount, currency) {
  const code = typeof currency === 'string' && /^[A-Za-z]{3}$/.test(currency.trim())
    ? currency.trim().toUpperCase()
    : 'ETB';
  const value = Number(amount);
  const safe = Number.isFinite(value) ? value : 0;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    }).format(safe);
  } catch {
    return `${safe.toLocaleString()} ${code}`;
  }
}

function makeSearchParams(filters, page = 1, limit = PAGE_SIZE) {
  const params = new URLSearchParams({ page: String(page), limit: String(limit) });
  for (const [key, value] of Object.entries(filters)) {
    if (value && !(key === 'status' && value === 'all')) params.set(key, value);
  }
  return params;
}

function csvCell(value) {
  return `"${String(value ?? '').replaceAll('"', '""')}"`;
}

function downloadCsv(rows) {
  const headers = ['Transaction ID', 'Date', 'Booking reference', 'Event', 'Method', 'Amount', 'Currency', 'Status'];
  const lines = [
    headers.map(csvCell).join(','),
    ...rows.map((payment) => [
      payment.reference,
      payment.date,
      payment.bookingReference,
      payment.event,
      payment.method,
      payment.amount,
      payment.currency,
      displayStatus(payment.status),
    ].map(csvCell).join(',')),
  ];
  const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'eventhub-payment-history.csv';
  link.click();
  URL.revokeObjectURL(url);
}

function StatCard({ icon: Icon, label, value, tone }) {
  return <article className={`customer-payment-stat ${tone}`}>
    <span className="customer-payment-stat-icon"><Icon size={20}/></span>
    <div><strong>{value}</strong><span>{label}</span></div>
    <span className="customer-payment-sparkline" aria-hidden="true"/>
  </article>;
}

function PaymentStatus({ status }) {
  const label = displayStatus(status);
  return <span className={`customer-payment-status ${label.toLowerCase()}`}>{label}</span>;
}

function PaymentSkeleton() {
  return <div className="customer-payment-skeletons" role="status" aria-label="Loading payments">
    <div className="customer-payment-skeleton-stat-row">{[1, 2, 3, 4].map((item) => <span key={item}/>)}</div>
    <span className="customer-payment-skeleton-block"/>
    <span className="customer-payment-skeleton-block tall"/>
  </div>;
}

export default function CustomerPayments({ api }) {
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [page, setPage] = useState(1);
  const [summary, setSummary] = useState(null);
  const [payments, setPayments] = useState([]);
  const [refunds, setRefunds] = useState([]);
  const [providers, setProviders] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: PAGE_SIZE, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [payingBookingId, setPayingBookingId] = useState(null);
  const paymentRequestInProgress = useRef(false);
  const [receipt, setReceipt] = useState(null);
  const [receiptLoadingId, setReceiptLoadingId] = useState(null);
  const [refundForm, setRefundForm] = useState(null);
  const [refundSubmitting, setRefundSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const queryString = useMemo(() => makeSearchParams(filters, page).toString(), [filters, page]);

  const loadPayments = useCallback(async (signal) => {
    const [listResponse, summaryResponse, providerResponse, refundResponse] = await Promise.all([
      api(`/customer/payments?${queryString}`, { signal }),
      api('/customer/payments/summary', { signal }),
      api('/customer/payment-providers', { signal }),
      api('/customer/refunds', { signal }),
    ]);
    setPayments(Array.isArray(listResponse?.data) ? listResponse.data : []);
    setPagination(listResponse?.pagination || { page: 1, limit: PAGE_SIZE, total: 0, totalPages: 1 });
    setSummary(summaryResponse?.data || null);
    setProviders(Array.isArray(providerResponse?.data) ? providerResponse.data : []);
    setRefunds(Array.isArray(refundResponse?.data) ? refundResponse.data : []);
  }, [api, queryString]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setError('');
    loadPayments(controller.signal)
      .catch((issue) => {
        if (issue?.name !== 'AbortError' && active) setError(getErrorMessage(issue));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [loadPayments, reloadKey]);

  function updateFilter(key, value) {
    setFilters((current) => ({ ...current, [key]: value }));
    setPage(1);
    setNotice('');
  }

  async function payBooking(booking) {
    if (paymentRequestInProgress.current) return;
    if (booking.checkoutUrl) {
      window.location.assign(booking.checkoutUrl);
      return;
    }
    const provider = providers[0];
    if (!provider) {
      setError('Online payments are not configured. Contact EventHub support for assistance.');
      return;
    }
    if (!globalThis.crypto?.randomUUID) {
      setError('Secure payment initialization is unavailable in this browser.');
      return;
    }
    paymentRequestInProgress.current = true;
    setPayingBookingId(booking.bookingId);
    setError('');
    setNotice('');
    try {
      const response = await api(`/customer/payments/${booking.bookingId}/pay`, {
        method: 'POST',
        body: JSON.stringify({ provider: provider.id, idempotencyKey: globalThis.crypto.randomUUID() }),
      });
      if (response?.data?.checkoutUrl) {
        window.location.assign(response.data.checkoutUrl);
        return;
      }
      setNotice('Payment is being prepared. Refresh the page shortly to check its status.');
      setReloadKey((current) => current + 1);
    } catch (issue) {
      setError(getErrorMessage(issue));
    } finally {
      paymentRequestInProgress.current = false;
      setPayingBookingId(null);
    }
  }

  async function openReceipt(payment) {
    setReceiptLoadingId(payment.id);
    setError('');
    try {
      const response = await api(`/customer/payments/${payment.id}/receipt`);
      setReceipt(response?.data?.receipt || null);
      if (!response?.data?.receipt) setError('Receipt details were not returned by the server.');
    } catch (issue) {
      setError(getErrorMessage(issue));
    } finally {
      setReceiptLoadingId(null);
    }
  }

  async function verifyPayment(payment) {
    setError('');
    setNotice('');
    try {
      const response = await api(`/customer/payments/${payment.id}/verify`, { method: 'POST' });
      if (response?.data?.status === 'paid') {
        setNotice('Payment confirmed.');
      } else {
        setNotice('Payment is still awaiting confirmation from the provider.');
      }
      setReloadKey((current) => current + 1);
    } catch (issue) {
      setError(getErrorMessage(issue));
    }
  }

  async function submitRefund(event) {
    event.preventDefault();
    if (!refundForm || refundSubmitting) return;
    if (!globalThis.crypto?.randomUUID) {
      setError('Secure refund submission is unavailable in this browser.');
      return;
    }
    setRefundSubmitting(true);
    setError('');
    try {
      await api(`/customer/payments/${refundForm.payment.id}/refunds`, {
        method: 'POST',
        body: JSON.stringify({
          amount: Number(refundForm.amount),
          reason: refundForm.reason,
          idempotencyKey: globalThis.crypto.randomUUID(),
        }),
      });
      setRefundForm(null);
      setNotice('Refund request submitted.');
      setReloadKey((current) => current + 1);
    } catch (issue) {
      setError(getErrorMessage(issue));
    } finally {
      setRefundSubmitting(false);
    }
  }

  async function exportPayments() {
    if (exporting) return;
    setExporting(true);
    setError('');
    try {
      const firstResponse = await api(`/customer/payments?${makeSearchParams(filters, 1, 100)}`);
      const allRows = Array.isArray(firstResponse?.data) ? [...firstResponse.data] : [];
      const totalPages = Number(firstResponse?.pagination?.totalPages) || 1;
      for (let currentPage = 2; currentPage <= totalPages; currentPage += 1) {
        const nextResponse = await api(`/customer/payments?${makeSearchParams(filters, currentPage, 100)}`);
        if (Array.isArray(nextResponse?.data)) allRows.push(...nextResponse.data);
      }
      downloadCsv(allRows);
      setNotice(`${allRows.length} payment records exported.`);
    } catch (issue) {
      setError(getErrorMessage(issue));
    } finally {
      setExporting(false);
    }
  }

  const currency = summary?.currency || 'ETB';
  const methodOptions = [...new Set([
    ...providers.map((provider) => provider.name),
    ...payments.map((payment) => payment.method).filter((method) => method && method !== '—'),
  ])];
  const pendingPayments = Array.isArray(summary?.pendingPayments) ? summary.pendingPayments : [];

  return <section className="customer-payments-page">
    <header className="customer-payments-hero">
      <div>
        <span className="customer-payments-hero-kicker">FINANCIAL OVERVIEW</span>
        <h1>Payments</h1>
        <p>View your payment history and manage pending payments.</p>
      </div>
      <CreditCard className="customer-payments-hero-icon" size={76} aria-hidden="true"/>
    </header>

    {notice && <div className="customer-payments-notice" role="status"><CheckCircle2 size={17}/>{notice}<button type="button" aria-label="Dismiss notification" onClick={() => setNotice('')}><X size={15}/></button></div>}
    {error && <div className="customer-payments-error" role="alert">{error}<button type="button" onClick={() => setReloadKey((current) => current + 1)}>Retry</button></div>}

    {loading && !summary ? <PaymentSkeleton/> : <>
      <div className="customer-payment-stat-grid">
        <StatCard icon={CreditCard} label="Total Paid" value={formatPaymentMoney(summary?.totalPaid || 0, currency)} tone="blue"/>
        <StatCard icon={Clock3} label="Pending Amount" value={formatPaymentMoney(summary?.pendingAmount || 0, currency)} tone="orange"/>
        <StatCard icon={RefreshCw} label="Refunded" value={formatPaymentMoney(summary?.refunded || 0, currency)} tone="green"/>
        <StatCard icon={CalendarDays} label="Next Due Date" value={formatDate(summary?.nextDueDate, true)} tone="purple"/>
      </div>

      <div className="customer-payments-layout">
        <div className="customer-payments-main">
          <section className="customer-payments-panel customer-pending-panel">
            <div className="customer-payments-panel-heading">
              <h2><Clock3 size={19}/>Pending Payments</h2>
              <span>{pendingPayments.length} due</span>
            </div>
            {loading ? <div className="customer-payment-inline-skeleton" aria-label="Loading pending payments"/> :
              pendingPayments.length ? <div className="customer-pending-list">{pendingPayments.map((booking) => (
                <article className="customer-pending-item" key={booking.bookingId}>
                  <span className="customer-pending-icon"><CalendarDays size={18}/></span>
                  <div className="customer-pending-description">
                    <strong>{booking.event}</strong>
                    <span>{booking.service} · {booking.provider}</span>
                    <small><CalendarDays size={13}/> Due {formatDate(booking.dueDate, true)}</small>
                  </div>
                  <div className="customer-pending-amount">
                    <strong>{formatPaymentMoney(booking.amount, booking.currency || currency)}</strong>
                    <small>{booking.reference}</small>
                  </div>
                  <div className="customer-pending-action">
                    <button className="customer-pay-button" type="button" disabled={payingBookingId === booking.bookingId || (!booking.checkoutUrl && !booking.canPay) || !providers.length}
                      onClick={() => payBooking(booking)}>
                      <CreditCard size={16}/>{payingBookingId === booking.bookingId ? 'Starting…' : booking.checkoutUrl ? 'Continue Payment' : booking.canPay ? 'Pay Now' : booking.amountPayable > 0 ? 'Unavailable' : 'Processing'}
                    </button>
                    {!providers.length && <small>Gateway unavailable</small>}
                  </div>
                </article>
              ))}</div> : <div className="customer-payments-empty"><CheckCircle2 size={25}/><strong>No pending payments</strong><span>Accepted bookings with a balance due will appear here.</span></div>}
          </section>

          <section className="customer-payments-panel customer-payment-history">
            <div className="customer-payments-panel-heading">
              <h2><RefreshCw size={19}/>Payment History</h2>
              <span>{pagination.total} transactions</span>
            </div>
            <div className="customer-payment-filters">
              <label className="customer-payment-search"><Search size={16}/><input aria-label="Search by transaction ID" placeholder="Search by Transaction ID..." value={filters.search} onChange={(event) => updateFilter('search', event.target.value)}/></label>
              <label><span className="sr-only">Payment status</span><select aria-label="Filter by status" value={filters.status} onChange={(event) => updateFilter('status', event.target.value)}><option value="all">All Status</option><option value="paid">Paid</option><option value="pending">Pending</option><option value="failed">Failed</option><option value="refunded">Refunded</option></select></label>
              <label><span className="sr-only">Payment method</span><select aria-label="Filter by method" value={filters.method} onChange={(event) => updateFilter('method', event.target.value)}><option value="">All Methods</option>{methodOptions.map((method) => <option value={method} key={method}>{method}</option>)}</select></label>
              <label className="customer-payment-date"><span className="sr-only">Date from</span><input aria-label="Date from" type="date" value={filters.dateFrom} onChange={(event) => updateFilter('dateFrom', event.target.value)}/><span>to</span><input aria-label="Date to" type="date" value={filters.dateTo} onChange={(event) => updateFilter('dateTo', event.target.value)}/></label>
              <button className="customer-payment-export" type="button" disabled={exporting} onClick={exportPayments}><Download size={15}/>{exporting ? 'Exporting…' : 'Export CSV'}</button>
            </div>
            {loading ? <PaymentSkeleton/> : error && payments.length === 0 ? <div className="customer-payments-empty"><FileText size={24}/><strong>Payments could not be loaded</strong><button type="button" onClick={() => setReloadKey((current) => current + 1)}>Retry</button></div> :
              payments.length ? <>
                <div className="customer-payment-table-wrap"><table className="customer-payment-table">
                  <thead><tr><th>Transaction ID</th><th>Date</th><th>Booking/Event</th><th>Method</th><th>Amount</th><th>Status</th><th>Receipt</th></tr></thead>
                  <tbody>{payments.map((payment) => <tr key={payment.id}>
                    <td data-label="Transaction ID"><strong>{payment.reference}</strong></td>
                    <td data-label="Date">{formatDate(payment.date)}</td>
                    <td data-label="Booking/Event"><strong>{payment.event}</strong><small>{payment.bookingReference} · {payment.service}</small></td>
                    <td data-label="Method"><span className="customer-payment-method"><WalletCards size={14}/>{payment.method}</span></td>
                    <td data-label="Amount"><strong>{formatPaymentMoney(payment.amount, payment.currency)}</strong></td>
                    <td data-label="Status"><PaymentStatus status={payment.status}/></td>
                    <td data-label="Receipt"><div className="customer-payment-row-actions">
                      {['paid', 'partially_refunded', 'refunded'].includes(String(payment.status).toLowerCase()) &&
                        <button className="customer-payment-receipt-button" type="button" disabled={receiptLoadingId === payment.id} onClick={() => openReceipt(payment)}><Eye size={14}/>{receiptLoadingId === payment.id ? 'Loading…' : 'View Receipt'}</button>}
                      {['paid', 'partially_refunded'].includes(String(payment.status).toLowerCase()) &&
                        <button className="customer-payment-refund-button" type="button" onClick={() => setRefundForm({ payment, amount: String(payment.amount), reason: '' })}>Request refund</button>}
                      {['pending', 'authorized'].includes(String(payment.status).toLowerCase()) &&
                        <button className="customer-payment-receipt-button" type="button" onClick={() => verifyPayment(payment)}>Verify status</button>}
                      {!['paid', 'partially_refunded', 'refunded', 'pending', 'authorized'].includes(String(payment.status).toLowerCase()) &&
                        <span className="customer-payment-unavailable">—</span>}
                    </div></td>
                  </tr>)}</tbody>
                </table></div>
                <div className="customer-payment-mobile-list">{payments.map((payment) => <article className="customer-payment-mobile-card" key={payment.id}>
                  <div><strong>{payment.reference}</strong><PaymentStatus status={payment.status}/></div>
                  <p>{payment.event} · {payment.service}</p><small>{formatDate(payment.date)} · {payment.method}</small>
                  <strong>{formatPaymentMoney(payment.amount, payment.currency)}</strong>
                  {['paid', 'partially_refunded', 'refunded'].includes(String(payment.status).toLowerCase()) && <button className="customer-payment-receipt-button" type="button" onClick={() => openReceipt(payment)}><Eye size={14}/>View Receipt</button>}
                  {['paid', 'partially_refunded'].includes(String(payment.status).toLowerCase()) && <button className="customer-payment-refund-button" type="button" onClick={() => setRefundForm({ payment, amount: String(payment.amount), reason: '' })}>Request refund</button>}
                </article>)}</div>
              </> : <div className="customer-payments-empty"><FileText size={24}/><strong>No payment history yet</strong><span>Completed transactions will appear here.</span></div>}
            <div className="customer-payment-pagination">
              <span>Showing {pagination.total ? (page - 1) * PAGE_SIZE + 1 : 0}–{Math.min(page * PAGE_SIZE, pagination.total)} of {pagination.total} payments</span>
              <div><button type="button" aria-label="Previous page" disabled={page <= 1 || loading} onClick={() => setPage((current) => current - 1)}><ChevronLeft size={17}/></button>
                <span>{page} / {pagination.totalPages || 1}</span>
                <button type="button" aria-label="Next page" disabled={page >= (pagination.totalPages || 1) || loading} onClick={() => setPage((current) => current + 1)}><ChevronRight size={17}/></button></div>
            </div>
          </section>
        </div>

        <aside className="customer-payments-side">
          <section className="customer-payments-panel customer-payment-methods">
            <div className="customer-payments-panel-heading"><h2><CreditCard size={19}/>Payment Methods</h2></div>
            <div className="customer-payment-method-state">
              <span><CreditCard size={32}/><Plus size={19}/></span>
              {summary?.paymentMethodsConfigured
                ? <><strong>Manage methods with your provider</strong><p>Payment methods are managed securely by your configured gateway during checkout.</p></>
                : <><strong>No Payment Methods Saved</strong><p>Saved payment methods are not configured for the current payment gateway.</p></>}
            </div>
          </section>
          {receipt && <section className="customer-payments-panel customer-payment-receipt" aria-label="Receipt or invoice">
            <div className="customer-payment-receipt-heading"><h2>Receipt / Invoice</h2><button type="button" aria-label="Close receipt" onClick={() => setReceipt(null)}><X size={18}/></button></div>
            <div className="customer-payment-receipt-content">
              <div className="customer-payment-receipt-brand"><span><CreditCard size={21}/></span><strong>EventHub<small>Plan. Book. Celebrate.</small></strong></div>
              <h3>Payment Receipt</h3>
              <dl>
                <div><dt>Receipt No.</dt><dd>{receipt.receiptNumber}</dd></div>
                <div><dt>Transaction ID</dt><dd>{receipt.transactionId}</dd></div>
                <div><dt>Date</dt><dd>{formatDate(receipt.date)}</dd></div>
                <div><dt>Booking</dt><dd>{receipt.bookingReference}</dd></div>
                <div><dt>Event</dt><dd>{receipt.event}</dd></div>
                <div><dt>Amount</dt><dd>{formatCustomerMoney(receipt.amount, receipt.currency)}</dd></div>
                <div><dt>Status</dt><dd><PaymentStatus status={receipt.status}/></dd></div>
              </dl>
              <p className="customer-payment-receipt-thanks"><CheckCircle2 size={19}/>Thank you for your payment.</p>
              <div className="customer-payment-receipt-actions">
                <button className="customer-payment-export" type="button" onClick={() => window.print()}><ArrowDownToLine size={15}/>Download PDF</button>
                <button className="customer-pay-button" type="button" onClick={() => window.print()}><Printer size={15}/>Print</button>
              </div>
            </div>
          </section>}
        </aside>
      </div>
      {refunds.length > 0 && <section className="customer-payments-panel customer-refund-history">
        <div className="customer-payments-panel-heading"><h2><RefreshCw size={19}/>Refund History</h2></div>
        <div className="customer-refund-list">{refunds.map((refund) => <article key={refund.id}>
          <div><strong>{refund.reference || `Payment #${refund.paymentId}`}</strong><small>{refund.reason} · {formatDate(refund.createdAt)}</small></div>
          <strong>{formatPaymentMoney(refund.amount, refund.currency)}</strong>
          <PaymentStatus status={refund.status === 'succeeded' ? 'refunded' : refund.status === 'pending' || refund.status === 'processing' ? 'pending' : 'failed'}/>
        </article>)}</div>
      </section>}
      {refundForm && <div className="customer-payment-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && !refundSubmitting && setRefundForm(null)}>
        <form className="customer-payment-refund-modal" onSubmit={submitRefund}>
          <div className="customer-payment-refund-modal-heading"><h2>Request a refund</h2><button type="button" aria-label="Close refund request" onClick={() => setRefundForm(null)}><X size={18}/></button></div>
          <p>{refundForm.payment.reference} · {formatPaymentMoney(refundForm.payment.amount, refundForm.payment.currency)}</p>
          <label>Amount<input type="number" min="0.01" max={refundForm.payment.amount} step="0.01" required value={refundForm.amount} onChange={(event) => setRefundForm((current) => ({ ...current, amount: event.target.value }))}/></label>
          <label>Reason<textarea minLength="5" maxLength="500" required value={refundForm.reason} onChange={(event) => setRefundForm((current) => ({ ...current, reason: event.target.value }))}/></label>
          <div><button className="customer-payment-export" type="button" disabled={refundSubmitting} onClick={() => setRefundForm(null)}>Cancel</button><button className="customer-pay-button" type="submit" disabled={refundSubmitting}>{refundSubmitting ? 'Submitting…' : 'Submit request'}</button></div>
        </form>
      </div>}
    </>}
  </section>;
}
