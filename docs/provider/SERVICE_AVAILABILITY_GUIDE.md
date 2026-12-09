# Provider Availability Guide

Availability management currently operates at the provider/business level. The service list's availability filter uses the same provider calendar for each service.

## Calendar operations

The provider calendar displays stored available/blocked dates and dates occupied by confirmed bookings. Providers can mark a future date available or blocked, add a note, and remove an availability record. Past dates cannot be changed.

Routes:

- `GET /api/vendor/availability` returns the schedule and business operating hours.
- `POST /api/vendor/availability` creates or updates an available/blocked date.
- `PATCH /api/vendor/availability/:date` updates an existing date.
- `DELETE /api/vendor/availability/:date` removes an availability record.

The backend checks booking conflicts transactionally before changing a date. Booking creation and acceptance also use the existing server-side availability checks and reservation logic to prevent double booking.

## Current limits

The calendar supports date-level availability, not weekly recurring time slots. Capacity, per-service schedules, travel/delivery flags, and advance-booking windows are not represented in the existing schema.
