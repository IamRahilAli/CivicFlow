# Controlled notification-provider acceptance

The already-tested app includes a PostgreSQL notification worker and Resend/Twilio adapters. This guide does not change application code. Enable only in the established loopback-only local test deployment, with exclusively controlled test contacts and a provider spending limit. Never upload keys or private environment files.

## Email first (Resend)

1. Sign up at https://resend.com/ and create a sending-access key at https://resend.com/api-keys. Use your own sign-up inbox with `onboarding@resend.dev`; other recipients require a verified domain. See https://resend.com/docs/knowledge-base/403-error-resend-dev-domain.
2. From the existing project directory, check the pending job count before enabling any delivery (PowerShell):

```powershell
'SELECT count(*) FROM "NotificationJob" WHERE status = ''PENDING'';' | docker compose -p civicflow-prod-check --env-file .env.production.local -f compose.production.yml exec -T db psql -U civicflow -d civicflow -tA
```

If the count is nonzero, stop and review pending jobs locally before enabling; do not dispatch to unknown recipients. Do not delete existing bookings. The test deployment must have no other users.
3. Open `.env.production.local` locally (not the example or development file). Preserve all existing database and session values. Add or replace the following keys, only once per key:

```dotenv
NOTIFICATIONS_ENABLED=true
RESEND_API_KEY=YOUR_PRIVATE_SENDING_KEY
NOTIFICATION_EMAIL_FROM=onboarding@resend.dev
TWILIO_ACCOUNT_SID=
TWILIO_AUTH_TOKEN=
TWILIO_FROM=
```

4. Recreate only the app, using the same project and existing image:

```powershell
docker compose -p civicflow-prod-check --env-file .env.production.local -f compose.production.yml up -d --no-deps --force-recreate --wait app
Invoke-RestMethod http://localhost:4000/api/v1/notifications/config
```

Expected: data.email true, data.sms false (configuration only). Refresh http://localhost:4000. Book a test token during permitted booking hours, enter your Resend sign-up email and explicitly consent. Check the inbox and spam folder and the Resend dashboard. In CivicFlow, sign into Audit log to inspect notification activity. SENT means API acceptance, not inbox delivery. Confirm receipt of booking confirmation before processing the token; then call and complete with a pause for each expected alert. Approach/delay/transfer alerts require their corresponding conditions. Record only redacted evidence.
5. After controlled tests, set NOTIFICATIONS_ENABLED=false and recreate the app again with the same command. Disable delivery before rerunning the final acceptance script. No credentials in a submission ZIP.

## SMS (Twilio)

Use https://console.twilio.com/ and a permitted SMS sender. The adapter requires TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM. Trial accounts may restrict custom message bodies and destinations; the current CivicFlow adapter sends custom text. Do not buy credits or upgrade without reviewing pricing and eligibility. For Indian domestic SMS, sender and template DLT registration and associated identifiers may be required. The current adapter does not submit India-specific entity/template identifiers; if your route requires them, provider-specific implementation and verification are still required. Review https://www.twilio.com/docs/usage/trials and https://www.twilio.com/en-us/guidelines/in/sms before enabling. Use only your own approved E.164 test recipient (+91 followed by the mobile number for India). Repeat the pending-job check and controlled activation procedure with an approved sender. Confirm actual phone receipt, not just SENT. Re-disable the worker after testing.

## Release evidence

Local automated and browser acceptance reported by the operator, 1 December 2026. Booking confirmation and approaching-turn email receipt were confirmed by the operator’s inbox screenshot on 1 December 2026. Other live email events remain unverified; SMS activation is deferred by choice. Public notifications also require verified contact ownership, opt-out, privacy/retention and abuse/spending controls. Provider delivery callbacks are not implemented.

## Notification delivery decision — 1 December 2026
Booking confirmation and approaching-turn emails were received in the operator's inbox at 11:10 IST, as shown in the supplied screenshot. This verifies controlled end-to-end Resend email delivery for those two events. Other event types have not been individually verified through live inbox delivery. The operator reported receiving a standalone Twilio trial test SMS; this is not evidence of CivicFlow-originated SMS delivery. By explicit project-owner decision, automated SMS activation is deferred to avoid provider costs. The adapter remains available but disabled; email is the active demonstration channel. This is an acknowledged exception to the original SMS/email specification, not a claim of full live SMS compliance. The submission contains no API keys, private environment files, inbox screenshots or citizen records. For other recipients, configure an approved email sender and appropriate privacy/abuse controls.
