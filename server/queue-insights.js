// Queue estimates are approximate: all active counters can serve all office services.
export function estimateQueue(ahead, serving, capacity) {
  if (capacity < 1) return null
  const workload = [...ahead, ...serving].reduce((sum, t) => sum + Math.max(0, Number(t.duration) || 0), 0)
  return Math.ceil(workload / capacity)
}
export function summarizeTokens(tokens, counters, timezone = 'Asia/Kolkata', clock = new Date()) {
  const dateFormat = new Intl.DateTimeFormat('en-CA', {timeZone: timezone})
  const hourFormat = new Intl.DateTimeFormat('en-GB', {timeZone: timezone, hour:'2-digit',hourCycle:'h23'})
  const localDate = d => dateFormat.format(new Date(d))
  const localHour = d => Number(hourFormat.format(new Date(d)))
  const today = localDate(clock)
  const completed = tokens.filter(t => t.status === 'COMPLETED')
  const called = tokens.filter(t => t.calledAt && new Date(t.calledAt) >= new Date(t.createdAt) && (!t.bookingDate || new Date(t.bookingDate).toISOString().slice(0,10)===localDate(t.createdAt)))
  const minutes = called.map(t => (new Date(t.calledAt) - new Date(t.createdAt)) / 60000)
  const hourly = Array.from({length:24}, (_,hour) => ({hour, booked:0}))
  for (const token of tokens) if (localDate(token.createdAt) === today) hourly[localHour(token.createdAt)].booked++
  const ratings=completed.map(t=>t.satisfactionRating).filter(v=>Number.isInteger(v)&&v>=1&&v<=5)
  const satisfaction={responses:ratings.length,average:ratings.length?Math.round(ratings.reduce((a,b)=>a+b,0)/ratings.length*10)/10:null,distribution:[1,2,3,4,5].map(rating=>({rating,count:ratings.filter(v=>v===rating).length}))}
  const dayOffset=n=>new Date(new Date(today+'T00:00:00Z').getTime()+n*86400000).toISOString().slice(0,10)
  const daily=Array.from({length:7},(_,i)=>({date:dayOffset(i-6),booked:0,completed:0}))
  const days=new Map(daily.map(d=>[d.date,d]))
  for(const token of tokens){const booked=days.get(localDate(token.createdAt));if(booked)booked.booked++;if(token.status==='COMPLETED'&&token.completedAt){const served=days.get(localDate(token.completedAt));if(served)served.completed++}}
  return { satisfaction,daily,issued:tokens.length, waiting:tokens.filter(t=>t.status==='WAITING'&&(!t.bookingDate||new Date(t.bookingDate).toISOString().slice(0,10)<=today)).length, scheduled:tokens.filter(t=>t.status==='WAITING'&&t.bookingDate&&new Date(t.bookingDate).toISOString().slice(0,10)>today).length, completed:completed.length, cancelled:tokens.filter(t=>t.status==='CANCELLED').length, skipped:tokens.filter(t=>t.status==='SKIPPED').length, completionRate:tokens.length?Math.round(completed.length/tokens.length*1000)/10:0,
    averageWaitMinutes:minutes.length?Math.round(minutes.reduce((a,b)=>a+b,0)/minutes.length*10)/10:null, waitSampleSize:minutes.length,
    todayIssued:tokens.filter(t=>localDate(t.createdAt)===today).length, todayCompleted:completed.filter(t=>t.completedAt&&localDate(t.completedAt)===today).length,
    counterPerformance:counters.map(c=>({name:c.name, completed:completed.filter(t=>t.counterId===c.id).length})), hourly, date:today, timezone }
}

export function serviceIsOpen(schedules, timezone='Asia/Kolkata', clock=new Date()) {
  if (!schedules.length) return true
  const parts = new Intl.DateTimeFormat('en-GB',{timeZone:timezone,weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(clock)
  const get = type => parts.find(p=>p.type===type)?.value
  const weekday = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(get('weekday'))
  const time = `${get('hour')}:${get('minute')}`
  return schedules.some(s=>s.weekday===weekday&&s.opensAt<=time&&time<s.closesAt)
}

export const queueOrder = [{priority:'desc'},{bookingDate:'asc'},{createdAt:'asc'},{id:'asc'}]
export const compareQueue = (a,b) => Number(Boolean(b.priority))-Number(Boolean(a.priority)) || (new Date(a.bookingDate)-new Date(b.bookingDate)) || (new Date(a.createdAt)-new Date(b.createdAt)) || a.id.localeCompare(b.id)
export function rescheduleDate(value,today,schedules=[]) {
  const date=new Date(`${value}T00:00:00.000Z`), start=new Date(`${today}T00:00:00.000Z`)
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==value||date<=start||date-start>30*86400000|| (schedules.length&&!schedules.some(s=>s.weekday===date.getUTCDay()))) throw Object.assign(new Error('INVALID_BOOKING_DATE'),{status:409})
  return date
}
