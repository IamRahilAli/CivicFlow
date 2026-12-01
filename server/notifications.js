import crypto from 'node:crypto'

export const providerConfig = (env=process.env) => ({
  email: env.NOTIFICATIONS_ENABLED==='true' && Boolean(env.RESEND_API_KEY && env.NOTIFICATION_EMAIL_FROM),
  sms: env.NOTIFICATIONS_ENABLED==='true' && Boolean(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM)
})
export function notificationRows(token,eventType,eventId) {
  if(!token.notificationConsentAt) return []
  return [['EMAIL',token.citizenEmail],['SMS',token.citizenPhone]].filter(([,to])=>to).map(([channel])=>({tokenId:token.id,channel,eventType,dedupeKey:`${token.id}:${channel}:${eventType}${eventId?':'+eventId:''}`}))
}
export async function queueNotifications(tx,token,eventType,eventId) {
  const data=notificationRows(token,eventType,eventId)
  if(data.length) await tx.notificationJob.createMany({data,skipDuplicates:true})
}
export async function queueApproaching(tx,officeId) {
  if(!await tx.counter.count({where:{officeId,status:'ACTIVE'}})) return
  const office=await tx.office.findUnique({where:{id:officeId},select:{timezone:true}})
  const today=new Date(new Intl.DateTimeFormat('en-CA',{timeZone:office?.timezone||'Asia/Kolkata'}).format(new Date())+'T00:00:00.000Z')
  const tokens=await tx.token.findMany({where:{officeId,status:'WAITING',bookingDate:{lte:today}},orderBy:[{priority:'desc'},{bookingDate:'asc'},{createdAt:'asc'},{id:'asc'}],take:2})
  const data=tokens.flatMap(token=>notificationRows(token,'APPROACHING_TURN',today.toISOString().slice(0,10)))
  if(data.length) await tx.notificationJob.createMany({data,skipDuplicates:true})
}
const eventText={TOKEN_RESCHEDULED:'Your service date was changed. Check CivicFlow for your new date.',COUNTER_REASSIGNED:'Your assigned counter has changed.',BOOKING_CONFIRMATION:'Your booking is confirmed.',APPROACHING_TURN:'Your turn is approaching. Check CivicFlow for the latest queue position.',TOKEN_CALLED:'Your token has been called.',QUEUE_DELAY:'No counters are currently available. Check CivicFlow for updated waiting information.',TOKEN_CANCELLED:'Your booking was cancelled.',TOKEN_SKIPPED:'Your token was skipped. Contact the office for assistance.',SERVICE_COMPLETED:'Your service is marked complete.'}
export function messageFor(job) {
  const t=job.token
  const text=eventText[job.eventType]
  if(!text || !t.notificationConsentAt || !job.dedupeKey) return null
  if(['APPROACHING_TURN','QUEUE_DELAY','TOKEN_CALLED','COUNTER_REASSIGNED','TOKEN_RESCHEDULED'].includes(job.eventType)) {
    if(Date.now()-new Date(job.createdAt).getTime()>15*60*1000) return null
    if(['TOKEN_CALLED','COUNTER_REASSIGNED'].includes(job.eventType)?t.status!=='CALLED':t.status!=='WAITING') return null
  }
  if(['APPROACHING_TURN','QUEUE_DELAY'].includes(job.eventType)&&t.bookingDate&&new Date(t.bookingDate).toISOString().slice(0,10)>new Intl.DateTimeFormat('en-CA',{timeZone:t.office?.timezone||'Asia/Kolkata'}).format(new Date()))return null
  if(job.eventType==='BOOKING_CONFIRMATION' && t.status!=='WAITING') return null
  const to=job.channel==='EMAIL'?t.citizenEmail:t.citizenPhone
  if(!to) return null
  // Do not transmit the private tracking reference, name, or service details.
  return {to,subject:'CivicFlow booking update',text:`CivicFlow: ${text}${['TOKEN_CALLED','COUNTER_REASSIGNED'].includes(job.eventType)&&t.counter?.name?' Proceed to '+t.counter.name+'.':''} Use your saved reference in the portal.`}
}
export async function sendNotification(job,message,env=process.env,fetcher=fetch) {
  const email=job.channel==='EMAIL'
  let response
  try {
    response=email?await fetcher('https://api.resend.com/emails',{method:'POST',redirect:'error',headers:{Authorization:`Bearer ${env.RESEND_API_KEY}`,'Content-Type':'application/json','Idempotency-Key':job.id},body:JSON.stringify({from:env.NOTIFICATION_EMAIL_FROM,to:[message.to],subject:message.subject,text:message.text}),signal:AbortSignal.timeout(10000)}):await fetcher(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(env.TWILIO_ACCOUNT_SID)}/Messages.json`,{method:'POST',redirect:'error',headers:{Authorization:'Basic '+Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({From:env.TWILIO_FROM,To:message.to,Body:message.text}),signal:AbortSignal.timeout(10000)})
  } catch {return {ok:false,retry:email,error:'Provider response unavailable'}}
  if(!response.ok) return {ok:false,retry:response.status===429||(email&&response.status>=500),error:`Provider HTTP ${response.status}`}
  const result=await response.json().catch(()=>null)
  const id=email?result?.id:result?.sid
  return typeof id==='string'&&id.length<=200?{ok:true,id}:{ok:false,retry:email,error:'Provider acceptance uncertain'}
}
export async function processNotification(prisma,env=process.env,fetcher=fetch) {
  const enabled=providerConfig(env),channels=[...(enabled.email?['EMAIL']:[]),...(enabled.sms?['SMS']:[])]
  if(!channels.length) return false
  const now=new Date(), leaseId=crypto.randomUUID(), leaseUntil=new Date(+now+60000)
  // An expired SMS lease has an ambiguous send result; do not blindly retry it.
  await prisma.notificationJob.updateMany({where:{status:'PENDING',channel:'SMS',leaseUntil:{lt:now}},data:{status:'FAILED',lastError:'Previous SMS attempt uncertain',leaseId:null,leaseUntil:null}})
  await prisma.notificationJob.updateMany({where:{status:'PENDING',channel:{in:channels},OR:[{attemptCount:{gte:4}},{createdAt:{lt:new Date(+now-23*60*60*1000)}}],AND:[{OR:[{leaseUntil:null},{leaseUntil:{lt:now}}]}]},data:{status:'FAILED',lastError:'Retry limit or delivery window expired',leaseId:null,leaseUntil:null}})
  const where={status:'PENDING',channel:{in:channels},nextAttemptAt:{lte:now},OR:[{leaseUntil:null},{leaseUntil:{lt:now}}]}
  const job=await prisma.notificationJob.findFirst({where,orderBy:[{nextAttemptAt:'asc'},{createdAt:'asc'}]})
  if(!job)return false
  const claimed=await prisma.notificationJob.updateMany({where:{id:job.id,...where},data:{leaseId,leaseUntil,attemptCount:{increment:1}}})
  if(claimed.count!==1)return true
  const current=await prisma.notificationJob.findUnique({where:{id:job.id},include:{token:{include:{counter:{select:{name:true}},office:{select:{timezone:true}}}}}})
  const message=current.eventType==='QUEUE_DELAY' && await prisma.counter.count({where:{officeId:current.token.officeId,status:'ACTIVE'}}) ? null : messageFor(current)
  const allowed=!(env.VERCEL==='1'||env.CIVICFLOW_SERVERLESS==='true') || (current.channel==='EMAIL' && message?.to.toLowerCase()===env.DEMO_NOTIFICATION_EMAIL?.trim().toLowerCase())
  const result=message&&allowed?await sendNotification(current,message,env,fetcher):{ok:false,retry:false,error:'No consent, recipient, or current event'}
  const data=result.ok?{status:'SENT',providerRef:result.id,sentAt:new Date(),lastError:null}:result.retry&&current.attemptCount<4?{nextAttemptAt:new Date(Date.now()+60000*2**(current.attemptCount-1)),lastError:result.error}:{status:'FAILED',lastError:result.error}
  await prisma.notificationJob.updateMany({where:{id:job.id,leaseId},data:{...data,leaseId:null,leaseUntil:null}})
  return true
}
export function startNotificationWorker(prisma) {
  let stopped=false,timer,active=Promise.resolve()
  if(!Object.values(providerConfig()).some(Boolean)) return async()=>{}
  const tick=()=>{active=(async()=>{try{for(let i=0;i<10&&!stopped;i++)if(!await processNotification(prisma))break}catch{console.error('Notification worker: database or processing error')}finally{if(!stopped)timer=setTimeout(tick,5000)}})()}
  timer=setTimeout(tick,1000)
  return async()=>{stopped=true;clearTimeout(timer);await active}
}
