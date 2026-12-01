# Deployment runbook

Local production-style startup and demo onboarding: see README.md. The local Docker build, health checks and smoke checks passed on the user's Windows laptop. The packaged app listens on 127.0.0.1:4000; database is not published by production Compose.

For actual hosting:
1. Choose a Docker host and domain. Configure unique database and session secrets in a private environment file; URL-encode the database password in DATABASE_URL and keep the raw POSTGRES_PASSWORD consistent. Set PUBLIC_ORIGIN to the actual HTTPS origin.
2. Configure HTTPS termination on a reverse proxy forwarding to 127.0.0.1:4000. Review proxy trust and rate-limit behavior. Do not expose the database publicly.
3. Run preflight and build/start using `docker compose --env-file .env.production -f compose.production.yml up -d --build --wait`. Migrations run before startup.
4. Provision real administrator/staff users via a controlled, reviewed process. Do not bypass the production demo-seeding guard on public infrastructure. Rotate all previously exposed local secrets; do not reuse test passwords.
5. Verify health, smoke tests, authenticated end-to-end workflows and HTTPS. Confirm appropriate access controls, privacy requirements, concurrency behavior and security of the deployment configuration.
6. Set up encrypted backups, test recovery, monitor application errors and database capacity, and document rollback. Never remove volumes without an approved backup and restoration plan.

Public deployment has not been performed or certified. The local demonstration is the verified deliverable.

## Enhanced release / Phase 6
For the established local setup, follow FINAL_ACCEPTANCE.md. The earlier production checks were for the original release only. The new migrations add notification, priority/session and satisfaction fields; they do not drop citizen records, but mark legacy pending notifications without consent failed. Back up both databases before migrations, and rehearse restoration. A code-only rollback is not a substitute for a database recovery plan. Restore into an isolated instance first, verify data and authorize a controlled cutover; never delete the only existing volume. The host-level Caddyfile.example is optional and not tested; use a real DNS hostname, approved TLS configuration, no public database port, and review rate-limit/proxy behavior (no forwarded-header trust configured). This is a deployment template, not cloud deployment or a security certification.
