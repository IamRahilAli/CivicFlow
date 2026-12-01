> Release note (1 December 2026): operator reports final local automated and all 10 browser acceptance checks passed. Earlier checkpoint limitations below are historical; booking and approaching-turn email delivery is verified; SMS is deferred and public deployment remains unverified. See RELEASE_STATUS.md and PROVIDER_ACTIVATION.md.

# Release verification — 30 November 2026

Evidence: final Windows terminal output and user confirmation in the project conversation. No new runtime tests were performed during submission assembly.

| Check | Observed result |
|---|---|
| Docker build | Successful image build |
| Application and PostgreSQL | Both healthy |
| Smoke checks | 5/5: health and offices 200; queue and admin metrics 401; unknown API 404 |
| API regression suite | 13 tests, 13 passed, 0 failed, 0 skipped |
| Isolated PostgreSQL migrations | Passed |
| Management and office isolation | Passed: CRUD operations covered, assignment refresh, role restrictions |
| PostgreSQL lifecycle | Passed: booking, counter selection, lifecycle, audit and analytics |
| Cleanup | Temporary QA schema removed; script reported existing data untouched |
| npm audit | 0 reported vulnerabilities |
| Packaged browser application | User confirmed working fine; no separate automated browser suite |

The source archive is reconstructed from CivicFlow-Latest.zip plus CivicFlow-Management-Fix.zip. Application code and package lockfile match those inputs. The report reflects the subsequent local test evidence, not a fresh test run on the archive. Production HTTPS, real-user provisioning, load/concurrency testing, backup restoration and external security review remain unverified. Zero audit findings does not prove absence of vulnerabilities.
