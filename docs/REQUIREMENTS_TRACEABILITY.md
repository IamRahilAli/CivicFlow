# CivicFlow — Official requirements traceability

Locally accepted enhanced release. On 1 December 2026, the project operator reported LOCAL AUTOMATED ACCEPTANCE PASSED and confirmed all 10 browser acceptance checks. The acceptance script includes the locked-dependency preflight, both database backup/restore rehearsals, Prisma generation and validation, production frontend build, automated unit/API suite, isolated PostgreSQL migration/regression and concurrency checks, npm audit, Docker rebuild, five smoke checks, local read-only latency benchmark and a health probe. Exact logs and latency figures were not provided for this run. Earlier observed results: 13/13 API tests, zero npm audit findings and 5/5 production smoke checks. The enhanced source-level suite previously passed 36/36 tests with recovered dependencies. The acceptance confirmation is operator-reported, not independently rerun here.

Government service centres face overcrowding, long waits, manual tokens and limited transparency. CivicFlow addresses these through a web-based citizen portal and office-scoped staff/admin tools. Collaborating organization: Unified Mentor. Reference inspiration: Fortis online token/appointment section (not an integration or affiliation).

Primary: digitization is implemented; automatic status polling is implemented and wait prediction is workload-based. Reduced waiting, better experience and service efficiency are intended benefits, not measured outcomes. Secondary: crowd reduction and digital governance are supported by remote booking; staff productivity is enabled by digital counter operations; service planning is supported by counts, actual waiting time, daily and hourly demand and per-counter completions.

## Status conventions
Met = implemented at stated scope; Partial = incomplete or insufficiently verified; Missing = absent from usable release; Unverified = no acceptance evidence. Basic/local qualifiers narrow claims.

## Citizen / visitor

| Requirement | Status | Evidence / gap |
|---|---|---|
| Online token generation | Met | Office/service selection, name and unique reference; PostgreSQL booking tested. |
| Live position and counter number | Implemented; local acceptance reported | Position/status auto-refresh every 15 seconds; assigned counter name and update timestamp shown. |
| Estimated waiting time | Implemented; local acceptance reported | Mixed-service workload, remaining active-service workload and active counter count; unavailable estimate if no counters active. |
| SMS/email confirmation, approaching turn, delays and counter changes | Email verified; SMS deferred | Booking and approaching-turn emails received. Other email events not individually verified; SMS adapter retained but disabled due to cost. Public sender and contact safeguards pending. |
| Cancel or reschedule if allowed | Implemented; local acceptance reported | Waiting-token cancellation and date rescheduling within 30 days; private reference, service weekday and capacity checks. Future dates excluded from active queue until due. |

## Staff / counter operator

| Requirement | Status | Evidence / gap |
|---|---|---|
| Login to assigned counter | Met | Authenticated staff; assignment fetched automatically; named admin counter selector. |
| Call next token | Met | Queue engine assigns next waiting token to a counter; PostgreSQL test passed. |
| In Progress / Completed / Skipped | Implemented; local acceptance reported | Start, complete and skip called/absent token; skip is authenticated and counter/office scoped. |
| Pause or resume during breaks | Met | Counter status changes via authorized endpoints; tested. |
| View current queue load | Met | Office waiting list and active token; backend polling every 10 seconds. |

## Administrator

| Requirement | Status | Evidence / gap |
|---|---|---|
| Manage departments, services and counters | Implemented; local acceptance reported | Create, edit and deactivate departments/services/counters; staff assignment and account activation controls. Deactivation preserves existing records; busy/assigned counters cannot be closed. |
| Daily token limits and service timings | Implemented; local acceptance reported | Daily limits, average duration and office-local weekly booking hours; booking hours enforced by API. |
| Monitor real-time queue performance | Met (basic) | Admin metrics/active queue refresh every 15 seconds; office-wide counts. |
| Exceptional cases and priority tokens | Implemented; local acceptance reported | Admin-only priority toggles and transfer of called tokens to available office counters, with recorded reasons. Priority precedes date/creation order. |
| Average wait, tokens served per counter, peak hours | Implemented; local acceptance reported | Actual average booking-to-call wait, all-time served per counter, and today’s hourly booking demand. |

## System and quality

