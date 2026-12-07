import { Router } from 'express';
import { z } from 'zod';
import { requirePlatformUser } from '../middleware/requirePlatformUser.js';
import { requirePermission } from '../middleware/rbac.js';

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
});

const querySchema = z.object({
  type: z.enum(['all', 'events', 'services', 'providers']).default('all'),
  q: z.string().trim().max(120).default(''),
  category: z.string().trim().max(120).default(''),
  location: z.string().trim().max(120).default(''),
  dateFrom: dateSchema.optional(),
  dateTo: dateSchema.optional(),
  minPrice: z.coerce.number().finite().min(0).optional(),
  maxPrice: z.coerce.number().finite().min(0).optional(),
  minRating: z.coerce.number().finite().min(0).max(5).optional(),
  sort: z.enum(['newest', 'popular', 'price-low-high', 'price-high-low']).default('newest'),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(12),
}).strict().superRefine((query, context) => {
  if (query.dateFrom && query.dateTo && query.dateTo < query.dateFrom) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['dateTo'], message: 'End date must be on or after the start date.' });
  }
  if (query.minPrice !== undefined && query.maxPrice !== undefined && query.maxPrice < query.minPrice) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['maxPrice'], message: 'Maximum price must be greater than or equal to minimum price.' });
  }
});

const sortOrder = Object.freeze({
  newest: 'created_at DESC, id DESC',
  popular: 'popularity DESC, rating DESC, id DESC',
  'price-low-high': 'price ASC NULLS LAST, id DESC',
  'price-high-low': 'price DESC NULLS LAST, id DESC',
});

const favoriteItemKeySchema = z.string()
  .regex(/^(event|service|provider):[1-9]\d*$/)
  .transform((itemKey) => {
    const [kind, rawId] = itemKey.split(':');
    return { kind, id: Number(rawId), itemKey };
  })
  .refine(({ id }) => Number.isSafeInteger(id), 'Favorite item ID is too large.');

