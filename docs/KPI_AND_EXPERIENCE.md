> Release note (1 December 2026): operator reports final local automated and all 10 browser acceptance checks passed. Earlier checkpoint limitations below are historical; booking and approaching-turn email delivery is verified; SMS is deferred and public deployment remains unverified. See RELEASE_STATUS.md and PROVIDER_ACTIVATION.md.

# Phase 4 — KPI reporting, feedback and user experience

## What changed
- Completed bookings offer a voluntary 1–5 rating; no free-text feedback or extra personal details are collected. A valid private reference and matching token ID are required. A conditional PostgreSQL update prevents double submission, including simultaneous requests. Individual ratings and timestamps are excluded from public/staff token payloads; public tracking returns only a submitted flag. Admin metrics are scoped to the authenticated office. Possession of a reference authorizes the action, not verified citizen identity; ratings are not a representative survey.
- Reports show average rating, response count and rating distribution. No ratings means no average, rather than a synthetic zero.
- Last seven office-local calendar days show new bookings and completions separately. A completion may belong to an earlier booking. The current day is partial. These are activity counts, not unique citizen counts.
- Keyboard skip link, accessible icon-button labels, current-page marker, rating fieldset and labels, status announcements, selected text contrast and reduced-motion support. Formal WCAG review and mobile/browser acceptance still required.

## Operational monitoring
On a separate host or PowerShell terminal, outside the application container:

```
node scripts/health-monitor.mjs watch http://127.0.0.1:4000
```

Stop with Ctrl+C. The observer probes the PostgreSQL-backed health endpoint with a five-second timeout, records success/failure and elapsed milliseconds in `server/data/health-probes.jsonl`, and waits 60 seconds between probes. Use `once` for a single check (exit code 1 on failure). Use `report` for the accumulated sample summary, including successful-probe p95 latency. Optional third argument: dedicated log path (use a different file for each monitored deployment). Store logs privately, rotate them periodically and back up needed records. For production, supervise this process on independent infrastructure; a stopped monitor cannot observe downtime. Sample success percentage is not continuous uptime, working-hours uptime, SLA compliance, or a benchmark of all endpoints. No live measurements supplied in this patch.

## KPI measurement plan
- Digital wait: same-day booking-to-call time, sample count displayed; excludes future scheduled bookings. This is not time spent physically at the office.
- Physical waiting reduction: before/after comparable office, service, time-window and demand samples; measure arrival-to-service start in minutes. Compute `(baseline mean - pilot mean) / baseline mean * 100` only if baseline is positive and both sample sets are adequate. Report sample sizes, measurement periods, limitations and variation. No reduction claimed until the pilot.
- Completion rate: completed divided by issued bookings, all time; includes open bookings in denominator. Not a closed-cohort success rate.
- Daily throughput: completed tokens by office-local completion date.
- Satisfaction: voluntary mean rating out of five plus response count and distribution; not a population satisfaction estimate.
- Availability: sampled external probe success, with coverage dates and observed sample counts. Deploy independent monitoring and define a working-hours SLA before claiming availability.
- Performance: benchmark representative booking, tracking, staff and reporting requests under realistic concurrency against PostgreSQL. Health latency alone is insufficient for the under-two-second requirement.

## Local verification (after all cumulative phases are installed)
Stop Node servers before regenerating Prisma; keep the existing PostgreSQL container. Preserve and back up data. The feedback migration adds nullable fields and a rating-range constraint. No existing rows are removed. Run:

```
npm run db:generate
npx prisma migrate deploy
npm run build
node --test server/api.test.js server/queue-insights.test.js server/notifications.test.js server/health-monitor.test.js
node scripts/test-postgres.mjs
npm audit
```

Verify completed-token feedback once, duplicate rejection, two-office aggregate isolation, seven-day reporting, keyboard traversal, reduced motion and mobile layout. Test the observer independently during a controlled local application stop/start, never interrupt a live public service. The integration script uses an isolated temporary PostgreSQL schema.

## Evidence for this candidate
34/34 combined tests passed in the editing environment using file-backed API mode, mocked delivery/health responses and recovered dependencies (Zod 3.25.76, Prisma 6.19.3; locked Zod 4.6.7 was unavailable locally). TypeScript and static release checks passed. Windows-only Rollup/esbuild native modules prevent a clean Linux frontend bundle with recovered dependencies. Live PostgreSQL migration, concurrency, Docker, exact-lockfile audit/build, real notification delivery and browser verification are pending. Prior Windows deployment evidence applies to the earlier working release, not these changes.
