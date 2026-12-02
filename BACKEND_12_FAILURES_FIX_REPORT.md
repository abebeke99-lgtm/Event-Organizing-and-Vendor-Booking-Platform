# Backend Test Failure Investigation and Fix Report

## Executive summary

The request referred to 12 failing backend tests. Two baseline runs of the
repository's backend test command both reproduced **18 failures** (not 12).
All 18 have been investigated individually. The fixes preserve the canonical
roles, authentication, RBAC checks, email verification, and administrator
approval requirements.

The full backend and frontend suites now pass. No tests were removed, skipped,
or weakened to obtain a passing result. Several baseline expectations were
incorrect or dependent on ambient configuration; those tests were made
deterministic and now assert the documented behavior.

## A. Original baseline

The backend suite was run twice before changing code:

```text
npm --workspace backend test
```

Both runs produced the same result:

| Run | Total | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: | ---: |
| Baseline 1 | 742 | 694 | 18 | 30 |
| Baseline 2 | 742 | 694 | 18 | 30 |

Baseline logs were retained outside the repository at
`%TEMP%\eventhub-backend-baseline-20261202.log` and
`%TEMP%\eventhub-backend-baseline-repeat-20261202.log`.

The 30 skipped tests are environment-gated integration tests. They were not
counted as passing.

## B. Failure-by-failure investigation

