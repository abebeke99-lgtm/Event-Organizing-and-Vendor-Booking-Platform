# Provider Service Request Workflow

Service requests use the existing `quotations` table and booking flow. A separate service-request table was not added.

1. A customer discovers only public eligible services (active and approved, with an approved/verified provider).
2. The customer submits a service quote request through `POST /api/platform/service-quote-requests`.
3. The backend associates the quotation with the requested service and vendor, applies request-key deduplication, and notifies the provider.
4. The provider reviews requests in the quotation workspace (`GET /api/vendor/quotations`).
5. The provider submits an amount, notes/terms, and optional expiry using `PATCH /api/platform/quotations/:id/respond`, or declines the request.
6. The customer can accept, decline, or request a revision through `PATCH /api/platform/quotations/:id/decision`.
7. An accepted quotation does not automatically create a booking. Booking creation proceeds through `POST /api/platform/bookings`, where existing availability and booking rules apply.

Booking request status changes and provider notifications are handled by the existing booking APIs. Payment tracking remains in the existing booking/payment system.

The quotation form supports a quote amount, terms/additional-cost notes, and validity date. It does not currently expose separate quantity, discount, completion-time, or line-item additional-charge fields.
