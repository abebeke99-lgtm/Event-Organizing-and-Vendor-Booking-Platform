# Provider Service Management

The provider dashboard's **Service Management** view builds on the existing provider workspace and PostgreSQL APIs. It does not create separate service, booking, or review records.

## Service list

The service list is sourced from `GET /api/vendor/services`. It supports text search, category and publication-status filters, minimum/maximum price, an availability filter backed by the provider calendar, sorting, pagination, grid/table views, and refresh. The service editor is closed until **Create Service** or **Edit** is selected, leaving the catalog visible by default.

Summary values use the returned provider-owned services and their related records:

- Total, published, draft, pending approval, and unpublished services.
- Service booking counts and service-linked quotation requests.
- A review-count-weighted average of the per-service ratings returned by the API.

Quotation request totals include all quotations associated with a service, regardless of quotation status. “Unpublished” means archived/inactive or rejected; draft and pending-approval services are counted separately.

## Service actions

- **Create Service / Edit:** saves through `POST /api/vendor/services` or `PATCH /api/vendor/services/:id`.
- **Save Draft / Publish Service:** submits an explicit `draft` or `active` state. Publishing is subject to provider verification and the existing administrator approval workflow.
- **Preview / View Details:** previews the unsaved form or displays the saved service and its existing packages.
- **Delete:** archives the service. Existing backend rules reject deletion when there are upcoming bookings.
- **Packages:** manages service packages and optional extras using the package endpoints.
- **Availability:** opens the provider calendar. Availability is currently provider-wide, not service-specific.
- **Requests:** opens booking requests with the service name prefilled in the existing search.
- **History:** reads existing service audit events.

Service images are uploaded as authenticated vendor media and associated with the selected service. The UI accepts JPEG, PNG, and WebP files up to 5 MB each.

## Existing capabilities and boundaries

The existing application already provides public discovery of active, approved services, booking and service-quotation requests, provider quotation responses, customer reviews, and booking/payment workflows. See the related guides for current routes and status behavior.

The service record currently has one optional base price and currency. A null price represents a request for a quote; the database does not currently store distinct hourly/daily/per-person pricing models. Weekly time slots, per-service capacity, per-service cancellation policies, and excluded features are not implemented by this update.
