# EventHub SMTP setup

EventHub sends registration, account-verification codes and single-use verification links, and password-recovery codes through the backend SMTP transport. Verification links expire with the configured OTP lifetime and are invalidated after use or resend. Password sign-in and authenticated sessions for Admin, Customer, and Provider accounts require a verified email. Public registration intentionally remains unavailable until email verification is configured; do not disable that requirement.

Administrators with the `users.create` permission create active accounts directly. That workflow does not generate verification OTPs or links and does not require SMTP or OTP environment variables. Admin-created accounts are marked verified as an explicit administrator action; SMTP remains needed for public registration verification, password recovery, and supported legacy resend flows.

## Recommended provider: Resend

The backend uses standard SMTP through Nodemailer. Resend documents these settings:

| Variable | Resend value |
| --- | --- |
| `SMTP_HOST` | `smtp.resend.com` |
| `SMTP_PORT` | `465` or `2465` for implicit TLS; `25`, `587`, or `2587` for STARTTLS |
| `SMTP_USER` | `resend` |
| `SMTP_PASSWORD` | Provider-issued Resend API key/SMTP credential |
| `SMTP_FROM` | A sender address belonging to a domain verified in Resend |
| `SMTP_SECURE` | `true` for implicit-TLS ports; `false` for STARTTLS ports |

Use the example in `backend/.env.example` as a template only. Its sender domain is a placeholder and its password is intentionally empty; it is not ready to send mail.

## Owner actions

1. Create or use an authorized Resend account.
2. Add a domain or sending subdomain that the project owner controls.
3. Publish the exact DNS records Resend provides and wait for the domain to show as verified. A verified subdomain requires the `SMTP_FROM` address to use that same subdomain.
4. Create an API key with **Sending access** (optionally restrict it to the verified domain). Copy it once into the backend secret store as `SMTP_PASSWORD`.
5. Set the SMTP variables, `OTP_EMAIL_SECRET` (at least 32 bytes), and `OTP_EXPIRY_MINUTES` in the backend environment. `OTP_HMAC_SECRET` is accepted only as a legacy alias; if both names are set they must contain the same value. Set them in the hosting provider's backend environment for a deployed site; frontend environment variables do not configure backend mail.
   Set `FRONTEND_URL` or `WEB_ORIGIN` to the frontend origin so verification emails can construct their secure link.
6. Restart/redeploy the backend, then run `npm --workspace backend run smtp:check` from the repository root (or `npm run smtp:check` from `backend`). This checks configuration, DNS, connection, TLS, and authentication without sending mail.
7. To test submission, set `SMTP_TEST_TO` to an authorized test inbox and run `npm run smtp:check -- --submit`. The recipient address is never printed. Start with one message and inspect the provider's email log. SMTP acceptance proves submission, not inbox delivery.

Never put credentials in source control, frontend variables, logs, or chat. Do not use a sender domain that the project owner has not verified.

## What the health check proves

The check reports configuration, sender syntax, DNS, network connection, TLS negotiation, authentication, optional submission, and inbox delivery as separate outcomes. The default check never sends mail. `--submit` sends one test message only after configuration and authentication pass, and it reports provider acceptance only. Sender-domain authorization, API-key sending permission, recipient inbox receipt, spam/junk placement, subject, sender, and links require owner verification in the provider dashboard and an authorized mailbox; the script never claims those stages automatically.

Resend's official setup documentation:

- [SMTP integration](https://resend.com/docs/send-with-smtp)
- [Add and verify a domain](https://resend.com/docs/add-a-domain)
- [Create an API key](https://resend.com/docs/create-an-api-key)