| # | Failing test (file) | Baseline expected → actual | Root cause, source, and fix | Verification |
| ---: | --- | --- | --- | --- |
| 1 | `administrator role names are consistent between sign-in and admin authorization` (`backend/test/adminLogin.test.js`) | Expected the canonical Admin role in the login response; the test errored reading `role` from an absent response object. | `backend/src/app.js` mounted `/api/auth` with the public-auth mode. Mounted it using the Admin namespace mode so the response and authorization behavior match the Admin login contract. | Passed in the auth/RBAC regression run and full suite. |
| 2 | `shared avatar endpoint stores and removes the authenticated administrator photo` (`backend/test/adminProfileApi.test.js`) | Expected HTTP 200; received 500. | Admin profile-photo handling did not consistently use the shared photo validation/storage path. `backend/src/lib/profilePhoto.js` now handles the shared R2 and database-backed photo paths; `backend/src/routes/admin.js` passes the app's configured storage to it. | Passed individually and in full suite; selected Neon profile-photo integration passed. |
| 3 | `summarises customer activity across events, bookings, quotations, and payments` (`backend/test/customerDashboard.test.js`) | Expected 2 matching activities; received 1. | The fixture used fixed dates that had aged outside the dashboard's current time window. The test now creates dates relative to the test's current time; production date filtering was not changed. | Passed individually and in full suite. |
| 4 | `all static backend error and message literals have Amharic translations` (`backend/test/localization.test.js`) | Expected no untranslated literals; found seven new photo-storage and invitation messages. | Newly added error/message strings lacked Amharic entries. Added translations in `backend/src/lib/localization.js`. | Passed individually and in full suite. |
| 5 | `PostgreSQL admin creates active provider/customer accounts with hashed passwords and generated IDs` (`backend/test/postgresAdminInvitations.test.js`) | Expected HTTP 201 from direct-password account creation; received HTTP 400. | The test assumed Admin-created accounts are immediately active and receive passwords. The backend's intended contract is passwordless invitation: accounts remain pending, unverified, and without password hashes until the recipient completes the flow. Corrected the test to provide required usernames and assert that contract, hash-only invitation tokens, and stubbed email delivery. Aligned the Admin UI to the same invitation flow in `frontend/src/AdminUserManagement.jsx` and `frontend/src/adminUserManagementUtils.js`; it no longer collects or submits a direct password. | Passed individually and in full suite. |
| 6 | `PostgreSQL admin creates a user with an R2 profile photo and serves it to authorized admins` (nested test in `backend/test/postgresAdminInvitations.test.js`) | Expected HTTP 201 from direct-password creation; received HTTP 400. | Same outdated direct-password assumption as item 5, in the mocked-R2 photo case. Updated the fixture to use the passwordless invitation contract while retaining coverage that the stored photo is served only to authorized admins. | Nested test passed in the targeted auth/RBAC run and full suite. |
| 7 | `PostgreSQL session endpoints return an empty session when no cookie is present` (`backend/test/postgresAuth.test.js`) | Expected the Admin namespace's empty-session response; received the public namespace's `Unauthorized` response shape. | `/api/auth` used the wrong router mode. Corrected the mount in `backend/src/app.js`; no authentication middleware was removed. | Passed in auth/RBAC regression run and full suite. |
| 8 | `administrator registration is not exposed through the admin authentication namespace` (`backend/test/postgresAuth.test.js`) | Expected HTTP 403; received HTTP 400 from the wrong namespace's validation. | Same `/api/auth` router-mode error. Admin registration is now rejected by the Admin namespace as intended; public registration remains limited to Customer and Provider. | Passed in auth/RBAC regression run and full suite. |
| 9 | `administrator session inspection does not disguise a database schema error as 401` (`backend/test/postgresAuth.test.js`) | Expected HTTP 500 for the simulated schema error; received HTTP 401. | The wrong auth namespace treated the request as an unauthenticated public session rather than following the Admin session/error path. Corrected the router mount; database errors remain surfaced as server errors. | Passed in auth/RBAC regression run and full suite. |
| 10 | `administrator login creates an admin session and logout invalidates it` (`backend/test/postgresAuth.test.js`) | Expected the Admin session-cookie contract; received a `platform_session` cookie. | The Admin login path was mounted as public auth. Corrected `/api/auth` to use the Admin namespace; logout and session invalidation remain enforced. | Passed in auth/RBAC regression run and full suite. |
| 11 | `normal platform login accepts customer, provider, and organizer roles without admin permissions` (`backend/test/postgresAuth.test.js`) | Expected a Customer request to the Admin login namespace to be rejected with HTTP 403; received HTTP 200. | The Admin namespace was incorrectly mounted in public mode. The corrected mount restricts that namespace while `/api/platform` continues to provide normal platform authentication. | Passed in auth/RBAC regression run and full suite. |
| 12 | `PostgreSQL application auth persists registration, login, and session operations` (`backend/test/postgresAuth.test.js`) | Expected no accounts from the prohibited Admin-namespace registration path; observed 2. | The wrong router mode exposed public registration behavior at `/api/auth`. Corrected the mount so the Admin namespace does not create registrations; public Customer/Provider registration remains available through its intended route. | Passed in auth/RBAC regression run and full suite. |
| 13 | `stored settings merge with safe defaults and parse boolean values strictly` (`backend/test/systemSettings.test.js`) | Expected an exception for an incomplete office-coordinate pair; no exception was thrown. | `mergeSystemSettings` filled a missing coordinate with a default before rejecting incomplete persisted coordinates. Added validation of the stored coordinate pair in `backend/src/lib/systemSettings.js` before default merging. | Passed individually and in full suite. |
| 14 | `public availability returns only non-sensitive system settings` (`backend/test/systemSettingsApi.test.js`) | Expected `emailVerificationConfigured: false`; ambient SMTP configuration made the actual value `true`. | The test assumed the machine had no email configuration. It now explicitly injects an unconfigured email sender, making the test independent of ambient environment variables. Public response behavior was not weakened. | Passed individually and in full suite. |
| 15 | `shared avatar reads only the authenticated account photo and returns 204 when missing` (`backend/test/userAvatarApi.test.js`) | Expected HTTP 200 for a stored photo; received HTTP 204. | The shared avatar route and profile-photo data/storage paths were inconsistent. Updated `backend/src/routes/userAvatar.js` to use the shared photo helper and configured storage, supporting the database and R2 paths. | Passed individually and in full suite; selected Neon profile-photo integration passed. |
| 16 | `shared avatar exposes database read failures as server errors` (`backend/test/userAvatarApi.test.js`) | Expected HTTP 500; received HTTP 204. | The inconsistent photo-read path treated the tested database error path as a missing photo. The shared helper now distinguishes missing photos from database/storage failures and surfaces failures. | Passed individually and in full suite. |
| 17 | `multipart avatars are isolated to the authenticated customer, organizer, or vendor` (`backend/test/userAvatarApi.test.js`) | Expected HTTP 200; received HTTP 500 with `ReferenceError: validateProfilePhoto is not defined`. | The route referenced validation that was not defined in its module. It now delegates to the shared validator and storage helper; authenticated-account scoping is retained. | Passed individually and in full suite. |
| 18 | `shared avatar endpoint rejects unsupported MIME types and mismatched image data` (`backend/test/userAvatarApi.test.js`) | Expected HTTP 400; received HTTP 500 with the same undefined-validator error. | Same missing shared validation dependency. The shared validator now returns the expected client validation error for unsupported or mismatched image data. | Passed individually and in full suite. |

### Failure count clarification

The test runner counted the failed nested R2 subtest and its failed parent as
separate failures. The table lists both explicitly because both appeared in
the TAP result, even though they shared the same outdated direct-password
invitation assumption. No failure was omitted from investigation.

## C. Modified and added files

### Files changed to implement fixes or add/update regression coverage

- `backend/src/app.js` — corrected `/api/auth` Admin namespace mounting.
- `backend/src/lib/localization.js` — added Amharic translations for new messages.
- `backend/src/lib/profilePhoto.js` — unified profile-photo validation and shared
  database/R2 storage behavior.
- `backend/src/lib/systemSettings.js` — rejects partial stored office coordinates.
- `backend/src/routes/admin.js` — passes shared storage into Admin photo handlers.
- `backend/src/routes/platform.js` — uses shared photo handling/storage where
  the platform routes manage profile photos.
- `backend/src/routes/userAvatar.js` — uses shared validation and storage for
  authenticated avatar operations.
- `backend/test/adminProfileApi.test.js` — updated Admin shared-photo regression
  coverage.
