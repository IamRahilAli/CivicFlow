import { readFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

const required = ['Dockerfile', 'compose.production.yml', 'prisma/schema.prisma', 'prisma/migrations', 'scripts/smoke-test.mjs', 'package-lock.json']
let failed = false
for (const file of required) {
  if (!existsSync(file)) { console.error(`FAIL missing ${file}`); failed = true }
  else console.log(`OK ${file}`)
}
const compose = readFileSync('compose.production.yml', 'utf8')
const dockerfile = readFileSync('Dockerfile', 'utf8')
const server = readFileSync('server/index.js', 'utf8')
const checks = [
  ['database volume', compose.includes('civicflow_db:/var/lib/postgresql/data')],
  ['database readiness', compose.includes('service_healthy')],
  ['explicit encoded database URL', compose.includes('${DATABASE_URL:?Set DATABASE_URL')],
  ['production migrations', dockerfile.includes('prisma migrate deploy')],
  ['unprivileged application user', dockerfile.includes('USER civicflow')],
  ['demo storage prohibited in production', server.includes("process.env.NODE_ENV === 'production' && allowFileStore")],
  ['API health endpoint', server.includes("app.get('/api/v1/health'")],
]
for (const [name, pass] of checks) {
  console.log(`${pass ? 'OK' : 'FAIL'} ${name}`)
  if (!pass) failed = true
}
try { execFileSync('node', ['--check', 'server/index.js'], { stdio: 'pipe' }); console.log('OK backend syntax') }
catch { console.error('FAIL backend syntax'); failed = true }
if (failed) process.exitCode = 1
else console.log('Static release checks passed. Live database, Docker, build and security tests remain separate mandatory gates.')
