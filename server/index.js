import crypto from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import rateLimit from 'express-rate-limit'
import bcrypt from 'bcryptjs'
import { z } from 'zod'
import { startNotificationWorker, providerConfig, processNotification } from './notifications.js'
import { PrismaRepository, FileRepository } from './repository.js'

const root = path.dirname(fileURLToPath(import.meta.url))
const serverless = process.env.VERCEL === '1' || process.env.CIVICFLOW_SERVERLESS === 'true'
const cloudEmail = () => providerConfig().email && (!serverless || Boolean(process.env.DEMO_NOTIFICATION_EMAIL?.trim()))
try { if (!serverless) process.loadEnvFile(path.join(root, '..', '.env')) } catch (error) { if (error.code !== 'ENOENT') throw error }
const allowFileStore = process.env.ALLOW_FILE_STORE === 'true'
if (process.env.NODE_ENV === 'production' && allowFileStore) {
  console.error('File storage is not permitted in production. Configure PostgreSQL.');
  throw new Error('CivicFlow configuration invalid')
}
const usePrisma = !allowFileStore
if (usePrisma && !process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set. Create .env from .env.example, or set ALLOW_FILE_STORE=true to use the demo file store explicitly.')
  throw new Error('CivicFlow configuration invalid')
}
const repository = usePrisma
  ? new PrismaRepository()
  : new FileRepository(process.env.DATA_FILE || path.join(root, 'data', 'store.json'))