| Requirement | Status | Evidence / gap |
|---|---|---|
| Real-time updates without page refresh | Implemented; local acceptance reported | Citizen and admin polling every 15 seconds; staff polling every 10 seconds. No push channel or instantaneous guarantee. |
| Queue prediction algorithm | Implemented; local acceptance reported | Deterministic workload estimate using service duration, remaining serving workload and active counter count. |
| Conflict-free token allocation | Partial | Unique constraints, daily sequence, idempotency and serializable transactions; isolated concurrency regression acceptance reported; representative stress tests pending. |
| Secure role-based access | Met (local tests) | Signed expiring bearer tokens, bcrypt, role/office/counter guards; negative tests passed. |
| Multiple offices and services | Partial | Relational model and office isolation tested; cross-office sync excluded; scale/load not measured. |
| User-friendly and accessible UI | Partial | Responsive dashboard and working local browser reported; formal accessibility/usability audit not performed. |
| Response time under 2 seconds | Local read benchmark accepted | Local read-only benchmark acceptance reported; exact timings unavailable and realistic write-load benchmark pending. |
| Secure data handling | Partial | Validation, rate limits, password hashing, no-store and office scoping; TLS and independent security assessment pending. |
| High availability during working hours | Unverified | Healthy local containers and restart policy; single health probe and restore rehearsal accepted; no historical uptime or redundancy evidence. |

## Data requirements

| Requirement | Status | Evidence / gap |
|---|---|---|
| Citizen: name, mobile, optional email, service, token, booking date/time | Partial | Name, service, reference, bookingDate, createdAt, optional consented mobile/email present. |
| Service: department, name, average duration, daily limit | Met | All present in Prisma and management forms. |
| Queue: token, position, counter, estimated wait, status | Met (data/API) | Reference, counterId, estimate and status persisted; position derived by lookup; citizen counter label implemented. |
| Staff: name, role, assigned counter, office location | Met | User and office relations, counter assignment and address present. |

## Deliverables and KPIs

| Requirement | Status | Evidence / gap |
|---|---|---|
| Functional web app; admin and staff dashboards | Met | Local packaged app confirmed working; management integration passed. |
| Real-time queue system | Implemented; local acceptance reported | Backend-backed automatic polling for all three roles. |
| Deployment-ready build | Met (local build) | Docker image built, both containers healthy, 5/5 smoke checks; public hosting not validated. |
| Average waiting time reduction (%) | Unverified | No baseline or field measurements. |
| Token service completion rate | Met (basic) | Completed ÷ issued × 100, office-wide all-time. |
| Daily token throughput | Implemented; local acceptance reported | Office-local booked and completed totals for the last seven days. |
| User satisfaction score | Implemented; local acceptance reported | Voluntary 1–5 rating per completed token; aggregate report and response count. |
| System uptime | Measurement tooling implemented | Independent sampled health monitor; no deployment history or SLA evidence. |

## Scope and constraints
No payments, biometric/face verification, legacy government database integration, offline operation, native mobile app or cross-office queue synchronization are included, consistent with the supplied out-of-scope list. Multi-office data isolation is distinct from cross-office synchronization.
Internet access, office adoption and staff training are assumptions. Connectivity, digital adoption and rural infrastructure remain constraints.
## Verified evidence
On 1 December 2026, the project operator reported LOCAL AUTOMATED ACCEPTANCE PASSED and confirmed all 10 browser acceptance checks. The acceptance script includes the locked-dependency preflight, both database backup/restore rehearsals, Prisma generation and validation, production frontend build, automated unit/API suite, isolated PostgreSQL migration/regression and concurrency checks, npm audit, Docker rebuild, five smoke checks, local read-only latency benchmark and a health probe. Exact logs and latency figures were not provided for this run. Earlier observed results: 13/13 API tests, zero npm audit findings and 5/5 production smoke checks. The enhanced source-level suite previously passed 36/36 tests with recovered dependencies. The acceptance confirmation is operator-reported, not independently rerun here.

## Remaining external gates
- Additional email event delivery and approved public sender setup; SMS deferred by owner due to provider costs.
- Public hosting, TLS, secure onboarding, contact verification, retention and abuse limits.
- Formal accessibility/security review, representative load and availability history, pilot outcomes.

## Notification delivery decision — 1 December 2026
Booking confirmation and approaching-turn emails were received in the operator's inbox at 11:10 IST, as shown in the supplied screenshot. This verifies controlled end-to-end Resend email delivery for those two events. Other event types have not been individually verified through live inbox delivery. The operator reported receiving a standalone Twilio trial test SMS; this is not evidence of CivicFlow-originated SMS delivery. By explicit project-owner decision, automated SMS activation is deferred to avoid provider costs. The adapter remains available but disabled; email is the active demonstration channel. This is an acknowledged exception to the original SMS/email specification, not a claim of full live SMS compliance. The submission contains no API keys, private environment files, inbox screenshots or citizen records. For other recipients, configure an approved email sender and appropriate privacy/abuse controls.
