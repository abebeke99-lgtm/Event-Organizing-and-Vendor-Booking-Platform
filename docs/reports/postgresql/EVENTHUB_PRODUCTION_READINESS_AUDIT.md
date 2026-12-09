# EventHub Production Readiness Audit

**Assessment date:** 2026-11-26  
**Overall status:** **BLOCKED**  
**Production database:** Not accessed or modified

## Executive summary

This audit identified and corrected a migration 033 ordering defect, validated migrations 033–035 against the isolated Neon test database, expanded the SQL-call inventory to include operational scripts, and ran the available backend, frontend, build, dependency, and database checks.

Production readiness is not established. The inventory still contains 582 `NEEDS_FIX` markers and 827 `UNVERIFIED` call sites. The full migration check is blocked by duplicate normalized phone values detected by migration 032. The explicitly enabled Neon integration suite had 16 failing tests. Telebirr cannot be safely completed without official merchant API specifications and authorized sandbox credentials.

## 1. Database call-site inventory

The generated inventory covers JavaScript `query`/`execute` calls under `backend/src` and `backend/scripts`; tests and SQL migration statements are not counted as call sites.

| Status | Count | Evidence/interpretation |
|---|---:|---|
| Total call sites | 1,444 | 131 JavaScript files, including 50 operational-script calls |
| `CERTIFIED` | 17 | Mapped to current call-site-specific isolated-Neon evidence |
| `NEEDS_FIX` | 582 | Static compatibility markers: 545 question-mark placeholders and 37 MySQL syntax markers |
| `UNVERIFIED` | 827 | No matching query-specific execution evidence; includes operational scripts |
| `EXEMPT` | 18 | Database infrastructure calls |

The static markers do not prove every call site is reachable or independently defective. Conversely, PostgreSQL-looking SQL is not proof of correct semantics. No application query call site is reported as fixed in this audit. The route and call-site evidence review is incomplete, so the 582 markers have not been treated as 582 confirmed runtime defects, nor have untested calls been promoted to certified.

The full inventory is available at [POSTGRESQL_QUERY_CONVERSION_INVENTORY_CURRENT.csv](./POSTGRESQL_QUERY_CONVERSION_INVENTORY_CURRENT.csv), with the summary at [QUERY_INVENTORY_REPORT.md](./QUERY_INVENTORY_REPORT.md).

## 2. Issues fixed and remaining

- **Fixed:** One migration 033 defect: `email_verified` was backfilled before its column existed. The migration now creates the column idempotently before the backfill.
- **Application query call sites fixed:** 0.
- **Remaining inventory work:** 582 `NEEDS_FIX` markers and 827 `UNVERIFIED` call sites; these are inventory classifications and require individual evidence-based review.
- **Other blockers:** Migration 032 data collision, 16 failures in the Neon-enabled integration run, unavailable Telebirr technical documentation/credentials, and no production backup/restore rehearsal or production migration authorization.

## 3. Migrations 033, 034, and 035

| Migration | Isolated Neon result | Notes |
|---|---|---|
| 033 | **PASS** | Applied and verified. Added the missing idempotent email-verification column creation before its backfill. |
| 034 | **PASS** | Applied and verified. R2 file metadata schema and expected indexes were present. |
| 035 | **PASS** | Applied and verified. Notification trigger/function and expected schema artifacts were present. |

The guarded migration runner and catalog checks were extended for 033–035. These migrations were applied only to the isolated Neon test database, not production.

**Full migration chain: BLOCKED.** The checker stops at migration 032, whose duplicate-phone guard found 2 duplicate normalized-phone groups covering 6 rows. No phone values were disclosed or modified. Migration 032 must not be bypassed or made destructive to force the checker through.

The staging catalog check found 59/59 expected application tables, 96 foreign keys, and 200 indexes; this partial schema result does not clear the migration-032 blocker or certify data integrity.

Migrations 033–035 have no dedicated down migrations. Recovery therefore requires a forward fix or a verified backup restore. No production backup, restore rehearsal, or production migration was performed. Migration 034 recovery must preserve existing R2 objects; rollback of 033 must not invalidate account-verification state.

## 4. Telebirr integration

**Status: BLOCKED — not implemented or verified.**

The repository has a Chapa provider adapter but no Telebirr implementation. The official [Telebirr merchant registration page](https://www.ethiotelecom.et/telebirr/telebirr-registration-requirements-with-registration-form/) indicates API integration is part of merchant onboarding, but does not publish the technical endpoint, authentication/signature, callback, status-verification, or sandbox details needed to implement or test it. No authorized sandbox credentials were available.

No endpoints, signatures, request formats, or credentials were invented. Backend verification, duplicate-callback handling, amount/reference validation, and success/failure/pending/cancelled/replay scenarios remain untested for Telebirr. Obtain the official merchant integration package and sandbox access through authorized channels before implementation.

## 5. Automated verification

| Area | Result |
|---|---|
| Backend default suite | **PASS:** 624 passed, 30 skipped |
| Backend Neon-enabled suite (`RUN_NEON_INTEGRATION=true`) | **FAIL:** 652 passed, 16 failed, 0 skipped (668 total) |
| Neon integration failure themes | Authentication/authorization responses, an email-verification service-unavailable response, health response-shape mismatch, marketplace fixture/result mismatches, and payment state expected as `confirmed` but observed as `accepted` |
| Focused migration tests | **PASS:** 28/28 |
| Frontend tests | **PASS:** 242/242 |
| Production build | **PASS** |
| Root workspace dependency audit | **PASS:** 0 reported vulnerabilities |
| Runtime database environment validation | **PASS** |
| Isolated Neon environment guard | **PASS:** target separation checks passed before connection |
| Full PostgreSQL migration-chain/schema check | **BLOCKED:** migration 032 duplicate-phone guard |
| PostgreSQL query-inventory audit | **PASS as an inventory-generation run;** findings remain unresolved |

The Neon-enabled integration failures were not suppressed, skipped, or rewritten as passing. Their root causes have not all been established; the observed failures are not evidence that the underlying production routes or SQL are correct.

## 6. Security findings

- The root workspace dependency audit reported no known vulnerabilities.
- No comprehensive source-code security review was performed; this result must not be interpreted as a clean security assessment.
- The isolated Neon migration and seed tooling checks were used without contacting production. No production credentials or real payment credentials were used in code or logs.
- Telebirr signature verification and callback integrity remain **NOT TESTED** because official protocol documentation and sandbox access were unavailable.
- No destructive SQL or staging phone-data remediation was performed.

## 7. Production deployment readiness

**BLOCKED — do not deploy on the basis of this audit.**

Required before production readiness can be reconsidered:

1. Complete evidence-based review and appropriate testing for the 582 `NEEDS_FIX` and 827 `UNVERIFIED` call sites; correct confirmed defects and accurately retain unresolved classifications.
2. Resolve migration 032's staging data collision under an approved data policy, then rerun the complete migration chain and schema/data-integrity checks.
3. Triage and resolve or explain the 16 Neon-enabled integration failures without weakening tests.
4. Obtain official Telebirr merchant API documentation and sandbox credentials, then implement and test the documented payment lifecycle.
5. Perform and verify a production backup/restore rehearsal before any separately authorized production migration.

No live production database migration or deployment was attempted.
