# Production deployment

The production stack is a Render Node/Express API, the existing Netlify
React/Vite site, and PostgreSQL. The backend requires PostgreSQL and rejects
MySQL. Do not run migrations, seeds, or other data-changing commands as part of
deployment unless the migration has been reviewed and the configured target is
verified.

## 1. Deploy the Render API

In Render, create or update a Blueprint from this repository's `main` branch. `render.yaml` pins the service to this repository, uses the repository root, installs the npm workspaces with `npm ci`, starts the backend with `npm run start`, and uses `/api/health` as its health-check path. Confirm the service URL assigned by Render; the Blueprint's service name is `event-organizing-and-vendor-booking-platform`.

Set these **required** Render environment variables:

- `NODE_ENV=production`
- `WEB_ORIGIN=https://infobekele.netlify.app` (comma-separate additional exact HTTPS frontend origins if needed; do not use `*`)
- `COOKIE_SECURE=true`
- `COOKIE_SAME_SITE=none`
- `DB_DIALECT=postgres`
- `DB_SSL=true`
- `DATABASE_URL`: Neon PostgreSQL pooled connection URL with TLS enabled
- `JWT_SECRET`: a private random secret of at least 32 characters. The Render Blueprint generates it automatically.
- `CLIENT_URL=https://infobekele.netlify.app` (the public frontend origin)

Render supplies `PORT`; Express listens on that port and `0.0.0.0`. Put all database credentials in Render's environment settings, not in Git or chat. `DIRECT_URL` is only needed when running reviewed PostgreSQL migrations manually; it must target the same Neon project using the direct endpoint.

In the Render Dashboard, open the service's **Environment** page. Confirm the fixed production settings above are present (they are supplied by the Blueprint). Set the pooled Neon `DATABASE_URL` secret. Add `DIRECT_URL` only if a reviewed migration will be run manually. TLS certificate verification remains enabled. Save changes and deploy. Never paste credentials into chat or source files.

These settings are **optional**:

- `FRONTEND_URL`: public frontend URL used in email links and OAuth callback redirects. Set one frontend origin (for example `https://infobekele.netlify.app`). If omitted, OAuth redirects use the first origin in `WEB_ORIGIN`.
- Google and Microsoft sign-in are optional. Configure these server-only variables after creating an OAuth/OIDC app in each provider console:
  - Google: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL`, `GOOGLE_OAUTH_ENABLED`
  - Microsoft Entra ID: `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_TENANT_ID`, `MICROSOFT_CALLBACK_URL`, `MICROSOFT_OAUTH_ENABLED`
  - Set `WEB_ORIGIN` to the allowed frontend origins, `CLIENT_URL` or `FRONTEND_URL` to the frontend URL used after authentication, and `JWT_SECRET` to a private random value of at least 32 characters. Keep OAuth client secrets and `JWT_SECRET` only in the backend environment. Locally, use `COOKIE_SECURE=false` and `COOKIE_SAME_SITE=lax`; production cookies are always Secure, and `SameSite=None` is needed only when the frontend and API are on different sites.
  - Local callback URLs must be exactly `http://127.0.0.1:4000/api/platform/oauth/google/callback` and `http://127.0.0.1:4000/api/platform/oauth/microsoft/callback`. Register those exact URIs in Google Cloud Console and Azure Portal; `localhost` is not interchangeable with `127.0.0.1`.
  - Production callback URLs must be `https://<api-host>/api/platform/oauth/google/callback` and `https://<api-host>/api/platform/oauth/microsoft/callback`, with `<api-host>` replaced by the deployed API host. The values in the provider consoles and backend environment must match exactly.
  - Google Cloud Console: configure the OAuth consent screen, add the frontend origin (for example `http://127.0.0.1:5173`) to authorized JavaScript origins, and add the API callback to authorized redirect URIs. Azure Portal: add the Microsoft callback as a **Web** platform redirect URI. Set `MICROSOFT_TENANT_ID` to `common` for organizational and personal accounts, `organizations` for work/school accounts, `consumers` for personal accounts, or a tenant GUID for one organization; configure the app's supported account types to match.
  - Both providers use OIDC state, nonce, and PKCE, and credentials remain on the backend. `GET /api/platform/oauth/providers` reports configuration status; this does not prove a complete provider flow. OAuth does not create accounts or assign roles; unlinked identities use the standard registration flow, which cannot assign Admin. Microsoft identities without a verified email cannot be used to link or register until the existing email-verification flow succeeds. Existing matching accounts must confirm their password before provider linking. Password sessions last 8 hours, or 30 days when Remember me is selected.
  - Keep the provider flag `false` until its credentials, callback URL, and provider-console settings are in place. Set it to `true` in a controlled test environment to run the real end-to-end sign-in; leave it `false` in production until that test succeeds. The login and registration buttons are enabled only when the server reports a complete configuration. Email/password login remains available.
  - New provider identities continue through the existing registration form. Verified provider identity is carried in a short-lived HttpOnly cookie, bound to the verified email, and attached to the customer account in the same transaction. The account remains pending administrator approval and receives no session until existing approval rules allow it.
  - Instagram is not offered as a general consumer authentication provider.
