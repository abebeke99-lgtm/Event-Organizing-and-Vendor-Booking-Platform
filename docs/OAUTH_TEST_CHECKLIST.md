# OAuth Sign-in Test Checklist

Manual verification for the JWT-based `/api/auth` OAuth flow (Google and Microsoft)
while keeping the legacy cookie-session platform OAuth at `/api/platform/oauth` intact.

## 1. Prerequisites

Confirm the API starts with these values in `backend/.env`:

```env
CLIENT_URL=http://127.0.0.1:5173
JWT_SECRET=<at least 32 characters>
JWT_EXPIRES_IN=7d
GOOGLE_CLIENT_ID=<google client id>
GOOGLE_CLIENT_SECRET=<google client secret>
GOOGLE_CALLBACK_URL=http://127.0.0.1:4000/api/auth/google/callback
MICROSOFT_CLIENT_ID=<microsoft client id>
MICROSOFT_CLIENT_SECRET=<microsoft client secret>
MICROSOFT_TENANT_ID=<tenant id or common>
MICROSOFT_CALLBACK_URL=http://127.0.0.1:4000/api/auth/microsoft/callback
```

Register the exact callback URLs above in the Google Cloud console and the
Microsoft Entra app registration (Web platform redirect URIs).

Run the API and web client:

```powershell
npm run dev:api
npm run dev:web
```

## 2. Provider discovery

- [ ] `GET http://127.0.0.1:4000/api/auth/providers` returns `200` with
      `google` and `microsoft` marked `configured` once credentials are set.
- [ ] Missing credentials leave the affected provider `not_configured` without
      breaking the other provider.
- [ ] Public login page loads the button state from `/api/auth/providers`.
- [ ] Admin login page still loads from `/api/platform/oauth/providers`.

## 3. Start redirect

- [ ] Clicking "Continue with Google" on `/login` navigates to
      `/api/auth/google`.
- [ ] The response is a `302` to the provider's consent screen with `state`,
      PKCE `code_challenge`, and the correct `redirect_uri`.
- [ ] A row is written to `oauth_login_states` with `intent = 'login'` and the
      `remember_me` value matching the checkbox.
- [ ] `/api/auth/microsoft` behaves the same with Microsoft's tenant endpoint.
- [ ] When a provider is not configured, `/api/auth/<provider>` redirects to
      `/login?oauth=error&reason=provider_not_configured&provider=<provider>`.

## 4. Callback: new account

Use a provider account whose email does not exist in `users`.

- [ ] Completing consent redirects to
      `http://127.0.0.1:5173/auth/callback?token=<jwt>`.
- [ ] The SPA stores the token in `sessionStorage` under `eventhub_auth_token`.
- [ ] A `users` row is created with `role = customer`, `password_hash = NULL`,
      `status = 'active'`, `email_verified = true`, and `provider`,
      `provider_id`, `avatar_url` populated.
- [ ] `oauth_identities` contains a matching `(provider, provider_subject)` row.
- [ ] The user lands on `/customer/dashboard`.
- [ ] The `platform_session` cookie is set and `/api/auth/me` returns the user.

## 5. Callback: existing account

- [ ] Signing in with a provider whose email matches an existing local user
      links the identity instead of creating a duplicate.
- [ ] Existing `email_verified = false` is promoted to `true` after a verified
      provider email.
- [ ] Password login for the linked account still works afterwards.
- [ ] Signing in with the same provider again does not create a second identity.

## 6. Callback: admin/provider accounts

- [ ] An admin email signing in through `/api/auth/<provider>` lands on
      `/admin/dashboard` and receives `role = admin` from `/api/auth/session`.
- [ ] A provider email lands on `/provider/dashboard`.
- [ ] The legacy admin OAuth flow (`/api/platform/oauth/google/start`) still
      issues the cookie session and is unchanged.

## 7. JWT session endpoint

- [ ] `GET /api/auth/session` with `Authorization: Bearer <token>` returns
      `{ user: { id, name, email, role } }`.
- [ ] Missing/expired/malformed token returns `401` with a JSON error body.
- [ ] A valid token for a deleted or suspended user is rejected.
- [ ] The role returned matches the user's primary DB role, not the JWT claim.

## 8. Error handling

- [ ] Denying consent redirects to
      `/login?oauth=error&reason=access_denied&provider=<provider>`.
- [ ] Invalid/expired `state` or `nonce` is rejected and does not create a user.
- [ ] A provider email that is not verified is rejected with a clear reason.
- [ ] The login page displays the OAuth notice and removes the query params.

## 9. Security checks

- [ ] Every authorization request uses a unique `state` and PKCE verifier.
- [ ] `state` expires (10 minutes) and is single-use.
- [ ] `state` is bound to the initiating browser cookie
      (`auth_oauth_browser`, path `/api/auth`).
- [ ] Tokens are never logged or placed in URLs other than the one-time
      `/auth/callback?token=...` redirect.
- [ ] Logout clears `eventhub_auth_token` from `sessionStorage`.

## 10. Automated regression

```powershell
npm --workspace backend test
npm --workspace frontend test
npx --workspace frontend vite build --mode development
```

Expected: all backend and frontend tests pass and the development build succeeds.
