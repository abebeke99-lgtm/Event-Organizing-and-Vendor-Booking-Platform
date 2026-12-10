import { randomUUID } from 'node:crypto';
import express, { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requirePlatformRole, requirePlatformUser } from '../middleware/requirePlatformUser.js';
import { requirePermission } from '../middleware/rbac.js';
import { profilePhotoUploadParser, validateProfilePhoto } from '../lib/profilePhoto.js';
import {
  createPostgresRefundRequest,
  processVerifiedPostgresProviderEvent,
  toCents,
} from '../lib/postgresPaymentManagement.js';

const idSchema = z.coerce.number().int().positive();
const safeName = z.string().trim().min(2).max(180);
const productStatuses = ['draft', 'published', 'unavailable'];
const customerStatuses = ['active', 'inactive', 'pending'];
const customerStatusSql = `CASE
  WHEN p.approval_status = 'pending' THEN 'pending'
  WHEN p.status = 'published' AND p.approval_status = 'approved' THEN 'active'
  ELSE 'inactive'
END`;

function httpError(status, message) {
  return Object.assign(new Error(message), { status, expose: true });
}

function parseId(value, label) {
  const parsed = idSchema.safeParse(value);
  if (!parsed.success) throw httpError(400, `${label} is invalid.`);
  return parsed.data;
}

function fromCents(cents) {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}

function moneyCents(value, label, { allowZero = false } = {}) {
  const amount = toCents(value);
  if (amount === null || amount < (allowZero ? 0 : 1)) {
    throw httpError(400, `${label} must be a valid ETB amount with at most two decimal places.`);
  }
  return amount;
}

function customerProductStatus(status) {
  if (status === 'active') return { status: 'published', approvalStatus: 'approved' };
  if (status === 'inactive') return { status: 'unavailable', approvalStatus: 'approved' };
  return { status: 'draft', approvalStatus: 'pending' };
}

