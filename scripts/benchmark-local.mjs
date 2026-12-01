// Read-only local benchmark. No personal data or credentials required.
import assert from 'node:assert/strict'
const base=new URL(process.argv[2]||'http://127.0.0.1:4000')
assert.ok(['localhost','127.0.0.1','[::1]'].includes(base.hostname)&&['http:','https:'].includes(base.protocol)&&!base.username&&!base.password,'Use a local test server only')
async function get(path){const start=performance.now();const r=await fetch(new URL(path,base),{signal:AbortSignal.timeout(5000),redirect:'error'});const data=await r.json();assert.equal(r.status,200,`${path}: HTTP ${r.status}`);return {ms:performance.now()-start,data}}
const health=await get('/api/v1/health');assert.equal(health.data.storage,'postgresql','Benchmark requires PostgreSQL')
const offices=await get('/api/v1/offices');assert.ok(offices.data.data.length,'Seed the local test database before benchmarking')
const paths=['/api/v1/health','/api/v1/offices',`/api/v1/offices/${encodeURIComponent(offices.data.data[0].id)}/services`]
let passed=true
for(const path of paths){await get(path);const times=[];for(let i=0;i<5;i++){const batch=await Promise.all(Array.from({length:4},()=>get(path)));times.push(...batch.map(x=>x.ms))}times.sort((a,b)=>a-b);const result={endpoint:path.replace(/\/offices\/[^/]+\/services/,'/offices/:id/services'),samples:times.length,concurrency:4,p50Ms:Math.round(times[9]),p95Ms:Math.round(times[18]),maxMs:Math.round(times[19]),allUnder2Seconds:times.every(t=>t<2000)};console.log(JSON.stringify(result));passed&&=result.allUnder2Seconds}
console.log('Local read-only endpoint benchmark only; not a production SLA or a write-load benchmark.');if(!passed)process.exitCode=1
