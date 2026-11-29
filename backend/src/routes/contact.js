import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { rateLimit } from 'express-rate-limit';
import { inTransaction, pool } from '../db.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { writeAudit } from '../lib/security.js';
import { isNotificationEmailConfigured, sendNotificationEmail } from '../lib/notificationService.js';
import { getRequestId } from '../lib/requestContext.js';
import { normalizeDatabaseAdapter } from '../db.js';
import { DEFAULT_SYSTEM_SETTINGS, parseStoredSystemSetting } from '../lib/systemSettings.js';
import { createNominatimSearch } from '../lib/nominatimSearch.js';
import { createOsrmRouting } from '../lib/osrmRouting.js';

const publicRouter = Router();
const adminRouter = Router();
const inquiryTypes = [
  'general_inquiry',
  'event_booking_support',
  'vendor_support',
  'service_request',
  'payment_billing',
  'technical_support',
  'account_assistance',
  'partnership_inquiry',
  'feedback',
  'other',
];
const contactStatuses = ['new', 'reviewed', 'in_progress', 'replied', 'resolved', 'closed'];

const contactLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many contact submissions. Please try again in a few minutes.' },
});
const locationSearchLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many location searches. Please try again later.' },
});
const locationRouteLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many route requests. Please try again later.' },
});
const nominatimSearch = createNominatimSearch();
const osrmRouting = createOsrmRouting();
const routeCoordinateSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
}).strict();
const routeRequestSchema = z.object({
  origin: routeCoordinateSchema,
  mode: z.enum(['driving', 'walking', 'cycling']),
}).strict();

function sanitizeContactText(value) {
  return value
    .normalize('NFKC')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
}

function sanitizeContactLine(value) {
  return sanitizeContactText(value).replace(/\s+/g, ' ').trim();
}

export const publicContactSchema = z.object({
  full_name: z.string().transform(sanitizeContactLine).pipe(z.string().min(2).max(160)),
  email: z.string().transform(sanitizeContactLine).pipe(z.string().email().max(254)),
  phone: z.string().transform(sanitizeContactLine)
    .pipe(z.string().max(40).regex(/^[+\d().\-\s]*$/))
    .optional().or(z.literal('')),
  message: z.string().transform((value) => sanitizeContactText(value).trim()).pipe(z.string().min(20).max(2500)),
  inquiry_type: z.enum(inquiryTypes).optional().default('general_inquiry'),
}).strip();

function buildContactSettings(rows = []) {
  const values = {
    support_email: DEFAULT_SYSTEM_SETTINGS.support_email,
    support_phone: DEFAULT_SYSTEM_SETTINGS.support_phone,
    support_address: DEFAULT_SYSTEM_SETTINGS.support_address,
    support_hours: DEFAULT_SYSTEM_SETTINGS.support_hours,
    social_links: DEFAULT_SYSTEM_SETTINGS.social_links,
    office_name: DEFAULT_SYSTEM_SETTINGS.office_name,
    office_latitude: DEFAULT_SYSTEM_SETTINGS.office_latitude,
    office_longitude: DEFAULT_SYSTEM_SETTINGS.office_longitude,
    office_directions_url: DEFAULT_SYSTEM_SETTINGS.office_directions_url,
    ...Object.fromEntries(rows.map((row) => [row.setting_key, row.setting_value])),
  };
  const parsedSocials = values.social_links ? JSON.parse(values.social_links) : [];
  if (!Array.isArray(parsedSocials)) throw new TypeError('The social links setting must be a JSON array.');
  const officeLatitude = parseStoredSystemSetting('office_latitude', values.office_latitude);
  const officeLongitude = parseStoredSystemSetting('office_longitude', values.office_longitude);
  if ((officeLatitude === '') !== (officeLongitude === '')) {
    throw new TypeError('Office latitude and longitude must both be configured or both be empty.');
  }

  return {
    email: sanitizeContactLine(values.support_email || ''),
    phone: sanitizeContactLine(values.support_phone || ''),
    address: sanitizeContactLine(values.support_address || ''),
    hours: sanitizeContactLine(values.support_hours || ''),
    socials: parsedSocials.filter((social) => (
      social && typeof social.label === 'string' && typeof social.url === 'string'
      && /^https?:\/\//i.test(social.url)
    )).map(({ label, url }) => ({ label: sanitizeContactLine(label), url: sanitizeContactLine(url) })),
    officeName: parseStoredSystemSetting('office_name', values.office_name),
    officeLatitude: officeLatitude === '' ? null : officeLatitude,
    officeLongitude: officeLongitude === '' ? null : officeLongitude,
    officeDirectionsUrl: parseStoredSystemSetting('office_directions_url', values.office_directions_url),
  };
}

