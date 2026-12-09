# EventHub Project Structure

This document describes the tracked repository structure and its existing
architectural conventions.

```text
Event-Organizing-and-Vendor-Booking-Platform/
├── backend/
│   ├── src/
│   │   ├── database/migrations/  (86 tracked SQL migrations)
│   │   ├── lib/
│   │   ├── middleware/
│   │   ├── routes/
│   │   ├── services/
│   │   ├── app.js
│   │   └── server.js
│   ├── test/
│   ├── package-lock.json
│   ├── .env.example
│   └── package.json
├── docs/
│   ├── api/
│   ├── architecture/
│   ├── database/
│   ├── deployment/
│   ├── reports/{cleanup,database,deployment,integration,postgresql,security,testing}/
│   └── testing/
├── frontend/
│   ├── public/
│   ├── src/{api,components,i18n,marketplace,pages,utils}/
│   ├── test/
│   ├── e2e/
│   ├── package.json
│   └── vite.config.js
├── scripts/{database,development,maintenance}/
├── .vscode/  (currently empty; no tracked settings)
├── node_modules/  (generated dependencies; left untouched)
├── render.yaml
├── netlify.toml
├── package.json
├── package-lock.json
├── README.md
└── .env.example
```

## Verification findings

- Root configuration is limited to the workspace manifests and active Netlify
  and Render deployment configuration, environment template, Node version,
  ignore rules, and README.
- The root npm workspace lockfile and backend lockfile are retained; the
  frontend participates in the root workspace and uses the root lockfile.
- Frontend feature modules are colocated under `frontend/src`; the project
  does not use separate `hooks`, `contexts`, `layouts`, or dashboard-barrel
  directories.
- Backend routes and shared behavior are implemented under `backend/src/routes`,
  `lib`, `middleware`, `services`, and `database`; separate controller/model
  directories are not part of this codebase.
- All 86 tracked SQL migration files remain under
  `backend/src/database/migrations`. No migration or rollback file was removed.
- Deployment, authentication, and integration documentation is kept in its
  functional category. Historical reports remain under `docs/reports/`.
- The query-inventory generator writes to
  `docs/reports/postgresql/POSTGRESQL_QUERY_CONVERSION_INVENTORY_CURRENT.csv`;
  the similarly named historical report snapshot is separate and retained.
- Script groupings under `scripts/database`, `scripts/development`, and
  `scripts/maintenance` are referenced by workspace commands and remain in
  place.
- The `.vscode/` directory currently contains no tracked settings.
  `node_modules/` was not modified.

See [API_STRUCTURE.md](../api/API_STRUCTURE.md),
[DATABASE_STRUCTURE.md](../database/DATABASE_STRUCTURE.md), and the
[cleanup report](../reports/cleanup/PROJECT_STRUCTURE_CLEANUP_REPORT.md) for
additional detail.
