# Provider Event Attendance Security Notes

## Access controls

- Provider routes are mounted behind provider capability checks and event permissions.
- Event, booking, and export queries verify event ownership in SQL; an unowned booking is not revealed.
- Customer ticket-booking routes require an authenticated customer. Providers cannot reserve customer tickets through those routes.
- Event approval remains administrator-controlled. Provider submission only changes the state to `pending_approval`.

## State and inventory integrity

- Ticket-type creation, updates, sales windows, capacity, and event totals are validated before commit.
- Ticket booking uses a transaction, row locks, current ticket inventory, event-level capacity checks, and optional idempotency.
- Attendance has a unique booking key. Conditional writes and transaction locks reject repeated check-in/out operations.
- Cancelled events cannot accept check-ins, and a checked-in free registration cannot be cancelled online.

## Report safety

The CSV is limited to confirmed booking rows for an event the provider owns. Spreadsheet formula-leading values are prefixed before CSV quoting. Responses are marked private/no-store and `nosniff`; the report omits attendee email addresses.

## Operational cautions

Paid reservations remain pending until a configured payment verification flow changes their status. Event cancellation does not issue refunds. The manual down migration drops the newly added attendance history and must not be used where those records are needed.