async function getContactSettings(database, isPostgres) {
  const keys = [
    'support_email',
    'support_phone',
    'support_address',
    'support_hours',
    'social_links',
    'office_name',
    'office_latitude',
    'office_longitude',
    'office_directions_url',
  ];
  const rows = isPostgres
    ? (await database.query(
      'SELECT setting_key, setting_value FROM system_settings WHERE setting_key = ANY($1::varchar[])',
      [keys],
    )).rows
    : (await database.execute(
      `SELECT setting_key, setting_value FROM system_settings WHERE setting_key IN (${keys.map(() => '?').join(', ')})`,
      keys,
    ))[0];
  return buildContactSettings(rows);
}

function logContactEmailFailure(kind, error) {
  const code = /^[a-z\d_]{1,60}$/i.test(error?.code || '') ? error.code : 'DELIVERY_FAILED';
  console.error(`Contact ${kind} email delivery failed: ${code}`);
}

async function sendEmail(services, message, kind) {
  try {
    await (services.emailSender || sendNotificationEmail)(message);
    return 'sent';
  } catch (error) {
    logContactEmailFailure(kind, error);
    return 'failed';
  }
}

async function getEmailConfiguration(services) {
  try {
    return Boolean(await (services.emailConfigured || isNotificationEmailConfigured)());
  } catch (error) {
    logContactEmailFailure('configuration check', error);
    return null;
  }
}

publicRouter.get('/locations/search', locationSearchLimiter, asyncHandler(async (req, res) => {
  const query = typeof req.query.q === 'string' ? sanitizeContactLine(req.query.q) : '';
  if (query.length < 2 || query.length > 120) {
    return res.status(400).json({ success: false, error: 'Enter a location between 2 and 120 characters.' });
  }

  const language = req.acceptsLanguages('en', 'am') || 'en';
  const search = req.app.locals.locationSearch || nominatimSearch;
  const results = await search(query, language);
  return res.json({ success: true, data: { results } });
}));

publicRouter.post('/directions/route', locationRouteLimiter, asyncHandler(async (req, res) => {
  const parsed = routeRequestSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ success: false, error: 'Enter valid route coordinates and a travel mode.' });
  }

  const database = req.app.locals.database || pool;
  const settings = await getContactSettings(database, database.dialect === 'postgres');
  const destination = routeCoordinateSchema.safeParse({
    latitude: settings.officeLatitude,
    longitude: settings.officeLongitude,
  });
  if (!destination.success) {
    return res.status(409).json({
      success: false,
      code: 'OFFICE_LOCATION_UNCONFIGURED',
      error: 'Directions are unavailable until an office location is configured.',
    });
  }

  try {
    const calculateRoute = req.app.locals.locationRouting || osrmRouting;
    const route = await calculateRoute({ ...parsed.data, destination: destination.data });
    return res.json({ success: true, data: { route } });
  } catch (error) {
    const code = error?.code === 'NO_ROUTE' ? 'NO_ROUTE' : 'ROUTING_UNAVAILABLE';
    console.error(`Contact directions failed: ${code}`);
    return res.status(code === 'NO_ROUTE' ? 422 : 502).json({
      success: false,
      code,
      error: code === 'NO_ROUTE'
        ? 'No route was found for these locations.'
        : 'Route calculation is temporarily unavailable. Please try again later.',
    });
  }
}));

