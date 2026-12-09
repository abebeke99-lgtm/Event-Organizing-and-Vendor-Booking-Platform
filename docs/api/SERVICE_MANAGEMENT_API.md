# Service Management API

All provider routes require an authenticated provider session. Mutations use the existing `services.manage_own` permission and enforce ownership against the authenticated provider's `vendor_profiles` record. Successful list/detail responses use the standard `{ success, data }` envelope unless noted.

## Provider services

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/vendor/services` | List the current provider's services with category, publication state, service booking count, service-linked quotation count, and published-review aggregates. |
| `POST` | `/api/vendor/services` | Create a service. Accepts `title`, `description`, `categoryId`, `price`, `currency`, and `status` (`draft` or `active`). |
| `GET` | `/api/vendor/services/:id` | Read one owned service and its current aggregates. |
| `PATCH`, `PUT` | `/api/vendor/services/:id` | Update supported service fields. |
| `PATCH` | `/api/vendor/services/:id/status` | Change status to `draft` or `active`. |
| `DELETE` | `/api/vendor/services/:id` | Archive an owned service; returns `409` if it has an upcoming booking. |
| `GET` | `/api/vendor/services/:id/history` | Read up to 50 audit events for an owned service. |
| `GET` | `/api/vendor/categories` | List active service categories. |

Service creation and publication validate category state, input shape, price, provider verification, and permissions. Services are not publicly discoverable until both service status and approval status permit it.

## Images, packages, availability

- `GET/POST /api/vendor/media`, `GET/DELETE /api/vendor/media/:id` manage authenticated vendor media. Service image uploads use `POST /api/vendor/media?type=service&serviceId=:id&filename=:name`.
- `GET /api/vendor/packages` and `GET /api/vendor/services/:serviceId/packages` list packages. The corresponding service package `POST`, `PATCH`, and `DELETE` routes validate vendor ownership.
- `GET/POST /api/vendor/availability`, `PATCH /api/vendor/availability/:date`, and `DELETE /api/vendor/availability/:date` manage provider-wide date availability. Confirmed booking conflicts are checked by the backend.

## Customer requests, quotations, bookings, reviews

- `POST /api/platform/service-quote-requests` creates a service-linked quotation request. Duplicate request keys are handled by the existing quotation workflow.
- `GET /api/vendor/quotations` lists requests for the authenticated vendor.
- `PATCH /api/platform/quotations/:id/respond` lets a provider submit or decline a quotation.
- `PATCH /api/platform/quotations/:id/decision` lets the customer accept, decline, request revision, or cancel an eligible quotation.
- `POST /api/platform/bookings` creates a booking through the existing booking workflow.
- `POST /api/platform/reviews` creates an eligible customer review; eligibility and duplicate-review protections are enforced server-side.

Quotation acceptance changes quotation state; it does not itself create a booking. The customer uses the existing booking flow separately.
