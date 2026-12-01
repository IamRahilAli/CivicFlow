import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import bcrypt from 'bcryptjs'
import { notificationRows, queueNotifications, queueApproaching } from './notifications.js'
import { estimateQueue, summarizeTokens, serviceIsOpen, queueOrder, compareQueue, rescheduleDate } from './queue-insights.js'
import { PrismaClient, TokenStatus, CounterStatus } from '@prisma/client'

const now = () => new Date()
const dateKey = (timeZone = 'Asia/Kolkata') => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date())
const dueDate = async (tx,officeId) => new Date(`${dateKey((await tx.office.findUnique({where:{id:officeId},select:{timezone:true}}))?.timezone)}T00:00:00.000Z`)
const publicToken = () => `CF-${crypto.randomBytes(16).toString('hex').toUpperCase()}`
const safeToken = token => {
  if (!token) return token
  const { citizenName, citizenEmail, citizenPhone, notificationConsentAt, satisfactionRating, ratedAt, ...result } = token
  return result
}

export class PrismaRepository {
  constructor(prisma = new PrismaClient()) { this.prisma = prisma }
  async close() { await this.prisma.$disconnect() }
  async health() { await this.prisma.$queryRaw`SELECT 1`; return 'postgresql' }
  async findUser(email) { return this.prisma.user.findFirst({ where: { email: email.toLowerCase(), active: true } }) }
  async currentUser(id) { return this.prisma.user.findFirst({ where: { id, active: true } }) }
  async counters(officeId, counterId) { return this.prisma.counter.findMany({ where: { officeId, ...(counterId ? { id: counterId } : {}) }, select: { id: true, name: true, status: true }, orderBy: { name: 'asc' } }) }
  async management(officeId) {
    const [office, departments, counters, staff] = await Promise.all([
      this.prisma.office.findUnique({ where: { id: officeId }, select: { id: true, name: true, address: true, timezone: true } }),
      this.prisma.department.findMany({ where: { officeId }, include: { services: {include:{schedules:true}} }, orderBy: { name: 'asc' } }),
      this.counters(officeId),
      this.prisma.user.findMany({ where: { officeId, role: 'STAFF' }, select: { id: true, name: true, email: true, active: true, counterId: true }, orderBy: { name: 'asc' } })
    ])
    return { office, departments, counters, staff }
  }
  async manage(officeId, actorId, operation, input) {
    return this.prisma.$transaction(async tx => {
      let record
      const missing = () => { throw Object.assign(new Error('NOT_FOUND'), { status: 404 }) }
      if (operation === 'department-update') {
        if(!await tx.department.findFirst({where:{id:input.id,officeId}}))missing()
        record=await tx.department.update({where:{id:input.id},data:{name:input.name,active:input.active}})
      } else if(operation==='counter-update') {
        const previous=await tx.counter.findFirst({where:{id:input.id,officeId}})
        if(!previous)missing()
        if(input.status==='INACTIVE'&&(await tx.token.findFirst({where:{counterId:input.id,status:{in:['CALLED','IN_PROGRESS']}}})||await tx.user.findFirst({where:{counterId:input.id,active:true}})))throw Object.assign(new Error('COUNTER_BUSY'),{status:409})
        record=await tx.counter.update({where:{id:input.id},data:{name:input.name,status:input.status}})
        if(previous.status==='ACTIVE'&&input.status!=='ACTIVE'&&!await tx.counter.count({where:{officeId,status:'ACTIVE'}})) {
          const tokens=await tx.token.findMany({where:{officeId,status:'WAITING',bookingDate:{lte:await dueDate(tx,officeId)},notificationConsentAt:{not:null}}})
          const rows=tokens.flatMap(token=>notificationRows(token,'QUEUE_DELAY'))
          if(rows.length)await tx.notificationJob.createMany({data:rows,skipDuplicates:true})
        }
        if(input.status==='ACTIVE'&&previous.status!=='ACTIVE')await queueApproaching(tx,officeId)
      } else if(operation==='staff-status') {
        const user=await tx.user.findFirst({where:{id:input.id,officeId,role:'STAFF'}});if(!user)missing()
        if(!input.active&&user.counterId&&await tx.token.findFirst({where:{counterId:user.counterId,status:{in:['CALLED','IN_PROGRESS']}}}))throw Object.assign(new Error('COUNTER_BUSY'),{status:409})
        record=await tx.user.update({where:{id:input.id},data:{active:input.active,sessionVersion:{increment:1},...(!input.active?{counterId:null}:{})},select:{id:true}})
      } else if (operation === 'department') record = await tx.department.create({ data: { officeId, name: input.name } })
      else if (operation === 'counter') record = await tx.counter.create({ data: { officeId, name: input.name } })
      else if (operation === 'service') {
        if (!await tx.department.findFirst({ where: { id: input.departmentId, officeId } })) missing()
        record = await tx.service.create({ data: input })
      } else if (operation === 'service-update') {
        if (!await tx.service.findFirst({ where: { id: input.id, department: { officeId } } })) missing()
        const { id, ...data } = input
        record = await tx.service.update({ where: { id }, data })
      } else if (operation === 'schedule' || operation === 'schedule-remove') {
        if (!await tx.service.findFirst({where:{id:input.serviceId,department:{officeId}}})) missing()
        const key={serviceId:input.serviceId,weekday:input.weekday}
        if(operation==='schedule') record=await tx.serviceSchedule.upsert({where:{serviceId_weekday:key},create:input,update:{opensAt:input.opensAt,closesAt:input.closesAt}})
        else {record=await tx.serviceSchedule.findUnique({where:{serviceId_weekday:key}});if(!record)missing();await tx.serviceSchedule.delete({where:{id:record.id}})}
      } else if (operation === 'assign' || operation === 'staff') {
        if (input.counterId && !await tx.counter.findFirst({ where: { id: input.counterId, officeId, status: { not: 'INACTIVE' } } })) missing()
        if (input.counterId && await tx.user.findFirst({ where: { officeId, role: 'STAFF', active: true, counterId: input.counterId, ...(input.id ? { id: { not: input.id } } : {}) } })) throw Object.assign(new Error('COUNTER_ASSIGNED'), { status: 409 })
        if (operation === 'assign') {
          const user = await tx.user.findFirst({ where: { id: input.id, officeId, role: 'STAFF' } })
          if (!user) missing()
          if (!user.active && input.counterId) throw Object.assign(new Error('INACTIVE_STAFF'),{status:409})
          if (user.counterId !== input.counterId && user.counterId && await tx.token.findFirst({ where: { counterId: user.counterId, status: { in: ['CALLED', 'IN_PROGRESS'] } } })) throw Object.assign(new Error('COUNTER_BUSY'), { status: 409 })
          record = await tx.user.update({ where: { id: input.id }, data: { counterId: input.counterId }, select: { id: true } })
        } else {
          record = await tx.user.create({ data: { officeId, role: 'STAFF', name: input.name, email: input.email.toLowerCase(), passwordHash: await bcrypt.hash(input.password, 12), counterId: input.counterId }, select: { id: true } })
        }
      }
      await tx.auditLog.create({ data: { officeId, actorId, action: `MANAGEMENT_${operation.toUpperCase()}`, entityType: operation, entityId: record.id } })
      return { id: record.id }
    }, { isolationLevel: 'Serializable' })
  }
  async offices() { return this.prisma.office.findMany({ where: { active: true }, orderBy: { name: 'asc' } }) }
  async services(officeId) { return this.prisma.service.findMany({ where: { active: true, department: { officeId, active: true, office: { active: true } } }, include:{schedules:true,department:{select:{name:true,office:{select:{timezone:true}}}}}, orderBy: { name: 'asc' } }) }
  async book({ officeId, serviceId, citizenName, idempotencyKey, citizenEmail, citizenPhone, notificationConsent }) {
    return this.prisma.$transaction(async tx => {
      const existing = await tx.idempotencyKey.findUnique({ where: { key: idempotencyKey }, include: { token: true } })
      if (existing) return { token: safeToken(existing.token), replayed: true }
      const service = await tx.service.findFirst({ where: { id: serviceId, active: true, department: { officeId, active: true, office: { active: true } } },include:{schedules:true,department:{include:{office:true}}} })
      if (!service) throw Object.assign(new Error('SERVICE_UNAVAILABLE'), { status: 409 })
      const timezone=service.department.office.timezone
      if (!serviceIsOpen(service.schedules,timezone)) throw Object.assign(new Error('SERVICE_CLOSED'),{status:409})
      if (notificationConsent) {
        const since=new Date(Date.now()-86400000)
        const contacts=[...(citizenEmail?[{citizenEmail}]:[]),...(citizenPhone?[{citizenPhone}]:[])]
        if (contacts.length && await tx.token.count({where:{createdAt:{gte:since},OR:contacts}})>=3) throw Object.assign(new Error('CONTACT_LIMIT'),{status:429})
      }
      const bookingDate = new Date(`${dateKey(timezone)}T00:00:00.000Z`)
      const sequence = await tx.dailySequence.upsert({
        where: { officeId_serviceId_bookingDate: { officeId, serviceId, bookingDate } },
        create: { officeId, serviceId, bookingDate, nextValue: 2 },
        update: { nextValue: { increment: 1 } }
      })
      const sequenceNumber = sequence.nextValue - 1
      if (sequenceNumber > service.dailyTokenLimit) throw Object.assign(new Error('DAILY_LIMIT_REACHED'), { status: 409 })
      const [work,capacity] = await Promise.all([
        tx.token.findMany({where:{officeId,bookingDate:{lte:bookingDate},status:{in:['WAITING','CALLED','IN_PROGRESS']}},select:{service:{select:{averageDurationMinutes:true}},startedAt:true}}),
        tx.counter.count({where:{officeId,status:'ACTIVE'}})
      ])
      const estimate=estimateQueue(work.map(t=>({duration:Math.max(0,t.service.averageDurationMinutes-(t.startedAt?(Date.now()-t.startedAt.getTime())/60000:0))})),[],capacity)
      const token = await tx.token.create({
        data: {
          trackingReference: publicToken(), officeId, serviceId, bookingDate, sequence: sequenceNumber,
          citizenName, citizenEmail: notificationConsent ? citizenEmail : null, citizenPhone: notificationConsent ? citizenPhone : null, notificationConsentAt: notificationConsent ? now() : null, estimatedWaitMinutes: estimate ?? 0,
          estimateAt: now(), events: { create: { eventType: 'TOKEN_BOOKED', newStatus: TokenStatus.WAITING } }
        }
      })
      await queueNotifications(tx, token, 'BOOKING_CONFIRMATION')
      await queueApproaching(tx, officeId)
      await tx.idempotencyKey.create({ data: { key: idempotencyKey, tokenId: token.id } })
      return { token: {...safeToken(token),estimatedWaitMinutes:estimate}, replayed: false }
    }, { isolationLevel: 'Serializable', maxWait: 5000, timeout: 10000 })
  }
  async track(reference) {
    const token = await this.prisma.token.findUnique({ where: { trackingReference: reference }, include: { counter: { select: { name: true } }, service: { select: { name: true, averageDurationMinutes: true } } } })
    if (!token) return null
    const { service, counter, ...details } = token
    let position = null, estimatedWaitMinutes = 0
    const today=await dueDate(this.prisma,token.officeId)
    const scheduled=token.status===TokenStatus.WAITING&&token.bookingDate>today
    if (scheduled) estimatedWaitMinutes=null
    if (token.status === TokenStatus.WAITING && !scheduled) {
      const [ahead, serving, capacity] = await Promise.all([
        this.prisma.token.findMany({where:{officeId:token.officeId,status:TokenStatus.WAITING,bookingDate:{lte:today}}, select:{id:true,priority:true,bookingDate:true,createdAt:true,service:{select:{averageDurationMinutes:true}}}}),
        this.prisma.token.findMany({where:{officeId:token.officeId,status:{in:[TokenStatus.CALLED,TokenStatus.IN_PROGRESS]}},select:{service:{select:{averageDurationMinutes:true}},startedAt:true}}),
        this.prisma.counter.count({where:{officeId:token.officeId,status:CounterStatus.ACTIVE}})
      ])
      const preceding=ahead.filter(t=>compareQueue(t,token)<0)
      position = preceding.length + 1
      estimatedWaitMinutes = estimateQueue(preceding.map(t=>({duration:t.service.averageDurationMinutes})), serving.map(t=>({duration:Math.max(0,t.service.averageDurationMinutes-(t.startedAt?(Date.now()-t.startedAt.getTime())/60000:0))})), capacity)
    }
    return { ...safeToken(details), feedbackSubmitted:token.satisfactionRating != null, serviceName:service.name, scheduled, counterName:counter?.name ?? null, position, estimatedWaitMinutes, estimateAt:now() }
  }
  async activeQueue(officeId) {
    const today=await dueDate(this.prisma,officeId)
    const [tokens,capacity]=await Promise.all([this.prisma.token.findMany({where:{officeId,bookingDate:{lte:today},status:{in:['WAITING','CALLED','IN_PROGRESS']}},include:{service:{select:{averageDurationMinutes:true}}},orderBy:queueOrder}),this.prisma.counter.count({where:{officeId,status:'ACTIVE'}})])
    let work=tokens.filter(t=>t.status!=='WAITING').reduce((sum,t)=>sum+Math.max(0,t.service.averageDurationMinutes-(t.startedAt?(Date.now()-t.startedAt.getTime())/60000:0)),0)
    return tokens.map(({service,...t})=>{const estimate=t.status==='WAITING'?(capacity?Math.ceil(work/capacity):null):0;if(t.status==='WAITING')work+=service.averageDurationMinutes;return {...safeToken(t),estimatedWaitMinutes:estimate}})
  }
  async callNext({ officeId, counterId, actorId }) {
    return this.prisma.$transaction(async tx => {
      const counter = await tx.counter.findFirst({ where: { id: counterId, officeId, status: { not: CounterStatus.INACTIVE } } })
      if (!counter) throw Object.assign(new Error('COUNTER_NOT_FOUND'), { status: 404 })
      if (counter.status === CounterStatus.PAUSED) throw Object.assign(new Error('COUNTER_PAUSED'), { status: 409 })
      const busy = await tx.token.findFirst({ where: { counterId, status: { in: [TokenStatus.CALLED, TokenStatus.IN_PROGRESS] } } })
      if (busy) throw Object.assign(new Error('COUNTER_BUSY'), { status: 409 })
      const next = await tx.token.findFirst({ where: { officeId, status: TokenStatus.WAITING, bookingDate:{lte:await dueDate(tx,officeId)} }, orderBy: queueOrder })
      if (!next) throw Object.assign(new Error('QUEUE_EMPTY'), { status: 404 })
      const updated = await tx.token.updateMany({ where: { id: next.id, status: TokenStatus.WAITING }, data: { status: TokenStatus.CALLED, counterId, calledAt: now() } })
      if (updated.count !== 1) throw Object.assign(new Error('QUEUE_RETRY'), { status: 409 })
      await tx.queueEvent.create({ data: { tokenId: next.id, actorId, eventType: 'TOKEN_CALLED', previousStatus: TokenStatus.WAITING, newStatus: TokenStatus.CALLED, metadata: { counterId } } })
      await queueNotifications(tx, next, 'TOKEN_CALLED')
      await queueApproaching(tx, officeId)
      return safeToken({ ...next, status: TokenStatus.CALLED, counterId })
    }, { isolationLevel: 'Serializable', maxWait: 5000, timeout: 10000 })
  }
  async reschedule(tokenId,reference,value) {
    return this.prisma.$transaction(async tx=>{
      const t=await tx.token.findUnique({where:{id:tokenId},include:{office:true,service:{include:{schedules:true,department:true}}}})
      if(!t||t.trackingReference!==reference)throw Object.assign(new Error('INVALID_REFERENCE'),{status:403})
      if(t.status!=='WAITING')throw Object.assign(new Error('INVALID_TRANSITION'),{status:409})
      if(!t.office.active||!t.service.active||!t.service.department.active)throw Object.assign(new Error('SERVICE_UNAVAILABLE'),{status:409})
      const bookingDate=rescheduleDate(value,dateKey(t.office.timezone),t.service.schedules)
      if(+bookingDate===+t.bookingDate){const {office,service,...details}=t;return safeToken(details)}
      const seq=await tx.dailySequence.upsert({where:{officeId_serviceId_bookingDate:{officeId:t.officeId,serviceId:t.serviceId,bookingDate}},create:{officeId:t.officeId,serviceId:t.serviceId,bookingDate,nextValue:2},update:{nextValue:{increment:1}}})
      if(seq.nextValue-1>t.service.dailyTokenLimit)throw Object.assign(new Error('DAILY_LIMIT_REACHED'),{status:409})
      const updated=await tx.token.update({where:{id:tokenId},data:{bookingDate,sequence:seq.nextValue-1,priority:false,estimatedWaitMinutes:0,estimateAt:now()}})
      const event=await tx.queueEvent.create({data:{tokenId,eventType:'TOKEN_RESCHEDULED',previousStatus:'WAITING',newStatus:'WAITING',metadata:{bookingDate:value}}})
      await queueNotifications(tx,updated,'TOKEN_RESCHEDULED',event.id)
      await queueApproaching(tx,t.officeId)
      return safeToken(updated)
    },{isolationLevel:'Serializable'})
  }
  async exceptional(tokenId,officeId,actorId,operation,input) {
    return this.prisma.$transaction(async tx=>{
      const t=await tx.token.findFirst({where:{id:tokenId,officeId}})
      if(!t)throw Object.assign(new Error('NOT_FOUND'),{status:404})
      let data,eventType
      if(operation==='priority') {
        if(t.status!=='WAITING')throw Object.assign(new Error('INVALID_TRANSITION'),{status:409})
        data={priority:input.priority};eventType='TOKEN_PRIORITY_CHANGED'
      }else {
        if(t.status!=='CALLED'||t.counterId===input.counterId)throw Object.assign(new Error('INVALID_TRANSITION'),{status:409})
        if(!await tx.counter.findFirst({where:{id:input.counterId,officeId,status:'ACTIVE'}}))throw Object.assign(new Error('COUNTER_NOT_FOUND'),{status:404})
        if(await tx.token.findFirst({where:{counterId:input.counterId,status:{in:['CALLED','IN_PROGRESS']}}}))throw Object.assign(new Error('COUNTER_BUSY'),{status:409})
        data={counterId:input.counterId};eventType='COUNTER_REASSIGNED'
      }
      const updated=await tx.token.update({where:{id:tokenId},data})
      const event=await tx.queueEvent.create({data:{tokenId,actorId,eventType,previousStatus:t.status,newStatus:t.status,reason:input.reason,metadata:data}})
      if(operation==='reassign')await queueNotifications(tx,updated,eventType,event.id)
      else await queueApproaching(tx,officeId)
      return safeToken(updated)
    },{isolationLevel:'Serializable'})
  }
  async transition({ tokenId, from, to, actorId, actorOfficeId, actorCounterId, action, reason, trackingReference }) {
    return this.prisma.$transaction(async tx => {
      const token = await tx.token.findUnique({ where: { id: tokenId } })
      if (!token) throw Object.assign(new Error('NOT_FOUND'), { status: 404 })
      if (actorId && (token.officeId !== actorOfficeId || (actorCounterId && token.counterId !== actorCounterId))) throw Object.assign(new Error('FORBIDDEN'), { status: 403 })
      if (!actorId && (to !== TokenStatus.CANCELLED || !trackingReference || token.trackingReference !== trackingReference)) throw Object.assign(new Error('INVALID_REFERENCE'), { status: 403 })
      if (!from.includes(token.status)) throw Object.assign(new Error('INVALID_TRANSITION'), { status: 409, current: token.status })
      const field = to === TokenStatus.CALLED ? { calledAt: now() } : to === TokenStatus.IN_PROGRESS ? { startedAt: now() } : to === TokenStatus.COMPLETED ? { completedAt: now() } : to === TokenStatus.CANCELLED ? { cancelledAt: now() } : {}
      const updated = await tx.token.updateMany({ where: { id: tokenId, status: { in: from } }, data: { status: to, ...field, skippedReason: reason } })
      if (updated.count !== 1) throw Object.assign(new Error('INVALID_TRANSITION'), { status: 409 })
      await tx.queueEvent.create({ data: { tokenId, actorId, eventType: action, previousStatus: token.status, newStatus: to, reason } })
      if (['CANCELLED','SKIPPED','COMPLETED'].includes(to)) {
        await queueNotifications(tx, token, action)
        await queueApproaching(tx, token.officeId)
      }
      return safeToken({ ...token, status: to, ...field })
    }, { isolationLevel: 'Serializable' })
  }
  async setCounter(counterId, officeId, paused, actorId, allowedCounterId) {
    if (allowedCounterId && allowedCounterId !== counterId) throw Object.assign(new Error('FORBIDDEN'), { status: 403 })
    return this.prisma.$transaction(async tx => {
      const counter = await tx.counter.findFirst({ where: { id: counterId, officeId, status: { not: CounterStatus.INACTIVE } } })
      if (!counter) throw Object.assign(new Error('NOT_FOUND'), { status: 404 })
      const updated = await tx.counter.update({ where: { id: counterId }, data: { status: paused ? CounterStatus.PAUSED : CounterStatus.ACTIVE } })
      await tx.auditLog.create({ data: { actorId, officeId, action: paused ? 'COUNTER_PAUSED' : 'COUNTER_RESUMED', entityType: 'Counter', entityId: counterId } })
      if (paused && counter.status !== 'PAUSED' && !await tx.counter.count({where:{officeId,status:'ACTIVE'}})) {
        const tokens=await tx.token.findMany({where:{officeId,status:'WAITING',bookingDate:{lte:await dueDate(tx,officeId)},notificationConsentAt:{not:null}}})
        const rows=tokens.flatMap(token=>notificationRows(token,'QUEUE_DELAY'))
        if(rows.length) await tx.notificationJob.createMany({data:rows,skipDuplicates:true})
      }
      if (!paused) await queueApproaching(tx,officeId)
      return { ...updated, paused }
    }, {isolationLevel:'Serializable'})
  }
  async feedback(id, reference, rating) {
    const result=await this.prisma.token.updateMany({where:{id,trackingReference:reference,status:'COMPLETED',satisfactionRating:null},data:{satisfactionRating:rating,ratedAt:now()}})
    if(result.count!==1)throw Object.assign(new Error('FEEDBACK_UNAVAILABLE'),{status:409})
    return {submitted:true}
  }
  async metrics(officeId) {
    const [tokens,counters,office] = await Promise.all([
      this.prisma.token.findMany({where:{officeId},select:{status:true,createdAt:true,calledAt:true,completedAt:true,counterId:true,bookingDate:true,satisfactionRating:true}}),
      this.counters(officeId),this.prisma.office.findUnique({where:{id:officeId},select:{timezone:true}})
    ])
    return summarizeTokens(tokens,counters,office?.timezone)
  }
  async notifications(officeId) { return this.prisma.notificationJob.findMany({ where: { token: { officeId } }, orderBy: { createdAt: 'desc' }, take: 100 }) }
  async audit(officeId) {
    const [logs, events] = await Promise.all([
      this.prisma.auditLog.findMany({ where: { officeId }, select: { id: true, action: true, entityType: true, entityId: true, createdAt: true, actor: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take: 100 }),
      this.prisma.queueEvent.findMany({ where: { token: { officeId } }, select: { id: true, eventType: true, tokenId: true, createdAt: true, actor: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take: 100 })
    ])
    return [...logs, ...events.map(e => ({ id: e.id, action: e.eventType, entityType: 'Token', entityId: e.tokenId, createdAt: e.createdAt, actor: e.actor }))].sort((a,b) => b.createdAt - a.createdAt).slice(0,100)
  }
}

export class FileRepository {
  constructor(file) {
    this.file = file
    if (fs.existsSync(file)) this.db = JSON.parse(fs.readFileSync(file, 'utf8'))
    else {
      this.db = { offices: [{ id: 'office-central', name: 'Central District Office', address: '14 Civic Plaza', timezone: 'Asia/Kolkata', active: true }], services: [{ id: 'service-income', officeId: 'office-central', name: 'Income Certificate', averageDurationMinutes: 15, dailyTokenLimit: 80, active: true }], counters: [{ id: 'counter-03', officeId: 'office-central', name: 'Counter 03', paused: false, active: true }], users: [{ id: 'user-admin', name: 'Ananya Singh', email: 'admin@civicflow.test', passwordHash: bcrypt.hashSync('Admin123!', 10), role: 'ADMIN', officeId: 'office-central' }, { id: 'user-staff', name: 'Ravi Kumar', email: 'staff@civicflow.test', passwordHash: bcrypt.hashSync('Staff123!', 10), role: 'STAFF', officeId: 'office-central', counterId: 'counter-03' }], tokens: [], notificationJobs: [], audit: [], idempotency: {} }
      this.save()
    }
  }
  save() { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file, JSON.stringify(this.db, null, 2)) }
  async close() {}
  async health() { return 'file-backed-demo' }
  async findUser(email) { return this.db.users.find(user => user.email === email.toLowerCase() && user.active !== false) }
  async currentUser(id) { return this.db.users.find(u => u.id === id && u.active !== false) }
  async counters(officeId, counterId) { return this.db.counters.filter(c => c.officeId === officeId && (!counterId || c.id === counterId)).map(c => ({ id: c.id, name: c.name, status: !c.active ? 'INACTIVE' : c.paused ? 'PAUSED' : 'ACTIVE' })) }
  async management() { throw Object.assign(new Error('POSTGRES_REQUIRED'), { status: 501 }) }
  async manage() { throw Object.assign(new Error('POSTGRES_REQUIRED'), { status: 501 }) }
  async offices() { return this.db.offices.filter(item => item.active) }
  async services(officeId) { return this.db.services.filter(item => item.officeId === officeId && item.active) }
  async book({ officeId, serviceId, citizenName, idempotencyKey, citizenEmail, citizenPhone, notificationConsent }) {
    if (Object.hasOwn(this.db.idempotency, idempotencyKey)) return { token: safeToken(this.db.idempotency[idempotencyKey]), replayed: true }
    const service = this.db.services.find(item => item.id === serviceId && item.officeId === officeId && item.active)
    if (!service) throw Object.assign(new Error('SERVICE_UNAVAILABLE'), { status: 409 })
    const today = dateKey(), tokens = this.db.tokens.filter(item => item.serviceId === serviceId && item.bookingDate === today)
    if (Math.max(0,...tokens.map(t=>t.sequence)) >= service.dailyTokenLimit) throw Object.assign(new Error('DAILY_LIMIT_REACHED'), { status: 409 })
    const token = { id: crypto.randomUUID(), trackingReference: publicToken(), priority:false, sequence: Math.max(0,...this.db.tokens.filter(t=>t.serviceId===serviceId&&t.bookingDate===today).map(t=>t.sequence))+1, bookingDate: today, officeId, serviceId, citizenName, citizenEmail:notificationConsent?citizenEmail:null,citizenPhone:notificationConsent?citizenPhone:null,notificationConsentAt:notificationConsent?now().toISOString():null, status: 'WAITING', createdAt: now().toISOString(), estimatedWaitMinutes: tokens.filter(item => item.status === 'WAITING').length * service.averageDurationMinutes }
    this.db.tokens.push(token); Object.defineProperty(this.db.idempotency,idempotencyKey,{value:token,enumerable:true,writable:true,configurable:true}); this.db.notificationJobs.push(...notificationRows(token,'BOOKING_CONFIRMATION').map(row=>({...row,id:crypto.randomUUID(),status:'PENDING',attemptCount:0,createdAt:now()})));  this.save()
    return { token: safeToken(token), replayed: false }
  }
  async track(reference) {
    const token=this.db.tokens.find(t=>t.trackingReference===reference); if(!token)return null
    const service=this.db.services.find(s=>s.id===token.serviceId), counter=this.db.counters.find(c=>c.id===token.counterId)
    const scheduled=token.status==='WAITING'&&token.bookingDate>dateKey()
    const waiting=this.db.tokens.filter(t=>t.officeId===token.officeId&&t.status==='WAITING'&&t.bookingDate<=dateKey())
    const ahead=waiting.filter(t=>compareQueue(t,token)<0)
    const serving=this.db.tokens.filter(t=>t.officeId===token.officeId&&['CALLED','IN_PROGRESS'].includes(t.status))
    const duration=t=>({duration:this.db.services.find(s=>s.id===t.serviceId)?.averageDurationMinutes||15})
    const capacity=this.db.counters.filter(c=>c.officeId===token.officeId&&c.active&&!c.paused).length
    return {...safeToken(token),feedbackSubmitted:token.satisfactionRating != null,serviceName:service?.name,scheduled,counterName:counter?.name??null,position:token.status==='WAITING'&&!scheduled?ahead.length+1:null,estimatedWaitMinutes:scheduled?null:token.status==='WAITING'?estimateQueue(ahead.map(duration),serving.map(duration),capacity):0,estimateAt:now()}
  }
  async activeQueue(officeId) { return this.db.tokens.filter(item => item.officeId === officeId && item.bookingDate<=dateKey() && ['WAITING', 'CALLED', 'IN_PROGRESS'].includes(item.status)).sort(compareQueue).map(safeToken) }
  async callNext({ officeId, counterId }) { const counter = this.db.counters.find(item => item.id === counterId && item.officeId === officeId && item.active); if (!counter) throw Object.assign(new Error('COUNTER_NOT_FOUND'), { status: 404 }); if (counter.paused) throw Object.assign(new Error('COUNTER_PAUSED'), { status: 409 }); const busy = this.db.tokens.find(item => item.counterId === counterId && ['CALLED', 'IN_PROGRESS'].includes(item.status)); if (busy) throw Object.assign(new Error('COUNTER_BUSY'), { status: 409 }); const token = this.db.tokens.filter(item => item.officeId === officeId && item.status === 'WAITING'&&item.bookingDate<=dateKey()).sort(compareQueue)[0]; if (!token) throw Object.assign(new Error('QUEUE_EMPTY'), { status: 404 }); token.status = 'CALLED'; token.counterId = counterId; token.calledAt = now().toISOString(); this.save(); return safeToken(token) }
  async reschedule(id,reference,value) {const t=this.db.tokens.find(t=>t.id===id);if(!t||t.trackingReference!==reference)throw Object.assign(new Error('INVALID_REFERENCE'),{status:403});if(t.status!=='WAITING')throw Object.assign(new Error('INVALID_TRANSITION'),{status:409});rescheduleDate(value,dateKey());if(t.bookingDate===value)return safeToken(t);const service=this.db.services.find(s=>s.id===t.serviceId);const seq=Math.max(0,...this.db.tokens.filter(t2=>t2.serviceId===t.serviceId&&t2.bookingDate===value).map(t2=>t2.sequence))+1;if(seq>service.dailyTokenLimit)throw Object.assign(new Error('DAILY_LIMIT_REACHED'),{status:409});Object.assign(t,{bookingDate:value,sequence:seq,priority:false});this.save();return safeToken(t)}
  async exceptional(id,officeId,actorId,operation,input){const t=this.db.tokens.find(t=>t.id===id&&t.officeId===officeId);if(!t)throw Object.assign(new Error('NOT_FOUND'),{status:404});if(operation!=='priority')throw Object.assign(new Error('POSTGRES_REQUIRED'),{status:501});if(t.status!=='WAITING')throw Object.assign(new Error('INVALID_TRANSITION'),{status:409});t.priority=input.priority;this.save();return safeToken(t)}
  async transition({ tokenId, from, to, actorId, actorOfficeId, actorCounterId, reason, trackingReference }) { const token = this.db.tokens.find(item => item.id === tokenId); if (!token) throw Object.assign(new Error('NOT_FOUND'), { status: 404 }); if (actorId && (token.officeId !== actorOfficeId || (actorCounterId && token.counterId !== actorCounterId))) throw Object.assign(new Error('FORBIDDEN'), { status: 403 }); if (!actorId && (to !== 'CANCELLED' || !trackingReference || token.trackingReference !== trackingReference)) throw Object.assign(new Error('INVALID_REFERENCE'), { status: 403 }); if (!from.includes(token.status)) throw Object.assign(new Error('INVALID_TRANSITION'), { status: 409, current: token.status }); token.status = to; if (to === 'CALLED') token.calledAt = now().toISOString(); if (to === 'IN_PROGRESS') token.startedAt = now().toISOString(); if (to === 'COMPLETED') token.completedAt = now().toISOString(); if (to === 'CANCELLED') token.cancelledAt = now().toISOString(); token.skippedReason = reason; this.save(); return safeToken(token) }
  async setCounter(counterId, officeId, paused, _actorId, allowedCounterId) { if (allowedCounterId && allowedCounterId !== counterId) throw Object.assign(new Error('FORBIDDEN'), { status: 403 }); const counter = this.db.counters.find(item => item.id === counterId && item.officeId === officeId); if (!counter) throw Object.assign(new Error('NOT_FOUND'), { status: 404 }); counter.paused = paused; this.save(); return counter }
  async feedback(id,reference,rating) {
    const token=this.db.tokens.find(t=>t.id===id&&t.trackingReference===reference&&t.status==='COMPLETED'&&t.satisfactionRating==null)
    if(!token)throw Object.assign(new Error('FEEDBACK_UNAVAILABLE'),{status:409})
    token.satisfactionRating=rating;token.ratedAt=now().toISOString();this.save();return {submitted:true}
  }
  async metrics(officeId) { return summarizeTokens(this.db.tokens.filter(t=>t.officeId===officeId),await this.counters(officeId),this.db.offices.find(o=>o.id===officeId)?.timezone) }
  async notifications(officeId) { return this.db.notificationJobs.filter(n => this.db.tokens.some(t => t.id === n.tokenId && t.officeId === officeId)).slice(0, 100) }
  async audit(officeId) { return this.db.audit.filter(a => a.officeId === officeId).slice(0, 100) }
}