publicRouter.get('/', asyncHandler(async (req, res) => {
  const database = req.app.locals.database || pool;
  const settings = await getContactSettings(database, database.dialect === 'postgres');
  res.json({
    success: true,
    data: {
      contact: settings,
      faq: [
        {
          question: 'How do I create an EventHub account?',
          answer: 'Choose Register in the site header and create a Customer or Provider account.',
        },
        {
          question: 'How can I find and book an event?',
          answer: 'Browse Events, open an event to review its details, and follow the booking or ticket options shown for that event.',
        },
        {
          question: 'How do I find trusted event vendors?',
          answer: 'Browse Find Vendors or Services, use the available categories and filters, and review vendor profile and verification information.',
        },
        {
          question: 'How can I request event services?',
          answer: 'Open a vendor service and submit a quote request. Sign in as a customer or organizer to submit and track service requests.',
        },
        {
          question: 'How can I contact an event organizer?',
          answer: 'Open the event details and use Contact Organizer to send your question about that event.',
        },
        {
          question: 'How can I check my booking status?',
          answer: 'Sign in and open the dashboard for your account to review your booking or request status.',
        },
        {
          question: 'Can I cancel or modify my booking?',
          answer: 'Options depend on the booking and its current status. Contact the event organizer or vendor before assuming a change or cancellation has been confirmed.',
        },
        {
          question: 'How do I become an EventHub vendor?',
          answer: 'Register with a vendor account and complete your business profile. Vendor profiles are subject to platform verification.',
        },
        {
          question: 'How can I reset my password?',
          answer: 'Choose Forgot Password on the Login page and follow the instructions provided.',
        },
        {
          question: 'How can I contact support?',
          answer: 'Send a message using the form on this page. You can contact support without signing in.',
        },
      ],
    },
  });
}));

publicRouter.post('/', contactLimiter, asyncHandler(async (req, res) => {
  const parsed = publicContactSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      error: 'Please review the highlighted fields and try again.',
      details: parsed.error.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message })),
    });
  }

  const database = req.app.locals.database || pool;
  const isPostgres = database.dialect === 'postgres';
  const reference = `EH-${randomBytes(12).toString('hex').toUpperCase()}`;
  const values = [
    reference,
    parsed.data.full_name,
    parsed.data.email.toLowerCase(),
    parsed.data.phone?.trim() || null,
    'Contact message',
    parsed.data.inquiry_type,
    parsed.data.message,
    'new',
  ];
  if (isPostgres) {
    await database.query(
      `INSERT INTO contact_messages
       (reference_id, user_id, full_name, email, phone, subject, inquiry_type, message, status)
       VALUES ($1, NULL, $2, $3, $4, $5, $6, $7, $8)`,
      values,
    );
  } else {
    await database.execute(
      'INSERT INTO contact_messages (reference_id, user_id, full_name, email, phone, subject, inquiry_type, message, status) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?)',
      values,
    );
  }

  const services = req.app.locals.notificationServices || {};
  const isEmailConfigured = await getEmailConfiguration(services);
  let administratorEmail = isEmailConfigured === false ? 'not_configured' : 'failed';
  let customerEmail = isEmailConfigured === false ? 'not_configured' : 'failed';

  if (isEmailConfigured) {
    try {
      const administratorQuery = `SELECT DISTINCT u.email FROM users u
         JOIN user_roles ur ON ur.user_id = u.id
         JOIN roles r ON r.id = ur.role_id
         WHERE u.status = 'active' AND r.is_admin = TRUE AND r.is_active = TRUE
           AND u.email IS NOT NULL AND u.email <> ''`;
      const administrators = isPostgres
        ? (await database.query(administratorQuery)).rows
        : (await database.execute(administratorQuery))[0];
      if (!administrators.length) {
        administratorEmail = 'no_recipients';
      } else {
        const deliveries = await Promise.all(administrators.map(({ email }) => sendEmail(services, {
          email,
          title: `New EventHub contact message ${reference}`,
          message: [
            `Reference: ${reference}`,
            `From: ${parsed.data.full_name} (${parsed.data.email})`,
            parsed.data.phone ? `Phone: ${parsed.data.phone}` : null,
            '',
            parsed.data.message,
          ].filter((line) => line !== null).join('\n'),
        }, 'administrator notification')));
        administratorEmail = deliveries.every((delivery) => delivery === 'sent')
          ? 'sent'
          : deliveries.some((delivery) => delivery === 'sent') ? 'partial' : 'failed';
      }
    } catch (error) {
      administratorEmail = 'failed';
      logContactEmailFailure('administrator notification', error);
    }

    customerEmail = await sendEmail(services, {
      email: parsed.data.email.toLowerCase(),
      title: 'We received your EventHub message',
      message: `Hello ${parsed.data.full_name},\n\nYour message has been saved. Your reference is ${reference}.\n\nEventHub Support`,
    }, 'customer confirmation');
  } else if (isEmailConfigured === null) {
    administratorEmail = 'failed';
    customerEmail = 'failed';
  }

  res.status(201).json({
    success: true,
    data: {
      reference,
      status: 'new',
      email: { administrator: administratorEmail, customer: customerEmail },
    },
  });
}));

