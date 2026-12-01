// Isolated integration test: never uses or resets the application's public schema.
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import net from 'node:net'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'
try { process.loadEnvFile('.env') } catch(e) { if(e.code !== 'ENOENT') throw e }
const base = new URL(process.env.DATABASE_URL || '')
if (!['postgres:', 'postgresql:'].includes(base.protocol) || !['localhost','127.0.0.1','[::1]'].includes(base.hostname)) throw new Error('Use only a local PostgreSQL development database for this test.')
const schema = 'civicflow_qa_' + crypto.randomBytes(8).toString('hex')
const isolated = new URL(base); isolated.searchParams.set('schema', schema)
const env = { ...process.env, DATABASE_URL: isolated.toString(), NODE_ENV: 'test', NOTIFICATIONS_ENABLED:'false', ALLOW_FILE_STORE:'false', SERVE_FRONTEND:'false', SESSION_SECRET: crypto.randomBytes(32).toString('hex') }
const control = new PrismaClient({ datasourceUrl: base.toString() })
let db, server, created = false, stderr = ''
const check = (label) => console.log('PASS:', label)
const password = crypto.randomBytes(24).toString('hex')
const adminEmail = 'qa-admin@civicflow.test', staffEmail = 'qa-staff@civicflow.test'
try {
  await control.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`); created = true
  const migration = spawnSync(process.execPath, ['node_modules/prisma/build/index.js','migrate','deploy'], { env, encoding:'utf8', timeout:120000 })
  if (migration.status !== 0) throw new Error('Migration failed in isolated QA schema. Check Prisma installation and local database permissions.')
  check('Migrations in isolated PostgreSQL schema')
  db = new PrismaClient({ datasourceUrl: isolated.toString() })
  const office = await db.office.create({data:{name:'QA Office',address:'Test only'}})
  const other = await db.office.create({data:{name:'Other QA Office',address:'Test only'}})
  const otherCounter = await db.counter.create({data:{officeId:other.id,name:'Other counter'}})
  const passwordHash = await bcrypt.hash(password,12)
  await db.user.create({data:{officeId:office.id,name:'QA Admin',email:adminEmail,passwordHash,role:'ADMIN'}})
  const staff = await db.user.create({data:{officeId:office.id,name:'QA Staff',email:staffEmail,passwordHash,role:'STAFF'}})
  const listener = net.createServer(); await new Promise((resolve,reject)=>{listener.once('error',reject);listener.listen(0,'127.0.0.1',resolve)})
  const port = listener.address().port; await new Promise(resolve=>listener.close(resolve))
  server = spawn(process.execPath,['server/index.js'],{env:{...env,API_PORT:String(port)},stdio:['ignore','ignore','pipe']})
  server.stderr.on('data',chunk=>{stderr=(stderr+chunk).slice(-1500)})
  const request = async (path, method='GET', payload, token) => {
    const r=await fetch(`http://127.0.0.1:${port}/api/v1${path}`,{method,signal:AbortSignal.timeout(20000),headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(payload?{'Content-Type':'application/json'}:{})},...(payload?{body:JSON.stringify(payload)}:{})})
    return {status:r.status, body:await r.json()}
  }
  let health
  for(let i=0;i<100;i++){try{health=await request('/health');if(health.status===200)break}catch{};if(server.exitCode!==null)break;await new Promise(r=>setTimeout(r,100))}
  assert.equal(health?.body?.storage,'postgresql','PostgreSQL API did not start')
  const login = async email => { const r=await request('/auth/login','POST',{email,password});assert.equal(r.status,200);return r.body.accessToken }
  const admin=await login(adminEmail), staffToken=await login(staffEmail)
  assert.equal((await request('/admin/management')).status,401)
  assert.equal((await request('/admin/management','GET',undefined,staffToken)).status,403)
  assert.deepEqual((await request('/counters','GET',undefined,staffToken)).body.data,[])
  const manage=async(operation,payload,status=200)=>{const r=await request(`/admin/management/${operation}`,'POST',payload,admin);assert.equal(r.status,status,`${operation} returned ${r.status}`);return r.body.data}
  const department=await manage('department',{name:'QA Department'})
  const service=await manage('service',{departmentId:department.id,name:'QA Service',averageDurationMinutes:20,dailyTokenLimit:80})
  await manage('service-update',{id:service.id,name:'Updated QA Service',averageDurationMinutes:25,dailyTokenLimit:90,active:true})
  const counter=await manage('counter',{name:'QA Counter'})
  await manage('assign',{id:staff.id,counterId:otherCounter.id},404)
  await manage('assign',{id:staff.id,counterId:counter.id})
  const createdStaff=await manage('staff',{name:'QA Staff Two',email:'qa-two@civicflow.test',password,counterId:null})
  assert.ok(createdStaff.id)
  await manage('assign',{id:createdStaff.id,counterId:counter.id},409)
  const management=(await request('/admin/management','GET',undefined,admin)).body.data
  assert.equal(management.departments[0].services[0].averageDurationMinutes,25)
  assert.equal(management.staff.find(u=>u.id===staff.id).counterId,counter.id)
  assert.ok(!JSON.stringify(management).includes('passwordHash'))
  assert.ok(!management.counters.some(c=>c.id===otherCounter.id))
  assert.deepEqual((await request('/counters','GET',undefined,staffToken)).body.data,[{id:counter.id,name:'QA Counter',status:'ACTIVE'}])
  check('Management CRUD, office isolation, assignment refresh and role restrictions')
  const booked=await request('/tokens','POST',{officeId:office.id,serviceId:service.id,citizenName:'QA Citizen',idempotencyKey:crypto.randomUUID()})
  assert.equal(booked.status,201); const token=booked.body.data
  assert.equal((await request('/queue/next','POST',{counterId:token.trackingReference},admin)).status,404)
  assert.equal((await request('/queue/next','POST',{},staffToken)).body.data.counterId,counter.id)
  assert.equal((await request(`/queue/${token.trackingReference}`)).body.data.status,'CALLED')
  await manage('assign',{id:staff.id,counterId:null},409)
  assert.equal((await request(`/tokens/${token.id}/start`,'POST',{},staffToken)).body.data.status,'IN_PROGRESS')
  assert.equal((await request(`/tokens/${token.id}/complete`,'POST',{},staffToken)).body.data.status,'COMPLETED')
  assert.equal((await db.token.findUnique({where:{id:token.id}})).status,'COMPLETED')
  assert.equal((await request(`/counters/${counter.id}/pause`,'POST',{},staffToken)).status,200)
  assert.equal((await request('/counters','GET',undefined,staffToken)).body.data[0].status,'PAUSED')
  assert.equal((await request(`/counters/${counter.id}/resume`,'POST',{},staffToken)).status,200)
  const logs=(await request('/admin/audit','GET',undefined,admin)).body.data
  assert.ok(logs.some(l=>l.action==='SERVICE_COMPLETED')); assert.ok(logs.some(l=>l.action==='MANAGEMENT_ASSIGN'))
  assert.equal((await request('/admin/metrics','GET',undefined,admin)).body.data.completed,1)
  check('Real booking, counter selection, lifecycle, audit log and analytics')
  const day = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',weekday:'short'}).format(new Date()))
  await manage('schedule',{serviceId:service.id,weekday:day,opensAt:'17:00',closesAt:'09:00'},400)
  await manage('schedule',{serviceId:service.id,weekday:(day+1)%7,opensAt:'09:00',closesAt:'17:00'})
  const scheduleBooking={officeId:office.id,serviceId:service.id,citizenName:'QA Closed',idempotencyKey:crypto.randomUUID()}
  assert.equal((await request('/tokens','POST',scheduleBooking)).body.error.code,'SERVICE_CLOSED')
  await manage('schedule-remove',{serviceId:service.id,weekday:(day+1)%7})
  const second=await request('/tokens','POST',{...scheduleBooking,idempotencyKey:crypto.randomUUID()})
  assert.equal(second.status,201)
  const secondId=second.body.data.id, secondRef=second.body.data.trackingReference
  assert.equal((await request('/queue/next','POST',{},staffToken)).body.data.id,secondId)
  assert.equal((await request(`/queue/${secondRef}`)).body.data.counterName,'QA Counter')
  assert.equal((await request(`/tokens/${secondId}/skip`,'POST',{},staffToken)).body.data.status,'SKIPPED')
  const m=(await request('/admin/metrics','GET',undefined,admin)).body.data
  assert.equal(m.skipped,1);assert.equal(m.counterPerformance[0].completed,1);assert.ok(m.waitSampleSize>=2)
  assert.equal(m.todayIssued,2);assert.equal(m.todayCompleted,1)
  check('Service booking hours, named counter tracking, skip and expanded analytics')
  const contact={officeId:office.id,serviceId:service.id,citizenName:'QA Notifications',citizenEmail:'qa@example.invalid',citizenPhone:'+919999999999',notificationConsent:true,idempotencyKey:crypto.randomUUID()}
  const b=await request('/tokens','POST',contact);assert.equal(b.status,201)
  const n=b.body.data;assert.ok(!('citizenEmail' in n));assert.ok(!('citizenPhone' in n))
  const replay=await request('/tokens','POST',contact);assert.equal(replay.status,200)
  assert.equal(await db.notificationJob.count({where:{tokenId:n.id,eventType:'BOOKING_CONFIRMATION'}}),2)
  assert.equal(await db.notificationJob.count({where:{tokenId:n.id,eventType:'APPROACHING_TURN'}}),2)
  await request(`/counters/${counter.id}/pause`,'POST',{},staffToken)
  assert.equal(await db.notificationJob.count({where:{tokenId:n.id,eventType:'QUEUE_DELAY'}}),2)
  await request(`/counters/${counter.id}/resume`,'POST',{},staffToken)
  assert.equal((await request('/queue/next','POST',{},staffToken)).body.data.id,n.id)
  assert.equal(await db.notificationJob.count({where:{tokenId:n.id,eventType:'TOKEN_CALLED'}}),2)
  assert.equal((await request('/admin/notifications','GET',undefined,staffToken)).status,403)
  const notifications=await request('/admin/notifications','GET',undefined,admin);assert.equal(notifications.status,200);assert.ok(!JSON.stringify(notifications.body).includes(contact.citizenEmail))
  assert.equal(await db.notificationJob.count({where:{tokenId:n.id,status:'SENT'}}),0)
  check('Consent, durable notification jobs, deduplication, approaching turn, delay, call and private data isolation (no external messages)')
  const target=await manage('counter',{name:'QA transfer target'})
  const exceptional=(id,op,payload,auth=admin)=>request(`/admin/tokens/${id}/${op}`,'POST',payload,auth)
  assert.equal((await exceptional(n.id,'reassign',{counterId:otherCounter.id,reason:'Wrong office test'})).status,404)
  assert.equal((await exceptional(n.id,'reassign',{counterId:target.id,reason:'Staff transfer test'},staffToken)).status,403)
  assert.equal((await exceptional(n.id,'reassign',{counterId:target.id,reason:'QA transfer'})).body.data.counterId,target.id)
  assert.equal(await db.notificationJob.count({where:{tokenId:n.id,eventType:'COUNTER_REASSIGNED'}}),2)
  assert.equal((await request(`/queue/${n.trackingReference}`)).body.data.counterName,'QA transfer target')
  assert.equal((await request(`/tokens/${n.id}/start`,'POST',{},staffToken)).status,403)
  await request(`/tokens/${n.id}/start`,'POST',{},admin);await request(`/tokens/${n.id}/complete`,'POST',{},admin)
  const feedbackPath=`/tokens/${n.id}/feedback`, feedback={trackingReference:n.trackingReference,rating:4}
  assert.equal((await request(feedbackPath,'POST',{...feedback,trackingReference:'INVALID-REF'})).status,409)
  assert.equal((await request(feedbackPath,'POST',{...feedback,rating:6})).status,400)
  const votes=await Promise.all([request(feedbackPath,'POST',feedback),request(feedbackPath,'POST',feedback)])
  assert.deepEqual(votes.map(r=>r.status).sort(),[200,409])
  assert.equal((await request(`/queue/${n.trackingReference}`)).body.data.feedbackSubmitted,true)
  const ratings=(await request('/admin/metrics','GET',undefined,admin)).body.data.satisfaction
  assert.equal(ratings.responses,1);assert.equal(ratings.average,4)
  check('Completed-token feedback, concurrent duplicate protection and private aggregate reporting')
  const make=async()=>{const r=await request('/tokens','POST',{officeId:office.id,serviceId:service.id,citizenName:'QA future',idempotencyKey:crypto.randomUUID()});assert.equal(r.status,201);return r.body.data}
  const a=await make();await make();const c=await make()
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata'}).format(new Date());const future=new Date(new Date(today+'T00:00:00Z').getTime()+86400000).toISOString().slice(0,10)
  assert.equal((await request(`/tokens/${a.id}/reschedule`,'POST',{trackingReference:a.trackingReference,bookingDate:future})).status,200)
  assert.equal((await request(`/queue/${a.trackingReference}`)).body.data.scheduled,true)
  assert.equal((await exceptional(c.id,'priority',{priority:true,reason:'QA approved priority'})).status,200)
  assert.equal((await request(`/queue/${c.trackingReference}`)).body.data.position,1)
  assert.equal((await request('/queue/next','POST',{},staffToken)).body.data.id,c.id)
  await manage('staff-status',{id:staff.id,active:false},409)
  await request(`/tokens/${c.id}/skip`,'POST',{},staffToken)
  await manage('staff-status',{id:staff.id,active:false})
  assert.equal((await request('/queue','GET',undefined,staffToken)).status,403)
  await manage('staff-status',{id:staff.id,active:true})
  assert.equal((await request('/queue','GET',undefined,staffToken)).status,401)
  await manage('counter-update',{id:target.id,name:'QA closed counter',status:'INACTIVE'})
  // Independent service and queue fixtures, never the existing application schema.
  const loadService=await manage('service',{departmentId:department.id,name:'QA contention service',averageDurationMinutes:10,dailyTokenLimit:4})
  const payload=()=>({officeId:office.id,serviceId:loadService.id,citizenName:'Synthetic contention QA',idempotencyKey:crypto.randomUUID()})
  const retry=async data=>{for(let attempt=0;attempt<6;attempt++){const r=await request('/tokens','POST',data);if(r.status!==409||!['CONCURRENT_RETRY','DUPLICATE'].includes(r.body.error?.code))return r;await new Promise(resolve=>setTimeout(resolve,40*(attempt+1)))}throw new Error('Booking contention did not resolve')}
  const same=payload();const repeated=await Promise.all([retry(same),retry(same)])
  assert.deepEqual(repeated.map(r=>r.status).sort(),[200,201]);assert.equal(repeated[0].body.data.id,repeated[1].body.data.id)
  const parallel=await Promise.all([retry(payload()),retry(payload()),retry(payload())]);assert.ok(parallel.every(r=>r.status===201))
  const persisted=await db.token.findMany({where:{serviceId:loadService.id}});assert.equal(persisted.length,4);assert.equal(new Set(persisted.map(t=>t.trackingReference)).size,4);assert.equal(new Set(persisted.map(t=>t.sequence)).size,4)
  assert.equal((await retry(payload())).body.error.code,'DAILY_LIMIT_REACHED')
  const activeCounter=await manage('counter',{name:'QA contention counter'})
  const calls=await Promise.all([request('/queue/next','POST',{counterId:activeCounter.id},admin),request('/queue/next','POST',{counterId:activeCounter.id},admin)])
  assert.deepEqual(calls.map(r=>r.status).sort(),[200,409]);assert.equal(await db.token.count({where:{counterId:activeCounter.id,status:{in:['CALLED','IN_PROGRESS']}}}),1)
  check('Concurrent idempotent bookings, distinct references/sequences, daily capacity and one active token per counter')
  const times=[]
  for(let i=0;i<20;i++){const started=performance.now();const response=await request('/health');assert.equal(response.status,200);times.push(performance.now()-started)}
  times.sort((a,b)=>a-b);console.log('Local isolated PostgreSQL health latency (20 requests): p95='+Math.round(times[18])+'ms, max='+Math.round(times[19])+'ms');assert.ok(times[19]<2000,'Local health request exceeded 2 seconds')
  await manage('department-update',{id:department.id,name:'QA renamed department',active:false})
  assert.equal((await request(`/offices/${office.id}/services`)).body.data.length,0)
  check('Priority ordering, date rescheduling, counter transfer notification, cross-office restrictions and account lifecycle')
  console.log('All isolated PostgreSQL integration checks passed.')
} catch(e) { console.error('FAIL:',e.message); process.exitCode=1 }
finally {
  if(server && server.exitCode===null && server.signalCode===null){ const done=once(server,'exit');server.kill();await Promise.race([done,new Promise(r=>setTimeout(r,3000))]) }
  if(db) await db.$disconnect()
  if(created){try{await control.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);console.log('Temporary QA schema removed. Existing data untouched.')}catch(e){console.error('QA schema cleanup failed:',schema);process.exitCode=1}}
  await control.$disconnect()
}
