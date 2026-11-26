import { createReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import { normalizeDatabaseAdapter } from '../db.js';
import { buildAboutPagePayload } from '../lib/aboutContent.js';
import { isPublicCategoryName } from '../lib/categoryName.js';
import { isSafeHeroImageName, toPublicHeroSlide } from '../lib/heroSlides.js';
import { normalizeKey } from '../lib/marketplace.js';

const defaultUploadDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../uploads/hero-slides');
const validId = /^\d+$/;

export function createPostgresHomepageRouter({ database }) {
  const normalizedDatabase = normalizeDatabaseAdapter(database);
  if (!normalizedDatabase || typeof normalizedDatabase.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }
  const router = Router();

  router.get('/hero-slides', async (req, res, next) => {
    try {
      const result = await database.query(
        `SELECT id, alt_text, link_url, sort_order FROM hero_slides
         WHERE is_active = TRUE ORDER BY sort_order ASC, id ASC`,
      );
      res.set('Cache-Control', 'public, max-age=60');
      return res.json({ data: result.rows.map(toPublicHeroSlide) });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/hero-slides/:id/image', async (req, res, next) => {
    if (!validId.test(req.params.id)) return res.status(404).end();
    try {
      const result = await database.query(
        'SELECT image_path, image_mime FROM hero_slides WHERE id = $1 AND is_active = TRUE',
        [Number(req.params.id)],
      );
      const slide = result.rows[0];
      if (!slide) return res.status(404).end();
      if (!isSafeHeroImageName(slide.image_path)) {
        return next(new Error('The stored hero image path is invalid.'));
      }
      const directory = req.app?.locals?.heroSlidesDirectory || defaultUploadDirectory;
      const imagePath = path.resolve(directory, slide.image_path);
      if (path.dirname(imagePath) !== path.resolve(directory)) {
        return next(new Error('The stored hero image path is invalid.'));
      }
      res.set({
        'Cache-Control': 'public, max-age=300',
        'Content-Disposition': 'inline',
        'Content-Type': slide.image_mime,
        'X-Content-Type-Options': 'nosniff',
      });
      const stream = createReadStream(imagePath);
      stream.on('error', (error) => {
        if (error.code === 'ENOENT') return res.status(404).end();
        return next(error);
      });
      return stream.pipe(res);
    } catch (error) {
      return next(error);
    }
  });

  router.get('/about', async (req, res, next) => {
    try {
      const [contentResult, categoryResult] = await Promise.all([
        database.query(
          `SELECT page_title, content, language, updated_at
           FROM site_content
           WHERE page_key = 'about_us' AND is_published = TRUE
           ORDER BY (language = $1) DESC, updated_at DESC
           LIMIT 1`,
          [req.language || 'en'],
        ),
        database.query(
           `SELECT category.id, category.name, category.service_menu_name, category.description,
                   category.display_order, category.image_mime, category.is_active,
                   (SELECT COUNT(*)
                    FROM services s
                    JOIN vendor_profiles vp ON vp.id = s.vendor_id
                    JOIN users u ON u.id = vp.user_id AND u.status = 'active'
                    WHERE s.category_id = category.id AND s.status = 'active'
                      AND vp.verification_status = 'verified') AS service_count
            FROM service_categories category
            WHERE category.is_active = TRUE
            ORDER BY category.display_order ASC, category.name ASC`,
        ),
      ]);
      const publicCategories = categoryResult.rows
        .filter((category) => isPublicCategoryName(category.name))
        .map((category) => ({
           ...category,
           id: Number(category.id),
        }));
      const publicCategoryIds = publicCategories.map(({ id }) => id);
      const [statisticsResult, vendorResult, testimonialResult] = await Promise.all([
        database.query(
           `SELECT
              (SELECT COUNT(*)
               FROM vendor_profiles vp
               JOIN users u ON u.id = vp.user_id AND u.status = 'active'
               WHERE vp.verification_status = 'verified' AND BTRIM(vp.business_name) <> '') AS vendor_count,
              (SELECT COUNT(*)
               FROM services s
               JOIN vendor_profiles vp ON vp.id = s.vendor_id
               JOIN users u ON u.id = vp.user_id AND u.status = 'active'
               LEFT JOIN service_categories sc
                 ON sc.id = s.category_id AND sc.is_active = TRUE
                    AND sc.id = ANY($1::bigint[])
               WHERE s.status = 'active' AND vp.verification_status = 'verified'
                 AND (s.category_id IS NULL OR sc.id IS NOT NULL)) AS service_count,
              (SELECT COUNT(*) FROM bookings WHERE status = 'completed') AS completed_booking_count`,
           [publicCategoryIds],
        ),
        database.query(
           `SELECT vp.id, vp.business_name,
                    NULLIF(BTRIM(vp.city), '') AS city,
                   COALESCE(profile_category.name, service_category.name) AS category,
                   logo.id AS logo_id
            FROM vendor_profiles vp
            JOIN users u ON u.id = vp.user_id AND u.status = 'active'
            LEFT JOIN service_categories profile_category
              ON profile_category.id = vp.category_id AND profile_category.is_active = TRUE
                 AND profile_category.id = ANY($1::bigint[])
            LEFT JOIN LATERAL (
              SELECT sc.name
              FROM services s
              JOIN service_categories sc ON sc.id = s.category_id AND sc.is_active = TRUE
              WHERE s.vendor_id = vp.id AND s.status = 'active'
                AND sc.id = ANY($1::bigint[])
              ORDER BY s.id
              LIMIT 1
            ) service_category ON TRUE
            LEFT JOIN LATERAL (
              SELECT vm.id
              FROM vendor_media vm
              WHERE vm.vendor_id = vp.id AND vm.service_id IS NULL AND vm.media_type = 'logo'
              ORDER BY vm.created_at DESC, vm.id DESC
              LIMIT 1
            ) logo ON TRUE
            WHERE vp.verification_status = 'verified' AND BTRIM(vp.business_name) <> ''
            ORDER BY vp.id`,
           [publicCategoryIds],
        ),
        database.query(`
          SELECT r.id, r.rating, r.comment, r.status, r.created_at,
                 vp.business_name AS vendor_name,
                 COALESCE(s.title, b.service_description) AS service_name
          FROM reviews r
          JOIN bookings b ON b.id = r.booking_id
          JOIN vendor_profiles vp ON vp.id = b.vendor_id AND vp.verification_status = 'verified'
          JOIN users u ON u.id = vp.user_id AND u.status = 'active'
          LEFT JOIN services s ON s.id = b.service_id AND s.status = 'active'
          WHERE r.status = 'published' AND r.comment IS NOT NULL AND BTRIM(r.comment) <> ''
          ORDER BY r.created_at DESC, r.id DESC
          LIMIT 12
        `),
      ]);
      const row = contentResult.rows[0];
      const content = row && row.content && typeof row.content === 'object'
        ? {
          ...row.content,
          page_title: row.content.page_title || row.page_title,
          language: row.language,
          updated_at: row.updated_at,
        }
        : {};
      const statistics = statisticsResult.rows[0] || {};
      const vendors = vendorResult.rows.map((vendor) => ({
        ...vendor,
        id: Number(vendor.id),
        verified: true,
        status: 'active',
        visibility: 'public',
        isPublished: true,
        logoUrl: vendor.logo_id
          ? `/api/platform/vendors/${Number(vendor.id)}/media/${Number(vendor.logo_id)}`
          : null,
      }));
      const vendorCategoryCounts = new Map();
      for (const vendor of vendors) {
        const key = normalizeKey(vendor.category);
        if (key) vendorCategoryCounts.set(key, (vendorCategoryCounts.get(key) || 0) + 1);
      }
      const categories = publicCategories.map((category) => ({
        ...category,
        serviceMenuName: String(category.service_menu_name || '').trim() || null,
        slug: normalizeKey(category.name) || 'category',
        isActive: Boolean(category.is_active),
        displayOrder: Number(category.display_order || 0),
        vendorCount: vendorCategoryCounts.get(normalizeKey(category.name)) || 0,
        serviceCount: Number(category.service_count || 0),
        image: category.image_mime
          ? `/api/platform/categories/${category.id}/image`
          : null,
      }));
      return res.json({
        success: true,
        data: buildAboutPagePayload(content, {
          categories,
          vendors,
          statistics: {
            categoryCount: categories.length,
            vendorCount: Number(statistics.vendor_count || 0),
            serviceCount: Number(statistics.service_count || 0),
            completedBookingCount: Number(statistics.completed_booking_count || 0),
          },
          testimonials: testimonialResult.rows.map((testimonial) => ({
            id: Number(testimonial.id),
            rating: Number(testimonial.rating),
            comment: testimonial.comment,
            status: testimonial.status,
            vendorName: testimonial.vendor_name,
            serviceName: testimonial.service_name,
            createdAt: testimonial.created_at,
          })),
        }),
      });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/about/homepage-statistics', async (req, res, next) => {
    try {
      const result = await database.query(`
        SELECT
          (
            SELECT ROUND(AVG(r.rating), 1)
            FROM reviews r
            JOIN bookings b ON b.id = r.booking_id
            JOIN vendor_profiles vp ON vp.id = b.vendor_id AND vp.verification_status = 'verified'
            JOIN users u ON u.id = vp.user_id AND u.status = 'active'
            WHERE r.status = 'published'
          ) AS "averageVendorRating",
          (
            SELECT COUNT(*)
            FROM vendor_profiles vp
            JOIN users u ON u.id = vp.user_id
            WHERE vp.verification_status = 'verified' AND u.status = 'active'
          ) AS "activeVendorCount",
          (
            SELECT COUNT(*)
            FROM events e
            WHERE e.status IN ('active', 'completed')
          ) AS "publishedEventCount",
          (
            SELECT COUNT(*)
            FROM bookings b
            WHERE b.status IN ('accepted', 'completed')
          ) AS "confirmedOrCompletedBookingCount",
          (
            SELECT COUNT(*)
            FROM bookings b
            WHERE b.status = 'completed'
          ) AS "completedBookingCount"
      `);
      res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=120');
      return res.json({ success: true, data: result.rows[0] });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}