adminRouter.get('/', asyncHandler(async (req, res) => {
  const parsedFilters = z.object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    q: z.string().trim().max(120).optional(),
    status: z.enum(contactStatuses).optional(),
    inquiry_type: z.enum(inquiryTypes).optional(),
    archived: z.enum(['active', 'archived', 'all']).default('active'),
  }).safeParse(req.query);
  if (!parsedFilters.success) {
    return res.status(400).json({ success: false, error: 'Invalid contact message filters.' });
  }
  const { page, pageSize, q, status, inquiry_type: inquiryType, archived } = parsedFilters.data;
  const offset = (page - 1) * pageSize;
  const values = [];
  const clauses = archived === 'all' ? [] : [`m.archived_at IS ${archived === 'archived' ? 'NOT ' : ''}NULL`];

  if (q) {
    clauses.push('(m.full_name LIKE ? OR m.email LIKE ? OR m.subject LIKE ? OR m.message LIKE ?)');
    values.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (status) {
    clauses.push('m.status = ?');
    values.push(status);
  }
  if (inquiryType) {
    clauses.push('m.inquiry_type = ?');
    values.push(inquiryType);
  }

  const where = clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '';
  const database = req.app.locals.database || pool;
  const [[countRow]] = await database.execute(`SELECT COUNT(*) AS total FROM contact_messages m${where}`, values);
  const [rows] = await database.execute(
    `SELECT m.id, m.reference_id, m.full_name, m.email, m.phone, m.subject, m.inquiry_type, m.message,
            m.status, m.admin_reply, m.reviewed_at, m.read_at,
            CASE WHEN m.read_at IS NULL THEN 'unread' ELSE 'read' END AS read_status,
            m.created_at, m.updated_at, m.archived_at,
            u.full_name AS user_name
     FROM contact_messages m
     LEFT JOIN users u ON u.id = m.user_id
     ${where}
     ORDER BY m.created_at DESC
     LIMIT ? OFFSET ?`,
    [...values, pageSize, offset]
  );

  return res.json({
    success: true,
    data: rows,
    pagination: { page, pageSize, total: Number(countRow.total) },
  });
}));