const sessionSecret = process.env.SESSION_SECRET
if (!sessionSecret || sessionSecret.length < 16) {
  console.error('SESSION_SECRET must be configured with at least 16 characters.')
  throw new Error('CivicFlow configuration invalid')
}
if (process.env.NODE_ENV === 'production' && (/replace|dev_only|test-secret/i.test(sessionSecret) || sessionSecret.length < 32)) {
  console.error('Production SESSION_SECRET must be a strong, unique value of at least 32 characters.')
  throw new Error('CivicFlow configuration invalid')
}
const now = () => new Date().toISOString()
const sign = payload => {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${body}.${crypto.createHmac('sha256', sessionSecret).update(body).digest('base64url')}`
}
const verify = value => {
  if (typeof value !== 'string' || value.split('.').length !== 2) throw new Error('invalid')
  const [body, signature] = value.split('.')
  if (!body || !signature) throw new Error('invalid')
  const expected = crypto.createHmac('sha256', sessionSecret).update(body).digest('base64url')
  const actual = Buffer.from(signature)
  const wanted = Buffer.from(expected)
  if (actual.length !== wanted.length || !crypto.timingSafeEqual(actual, wanted)) throw new Error('invalid')
  const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
  if (!Number.isFinite(payload.exp) || Date.now() >= payload.exp || !payload.id || !['STAFF', 'ADMIN'].includes(payload.role)) throw new Error('expired or invalid')
  return payload
}
const fail = (res, status, code, message) => res.status(status).json({ error: { code, message } })
const auth = async (req, res, next) => {
  try {
    const header = req.get('authorization') || ''
    if (!header.startsWith('Bearer ')) return fail(res, 401, 'UNAUTHENTICATED', 'Authentication is required.')
    const claims = verify(header.slice(7))
    const user = await repository.currentUser(claims.id)
    if (user && (claims.sessionVersion??0)!==(user.sessionVersion??0)) return fail(res,401,'INVALID_TOKEN','Sign in again after an account change.')
    if (!user || !user.officeId) return fail(res, 403, 'FORBIDDEN', 'An active office assignment is required.')
    req.user = { id: user.id, name: user.name, role: user.role, officeId: user.officeId, counterId: user.counterId }
    next()
  } catch { fail(res, 401, 'INVALID_TOKEN', 'The access token is invalid.') }
}
const requireRole = (...roles) => (req, res, next) => roles.includes(req.user?.role) ? next() : fail(res, 403, 'FORBIDDEN', 'You do not have permission for this operation.')
const requireAssignedCounter = (req, res, next) => req.user.role !== 'STAFF' || req.user.counterId ? next() : fail(res, 403, 'COUNTER_NOT_ASSIGNED', 'Your account has no assigned counter.')
const transition = (from, to, action) => async (req, res, next) => {
  try {
    if (req.body?.reason !== undefined && (typeof req.body.reason !== 'string' || req.body.reason.length > 250)) return fail(res, 400, 'VALIDATION_ERROR', 'Reason must be at most 250 characters.')
    const data = await repository.transition({ tokenId: req.params.tokenId, from, to, action, actorId: req.user?.id, actorOfficeId: req.user?.officeId, actorCounterId: req.user?.role === 'STAFF' ? req.user.counterId : undefined, reason: req.body?.reason, trackingReference: req.body?.trackingReference })
    res.json({ data })
  } catch (error) { next(error) }
}

const app = express()
if (serverless) app.set('trust proxy', 1)
app.use(helmet())
app.use(cors({ origin: process.env.CORS_ORIGIN?.split(',') || ['http://localhost:5173'] }))
app.use(express.json({ limit: '100kb' }))
app.disable('x-powered-by')
app.use('/api/v1', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next() })
const limiter = limit => rateLimit({ windowMs: 15 * 60 * 1000, limit, standardHeaders: 'draft-7', legacyHeaders: false, handler: (_req,res)=>fail(res,429,'RATE_LIMITED','Too many requests. Please try again later.') })
const loginLimit=limiter(10), bookingLimit=limiter(30), trackingLimit=limiter(180), citizenChangeLimit=limiter(30)
// Vercel does not guarantee a continuously running timer. Drain at most two
// leased jobs during successful queue-related requests, before sending JSON.
if (serverless && usePrisma) app.use('/api/v1', (req,res,next)=>{
  if (!cloudEmail() || !((req.method==='POST' && /^\/(?:tokens(?:\/|$)|queue\/next$|counters\/|admin\/(?:tokens|management)\/)/.test(req.path)) || (req.method==='GET' && /^\/queue(?:\/|$)/.test(req.path)))) return next()
  const json=res.json.bind(res)
  res.json=body=>{
    if(res.statusCode>=400) return json(body)
    void (async()=>{
      try {
        const env={...process.env,TWILIO_ACCOUNT_SID:'',TWILIO_AUTH_TOKEN:'',TWILIO_FROM:''}
        for(let i=0;i<2;i++) if(!await processNotification(repository.prisma,env))break
      } catch { console.error('Cloud notification processing failed') }
      if (!res.headersSent && !res.destroyed) json(body)
    })()
    return res
  }
  next()
})

app.get('/api/v1/health', async (_req, res, next) => {
  try { res.json({ status: 'ok', service: 'civicflow-api', timestamp: now(), storage: await repository.health() }) } catch (error) { next(error) }
})
app.post('/api/v1/auth/login', loginLimit, async (req, res, next) => {
  try {
    const parsed = z.object({ email: z.string().email().max(254), password: z.string().min(8).max(72).refine(v=>Buffer.byteLength(v,'utf8')<=72) }).safeParse(req.body)
    if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', 'Enter a valid email and password.')
    const user = await repository.findUser(parsed.data.email)
    if (!user || !(await bcrypt.compare(parsed.data.password, user.passwordHash))) return fail(res, 401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.')
    const session = { id: user.id, name: user.name, role: user.role, officeId: user.officeId, counterId: user.counterId }
    res.json({ user: session, accessToken: sign({ ...session, sessionVersion:user.sessionVersion??0, exp: Date.now() + 8 * 60 * 60 * 1000 }) })
  } catch (error) { next(error) }
})
app.get('/api/v1/offices', async (_req, res, next) => { try { res.json({ data: await repository.offices() }) } catch (error) { next(error) } })
app.get('/api/v1/offices/:officeId/services', async (req, res, next) => { try { res.json({ data: await repository.services(req.params.officeId) }) } catch (error) { next(error) } })
app.get('/api/v1/queue/:trackingReference', trackingLimit, async (req, res, next) => {
  try { const data = await repository.track(req.params.trackingReference); data ? res.json({ data }) : fail(res, 404, 'NOT_FOUND', 'Token not found.') } catch (error) { next(error) }
})
app.post('/api/v1/tokens', bookingLimit, async (req, res, next) => {
  try {
    const parsed = z.object({ officeId: z.string(), serviceId: z.string(), citizenName: z.string().trim().min(2).max(100), idempotencyKey: z.string().min(8).max(100).regex(/^[A-Za-z0-9_-]+$/).refine(v=>!["__proto__","constructor","prototype"].includes(v)), citizenEmail: z.string().trim().email().max(254).optional(), citizenPhone: z.string().regex(/^\+[1-9]\d{7,14}$/).optional(), notificationConsent: z.boolean().optional() }).refine(v=>v.notificationConsent ? Boolean(v.citizenEmail || v.citizenPhone) : !v.citizenEmail && !v.citizenPhone).safeParse(req.body)
    if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', 'Check booking details, contact format and notification consent.')
    const config=providerConfig()
    if(serverless && (parsed.data.citizenPhone || (parsed.data.citizenEmail && (!cloudEmail() || parsed.data.citizenEmail.toLowerCase() !== process.env.DEMO_NOTIFICATION_EMAIL?.trim().toLowerCase())))) return fail(res,409,'NOTIFICATIONS_DISABLED','Cloud demo alerts are restricted to the configured test inbox. Book without alerts.')
    if (process.env.NODE_ENV!=='test' && ((parsed.data.citizenEmail&&(!usePrisma||!config.email))||(parsed.data.citizenPhone&&(!usePrisma||!config.sms)))) return fail(res,409,'NOTIFICATIONS_DISABLED','The selected alert channel is not available. Book without alerts or try another channel.')
    const result = await repository.book(parsed.data)
    res.status(result.replayed ? 200 : 201).json({ data: result.token, replayed: result.replayed || undefined })
  } catch (error) { next(error) }
})

app.post('/api/v1/queue/next', auth, requireRole('STAFF', 'ADMIN'), requireAssignedCounter, async (req, res, next) => {
  try { const counterId=req.user.counterId || req.body?.counterId; if(typeof counterId!=='string'||!counterId.trim()||counterId.length>100)return fail(res,400,'VALIDATION_ERROR','Select an assigned counter.'); res.json({ data: await repository.callNext({ officeId: req.user.officeId, counterId, actorId: req.user.id }) }) } catch (error) { next(error) }
})
// Calling a token must assign a counter; the queue/next endpoint enforces that invariant.
app.post('/api/v1/tokens/:tokenId/start', auth, requireRole('STAFF', 'ADMIN'), requireAssignedCounter, transition(['CALLED'], 'IN_PROGRESS', 'SERVICE_STARTED'))
app.post('/api/v1/tokens/:tokenId/complete', auth, requireRole('STAFF', 'ADMIN'), requireAssignedCounter, transition(['IN_PROGRESS'], 'COMPLETED', 'SERVICE_COMPLETED'))
app.post('/api/v1/tokens/:tokenId/skip', auth, requireRole('STAFF', 'ADMIN'), requireAssignedCounter, transition(['CALLED'], 'SKIPPED', 'TOKEN_SKIPPED'))
app.post('/api/v1/tokens/:tokenId/feedback', citizenChangeLimit, async (req,res,next)=>{
  try {
    const parsed=z.object({trackingReference:z.string().min(8).max(100),rating:z.number().int().min(1).max(5)}).safeParse(req.body)
    if(!parsed.success)return fail(res,400,'VALIDATION_ERROR','Choose a rating from 1 to 5 and provide the private tracking reference.')
    res.json({data:await repository.feedback(req.params.tokenId,parsed.data.trackingReference,parsed.data.rating)})
  }catch(error){next(error)}
})
app.post('/api/v1/tokens/:tokenId/cancel', citizenChangeLimit, transition(['WAITING'], 'CANCELLED', 'TOKEN_CANCELLED'))
app.get('/api/v1/queue', auth, requireRole('STAFF', 'ADMIN'), async (req, res, next) => { try { res.json({ data: await repository.activeQueue(req.user.officeId) }) } catch (error) { next(error) } })
app.post('/api/v1/counters/:counterId/pause', auth, requireRole('STAFF', 'ADMIN'), requireAssignedCounter, async (req, res, next) => { try { res.json({ data: await repository.setCounter(req.params.counterId, req.user.officeId, true, req.user.id, req.user.role === 'STAFF' ? req.user.counterId : undefined) }) } catch (error) { next(error) } })
app.post('/api/v1/counters/:counterId/resume', auth, requireRole('STAFF', 'ADMIN'), requireAssignedCounter, async (req, res, next) => { try { res.json({ data: await repository.setCounter(req.params.counterId, req.user.officeId, false, req.user.id, req.user.role === 'STAFF' ? req.user.counterId : undefined) }) } catch (error) { next(error) } })
app.get('/api/v1/admin/metrics', auth, requireRole('ADMIN'), async (req, res, next) => { try { res.json({ data: await repository.metrics(req.user.officeId) }) } catch (error) { next(error) } })
app.get('/api/v1/notifications/config', (_req,res)=>res.json({data:{email:usePrisma&&cloudEmail(),sms:usePrisma&&!serverless&&providerConfig().sms}}))
app.get('/api/v1/admin/notifications', auth, requireRole('ADMIN'), async (req, res, next) => { try { res.json({ data: await repository.notifications(req.user.officeId) }) } catch (error) { next(error) } })
app.get('/api/v1/admin/audit', auth, requireRole('ADMIN'), async (req, res, next) => { try { res.json({ data: await repository.audit(req.user.officeId) }) } catch (error) { next(error) } })
app.get('/api/v1/counters', auth, requireRole('STAFF', 'ADMIN'), async (req, res, next) => {
  try { res.json({ data: req.user.role === 'STAFF' && !req.user.counterId ? [] : await repository.counters(req.user.officeId, req.user.role === 'STAFF' ? req.user.counterId : undefined) }) } catch (error) { next(error) }
})
app.get('/api/v1/admin/management', auth, requireRole('ADMIN'), async (req, res, next) => {
  try { res.json({ data: await repository.management(req.user.officeId) }) } catch (error) { next(error) }
})
const nameField = z.string().trim().min(2).max(100)
const idField = z.string().min(1).max(100)
const serviceFields = { name: nameField, averageDurationMinutes: z.number().int().min(1).max(480), dailyTokenLimit: z.number().int().min(1).max(10000) }
app.post('/api/v1/tokens/:tokenId/reschedule',citizenChangeLimit,async(req,res,next)=>{try{const parsed=z.object({trackingReference:z.string().min(8).max(100),bookingDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/)}).safeParse(req.body);if(!parsed.success)return fail(res,400,'VALIDATION_ERROR','Enter a valid date and tracking reference.');res.json({data:await repository.reschedule(req.params.tokenId,parsed.data.trackingReference,parsed.data.bookingDate)})}catch(error){next(error)}})
for(const operation of ['priority','reassign'])app.post(`/api/v1/admin/tokens/:tokenId/${operation}`,auth,requireRole('ADMIN'),async(req,res,next)=>{try{const reason=z.string().trim().min(5).max(250);const schema=operation==='priority'?z.object({priority:z.boolean(),reason}):z.object({counterId:idField,reason});const parsed=schema.safeParse(req.body);if(!parsed.success)return fail(res,400,'VALIDATION_ERROR','Provide a valid change and reason (5–250 characters).');res.json({data:await repository.exceptional(req.params.tokenId,req.user.officeId,req.user.id,operation,parsed.data)})}catch(error){next(error)}})
const managementSchemas = {
  'department-update':z.object({id:idField,name:nameField,active:z.boolean()}),
  'counter-update':z.object({id:idField,name:nameField,status:z.enum(['ACTIVE','PAUSED','INACTIVE'])}),
  'staff-status':z.object({id:idField,active:z.boolean()}),
  schedule: z.object({serviceId:idField,weekday:z.number().int().min(0).max(6),opensAt:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),closesAt:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)}).refine(v=>v.opensAt<v.closesAt),
  'schedule-remove': z.object({serviceId:idField,weekday:z.number().int().min(0).max(6)}),
  department: z.object({ name: nameField }), counter: z.object({ name: nameField }),
  service: z.object({ ...serviceFields, departmentId: idField }),
  'service-update': z.object({ ...serviceFields, id: idField, active: z.boolean() }),
  assign: z.object({ id: idField, counterId: idField.nullable() }),
  staff: z.object({ name: nameField, email: z.string().email().max(254), password: z.string().min(16).max(72).refine(v => Buffer.byteLength(v, 'utf8') <= 72), counterId: idField.nullable() })
}
app.post('/api/v1/admin/management/:operation', auth, requireRole('ADMIN'), async (req, res, next) => {
  try {
    const operation = req.params.operation
    if (!Object.hasOwn(managementSchemas, operation)) return fail(res, 404, 'NOT_FOUND', 'Unknown management operation.')
    const parsed = managementSchemas[operation].safeParse(req.body)
    if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', 'Check the form fields and required values.')
    res.json({ data: await repository.manage(req.user.officeId, req.user.id, operation, parsed.data) })
  } catch (error) { next(error) }
})
// In the containerized release the API also serves the compiled SPA on the same origin.
// Keep API 404s as JSON; never return index.html for unknown API endpoints.
if (!serverless && process.env.SERVE_FRONTEND === 'true') {
  const dist = path.join(root, '..', 'dist')
  app.use(express.static(dist, { index: false, maxAge: '1h' }))
  app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')))
}
app.use((_req, res) => fail(res, 404, 'NOT_FOUND', 'Route not found.'))
app.use((error, _req, res, _next) => {
  if (error?.code === 'P2002') return fail(res, 409, 'DUPLICATE', 'A record with those details already exists.')
  if (error?.code === 'P2034' || error?.message === 'QUEUE_RETRY') return fail(res, 409, 'CONCURRENT_RETRY', 'The queue changed while processing. Please retry.')
  const status = error?.status || (error?.code === 'P2002' ? 409 : 500)
  const messages = { FEEDBACK_UNAVAILABLE:'Feedback is available once per completed booking with its private reference.', INVALID_BOOKING_DATE:'Choose an open service day within the next 30 days.', INACTIVE_STAFF:'Reactivate this staff account before assigning a counter.', CONTACT_LIMIT:'Too many recent bookings for this contact. Book without alerts or try again later.', SERVICE_CLOSED:'The service is outside its configured booking hours.', COUNTER_ASSIGNED: 'This counter is already assigned to an active staff member.', POSTGRES_REQUIRED: 'Management changes require PostgreSQL.', FORBIDDEN: 'You are not authorized to modify this queue.', INVALID_REFERENCE: 'A valid tracking reference is required to cancel a booking.', SERVICE_UNAVAILABLE: 'This service is not available at the selected office.', DAILY_LIMIT_REACHED: 'The daily token limit for this service has been reached.', COUNTER_NOT_FOUND: 'No active counter is assigned to this operator.', COUNTER_PAUSED: 'Resume the counter before calling the next token.', COUNTER_BUSY: 'Complete the active token before calling another.', QUEUE_EMPTY: 'There are no eligible tokens waiting.', NOT_FOUND: 'Token or counter not found.', INVALID_TRANSITION: 'This token cannot make that state transition.' }
  if (error?.type === 'entity.parse.failed') return fail(res,400,'INVALID_JSON','Request body must be valid JSON.')
  if (error?.type === 'entity.too.large') return fail(res,413,'PAYLOAD_TOO_LARGE','Request body exceeds the permitted size.')
  if (status >= 500) console.error('API request failed:', error?.code || error?.name || 'unknown')
  fail(res, status, messages[error?.message] ? error.message : 'INTERNAL_ERROR', messages[error?.message] || 'An unexpected server error occurred.')
})

export default app

if (!serverless) {
  const port = Number(process.env.API_PORT || 4000)
  try { console.log(`Storage backend: ${await repository.health()}`) } catch (error) {
    console.error(`Cannot reach PostgreSQL with DATABASE_URL (${error.code || error.message.split('\n').pop()}). Check the credentials in .env and that PostgreSQL is running. Not falling back to file storage.`)
    process.exit(1)
  }
  const server = app.listen(port, () => console.log(`CivicFlow API listening on http://localhost:${port} (${usePrisma ? 'prisma' : 'file fallback'})`))
  const stopWorker = usePrisma ? startNotificationWorker(repository.prisma) : async()=>{}
  const shutdown = async signal => { console.log(`${signal}: shutting down`); server.close(async () => { await stopWorker(); await repository.close(); process.exit(0) }) }
  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))
}
