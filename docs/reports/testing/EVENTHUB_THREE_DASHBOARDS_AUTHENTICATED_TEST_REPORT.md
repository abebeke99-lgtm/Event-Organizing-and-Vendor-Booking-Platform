# EventHub Three Dashboards - Authenticated Test Report

Generated: 2026-12-10T17:28:36.869Z

## Exit status

Playwright process exit code: 1

## Credentials

All three benchmark account credential pairs were available. No passwords are recorded here.

## Dashboard summary

| Dashboard | PASS | FAIL | BLOCKED | NOT TESTED |
|---|---:|---:|---:|---:|
| Admin (11) | 0 | 0 | 0 | 11 |
| Customer (13) | 0 | 0 | 0 | 13 |
| Provider (18) | 0 | 0 | 0 | 18 |

## Playwright evidence

- Passed: 1
- Failed: 0
- Skipped/BLOCKED: 0

## RBAC summary

| R-ID | Status | Evidence |
|---|---|---|
| R-01 | PASS | Unauthenticated `/api/auth/me`, `/api/platform/me`, and protected routes were exercised; protected routes returned 401. |
| R-02 to R-12 | NOT TESTED | Run the full authenticated role workflow suite and database/RBAC verification before assigning PASS or FAIL. |

## Remaining requirements

- Supply dedicated real test accounts through the documented `EVENTHUB_BENCHMARK_*` environment variables.
- Complete database read-only verification for IDs A-01 through R-12.
- Do not claim PASS for any unexecuted feature.

## Evidence files

- [Raw Playwright JSON](./dashboard-authenticated-playwright.json)
