# API Route Verification

## Scope and method

This report covers the failing vendor/provider requests, organizer reports and
the organizer favorites/messages calls traced from the frontend. Route
registration and ownership behavior were checked in the Express PostgreSQL
routers; request/response behavior was exercised with focused route tests.
Direct unauthenticated requests to the local Express server and through Vite
were also used to distinguish registered protected routes from 404s.

`PASS` means the frontend path matches a registered backend path and the
focused route/ownership contract is covered by tests. It does not claim that a
production database or deployment was exercised.

## Route comparison

| Frontend request | Backend registration | Method | Authentication and permission | Status |
| --- | --- | --- | --- | --- |
| `/api/vendor/profile` | `/api/vendor` + `GET, POST, PATCH /profile` in `postgresVendor.js` | GET, POST, PATCH | Provider session and `services` capability; profile scoped to current vendor; creation requires business name, active category, and description | PASS |
| `/api/vendor/account` | `/api/vendor` + `GET /account` in `postgresVendor.js` | GET | Provider session and `services` capability; current account only | PASS |
| `/api/vendor/categories` | `/api/vendor` + `GET /categories` in `postgresVendor.js` | GET | Provider session and `services` capability | PASS |
| `/api/vendor/media` | `/api/vendor` + `GET /media` in `postgresVendor.js` | GET | Provider session and `services` capability; media scoped to current vendor | PASS |
| `/api/vendor/payments` | `/api/vendor` + `GET /payments` in `postgresVendor.js` | GET | Provider session and `services` capability; payments scoped through owned bookings | PASS |
| `/api/vendor/services` | `/api/vendor` + `GET /services` in `postgresVendor.js` | GET | Provider session, `services` capability, and `services.manage_own` | PASS |
| `/api/vendor/packages` | `/api/vendor` + `GET /packages` in `postgresVendor.js` | GET | Provider session and `services` capability; packages scoped through owned services | PASS |
| `/api/vendor/services/:id/history` | `/api/vendor` + `GET /services/:id/history` in `postgresVendor.js` | GET | Provider session, `services` capability, `services.manage_own`, and service ownership check | PASS |
| `/api/platform/organizer/reports` | `/api/platform/organizer` + `GET /reports` in `postgresOrganizerPlanning.js` | GET | Provider session, `events` capability, organizer-role check; SQL is scoped to the current organizer | PASS |
| `/api/platform/organizer/favorites` | `/api/platform/organizer` + `GET, POST /favorites` in `postgresOrganizerPlanning.js` | GET, POST | Provider session, organizer-role check, `favorites.manage_own`; vendor must be verified | PASS |
| `/api/platform/organizer/favorites/:vendorId` | `/api/platform/organizer` + `DELETE /favorites/:vendorId` in `postgresOrganizerPlanning.js` | DELETE | Provider session, organizer-role check, `favorites.manage_own`; delete is user-scoped | PASS |
| `/api/platform/organizer/messages` | `/api/platform/organizer` + `GET, POST /messages` in `postgresOrganizerPlanning.js` | GET, POST | Provider session, organizer-role check; `messages.view` for reading and `messages.send` for sending; event/booking ownership enforced | PASS |
| `/api/platform/organizer/messages/:id/read` | `/api/platform/organizer` + `POST /messages/:id/read` in `postgresOrganizerPlanning.js` | POST | Provider session, organizer-role check, `messages.view`; recipient and event ownership enforced | PASS |

## Proxy and runtime checks

- Development API calls use the relative `/api` prefix. Vite derives the proxy
  origin from `VITE_API_URL`; `frontend/.env.development` targets the Express
  service at `127.0.0.1:4000`.
- `/api/health` returned HTTP 200 from Express directly and through Vite.
- The organizer favorites, messages, reports, and vendor service-history paths
  returned HTTP 401 without a session from both Express and Vite. These
  protected-route responses confirm they are no longer 404s and that the Vite
  proxy reaches Express.
- A provider with no `vendor_profiles` row now gets an explicit setup response
  from `GET /api/vendor/profile`, can load categories/account data, and can
  create a pending profile with `POST /api/vendor/profile`. Dependent service
  endpoints return `409 VENDOR_PROFILE_REQUIRED` until setup; the UI redirects
  to profile setup before making those requests.
- The public frontend's existing bundle contains
  `https://event-organizing-and-vendor-booking-platform.onrender.com` as its API
  origin, but that deployed origin returned 404 for `/api/health`. Its current
  deployment configuration must be confirmed; no replacement host was guessed.

## Root causes and fixes

- The PostgreSQL organizer router did not register the reports endpoint even
  though the legacy MySQL router did. Added a PostgreSQL report query with
  validated filters, parameterized SQL, and organizer scoping.
- The organizer favorites/messages handlers existed only in the legacy
  organizer router. Customer favorites/messages routes are not substitutes.
  Added PostgreSQL organizer routes with role/permission checks, ownership
  scoping, input validation, and message notifications/audit records.
- The provider service workspace requested `/vendor/services/:id/history`, but
  the PostgreSQL vendor router had no corresponding registration. Added a
  service ownership check before returning audit history.
- The provider router was registered, but its shared middleware returned
  `404 Vendor profile not found` for valid provider accounts without a business
  profile. Added an explicit profile-creation flow and prevented profile-
  dependent requests until the user supplies actual business details.
- Vite already forwarded `/api`, `/uploads`, and `/socket.io` to the configured
  backend origin. The visible port `5173` is the frontend proxy entry point,
  not evidence that Express was bypassed; no proxy rewrite was needed.

## Validation and remaining limits

- Focused PostgreSQL organizer/provider route tests: 11 passed, 1 skipped
  (optional Neon integration test).
- Frontend suite: 442 passed.
- Production frontend build: passed; Vite reports an existing JavaScript chunk
  larger than 500 kB.
- Full backend suite: 785 passed, 58 failed, 34 skipped. Failures were in
  unrelated admin, contact, customer, and system-settings fixtures; the focused
  organizer/vendor suites pass. Production API health and authenticated
  production behavior remain unverified.
