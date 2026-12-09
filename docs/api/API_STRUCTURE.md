# EventHub API Structure

## Mount areas

- `/api/auth`: authentication and session routes.
- `/api/platform/oauth`: OAuth provider routes.
- `/api/platform`: public platform and organizer marketplace routes.
- `/api/customer`: customer account, marketplace, and booking routes.
- `/api/vendor`: vendor catalog, bookings, and dashboard routes.
- `/api/provider/dashboard`: provider dashboard overview.
- `/api/admin`: administrator users, catalog, events, bookings, reports, reviews, payments, notifications, audit logs, profile, and settings.
- `/api/ai`: AI health, status, chat, and authenticated conversations.
- `/api/contact`: public contact routes.
- `/api/payments/webhook`: payment provider webhook route.
- `/api/users/me/avatar`: user avatar routes.
- `/api/health` and `/api/ready`: database readiness checks.
- `/api/version`: deployment version metadata.

## Implementation

The Express application is in `backend/src/app.js`. Feature routes are in
`backend/src/routes/`; PostgreSQL-specific route modules are colocated there,
with shared PostgreSQL helpers in `backend/src/lib/` and migrations in
`backend/src/database/`.

## Customer Discover

- `GET /api/customer/discover` accepts `type` (`all`, `events`, `services`, or `providers`), `q`, `category`, `location`, `dateFrom`, `dateTo`, `minPrice`, `maxPrice`, `minRating`, `sort` (`newest`, `popular`, `price-low-high`, or `price-high-low`), `page`, and `pageSize`.
- `GET /api/customer/discover/:type/:id` returns listing details, published reviews, and availability.
- `POST /api/customer/favorites/:itemId` and `DELETE /api/customer/favorites/:itemId` use typed IDs (`event:123`, `service:123`, or `provider:123`). Existing numeric vendor-favorite routes remain supported.
- These routes require platform authentication and the corresponding `events.view_own` or `favorites.manage_own` permission. Results exclude unpublished events and unapproved services/providers.

## Provider Dashboard

- `GET /api/provider/dashboard/overview?range=7d|30d|12m` returns provider-owned event and service totals, published/active counts, booking totals by completion state, recent services, bookings, events, reviews, and activity. The default range is `30d`.
- `GET /api/provider/dashboard/reports` serves the provider Reports & Analytics module. It requires `dashboard.reports`, validates a maximum 366-day date range, supports overview/event/service/booking/customer/finance/product sections, filters, and pagination, and applies the matching event, service, booking, payment, or product permissions to provider-scoped aggregates. Customer analytics and exports omit contact details and payment references. Commissions and payouts are reported as unavailable when their ledgers are not configured.
- The route requires the provider role and `dashboard.view`; booking and payment results are scoped through the authenticated provider's vendor profile, and events through their organizer ownership.
- Provider booking decisions continue to use the existing authorized `PATCH /api/platform/bookings/:id/status` route.
- `GET /api/provider/bookings` supports status tabs, text/service/date/payment filters, pagination, sorting, summary counts, and the booked/blocked calendar. `GET /api/provider/bookings/:id` returns customer contact, payment, and booking-history timeline details.
- `POST /api/provider/bookings/:id/accept|decline|reschedule|complete|cancel` performs provider booking actions. Declines and cancellations require a reason; accept and reschedule check vendor availability transactionally. Mutations notify the event customer and write booking history. All results are scoped to the signed-in, service-capable provider and require `bookings.view_own` or `bookings.manage_status`.
- Provider-owned event management uses `GET`/`POST /api/provider/events`, `GET`/`PUT /api/provider/events/:id`, `POST /:id/publish`, `POST /:id/unpublish`, `POST /:id/cancel`, and `POST /:id/duplicate`. List queries support status, search, category, date range, and pagination; all queries are scoped to the signed-in event organizer.
- Event detail includes ticket attendees, revenue, and edit history. Cancellation requires a reason and notifies affected ticket customers; refunds are not automatically processed.
- `POST /api/provider/events/:id/media` accepts validated JPG, PNG, or WebP images up to 5 MB when private object storage is configured. `PUT /api/provider/events/:id/media/order` updates the ordered gallery and cover.
- `GET /api/provider/financial-management/summary` and `/transactions` provide owner-scoped service-payment analytics, date/currency/status/search filters, and pagination to providers with `payments.view_own`.
- Provider financial reporting reads recorded payment and confirmed-refund data only. The existing schema has no provider payout ledger, payout integration, commission/fee ledger, or invoice records; those values are reported as unavailable rather than inferred.
- `GET /api/vendor/reports` accepts `serviceId`, booking `status`, `dateFrom`, and `dateTo`. It returns provider-scoped booking counts, monthly paid earnings, popular services, and `servicePerformance` rows grouped by service and currency, including booking counts and quoted value. Sales transactions and financial summaries are separately permission-scoped through the provider financial-management routes.

## Customer Engagement

