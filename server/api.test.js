import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const port = 4010
let server
let startupError = ''
let adminForPriorityTest
const testStore = path.join(process.cwd(), 'server', 'data', `test-${process.pid}.json`)
const request = async (path, options = {}) => {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, options)
  const body = await response.json()
  return { status: response.status, body }
}

test.before(async () => {
  server = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, API_PORT: String(port), NODE_ENV:'test',NOTIFICATIONS_ENABLED:'false', SESSION_SECRET: 'test-secret-at-least-16-chars', ALLOW_FILE_STORE: 'true', DATA_FILE: testStore }, stdio: ['ignore', 'ignore', 'pipe'] })
  server.stderr?.on('data', chunk => { startupError = (startupError + chunk.toString()).slice(-4000) })
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try { await request('/api/v1/health'); return } catch { await new Promise(resolve => setTimeout(resolve, 100)) }
  }
  throw new Error(`API did not start (exit code: ${server.exitCode ?? 'still running'}). Check that npm ci completed and Prisma Client was generated.\n${startupError}`)
})

test('health endpoint reports an operational service', async () => {
  const result = await request('/api/v1/health')
  assert.equal(result.status, 200)
  assert.equal(result.body.status, 'ok')
})

test('booking is idempotent for a repeated key', async () => {
  const key = `test-${Date.now()}`
  const options = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ officeId: 'office-central', serviceId: 'service-income', citizenName: 'API Test Citizen', idempotencyKey: key }) }
  const first = await request('/api/v1/tokens', options)
  const second = await request('/api/v1/tokens', { ...options, body: JSON.stringify({ officeId: 'office-central', serviceId: 'service-income', citizenName: 'API Test Citizen', idempotencyKey: key }) })
  assert.equal(first.status, 201)
  assert.equal(second.status, 200)
  assert.equal(second.body.replayed, true)
  assert.equal(first.body.data.trackingReference, second.body.data.trackingReference)
})