function mapCustomerProduct(row) {
  return {
    id: Number(row.id),
    categoryId: row.category_id === null ? null : Number(row.category_id),
    category: row.category || '',
    name: row.name,
    description: row.description || '',
    price: row.price === null || row.price === undefined ? null : Number(row.price),
    currency: String(row.currency || 'ETB').trim(),
    availability: row.availability_status || 'unavailable',
    status: row.customer_status || 'inactive',
    imageUrl: row.image_url || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const customerProductSelect = `SELECT p.id, p.category_id, sc.name AS category, p.name, p.description,
         v.price, COALESCE(v.currency, 'ETB') AS currency,
         COALESCE(v.availability_status, 'unavailable') AS availability_status,
         ${customerStatusSql} AS customer_status,
         CASE WHEN image.product_id IS NULL THEN NULL
              ELSE '/api/customer/products/' || p.id || '/image' END AS image_url,
         p.created_at, p.updated_at
  FROM products p
  LEFT JOIN service_categories sc ON sc.id = p.category_id
  LEFT JOIN LATERAL (
    SELECT variant.price, variant.currency, variant.availability_status
    FROM product_variants variant
    WHERE variant.product_id = p.id
    ORDER BY variant.id
    LIMIT 1
  ) v ON TRUE
  LEFT JOIN customer_product_images image
    ON image.product_id = p.id AND image.customer_id = p.customer_id`;

async function loadCustomerProduct(database, productId, customerId) {
  const result = await database.query(
    `${customerProductSelect}
     WHERE p.id = $1 AND p.customer_id = $2 AND p.status <> 'archived'`,
    [productId, customerId],
  );
  return result.rows[0] ? mapCustomerProduct(result.rows[0]) : null;
}

async function requireActiveProductCategory(transaction, categoryId) {
  const result = await transaction.query(
    'SELECT id FROM service_categories WHERE id = $1 AND is_active = TRUE',
    [categoryId],
  );
  if (!result.rowCount) throw httpError(400, 'Choose an available product category.');
}

function assertSameCustomerProduct(existing, input, priceCents) {
  const matches = Number(existing.category_id) === input.categoryId
    && existing.name === input.name
    && existing.description === input.description
    && toCents(existing.price) === priceCents
    && existing.availability_status === input.availability
    && existing.customer_status === input.status;
  if (!matches) {
    throw httpError(409, 'This request key has already been used for different product details.');
  }
}

const customerProductFieldsSchema = z.object({
  name: safeName,
  description: z.string().trim().min(1).max(10000),
  categoryId: z.coerce.number().int().positive(),
  price: z.union([z.string().trim().max(13), z.number().finite()]),
  availability: z.enum(['available', 'unavailable']),
  status: z.enum(customerStatuses),
}).strict();

const customerProductCreateSchema = customerProductFieldsSchema.extend({
  idempotencyKey: z.string().uuid(),
}).strict();

const customerProductListSchema = z.object({
  q: z.string().trim().max(120).default(''),
  categoryId: z.coerce.number().int().positive().optional(),
  status: z.enum(customerStatuses).optional(),
  sort: z.enum(['newest', 'oldest', 'name-asc', 'name-desc', 'price-asc', 'price-desc']).default('newest'),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(12),
}).strict();

function mediaUrl(productId, mediaId) {
  return `/api/platform/products/${productId}/media/${mediaId}`;
}

function mapVariant(row) {
  return {
    id: Number(row.id),
    model: row.model,
    sku: row.sku,
    attributes: row.attributes || {},
    price: Number(row.price),
    currency: String(row.currency || 'ETB').trim(),
    stockQuantity: Number(row.stock_quantity),
    reservedQuantity: Number(row.reserved_quantity || 0),
    availableQuantity: Math.max(0, Number(row.stock_quantity) - Number(row.reserved_quantity || 0)),
    availabilityStatus: row.availability_status,
  };
}

function mapMedia(row, productId, publicOnly) {
  return {
    id: Number(row.id),
    name: row.original_name,
    contentType: row.content_type,
    url: publicOnly
      ? mediaUrl(productId, Number(row.id))
      : `/api/vendor/media/${Number(row.id)}`,
  };
}

function mapProduct(row, variants = [], images = []) {
  return {
    id: Number(row.id),
    vendorId: Number(row.vendor_id),
    vendorName: row.business_name,
    vendorCity: row.city || '',
    categoryId: row.category_id === null ? null : Number(row.category_id),
    category: row.category || '',
    name: row.name,
    brand: row.brand || '',
    model: row.model || '',
    description: row.description || '',
    specifications: row.specifications || {},
    status: row.status,
    approvalStatus: row.approval_status,
    rejectionReason: row.rejection_reason || '',
    priceFrom: row.price_from === null || row.price_from === undefined ? null : Number(row.price_from),
    currency: String(row.currency || 'ETB').trim(),
    availableQuantity: Number(row.available_quantity || 0),
    variants,
    images,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function loadVariants(database, productIds, { publicOnly = false } = {}) {
  if (!productIds.length) return new Map();
  const result = await database.query(
    `SELECT v.id, v.product_id, v.model, v.sku, v.attributes, v.price, v.currency,
            v.stock_quantity, v.reserved_quantity, v.availability_status
     FROM product_variants v
     JOIN products p ON p.id = v.product_id
     WHERE v.product_id = ANY($1::bigint[])
       ${publicOnly ? "AND v.availability_status = 'available' AND v.stock_quantity > v.reserved_quantity" : ''}
     ORDER BY v.product_id, v.id`,
    [productIds],
  );
  const byProduct = new Map();
  for (const row of result.rows) {
    const key = Number(row.product_id);
    byProduct.set(key, [...(byProduct.get(key) || []), mapVariant(row)]);
  }
  return byProduct;
}

async function loadProductMedia(database, productIds, { publicOnly = false } = {}) {
  if (!productIds.length) return new Map();
  const result = await database.query(
    `SELECT id, product_id, original_name, content_type
     FROM vendor_media
     WHERE media_type = 'product' AND product_id = ANY($1::bigint[])
     ORDER BY product_id, created_at DESC, id DESC`,
    [productIds],
  );
  const byProduct = new Map();
  for (const row of result.rows) {
    const key = Number(row.product_id);
    byProduct.set(key, [...(byProduct.get(key) || []), mapMedia(row, key, publicOnly)]);
  }
  return byProduct;
}

async function attachProductChildren(database, rows, { publicOnly = false } = {}) {
  const ids = rows.map((row) => Number(row.id));
  const [variants, images] = await Promise.all([
    loadVariants(database, ids, { publicOnly }),
    loadProductMedia(database, ids, { publicOnly }),
  ]);
  return rows.map((row) => mapProduct(
    row,
    variants.get(Number(row.id)) || [],
    images.get(Number(row.id)) || [],
  ));
}

const publicListSchema = z.object({
  q: z.string().trim().max(120).optional(),
  search: z.string().trim().max(120).optional(),
  category: z.coerce.number().int().positive().optional(),
  categoryId: z.coerce.number().int().positive().optional(),
  minPrice: z.coerce.number().finite().min(0).optional(),
  maxPrice: z.coerce.number().finite().min(0).optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(12),
  sort: z.enum(['newest', 'price-low', 'price-high', 'name']).default('newest'),
}).strict();

const productFieldsSchema = z.object({
  name: safeName,
  brand: z.string().trim().max(120).optional().default(''),
  model: z.string().trim().max(120).optional().default(''),
  categoryId: z.preprocess(
    (value) => value === '' || value === null ? null : value,
    z.coerce.number().int().positive().nullable().optional(),
  ),
  description: z.string().trim().max(10000).optional().default(''),
  specifications: z.record(z.string(), z.unknown()).optional().default({}),
}).strict();

const variantFieldsSchema = z.object({
  model: z.string().trim().min(1).max(120),
  sku: z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9._-]+$/),
  attributes: z.record(z.string(), z.unknown()).optional().default({}),
  price: z.union([z.string().trim().max(13), z.number().finite()]),
  stockQuantity: z.coerce.number().int().min(0).max(100000000),
  availabilityStatus: z.enum(['available', 'unavailable', 'discontinued']).default('available'),
}).strict();

const customerRequestSchema = z.object({
  productId: z.coerce.number().int().positive(),
  variantId: z.coerce.number().int().positive(),
  quantity: z.coerce.number().int().min(1).max(100000),
  expectedPrice: z.union([z.string().trim().max(13), z.number().finite()]).optional(),
  priceInquiry: z.boolean().optional().default(false),
  message: z.string().trim().max(2000).optional().default(''),
  deliveryLocation: z.string().trim().min(2).max(500),
  idempotencyKey: z.string().uuid(),
}).strict();

const quoteSchema = z.object({
  unitPrice: z.union([z.string().trim().max(13), z.number().finite()]),
  deliveryFee: z.union([z.string().trim().max(13), z.number().finite()]).optional().default(0),
  additionalFees: z.array(z.object({
    label: z.string().trim().min(2).max(80),
    amount: z.union([z.string().trim().max(13), z.number().finite()]),
  }).strict()).max(10).optional().default([]),
  expiresAt: z.string().datetime(),
  message: z.string().trim().max(2000).optional().default(''),
}).strict();

async function requireOwnVendor(database, userId) {
  const result = await database.query(
    `SELECT id, verification_status, approval_status
     FROM vendor_profiles WHERE user_id = $1 LIMIT 1`,
    [userId],
  );
  const vendor = result.rows[0];
  if (!vendor) throw httpError(404, 'Provider business profile not found.');
  return vendor;
}

async function notifyUser(transaction, { userId, title, message, entityType, entityId, key, actorId }) {
  await transaction.query(
    `INSERT INTO notifications
       (user_id, title, message, notification_type, related_entity_type,
        related_entity_id, idempotency_key, actor_id)
     VALUES ($1, $2, $3, 'marketplace', $4, $5, $6, $7)
     ON CONFLICT (idempotency_key) DO NOTHING`,
    [userId, title, message, entityType, String(entityId), key, actorId || null],
  );
}

async function releaseOrderInventory(transaction, orderId, actorId, reason) {
  const result = await transaction.query(
    `SELECT i.variant_id, i.quantity, i.inventory_status
     FROM product_order_items i
     WHERE i.order_id = $1
     FOR UPDATE`,
    [orderId],
  );
  const item = result.rows[0];
  if (!item || item.inventory_status !== 'reserved') return false;
  await transaction.query(
    `UPDATE product_variants
     SET reserved_quantity = reserved_quantity - $1, updated_at = NOW()
     WHERE id = $2 AND reserved_quantity >= $1`,
    [item.quantity, item.variant_id],
  );
  await transaction.query(
    `UPDATE product_order_items SET inventory_status = 'released' WHERE order_id = $1`,
    [orderId],
  );
  await transaction.query(
    `INSERT INTO product_stock_movements
       (variant_id, order_id, actor_id, movement_type, quantity, note)
     VALUES ($1, $2, $3, 'released', $4, $5)`,
    [item.variant_id, orderId, actorId || null, item.quantity, reason.slice(0, 500)],
  );
  return true;
}

function paymentReturnUrl(transactionReference) {
  const configured = String(process.env.PAYMENT_RETURN_URL || '').trim();
  const frontend = String(process.env.FRONTEND_URL || process.env.WEB_ORIGIN || '').split(',')[0].trim();
  let url;
  try {
    url = new URL(configured || '/customer/dashboard?view=product-orders', frontend);
  } catch {
    throw httpError(503, 'Payment return URL is not configured.');
  }
  if (url.protocol !== 'https:' && !(process.env.NODE_ENV !== 'production' && url.hostname === 'localhost')) {
    throw httpError(503, 'Payment return URL must use HTTPS.');
  }
  url.searchParams.set('view', 'product-orders');
  url.searchParams.set('paymentReference', transactionReference);
  return url.toString();
}

function formatPhoneNumber(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  const local = digits.startsWith('251') ? `0${digits.slice(3)}` : digits.length === 9 ? `0${digits}` : digits;
  return /^0[79]\d{8}$/.test(local) ? local : undefined;
}

export function createPostgresProductMarketplaceRouters({
  database,
  paymentProviders = {},
  storage = null,
} = {}) {
  const publicRouter = Router();
  const providerRouter = Router();
  const customerRouter = Router();
  const adminRouter = Router();
  const requireCustomer = requirePlatformRole('customer');
  const initiateLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
  });
  const refundRequestLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
  });

  publicRouter.get('/products', asyncHandler(async (req, res) => {
    const parsed = publicListSchema.safeParse(req.query);
    if (!parsed.success || (parsed.data.minPrice !== undefined && parsed.data.maxPrice !== undefined
      && parsed.data.maxPrice < parsed.data.minPrice)) {
      throw httpError(400, 'Product filters are invalid.');
    }
    const filters = parsed.data;
    const values = [];
    const where = [
      "p.status = 'published'",
      "p.approval_status = 'approved'",
      "vp.verification_status = 'verified'",
      "vp.approval_status = 'approved'",
      "u.status = 'active'",
      "(p.category_id IS NULL OR sc.id IS NOT NULL)",
      "v.availability_status = 'available'",
      '(v.stock_quantity > v.reserved_quantity)',
    ];
    const bind = (value) => {
      values.push(value);
      return `$${values.length}`;
    };
    const search = (filters.q || filters.search || '').trim();
    if (search) {
      const term = bind(`%${search}%`);
      where.push(`(p.name ILIKE ${term} OR COALESCE(p.brand, '') ILIKE ${term}
        OR COALESCE(p.model, '') ILIKE ${term} OR p.description ILIKE ${term}
        OR vp.business_name ILIKE ${term})`);
    }
    const categoryId = filters.categoryId || filters.category;
    if (categoryId) where.push(`p.category_id = ${bind(categoryId)}`);
    if (filters.minPrice !== undefined) where.push(`v.price >= ${bind(filters.minPrice)}`);
    if (filters.maxPrice !== undefined) where.push(`v.price <= ${bind(filters.maxPrice)}`);
    const whereSql = where.join(' AND ');
    const countResult = await database.query(
      `SELECT COUNT(DISTINCT p.id)::int AS total
       FROM products p
       JOIN product_variants v ON v.product_id = p.id
       JOIN vendor_profiles vp ON vp.id = p.vendor_id
       JOIN users u ON u.id = vp.user_id
       LEFT JOIN service_categories sc ON sc.id = p.category_id AND sc.is_active = TRUE
       WHERE ${whereSql}`,
      values,
    );
    const sortOrder = {
      newest: 'p.created_at DESC, p.id DESC',
      'price-low': 'MIN(v.price) ASC, p.id DESC',
      'price-high': 'MIN(v.price) DESC, p.id DESC',
      name: 'LOWER(p.name) ASC, p.id DESC',
    }[filters.sort];
    const limitPlaceholder = bind(filters.limit);
    const offsetPlaceholder = bind((filters.page - 1) * filters.limit);
    const rows = await database.query(
      `SELECT p.id, p.vendor_id, p.category_id, p.name, p.brand, p.model, p.description,
              p.specifications, p.status, p.approval_status, p.rejection_reason,
              p.created_at, p.updated_at, vp.business_name, vp.city,
              COALESCE(sc.service_menu_name, sc.name) AS category,
              MIN(v.price) AS price_from, MIN(v.currency) AS currency,
              SUM(GREATEST(v.stock_quantity - v.reserved_quantity, 0))::int AS available_quantity
       FROM products p
       JOIN product_variants v ON v.product_id = p.id
       JOIN vendor_profiles vp ON vp.id = p.vendor_id
       JOIN users u ON u.id = vp.user_id
       LEFT JOIN service_categories sc ON sc.id = p.category_id AND sc.is_active = TRUE
       WHERE ${whereSql}
       GROUP BY p.id, vp.business_name, vp.city, sc.service_menu_name, sc.name
       ORDER BY ${sortOrder}
       LIMIT ${limitPlaceholder} OFFSET ${offsetPlaceholder}`,
      values,
    );
    const data = await attachProductChildren(database, rows.rows, { publicOnly: true });
    const total = Number(countResult.rows[0]?.total || 0);
    return res.json({
      success: true,
      data,
      pagination: {
        page: filters.page,
        limit: filters.limit,
        total,
        totalPages: Math.ceil(total / filters.limit),
      },
    });
  }));

  publicRouter.get('/products/:id', asyncHandler(async (req, res) => {
    const id = parseId(req.params.id, 'Product ID');
    const result = await database.query(
      `SELECT p.id, p.vendor_id, p.category_id, p.name, p.brand, p.model, p.description,
              p.specifications, p.status, p.approval_status, p.rejection_reason,
              p.created_at, p.updated_at, vp.business_name, vp.city,
              COALESCE(sc.service_menu_name, sc.name) AS category,
              MIN(v.price) AS price_from, MIN(v.currency) AS currency,
              SUM(GREATEST(v.stock_quantity - v.reserved_quantity, 0))::int AS available_quantity
       FROM products p
       JOIN vendor_profiles vp ON vp.id = p.vendor_id
       JOIN users u ON u.id = vp.user_id AND u.status = 'active'
       LEFT JOIN service_categories sc ON sc.id = p.category_id AND sc.is_active = TRUE
       LEFT JOIN product_variants v ON v.product_id = p.id AND v.availability_status = 'available'
         AND v.stock_quantity > v.reserved_quantity
       WHERE p.id = $1 AND p.status = 'published' AND p.approval_status = 'approved'
         AND vp.verification_status = 'verified' AND vp.approval_status = 'approved'
         AND (p.category_id IS NULL OR sc.id IS NOT NULL)
       GROUP BY p.id, vp.business_name, vp.city, sc.service_menu_name, sc.name`,
      [id],
    );
    const row = result.rows[0];
    if (!row) throw httpError(404, 'Product not found.');
    const [product] = await attachProductChildren(database, [row], { publicOnly: true });
    return res.json({ success: true, data: product });
  }));

  publicRouter.get('/products/:id/media/:mediaId', asyncHandler(async (req, res) => {
    const productId = parseId(req.params.id, 'Product ID');
    const mediaId = parseId(req.params.mediaId, 'Product image ID');
    const result = await database.query(
      `SELECT m.content, m.content_type, m.file_size, m.object_key
       FROM vendor_media m
       JOIN products p ON p.id = m.product_id
       JOIN vendor_profiles vp ON vp.id = p.vendor_id
       JOIN users u ON u.id = vp.user_id AND u.status = 'active'
       WHERE m.id = $1 AND m.product_id = $2 AND m.media_type = 'product'
         AND p.status = 'published' AND p.approval_status = 'approved'
         AND vp.verification_status = 'verified' AND vp.approval_status = 'approved'
       LIMIT 1`,
      [mediaId, productId],
    );
    const media = result.rows[0];
    if (!media) throw httpError(404, 'Product image not found.');
    res.set({ 'X-Content-Type-Options': 'nosniff' });
    if (media.object_key) {
      if (!storage) throw httpError(503, 'Product image storage is unavailable.');
      res.set('Cache-Control', 'public, max-age=240');
      const url = await storage.getReadUrl({
        key: media.object_key,
        expiresIn: 300,
        contentDisposition: 'inline',
      });
      return res.redirect(302, url);
    }
    res.set({
      'Cache-Control': 'public, max-age=1800',
      'Content-Type': media.content_type,
      'Content-Length': media.file_size,
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    return res.send(media.content);
  }));

  providerRouter.use(requirePlatformUser, requirePermission('services.manage_own'));

  providerRouter.get('/products', asyncHandler(async (req, res) => {
    const vendor = await requireOwnVendor(database, req.platformUser.id);
    const result = await database.query(
      `SELECT p.id, p.vendor_id, p.category_id, p.name, p.brand, p.model, p.description,
              p.specifications, p.status, p.approval_status, p.rejection_reason,
              p.created_at, p.updated_at, vp.business_name, vp.city,
              COALESCE(sc.service_menu_name, sc.name) AS category,
              MIN(v.price) AS price_from, MIN(v.currency) AS currency,
              SUM(GREATEST(v.stock_quantity - v.reserved_quantity, 0))::int AS available_quantity
       FROM products p
       JOIN vendor_profiles vp ON vp.id = p.vendor_id
       LEFT JOIN service_categories sc ON sc.id = p.category_id
       LEFT JOIN product_variants v ON v.product_id = p.id
       WHERE p.vendor_id = $1
       GROUP BY p.id, vp.business_name, vp.city, sc.service_menu_name, sc.name
       ORDER BY p.created_at DESC, p.id DESC`,
      [vendor.id],
    );
    return res.json({ success: true, data: await attachProductChildren(database, result.rows) });
  }));

  providerRouter.post('/products', asyncHandler(async (req, res) => {
    const parsed = productFieldsSchema.safeParse(req.body || {});
    if (!parsed.success) throw httpError(400, 'Product details are invalid.');
    const vendor = await requireOwnVendor(database, req.platformUser.id);
    if (parsed.data.categoryId) {
      const category = await database.query(
        'SELECT id FROM service_categories WHERE id = $1 AND is_active = TRUE',
        [parsed.data.categoryId],
      );
      if (!category.rowCount) throw httpError(400, 'Select an active product category.');
    }
    const created = await database.query(
      `INSERT INTO products
         (vendor_id, category_id, name, brand, model, description, specifications)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
       RETURNING id, status, approval_status`,
      [vendor.id, parsed.data.categoryId || null, parsed.data.name, parsed.data.brand,
        parsed.data.model, parsed.data.description, JSON.stringify(parsed.data.specifications)],
    );
    return res.status(201).json({
      success: true,
      data: { id: Number(created.rows[0].id), status: created.rows[0].status, approvalStatus: created.rows[0].approval_status },
    });
  }));

  providerRouter.patch('/products/:id', asyncHandler(async (req, res) => {
    const productId = parseId(req.params.id, 'Product ID');
    const parsed = productFieldsSchema.partial().safeParse(req.body || {});
    if (!parsed.success || !Object.keys(parsed.data).length) throw httpError(400, 'Provide valid product details to update.');
    const vendor = await requireOwnVendor(database, req.platformUser.id);
    if (parsed.data.categoryId) {
      const category = await database.query(
        'SELECT id FROM service_categories WHERE id = $1 AND is_active = TRUE',
        [parsed.data.categoryId],
      );
      if (!category.rowCount) throw httpError(400, 'Select an active product category.');
    }
    const columns = {
      name: 'name',
      brand: 'brand',
      model: 'model',
      categoryId: 'category_id',
      description: 'description',
      specifications: 'specifications',
    };
    const keys = Object.keys(parsed.data);
    const assignments = keys.map((key, index) => (
      `${columns[key]} = $${index + 1}${key === 'specifications' ? '::jsonb' : ''}`
    ));
    const values = keys.map((key) => key === 'specifications'
      ? JSON.stringify(parsed.data[key])
      : parsed.data[key]);
    values.push(productId, vendor.id);
    const updated = await database.query(
      `UPDATE products
       SET ${assignments.join(', ')}, approval_status = 'pending',
           rejection_reason = NULL, reviewed_by = NULL, reviewed_at = NULL, updated_at = NOW()
       WHERE id = $${values.length - 1} AND vendor_id = $${values.length}
       RETURNING id, status, approval_status`,
      values,
    );
    if (!updated.rowCount) throw httpError(404, 'Product not found.');
    return res.json({ success: true, data: updated.rows[0] });
  }));

  providerRouter.patch('/products/:id/status', asyncHandler(async (req, res) => {
    const productId = parseId(req.params.id, 'Product ID');
    const parsed = z.object({ status: z.enum(productStatuses) }).strict().safeParse(req.body || {});
    if (!parsed.success) throw httpError(400, 'Product status is invalid.');
    const vendor = await requireOwnVendor(database, req.platformUser.id);
    if (parsed.data.status === 'published') {
      if (vendor.verification_status !== 'verified' || vendor.approval_status !== 'approved') {
        throw httpError(409, 'Provider verification and approval are required before publishing products.');
      }
      const variantResult = await database.query(
        `SELECT COUNT(*)::int AS total FROM product_variants
         WHERE product_id = $1 AND availability_status = 'available'
           AND stock_quantity > reserved_quantity`,
        [productId],
      );
      if (!Number(variantResult.rows[0]?.total)) throw httpError(409, 'Add an available priced variant before publishing.');
    }
    const result = await database.query(
      `UPDATE products
       SET status = $1,
           approval_status = CASE WHEN $1 = 'published' AND approval_status = 'rejected'
             THEN 'pending' ELSE approval_status END,
           rejection_reason = CASE WHEN $1 = 'published' THEN NULL ELSE rejection_reason END,
           updated_at = NOW()
       WHERE id = $2 AND vendor_id = $3
       RETURNING id, status, approval_status`,
      [parsed.data.status, productId, vendor.id],
    );
    if (!result.rowCount) throw httpError(404, 'Product not found.');
    return res.json({ success: true, data: result.rows[0] });
  }));

  providerRouter.delete('/products/:id', asyncHandler(async (req, res) => {
    const productId = parseId(req.params.id, 'Product ID');
    const vendor = await requireOwnVendor(database, req.platformUser.id);
    const result = await database.query(
      `UPDATE products SET status = 'archived', updated_at = NOW()
       WHERE id = $1 AND vendor_id = $2 AND status <> 'archived'
       RETURNING id`,
      [productId, vendor.id],
    );
    if (!result.rowCount) throw httpError(404, 'Product not found.');
    return res.status(204).end();
  }));

  providerRouter.post('/products/:id/variants', asyncHandler(async (req, res) => {
    const productId = parseId(req.params.id, 'Product ID');
    const parsed = variantFieldsSchema.safeParse(req.body || {});
    if (!parsed.success) throw httpError(400, 'Product variant details are invalid.');
    const vendor = await requireOwnVendor(database, req.platformUser.id);
    const owned = await database.query(
      'SELECT id FROM products WHERE id = $1 AND vendor_id = $2 AND status <> $3',
      [productId, vendor.id, 'archived'],
    );
    if (!owned.rowCount) throw httpError(404, 'Product not found.');
    const priceCents = moneyCents(parsed.data.price, 'Variant price');
    try {
      const result = await database.inTransaction(async (transaction) => {
        const inserted = await transaction.query(
          `INSERT INTO product_variants
             (product_id, model, sku, attributes, price, stock_quantity, availability_status)
           VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7)
           RETURNING id, product_id, model, sku, attributes, price, currency,
                     stock_quantity, reserved_quantity, availability_status`,
          [productId, parsed.data.model, parsed.data.sku, JSON.stringify(parsed.data.attributes),
            fromCents(priceCents), parsed.data.stockQuantity, parsed.data.availabilityStatus],
        );
        await transaction.query(
          `UPDATE products
           SET approval_status = 'pending', rejection_reason = NULL, reviewed_by = NULL,
               reviewed_at = NULL, updated_at = NOW()
           WHERE id = $1 AND vendor_id = $2`,
          [productId, vendor.id],
        );
        return inserted;
      });
      return res.status(201).json({ success: true, data: mapVariant(result.rows[0]) });
    } catch (error) {
      if (error.code === '23505') throw httpError(409, 'That SKU is already in use.');
      throw error;
    }
  }));

  providerRouter.patch('/products/:productId/variants/:variantId', asyncHandler(async (req, res) => {
    const productId = parseId(req.params.productId, 'Product ID');
    const variantId = parseId(req.params.variantId, 'Variant ID');
    const parsed = variantFieldsSchema.partial().safeParse(req.body || {});
    if (!parsed.success || !Object.keys(parsed.data).length) throw httpError(400, 'Provide valid variant details to update.');
    const vendor = await requireOwnVendor(database, req.platformUser.id);
    const values = [];
    const assignments = [];
    const columns = {
      model: 'model',
      sku: 'sku',
      attributes: 'attributes',
      price: 'price',
      stockQuantity: 'stock_quantity',
      availabilityStatus: 'availability_status',
    };
    for (const [key, value] of Object.entries(parsed.data)) {
      values.push(key === 'price' ? fromCents(moneyCents(value, 'Variant price'))
        : key === 'attributes' ? JSON.stringify(value) : value);
      assignments.push(`${columns[key]} = $${values.length}${key === 'attributes' ? '::jsonb' : ''}`);
    }
    values.push(variantId, productId, vendor.id);
    try {
      const result = await database.inTransaction(async (transaction) => {
        const updated = await transaction.query(
          `UPDATE product_variants v
           SET ${assignments.join(', ')}, updated_at = NOW()
           FROM products p
           WHERE v.id = $${values.length - 2} AND v.product_id = $${values.length - 1}
             AND p.id = v.product_id AND p.vendor_id = $${values.length}
           RETURNING v.id, v.product_id, v.model, v.sku, v.attributes, v.price, v.currency,
                     v.stock_quantity, v.reserved_quantity, v.availability_status`,
          values,
        );
        if (updated.rowCount) {
          await transaction.query(
            `UPDATE products
             SET approval_status = 'pending', rejection_reason = NULL, reviewed_by = NULL,
                 reviewed_at = NULL, updated_at = NOW()
             WHERE id = $1 AND vendor_id = $2`,
            [productId, vendor.id],
          );
        }
        return updated;
      });
      if (!result.rowCount) throw httpError(404, 'Product variant not found.');
      return res.json({ success: true, data: mapVariant(result.rows[0]) });
    } catch (error) {
      if (error.code === '23505') throw httpError(409, 'That SKU is already in use.');
      if (error.code === '23514') throw httpError(409, 'Stock cannot be lower than inventory already reserved for orders.');
      throw error;
    }
  }));

  providerRouter.delete('/products/:productId/variants/:variantId', asyncHandler(async (req, res) => {
    const productId = parseId(req.params.productId, 'Product ID');
    const variantId = parseId(req.params.variantId, 'Variant ID');
    const vendor = await requireOwnVendor(database, req.platformUser.id);
    const result = await database.inTransaction(async (transaction) => {
      const variant = await transaction.query(
        `SELECT v.id FROM product_variants v
         JOIN products p ON p.id = v.product_id
         WHERE v.id = $1 AND v.product_id = $2 AND p.vendor_id = $3
         FOR UPDATE OF v`,
        [variantId, productId, vendor.id],
      );
      if (!variant.rowCount) return variant;
      const used = await transaction.query(
        `SELECT EXISTS (SELECT 1 FROM product_requests WHERE variant_id = $1)
             OR EXISTS (SELECT 1 FROM product_order_items WHERE variant_id = $1) AS referenced`,
        [variantId],
      );
      if (used.rows[0]?.referenced) {
        throw httpError(409, 'This variant has request or order history and cannot be deleted.');
      }
      const deleted = await transaction.query(
        'DELETE FROM product_variants WHERE id = $1 RETURNING id',
        [variantId],
      );
      if (deleted.rowCount) {
        await transaction.query(
          `UPDATE products
           SET approval_status = 'pending', rejection_reason = NULL, reviewed_by = NULL,
               reviewed_at = NULL, updated_at = NOW()
           WHERE id = $1 AND vendor_id = $2`,
          [productId, vendor.id],
        );
      }
      return deleted;
    });
    if (!result.rowCount) throw httpError(404, 'Product variant not found.');
    return res.status(204).end();
  }));

  providerRouter.get('/product-requests', asyncHandler(async (req, res) => {
    const vendor = await requireOwnVendor(database, req.platformUser.id);
    const status = z.enum([
      'open', 'availability_confirmed', 'quoted', 'rejected', 'accepted', 'cancelled', 'fulfilled',
    ]).optional().safeParse(req.query.status);
    if (!status.success) throw httpError(400, 'Request status filter is invalid.');
    const values = [vendor.id];
    const filter = status.data ? `AND r.status = $${values.push(status.data)}` : '';
    const result = await database.query(
      `SELECT r.id, r.customer_id, r.vendor_id, r.product_id, r.variant_id, r.quantity,
              r.expected_price, r.customer_message, r.delivery_location, r.status,
              r.price_inquiry, r.rejection_reason, r.created_at, r.updated_at,
              p.name AS product_name, v.model AS variant_model, v.sku,
              u.full_name AS customer_name, u.phone AS customer_phone,
              latest.id AS latest_quote_id, latest.revision AS latest_quote_revision,
              latest.unit_price AS latest_quote_unit_price, latest.subtotal AS latest_quote_subtotal,
              latest.delivery_fee AS latest_quote_delivery_fee, latest.additional_fees AS latest_quote_fees,
              latest.total_amount AS latest_quote_total, latest.currency AS latest_quote_currency,
              latest.expires_at AS latest_quote_expires_at, latest.provider_message AS latest_quote_message,
              latest.status AS latest_quote_status
       FROM product_requests r
       JOIN products p ON p.id = r.product_id
       JOIN product_variants v ON v.id = r.variant_id AND v.product_id = r.product_id
       JOIN users u ON u.id = r.customer_id
       LEFT JOIN LATERAL (
         SELECT q.* FROM product_quotations q
         WHERE q.request_id = r.id ORDER BY q.revision DESC LIMIT 1
       ) latest ON TRUE
       WHERE r.vendor_id = $1 ${filter}
       ORDER BY r.created_at DESC, r.id DESC`,
      values,
    );
    return res.json({ success: true, data: result.rows });
  }));

  providerRouter.patch('/product-requests/:id/status', asyncHandler(async (req, res) => {
    const requestId = parseId(req.params.id, 'Product request ID');
    const parsed = z.object({
      status: z.enum(['availability_confirmed', 'rejected']),
      reason: z.string().trim().max(500).optional().default(''),
    }).strict().safeParse(req.body || {});
    if (!parsed.success || (parsed.data.status === 'rejected' && parsed.data.reason.length < 5)) {
      throw httpError(400, 'Choose availability or provide a rejection reason of at least five characters.');
    }
    const vendor = await requireOwnVendor(database, req.platformUser.id);
    const result = await database.inTransaction(async (transaction) => {
      const current = await transaction.query(
        `SELECT id, customer_id, status FROM product_requests
         WHERE id = $1 AND vendor_id = $2 FOR UPDATE`,
        [requestId, vendor.id],
      );
      const request = current.rows[0];
      if (!request) throw httpError(404, 'Product request not found.');
      if (!['open', 'availability_confirmed', 'quoted'].includes(request.status)) {
        throw httpError(409, 'This product request is no longer open.');
      }
      await transaction.query(
        `UPDATE product_requests SET status = $1, rejection_reason = $2, updated_at = NOW()
         WHERE id = $3`,
        [parsed.data.status, parsed.data.status === 'rejected' ? parsed.data.reason : null, requestId],
      );
      await notifyUser(transaction, {
        userId: request.customer_id,
        title: parsed.data.status === 'rejected' ? 'Product request declined' : 'Availability confirmed',
        message: parsed.data.status === 'rejected'
          ? `The provider declined product request #${requestId}.`
          : `The provider confirmed availability for product request #${requestId}.`,
        entityType: 'product_request',
        entityId: requestId,
        key: `product-request-status:${requestId}:${parsed.data.status}`,
        actorId: req.platformUser.id,
      });
      return { id: requestId, status: parsed.data.status };
    });
    return res.json({ success: true, data: result });
  }));

  providerRouter.post('/product-requests/:id/quotations', asyncHandler(async (req, res) => {
    const requestId = parseId(req.params.id, 'Product request ID');
    const parsed = quoteSchema.safeParse(req.body || {});
    if (!parsed.success) throw httpError(400, 'Quotation details are invalid.');
    const vendor = await requireOwnVendor(database, req.platformUser.id);
    const expiry = new Date(parsed.data.expiresAt);
    if (expiry <= new Date() || expiry > new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)) {
      throw httpError(400, 'Quotation expiry must be within the next 30 days.');
    }
    const unitPriceCents = moneyCents(parsed.data.unitPrice, 'Unit price');
    const deliveryFeeCents = moneyCents(parsed.data.deliveryFee, 'Delivery fee', { allowZero: true });
    const fees = parsed.data.additionalFees.map((fee) => ({
      label: fee.label,
      amount: fromCents(moneyCents(fee.amount, 'Additional fee', { allowZero: true })),
    }));
    const additionalCents = fees.reduce((sum, fee) => sum + moneyCents(fee.amount, 'Additional fee', { allowZero: true }), 0);
    const result = await database.inTransaction(async (transaction) => {
      const requestResult = await transaction.query(
        `SELECT id, customer_id, vendor_id, product_id, variant_id, quantity, status
         FROM product_requests WHERE id = $1 AND vendor_id = $2 FOR UPDATE`,
        [requestId, vendor.id],
      );
      const request = requestResult.rows[0];
      if (!request) throw httpError(404, 'Product request not found.');
      if (!['availability_confirmed', 'quoted'].includes(request.status)) {
        throw httpError(409, 'Confirm availability before sending a quotation.');
      }
      if (unitPriceCents > 999999999999 / Number(request.quantity)) {
        throw httpError(400, 'Quotation subtotal is outside the supported range.');
      }
      const subtotalCents = unitPriceCents * Number(request.quantity);
      const totalCents = subtotalCents + deliveryFeeCents + additionalCents;
      if (!Number.isSafeInteger(totalCents) || totalCents <= 0 || totalCents > 999999999999) {
        throw httpError(400, 'Quotation total is outside the supported range.');
      }
      await transaction.query(
        `UPDATE product_quotations SET status = 'superseded'
         WHERE request_id = $1 AND status = 'sent'`,
        [requestId],
      );
      const revisionResult = await transaction.query(
        `SELECT COALESCE(MAX(revision), 0)::int + 1 AS revision
         FROM product_quotations WHERE request_id = $1`,
        [requestId],
      );
      const revision = Number(revisionResult.rows[0]?.revision || 1);
      const created = await transaction.query(
        `INSERT INTO product_quotations
           (request_id, revision, quantity, unit_price, subtotal, delivery_fee,
            additional_fees, total_amount, expires_at, provider_message)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10)
         RETURNING id, request_id, revision, quantity, unit_price, subtotal,
                   delivery_fee, additional_fees, total_amount, currency, expires_at,
                   provider_message, status`,
        [requestId, revision, request.quantity, fromCents(unitPriceCents), fromCents(subtotalCents),
          fromCents(deliveryFeeCents), JSON.stringify(fees), fromCents(totalCents),
          expiry.toISOString(), parsed.data.message],
      );
      await transaction.query(
        `UPDATE product_requests SET status = 'quoted', updated_at = NOW() WHERE id = $1`,
        [requestId],
      );
      await notifyUser(transaction, {
        userId: request.customer_id,
        title: 'Product quotation received',
        message: `A provider sent quotation #${created.rows[0].id} for your product request.`,
        entityType: 'product_quotation',
        entityId: created.rows[0].id,
        key: `product-quotation-sent:${created.rows[0].id}`,
        actorId: req.platformUser.id,
      });
      return created.rows[0];
    });
    return res.status(201).json({ success: true, data: result });
  }));

  providerRouter.get('/product-orders', asyncHandler(async (req, res) => {
    const vendor = await requireOwnVendor(database, req.platformUser.id);
    const rows = await database.query(
      `SELECT o.id, o.quote_id, o.request_id, o.customer_id, o.vendor_id, o.subtotal,
              o.delivery_fee, o.additional_fees, o.total_amount, o.currency, o.status,
              o.reservation_expires_at, o.delivery_reference, o.delivery_message,
              o.created_at, o.updated_at, r.delivery_location, u.full_name AS customer_name,
              i.product_name_snapshot, i.variant_model_snapshot, i.sku_snapshot,
              i.quantity, i.unit_price, i.inventory_status,
              payment.status AS payment_status, payment.provider_reference
       FROM product_orders o
       JOIN product_requests r ON r.id = o.request_id
       JOIN users u ON u.id = o.customer_id
       JOIN product_order_items i ON i.order_id = o.id
       LEFT JOIN LATERAL (
         SELECT p.status, p.provider_reference FROM payments p
         WHERE p.order_id = o.id ORDER BY p.created_at DESC LIMIT 1
       ) payment ON TRUE
       WHERE o.vendor_id = $1
       ORDER BY o.created_at DESC, o.id DESC`,
      [vendor.id],
    );
    return res.json({ success: true, data: rows.rows });
  }));

  providerRouter.patch('/product-orders/:id/status', asyncHandler(async (req, res) => {
    const orderId = parseId(req.params.id, 'Order ID');
    const parsed = z.object({
      status: z.enum(['preparing', 'dispatched', 'delivered', 'completed']),
      deliveryReference: z.string().trim().max(190).optional().default(''),
      message: z.string().trim().max(1000).optional().default(''),
    }).strict().safeParse(req.body || {});
    if (!parsed.success) throw httpError(400, 'Order fulfillment update is invalid.');
    const vendor = await requireOwnVendor(database, req.platformUser.id);
    const allowed = {
      confirmed: ['preparing'],
      preparing: ['dispatched'],
      dispatched: ['delivered'],
      delivered: ['completed'],
    };
    const updated = await database.inTransaction(async (transaction) => {
      const currentResult = await transaction.query(
        `SELECT id, request_id, customer_id, status FROM product_orders
         WHERE id = $1 AND vendor_id = $2 FOR UPDATE`,
        [orderId, vendor.id],
      );
      const order = currentResult.rows[0];
      if (!order) throw httpError(404, 'Order not found.');
      if (!allowed[order.status]?.includes(parsed.data.status)) {
        throw httpError(409, `Order cannot move from ${order.status} to ${parsed.data.status}.`);
      }
      const result = await transaction.query(
        `UPDATE product_orders
         SET status = $1, delivery_reference = COALESCE(NULLIF($2, ''), delivery_reference),
             delivery_message = COALESCE(NULLIF($3, ''), delivery_message), updated_at = NOW()
         WHERE id = $4 RETURNING id, status, delivery_reference, delivery_message`,
        [parsed.data.status, parsed.data.deliveryReference, parsed.data.message, orderId],
      );
      if (parsed.data.status === 'completed') {
        await transaction.query(
          `UPDATE product_requests SET status = 'fulfilled', updated_at = NOW() WHERE id = $1`,
          [order.request_id],
        );
      }
      await notifyUser(transaction, {
        userId: order.customer_id,
        title: 'Order fulfillment update',
        message: `Order #${orderId} is now ${parsed.data.status.replaceAll('_', ' ')}.`,
        entityType: 'product_order',
        entityId: orderId,
        key: `product-order-status:${orderId}:${parsed.data.status}`,
        actorId: req.platformUser.id,
      });
      return result.rows[0];
    });
    return res.json({ success: true, data: updated });
  }));

  customerRouter.use(requirePlatformUser, requireCustomer);

  customerRouter.get('/products', asyncHandler(async (req, res) => {
    const parsed = customerProductListSchema.safeParse(req.query || {});
    if (!parsed.success) throw httpError(400, 'Product list filters are invalid.');
    const { q, categoryId, status, sort, page, pageSize } = parsed.data;
    const orderBy = {
      newest: 'p.created_at DESC, p.id DESC',
      oldest: 'p.created_at ASC, p.id ASC',
      'name-asc': 'p.name ASC, p.id DESC',
      'name-desc': 'p.name DESC, p.id DESC',
      'price-asc': 'v.price ASC NULLS LAST, p.id DESC',
      'price-desc': 'v.price DESC NULLS LAST, p.id DESC',
    }[sort];
    const search = `%${q}%`;
    const filters = `p.customer_id = $1 AND p.status <> 'archived'
      AND ($2::bigint IS NULL OR p.category_id = $2)
      AND ($3::text IS NULL OR ${customerStatusSql} = $3)
      AND ($4 = '%%' OR p.name ILIKE $4 OR p.description ILIKE $4)`;
    const values = [req.platformUser.id, categoryId || null, status || null, search];
    const [products, count, summary] = await Promise.all([
      database.query(
        `${customerProductSelect}
         WHERE ${filters}
         ORDER BY ${orderBy}
         LIMIT $5 OFFSET $6`,
        [...values, pageSize, (page - 1) * pageSize],
      ),
      database.query(
        `SELECT COUNT(*)::int AS total FROM products p WHERE ${filters}`,
        values,
      ),
      database.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE p.status = 'published'
                  AND p.approval_status = 'approved')::int AS active,
                COUNT(*) FILTER (WHERE p.approval_status = 'pending')::int AS pending,
                COUNT(*) FILTER (WHERE NOT (
                  p.status = 'published' AND p.approval_status = 'approved'
                ) AND p.approval_status <> 'pending')::int AS inactive
         FROM products p
         WHERE p.customer_id = $1 AND p.status <> 'archived'`,
        [req.platformUser.id],
      ),
    ]);
    const total = Number(count.rows[0]?.total || 0);
    const summaryRow = summary.rows[0] || {};
    return res.json({
      success: true,
      data: products.rows.map(mapCustomerProduct),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
      stats: {
        total: Number(summaryRow.total || 0),
        active: Number(summaryRow.active || 0),
        inactive: Number(summaryRow.inactive || 0),
        pending: Number(summaryRow.pending || 0),
      },
    });
  }));

  customerRouter.get('/product-categories', asyncHandler(async (req, res) => {
    const result = await database.query(
      `SELECT c.id, c.name, COALESCE(c.description, '') AS description,
              COUNT(p.id)::int AS product_count
       FROM service_categories c
       LEFT JOIN products p ON p.category_id = c.id
         AND p.customer_id = $1 AND p.status <> 'archived'
       WHERE c.is_active = TRUE
       GROUP BY c.id, c.name, c.description, c.display_order
       ORDER BY c.display_order, c.name`,
      [req.platformUser.id],
    );
    return res.json({
      success: true,
      data: result.rows.map((row) => ({
        id: Number(row.id),
        name: row.name,
        description: row.description,
        productCount: Number(row.product_count),
      })),
    });
  }));

  customerRouter.post('/products', asyncHandler(async (req, res) => {
    const parsed = customerProductCreateSchema.safeParse(req.body || {});
    if (!parsed.success) throw httpError(400, 'Product details are invalid.');
    const priceCents = moneyCents(parsed.data.price, 'Product price');
    const price = fromCents(priceCents);
    const status = customerProductStatus(parsed.data.status);
    const customerId = req.platformUser.id;
    const created = await database.inTransaction(async (transaction) => {
      const readByKey = () => transaction.query(
        `SELECT p.id, p.category_id, p.name, p.description, v.price, v.availability_status,
                ${customerStatusSql} AS customer_status
         FROM products p
         LEFT JOIN LATERAL (
           SELECT variant.price, variant.availability_status
           FROM product_variants variant
           WHERE variant.product_id = p.id ORDER BY variant.id LIMIT 1
         ) v ON TRUE
         WHERE p.customer_id = $1 AND p.customer_create_key = $2
         FOR UPDATE OF p`,
        [customerId, parsed.data.idempotencyKey],
      );
      let existing = await readByKey();
      if (existing.rows[0]) {
        assertSameCustomerProduct(existing.rows[0], parsed.data, priceCents);
        return { id: Number(existing.rows[0].id), duplicate: true };
      }

      await requireActiveProductCategory(transaction, parsed.data.categoryId);
      const inserted = await transaction.query(
        `INSERT INTO products
           (vendor_id, customer_id, category_id, name, model, description, status,
            approval_status, customer_create_key)
         VALUES (NULL, $1, $2, $3, 'Standard', $4, $5, $6, $7)
         ON CONFLICT (customer_id, customer_create_key)
           WHERE customer_id IS NOT NULL AND customer_create_key IS NOT NULL
         DO NOTHING
         RETURNING id`,
        [customerId, parsed.data.categoryId, parsed.data.name, parsed.data.description,
          status.status, status.approvalStatus, parsed.data.idempotencyKey],
      );
      if (!inserted.rows[0]) {
        existing = await readByKey();
        if (!existing.rows[0]) throw httpError(409, 'The product could not be created. Please try again.');
        assertSameCustomerProduct(existing.rows[0], parsed.data, priceCents);
        return { id: Number(existing.rows[0].id), duplicate: true };
      }

      const productId = Number(inserted.rows[0].id);
      await transaction.query(
        `INSERT INTO product_variants
           (product_id, model, sku, price, currency, stock_quantity, availability_status)
         VALUES ($1, 'Standard', $2, $3, 'ETB', 1, $4)`,
        [productId, `CUST-${randomUUID()}`, price, parsed.data.availability],
      );
      return { id: productId, duplicate: false };
    });
    const product = await loadCustomerProduct(database, created.id, customerId);
    if (!product) throw httpError(500, 'The saved product could not be loaded.');
    return res.status(created.duplicate ? 200 : 201).json({ success: true, data: product });
  }));

  customerRouter.get('/products/:id/image', asyncHandler(async (req, res) => {
    const productId = parseId(req.params.id, 'Product ID');
    const result = await database.query(
      `SELECT image.content, image.content_type, image.file_size
       FROM customer_product_images image
       JOIN products p ON p.id = image.product_id AND p.customer_id = image.customer_id
       WHERE image.product_id = $1 AND image.customer_id = $2 AND p.status <> 'archived'`,
      [productId, req.platformUser.id],
    );
    const image = result.rows[0];
    if (!image) throw httpError(404, 'Product image not found.');
    res.set({
      'Cache-Control': 'private, no-store',
      'Content-Length': String(image.file_size),
      'Content-Type': image.content_type,
      'X-Content-Type-Options': 'nosniff',
    });
    return res.send(image.content);
  }));

  customerRouter.post(
    '/products/:id/image',
    profilePhotoUploadParser(express),
    asyncHandler(async (req, res) => {
      const productId = parseId(req.params.id, 'Product ID');
      const owned = await database.query(
        `SELECT id FROM products
         WHERE id = $1 AND customer_id = $2 AND status <> 'archived'`,
        [productId, req.platformUser.id],
      );
      if (!owned.rowCount) throw httpError(404, 'Product not found.');
      const contentType = (req.get('content-type') || '').split(';', 1)[0].trim().toLowerCase();
      const validation = validateProfilePhoto(contentType, req.body);
      if (!validation.valid) throw httpError(400, validation.error);
      await database.query(
        `INSERT INTO customer_product_images (product_id, customer_id, content_type, file_size, content)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (product_id) DO UPDATE
         SET content_type = EXCLUDED.content_type, file_size = EXCLUDED.file_size,
             content = EXCLUDED.content, updated_at = CURRENT_TIMESTAMP`,
        [productId, req.platformUser.id, contentType, req.body.length, req.body],
      );
      return res.status(201).json({
        success: true,
        data: { imageUrl: `/api/customer/products/${productId}/image` },
      });
    }),
  );

  customerRouter.get('/products/:id', asyncHandler(async (req, res) => {
    const productId = parseId(req.params.id, 'Product ID');
    const product = await loadCustomerProduct(database, productId, req.platformUser.id);
    if (!product) throw httpError(404, 'Product not found.');
    return res.json({ success: true, data: product });
  }));

  customerRouter.put('/products/:id', asyncHandler(async (req, res) => {
    const productId = parseId(req.params.id, 'Product ID');
    const parsed = customerProductFieldsSchema.safeParse(req.body || {});
    if (!parsed.success) throw httpError(400, 'Product details are invalid.');
    const price = fromCents(moneyCents(parsed.data.price, 'Product price'));
    const status = customerProductStatus(parsed.data.status);
    const updated = await database.inTransaction(async (transaction) => {
      await requireActiveProductCategory(transaction, parsed.data.categoryId);
      const result = await transaction.query(
        `UPDATE products
         SET category_id = $1, name = $2, description = $3, status = $4,
             approval_status = $5, rejection_reason = NULL, reviewed_by = NULL,
             reviewed_at = NULL, updated_at = CURRENT_TIMESTAMP
         WHERE id = $6 AND customer_id = $7 AND status <> 'archived'
         RETURNING id`,
        [parsed.data.categoryId, parsed.data.name, parsed.data.description,
          status.status, status.approvalStatus, productId, req.platformUser.id],
      );
      if (!result.rows[0]) throw httpError(404, 'Product not found.');
      const variant = await transaction.query(
        `SELECT id FROM product_variants
         WHERE product_id = $1 ORDER BY id LIMIT 1 FOR UPDATE`,
        [productId],
      );
      if (variant.rows[0]) {
        await transaction.query(
          `UPDATE product_variants
           SET price = $1, availability_status = $2, updated_at = CURRENT_TIMESTAMP
           WHERE id = $3 AND product_id = $4`,
          [price, parsed.data.availability, variant.rows[0].id, productId],
        );
      } else {
        await transaction.query(
          `INSERT INTO product_variants
             (product_id, model, sku, price, currency, stock_quantity, availability_status)
           VALUES ($1, 'Standard', $2, $3, 'ETB', 1, $4)`,
          [productId, `CUST-${randomUUID()}`, price, parsed.data.availability],
        );
      }
      return Number(result.rows[0].id);
    });
    const product = await loadCustomerProduct(database, updated, req.platformUser.id);
    if (!product) throw httpError(500, 'The updated product could not be loaded.');
    return res.json({ success: true, data: product });
  }));

  customerRouter.delete('/products/:id', asyncHandler(async (req, res) => {
    const productId = parseId(req.params.id, 'Product ID');
    const result = await database.query(
      `UPDATE products SET status = 'archived', updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND customer_id = $2 AND status <> 'archived'
       RETURNING id`,
      [productId, req.platformUser.id],
    );
    if (!result.rows[0]) throw httpError(404, 'Product not found.');
    return res.status(204).end();
  }));

  customerRouter.post('/product-requests', asyncHandler(async (req, res) => {
    const parsed = customerRequestSchema.safeParse(req.body || {});
    if (!parsed.success) throw httpError(400, 'Product request details are invalid.');
    const requestKey = parsed.data.idempotencyKey;
    const expectedPriceCents = parsed.data.expectedPrice === undefined
      ? null
      : moneyCents(parsed.data.expectedPrice, 'Expected price', { allowZero: true });
    const priceInquiry = parsed.data.priceInquiry || expectedPriceCents === null;
    const created = await database.inTransaction(async (transaction) => {
      const existing = await transaction.query(
        `SELECT id, customer_id, product_id, variant_id, quantity, expected_price,
                price_inquiry, customer_message, delivery_location
         FROM product_requests WHERE request_key = $1 FOR UPDATE`,
        [requestKey],
      );
      if (existing.rowCount) {
        const row = existing.rows[0];
        if (Number(row.customer_id) !== Number(req.platformUser.id)
          || Number(row.product_id) !== parsed.data.productId
          || Number(row.variant_id) !== parsed.data.variantId
          || Number(row.quantity) !== parsed.data.quantity
          || (row.expected_price === null ? null : toCents(row.expected_price)) !== expectedPriceCents
          || row.price_inquiry !== priceInquiry
          || row.customer_message !== parsed.data.message
          || row.delivery_location !== parsed.data.deliveryLocation.trim()) {
          throw httpError(409, 'This request key has already been used for different request details.');
        }
        return { id: Number(row.id), duplicate: true };
      }
      const listing = await transaction.query(
        `SELECT p.id, p.vendor_id, v.id AS variant_id,
                v.stock_quantity - v.reserved_quantity AS available_quantity,
                vp.user_id AS provider_user_id
         FROM products p
         JOIN product_variants v ON v.product_id = p.id
         JOIN vendor_profiles vp ON vp.id = p.vendor_id
         JOIN users u ON u.id = vp.user_id AND u.status = 'active'
         LEFT JOIN service_categories sc ON sc.id = p.category_id AND sc.is_active = TRUE
         WHERE p.id = $1 AND v.id = $2 AND p.status = 'published'
           AND p.approval_status = 'approved' AND vp.verification_status = 'verified'
           AND vp.approval_status = 'approved' AND v.availability_status = 'available'
           AND (p.category_id IS NULL OR sc.id IS NOT NULL)
         FOR UPDATE OF p, v`,
        [parsed.data.productId, parsed.data.variantId],
      );
      const product = listing.rows[0];
      if (!product) throw httpError(404, 'Product variant is not available.');
      if (Number(product.available_quantity) < parsed.data.quantity) {
        throw httpError(409, 'The requested quantity is not currently available.');
      }
      const result = await transaction.query(
        `INSERT INTO product_requests
           (customer_id, vendor_id, product_id, variant_id, quantity, expected_price, price_inquiry,
            customer_message, delivery_location, request_key)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING id`,
        [req.platformUser.id, product.vendor_id, parsed.data.productId, parsed.data.variantId,
          parsed.data.quantity, expectedPriceCents === null ? null : fromCents(expectedPriceCents),
          priceInquiry,
          parsed.data.message, parsed.data.deliveryLocation.trim(), requestKey],
      );
      const requestId = Number(result.rows[0].id);
      await notifyUser(transaction, {
        userId: product.provider_user_id,
        title: 'New product request',
        message: `A customer submitted product request #${requestId}.`,
        entityType: 'product_request',
        entityId: requestId,
        key: `product-request-created:${requestId}`,
        actorId: req.platformUser.id,
      });
      return { id: requestId, duplicate: false };
    });
    return res.status(created.duplicate ? 200 : 201).json({ success: true, data: created });
  }));

  customerRouter.get('/product-requests', asyncHandler(async (req, res) => {
    const result = await database.query(
      `SELECT r.id, r.product_id, r.variant_id, r.quantity, r.expected_price, r.price_inquiry,
              r.customer_message, r.delivery_location, r.status, r.rejection_reason,
              r.created_at, r.updated_at, p.name AS product_name, p.brand, p.model,
              v.model AS variant_model, v.sku, vp.business_name AS vendor_name,
              latest.id AS latest_quote_id, latest.revision AS latest_quote_revision,
              latest.unit_price AS latest_quote_unit_price, latest.subtotal AS latest_quote_subtotal,
              latest.delivery_fee AS latest_quote_delivery_fee, latest.additional_fees AS latest_quote_fees,
              latest.total_amount AS latest_quote_total, latest.currency AS latest_quote_currency,
              latest.expires_at AS latest_quote_expires_at, latest.provider_message AS latest_quote_message,
              latest.status AS latest_quote_status
       FROM product_requests r
       JOIN products p ON p.id = r.product_id
       JOIN product_variants v ON v.id = r.variant_id AND v.product_id = r.product_id
       JOIN vendor_profiles vp ON vp.id = r.vendor_id
       LEFT JOIN LATERAL (
         SELECT q.* FROM product_quotations q
         WHERE q.request_id = r.id ORDER BY q.revision DESC LIMIT 1
       ) latest ON TRUE
       WHERE r.customer_id = $1 ORDER BY r.created_at DESC, r.id DESC`,
      [req.platformUser.id],
    );
    return res.json({ success: true, data: result.rows });
  }));

  customerRouter.patch('/product-quotations/:id/decision', asyncHandler(async (req, res) => {
    const quoteId = parseId(req.params.id, 'Quotation ID');
    const parsed = z.object({ status: z.enum(['accepted', 'declined']) }).strict().safeParse(req.body || {});
    if (!parsed.success) throw httpError(400, 'Quotation decision is invalid.');
    const result = await database.inTransaction(async (transaction) => {
      const quoteResult = await transaction.query(
        `SELECT q.id, q.request_id, q.revision, q.quantity, q.unit_price, q.subtotal,
                q.delivery_fee, q.additional_fees, q.total_amount, q.currency, q.expires_at, q.status,
                r.customer_id, r.vendor_id, r.product_id, r.variant_id, r.status AS request_status,
                p.name AS product_name, v.model AS variant_model, v.sku,
                vp.user_id AS provider_user_id
         FROM product_quotations q
         JOIN product_requests r ON r.id = q.request_id
         JOIN products p ON p.id = r.product_id
         JOIN product_variants v ON v.id = r.variant_id AND v.product_id = r.product_id
         JOIN vendor_profiles vp ON vp.id = r.vendor_id
         WHERE q.id = $1 AND r.customer_id = $2
         FOR UPDATE OF q, r, v`,
        [quoteId, req.platformUser.id],
      );
      const quote = quoteResult.rows[0];
      if (!quote) throw httpError(404, 'Quotation not found.');
      if (quote.status === 'sent' && new Date(quote.expires_at) <= new Date()) {
          await transaction.query(`UPDATE product_quotations SET status = 'expired' WHERE id = $1`, [quoteId]);
          await transaction.query(
            `UPDATE product_requests SET status = 'availability_confirmed', updated_at = NOW()
             WHERE id = $1 AND status = 'quoted'`,
            [quote.request_id],
          );
          return { expired: true };
      }
      if (quote.status !== 'sent') {
        throw httpError(409, 'This quotation has expired or is no longer awaiting a decision.');
      }
      const latest = await transaction.query(
        `SELECT id FROM product_quotations WHERE request_id = $1
         ORDER BY revision DESC LIMIT 1`,
        [quote.request_id],
      );
      if (Number(latest.rows[0]?.id) !== Number(quoteId)) {
        throw httpError(409, 'Only the latest quotation can be accepted or declined.');
      }
      if (parsed.data.status === 'declined') {
        await transaction.query(`UPDATE product_quotations SET status = 'declined' WHERE id = $1`, [quoteId]);
        await transaction.query(
          `UPDATE product_requests SET status = 'availability_confirmed', updated_at = NOW()
           WHERE id = $1`,
          [quote.request_id],
        );
        await notifyUser(transaction, {
          userId: quote.provider_user_id,
          title: 'Product quotation declined',
          message: `The customer declined quotation #${quoteId}.`,
          entityType: 'product_quotation',
          entityId: quoteId,
          key: `product-quotation-decision:${quoteId}:declined`,
          actorId: req.platformUser.id,
        });
        return { id: quoteId, status: 'declined', orderId: null };
      }
      const reserved = await transaction.query(
        `UPDATE product_variants
         SET reserved_quantity = reserved_quantity + $1, updated_at = NOW()
         WHERE id = $2 AND product_id = $3 AND availability_status = 'available'
           AND stock_quantity - reserved_quantity >= $1
         RETURNING id`,
        [quote.quantity, quote.variant_id, quote.product_id],
      );
      if (!reserved.rowCount) throw httpError(409, 'The quoted quantity is no longer available.');
      await transaction.query(
        `UPDATE product_quotations SET status = 'accepted' WHERE id = $1`,
        [quoteId],
      );
      await transaction.query(
        `UPDATE product_requests SET status = 'accepted', updated_at = NOW() WHERE id = $1`,
        [quote.request_id],
      );
      const orderResult = await transaction.query(
        `INSERT INTO product_orders
           (quote_id, request_id, customer_id, vendor_id, subtotal, delivery_fee,
            additional_fees, total_amount, currency, status, reservation_expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, 'awaiting_payment', NOW() + INTERVAL '30 minutes')
         ON CONFLICT (quote_id) DO NOTHING
         RETURNING id`,
        [quoteId, quote.request_id, quote.customer_id, quote.vendor_id, quote.subtotal,
          quote.delivery_fee, JSON.stringify(quote.additional_fees || []), quote.total_amount, quote.currency],
      );
      const orderId = Number(orderResult.rows[0]?.id);
      if (!orderId) throw httpError(409, 'An order already exists for this quotation.');
      await transaction.query(
        `INSERT INTO product_order_items
           (order_id, product_id, variant_id, product_name_snapshot, variant_model_snapshot,
            sku_snapshot, quantity, unit_price, subtotal)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [orderId, quote.product_id, quote.variant_id, quote.product_name, quote.variant_model,
          quote.sku, quote.quantity, quote.unit_price, quote.subtotal],
      );
      await transaction.query(
        `INSERT INTO product_stock_movements
           (variant_id, order_id, actor_id, movement_type, quantity, note)
         VALUES ($1, $2, $3, 'reserved', $4, 'Inventory reserved for accepted quotation')`,
        [quote.variant_id, orderId, req.platformUser.id, quote.quantity],
      );
      await notifyUser(transaction, {
        userId: quote.provider_user_id,
        title: 'Product quotation accepted',
        message: `The customer accepted quotation #${quoteId}; order #${orderId} is awaiting payment.`,
        entityType: 'product_order',
        entityId: orderId,
        key: `product-order-created:${orderId}`,
        actorId: req.platformUser.id,
      });
      return { id: quoteId, status: 'accepted', orderId };
    });
    if (result.expired) {
      return res.status(409).json({ error: 'This quotation has expired. Ask the provider for a new quotation.' });
    }
    return res.json({ success: true, data: result });
  }));

  customerRouter.get('/product-orders', asyncHandler(async (req, res) => {
    const result = await database.query(
      `SELECT o.id, o.quote_id, o.request_id, o.vendor_id, o.subtotal, o.delivery_fee,
              o.additional_fees, o.total_amount, o.currency, o.status, o.reservation_expires_at,
              o.delivery_reference, o.delivery_message, o.created_at, o.updated_at,
              r.delivery_location, vp.business_name AS vendor_name, u.phone AS vendor_phone,
              i.product_id, i.variant_id, i.product_name_snapshot, i.variant_model_snapshot,
              i.sku_snapshot, i.quantity, i.unit_price, i.inventory_status,
              payment.id AS payment_id, payment.status AS payment_status,
              payment.provider_reference, payment.checkout_url
       FROM product_orders o
       JOIN product_requests r ON r.id = o.request_id
       JOIN vendor_profiles vp ON vp.id = o.vendor_id
       JOIN users u ON u.id = vp.user_id
       JOIN product_order_items i ON i.order_id = o.id
       LEFT JOIN LATERAL (
         SELECT p.id, p.status, p.provider_reference, p.checkout_url
         FROM payments p WHERE p.order_id = o.id
         ORDER BY p.created_at DESC LIMIT 1
       ) payment ON TRUE
       WHERE o.customer_id = $1 ORDER BY o.created_at DESC, o.id DESC`,
      [req.platformUser.id],
    );
    return res.json({ success: true, data: result.rows });
  }));

  customerRouter.post('/product-orders/:id/cancel', asyncHandler(async (req, res) => {
    const orderId = parseId(req.params.id, 'Order ID');
    const result = await database.inTransaction(async (transaction) => {
      const orderResult = await transaction.query(
        `SELECT o.id, o.request_id, o.status, o.vendor_id,
                EXISTS (SELECT 1 FROM payments p WHERE p.order_id = o.id
                  AND p.status IN ('pending', 'authorized')) AS payment_pending
         FROM product_orders o
         WHERE o.id = $1 AND o.customer_id = $2 FOR UPDATE OF o`,
        [orderId, req.platformUser.id],
      );
      const order = orderResult.rows[0];
      if (!order) throw httpError(404, 'Order not found.');
      if (order.status !== 'awaiting_payment' || order.payment_pending) {
        throw httpError(409, 'An order can only be cancelled before payment is initiated or after the pending payment is resolved.');
      }
      await releaseOrderInventory(transaction, orderId, req.platformUser.id, 'Customer cancelled before payment');
      await transaction.query(
        `UPDATE product_orders SET status = 'cancelled', updated_at = NOW() WHERE id = $1`,
        [orderId],
      );
      await transaction.query(
        `UPDATE product_requests SET status = 'cancelled', updated_at = NOW() WHERE id = $1`,
        [order.request_id],
      );
      const vendor = await transaction.query(
        'SELECT user_id FROM vendor_profiles WHERE id = $1',
        [order.vendor_id],
      );
      if (vendor.rows[0]) {
        await notifyUser(transaction, {
          userId: vendor.rows[0].user_id,
          title: 'Product order cancelled',
          message: `Customer cancelled product order #${orderId}.`,
          entityType: 'product_order',
          entityId: orderId,
          key: `product-order-cancelled:${orderId}`,
          actorId: req.platformUser.id,
        });
      }
      return { id: orderId, status: 'cancelled' };
    });
    return res.json({ success: true, data: result });
  }));

  customerRouter.get('/product-payments', asyncHandler(async (req, res) => {
    const result = await database.query(
      `SELECT p.id, p.order_id, p.amount, p.currency, p.provider, p.provider_reference,
              p.provider_transaction_id, p.status, p.created_at, p.verified_at,
              o.total_amount, o.status AS order_status,
              i.product_name_snapshot, i.variant_model_snapshot, i.quantity,
              vp.business_name AS vendor_name
       FROM payments p
       JOIN product_orders o ON o.id = p.order_id
       JOIN product_order_items i ON i.order_id = o.id
       JOIN vendor_profiles vp ON vp.id = o.vendor_id
       WHERE o.customer_id = $1 ORDER BY p.created_at DESC, p.id DESC`,
      [req.platformUser.id],
    );
    return res.json({ success: true, data: result.rows });
  }));

  customerRouter.post('/product-payments/:id/refunds', refundRequestLimiter, asyncHandler(async (req, res) => {
    const paymentId = parseId(req.params.id, 'Payment ID');
    const input = z.object({
      amount: z.union([z.string().trim().max(13), z.number().finite()]),
      reason: z.string().trim().min(5).max(1000),
      idempotencyKey: z.string().uuid(),
    }).strict().safeParse(req.body || {});
    if (!input.success) throw httpError(400, 'A valid refund amount, reason, and idempotency key are required.');
    const refund = await createPostgresRefundRequest(database, {
      paymentId,
      requesterId: req.platformUser.id,
      ...input.data,
      ip: req.ip,
    });
    return res.status(refund.duplicate ? 200 : 201).json({ success: true, data: refund });
  }));

  customerRouter.post('/product-orders/:orderId/payments', initiateLimiter, asyncHandler(async (req, res) => {
    const orderId = parseId(req.params.orderId, 'Order ID');
    const input = z.object({
      provider: z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),
      idempotencyKey: z.string().uuid(),
    }).strict().safeParse(req.body || {});
    if (!input.success) throw httpError(400, 'A valid payment provider and idempotency key are required.');
    const providerName = input.data.provider.toLowerCase();
    const provider = paymentProviders[providerName];
    if (!provider || provider.name.toLowerCase() !== providerName
      || typeof provider.initiatePayment !== 'function') {
      throw httpError(503, 'The selected payment provider is not configured.');
    }
    const transactionReference = `EH-${randomUUID()}`;
    const initiated = await database.inTransaction(async (transaction) => {
      const existingResult = await transaction.query(
        `SELECT p.id, p.order_id, p.amount, p.currency, p.provider, p.provider_reference,
                p.status, p.checkout_url, o.customer_id
         FROM payments p JOIN product_orders o ON o.id = p.order_id
         WHERE p.idempotency_key = $1 FOR UPDATE OF p`,
        [input.data.idempotencyKey],
      );
      const existing = existingResult.rows[0];
      if (existing) {
        if (Number(existing.order_id) !== orderId || Number(existing.customer_id) !== Number(req.platformUser.id)
          || String(existing.provider).toLowerCase() !== providerName) {
          throw httpError(409, 'This idempotency key was already used for a different payment.');
        }
        return { existing: true, payment: existing };
      }
      const orderResult = await transaction.query(
        `SELECT o.id, o.customer_id, o.total_amount, o.currency, o.status,
                o.reservation_expires_at, r.delivery_location,
                i.variant_id, i.quantity, i.inventory_status,
                p.status AS provider_payment_status,
                u.full_name, u.email, u.phone, vp.business_name AS vendor_name
         FROM product_orders o
         JOIN product_requests r ON r.id = o.request_id
         JOIN product_order_items i ON i.order_id = o.id
         JOIN users u ON u.id = o.customer_id
         JOIN vendor_profiles vp ON vp.id = o.vendor_id
         LEFT JOIN LATERAL (
           SELECT status FROM payments WHERE order_id = o.id
             AND status IN ('pending', 'authorized') ORDER BY created_at DESC LIMIT 1
         ) p ON TRUE
         WHERE o.id = $1 AND o.customer_id = $2 FOR UPDATE OF o, i`,
        [orderId, req.platformUser.id],
      );
      const order = orderResult.rows[0];
      if (!order) throw httpError(404, 'Order not found.');
      if (order.status !== 'awaiting_payment') throw httpError(409, 'This order is not awaiting payment.');
      if (order.provider_payment_status) {
        throw httpError(409, 'A payment is already pending for this order. Verify it before retrying.');
      }
      const amountCents = moneyCents(order.total_amount, 'Order total');
      if (String(order.currency).trim().toUpperCase() !== 'ETB') {
        throw httpError(409, 'This order currency is not eligible for online payment.');
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(order.email || ''))) {
        throw httpError(409, 'A valid customer email address is required by the payment provider.');
      }
      if (order.reservation_expires_at && new Date(order.reservation_expires_at) <= new Date()) {
        await releaseOrderInventory(transaction, orderId, req.platformUser.id, 'Inventory reservation expired');
        const reserve = await transaction.query(
          `UPDATE product_variants
           SET reserved_quantity = reserved_quantity + $1, updated_at = NOW()
           WHERE id = $2 AND availability_status = 'available'
             AND stock_quantity - reserved_quantity >= $1
           RETURNING id`,
          [order.quantity, order.variant_id],
        );
        if (!reserve.rowCount) throw httpError(409, 'The product is no longer available in the requested quantity.');
        await transaction.query(
          `UPDATE product_order_items SET inventory_status = 'reserved' WHERE order_id = $1`,
          [orderId],
        );
        await transaction.query(
          `INSERT INTO product_stock_movements
             (variant_id, order_id, actor_id, movement_type, quantity, note)
           VALUES ($1, $2, $3, 'reserved', $4, 'Inventory reservation renewed for payment')`,
          [order.variant_id, orderId, req.platformUser.id, order.quantity],
        );
      }
      const returnUrl = paymentReturnUrl(transactionReference);
      const created = await transaction.query(
        `INSERT INTO payments
           (booking_id, order_id, amount, currency, provider, provider_reference,
            status, payment_method, idempotency_key)
         VALUES (NULL, $1, $2, 'ETB', $3, $4, 'pending', $3, $5)
         RETURNING id, order_id, amount, currency, provider, provider_reference, status, checkout_url`,
        [orderId, fromCents(amountCents), providerName, transactionReference, input.data.idempotencyKey],
      );
      await transaction.query(
        `UPDATE product_orders SET reservation_expires_at = NULL, updated_at = NOW() WHERE id = $1`,
        [orderId],
      );
      await transaction.query(
        `INSERT INTO payment_history (payment_id, actor_id, action, to_status, details)
         VALUES ($1, $2, 'payment.initiated', 'pending', $3::jsonb)`,
        [created.rows[0].id, req.platformUser.id, JSON.stringify({
          orderId, provider: providerName, amount: fromCents(amountCents), currency: 'ETB',
        })],
      );
      await transaction.query(
        `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details, ip_address, request_id)
         VALUES ($1, 'payment.initiated', 'product_order_payment', $2, $3::jsonb, $4, $5)`,
        [req.platformUser.id, String(created.rows[0].id), JSON.stringify({ orderId, provider: providerName }),
          req.ip || null, req.requestId || null],
      );
      return {
        existing: false,
        payment: created.rows[0],
        customer: { fullName: order.full_name, email: order.email, phone: order.phone },
        description: `${order.vendor_name} product order #${orderId}`,
        returnUrl,
      };
    });
    if (initiated.existing) {
      return res.json({
        success: true,
        data: {
          id: Number(initiated.payment.id),
          status: initiated.payment.status,
          transactionReference: initiated.payment.provider_reference,
          checkoutUrl: initiated.payment.checkout_url || null,
          duplicate: true,
        },
      });
    }
    const nameParts = String(initiated.customer.fullName || '').trim().split(/\s+/).filter(Boolean);
    let providerResult;
    try {
      providerResult = await provider.initiatePayment({
        amount: String(initiated.payment.amount),
        currency: 'ETB',
        email: initiated.customer.email,
        firstName: nameParts[0] || 'EventHub',
        lastName: nameParts.slice(1).join(' ') || nameParts[0] || 'Customer',
        phoneNumber: formatPhoneNumber(initiated.customer.phone),
        transactionReference: initiated.payment.provider_reference,
        returnUrl: initiated.returnUrl,
        description: initiated.description,
        idempotencyKey: input.data.idempotencyKey,
      });
    } catch {
      await database.inTransaction((transaction) => transaction.query(
        `INSERT INTO payment_history (payment_id, actor_id, action, to_status, details)
         VALUES ($1, $2, 'payment.initiation_unconfirmed', 'pending', $3::jsonb)`,
        [initiated.payment.id, req.platformUser.id, JSON.stringify({ provider: providerName })],
      ));
      return res.status(502).json({
        error: 'The provider could not confirm checkout initiation. The payment remains pending; verify its status before trying again.',
        data: {
          id: Number(initiated.payment.id),
          status: 'pending',
          transactionReference: initiated.payment.provider_reference,
          needsVerification: true,
        },
      });
    }
    let checkoutUrl;
    try {
      checkoutUrl = new URL(providerResult?.checkoutUrl);
    } catch {
      throw httpError(502, 'The provider returned an invalid checkout URL. The payment remains pending for reconciliation.');
    }
    if (checkoutUrl.protocol !== 'https:') {
      throw httpError(502, 'The provider returned an insecure checkout URL. The payment remains pending for reconciliation.');
    }
    await database.inTransaction(async (transaction) => {
      const saved = await transaction.query(
        `UPDATE payments SET checkout_url = $1
         WHERE id = $2 AND status = 'pending' RETURNING id`,
        [checkoutUrl.toString(), initiated.payment.id],
      );
      if (!saved.rowCount) throw httpError(409, 'Payment state changed before checkout could be saved.');
      await transaction.query(
        `INSERT INTO payment_history (payment_id, actor_id, action, to_status, details)
         VALUES ($1, $2, 'payment.checkout_created', 'pending', $3::jsonb)`,
        [initiated.payment.id, req.platformUser.id, JSON.stringify({ provider: providerName })],
      );
    });
    return res.status(201).json({
      success: true,
      data: {
        id: Number(initiated.payment.id),
        status: 'pending',
        transactionReference: initiated.payment.provider_reference,
        checkoutUrl: checkoutUrl.toString(),
        duplicate: false,
      },
    });
  }));

  customerRouter.post('/product-payments/:id/verify', asyncHandler(async (req, res) => {
    const paymentId = parseId(req.params.id, 'Payment ID');
    const result = await database.query(
      `SELECT p.id, p.order_id, p.amount, p.currency, p.provider, p.provider_reference, p.status
       FROM payments p JOIN product_orders o ON o.id = p.order_id
       WHERE p.id = $1 AND o.customer_id = $2`,
      [paymentId, req.platformUser.id],
    );
    const payment = result.rows[0];
    if (!payment) throw httpError(404, 'Payment not found.');
    if (['paid', 'partially_refunded', 'refund_pending', 'failed', 'cancelled', 'refunded'].includes(payment.status)) {
      return res.json({ success: true, data: { id: Number(payment.id), status: payment.status } });
    }
    const provider = paymentProviders[String(payment.provider || '').toLowerCase()];
    if (!provider || typeof provider.verifyPayment !== 'function') {
      throw httpError(503, 'The payment provider is unavailable for transaction verification.');
    }
    let verified;
    try {
      verified = await provider.verifyPayment({ transactionReference: payment.provider_reference });
    } catch {
      throw httpError(502, 'The payment provider could not verify this transaction. Its status remains unchanged.');
    }
    if (verified?.transactionReference !== payment.provider_reference
      || toCents(verified?.amount) !== toCents(payment.amount)
      || String(verified?.currency || '').toUpperCase() !== String(payment.currency).trim().toUpperCase()) {
      throw httpError(409, 'Provider verification does not match the recorded payment.');
    }
    if (!verified.type) {
      return res.status(202).json({
        success: true,
        data: { id: Number(payment.id), status: payment.status, verificationPending: true },
      });
    }
    const processed = await processVerifiedPostgresProviderEvent(database, provider, verified);
    const current = await database.query('SELECT status FROM payments WHERE id = $1', [payment.id]);
    return res.json({
      success: true,
      data: {
        id: Number(payment.id),
        status: current.rows[0]?.status || payment.status,
        duplicate: processed.duplicate,
      },
    });
  }));

  providerRouter.get('/product-payments', asyncHandler(async (req, res) => {
    const vendor = await requireOwnVendor(database, req.platformUser.id);
    const result = await database.query(
      `SELECT p.id, p.order_id, p.amount, p.currency, p.provider, p.provider_reference,
              p.provider_transaction_id, p.status, p.created_at, p.verified_at,
              o.status AS order_status, i.product_name_snapshot, i.variant_model_snapshot,
              i.quantity, u.full_name AS customer_name
       FROM payments p
       JOIN product_orders o ON o.id = p.order_id
       JOIN product_order_items i ON i.order_id = o.id
       JOIN users u ON u.id = o.customer_id
       WHERE o.vendor_id = $1 ORDER BY p.created_at DESC, p.id DESC`,
      [vendor.id],
    );
    return res.json({ success: true, data: result.rows });
  }));

  adminRouter.use('/products', requirePermission('services.approve'));

  adminRouter.get('/products', asyncHandler(async (req, res) => {
    const status = z.enum(['pending', 'approved', 'rejected']).optional().safeParse(req.query.status);
    if (!status.success) throw httpError(400, 'Product approval filter is invalid.');
    const values = [];
    const filter = status.data ? `WHERE p.approval_status = $${values.push(status.data)}` : '';
    const result = await database.query(
      `SELECT p.id, p.name, p.brand, p.model, p.status, p.approval_status, p.rejection_reason,
              p.created_at, vp.business_name AS vendor_name, vp.verification_status,
              u.status AS provider_status, COALESCE(sc.service_menu_name, sc.name) AS category
       FROM products p
       JOIN vendor_profiles vp ON vp.id = p.vendor_id
       JOIN users u ON u.id = vp.user_id
       LEFT JOIN service_categories sc ON sc.id = p.category_id
       ${filter}
       ORDER BY p.created_at DESC, p.id DESC`,
      values,
    );
    return res.json({ success: true, data: result.rows });
  }));

  adminRouter.patch('/products/:id/review', asyncHandler(async (req, res) => {
    const productId = parseId(req.params.id, 'Product ID');
    const parsed = z.object({
      status: z.enum(['approved', 'rejected']),
      reason: z.string().trim().max(1000).optional().default(''),
    }).strict().safeParse(req.body || {});
    if (!parsed.success || (parsed.data.status === 'rejected' && parsed.data.reason.length < 5)) {
      throw httpError(400, 'A rejection reason of at least five characters is required.');
    }
    const result = await database.inTransaction(async (transaction) => {
      const updated = await transaction.query(
        `UPDATE products p
         SET approval_status = $1, rejection_reason = $2, reviewed_by = $3,
             reviewed_at = NOW(), updated_at = NOW()
         FROM vendor_profiles vp
         WHERE p.id = $4 AND vp.id = p.vendor_id
         RETURNING p.id, p.name, p.vendor_id, p.status, p.approval_status, vp.user_id`,
        [parsed.data.status, parsed.data.status === 'rejected' ? parsed.data.reason : null,
          req.platformUser.id, productId],
      );
      const product = updated.rows[0];
      if (!product) throw httpError(404, 'Product not found.');
      await transaction.query(
        `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details, ip_address, request_id)
         VALUES ($1, $2, 'product', $3, $4::jsonb, $5, $6)`,
        [req.platformUser.id, `product.${parsed.data.status}`, String(productId),
          JSON.stringify({ reason: parsed.data.reason || '' }), req.ip || null, req.requestId || null],
      );
      await notifyUser(transaction, {
        userId: product.user_id,
        title: 'Product moderation update',
        message: parsed.data.status === 'approved'
          ? `Your product "${product.name}" was approved.`
          : `Your product "${product.name}" was rejected: ${parsed.data.reason}`,
        entityType: 'product',
        entityId: productId,
        key: `product-review:${productId}:${parsed.data.status}:${Date.now()}`,
        actorId: req.platformUser.id,
      });
      return {
        id: Number(product.id),
        status: product.status,
        approvalStatus: product.approval_status,
        rejectionReason: parsed.data.reason || null,
      };
    });
    return res.json({ success: true, data: result });
  }));

  return { publicRouter, providerRouter, customerRouter, adminRouter };
}
