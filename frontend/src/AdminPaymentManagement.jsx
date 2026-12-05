import AdminFinancialTransactions from './AdminFinancialTransactions.jsx';

export default function AdminPaymentManagement({
  mode = window.location.pathname === '/admin/refunds' ? 'refunds' : 'payments',
  dateFrom = '',
  dateTo = '',
  canManageRefunds = false,
  canExport = false,
}) {
  return (
    <AdminFinancialTransactions
      mode={mode}
      dateFrom={dateFrom}
      dateTo={dateTo}
      canManageRefunds={canManageRefunds}
      canExport={canExport}
    />
  );
}
