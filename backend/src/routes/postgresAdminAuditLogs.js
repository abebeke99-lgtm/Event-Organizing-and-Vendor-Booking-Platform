import { Router } from 'express';
import { z } from 'zod';
import { normalizeDatabaseAdapter } from '../db.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requirePermission } from '../middleware/rbac.js';
import { hasPermission } from '../lib/rbac.js';
import { sanitizeAuditDetails } from '../lib/security.js';
import { getRequestId } from '../lib/requestContext.js';

const listSchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(120).optional().default(''),
  actor: z.string().trim().max(120).optional().default(''),
  action: z.string().trim().max(120).optional().default(''),
  module: z.string().trim().max(80).optional().default(''),
  entityType: z.string().trim().max(80).optional().default(''),
  entityId: z.string().trim().max(80).optional().default(''),
  requestId: z.string().trim().max(64).optional().default(''),
  severity: z.enum(['info', 'warning', 'critical']).optional(),
  outcome: z.enum(['success', 'failure']).optional(),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  sortBy: z.enum(['created_at', 'action', 'actor_name', 'entity_type', 'module', 'severity']).default('created_at'),
  sortDirection: z.enum(['asc', 'desc']).default('desc'),
}).strict();
const exportSchema = listSchema.omit({ page: true, pageSize: true });
const baseQuery = `FROM audit_logs a
  LEFT JOIN users u ON u.id = a.actor_id
  LEFT JOIN LATERAL (
    SELECT STRING_AGG(DISTINCT r.name, ', ' ORDER BY r.name) AS actor_role
    FROM user_roles ur JOIN roles r ON r.id = ur.role_id
    WHERE ur.user_id = a.actor_id
  ) actor_roles ON TRUE`;
const selectFields = `SELECT a.id, a.actor_id, u.full_name AS actor_name, a.action,
  a.entity_type, a.entity_id, a.details, a.ip_address, a.request_id,
  a.user_agent, actor_roles.actor_role, a.outcome, a.severity, a.created_at,
  split_part(a.action, '.', 1) AS module`;
const sortColumns = {
  created_at: 'a.created_at',
  action: 'a.action',
  actor_name: 'u.full_name',
  entity_type: 'a.entity_type',
  severity: 'a.severity',
  module: "split_part(a.action, '.', 1)",
};

function escapeLike(value) {
  return String(value).replace(/[\\%_]/g, '\\$&');
}

function reportingTimezoneFromRows(rows) {
  const row = rows?.find(({ setting_key }) => setting_key === 'report_timezone');
  return row?.setting_value || 'Africa/Addis_Ababa';
}

async function getReportingTimezone(database) {
  try {
    const result = await database.query(
      "SELECT setting_key, setting_value FROM system_settings WHERE setting_key = 'report_timezone'",
    );
    return reportingTimezoneFromRows(result.rows);
  } catch {
    return 'Africa/Addis_Ababa';
  }
}

