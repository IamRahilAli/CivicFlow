> Release note (1 December 2026): operator reports final local automated and all 10 browser acceptance checks passed. Earlier checkpoint limitations below are historical; booking and approaching-turn email delivery is verified; SMS is deferred and public deployment remains unverified. See RELEASE_STATUS.md and PROVIDER_ACTIVATION.md.

# Phase 5 — quality assurance and release gates

## Implemented hardening
- Booking retry reuses the same idempotency key for an unchanged form within the current page session; an in-flight ref blocks rapid double submissions. Successful bookings clear the retry key. Refreshing or changing a form intentionally starts a new request; do not claim cross-device duplicate prevention.
- Newly generated tracking references contain 128 random bits (32 hexadecimal digits). Previously issued shorter references remain valid; migrate/expire legacy references under an approved operational policy before public use. Treat references as private bearer capabilities.
- Reserved idempotency keys are rejected, file-mode lookup avoids inherited properties, malformed and oversized JSON receive safe JSON errors, and login input is bounded to bcrypt's 72-byte limit.
- Separate citizen booking/mutation/tracking limits avoid throttling staff transitions under the public booking quota. Rate limit responses are JSON. A distributed limiter and trusted reverse-proxy configuration must be assessed for public/multi-instance deployment.
- Server error logging avoids printing raw database exceptions that might include personal data.

## Local release gates (Windows PowerShell)
Run only after the consolidated patch is applied; do not reset existing data. Back up first using the command below. Stop the dev API before regenerating Prisma, keep Docker running.

```powershell
node scripts/backup-restore-check.mjs --local-dev
npm run db:generate
npx prisma migrate deploy
npm run build
node --test server/*.test.js
node scripts/release-check.mjs
node scripts/test-postgres.mjs
npm audit
```
Stop if a command fails. The backup script specifically targets the established `civicflow-release-work` Compose project, `postgres` service and `civicflow` database. It creates a private custom-format dump under the home directory, restores into a randomly named temporary database and drops only that temporary database. Run only against the local development database with Docker running. Backups may contain personal data; protect access, encrypt for long-term storage and never include in a submission archive. Windows file ACLs are not configured by this script. A separate backup policy is needed for production.

The isolated PostgreSQL suite uses a randomly named schema and removes only that schema. Notifications are disabled. It now checks concurrent identical requests, parallel distinct bookings, unique tracking references and sequence numbers, daily token limit enforcement, and contention for the same counter. It permits bounded retries of serializable conflicts using the original key. A 20-request health latency check is also included. This is small-scale regression testing, not a full load test.

After rebuilding and starting the existing local production-test Compose stack (use the existing `.env.production.local`, not demo credentials), run:

```powershell
node scripts/smoke-test.mjs http://127.0.0.1:4000
node scripts/benchmark-local.mjs http://127.0.0.1:4000
```

The benchmark uses three read-only endpoints, 20 measured requests each in batches of four, reports p50/p95/max, and fails if a sampled request reaches two seconds. It cannot certify all endpoints, real-world load, or a production availability SLA.

## Browser acceptance
Optional: in a Python environment where Playwright and its Chromium browser are installed, `python scripts/browser-check.py http://127.0.0.1:4000` checks basic public navigation and rendering at desktop/mobile sizes. No account credentials are needed. This is not full browser E2E. In the isolated local test deployment also verify citizen booking and retry, automatic tracking, cancellation/rescheduling, admin login, priority/reassignment, staff skip/complete, feedback, reports, management and notification consent/error states. Check keyboard-only operation, mobile layout, screen-reader labels, contrast, and browser console. Do not send real notifications until provider configuration and contact ownership/consent protections are verified.

## Evidence in Phase 5 environment
36/36 combined Node tests, TypeScript compilation and static checks passed using recovered older Windows project dependencies (including Zod 3.25.76 rather than the lockfile's 4.6.7). Vite bundle could not start because the Linux Rollup native module is absent. Docker and PostgreSQL CLI are not available here. New PostgreSQL contention/latency checks, backup restore, browser check, exact dependency audit and new production image have NOT been executed successfully here. Earlier local production results apply to the earlier release, not this candidate. No performance or uptime results are fabricated.