- Footer social profile URLs are configured through the `VITE_TELEGRAM_URL`, `VITE_FACEBOOK_URL`, `VITE_WHATSAPP_URL`, `VITE_LINKEDIN_URL`, and `VITE_YOUTUBE_URL` build variables. Keep them blank until the official EventHub profiles are confirmed; unconfigured icons remain disabled instead of linking to unofficial accounts.
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`, `SMTP_SECURE`: configure valid SMTP delivery for password-reset and password-change emails. Keep credentials private.
- `OTP_EMAIL_SECRET`: required private random secret of at least 32 bytes used to HMAC reset and verification codes. Set it in Render's secret environment settings and local `backend/.env`; never commit it or put it in a `VITE_*` setting. `OTP_HMAC_SECRET` is accepted only as a legacy alias and must match when both are set.
- `OTP_EXPIRY_MINUTES=10`: OTP lifetime (the backend accepts 1–30 minutes); the reset-session token always expires after 10 minutes.
- `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_CHAT_MODELS`: configure only when enabling the AI assistant. `OPENAI_API_KEY` is a backend secret.
- `PAYMENT_PROVIDER_ADAPTER`: optional server-side payment adapter module; do not set it unless a real provider adapter is configured.
- `PLATFORM_STATUS` and `MAINTENANCE_MODE`: optional platform status overrides; leave unset for the normal open state.

Do not configure `SESSION_SECRET`: database-backed random session tokens are used; the variable is reserved for a future integration. Do not configure bootstrap or seed passwords for a normal deployment. Do not create demo or fake administrator accounts. Do not initialize, reset, seed, or otherwise replace the production database.

The OTP flow adds the idempotent migration
`backend/src/database/migrations/017_password_reset_otp_sessions.sql`. Review
its SQL and apply it manually to the intended PostgreSQL database before
enabling this flow; application startup does not apply it. The endpoints are
`POST /api/platform/account/password/forgot`,
`POST /api/platform/account/password/verify-otp`, and
`POST /api/platform/account/password/reset`. SMTP is required for delivery;
delivery failures are reported through sanitized backend diagnostics without
logging the code or email body.

`RENDER_GIT_COMMIT` is supplied by Render. `GIT_COMMIT` is an optional fallback for other hosts. `API_PORT` and `VITE_API_PROXY_TARGET` are local Vite development settings, while `TEST_USER_EMAIL`, `TEST_USER_NAME`, `TEST_USER_ROLE`, and `TEST_USER_PASSWORD` are local-only test-user inputs; do not set these on production services.

## 2. Configure and deploy the Netlify frontend

Use the repository root as the base directory, `npm ci && npm run build` as the build command, and `frontend/dist` as the publish directory. The SPA fallback is `frontend/public/_redirects`.

Set these **required** Netlify build environment variables:

- `VITE_API_URL`: the actual Render service HTTPS URL ending in `/api`, for example `https://<your-render-service>.onrender.com/api`. Replace the example with the URL shown in the Render dashboard. The frontend accepts either the API origin or an origin ending in `/api` and appends exactly one `/api`.

Set `VITE_API_URL` in the Netlify Dashboard to the HTTPS URL confirmed in the Render Dashboard, ending in `/api`. No Render hostname is hardcoded in the build configuration. Redeploy after setting or changing it; a Vite build embeds this public URL. A production build intentionally fails if this value is missing or invalid.

These **optional** public build-time variables only affect contact/profile links:

- `VITE_TELEGRAM_URL`
- `VITE_YOUTUBE_URL`
- `VITE_FACEBOOK_URL`
- `VITE_LINKEDIN_URL`

Do not put database credentials, API keys, passwords, or other secrets in any `VITE_*` setting.

## 3. Verify the deployment

The health endpoint responds with HTTP 200 and `{ "ok": true, "db": true }` when the API can query Neon PostgreSQL. It responds with HTTP 503 and `{ "ok": false, "db": false, "reason": "..." }` when PostgreSQL is unavailable; `reason` is a safe diagnostic code and Render logs contain sanitized connection details. The Render health check must pass before the service is considered ready.

Run the read-only local deployment checks from PowerShell after confirming the service URL in the Render Dashboard. The Render URL is deliberately required rather than assuming that a hostname belongs to this project:

```powershell
.\scripts\check-deploy.ps1 -RenderUrl "https://<confirmed-render-service>.onrender.com"
# Optionally pass -NetlifyUrl "https://your-site.netlify.app" if the site origin differs.
```

`npm run db:check` performs read-only PostgreSQL identity and `SELECT 1` queries; it does not change data, but requires the real Neon environment and must only be run where those credentials are already configured. The deployment script checks the Render service routes, database health, frontend CORS, Netlify routes, and deployed Render commit. Also verify browser login/registration against real accounts without creating test or fake users.

`GET /api/health` confirms API/database connectivity; `GET /api/version` reports the deployed commit. Password-reset email requires the optional SMTP settings. AI endpoints require the optional OpenAI key. Payment processing requires a real provider adapter; ordinary payment records are not a payment gateway integration.