- `GET /api/customer/favorites` returns the authenticated customer's saved public events, services, and providers. `DELETE /api/customer/favorites/:itemId` removes a typed item key from both current and legacy favorite storage.
- `GET /api/customer/reviews` returns the customer's reviews and completed bookings eligible for review. `POST /api/customer/reviews` accepts `bookingId`, `rating`, `comment`, and up to five HTTPS photo URLs. `PUT /api/customer/reviews/:id` edits an owned published review; `DELETE` soft-deletes an owned review.
- Customers may create one review per completed booking only. Review reads and mutations are scoped through the booking's event ownership.
- `GET /api/customer/conversations` lists the customer's booking conversations. `GET` and `POST /api/customer/conversations/:id/messages` read or send messages; reads mark only messages addressed to the customer as read.
- `POST /api/customer/notifications/read` accepts `{ "id": 123 }` to mark one owned notification as read, or an empty object to mark all of the customer's notifications as read.
- Engagement routes require platform authentication and their matching `favorites.manage_own`, `reviews.*`, `messages.view_own`, or `notifications.view_own` permission. Migration `080_customer_engagement_review_photos.sql` adds the review photo array and customer review-edit/delete permissions.

## Customer My Events

- `GET /api/customer/events` supports `status` (`all`, `upcoming`, `past`, `draft`/`drafts`, or `cancelled`), `page`, and `pageSize`; it returns owned events, per-status counts, and pagination. Omitting filters lists all events.
- `POST /api/customer/events` creates a customer-owned draft, including optional `servicesNeeded`. `GET /api/customer/events/:id` returns the event, linked bookings, payment totals, planning tasks, and timeline.
- `PUT /api/customer/events/:id` updates only editable owned events. `POST /api/customer/events/:id/cancel` requires a cancellation reason and rejects events with active bookings.
- All customer event reads and mutations are scoped to the authenticated user. Permissions are `events.view_own`, `events.create_own`, and `events.manage_own`.

## Customer Support

- `GET /api/customer/support/faqs` returns searchable FAQs grouped by category.
- `GET /api/customer/support/tickets` returns the signed-in customer's tickets, status counts, available related bookings, and pagination. It accepts `status`, `q`, `page`, and `pageSize`.
- `POST /api/customer/support/tickets` creates a ticket with category, optional owned booking, subject, description, and up to four PDF/JPEG/PNG/WebP attachments (5 MB each). Ticket creation is rate-limited.
- `GET /api/customer/support/tickets/:id` returns the ticket conversation, attachments, and status timeline. `GET /api/customer/support/tickets/:id/attachments/:attachmentId` downloads an owned attachment.
- `POST /api/customer/support/tickets/:id/reply`, `/close`, and `/reopen` manage the customer's conversation and ticket status. Admin staff read and reply through `/api/admin/complaints`.
- Customer ticket endpoints require customer authentication and `support.tickets.*_own` permissions; all ticket and booking queries enforce ownership.

## Customer Payments

- `GET /api/customer/payments` returns paginated, customer-scoped payment history and accepts `status`, `dateFrom`, `dateTo`, `method`, `search`, `page`, and `limit`.
- `GET /api/customer/payments/summary` returns totals in the configured platform currency and outstanding balances for accepted bookings.
- `GET /api/customer/payments/:id/receipt` returns receipt details only for verified payments owned by the authenticated customer.
- `POST /api/customer/payments/:bookingId/pay` creates an idempotent gateway checkout for the remaining eligible booking balance. The server calculates the amount; callers provide a configured `provider` and UUID `idempotencyKey`.
- `GET /api/customer/payment-providers` lists configured providers. Saved payment methods are available only when the gateway supports tokenized method management; raw card data is never stored.
- `GET /api/customer/settings/profile` and `PUT /api/customer/settings/profile` read and update the signed-in customer's name, phone, city, and bio. Email changes continue through `/api/platform/account/email-change` and its OTP verification endpoint.
- `POST` and `DELETE /api/customer/settings/avatar` save or remove a validated profile image using private storage when configured.
- `POST /api/customer/settings/password` changes the password after verifying the current password and invalidates other sessions. `GET /api/customer/settings/sessions`, `DELETE /api/customer/settings/sessions`, and `DELETE /api/customer/settings/sessions/:id` list and revoke only the signed-in customer's sessions; the current session is preserved by revoke operations.
- `GET`/`PUT /api/customer/settings/notifications` and `GET`/`PUT /api/customer/settings/preferences` manage per-customer notification delivery and display preferences. SMS remains unavailable unless an SMS provider is configured.
- `DELETE /api/customer/account` requires password re-entry, disables the account, invalidates all sessions, and retains linked records where required by financial and audit policies.
- Customer payment routes require the customer role and scope all records to that user's owned events/bookings.

## Compatibility and authorization

Public routes are exposed for marketplace discovery. Platform roles use role-aware middleware. Administrator routes require the administrator middleware. Existing mount paths are preserved for frontend compatibility.

Cleanup verification preserved all mounted route modules and did not delete or consolidate route implementations.
