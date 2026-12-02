# EventHub Role-Based Dashboard Architecture

EventHub exposes exactly three main roles in the application: Admin, Provider,
and Customer. Legacy role names remain in the database only where needed for
compatibility, migration history, or provider capability distinctions.

| Main role | Dashboard | Main navigation |
| --- | --- | --- |
| Admin | `/admin/dashboard` | Permission-filtered administration, users, roles, events, providers, bookings, payments, reports, notifications, and settings |
| Provider | `/provider/dashboard` | Assigned event and/or service workspaces, profile, owned bookings, earnings, notifications, and reports |
| Customer | `/customer/dashboard` | Event discovery, bookings, payment history, notifications, profile, settings, and support |

Each dashboard has its own responsive sidebar and navigation. Frontend routes
select the main role, while the API remains responsible for authorization.

## Admin dashboard

Administrators share `/admin/dashboard` and see only sections permitted by
their assigned permissions. Super Administrator status remains an internal
privilege distinction: the dedicated `is_super_admin` role flag grants
system-wide control, while ordinary Admin accounts are limited to their
assigned permissions. The role distinction is not exposed as a fourth main
role in user-facing navigation or role selection. The overview shows platform
statistics and a table of Provider applications awaiting review. Pending
applications must be moved into review before they can be approved, and
approval actions require an administrator reason. The Users section lists
registered accounts with their assigned role and account status.

## Provider dashboard

Providers share `/provider/dashboard`. The dashboard exposes the event and
service workspaces allowed by the account's capability flags:

- Organizer capability permits managing events owned by that Provider.
- Vendor capability permits managing the Provider's own vendor profile,
  services, quotations, availability, and vendor-side bookings.
- Accounts migrated from both legacy roles retain both capabilities.
- A Provider without legacy subtype history defaults to both capabilities;
  ownership and provider-profile checks still scope data and mutations.

The backend enforces capability and ownership checks independently of the
workspace buttons. Vendor business terminology remains in the marketplace and
administrative workflows.

## Customer dashboard

Customers use `/customer/dashboard` for public event discovery and their own
bookings, payment history, notifications, profile, and account settings.
The Overview includes upcoming events, a Discover events table with booking
links, and a My tickets tab for confirmed and payment-due ticket reservations.
Saved events are scoped to the signed-in customer in that browser's local
storage; they are not synchronized across devices. Customer APIs scope private
records to the authenticated user. Customer sessions do not satisfy Admin or
Provider route guards.

## Main-role and permission mapping

| Existing role or account state | Main role | Additional authorization |
| --- | --- | --- |
| Admin / Administrator / Super Administrator | Admin | `is_super_admin` and assigned permissions determine the privilege level |
| Event Organizer | Provider | Event capability is retained; event operations are owner-scoped |
| Vendor | Provider | Vendor capability is retained; service and booking operations are profile-scoped |
| Customer / Visitor / Guest | Customer | Private customer operations remain owner-scoped |

The backend policy matrix in `backend/src/lib/rbac.js` contains only `admin`,
`provider`, and `customer`. Provider's curated permission set covers event,
service, booking, quotation, notification, and messaging workflows. It does
not include Admin, system, role, user-management, refund, or export privileges.
The middleware also filters stored role permissions through this policy.

Legacy role assignments are used to resolve their main role before migration.
After migration 043, the migration-history table preserves legacy provider
capability distinctions without deleting role definitions or their permission
records.

## Login, navigation, and API authorization

Successful login and session restoration map users to:

- Admin -> `/admin/dashboard`
- Provider -> `/provider/dashboard`
- Customer -> `/customer/dashboard`

The same main role is restored after refresh. Direct dashboard URLs are guarded
in the frontend; API authorization is authoritative. Missing authentication
returns 401, while an authenticated but unauthorized role, capability, or
owner returns 403 (or a scoped 404 where the endpoint avoids disclosing a
record's existence). Provider event and vendor endpoints check both subtype
capability and ownership. Customer booking, payment, and profile endpoints
check ownership. Notifications are returned and changed only for the owning
account.

## Database migration and rollback

Migrations are additive and must run in order after the earlier migrations:

1. `042_assign_admin_dashboard_view.sql` grants the dashboard view permission
   to the non-super Admin role.
2. `043_merge_organizer_vendor_to_provider.sql` creates the Provider role if
   needed, records each legacy Organizer/Vendor assignment in
   `provider_role_migration_history`, inserts a Provider assignment without
   duplicating an existing one, and removes only those legacy provider
   assignment rows. It creates the curated Provider permissions and
   deactivates the legacy provider role rows. It does not merge or rewrite
   Admin/Super Administrator or Customer assignments and does not delete role
   definitions, role permissions, users, profiles, events, bookings, or
   payments. The migration fails closed if duplicate Provider roles or
   administrative flags on a Provider role are found.
3. `044_main_role_mapping.sql` adds/backfills the `roles.main_role` mapping
   (`admin`, `provider`, or `customer`) and its lookup index. Legacy Admin and
   Customer role records remain available for compatibility and privilege
   distinctions.
4. `045_assign_admin_permissions.sql` restores the granular permission set for
   ordinary Admin roles without granting wildcard permissions.
5. `046_provider_oauth_role.sql` records legacy Organizer/Vendor OAuth
   registration roles in `oauth_registration_role_migration_history`, maps
   those pending registrations to Provider, and constrains new OAuth
   registration roles to Customer or Provider. It does not modify user or
   business records.

No automatic down migration is provided. Before rollback, take a backup and
review `provider_role_migration_history`, including
`provider_assignment_preexisting`. Restore legacy assignments from history
only after checking for Provider assignments and data created after migration;
do not remove those newer assignments or business data as part of rollback.
OAuth role history is retained separately in
`oauth_registration_role_migration_history`.
Deploy application code only after the required migrations are verified, or
ensure the runtime is restarted after schema changes.

Never apply these migrations to production without explicit authorization.
The isolated-Neon migration runner uses an allowlist and explicit target
confirmation.

## Validation results and known issues

Latest local validation:

- Full backend suite: 661 passed, 0 failed, 30 skipped.
- Full frontend suite: 268 passed, 0 failed, 0 skipped.
- Frontend production build: successful (2,671 modules transformed).
- `git diff --check`: successful; Git reported line-ending conversion
  warnings.
- The backend test runner is `backend/scripts/run-tests.js`. Running it
  directly from the repository root passed; `node scripts/run-tests.js` at the
  root is not a valid path because no root-level `scripts` directory exists.

The allowlisted isolated-Neon check applied and verified migration 046 and
the canonical OAuth registration-role constraint. It found no remaining
legacy role assignments, confirmed the Provider permission set is scoped and
does not grant Admin permissions, and confirmed user, profile, event, booking,
and payment counts were unchanged. The schema check verified 61/61
application tables, 100 foreign keys, and 208 indexes. No production database
was accessed or changed.

The 30 skipped PostgreSQL integration tests were not run as part of the local
suite; schema and migration verification do not substitute for those
end-to-end tests. Browser verification confirmed that public registration
offers only Customer and Provider and that an anonymous visit to the Provider
dashboard redirects to login. An authenticated browser login, account
creation, and dashboard feature walkthrough were not performed; the observed
unauthenticated session request returned the expected 401.

Known risks:

- Provider capability and ownership behavior requires the PostgreSQL
  integration suite for end-to-end verification; 30 integration tests remain
  skipped in the local test run.
- Rollback requires manual review of Provider assignments created after
  migration; no down migration is included.
- Legacy role records are retained intentionally. They must not be made
  assignable or displayed as additional main roles.