- `backend/test/customerDashboard.test.js` — made date fixtures relative to now.
- `backend/test/postgresAdminInvitations.test.js` — asserts the passwordless
  invitation contract and stubs email delivery.
- `backend/test/systemSettingsApi.test.js` — explicitly controls email
  configuration in the availability test.
- `backend/test/userAvatarApi.test.js` — updated shared-avatar regression coverage.
- `frontend/src/AdminUserManagement.jsx` — removed direct-password creation UI
  in favor of invitations.
- `frontend/src/adminUserManagementUtils.js` — aligned validation and payload
  construction to passwordless invitations.
- `frontend/test/adminUserManagementModal.test.js` — updated modal coverage for
  invitation creation.
- `frontend/test/adminUserManagementUtils.test.js` — updated invitation
  validation/payload tests.

There are no tracked deletions. `BACKEND_12_FAILURES_FIX_REPORT.md` is the
requested new report.

### Pre-existing worktree items preserved

The worktree was already dirty before this task. The following unrelated or
pre-existing items were not removed or reverted:

- `.head-check` — existing gitlink/worktree anomaly. `git submodule status`
  reports that it has no mapping in `.gitmodules`; it was left untouched.
- `BACKEND_FIX_VERIFICATION_REPORT.md`
- `backend/neon-test-output.txt`
- `backend/postgres/migrations/051_add_profile_photo_url.sql`
- `backend/test-exit.txt`
- `backend/test-final.txt`
- `backend/test-out.txt`
- `backend/test-output2.txt`
- `git-diff-check.txt`
- `git-diff.txt`

Some photo-related working-tree changes were also present before this task;
they were preserved and integrated rather than reverted. No unrelated changes
were made to those pre-existing artifacts.

## D. Final test results

| Verification | Result |
| --- | --- |
| Complete backend suite (`npm --workspace backend test`, run as part of final `npm test`) | **742 total: 712 passed, 0 failed, 30 skipped** |
| Complete frontend suite (final `npm test`) | **304 total: 304 passed, 0 failed, 0 skipped** |
| All files containing formerly failing backend tests, run individually | **70 passed, 0 failed** across those test files |
| Authentication, RBAC, invitation, registration, OTP, and email regression subset | **69 passed, 0 failed, 0 skipped** |
| System settings and platform availability formerly failing cases | **2 passed, 0 failed** (also included in the 70-test targeted run and full suite) |
| Selected isolated Neon authentication and profile-photo integration tests | **2 passed, 0 failed** |
| Isolated Neon database check | **Passed**; PostgreSQL 18 connection checks and migration state through migration 050 verified |
| Frontend production build (`npm run build`) | **Passed**; Vite emitted a non-fatal large-chunk warning |
| Whitespace check (`git diff --check`) | **Passed**; only Git's existing LF-to-CRLF working-copy warnings were printed |

The 30 gated integration tests remain **skipped**, not passed. The database
integration tests that were run used the isolated Neon test branch; no
production database was modified.

The authentication/RBAC subset included the previously failing Admin role and
six PostgreSQL auth-namespace cases, public role restrictions, Admin endpoint
authorization, invitation behavior, registration/approval, verification OTP,
password-reset OTP, and email-delivery behavior using test doubles.

## E. Remaining blockers and external services

- **SMTP / email verification / OTP delivery:** Tests use injected senders or
  simulated delivery outcomes; no real email was sent. Live SMTP delivery,
  verified-sender/domain status, and production OTP delivery were not tested.
  Those require explicitly authorized SMTP configuration.
- **Cloudflare R2:** R2 unit tests use a mocked client and the nested Admin photo
  regression uses mocked storage. Selected Neon profile-photo integration
  passed, but no live Cloudflare bucket operation was performed. Live R2
  connectivity remains unverified without explicitly authorized credentials.
- **Authorized accounts:** No real account was created, and no real
  administrator approval workflow was performed against production.
- **External service access:** No real email, Cloudflare account, or production
  service was contacted during testing.

Configuration-dependent live service checks are therefore **not claimed as
passed**.

## F. Security and data-safety verification

- Canonical `Admin`, `Provider`, and `Customer` roles were retained.
- Admin API access remains protected by existing authentication and RBAC
  permission checks; a non-admin Customer is rejected from the Admin login
  namespace.
- `/api/platform` remains the public Customer/Provider authentication route;
  `/api/auth` uses the Admin namespace behavior.
- Public registration still does not grant Admin privileges.
- Admin-created accounts remain passwordless and pending until the invitation,
  verification, and approval flows are completed.
- Email verification and Admin approval checks were not bypassed.
- Password hashes, invitation token hashing, authorization middleware, and
  validation were not removed or weakened.
- No credentials, tokens, database URLs, or API secrets were added.
- No production database was modified; database checks and integration tests
  used only the isolated Neon test database.
- No commit or push was made.

## Final worktree status

The worktree remains dirty for the implementation and pre-existing items listed
above, plus this report. `git diff --check` passes. The `.head-check` gitlink
anomaly remains unresolved and untouched.
