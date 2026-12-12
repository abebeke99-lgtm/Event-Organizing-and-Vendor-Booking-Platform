import { Router } from 'express';
import { normalizeDatabaseAdapter } from '../db.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requirePermission } from '../middleware/rbac.js';

export function createAdminFinancialManagementRouter({ database: databaseInput }) {
  const database = normalizeDatabaseAdapter(databaseInput);
  if (!database || typeof database.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }
  const router = Router();

  router.get('/financial/overview', requirePermission('payments.reports'), asyncHandler(async (_req, res) => {
    const [paymentTotals, paymentStatuses, transferTotals, monthly, yearly] = await Promise.all([
      database.query(
        `SELECT UPPER(COALESCE(NULLIF(BTRIM(p.currency), ''), 'ETB')) AS currency,
                COUNT(*)::int AS payment_count,
                COUNT(*) FILTER (WHERE b.vendor_id IS NULL AND po.vendor_id IS NULL)::int AS customer_payment_count,
                COUNT(*) FILTER (WHERE b.vendor_id IS NOT NULL OR po.vendor_id IS NOT NULL)::int AS provider_payment_count,
                COUNT(*) FILTER (WHERE p.status IN ('paid', 'partially_refunded', 'refunded'))::int AS successful_count,
                COUNT(*) FILTER (WHERE p.status IN ('pending', 'authorized', 'refund_pending'))::int AS pending_count,
                COUNT(*) FILTER (WHERE p.status IN ('failed', 'cancelled'))::int AS failed_count,
                COALESCE(SUM(p.amount) FILTER (WHERE p.status IN ('paid', 'partially_refunded', 'refunded')), 0) AS received
         FROM payments p
         LEFT JOIN bookings b ON b.id = p.booking_id
         LEFT JOIN product_orders po ON po.id = p.order_id
         GROUP BY UPPER(COALESCE(NULLIF(BTRIM(p.currency), ''), 'ETB')) ORDER BY currency`,
      ),
      database.query(
        `SELECT p.status, COUNT(*)::int AS count,
                UPPER(COALESCE(NULLIF(BTRIM(p.currency), ''), 'ETB')) AS currency,
                COALESCE(SUM(p.amount), 0) AS amount
         FROM payments p GROUP BY p.status, UPPER(COALESCE(NULLIF(BTRIM(p.currency), ''), 'ETB'))
         ORDER BY p.status, currency`,
      ),
      database.query(
        `SELECT currency, status, COUNT(*)::int AS count, COALESCE(SUM(amount), 0) AS amount
         FROM bank_transfers GROUP BY currency, status ORDER BY currency, status`,
      ),
      database.query(
        `SELECT DATE_TRUNC('month', created_at)::date AS period,
                UPPER(COALESCE(NULLIF(BTRIM(currency), ''), 'ETB')) AS currency,
                COUNT(*)::int AS count, COALESCE(SUM(amount), 0) AS amount
         FROM payments
         WHERE created_at >= DATE_TRUNC('month', CURRENT_DATE) - INTERVAL '11 months'
           AND status IN ('paid', 'partially_refunded', 'refunded')
         GROUP BY period, currency ORDER BY period, currency`,
      ),
      database.query(
        `SELECT DATE_TRUNC('year', created_at)::date AS period,
                UPPER(COALESCE(NULLIF(BTRIM(currency), ''), 'ETB')) AS currency,
                COUNT(*)::int AS count, COALESCE(SUM(amount), 0) AS amount
         FROM payments
         WHERE created_at >= DATE_TRUNC('year', CURRENT_DATE) - INTERVAL '4 years'
           AND status IN ('paid', 'partially_refunded', 'refunded')
         GROUP BY period, currency ORDER BY period, currency`,
      ),
    ]);
    return res.json({
      data: {
        paymentsByCurrency: paymentTotals.rows,
        paymentStatuses: paymentStatuses.rows,
        transferTotals: transferTotals.rows,
        monthly: monthly.rows,
        yearly: yearly.rows,
      },
    });
  }));

  return router;
}
