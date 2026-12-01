> Release note (1 December 2026): operator reports final local automated and all 10 browser acceptance checks passed. Earlier checkpoint limitations below are historical; booking and approaching-turn email delivery is verified; SMS is deferred and public deployment remains unverified. See RELEASE_STATUS.md and PROVIDER_ACTIVATION.md.

# Phase 2 — Notification infrastructure

The PostgreSQL-backed application now supports optional, explicitly consented transactional contact details. With no configured provider, the public booking UI offers online tracking only and the worker does not send. The API rejects unavailable channels outside isolated tests. The file-backed demo never sends messages.

## Events implemented
- Booking confirmation, while booking is still waiting.
- Approaching turn (first two waiting tokens, with at least one active counter).
- Call to a named counter, cancellation, skipped token and completion.
- Delay when the last active counter is paused. Delay jobs are discarded if capacity returns before dispatch.
- One job per token/channel/event by default. Approaching-turn jobs use a daily key; reschedule and counter-transfer jobs use unique queue event IDs. Phase 3 implements counter-change alerts. These are only queued until a configured provider accepts them.

## Provider configuration (optional, do not put secrets in the ZIP)
Choose a verified sender in Resend (email) or a permitted Twilio sender (SMS). Set NOTIFICATIONS_ENABLED=true and only the corresponding credentials in the private .env for development or .env.production.local for Compose. Leave unused provider fields blank. Compose passes the variables into the application. Restart or recreate the application after configuration. Do not enable on a public endpoint until contact ownership verification, opt-out, privacy/retention policy, spending limits, rate-limit review and sender compliance are in place. For India, verify applicable SMS sender and template requirements with the provider. A consent checkbox does not prove ownership of the contact address. The provider adapters use direct HTTPS REST requests; no extra npm dependency is required.

- Resend: RESEND_API_KEY, NOTIFICATION_EMAIL_FROM (verified sender). https://resend.com/docs/api-reference/emails/send-email
- Twilio: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM (approved sender). https://www.twilio.com/docs/messaging/api/message-resource

## Reliability and privacy
Jobs are created in the same transaction as relevant queue actions. Unique event keys prevent duplicate job creation. Worker leases protect concurrent workers, and provider requests have timeouts. Email retries use a stable provider idempotency key; SMS retries only explicit HTTP 429 failures, not uncertain sends. Retry cap: four attempts; maximum job age 23 hours; time-sensitive alerts expire after 15 minutes. No recipient data, citizen name or private tracking reference appears in staff/public queue responses or notification messages (the recipient address is necessarily sent to the provider). Admin Audit log includes latest job status and sanitized error detail. SENT means the provider accepted a request, not proof of delivery. Delivery receipts/webhooks, contact verification and retention controls remain pending. Contact data is stored in PostgreSQL; production DB access, encryption and backups must be protected.

## Apply together with Phase 1 (after remaining development is consolidated)
This cumulative patch replaces Phase 1 files and adds one additive migration. Preserve the existing .env, package.json, package-lock.json and Docker volumes. Stop the app, back up the database, then apply the patch to the existing source directory. Regenerate Prisma and apply migrations before running the application. Do not run migrate reset or remove volumes.

```
npm run db:generate
npx prisma migrate deploy
npm run build
node --test server/api.test.js server/queue-insights.test.js server/notifications.test.js
node scripts/test-postgres.mjs
npm audit
```
The PostgreSQL QA script explicitly disables external sends and tests a temporary isolated schema. For the packaged app, rebuild the production container with the same Compose project and existing volume. Provider delivery must be tested separately with verified controlled recipients and configured credentials, never real citizen contact data during testing.

## Verification for this checkpoint
TypeScript compilation passed; 27/27 API/unit tests passed (file-backed API tests and mocked provider responses, using recovered older dependencies). Static release checks and JavaScript syntax checks passed. Prisma validation blocked by unavailable Linux schema-engine download; full Vite build, migration application, live PostgreSQL QA, browser acceptance and provider delivery not verified in this environment. No real SMS or email sent. This is not a production-approved release.
