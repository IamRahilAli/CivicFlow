
// Run with production environment variables loaded. Never prints secret values.
const failures = []
const warnings = []
const env = process.env
const required = (key) => {
  if (!env[key]?.trim()) failures.push(`${key} is missing`)
  return env[key] || ''
}
const origin = required('PUBLIC_ORIGIN')
const session = required('SESSION_SECRET')
const db = required('DATABASE_URL')
const dbPassword = required('POSTGRES_PASSWORD')
if (dbPassword && (dbPassword.length < 16 || /replace|change.me|example|dev_only/i.test(dbPassword))) failures.push('POSTGRES_PASSWORD is weak or a placeholder')
if (origin) {
  try {
    const url = new URL(origin)
    if (url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash || url.username || url.password) failures.push('PUBLIC_ORIGIN must be a clean HTTPS origin')
  } catch { failures.push('PUBLIC_ORIGIN is not a valid URL') }
}
if (session && (session.length < 32 || /replace|change.me|example|development|secret/i.test(session))) failures.push('SESSION_SECRET is weak or a placeholder')
if (db) {
  try {
    const url = new URL(db)
    if (!['postgres:', 'postgresql:'].includes(url.protocol)) failures.push('DATABASE_URL must use PostgreSQL')
    if (!url.username || !url.password || !url.hostname) failures.push('DATABASE_URL must include user, password and host')
    if (url.hostname === 'db' && url.username !== 'civicflow') failures.push('DATABASE_URL user must match Compose PostgreSQL user civicflow')
    if (url.hostname === 'db' && decodeURIComponent(url.password) !== env.POSTGRES_PASSWORD) failures.push('DATABASE_URL password does not match POSTGRES_PASSWORD')
    if (url.hostname !== 'db') warnings.push('DATABASE_URL host is not db; verify it is reachable from the application container')
  } catch { failures.push('DATABASE_URL is not a valid URL (URL-encode special password characters)') }
}
if (env.ALLOW_FILE_STORE === 'true') failures.push('ALLOW_FILE_STORE must not be enabled in production')
if (env.NODE_ENV && env.NODE_ENV !== 'production') warnings.push('NODE_ENV is not production')
for (const warning of warnings) console.warn(`WARN ${warning}`)
for (const failure of failures) console.error(`FAIL ${failure}`)
if (failures.length) process.exit(1)
console.log('Production environment preflight passed. This does not verify database connectivity or deployment security.')
