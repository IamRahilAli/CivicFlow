# Local acceptance update — 1 December 2026

On 1 December 2026, the project operator reported LOCAL AUTOMATED ACCEPTANCE PASSED and confirmed all 10 browser acceptance checks. The acceptance script includes the locked-dependency preflight, both database backup/restore rehearsals, Prisma generation and validation, production frontend build, automated unit/API suite, isolated PostgreSQL migration/regression and concurrency checks, npm audit, Docker rebuild, five smoke checks, local read-only latency benchmark and a health probe. Exact logs and latency figures were not provided for this run. Earlier observed results: 13/13 API tests, zero npm audit findings and 5/5 production smoke checks. The enhanced source-level suite previously passed 36/36 tests with recovered dependencies. The acceptance confirmation is operator-reported, not independently rerun here.

**Start the existing accepted local installation:** `docker compose -p civicflow-prod-check --env-file .env.production.local -f compose.production.yml up -d --wait`. Open http://localhost:4000. No reseeding or volume deletion. For notification activation see [provider setup](docs/PROVIDER_ACTIVATION.md). The following development notes include historical checkpoints. The authoritative current status is [RELEASE_STATUS.md](RELEASE_STATUS.md).

# CivicFlow — Digital Queue Management System for Government Offices

Internship submission | Local release candidate | 30 November 2026

CivicFlow is a full-stack web application for digitizing citizen service queues. Citizens select an office and service, book a token and look up its status; authenticated staff process the queue; administrators manage their office, counters, staff and service configuration, and review analytics and audit events.

## Stack and architecture
React 18, TypeScript, Vite, Node.js, Express, Zod, Prisma ORM, PostgreSQL 16, Docker Compose. In the packaged application Express serves the Vite bundle and REST API from the same origin. PostgreSQL is the source of truth. Staff and dashboard refresh backend data periodically; citizen tracking automatically refreshes active tokens every 15 seconds. Email delivery was verified in the operator’s local installation; the distributed source remains unconfigured by default. SMS is deferred by choice.

## Verified release evidence
The final Windows execution reported 13/13 API regression tests, all isolated PostgreSQL integration checks, 0 npm audit vulnerabilities, a successful Docker image build, two healthy containers and 5/5 production smoke checks. The user confirmed the packaged application worked in the browser. These are local results, not a penetration test or public production certification. The archive combines the last uploaded source and the management patch, preserving the audited dependency lockfile. The enhancement candidate changes the application source, while preserving the audited dependency lockfile. The earlier Windows results do not certify these changes; see docs/ENHANCEMENT_RELEASE.md for current evidence and verification steps.

## Run the existing installation (Windows PowerShell)
Open Docker Desktop and the existing project directory. Do not seed again if accounts already exist.

```powershell
docker compose -p civicflow-prod-check --env-file .env.production.local -f compose.production.yml up -d --wait
```
Open http://localhost:4000. To stop without removing data:

```powershell
docker compose -p civicflow-prod-check --env-file .env.production.local -f compose.production.yml stop
```
Never use `down -v` if you intend to retain the database.

## Fresh local demonstration installation
Requirements: Docker Desktop with Compose; Node.js 22+ and npm for host-side tests. From the directory containing package.json, generate a private environment file in PowerShell. Do not overwrite an existing file.

```powershell
if (!(Test-Path .env.production.local)) {
  $dbPassword = node -p "require('crypto').randomBytes(32).toString('hex')"
  $secret = node -p "require('crypto').randomBytes(48).toString('hex')"
  @"
POSTGRES_PASSWORD=$dbPassword
DATABASE_URL=postgresql://civicflow:${dbPassword}@db:5432/civicflow?schema=public
SESSION_SECRET=$secret
PUBLIC_ORIGIN=https://localhost
"@ | Set-Content .env.production.local -Encoding ascii
}
node --env-file=.env.production.local scripts/production-preflight.mjs
docker compose -p civicflow-prod-check --env-file .env.production.local -f compose.production.yml up -d --build --wait
```
This is a loopback-only HTTP demonstration with a production-mode container; HTTPS origin configuration does not itself provide TLS. For a fresh demo database only, create unique local passwords (16+ characters, not reused), then initialize the demo office:

```powershell
$env:SEED_ADMIN_PASSWORD = (New-Object System.Net.NetworkCredential('', (Read-Host 'New demo admin password' -AsSecureString))).Password
$env:SEED_STAFF_PASSWORD = (New-Object System.Net.NetworkCredential('', (Read-Host 'New demo staff password' -AsSecureString))).Password
try {
  docker compose -p civicflow-prod-check --env-file .env.production.local -f compose.production.yml exec -T -e NODE_ENV=development -e SEED_ADMIN_PASSWORD -e SEED_STAFF_PASSWORD app npm run db:seed
} finally {
  Remove-Item Env:SEED_ADMIN_PASSWORD,Env:SEED_STAFF_PASSWORD -ErrorAction SilentlyContinue
}
```
The demo emails are `admin@civicflow.test` and `staff@civicflow.test`; passwords are chosen locally and never included. Seeding does not reset existing passwords. The demo seed is blocked in normal production mode and must not be used on a public system.

