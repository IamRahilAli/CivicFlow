// Run after starting the API: node scripts/smoke-test.mjs [base-url]
// Read-only public checks; never modifies queue state.
const base = (process.argv[2] || process.env.CIVICFLOW_BASE_URL || 'http://127.0.0.1:4000').replace(/\/$/, '')
const checks = [
  { path: '/api/v1/health', status: 200, validate: d => d.status === 'ok' },
  { path: '/api/v1/offices', status: 200, validate: d => Array.isArray(d.data) },
  { path: '/api/v1/queue', status: 401, validate: d => d.error?.code === 'UNAUTHENTICATED' },
  { path: '/api/v1/admin/metrics', status: 401, validate: d => d.error?.code === 'UNAUTHENTICATED' },
  { path: '/api/v1/does-not-exist', status: 404, validate: d => d.error?.code === 'NOT_FOUND' },
]
let failures = 0
for (const { path, status, validate } of checks) {
  try {
    const response = await fetch(base + path, { signal: AbortSignal.timeout(8000) })
    const body = await response.json()
    const ok = response.status === status && validate(body)
    console.log(`${ok ? 'PASS' : 'FAIL'} ${path}: HTTP ${response.status} (expected ${status})`)
    if (!ok) failures++
  } catch (error) { failures++; console.error(`FAIL ${path}: ${error.message}`) }
}
if (failures) { console.error(`${failures} smoke check(s) failed`); process.exitCode = 1 }
else console.log('All 5 smoke checks passed')