function publicItemsSql() {
  return `WITH public_items AS (
    SELECT 'event'::text AS item_type, e.id, e.title, COALESCE(e.description, e.notes, '') AS description,
           e.event_type AS category, e.city AS location, e.start_date AS event_date, e.budget AS price,
           'ETB'::text AS currency,
           COALESCE((SELECT ROUND(AVG(r.rating), 1) FROM reviews r
             JOIN bookings b ON b.id = r.booking_id
             WHERE b.event_id = e.id AND r.status = 'published'), 0)::numeric AS rating,
           (SELECT COUNT(*)::int FROM reviews r JOIN bookings b ON b.id = r.booking_id
             WHERE b.event_id = e.id AND r.status = 'published') AS review_count,
           e.organizer_id AS provider_id, COALESCE(u.full_name, 'Event organizer') AS provider_name,
           FALSE AS provider_verified, e.cover_image_url AS image_url,
           COALESCE(e.gallery_images, '[]'::jsonb) AS images,
           e.created_at, (SELECT COUNT(*)::int FROM bookings b
             WHERE b.event_id = e.id AND b.status NOT IN ('cancelled', 'rejected')) AS popularity,
           EXISTS (SELECT 1 FROM customer_discover_favorites f
             WHERE f.user_id = $12 AND f.item_type = 'event' AND f.item_id = e.id) AS is_favorite,
           e.start_date > NOW() AS available, NULL::bigint AS vendor_id, NULL::bigint AS service_id
    FROM events e
    JOIN users u ON u.id = e.organizer_id AND u.status = 'active'
    WHERE (e.status IN ('active', 'published', 'upcoming', 'open', 'booked', 'in_progress')
        OR (e.status = 'completed' AND e.published_at IS NOT NULL))
      AND ($2 = '' OR to_tsvector('simple', COALESCE(e.title, '') || ' ' || COALESCE(e.event_type, '')
        || ' ' || COALESCE(e.description, '') || ' ' || COALESCE(e.city, '') || ' ' || COALESCE(e.venue, ''))
        @@ plainto_tsquery('simple', $2))
      AND ($4 = '' OR to_tsvector('simple', COALESCE(e.city, '') || ' ' || COALESCE(e.venue, ''))
        @@ plainto_tsquery('simple', $4))

    UNION ALL

    SELECT 'service'::text, s.id, s.title, COALESCE(s.description, ''),
           COALESCE(sc.service_menu_name, sc.name, 'General'), vp.city, NULL::timestamptz,
           s.price, COALESCE(NULLIF(BTRIM(s.currency), ''), 'ETB'),
           COALESCE((SELECT ROUND(AVG(r.rating), 1) FROM reviews r
             JOIN bookings b ON b.id = r.booking_id
             WHERE b.service_id = s.id AND r.status = 'published'), 0)::numeric,
           (SELECT COUNT(*)::int FROM reviews r JOIN bookings b ON b.id = r.booking_id
             WHERE b.service_id = s.id AND r.status = 'published'),
           vp.id, vp.business_name, TRUE,
           media.image_url, COALESCE(media.images, '[]'::jsonb),
           s.created_at, (SELECT COUNT(*)::int FROM bookings b
             WHERE b.service_id = s.id AND b.status NOT IN ('cancelled', 'rejected')),
           EXISTS (SELECT 1 FROM customer_discover_favorites f
             WHERE f.user_id = $12 AND f.item_type = 'service' AND f.item_id = s.id),
           EXISTS (SELECT 1 FROM vendor_availability va
             WHERE va.vendor_id = vp.id AND va.status = 'available' AND va.available_date >= CURRENT_DATE
               AND NOT EXISTS (SELECT 1 FROM bookings b JOIN events e ON e.id = b.event_id
                 WHERE b.vendor_id = vp.id AND b.status IN ('accepted', 'confirmed', 'in_progress')
                   AND COALESCE(b.scheduled_date::date, e.start_date::date) = va.available_date)),
           vp.id, s.id
    FROM services s
    JOIN vendor_profiles vp ON vp.id = s.vendor_id AND vp.verification_status = 'verified'
    JOIN users u ON u.id = vp.user_id AND u.status = 'active'
    LEFT JOIN service_categories sc ON sc.id = s.category_id AND sc.is_active = TRUE
    LEFT JOIN LATERAL (
      SELECT (ARRAY_AGG('/api/platform/services/' || s.id::text || '/media/' || vm.id::text
               ORDER BY vm.created_at DESC, vm.id DESC))[1] AS image_url,
             jsonb_agg('/api/platform/services/' || s.id::text || '/media/' || vm.id::text
               ORDER BY vm.created_at DESC, vm.id DESC) AS images
      FROM vendor_media vm WHERE vm.service_id = s.id AND vm.media_type = 'service'
    ) media ON TRUE
    WHERE s.status = 'active' AND s.approval_status = 'approved'
      AND vp.approval_status = 'approved'
      AND ($2 = '' OR to_tsvector('simple', COALESCE(s.title, '') || ' ' || COALESCE(s.description, ''))
        @@ plainto_tsquery('simple', $2))
      AND ($4 = '' OR to_tsvector('simple', COALESCE(vp.city, ''))
        @@ plainto_tsquery('simple', $4))

    UNION ALL

    SELECT 'provider'::text, vp.id, vp.business_name, COALESCE(vp.description, ''),
           COALESCE(sc.service_menu_name, sc.name, 'General'), vp.city, NULL::timestamptz,
           (SELECT MIN(s.price) FROM services s
             WHERE s.vendor_id = vp.id AND s.status = 'active' AND s.approval_status = 'approved'),
           'ETB'::text,
           COALESCE((SELECT ROUND(AVG(r.rating), 1) FROM reviews r
             JOIN bookings b ON b.id = r.booking_id
             WHERE b.vendor_id = vp.id AND r.status = 'published'), 0)::numeric,
           (SELECT COUNT(*)::int FROM reviews r JOIN bookings b ON b.id = r.booking_id
             WHERE b.vendor_id = vp.id AND r.status = 'published'),
           vp.id, vp.business_name, TRUE,
           media.image_url, COALESCE(media.images, '[]'::jsonb),
           vp.created_at, (SELECT COUNT(*)::int FROM bookings b
             WHERE b.vendor_id = vp.id AND b.status NOT IN ('cancelled', 'rejected')),
           EXISTS (SELECT 1 FROM customer_discover_favorites f
             WHERE f.user_id = $12 AND f.item_type = 'provider' AND f.item_id = vp.id),
           EXISTS (SELECT 1 FROM vendor_availability va
             WHERE va.vendor_id = vp.id AND va.status = 'available' AND va.available_date >= CURRENT_DATE
               AND NOT EXISTS (SELECT 1 FROM bookings b JOIN events e ON e.id = b.event_id
                 WHERE b.vendor_id = vp.id AND b.status IN ('accepted', 'confirmed', 'in_progress')
                   AND COALESCE(b.scheduled_date::date, e.start_date::date) = va.available_date)),
           vp.id, (SELECT s.id FROM services s
             WHERE s.vendor_id = vp.id AND s.status = 'active' AND s.approval_status = 'approved'
             ORDER BY s.price NULLS LAST, s.id LIMIT 1)
    FROM vendor_profiles vp
    JOIN users u ON u.id = vp.user_id AND u.status = 'active'
    LEFT JOIN service_categories sc ON sc.id = vp.category_id AND sc.is_active = TRUE
    LEFT JOIN LATERAL (
      SELECT (ARRAY_AGG('/api/platform/vendors/' || vp.id::text || '/media/' || vm.id::text
               ORDER BY vm.created_at DESC, vm.id DESC))[1] AS image_url,
             jsonb_agg('/api/platform/vendors/' || vp.id::text || '/media/' || vm.id::text
               ORDER BY vm.created_at DESC, vm.id DESC) AS images
      FROM vendor_media vm WHERE vm.vendor_id = vp.id AND vm.service_id IS NULL
        AND vm.media_type IN ('cover', 'logo', 'portfolio')
    ) media ON TRUE
    WHERE vp.verification_status = 'verified' AND vp.approval_status = 'approved'
      AND ($2 = '' OR to_tsvector('simple', COALESCE(vp.business_name, '') || ' '
        || COALESCE(vp.description, '') || ' ' || COALESCE(vp.city, ''))
        @@ plainto_tsquery('simple', $2))
      AND ($4 = '' OR to_tsvector('simple', COALESCE(vp.city, ''))
        @@ plainto_tsquery('simple', $4))
  ), filtered AS (
    SELECT * FROM public_items
    WHERE ($1 = 'all' OR item_type = CASE $1
      WHEN 'events' THEN 'event'
      WHEN 'services' THEN 'service'
      WHEN 'providers' THEN 'provider'
    END)
      AND ($3 = '' OR LOWER(category) = LOWER($3))
      AND (
        ($5::date IS NULL AND $6::date IS NULL)
        OR (event_date IS NOT NULL
          AND ($5::date IS NULL OR event_date::date >= $5::date)
          AND ($6::date IS NULL OR event_date::date <= $6::date))
        OR (event_date IS NULL AND vendor_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM vendor_availability va
          WHERE va.vendor_id = public_items.vendor_id AND va.status = 'available'
            AND ($5::date IS NULL OR va.available_date >= $5::date)
            AND ($6::date IS NULL OR va.available_date <= $6::date)
            AND NOT EXISTS (
              SELECT 1 FROM bookings b JOIN events e ON e.id = b.event_id
              WHERE b.vendor_id = va.vendor_id
                AND b.status IN ('accepted', 'confirmed', 'in_progress')
                AND COALESCE(b.scheduled_date::date, e.start_date::date) = va.available_date
            )
        ))
      )
      AND ($7::numeric IS NULL OR price >= $7::numeric)
      AND ($8::numeric IS NULL OR price <= $8::numeric)
      AND ($9::numeric IS NULL OR rating >= $9::numeric)
  ), page_rows AS (
    SELECT * FROM filtered
    ORDER BY SORT_ORDER
    LIMIT $10 OFFSET $11
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(page_rows)), '[]'::jsonb) AS data,
         (SELECT COUNT(*)::int FROM filtered) AS total
  FROM page_rows`;
}