function validDate(value) {
  if (!value) return true;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function buildAuditFilters(filters, reportingTimezone = 'Africa/Addis_Ababa', actorId = null) {
  const clauses = [];
  const values = [];
  const add = (clause, value) => {
    values.push(value);
    clauses.push(clause.replace('$n', `$${values.length}`));
  };
  if (filters.q) {
    const term = `%${escapeLike(filters.q)}%`;
    values.push(term);
    const marker = `$${values.length}`;
    clauses.push(`(a.actor_id::text ILIKE ${marker} ESCAPE '\\' OR u.full_name ILIKE ${marker} ESCAPE '\\'
      OR a.action ILIKE ${marker} ESCAPE '\\' OR a.entity_type ILIKE ${marker} ESCAPE '\\'
      OR a.entity_id ILIKE ${marker} ESCAPE '\\' OR a.request_id ILIKE ${marker} ESCAPE '\\')`);
  }
  if (filters.actor) {
    if (filters.actor === 'mine' && actorId) {
      values.push(actorId);
      clauses.push(`a.actor_id = $${values.length}`);
    } else {
    values.push(filters.actor, `%${escapeLike(filters.actor)}%`);
    clauses.push(`(a.actor_id::text = $${values.length - 1} OR u.full_name ILIKE $${values.length} ESCAPE '\\')`);
    }
  }
  if (filters.action) add('a.action = $n', filters.action);
  if (filters.module) add(`split_part(a.action, '.', 1) = $n`, filters.module);
  if (filters.entityType) add('a.entity_type = $n', filters.entityType);
  if (filters.entityId) add('a.entity_id = $n', filters.entityId);
  if (filters.requestId) add('a.request_id = $n', filters.requestId);
  if (filters.severity) add('a.severity = $n', filters.severity);
  if (filters.outcome) add('a.outcome = $n', filters.outcome);
  if (filters.dateFrom) {
    values.push(filters.dateFrom, reportingTimezone);
    clauses.push(`a.created_at >= ($${values.length - 1}::date::timestamp AT TIME ZONE $${values.length})`);
  }
  if (filters.dateTo) {
    values.push(filters.dateTo, reportingTimezone);
    clauses.push(`a.created_at < (($${values.length - 1}::date + INTERVAL '1 day')::timestamp AT TIME ZONE $${values.length})`);
  }
  return { where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', values };
}

function mapAuditRow(row) {
  let details = row.details;
  if (typeof details === 'string') {
    try {
      details = JSON.parse(details);
    } catch {
      details = null;
    }
  }
  return {
    ...row,
    id: Number(row.id),
    actor_id: Number(row.actor_id),
    details: sanitizeAuditDetails(details),
  };
}

function csvCell(value) {
  const text = value === null || value === undefined
    ? ''
    : typeof value === 'object'
      ? JSON.stringify(value)
      : String(value);
  const safe = /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

function validateFilters(res, parsed) {
  if (!parsed.success) {
    res.status(400).json({ error: 'Audit log filters are invalid.' });
    return false;
  }
  const { dateFrom, dateTo } = parsed.data;
  if (!validDate(dateFrom) || !validDate(dateTo)) {
    res.status(400).json({ error: 'Audit log dates must be valid calendar dates.' });
    return false;
  }
  if (dateFrom && dateTo && dateFrom > dateTo) {
    res.status(400).json({ error: 'The start date must be on or before the end date.' });
    return false;
  }
  return true;
}

export function createPostgresAdminAuditLogRouter({ database }) {
  const normalizedDatabase = normalizeDatabaseAdapter(database);
  if (!normalizedDatabase || typeof normalizedDatabase.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }
  const router = Router();

  router.get('/audit-logs/options', requirePermission('audit_logs.view'), asyncHandler(async (req, res) => {
    const actions = await database.query('SELECT DISTINCT action FROM audit_logs ORDER BY action LIMIT 200');
    const modules = await database.query(
      "SELECT DISTINCT split_part(action, '.', 1) AS module FROM audit_logs ORDER BY module LIMIT 100",
    );
    res.json({
      data: {
        actions: actions.rows.map((row) => row.action),
        modules: modules.rows.map((row) => row.module),
        canExport: hasPermission(req.permissions, 'audit_logs.export'),
      },
    });
  }));

  router.get('/audit-logs/filters', requirePermission('audit_logs.view'), asyncHandler(async (_req, res) => {
    const [actions, modules, entityTypes, actors] = await Promise.all([
      database.query('SELECT DISTINCT action FROM audit_logs WHERE action IS NOT NULL ORDER BY action LIMIT 200'),
      database.query("SELECT DISTINCT split_part(action, '.', 1) AS module FROM audit_logs WHERE action IS NOT NULL ORDER BY module LIMIT 100"),
      database.query('SELECT DISTINCT entity_type FROM audit_logs WHERE entity_type IS NOT NULL ORDER BY entity_type LIMIT 100'),
      database.query(
        `SELECT DISTINCT u.id AS actor_id, u.full_name AS actor_name
         FROM audit_logs a JOIN users u ON u.id = a.actor_id
         WHERE u.full_name IS NOT NULL ORDER BY u.full_name LIMIT 200`,
      ),
    ]);
    res.json({
      data: {
        actions: actions.rows.map((row) => row.action),
        modules: modules.rows.map((row) => row.module),
        entityTypes: entityTypes.rows.map((row) => row.entity_type),
        actors: actors.rows.map((row) => ({ id: Number(row.actor_id), name: row.actor_name })),
      },
    });
  }));

  router.get('/audit-logs/summary', requirePermission('audit_logs.view'), asyncHandler(async (req, res) => {
    const parsed = z.object({
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    }).strict().safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Audit summary dates are invalid.' });
    if (parsed.data.from && parsed.data.to && parsed.data.from > parsed.data.to) {
      return res.status(400).json({ error: 'The start date must be on or before the end date.' });
    }
    const reportingTimezone = await getReportingTimezone(database);
    const values = [];
    const clauses = [];
    if (parsed.data.from) {
      values.push(parsed.data.from, reportingTimezone);
      clauses.push(`a.created_at >= ($${values.length - 1}::date::timestamp AT TIME ZONE $${values.length})`);
    }
    if (parsed.data.to) {
      values.push(parsed.data.to, reportingTimezone);
      clauses.push(`a.created_at < (($${values.length - 1}::date + INTERVAL '1 day')::timestamp AT TIME ZONE $${values.length})`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const result = await database.query(
      `SELECT
         COUNT(*)::integer AS total_events,
         COUNT(*) FILTER (WHERE a.outcome = 'failure' OR a.severity = 'critical')::integer AS failed_events,
         COUNT(*) FILTER (
           WHERE a.severity = 'critical'
              OR a.action ILIKE '%permission%'
              OR a.action ILIKE '%role%'
              OR a.action ILIKE '%password%'
              OR a.action ILIKE '%settings%'
              OR a.action ILIKE '%login%'
         )::integer AS security_events,
         COUNT(DISTINCT a.actor_id)::integer AS active_administrators
       FROM audit_logs a ${where}`,
      values,
    );
    res.json({ data: result.rows[0] });
  }));

  router.get('/audit-logs', requirePermission('audit_logs.view'), asyncHandler(async (req, res) => {
    const parsed = listSchema.safeParse(req.query);
    if (!validateFilters(res, parsed)) return;
    const filters = parsed.data;
    const reportingTimezone = await getReportingTimezone(database);
    const { where, values } = buildAuditFilters(filters, reportingTimezone, req.admin?.id);
    const count = await database.query(`SELECT COUNT(*) AS total ${baseQuery} ${where}`, values);
    const pageValues = [...values, filters.pageSize, (filters.page - 1) * filters.pageSize];
    const rows = await database.query(
      `${selectFields} ${baseQuery} ${where}
       ORDER BY ${sortColumns[filters.sortBy]} ${filters.sortDirection.toUpperCase()}, a.id DESC
       LIMIT $${pageValues.length - 1} OFFSET $${pageValues.length}`,
      pageValues,
    );
    res.json({
      data: rows.rows.map(mapAuditRow),
      pagination: {
        page: filters.page,
        pageSize: filters.pageSize,
        total: Number(count.rows[0].total),
      },
    });
  }));

  router.get(['/audit-logs/export', '/audit-logs/export.csv'], requirePermission('audit_logs.export'), asyncHandler(async (req, res) => {
    const parsed = exportSchema.safeParse(req.query);
    if (!validateFilters(res, parsed)) return;
    const reportingTimezone = await getReportingTimezone(database);
    const { where, values } = buildAuditFilters(parsed.data, reportingTimezone, req.admin?.id);
    const count = await database.query(`SELECT COUNT(*) AS total ${baseQuery} ${where}`, values);
    if (Number(count.rows[0].total) > 10000) {
      return res.status(413).json({
        error: 'More than 10,000 audit records match. Narrow the date range or filters before exporting.',
      });
    }
    const rows = await database.query(
      `${selectFields} ${baseQuery} ${where}
       ORDER BY ${sortColumns[parsed.data.sortBy]} ${parsed.data.sortDirection.toUpperCase()}, a.id DESC
       LIMIT 10000`,
      values,
    );
    const headers = [
      'id', 'actor_id', 'actor_name', 'actor_role', 'action', 'module', 'entity_type', 'entity_id',
      'outcome', 'severity', 'created_at', 'request_id', 'ip_address', 'details',
      'user_agent',
    ];
    const lines = [
      headers.map(csvCell).join(','),
      ...rows.rows.map((row) => {
        const record = mapAuditRow(row);
        return headers.map((header) => csvCell(record[header])).join(',');
      }),
    ];
    res.type('text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="audit-logs.csv"');
    const csv = `\uFEFF${lines.join('\r\n')}`;
    if (typeof database.inTransaction === 'function') {
      await database.inTransaction(async (transaction) => {
        await transaction.query(
          `INSERT INTO audit_logs
             (actor_id, action, entity_type, entity_id, details, ip_address, request_id, outcome, severity)
           VALUES ($1, 'audit.export', 'audit_log', NULL, $2::jsonb, $3, $4, 'success', 'critical')`,
          [req.admin.id, JSON.stringify(sanitizeAuditDetails({
            recordCount: rows.rows.length,
            filters: parsed.data,
          })), req.ip || null, getRequestId()],
        );
      });
    }
    return res.send(csv);
  }));

  router.get('/audit-logs/:id', requirePermission('audit_logs.view'), asyncHandler(async (req, res) => {
    const parsed = z.coerce.number().int().positive().safeParse(req.params.id);
    if (!parsed.success) return res.status(400).json({ error: 'A valid audit record ID is required.' });
    const result = await database.query(
      `${selectFields} ${baseQuery} WHERE a.id = $1`,
      [parsed.data],
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Audit record not found.' });
    return res.json({ data: mapAuditRow(result.rows[0]) });
  }));

  return router;
}