test('staff authentication returns a signed access token', async () => {
  const result = await request('/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'staff@civicflow.test', password: 'Staff123!' }) })
  assert.equal(result.status, 200)
  assert.match(result.body.accessToken, /^[^.]+\.[^.]+$/)
  assert.equal(result.body.user.role, 'STAFF')
})

test('staff can call the next token through the queue engine', async () => {
  const login = await request('/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'staff@civicflow.test', password: 'Staff123!' }) })
  const result = await request('/api/v1/queue/next', { method: 'POST', headers: { authorization: `Bearer ${login.body.accessToken}`, 'content-type': 'application/json' }, body: '{}' })
  assert.equal(result.status, 200)
  assert.equal(result.body.data.status, 'CALLED')
  assert.equal(result.body.data.counterId, 'counter-03')
})

test.after(() => {
  server?.kill()
  if (fs.existsSync(testStore)) fs.unlinkSync(testStore)
})

test('unauthenticated cancellation requires the private tracking reference', async () => {
  const booking = await request('/api/v1/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ officeId: 'office-central', serviceId: 'service-income', citizenName: 'Cancellation Test', idempotencyKey: `cancel-${Date.now()}` }) })
  assert.equal(booking.status, 201)
  const id = booking.body.data.id
  const denied = await request(`/api/v1/tokens/${id}/cancel`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
  assert.equal(denied.status, 403)
  const accepted = await request(`/api/v1/tokens/${id}/cancel`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ trackingReference: booking.body.data.trackingReference }) })
  assert.equal(accepted.status, 200)
  assert.equal(accepted.body.data.status, 'CANCELLED')
})

test('malformed signed token is rejected without crashing the server', async () => {
  const result = await request('/api/v1/queue', { headers: { authorization: 'Bearer malformed.signature.wrong' } })
  assert.equal(result.status, 401)
  assert.equal((await request('/api/v1/health')).status, 200)
})

test('staff cannot pause a counter they are not assigned to', async () => {
  const login = await request('/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'staff@civicflow.test', password: 'Staff123!' }) })
  const result = await request('/api/v1/counters/other-counter/pause', { method: 'POST', headers: { authorization: `Bearer ${login.body.accessToken}` } })
  assert.equal(result.status, 403)
})


test('anonymous users cannot access staff queue or admin metrics', async () => {
  const queue = await request('/api/v1/queue')
  const metrics = await request('/api/v1/admin/metrics')
  assert.equal(queue.status, 401)
  assert.equal(metrics.status, 401)
})

test('staff users cannot access administrator metrics', async () => {
  const login = await request('/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'staff@civicflow.test', password: 'Staff123!' }) })
  assert.equal(login.status, 200)
  const metrics = await request('/api/v1/admin/metrics', { headers: { authorization: `Bearer ${login.body.accessToken}` } })
  assert.equal(metrics.status, 403)
})

test('deprecated direct call endpoint cannot bypass counter assignment', async () => {
  const login = await request('/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'staff@civicflow.test', password: 'Staff123!' }) })
  assert.equal(login.status, 200)
  const result = await request('/api/v1/tokens/nonexistent/call', { method: 'POST', headers: { authorization: `Bearer ${login.body.accessToken}` } })
  assert.equal(result.status, 404)
})

test('counter discovery is authenticated and returns only the assigned named counter for staff', async () => {
  assert.equal((await request('/api/v1/counters')).status, 401)
  const login = await request('/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'staff@civicflow.test', password: 'Staff123!' }) })
  const headers = { authorization: `Bearer ${login.body.accessToken}` }
  const counters = await request('/api/v1/counters', { headers })
  assert.equal(counters.status, 200)
  assert.deepEqual(counters.body.data, [{ id: 'counter-03', name: 'Counter 03', status: 'ACTIVE' }])
  assert.equal((await request('/api/v1/admin/management', { headers })).status, 403)
  assert.equal((await request('/api/v1/admin/audit', { headers })).status, 403)
  assert.equal((await request('/api/v1/admin/management/counter', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Unauthorized counter' }) })).status, 403)
})

test('admin can discover real counter choices; management validates input and requires PostgreSQL for writes', async () => {
  const login = await request('/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@civicflow.test', password: 'Admin123!' }) })
  const headers = { authorization: `Bearer ${login.body.accessToken}`, 'content-type': 'application/json' }
  assert.equal((await request('/api/v1/admin/management')).status, 401)
  assert.equal((await request('/api/v1/counters', { headers })).body.data[0].name, 'Counter 03')
  assert.equal((await request('/api/v1/admin/audit', { headers })).status, 200)
  assert.equal((await request('/api/v1/admin/management/staff', { method: 'POST', headers, body: JSON.stringify({ name: 'Test staff', email: 'invalid', password: 'short', counterId: null }) })).status, 400)
  assert.equal((await request('/api/v1/admin/management/counter', { method: 'POST', headers, body: JSON.stringify({ name: 'Counter 05' }) })).status, 501)
})

test('selected counter can be paused and resumed; completed token is reflected in citizen tracking', async () => {
  const login = await request('/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'staff@civicflow.test', password: 'Staff123!' }) })
  const headers = { authorization: `Bearer ${login.body.accessToken}`, 'content-type': 'application/json' }
  const queue = await request('/api/v1/queue', { headers })
  const token = queue.body.data.find(t => t.status === 'CALLED')
  assert.ok(token)
  assert.equal((await request(`/api/v1/tokens/${token.id}/start`, { method: 'POST', headers })).body.data.status, 'IN_PROGRESS')
  assert.equal((await request(`/api/v1/tokens/${token.id}/complete`, { method: 'POST', headers })).body.data.status, 'COMPLETED')
  assert.equal((await request(`/api/v1/queue/${token.trackingReference}`)).body.data.status, 'COMPLETED')
  assert.equal((await request('/api/v1/counters/counter-03/pause', { method: 'POST', headers })).status, 200)
  assert.equal((await request('/api/v1/counters', { headers })).body.data[0].status, 'PAUSED')
  assert.equal((await request('/api/v1/counters/counter-03/resume', { method: 'POST', headers })).status, 200)
  assert.equal((await request('/api/v1/counters', { headers })).body.data[0].status, 'ACTIVE')
})

test('live tracking exposes named counter without citizen name; skip releases counter', async () => {
  const login = await request('/api/v1/auth/login', {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'staff@civicflow.test',password:'Staff123!'})})
  const headers={authorization:`Bearer ${login.body.accessToken}`,'content-type':'application/json'}
  const booking=await request('/api/v1/tokens',{method:'POST',headers,body:JSON.stringify({officeId:'office-central',serviceId:'service-income',citizenName:'Private Name',idempotencyKey:`skip-${Date.now()}`})})
  assert.equal(booking.status,201)
  const next=await request('/api/v1/queue/next',{method:'POST',headers,body:'{}'})
  assert.equal(next.status,200)
  const token=next.body.data
  const tracking=(await request(`/api/v1/queue/${token.trackingReference}`)).body.data
  assert.equal(tracking.counterName,'Counter 03');assert.equal(tracking.serviceName,'Income Certificate');assert.ok(!('citizenName' in tracking))
  assert.equal((await request(`/api/v1/tokens/${token.id}/skip`,{method:'POST',headers:{'content-type':'application/json'},body:'{}'})).status,401)
  assert.equal((await request(`/api/v1/tokens/${token.id}/skip`,{method:'POST',headers,body:'{}'})).body.data.status,'SKIPPED')
  assert.equal((await request(`/api/v1/queue/${token.trackingReference}`)).body.data.status,'SKIPPED')
  assert.equal((await request(`/api/v1/tokens/${token.id}/skip`,{method:'POST',headers,body:'{}'})).status,409)
})

test('admin reporting includes actual waiting-time samples and daily and counter totals', async () => {
  const login=await request('/api/v1/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'admin@civicflow.test',password:'Admin123!'})})
  adminForPriorityTest=login.body.accessToken
  const result=await request('/api/v1/admin/metrics',{headers:{authorization:`Bearer ${login.body.accessToken}`}})
  assert.equal(result.status,200);const m=result.body.data
  assert.equal(m.completed,1);assert.equal(m.skipped,1);assert.ok(m.waitSampleSize>=2)
  assert.equal(m.counterPerformance[0].completed,1);assert.equal(m.hourly.length,24)
  assert.equal(m.hourly.reduce((sum,h)=>sum+h.booked,0),m.todayIssued)
})

test('notification contact requires consent, is redacted from booking, replay and tracking', async()=>{
  const payload={officeId:'office-central',serviceId:'service-income',citizenName:'QA Contact',idempotencyKey:`contact-${Date.now()}`,citizenEmail:'qa@example.invalid',citizenPhone:'+919999999999'}
  const post=body=>request('/api/v1/tokens',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})
  assert.equal((await post(payload)).status,400)
  assert.equal((await post({...payload,notificationConsent:true,citizenPhone:'invalid'})).status,400)
  const first=await post({...payload,notificationConsent:true});assert.equal(first.status,201)
  const replay=await post({...payload,notificationConsent:true});assert.equal(replay.status,200)
  const tracked=await request(`/api/v1/queue/${first.body.data.trackingReference}`)
  for(const result of [first,replay,tracked])for(const field of ['citizenEmail','citizenPhone','notificationConsentAt','citizenName'])assert.ok(!(field in result.body.data))
  assert.equal((await request('/api/v1/admin/notifications')).status,401)
  assert.deepEqual((await request('/api/v1/notifications/config')).body.data,{email:false,sms:false})
})

test('rescheduling requires private reference and future valid date; priority is admin-only and affects queue order',async()=>{
  const post=(path,body,token)=>request('/api/v1'+path,{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:`Bearer ${token}`}:{})},body:JSON.stringify(body)})
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata'}).format(new Date());const tomorrow=new Date(new Date(today+'T00:00:00Z').getTime()+86400000).toISOString().slice(0,10)
  const book=async()=> (await post('/tokens',{officeId:'office-central',serviceId:'service-income',citizenName:'QA Scheduled',idempotencyKey:globalThis.crypto.randomUUID()})).body.data
  const a=await book(),b=await book();assert.ok(a.id&&b.id)
  assert.equal((await post(`/tokens/${a.id}/reschedule`,{trackingReference:'INVALID-REF',bookingDate:tomorrow})).status,403)
  assert.equal((await post(`/tokens/${a.id}/reschedule`,{trackingReference:a.trackingReference,bookingDate:today})).status,409)
  assert.equal((await post(`/tokens/${a.id}/reschedule`,{trackingReference:a.trackingReference,bookingDate:tomorrow})).status,200)
  const tracked=(await request(`/api/v1/queue/${a.trackingReference}`)).body.data;assert.equal(tracked.scheduled,true);assert.equal(tracked.position,null);assert.equal(tracked.estimatedWaitMinutes,null)
  assert.equal((await post(`/admin/tokens/${b.id}/priority`,{priority:true,reason:'QA priority test'})).status,401)
  const admin=adminForPriorityTest;assert.ok(admin)
  assert.equal((await post(`/admin/tokens/${b.id}/priority`,{priority:true,reason:'x'},admin)).status,400)
  assert.equal((await post(`/admin/tokens/${b.id}/priority`,{priority:true,reason:'QA priority test'},admin)).status,200)
  const queue=(await request('/api/v1/queue',{headers:{authorization:`Bearer ${admin}`}})).body.data;assert.equal(queue[0].id,b.id);assert.ok(!queue.some(t=>t.id===a.id))
  assert.equal((await request(`/api/v1/queue/${b.trackingReference}`)).body.data.position,1)
  assert.equal((await post('/queue/next',{},admin)).status,400)
  assert.equal((await post('/queue/next',{counterId:'counter-03'},admin)).body.data.id,b.id)
  assert.equal((await post(`/admin/tokens/${b.id}/priority`,{priority:false,reason:'Already called'},admin)).status,409)
})

test('feedback is one rating per completed token, reference protected, aggregated only',async()=>{
  const post=(path,body,token)=>request('/api/v1'+path,{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:`Bearer ${token}`}:{})},body:JSON.stringify(body)})
  const admin=adminForPriorityTest
  const current=(await request('/api/v1/queue',{headers:{authorization:`Bearer ${admin}`}})).body.data.find(t=>t.status==='CALLED')
  assert.ok(current)
  const url=`/tokens/${current.id}/feedback`, payload={trackingReference:current.trackingReference,rating:5}
  assert.equal((await post(url,payload)).status,409)
  assert.equal((await post(`/tokens/${current.id}/start`,{},admin)).status,200)
  assert.equal((await post(`/tokens/${current.id}/complete`,{},admin)).status,200)
  assert.equal((await post(url,{...payload,rating:6})).status,400)
  assert.equal((await post(url,{...payload,trackingReference:'INVALID-REF'})).status,409)
  const results=await Promise.all([post(url,payload),post(url,payload)])
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409])
  const tracking=(await request(`/api/v1/queue/${current.trackingReference}`)).body.data
  assert.equal(tracking.feedbackSubmitted,true);assert.ok(!('satisfactionRating' in tracking))
  const metrics=(await request('/api/v1/admin/metrics',{headers:{authorization:`Bearer ${admin}`}})).body.data
  assert.deepEqual(metrics.satisfaction,{average:5,responses:1,distribution:[1,2,3,4,5].map(rating=>({rating,count:rating===5?1:0}))})
  assert.equal(metrics.daily.length,7)
})


test('malformed JSON and oversized bodies return sanitized JSON errors', async()=>{
  const endpoint='/api/v1/tokens',headers={'content-type':'application/json'}
  const bad=await request(endpoint,{method:'POST',headers,body:'{"broken":'})
  assert.equal(bad.status,400);assert.equal(bad.body.error.code,'INVALID_JSON')
  const huge=await request(endpoint,{method:'POST',headers,body:JSON.stringify({input:'x'.repeat(110000)})})
  assert.equal(huge.status,413);assert.equal(huge.body.error.code,'PAYLOAD_TOO_LARGE')
})
test('reserved idempotency keys are rejected and new references have 128 random bits',async()=>{
  const payload={officeId:'office-central',serviceId:'service-income',citizenName:'QA reference strength'}
  const post=key=>request('/api/v1/tokens',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...payload,idempotencyKey:key})})
  assert.equal((await post('__proto__')).status,400)
  const result=await post(globalThis.crypto.randomUUID());assert.equal(result.status,201);assert.match(result.body.data.trackingReference,/^CF-[A-F0-9]{32}$/)
})