adminRouter.patch('/:id/status', asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const parsed = z.object({
    status: z.enum(contactStatuses),
    admin_reply: z.string().transform((value) => sanitizeContactText(value).trim()).pipe(z.string().max(2000)).optional().or(z.literal('')),
  }).strict().safeParse(req.body || {});

  if (!Number.isInteger(id) || id <= 0 || !parsed.success) {
    return res.status(400).json({ success: false, error: 'A valid message ID and status are required.' });
  }

  const database = req.app.locals.database || pool;
  const [messages] = await database.execute(
    'SELECT full_name, email, subject, admin_reply FROM contact_messages WHERE id = ?',
    [id]
  );
  const message = messages[0];
  if (!message) {
    return res.status(404).json({ success: false, error: 'Contact message not found.' });
  }
  const reply = parsed.data.admin_reply === undefined ? message.admin_reply : parsed.data.admin_reply || null;
  await database.execute(
    `UPDATE contact_messages
     SET status = ?, admin_reply = ?, reviewed_by = ?, reviewed_at = NOW(),
         read_at = IF(? = 'new', NULL, COALESCE(read_at, NOW()))
     WHERE id = ?`,
    [parsed.data.status, reply, req.admin?.id || null, parsed.data.status, id]
  );

  let emailStatus = 'not_requested';
  if (reply && reply !== message.admin_reply) {
    const services = req.app.locals.notificationServices || {};
    const configured = await getEmailConfiguration(services);
    emailStatus = configured === true
      ? await sendEmail(services, {
        email: message.email,
        title: `Re: ${message.subject}`,
        message: `Hello ${message.full_name},\n\n${reply}\n\nEventHub Support`,
      }, 'administrator reply')
      : configured === false ? 'not_configured' : 'failed';
  }

  return res.json({
    success: true,
    data: { id, status: parsed.data.status, email: emailStatus },
  });
}));

adminRouter.patch('/:id/read', asyncHandler(async (req, res) => {
  const id = z.coerce.number().int().positive().safeParse(req.params.id);
  const parsed = z.object({ read: z.boolean() }).strict().safeParse(req.body || {});
  if (!id.success || !parsed.success) {
    return res.status(400).json({ success: false, error: 'A valid message ID and read state are required.' });
  }

  const database = req.app.locals.database || pool;
  const [messages] = await database.execute('SELECT id FROM contact_messages WHERE id = ?', [id.data]);
  if (!messages.length) {
    return res.status(404).json({ success: false, error: 'Contact message not found.' });
  }

  await database.execute(
    'UPDATE contact_messages SET read_at = ? WHERE id = ?',
    [parsed.data.read ? new Date() : null, id.data]
  );
  return res.json({ success: true, data: { id: id.data, read: parsed.data.read } });
}));

adminRouter.patch('/:id/archive', asyncHandler(async (req, res) => {
  const id = z.coerce.number().int().positive().safeParse(req.params.id);
  const parsed = z.object({ archived: z.boolean() }).strict().safeParse(req.body || {});
  if (!id.success || !parsed.success) {
    return res.status(400).json({ success: false, error: 'A valid message ID and archive state are required.' });
  }

  const database = req.app.locals.database || pool;
  const [messages] = await database.execute('SELECT id FROM contact_messages WHERE id = ?', [id.data]);
  if (!messages.length) {
    return res.status(404).json({ success: false, error: 'Contact message not found.' });
  }

  await database.execute(
    'UPDATE contact_messages SET archived_at = ? WHERE id = ?',
    [parsed.data.archived ? new Date() : null, id.data]
  );
  await writeAudit(database, {
    actorId: req.admin.id,
    action: parsed.data.archived ? 'contact_message.archived' : 'contact_message.restored',
    entityType: 'contact_message',
    entityId: id.data,
    ip: req.ip,
  });
  return res.json({ success: true, data: { id: id.data, archived: parsed.data.archived } });
}));

adminRouter.delete('/:id', asyncHandler(async (req, res) => {
  const id = z.coerce.number().int().positive().safeParse(req.params.id);
  if (!id.success) {
    return res.status(400).json({ success: false, error: 'A valid message ID is required.' });
  }

  const database = req.app.locals.database || pool;
  const useInTransaction = typeof database.inTransaction === 'function'
    ? database.inTransaction.bind(database)
    : inTransaction;
  const deleted = await useInTransaction(async (connection) => {
    const [result] = await connection.execute('DELETE FROM contact_messages WHERE id = ?', [id.data]);
    if (!result.affectedRows) return false;
    await writeAudit(connection, {
      actorId: req.admin.id,
      action: 'contact_message.deleted',
      entityType: 'contact_message',
      entityId: id.data,
      ip: req.ip,
    });
    return true;
  });

  if (!deleted) {
    return res.status(404).json({ success: false, error: 'Contact message not found.' });
  }
  return res.status(204).end();
}));

