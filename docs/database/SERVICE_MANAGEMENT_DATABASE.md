# Service Management Database

No schema migration was needed for this UI/API update. It reuses the PostgreSQL tables and relations already present in the application.

## Existing records and relationships

- `vendor_profiles` owns services through `services.vendor_id` (`ON DELETE RESTRICT`).
- `service_categories` classifies services through `services.category_id`.
- `services` stores title, description, optional numeric price, currency, draft/active/archived state, approval state, review metadata, and timestamps.
- `vendor_media.service_id` associates service images with a service; media reads and writes are scoped to the owning vendor.
- `service_packages.service_id` stores packages, included features, extras, minimum booking quantity, currency, and active state.
- `bookings.service_id` links service bookings to a service. Service booking counts are read from this relationship.
- `quotations.service_id` links customer service requests to a service. The provider service list exposes the associated quotation count.
- `reviews` are related through `bookings`; only published reviews contribute to service rating summaries.
- `vendor_availability` stores provider-wide dates, not service-specific calendars.

Service publication uses `services.status` together with `services.approval_status`. Public catalog queries require an active service with approved service and provider records.

## Operational notes

Ownership and status changes use existing authenticated routes and transactions. Service deletion is implemented as archival and is blocked when upcoming bookings exist. Availability mutations check for booking conflicts before changing reserved dates.

The existing schema does not contain a pricing-model enum, service-specific weekly time slots/capacity, or separate service request table. Service requests are represented by service-linked quotation records. Those capabilities would require a separately reviewed additive migration and coordinated API/public-catalog changes.
