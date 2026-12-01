import test from 'node:test'
import assert from 'node:assert/strict'
import {probe,summarizeProbes} from '../scripts/health-monitor.mjs'
test('observer records healthy PostgreSQL, errors, non-200 and demo responses',async()=>{
  const base='http://127.0.0.1:4000';const response=(status,storage)=>async()=>new Response(JSON.stringify({status:'ok',storage}),{status})
  const a=await probe(base,response(200,'postgresql')),b=await probe(base,response(503,'postgresql')),c=await probe(base,response(200,'file-backed-demo')),d=await probe(base,async()=>{throw Error('offline')})
  assert.equal(a.ok,true);for(const r of [b,c,d])assert.equal(r.ok,false)
  assert.equal(summarizeProbes([a,b,c,d]).observedAvailabilityPercent,25);assert.equal(summarizeProbes([]).observedAvailabilityPercent,null)
})
