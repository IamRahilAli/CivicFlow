> Release note (1 December 2026): operator reports final local automated and all 10 browser acceptance checks passed. Earlier checkpoint limitations below are historical; booking and approaching-turn email delivery is verified; SMS is deferred and public deployment remains unverified. See RELEASE_STATUS.md and PROVIDER_ACTIVATION.md.

# CivicFlow enhanced release candidate — final local acceptance

## Existing Windows installation (one in-place update)
This is the cumulative Phase 1–6 release candidate. It is not a new project. Stop the Vite/Node development server with Ctrl+C (if running). Keep Docker Desktop running. Download the final patch to Downloads; extract directly into the existing project directory. Keep the previously working source archive as a rollback reference. Do not overwrite `.env`, `.env.production.local`, package files or database volumes. The patch contains none of these private/locked files.

```powershell
cd "$HOME\Downloads\CivicFlow-Merged-Dashboard\CivicFlow-Merged"
Expand-Archive -Path "$HOME\Downloads\CivicFlow-Final-Enhancement-Patch.zip" -DestinationPath . -Force
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\final-local-acceptance.ps1
```
The last command applies a process-only execution-policy override to this reviewed local script, not a permanent Windows policy change. Read the script first if desired. It stops on the first failing command; do not rerun migrations blindly or delete volumes. Report the failing step and sanitized error, not passwords or environment files.

The script checks the audited package file hashes and installed direct dependencies, local DB URLs, Docker and the two established volumes. It stops the packaged app and verifies ports are clear, starts both existing database services, writes separate private backups and rehearses their restoration into randomly named disposable databases, validates Prisma, builds the frontend, runs the 36-test suite, isolated PostgreSQL regression tests and npm audit, then applies additive migrations, rebuilds the existing production-test container, runs smoke checks, latency benchmark and a health probe. No existing database is dropped, no account is reseeded, no dependencies are upgraded and external notifications must be disabled. Backup files remain under `~/CivicFlow-Private-Backups`; protect their permissions and encrypt before long-term retention. Stop if either volume is absent. A fresh install is a different workflow (README).

The script is not executed in this editing environment (no PowerShell, Docker, exact installed dependencies or PostgreSQL). Previous 13/13 API, PostgreSQL, clean audit, Docker and 5/5 smoke results apply to the earlier release only. The enhanced candidate has 36/36 tests passing with recovered dependencies (Zod 3.25.76 versus locked 4.6.7) and TypeScript/static checks passing. Do not count unexecuted gates as passing.

## Final browser acceptance — http://localhost:4000
Use only test identities and existing local test credentials. No screenshots of passwords or private tracking references are needed.
- Book with notifications disabled; confirm receipt and automatic tracking, named counter, estimate and stale-data indication. Test one cancellation and one reschedule to a valid future service day. Verify future token stays outside the current queue.
- Staff: assigned counter, call, start, complete and skip absent token. Pause/resume. Citizen tracking should update automatically within its 15-second polling interval.
- Administrator: priority and transfer to an available same-office counter, reason required; configure service schedule and limits, create/edit/deactivate appropriate test department/counter/staff records. Verify audit events and reports (wait, throughput, peak hours, counter performance and satisfaction). Avoid editing operational records during testing.
- Rate a completed test token once; check duplicate rejection and aggregate report. Review desktop/mobile navigation, keyboard focus, readable contrast and errors. Optional Python browser smoke: `python scripts/browser-check.py http://127.0.0.1:4000` after Playwright/Chromium installed. This is not a complete accessibility audit.
- Availability monitoring: `node scripts/health-monitor.mjs watch http://127.0.0.1:4000` in a separate terminal, `report` after sampling. Gaps are unobserved, not uptime. Do not infer a real-world SLA from local probes.

## External requirements and deployment
Use the host reverse-proxy example in `Caddyfile.example` only on an approved host with a real DNS name and approved TLS configuration. Keep the app and DB private; configure firewall, certificates, trusted-proxy behavior and rate limits for the actual topology (the app currently does not trust proxy headers, so shared proxy addresses may hit global-per-proxy quotas). Review authentication, provisioning/credential rotation, contact verification/opt-out/retention, legacy short bearer references, abuse/spending limits, distributed rate limiting, infrastructure, backups, redundancy and monitoring before public exposure. Never disable the production seed guard in a real deployment. See DEPLOYMENT.md and NOTIFICATIONS.md. Actual provider delivery requires verified senders, credentials and controlled recipient tests. Neither cloud deployment nor TLS has been executed here. Physical waiting reduction requires pilot evidence, and availability and performance require measured data under real workloads.