## Development and repeatable checks
For a separate local development database, stop the packaged app first (port 4000 collision), copy `.env.example` to `.env` if absent, and use:

```powershell
docker compose -p civicflow-release-work -f docker-compose.yml up -d --wait
npm ci
npm run db:generate
npx prisma migrate deploy
npm run build
npm run test:api
node scripts/test-postgres.mjs
npm audit
npm run dev:all
```
For a new dev database, seed once with locally supplied `SEED_ADMIN_PASSWORD` and `SEED_STAFF_PASSWORD` environment variables before starting the API. The development UI is at http://localhost:5173. Stop servers before regenerating Prisma on Windows. The PostgreSQL test creates and removes only its own temporary schema. Run smoke checks against an active packaged app: `node scripts/smoke-test.mjs http://127.0.0.1:4000`.

## Main modules
- Citizen: office/service selection, token booking, status lookup and estimated wait.
- Staff: authenticated queue, assigned counter, call next, start, complete, pause/resume.
- Admin: dashboard metrics, queue records, department/service/counter creation, service editing, staff creation and counter assignment, audit history.
- Persistence: migrations, daily sequence and idempotency key, transaction-protected queue transitions.
- Security: bcrypt password hashes, signed expiring bearer tokens, role and office checks, request validation, rate limits, private database network in Compose, non-root app container.

## Limitations and public deployment
Wait estimates are approximate, use service workload and active counter capacity, and report unavailable when no active counters exist. Dashboard figures are office-wide all-time counts and active queue records, not a full historical reporting warehouse. Citizen tracking polls every 15 seconds for active bookings; it is not a WebSocket push system. Notification job records do not imply delivery. The admin UI is office-scoped; cross-office administration, office creation/deletion, staff deletion/password reset and comprehensive concurrency/load testing are not complete. Public deployment requires real account provisioning, TLS reverse proxy, secret rotation, backups/restore verification, monitoring, and independent security review. See docs/DEPLOYMENT.md and docs/RELEASE_VERIFICATION.md. API spec in docs/openapi.yaml predates the management patch; supplement with docs/MANAGEMENT_API.md.

## Official requirements compliance
CivicFlow implements the core online booking, queue processing and administration workflows. It is a verified local release candidate, not full compliance with every official requirement. This is a documentation-only assessment; application source and audited lockfile are unchanged. See [requirements traceability](docs/REQUIREMENTS_TRACEABILITY.md) for the full official requirement mapping, KPI limitations and completion roadmap.

### Optional notifications (Phase 2 development checkpoint)
See [Notification setup and verification](docs/NOTIFICATIONS.md). SMS/email provider adapters and consent-based outbox are implemented but disabled by default. Apply the additive notification migration before running this version. Use `node --test server/api.test.js server/queue-insights.test.js server/notifications.test.js server/health-monitor.test.js` for the full current automated suite; live delivery and PostgreSQL verification remain separate gates.

## Phase 3 — Advanced queue management
See [Advanced queue policies and verification](docs/ADVANCED_QUEUE.md). Apply all additive migrations from this cumulative candidate before starting it. The final Windows/PostgreSQL and browser test gates are pending.

### Phase 4 candidate — satisfaction and operational reporting
See [KPI and accessibility guide](docs/KPI_AND_EXPERIENCE.md). Includes completed-token ratings, office-scoped aggregates, seven-day throughput, keyboard improvements and an independent sampled health monitor. Apply the additional feedback migration and regenerate Prisma before local acceptance testing. No live availability or physical waiting reduction has been measured.

### Quality assurance (Phase 5 candidate)
See [Quality assurance and release gates](docs/QUALITY_ASSURANCE.md) for backup/restore rehearsal, PostgreSQL concurrency checks, exact-dependency regression checks, response-time benchmark and browser acceptance. The new release is not yet approved for public deployment.

## Phase 6 — consolidated enhanced release candidate
**Use [final local acceptance](docs/FINAL_ACCEPTANCE.md) instead of the earlier phase-by-phase upgrade instructions.** The cumulative update includes safe local configuration/volume checks, backups of both local databases and restore rehearsals, isolated migration/regression tests, full build and audit, production rebuild, smoke checks, benchmark and independent health probe. The Windows acceptance script must still run locally. Do not reseed accounts or delete volumes. The optional host HTTPS example is a configuration template, not a deployed service. See RELEASE_STATUS.md for evidence and external blockers. Documentation from earlier phases describes historical checkpoints, not current missing functionality.

## Notification delivery decision — 1 December 2026
Booking confirmation and approaching-turn emails were received in the operator's inbox at 11:10 IST, as shown in the supplied screenshot. This verifies controlled end-to-end Resend email delivery for those two events. Other event types have not been individually verified through live inbox delivery. The operator reported receiving a standalone Twilio trial test SMS; this is not evidence of CivicFlow-originated SMS delivery. By explicit project-owner decision, automated SMS activation is deferred to avoid provider costs. The adapter remains available but disabled; email is the active demonstration channel. This is an acknowledged exception to the original SMS/email specification, not a claim of full live SMS compliance. The submission contains no API keys, private environment files, inbox screenshots or citizen records. For other recipients, configure an approved email sender and appropriate privacy/abuse controls.
