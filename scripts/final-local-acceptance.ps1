# Only for the established Windows installation, not a public server.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
function Run-Step([string]$Label, [scriptblock]$Command) {
    Write-Host "`n=== $Label ===" -ForegroundColor Cyan
    & $Command
    if ($LASTEXITCODE -ne 0) { throw "$Label failed (exit $LASTEXITCODE). Stop here; do not reset any database." }
}
Run-Step 'Local preflight' { node scripts/local-upgrade-preflight.mjs }
Run-Step 'Production configuration preflight' { node --env-file=.env.production.local scripts/production-preflight.mjs }
Run-Step 'Docker available' { docker info --format '{{.ServerVersion}}' }
Run-Step 'Existing development volume' { docker volume inspect --format '{{.Name}}' civicflow-release-work_civicflow-postgres }
Run-Step 'Existing production-test volume' { docker volume inspect --format '{{.Name}}' civicflow-prod-check_civicflow_db }
Run-Step 'Stop old packaged app' { docker compose -p civicflow-prod-check --env-file .env.production.local -f compose.production.yml stop app }
if (Get-NetTCPConnection -LocalPort 4000,5173 -State Listen -ErrorAction SilentlyContinue) { throw 'A development server is still listening on port 4000 or 5173. Stop CivicFlow with Ctrl+C, then retry.' }
Run-Step 'Start existing development database' { docker compose -p civicflow-release-work -f docker-compose.yml up -d --wait postgres }
Run-Step 'Start existing production-test database' { docker compose -p civicflow-prod-check --env-file .env.production.local -f compose.production.yml up -d --wait db }
Run-Step 'Development backup and restore rehearsal' { node scripts/backup-restore-check.mjs --local-dev }
Run-Step 'Production-test backup and restore rehearsal' { node scripts/backup-restore-check.mjs --local-prod-check }
Run-Step 'Generate Prisma client' { npm.cmd run db:generate }
Run-Step 'Validate schema' { npx.cmd --no-install prisma validate }
Run-Step 'Full frontend production build' { npm.cmd run build }
Run-Step 'All automated unit and API tests' { node --test server/api.test.js server/queue-insights.test.js server/notifications.test.js server/health-monitor.test.js }
Run-Step 'Static release checks' { node scripts/release-check.mjs }
Run-Step 'Isolated PostgreSQL migration and regression suite' { node scripts/test-postgres.mjs }
Run-Step 'Dependency security audit' { npm.cmd audit }
Run-Step 'Apply development migrations' { npx.cmd --no-install prisma migrate deploy }
Run-Step 'Build and start existing packaged app' { docker compose -p civicflow-prod-check --env-file .env.production.local -f compose.production.yml up -d --build --wait }
Run-Step 'Packaged smoke checks' { node scripts/smoke-test.mjs http://127.0.0.1:4000 }
Run-Step 'Read-only performance benchmark' { node scripts/benchmark-local.mjs http://127.0.0.1:4000 }
Run-Step 'Independent health probe' { node scripts/health-monitor.mjs once http://127.0.0.1:4000 }
Write-Host "`nLOCAL AUTOMATED ACCEPTANCE PASSED. Open http://localhost:4000. Browser acceptance and external notification delivery are separate." -ForegroundColor Green
