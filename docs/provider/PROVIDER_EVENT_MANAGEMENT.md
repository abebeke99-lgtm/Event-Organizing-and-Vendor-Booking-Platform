# Provider Event Management

The Provider Dashboard event workspace manages events owned by the signed-in provider. The default card view shows event status, date, location, ticket count, and starting price; the dashboard metrics summarize events, confirmed tickets, and paid revenue grouped by currency. Search, category/date filters, status tabs, pagination, table view, calendar view, and manual refresh use the PostgreSQL provider event API.

## Event lifecycle

1. Create or edit the event details, schedule, location, capacity, images, and ticket types.
2. Save as a draft, or submit a draft/rejected event for review.
3. Submission sets the event to `pending_approval`. It is not public or bookable at this stage.
4. An administrator reviews and approves or rejects the event. Providers cannot approve their own events.
5. Approved events appear in public listings and can accept eligible ticket registrations.

Changing an event's ticket types does not delete existing ticket records. Removed ticket types become inactive. Capacity cannot be reduced below sold or currently reserved tickets, and active ticket capacities cannot exceed the event capacity.

## Archive and dashboard

The workspace provides active-event and archived-event views, status metrics, and allowlisted date/creation sorting. Archiving is a soft archive: only draft or rejected events without vendor or ticket bookings can be archived. Event data and history are retained, and an eligible archived event can be restored. Archived events are excluded from active lists and summary metrics.

Attendee search and booking-status filters operate on the event's loaded attendee records. The seven-day registration and check-in trend is derived from those records. Image uploads show progress and continue to use the existing media storage and ownership checks.

## Bookings and attendance

The attendee list is based on ticket-booking records. A booking can cover multiple tickets; because the current booking model does not collect separate guest identities, check-in/check-out applies to the whole booking and its quantity. Only confirmed bookings can be checked in. Duplicate check-ins, check-outs without a check-in, and repeated check-outs return a conflict response.

The attendance report exports confirmed bookings as CSV. It contains booking reference, account name, ticket type, quantity, payment state, and attendance timestamps. Paid ticket reservations remain pending until the existing payment workflow verifies payment; the event workspace does not mark a reservation paid or confirmed on its own.

Cancellation keeps booking/history records and notifies affected customers. Ticket refunds are not automatically processed by event cancellation.

## Media and permissions

Event images continue to use the existing event-media storage route and ownership checks. Provider operations are scoped to the event organizer and the corresponding event permissions. For endpoint details, see [Provider Events API](../api/PROVIDER_EVENTS_API.md).
