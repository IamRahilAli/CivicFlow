// Independent observer: run outside the application/container. No secrets or response body stored.
import { appendFile, readFile, mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
export async function probe(base, fetcher=fetch) {
  const start=performance.now();const checkedAt=new Date().toISOString()
  let ok=false,status=null
  try {const r=await fetcher(new URL('/api/v1/health',base),{signal:AbortSignal.timeout(5000),redirect:'error'});status=r.status;const body=await r.json();ok=r.ok&&body.status==='ok'&&body.storage==='postgresql'}catch{}
  return {checkedAt,ok,status,latencyMs:Math.round(performance.now()-start)}
}
export function summarizeProbes(rows){
  const count=rows.length, successes=rows.filter(r=>r.ok).length
  const latency=rows.filter(r=>r.ok).map(r=>r.latencyMs).sort((a,b)=>a-b)
  return {samples:count,successes,failures:count-successes,observedAvailabilityPercent:count?Math.round(successes/count*10000)/100:null,p95SuccessfulProbeMs:latency.length?latency[Math.ceil(latency.length*.95)-1]:null,firstSample:rows[0]?.checkedAt??null,lastSample:rows.at(-1)?.checkedAt??null}
}
async function main(){
  const [mode='once',base='http://127.0.0.1:4000',file='server/data/health-probes.jsonl']=process.argv.slice(2)
  if(!['once','watch','report'].includes(mode))throw new Error('Usage: node scripts/health-monitor.mjs once|watch|report [base URL] [log file]')
  const url=new URL(base);if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw new Error('Supply an HTTP(S) base URL without credentials or query parameters')
  const target=resolve(file)
  if(mode==='report'){
    const contents=await readFile(target,'utf8').catch(e=>{if(e.code==='ENOENT')return '';throw e})
    const rows=contents.split('\n').filter(Boolean).map(line=>JSON.parse(line))
    console.log(JSON.stringify(summarizeProbes(rows),null,2));console.log('Sampled health only; gaps are unobserved, not uptime.');return
  }
  await mkdir(dirname(target),{recursive:true})
  do {const result=await probe(url);await appendFile(target,JSON.stringify(result)+'\n',{mode:0o600});console.log(JSON.stringify(result));if(mode==='once'){if(!result.ok)process.exitCode=1;return}await new Promise(r=>setTimeout(r,60000))}while(true)
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(e=>{console.error(e.message);process.exitCode=1})