export { adminRouter };
export default publicRouter;

export function createPostgresContactAdminRouter({ database }) {
  const postgresDatabase = normalizeDatabaseAdapter(database);
  if (!postgresDatabase || typeof postgresDatabase.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }

  const router = Router();

  async function writePostgresContactAudit(transaction, req, action, id) {
    await transaction.query(
      `INSERT INTO audit_logs
       (actor_id, action, entity_type, entity_id, details, ip_address, request_id)
       VALUES ($1, $2, 'contact_message', $3, $4::jsonb, $5, $6)`,
      [req.admin.id, action, String(id), JSON.stringify({}), req.ip || null, getRequestId()],
    );
  }

  router.get('/', asyncHandler(async (req, res) => {
    const parsedFilters = z.object({
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
      q: z.string().trim().max(120).optional(),
      status: z.enum(contactStatuses).optional(),
      inquiry_type: z.enum(inquiryTypes).optional(),
      archived: z.enum(['active', 'archived', 'all']).default('active'),
    }).safeParse(req.query);
    if (!parsedFilters.success) {
      return res.status(400).json({ success: false, error: 'Invalid contact message filters.' });
    }

    const { page, pageSize, q, status, inquiry_type: inquiryType, archived } = parsedFilters.data;
    const offset = (page - 1) * pageSize;
    const values = [];
    const clauses = archived === 'all' ? [] : [`m.archived_at IS ${archived === 'archived' ? 'NOT ' : ''}NULL`];
    const addValue = (value) => {
      values.push(value);
      return `$${values.length}`;
    };

    if (q) {
      const marker = addValue(`%${q}%`);
      clauses.push(`(m.full_name ILIKE ${marker} OR m.email ILIKE ${marker}
        OR m.subject ILIKE ${marker} OR m.message ILIKE ${marker})`);
    }
    if (status) clauses.push(`m.status = ${addValue(status)}`);
    if (inquiryType) clauses.push(`m.inquiry_type = ${addValue(inquiryType)}`);

    const where = clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '';
    const countResult = await postgresDatabase.query(
      `SELECT COUNT(*) AS total FROM contact_messages m${where}`,
      values,
    );
    const rowsResult = await postgresDatabase.query(
      `SELECT m.id, m.reference_id, m.full_name, m.email, m.phone, m.subject, m.inquiry_type, m.message,
              m.status, m.admin_reply, m.reviewed_at, m.read_at,
              CASE WHEN m.read_at IS NULL THEN 'unread' ELSE 'read' END AS read_status,
              m.created_at, m.updated_at, m.archived_at,
              u.full_name AS user_name
       FROM contact_messages m
       LEFT JOIN users u ON u.id = m.user_id
       ${where}
       ORDER BY m.created_at DESC
       LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, pageSize, offset],
    );

    return res.json({
      success: true,
      data: rowsResult.rows,
      pagination: { page, pageSize, total: Number(countResult.rows[0].total) },
    });
  }));

  router.patch('/:id/status', asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    const parsed = z.object({
      status: z.enum(contactStatuses),
      admin_reply: z.string().transform((value) => sanitizeContactText(value).trim())
        .pipe(z.string().max(2000)).optional().or(z.literal('')),
    }).strict().safeParse(req.body || {});

    if (!Number.isInteger(id) || id <= 0 || !parsed.success) {
      return res.status(400).json({ success: false, error: 'A valid message ID and status are required.' });
    }

    const messageResult = await postgresDatabase.query(
      'SELECT full_name, email, subject, admin_reply FROM contact_messages WHERE id = $1',
      [id],
    );
    const message = messageResult.rows[0];
    if (!message) {
      return res.status(404).json({ success: false, error: 'Contact message not found.' });
    }

    const reply = parsed.data.admin_reply === undefined ? message.admin_reply : parsed.data.admin_reply || null;
    const updated = await postgresDatabase.query(
      `UPDATE contact_messages
       SET status = $1, admin_reply = $2, reviewed_by = $3, reviewed_at = NOW(),
           read_at = CASE WHEN $4 = 'new' THEN NULL ELSE COALESCE(read_at, NOW()) END
       WHERE id = $5
       RETURNING id`,
      [parsed.data.status, reply, req.admin.id, parsed.data.status, id],
    );
    if (!updated.rows.length) {
      return res.status(404).json({ success: false, error: 'Contact message not found.' });
    }

    let emailStatus = 'not_requested';
    if (reply && reply !== message.admin_reply) {
      const services = req.app.locals.notificationServices || {};
      const configured = await getEmailConfiguration(services);
      emailStatus = configured === true
        ? await sendEmail(services, {
          email: message.email,
          title: `Re: ${message.subject}`,
          message: `Hello ${message.full_name},\n\n${reply}\n\nEventHub Support`,
        }, 'administrator reply')
        : configured === false ? 'not_configured' : 'failed';
    }

    return res.json({
      success: true,
      data: { id, status: parsed.data.status, email: emailStatus },
    });
  }));

  router.patch('/:id/read', asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    const parsed = z.object({ read: z.boolean() }).strict().safeParse(req.body || {});
    if (!id.success || !parsed.success) {
      return res.status(400).json({ success: false, error: 'A valid message ID and read state are required.' });
    }

    const result = await postgresDatabase.query(
      'UPDATE contact_messages SET read_at = $1 WHERE id = $2 RETURNING id',
      [parsed.data.read ? new Date() : null, id.data],
    );
    if (!result.rows.length) {
      return res.status(404).json({ success: false, error: 'Contact message not found.' });
    }
    return res.json({ success: true, data: { id: id.data, read: parsed.data.read } });
  }));

  router.patch('/:id/archive', asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    const parsed = z.object({ archived: z.boolean() }).strict().safeParse(req.body || {});
    if (!id.success || !parsed.success) {
      return res.status(400).json({ success: false, error: 'A valid message ID and archive state are required.' });
    }
    if (typeof postgresDatabase.inTransaction !== 'function') {
      throw new TypeError('The PostgreSQL database adapter does not support transactions.');
    }

    const archived = await postgresDatabase.inTransaction(async (transaction) => {
      const result = await transaction.query(
        'UPDATE contact_messages SET archived_at = CASE WHEN $1 THEN NOW() ELSE NULL END WHERE id = $2 RETURNING id',
        [parsed.data.archived, id.data],
      );
      if (!result.rows.length) return false;
      await writePostgresContactAudit(
        transaction,
        req,
        parsed.data.archived ? 'contact_message.archived' : 'contact_message.restored',
        id.data,
      );
      return true;
    });
    if (!archived) {
      return res.status(404).json({ success: false, error: 'Contact message not found.' });
    }
    return res.json({ success: true, data: { id: id.data, archived: parsed.data.archived } });
  }));

  router.delete('/:id', asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    if (!id.success) {
      return res.status(400).json({ success: false, error: 'A valid message ID is required.' });
    }
    if (typeof postgresDatabase.inTransaction !== 'function') {
      throw new TypeError('The PostgreSQL database adapter does not support transactions.');
    }

    const deleted = await postgresDatabase.inTransaction(async (transaction) => {
      const result = await transaction.query(
        'DELETE FROM contact_messages WHERE id = $1 RETURNING id',
        [id.data],
      );
      if (!result.rows.length) return false;
      await writePostgresContactAudit(transaction, req, 'contact_message.deleted', id.data);
      return true;
    });
    if (!deleted) {
      return res.status(404).json({ success: false, error: 'Contact message not found.' });
    }
    return res.status(204).end();
  }));

  return router;
}
