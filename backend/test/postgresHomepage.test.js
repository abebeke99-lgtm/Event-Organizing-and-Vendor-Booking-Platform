import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../src/app.js';

test('PostgreSQL homepage serves the public About page payload', async () => {
  const statements = [];
  let aiProviderCalls = 0;
  const database = {
    dialect: 'postgres',
    async query(sql) {
      statements.push(sql);
      if (sql.includes('FROM site_content')) {
        return { rows: [{
          page_title: 'About the platform',
          content: { hero_heading: 'A better way to plan' },
          language: 'en',
          updated_at: '2026-11-12T00:00:00.000Z',
        }] };
      }
      if (sql.includes('FROM service_categories')) {
        return { rows: [{
          id: 2,
          name: 'Catering',
          service_menu_name: 'Catering',
          description: 'Food services',
          display_order: 1,
          image_mime: 'image/webp',
          is_active: true,
          service_count: '2',
        }] };
      }
      if (sql.includes('AS vendor_count')) {
        return { rows: [{ vendor_count: '1', service_count: '2', completed_booking_count: '3' }] };
      }
      if (sql.includes('AS logo_id')) {
        return { rows: [{
          id: 7,
          business_name: 'Aster Catering',
          city: 'Addis Ababa',
          category: 'Catering',
          logo_id: 23,
        }] };
      }
      if (sql.includes('FROM reviews r')) {
        return { rows: [{
          id: 9,
          rating: 5,
          comment: 'Excellent service.',
          status: 'published',
          vendor_name: 'Aster Catering',
          service_name: 'Wedding catering',
          created_at: '2026-11-12T00:00:00.000Z',
        }] };
      }
      return { rows: [] };
    },
  };
  const app = createApp({
    database,
    databaseDialect: 'postgres',
    aiProviderFetch: async () => {
      aiProviderCalls += 1;
      throw new Error('The About endpoint must not call an AI provider.');
    },
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');

  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/about`);
    assert.equal(response.status, 200);
    const payload = (await response.json()).data;
    assert.equal(payload.hero.heading, 'A better way to plan');
    assert.equal(payload.page_title, 'About the platform');
    assert.deepEqual(payload.statistics, {
      categoryCount: 1,
      vendorCount: 1,
      serviceCount: 2,
      completedBookingCount: 3,
    });
    assert.equal(payload.categories[0].slug, 'catering');
    assert.equal(payload.categories[0].vendorCount, 1);
    assert.equal(payload.categories[0].serviceCount, 2);
    assert.deepEqual(payload.partners.map(({ name }) => name), ['Aster Catering']);
    assert.equal(payload.partners[0].logoUrl, '/api/platform/vendors/7/media/23');
    assert.deepEqual(payload.testimonials.map(({ quote }) => quote), ['Excellent service.']);
    assert.equal(statements.length, 5);
    assert.equal(statements.some((sql) => /service_packages|vendor_availability/.test(sql)), false);
    assert.equal(aiProviderCalls, 0);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }
});
