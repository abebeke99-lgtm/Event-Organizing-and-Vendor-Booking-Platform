# OAuth Sign-in Test Checklist

Google and Microsoft sign-in use the shared PostgreSQL cookie-session flow at
`/api/platform/oauth`. This checklist does not imply a provider flow was
completed; real credentials and registered callback URLs are required.

## 1. Prerequisites

Set server-only values in local `backend/.env`:

```env
CLIENT_URL=http://127.0.0.1:5173
WEB_ORIGIN=http://127.0.0.1:5173
JWT_SECRET=<private random value of at least 32 characters>
COOKIE_SECURE=false
COOKIE_SAME_SITE=lax
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_CALLBACK_URL=http://127.0.0.1:4000/api/platform/oauth/google/callback
GOOGLE_OAUTH_ENABLED=false
MICROSOFT_CLIENT_ID=
MICROSOFT_CLIENT_SECRET=
MICROSOFT_TENANT_ID=common
MICROSOFT_CALLBACK_URL=http://127.0.0.1:4000/api/platform/oauth/microsoft/callback
MICROSOFT_OAUTH_ENABLED=false
```

Register the exact callback URLs with Google Cloud Console and Microsoft Entra.
For Google, also configure the consent screen and add the frontend origin to
authorized JavaScript origins. Keep the provider flags false until credentials,
origins, and callback URLs are configured; set the flag true in the controlled
test environment to perform the real sign-in flow. Do not enable the provider in
production until that test succeeds.
For Microsoft, configure supported account types to match `MICROSOFT_TENANT_ID`:
`common` for work/school and personal accounts, `organizations` for work/school,
`consumers` for personal accounts, or a tenant GUID for one organization.

## 2. Provider discovery and start

- [ ] `GET /api/platform/oauth/providers` independently reports configured
      providers; missing credentials do not disable the other provider.
- [ ] Enable the provider only in the controlled test environment after configuration is complete.
- [ ] Public login, registration, and administrator login pages use this
      provider-discovery endpoint.
- [ ] Each login button starts `/api/platform/oauth/<provider>/start`.
- [ ] The provider redirect includes unique state, nonce, S256 PKCE, and the
      exact registered callback URL.
- [ ] The `oauth_login_states` row records the intent and Remember me choice.
- [ ] Missing provider configuration redirects with a readable login error.

## 3. Callback and account rules

- [ ] A linked active non-admin account signs in and receives the existing
      HttpOnly `platform_session` cookie; `/api/auth/me` returns its DB role.
- [ ] An unlinked identity receives a short-lived HttpOnly registration ticket,
      then completes the standard customer registration form.
- [ ] Registration retrieves the verified identity from the ticket endpoint;
      the URL contains no provider email, subject, or ticket.
- [ ] The email must match the verified provider email, and the OAuth identity
      is attached in the same transaction as the pending customer account.
- [ ] The new account remains pending administrator approval and receives no
      session or dashboard access.
- [ ] Replaying a completed ticket or using an expired/invalid ticket cannot
      create another account or attach an identity to a different email.
- [ ] An existing matching email requires password confirmation before linking.
- [ ] Linking an identity twice does not create a duplicate identity.
- [ ] Existing administrator identities use the administrator login path; public
      OAuth never grants administrator access.
- [ ] Email/password login, logout, session expiry, and role-based redirection
      continue to work.

## 4. Microsoft tenant and identity validation

- [ ] `common` accepts valid organizational and personal-account tenant IDs.
- [ ] `organizations` rejects the Microsoft consumer tenant.
- [ ] `consumers` rejects organizational tenant IDs.
- [ ] A configured tenant GUID rejects tokens from other tenants.
- [ ] Invalid signature, issuer, audience, expiry, nonce, or tenant is rejected.
- [ ] An email without an explicit verified claim is not used for account linking.

## 5. Error and security checks

- [ ] Denied consent returns a clear cancellation notice.
- [ ] Missing, expired, replayed, or browser-unbound state is rejected and creates
      neither an account nor an authenticated session.
- [ ] OAuth errors do not expose tokens, secrets, or provider response bodies.
- [ ] OAuth client secrets remain server-side; session cookies are Secure in
      production, HttpOnly, SameSite-configured, and scoped to the API.
- [ ] Footer profile links remain disabled until official EventHub URLs are
      configured; configured links use HTTPS and open safely in a new tab.

## 6. Automated regression

```powershell
npm --workspace backend test
npm --workspace frontend test
npx --workspace frontend vite build --mode development
```

Configuration discovery is not proof of a successful provider login. Complete
at least one real login per configured provider in a controlled environment
before declaring that provider operational.
