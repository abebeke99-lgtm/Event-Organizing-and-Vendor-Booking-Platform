# Event Ticket Attendance Schema

Migration `087_provider_event_attendance.sql` adds the `event_ticket_attendance` table. It is additive and does not change or remove existing events, ticket types, bookings, payments, or histories.

Each row is keyed by `booking_id`, which references `event_ticket_bookings` with `ON DELETE RESTRICT`. This makes attendance unique per booking and preserves history. Check-in/check-out actor IDs reference `users` with `ON DELETE SET NULL`; timestamps remain available if an account is later removed. A database check prevents a checkout timestamp without a check-in timestamp.

The existing booking model stores customer and quantity at booking level, not per-ticket guest identities. Accordingly, a check-in applies to the full booking quantity. Attendance queries join through the booking to the owning event and are not exposed across providers.

## Forward migration

The standard PostgreSQL migration runner applies numbered forward migrations. The Neon test migration allowlist and schema checker include migration 087 and the new table. The forward migration creates the table and a check-in timestamp index without altering existing rows.

## Rollback guidance

`087_provider_event_attendance.down.sql` is a manual rollback for a disposable/test deployment before attendance records are relied on. It is intentionally excluded from automatic forward migration discovery. Running it drops the new attendance table and its records.

For any environment that has recorded check-ins, use a forward-compatible application rollback (disable the attendance endpoints/UI while retaining the table) rather than dropping the table. Do not execute the down migration against production data.
