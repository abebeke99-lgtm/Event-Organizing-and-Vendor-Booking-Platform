# EventHub Three Dashboards - Authenticated Test Report

Generated: 2026-11-30T06:34:13.341Z

## Exit status

Playwright process exit code: 0

## Credentials

The following real test-account credentials were unavailable and their authenticated tests are BLOCKED:

- Admin: missing EVENTHUB_BENCHMARK_ADMIN_EMAIL, EVENTHUB_BENCHMARK_ADMIN_PASSWORD
- Customer: missing EVENTHUB_BENCHMARK_CUSTOMER_EMAIL, EVENTHUB_BENCHMARK_CUSTOMER_PASSWORD
- Provider: missing EVENTHUB_BENCHMARK_PROVIDER_EMAIL, EVENTHUB_BENCHMARK_PROVIDER_PASSWORD

## Dashboard summary

| Dashboard | PASS | FAIL | BLOCKED | NOT TESTED |
|---|---:|---:|---:|---:|
| Admin (11) | 0 | 0 | 11 | 0 |
| Customer (13) | 0 | 0 | 13 | 0 |
| Provider (18) | 0 | 0 | 18 | 0 |

## Playwright evidence

- Passed: 1
- Failed: 0
- Skipped/BLOCKED: 3

## RBAC summary

| R-ID | Status | Evidence |
|---|---|---|
| R-01 | PASS | Unauthenticated `/api/auth/me`, `/api/platform/me`, and protected routes were exercised; protected routes returned 401. |
| R-02 to R-12 | BLOCKED | Real role accounts were not supplied. |

## Remaining requirements

- Supply dedicated real test accounts through the documented `EVENTHUB_BENCHMARK_*` environment variables.
- Complete database read-only verification for IDs A-01 through R-12.
- Do not claim PASS for any unexecuted feature.

## Evidence files

- [Raw Playwright JSON](./dashboard-authenticated-playwright.json)
