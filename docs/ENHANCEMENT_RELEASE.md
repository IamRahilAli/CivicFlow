> Release note (1 December 2026): operator reports final local automated and all 10 browser acceptance checks passed. Earlier checkpoint limitations below are historical; booking and approaching-turn email delivery is verified; SMS is deferred and public deployment remains unverified. See RELEASE_STATUS.md and PROVIDER_ACTIVATION.md.

# CivicFlow — requirements enhancement candidate 1

## Changes
- Citizen tracking automatically queries the backend every 15 seconds until a terminal state, displays named counter, service, estimate timestamp, and provides confirmed waiting-token cancellation. Errors retain a stale-data warning. This is polling, not instantaneous push.
- Queue estimates use mixed-service workload, remaining active service duration and number of active counters. If no active counters exist, the tracking estimate is unavailable. All counters are assumed to serve all services in their office; this is a heuristic, not a guaranteed wait or an AI model.
- Staff can mark a called token skipped (absent). The existing authenticated transition guards enforce office and counter scope. No automatic requeue or priority policy.
- Reports show actual average booking-to-call time and sample size, office-local daily booked/completed totals, hourly bookings for today, and all-time completions per counter. No fabricated measurements. Average waiting time reduction requires a pilot baseline.
- Administrators can configure or remove service booking windows for weekdays. Existing ServiceSchedule model is reused: zero configured days means unrestricted; otherwise unlisted days are closed. Times are office-local and same-day only. The API rejects bookings outside the configured window. No overnight or holiday scheduling.

## Current validation
18/18 Node tests passed (15 API tests using file-backed test mode and 3 pure helper tests). TypeScript compilation and static release checks passed. Tests used dependencies recovered from the earlier Windows source (Zod 3.25.76, rather than the locked Zod 4.6.7). The local project's package and lockfile are unchanged. The Linux environment cannot bundle Vite with the recovered Windows-native Rollup dependencies and has no Docker or PostgreSQL executable. A clean build, exact-dependency audit, extended PostgreSQL tests and browser verification on the laptop remain required. Prior release results apply only to the earlier tested version.

## Apply and verify
Extract the patch over the existing project directory (not a new project). It contains no .env, credentials, dependency configuration, database migration or database records. Use the existing development PostgreSQL container and installed dependencies for checks. Run `npm run build`, `node --test server/api.test.js server/queue-insights.test.js`, `node scripts/test-postgres.mjs`, `npm audit`; stop if a build or test fails. Then rebuild the existing local production container with the same Compose project and environment file. Do not reseed or delete volumes. Smoke-test and verify browser tracking, cancellation, staff skip, scheduling and reports. See README for existing launch commands.

## Remaining scope
Contact fields and consent, SMS/email provider delivery and event worker, rescheduling, priority and exceptional-case policies, full department/counter/staff lifecycle administration, satisfaction feedback, uptime measurement, concurrent allocation stress tests, measured latency, accessibility, independent security and backup/restore validation, and public HTTPS deployment. External messaging and hosting require valid credentials and infrastructure. No claims of full compliance or guaranteed security.