function parseJson(value, fallback) {
  if (value === null || value === undefined) return fallback;
  return typeof value === 'string' ? JSON.parse(value) : value;
}

function mapItem(item) {
  const images = parseJson(item.images, []);
  return {
    ...item,
    id: Number(item.id),
    providerId: item.provider_id === null ? null : Number(item.provider_id),
    vendorId: item.vendor_id === null ? null : Number(item.vendor_id),
    serviceId: item.service_id === null ? null : Number(item.service_id),
    providerVerified: Boolean(item.provider_verified),
    reviewCount: Number(item.review_count || 0),
    rating: Number(item.rating || 0),
    price: item.price === null ? null : Number(item.price),
    popularity: Number(item.popularity || 0),
    isFavorite: Boolean(item.is_favorite),
    available: Boolean(item.available),
    imageUrl: item.image_url || null,
    images: Array.isArray(images) ? images : [],
    eventDate: item.event_date || null,
    createdAt: item.created_at || null,
    itemKey: `${item.item_type}:${item.id}`,
  };
}

function itemType(kind) {
  return ({ events: 'event', services: 'service', providers: 'provider' })[kind];
}

export function createPostgresCustomerDiscoverRouter({ database }) {
  const router = Router();

  router.get('/discover', requirePlatformUser, requirePermission('events.view_own'), async (req, res, next) => {
    const parsed = querySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid discover filters.' });
    const filters = parsed.data;
    const typeFilter = filters.type;
    const values = [
      typeFilter,
      filters.q,
      filters.category,
      filters.location,
      filters.dateFrom || null,
      filters.dateTo || null,
      filters.minPrice ?? null,
      filters.maxPrice ?? null,
      filters.minRating ?? null,
      filters.pageSize,
      (filters.page - 1) * filters.pageSize,
      req.platformUser.id,
    ];
    const sort = sortOrder[filters.sort];
    const query = publicItemsSql().replaceAll('SORT_ORDER', sort);
    try {
      const [result, categoryResult] = await Promise.all([
        database.query(query, values),
        database.query(
          `SELECT category FROM (
             SELECT DISTINCT e.event_type AS category FROM events e
             WHERE e.status IN ('active', 'published', 'upcoming', 'open', 'booked', 'in_progress')
               OR (e.status = 'completed' AND e.published_at IS NOT NULL)
             UNION
             SELECT DISTINCT COALESCE(sc.service_menu_name, sc.name) FROM services s
             JOIN vendor_profiles vp ON vp.id = s.vendor_id
             LEFT JOIN service_categories sc ON sc.id = s.category_id AND sc.is_active = TRUE
             WHERE s.status = 'active' AND s.approval_status = 'approved'
               AND vp.verification_status = 'verified' AND vp.approval_status = 'approved'
             UNION
             SELECT DISTINCT COALESCE(sc.service_menu_name, sc.name) FROM vendor_profiles vp
             LEFT JOIN service_categories sc ON sc.id = vp.category_id AND sc.is_active = TRUE
             WHERE vp.verification_status = 'verified' AND vp.approval_status = 'approved'
           ) public_categories WHERE category IS NOT NULL ORDER BY category LIMIT 20`,
        ),
      ]);
      const row = result.rows[0] || {};
      const data = parseJson(row.data, []).map(mapItem);
      const total = Number(row.total || 0);
      return res.json({
        success: true,
        data,
        categories: categoryResult.rows.map(({ category }) => category),
        pagination: {
          page: filters.page,
          pageSize: filters.pageSize,
          total,
          totalPages: Math.ceil(total / filters.pageSize),
        },
      });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/discover/:type/:id', requirePlatformUser, requirePermission('events.view_own'), async (req, res, next) => {
    const type = z.enum(['events', 'services', 'providers']).safeParse(req.params.type);
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    if (!type.success || !id.success) return res.status(400).json({ error: 'Discover item ID is invalid.' });
    const kind = itemType(type.data);
    try {
      const values = [
        type.data,
        '',
        '',
        '',
        null,
        null,
        null,
        null,
        null,
        1,
        0,
        req.platformUser.id,
      ];
      const query = publicItemsSql().replaceAll('SORT_ORDER', 'id DESC')
        .replace("AND ($9::numeric IS NULL OR rating >= $9::numeric)", "AND ($9::numeric IS NULL OR rating >= $9::numeric)\n      AND item_type = $13 AND id = $14");
      values.push(kind, id.data);
      const result = await database.query(query, values);
      const row = result.rows[0] || {};
      const item = parseJson(row.data, []).map(mapItem)[0];
      if (!item) return res.status(404).json({ error: 'Discover item not found.' });

      const joinColumn = kind === 'event' ? 'b.event_id' : kind === 'service' ? 'b.service_id' : 'b.vendor_id';
      const reviews = await database.query(
        `SELECT r.rating, r.comment, r.created_at, COALESCE(u.full_name, 'EventHub customer') AS reviewer
         FROM reviews r JOIN bookings b ON b.id = r.booking_id
         JOIN events e ON e.id = b.event_id
         LEFT JOIN users u ON u.id = e.organizer_id
         WHERE ${joinColumn} = $1 AND r.status = 'published'
         ORDER BY r.created_at DESC, r.id DESC LIMIT 10`,
        [id.data],
      );
      let availability = [];
      if (item.vendorId) {
        const availabilityResult = await database.query(
          `SELECT va.available_date
           FROM vendor_availability va
           WHERE va.vendor_id = $1 AND va.status = 'available' AND va.available_date >= CURRENT_DATE
             AND NOT EXISTS (
               SELECT 1 FROM bookings b JOIN events e ON e.id = b.event_id
               WHERE b.vendor_id = va.vendor_id AND b.status IN ('accepted', 'confirmed', 'in_progress')
                 AND COALESCE(b.scheduled_date::date, e.start_date::date) = va.available_date
             )
           ORDER BY va.available_date LIMIT 10`,
          [item.vendorId],
        );
        availability = availabilityResult.rows.map(({ available_date }) => available_date);
      }
      return res.json({
        success: true,
        data: {
          ...item,
          reviews: reviews.rows.map((review) => ({
            ...review,
            rating: Number(review.rating),
          })),
          availability,
        },
      });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/favorites/:itemId', requirePlatformUser, requirePermission('favorites.manage_own'), async (req, res, next) => {
    if (!req.params.itemId.includes(':')) return next();
    const parsed = favoriteItemKeySchema.safeParse(req.params.itemId);
    if (!parsed.success) return res.status(400).json({ error: 'Favorite item ID is invalid.' });
    const { kind, id, itemKey } = parsed.data;
    const eligible = {
      event: `SELECT e.id FROM events e
        JOIN users u ON u.id = e.organizer_id AND u.status = 'active'
        WHERE e.id = $1 AND (e.status IN ('active', 'published', 'upcoming', 'open', 'booked', 'in_progress')
          OR (e.status = 'completed' AND e.published_at IS NOT NULL))`,
      service: `SELECT s.id FROM services s JOIN vendor_profiles vp ON vp.id = s.vendor_id
        JOIN users u ON u.id = vp.user_id AND u.status = 'active'
        WHERE s.id = $1 AND s.status = 'active' AND s.approval_status = 'approved'
          AND vp.verification_status = 'verified' AND vp.approval_status = 'approved'`,
      provider: `SELECT vp.id FROM vendor_profiles vp JOIN users u ON u.id = vp.user_id AND u.status = 'active'
        WHERE vp.id = $1 AND vp.verification_status = 'verified' AND vp.approval_status = 'approved'`,
    };
    try {
      const item = await database.query(eligible[kind], [id]);
      if (!item.rows[0]) return res.status(404).json({ error: 'Published discover item not found.' });
      await database.query(
        `INSERT INTO customer_discover_favorites (user_id, item_type, item_id)
         VALUES ($1, $2, $3) ON CONFLICT (user_id, item_type, item_id) DO NOTHING`,
        [req.platformUser.id, kind, id],
      );
      return res.status(200).json({ success: true, data: { itemId: itemKey, isFavorite: true } });
    } catch (error) {
      return next(error);
    }
  });

  router.delete('/favorites/:itemId', requirePlatformUser, requirePermission('favorites.manage_own'), async (req, res, next) => {
    if (!req.params.itemId.includes(':')) return next();
    const parsed = favoriteItemKeySchema.safeParse(req.params.itemId);
    if (!parsed.success) return res.status(400).json({ error: 'Favorite item ID is invalid.' });
    const { kind, id, itemKey } = parsed.data;
    try {
      await database.query(
      `WITH discovered AS (
         DELETE FROM customer_discover_favorites
         WHERE user_id = $1 AND item_type = $2 AND item_id = $3
         RETURNING 1
       ), legacy_provider AS (
         DELETE FROM favorites
         WHERE user_id = $1 AND vendor_id = $3 AND $2 = 'provider'
         RETURNING 1
       ), legacy_service AS (
         DELETE FROM customer_service_favorites
         WHERE user_id = $1 AND service_id = $3 AND $2 = 'service'
         RETURNING 1
       )
       SELECT (SELECT COUNT(*) FROM discovered)
            + (SELECT COUNT(*) FROM legacy_provider)
            + (SELECT COUNT(*) FROM legacy_service) AS deleted`,
      [req.platformUser.id, kind, id],
      );
      return res.status(200).json({ success: true, data: { itemId: itemKey, isFavorite: false } });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}
