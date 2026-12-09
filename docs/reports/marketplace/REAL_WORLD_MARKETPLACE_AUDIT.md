# EventHub Marketplace Audit

## Scope and method

This is the read-only backend and customer-marketplace audit completed before
marketplace implementation. It inspects the PostgreSQL migrations, mounted
routes, route ownership checks, provider adapter, and current frontend flows.
No database was migrated or mutated, and no secret values were read.

## Backend findings

### Existing functionality

- Provider services are stored in `services`, owned through `vendor_id`, and
  have category, description, base price, currency, active/draft status, and
  moderation status. Provider service CRUD checks `services.manage_own` and
  constrains reads and writes to the authenticated provider's vendor ID.
- `service_packages` stores service package prices and JSON feature/extra lists.
  It has no SKU, model, inventory, or product-variant relationship.
- `vendor_media` stores images for provider profiles and services. Its existing
  type constraint does not include product images.
- `bookings` are tied to an event and vendor. Customer access is checked through
  the event organizer; provider access is scoped to the provider's vendor ID.
- `quotations` currently represent event/service quote requests and responses.
  They include customer/vendor/service/event references, request details,
  amount, currency, status, expiry, and notes. Provider responses update the
  quote; customer decisions update its status. Accepting a quote does not create
  an order.
- `payments` are booking-only: `booking_id` is required. Existing flows create
  server-generated references, support idempotency, verify provider responses,
  record payment history, and process signature-verified, deduplicated provider
  events. Refund requests and refund history are also present.
- Payment adapters load only when configured through
  `PAYMENT_PROVIDER_ADAPTERS` or `PAYMENT_PROVIDER_ADAPTER`. Chapa requires
  `CHAPA_SECRET_KEY` and `CHAPA_WEBHOOK_SECRET`; its current refund adapter
  explicitly reports that merchant refund processing is unavailable.

### Authentication and authorization

- Provider and customer API mounts retain platform authentication, role or
  capability checks, and route-level permission checks.
- Provider service and quote handlers verify the authenticated user's vendor
  ownership. Customer booking, quotation, and payment handlers constrain access
  to the authenticated customer or event organizer.
- Public service discovery filters for active, approved services, verified
  providers, and active user accounts. Product publication must apply equivalent
  moderation and provider eligibility checks.

### Missing functionality and schema

No product, product-variant, product-stock, product-request, order, or order-item
tables or APIs were found in the PostgreSQL migrations and backend routes.
Existing services and packages cannot provide the requested per-variant SKU,
price, stock, and model behavior.

The existing schema includes these relevant relationships and indexes:

- `services.vendor_id` references `vendor_profiles`; service/category/status
  and moderation/discovery indexes already exist.
- `service_packages.service_id` references `services`.
- `vendor_media.vendor_id` references `vendor_profiles`, and
  `vendor_media.service_id` references `services`.
- `bookings.event_id` references `events`; `bookings.vendor_id` references
  `vendor_profiles`; booking status/vendor indexes exist.
- `quotations` references vendors, customers, events, and services, with
  vendor/status, customer/status, and service/status indexes.
- `payments.booking_id` references `bookings`. Payment idempotency keys and
  provider references are unique; payment status/history and provider-event
  indexes support the existing payment lifecycle.
- `refund_requests.payment_id` and `payment_history.payment_id` reference
  `payments`; refund and history indexes exist.

Required additions are additive: product and variant inventory, product media
association, customer product requests and revision-safe quotations, orders and
order-item snapshots, fulfillment/stock history, and order-aware payments while
preserving all booking relationships and records. Product quote totals must be
calculated and stored server-side. Product payment handling must reuse the
configured provider adapter and existing verification/idempotency mechanisms.

## Customer Marketplace findings

- The public homepage renders its hero, `HomepageSearch`, and `PostsFeed`; it
  does not render a product catalogue. Homepage suggestions query events,
  vendors, services, and categories only.
- Customer Discover currently lists events, services, and providers. It has
  filters, pagination, service/vendor details and images, and booking or service
  quotation actions. These actions require or describe a customer event; there
  is no product variant selection or product purchase request.
- The customer workspace already supports service browsing, event bookings,
  quotations, payment history, and refund requests. Its records and payment
  routes are booking/service-based; it has no product request, product order,
  or product fulfillment view.
- Existing UI/API patterns for catalog filters, image galleries, customer
  ownership, quotations, payment status, and error states can be reused.

## Duplicate routes and integration status

- No product endpoints or competing product implementations were found.
- Existing service quotation routes expose compatibility paths and are mounted
  under more than one API prefix. They serve the existing event/service flow;
  this audit found no confirmed duplicate product rendering or broken service
  integration that should be removed.
- Product discovery, request, order, and payment integrations are absent rather
  than miswired.
- The prior shared browser session reached login/HTTP 401, so authenticated
  end-to-end browser behavior remains unverified. Runtime payment-provider
  configuration was not inspected; configured credentials and merchant refund
  support remain external requirements.

## Reusable files and components

- Backend: `postgresVendor.js`, `postgresMarketplace.js`,
  `postgresCustomerDiscover.js`, `postgresBookings.js`,
  `postgresCustomerPayments.js`, `postgresPaymentManagement.js`, and the
  existing `chapa.js` adapter.
- Frontend: `HomepageSearch.jsx`, `CustomerDiscover.jsx`,
  `CustomerWorkspace.jsx`, `CustomerBookings.jsx`, and `CustomerPayments.jsx`.
- Database: service/category moderation, `vendor_media`, quotation,
  payment-history, refund, notification, and payment-provider-event structures.

## Implementation boundary

Implementation should add product-specific records and APIs rather than
reinterpreting service packages as inventory. Existing authentication,
authorization, bookings, quotations, payment verification, and refund request
records must remain intact. Applying any migration to production requires
separate authorization.
