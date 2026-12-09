# EventHub Project Structure Cleanup Report

Date: 2026-12-08

## Summary

This was a conservative structure and documentation cleanup, not a rebuild.
Application routes, backend/frontend implementations, environment templates,
deployment configuration, package manifests, dependencies, and database
migrations were preserved. `node_modules/` was left untouched.

The worktree was clean at the initial audit. Additional cleanup edits appeared
during validation; they were preserved and audited rather than reverted. All
referenced homepage image assets were retained after checking their URL use in
frontend source and tests.

## Organization changes

- Moved the role/dashboard and header-menu guides to `docs/architecture/`.
- Moved SMTP setup to `docs/deployment/` and the OAuth test checklist to
  `docs/testing/`.
- Moved the backup restore guide to `docs/database/`.
- Categorized the API-route and final-project verification reports under
  `docs/reports/testing/`.
- Categorized the project-maintenance and documentation-recovery histories
  under `docs/reports/cleanup/`.
- Moved the frontend dashboard verification report to
  `docs/reports/testing/`; its report content was preserved.
- Moved the generated PostgreSQL inventory from the documentation root to
  `docs/reports/postgresql/POSTGRESQL_QUERY_CONVERSION_INVENTORY_CURRENT.csv`.
  The generator now writes to this distinct path. The different historical
  snapshot, `POSTGRESQL_QUERY_CONVERSION_INVENTORY.csv`, remains alongside it.
- Corrected current API, database, deployment, architecture, and test-runner
  documentation paths. Historical report findings and dated results were
  retained rather than rewritten as current evidence.

The root remains limited to workspace/deployment configuration, lockfiles,
environment templates, Node version, ignore rules, and the README. Existing
`scripts/database/`, `scripts/development/`, and `scripts/maintenance/`
groupings were retained. The deployment check scripts have different roles and
were not treated as duplicates.

## Deletion and preservation findings

- Removed the unreferenced standalone `frontend/create-account-modal.html`
  prototype. No application import, test, build entry, or deployment reference
  was found; the active frontend remains the React/Vite application.
- Preserved all active frontend components, API routes, services, tests, and
  scripts. No source implementation was deleted or relocated.
- Retained all 86 tracked SQL migration files, the JavaScript migration file,
  and the targeted rollback SQL under `backend/src/database/`.
- Restored/preserved all eight `frontend/public/images*.jfif` assets after
  confirming that homepage source and tests reference them.
- Retained the distinct PostgreSQL inventory snapshots. The current generated
  inventory has 1,487 rows; the archived snapshot has 1,444 rows. Older reports
  retain their historical counts and are marked as dated evidence where
  relevant.
- Kept deployment configuration, root and backend lockfiles, `.env.example`
  templates, and all security/database/deployment history.
- `.vscode/` had no tracked settings and was left in place. `node_modules/`
  was not modified.

## Final documentation structure

```text
docs/
├── api/
├── architecture/
├── database/
├── deployment/
├── reports/
│   ├── cleanup/
│   ├── database/
│   ├── deployment/
│   ├── integration/
│   ├── postgresql/
│   ├── security/
│   └── testing/
└── testing/
```

The implementation intentionally retains its existing architecture:
Express routes, libraries, middleware, services, and database code are under
`backend/src/`; frontend feature modules are colocated under `frontend/src/`.
No empty controllers, models, hooks, contexts, or service directories were
created.

See [project structure](../../architecture/PROJECT_STRUCTURE.md),
[API structure](../../api/API_STRUCTURE.md),
[database structure](../../database/DATABASE_STRUCTURE.md), and
[deployment instructions](../../deployment/DEPLOYMENT.md).

## Validation

- `npm test`: backend 906 passed, 0 failed, 34 skipped; frontend 443 passed,
  0 failed. The skipped backend tests are optional integration cases.
- `npm run build`: passed; Vite transformed 2,727 modules.
- `npm --workspace backend run db:check`: passed read-only Neon PostgreSQL
  connection, `SELECT 1`, and schema check (92 tables) against the isolated
  test database.
- Backend startup against the isolated test database: `/api/health` returned
  `status: ok`, `database: connected`, and `schema: ok`; the OAuth providers
  route returned HTTP 200. The temporary server was stopped after verification.
- `node --check scripts/maintenance/audit-postgres-query-inventory.js` and
  `git diff --check`: passed.

No production database was accessed, no migration was applied, and no
deployment, commit, or push was performed.
