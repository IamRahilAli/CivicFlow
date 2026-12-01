# Demonstration guide (5–7 minutes)
1. Start the existing packaged application with the README command. Open localhost:4000.
2. Citizen: select Central District Office and Income Certificate, enter a fictional name and book. Save the new tracking reference and look it up; show WAITING and queue position.
3. Staff: sign in with the locally provisioned staff account; demonstrate automatic counter assignment. Call next, then start and complete service. Re-query tracking after each change. If earlier tokens are waiting, process those first.
4. Admin: sign in on Overview and show verified metrics, workflow visualization and queue records. Open Offices & services, Staff access, Audit log and Reports & analytics. Demonstrate a new test service or counter only if appropriate. Avoid changing existing assignments during an active token.
5. Show test results: npm run test:api (13 passed), isolated PostgreSQL tests, npm audit (0 findings), packaged smoke checks (5 passed). Do not expose environment files or passwords.
6. Close with limitations: manual citizen refresh; approximate wait estimates; public TLS, backups, real onboarding and independent security review still required.
