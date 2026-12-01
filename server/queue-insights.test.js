import test from 'node:test'
import assert from 'node:assert/strict'
import { estimateQueue, summarizeTokens, serviceIsOpen } from './queue-insights.js'
test('waiting time handles mixed workloads, counter capacity and paused office',()=>{
  assert.equal(estimateQueue([{duration:20},{duration:10}],[{duration:6}],2),18)
  assert.equal(estimateQueue([],[],1),0)
  assert.equal(estimateQueue([],[],0),null)
})
test('reporting uses actual timestamps and office-local calendar',()=>{
  const t={status:'COMPLETED',createdAt:'2026-11-30T20:00:00Z',calledAt:'2026-11-30T20:05:00Z',completedAt:'2026-11-30T20:20:00Z',counterId:'c'}
  const m=summarizeTokens([t],[{id:'c',name:'Counter 1'}],'Asia/Kolkata',new Date('2026-12-01T00:00:00Z'))
  assert.equal(m.averageWaitMinutes,5);assert.equal(m.todayIssued,1);assert.equal(m.todayCompleted,1);assert.equal(m.hourly[1].booked,1)
  assert.equal(summarizeTokens([],[]).averageWaitMinutes,null)
})

test('service hours use office-local time and closed weekdays',()=>{
  const monday=new Date('2026-11-30T04:00:00Z'), hours=[{weekday:1,opensAt:'09:00',closesAt:'17:00'}]
  assert.equal(serviceIsOpen(hours,'Asia/Kolkata',monday),true)
  assert.equal(serviceIsOpen(hours,'Asia/Kolkata',new Date('2026-11-30T11:30:00Z')),false)
  assert.equal(serviceIsOpen(hours,'Asia/Kolkata',new Date('2026-12-01T04:00:00Z')),false)
  assert.equal(serviceIsOpen([],'Asia/Kolkata',monday),true)
})

import {compareQueue,rescheduleDate} from './queue-insights.js'
test('priority precedes chronological booking dates and ties use stable IDs',()=>{const items=[{id:'b',bookingDate:'2026-12-02',createdAt:new Date('2026-12-01T09:00Z')},{id:'a',bookingDate:new Date('2026-12-01'),createdAt:new Date('2026-12-01T09:00Z')},{id:'c',priority:true,bookingDate:'2026-12-03',createdAt:new Date('2026-12-01T09:00Z')}];assert.deepEqual(items.sort(compareQueue).map(x=>x.id),['c','a','b'])})
test('reschedule date validates calendar, future horizon and configured open weekdays',()=>{assert.equal(rescheduleDate('2026-12-02','2026-12-01',[{weekday:3}]).toISOString().slice(0,10),'2026-12-02');for(const date of ['2026-12-01','2027-01-02','2026-02-30','2026-12-03'])assert.throws(()=>rescheduleDate(date,'2026-12-01',[{weekday:3}]),/INVALID_BOOKING_DATE/)})

test('satisfaction is voluntary completed-token ratings only; 7-day totals are office-local',()=>{
  const tokens=[{status:'COMPLETED',createdAt:'2026-11-24T19:00:00Z',completedAt:'2026-11-25T01:00:00Z',satisfactionRating:4},{status:'COMPLETED',createdAt:'2026-11-30T20:00:00Z',completedAt:'2026-11-30T21:00:00Z',satisfactionRating:5},{status:'WAITING',createdAt:'2026-11-30T20:00:00Z',satisfactionRating:1},{status:'COMPLETED',createdAt:'2026-11-20T00:00:00Z',completedAt:'2026-11-20T01:00:00Z'}]
  const m=summarizeTokens(tokens,[],'Asia/Kolkata',new Date('2026-12-01T00:00:00Z'))
  assert.equal(m.satisfaction.average,4.5);assert.equal(m.satisfaction.responses,2)
  assert.deepEqual(m.daily[0],{date:'2026-11-25',booked:1,completed:1});assert.deepEqual(m.daily[6],{date:'2026-12-01',booked:2,completed:1})
  assert.equal(summarizeTokens([],[]).satisfaction.average,null)
})
