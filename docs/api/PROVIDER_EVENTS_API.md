# Provider Events API

All routes below are mounted by the PostgreSQL runtime. Provider routes require an authenticated provider with the corresponding event capability and permission; event IDs and booking IDs are always scoped to the owner.

## Provider management

Base path: `/api/provider/events`

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/` | Filter and paginate owned events; returns status counts, ticket/revenue metrics, categories, and ticket types. Supports `status=archived` and the allowlisted `sort` values `date_asc`, `date_desc`, `newest`, and `oldest`. |
| `POST` | `/` | Create a draft event and its ticket types in one transaction. |
| `GET` | `/:id` | Read event details, ticket bookings, attendance summary, revenue, and history. |
| `PUT` | `/:id` | Update event details and ticket types transactionally. Removed ticket types are deactivated, not deleted. |
| `DELETE` | `/:id` | Soft-archive an eligible draft/rejected event without deleting its records. |
| `POST` | `/:id/restore` | Restore an archived draft/rejected event. |
| `POST` | `/:id/publish` | Submit a draft/rejected event for administrator review (`pending_approval`). Does not publish it. |
| `POST` | `/:id/unpublish` | Return an eligible live event to draft when no confirmed bookings prevent it. |
| `POST` | `/:id/cancel` | Cancel an event with a required reason and notify customers. |
| `POST` | `/:id/duplicate` | Create a draft copy, including active ticket-type definitions. |
| `POST` | `/:id/attendees/:bookingId/check-in` | Check in one confirmed ticket-booking record. |
| `POST` | `/:id/attendees/:bookingId/check-out` | Check out a checked-in booking record. |
| `GET` | `/:id/attendees/export` | Download the owner-scoped confirmed-attendance CSV report. |

Use the existing `/media`, `/media/order`, and `/:id/media/:mediaId` routes for event images.

List responses include `counts` for the event-status tabs, including archived events, and a `summary` with active total events, published events, confirmed ticket quantity, non-cancelled booking count, and paid revenue grouped by currency. Archived events are excluded from the active list and summary metrics.

Archiving is limited to draft or rejected events with no linked vendor or ticket bookings. It retains the event and history records; archive and restore actions are recorded in event history. Both operations require the owner's existing event-management permission and remain owner-scoped. The list sort value is selected from a fixed allowlist; unsupported values return HTTP `400`.

## Public details and ticket bookings

Base path: `/api/platform`

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/events/:eventId` | Read a public/approved event. |
| `GET` | `/events/:eventId/tickets` | List active ticket types within their sales window and current inventory. |
| `GET` | `/events/:eventId/related` | List other public events in the same category. |
| `POST` | `/events/:eventId/contact` | Send a customer-authenticated message to the event organizer. |
| `POST` | `/ticket-bookings` | Reserve tickets for a customer; supports an optional UUID idempotency key and quantities from 1 to 10. |
| `GET` | `/ticket-bookings/mine` | List the signed-in customer's ticket bookings. |
| `PATCH` | `/ticket-bookings/:id/cancel` | Cancel an eligible pending reservation or free registration. |

Free registrations are confirmed immediately. Paid reservations stay `pending_payment` and hold inventory for 15 minutes; this API does not claim that a payment has been verified. Inventory is checked and reserved transactionally against both ticket-type capacity and event capacity.

## Attendance response states

Attendance state is derived from the attendance timestamps:

- `registered`: confirmed booking, not checked in
- `checked_in`: `checked_in_at` is set
- `checked_out`: both check-in and check-out timestamps are set

Invalid or repeated transitions return HTTP `409`; inaccessible owner-scoped records return `404`.
