// Guard the specific existing local installation. Never print credentials.
import { readFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { parseEnv } from 'node:util'
const fail = message => { console.error(message); process.exit(1) }
for (const file of ['.env','.env.production.local','package.json','package-lock.json']) if(!existsSync(file)) fail('Missing '+file+'; do not create a replacement database or environment file.')
const hash=file=>createHash('sha256').update(readFileSync(file)).digest('hex')
const expected=JSON.parse(readFileSync('scripts/release-lock-hashes.json','utf8'))
for(const file of Object.keys(expected)) if(hash(file)!==expected[file]) fail(file+' differs from the audited base. Do not overwrite your local dependencies; review the difference first.')
const dev=parseEnv(readFileSync('.env','utf8')), prod=parseEnv(readFileSync('.env.production.local','utf8'))
try{
  const u=new URL(dev.DATABASE_URL), p=new URL(prod.DATABASE_URL)
  if(!['postgresql:','postgres:'].includes(u.protocol)||!['localhost','127.0.0.1'].includes(u.hostname)||u.port!=='5485'||u.pathname!=='/civicflow'||u.username!=='civicflow'||(u.searchParams.get('schema')||'public')!=='public') fail('Development URL does not target the established local database.')
  if(!['postgresql:','postgres:'].includes(p.protocol)||p.hostname!=='db'||p.port!=='5432'||p.pathname!=='/civicflow'||p.username!=='civicflow'||(p.searchParams.get('schema')||'public')!=='public'||decodeURIComponent(p.password)!==prod.POSTGRES_PASSWORD) fail('Production-test URL does not target the established Compose database.')
  for(const key of ['DATABASE_URL','POSTGRES_PASSWORD','PUBLIC_ORIGIN','SESSION_SECRET','NODE_ENV','NOTIFICATIONS_ENABLED','ALLOW_FILE_STORE']) if(process.env[key]!==undefined) fail('Inherited '+key+' may override local files. Open a fresh terminal and retry.')
  if(dev.ALLOW_FILE_STORE==='true'||prod.ALLOW_FILE_STORE==='true'||dev.NOTIFICATIONS_ENABLED==='true'||prod.NOTIFICATIONS_ENABLED==='true') fail('Disable demo storage and notification sending for this local acceptance run.')
}catch{fail('Invalid database configuration. Check private environment files without sharing them.')}
const lock=JSON.parse(readFileSync('package-lock.json','utf8')), pkg=JSON.parse(readFileSync('package.json','utf8'))
for(const name of Object.keys({...pkg.dependencies,...pkg.devDependencies})){
  const installed='node_modules/'+name+'/package.json'
  if(!existsSync(installed)||JSON.parse(readFileSync(installed,'utf8')).version!==lock.packages['node_modules/'+name]?.version) fail('Installed dependency does not match lockfile: '+name+'. Run npm ci in this folder and retry.')
}
console.log('Existing local paths, private configuration and direct dependency versions passed preflight.')
