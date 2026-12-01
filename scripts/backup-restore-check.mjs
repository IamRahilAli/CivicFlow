// Established local development or production-test database only. Writes a private backup outside source tree.
// Restore is exclusively into a freshly created, random QA database.
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, openSync, closeSync, statSync, unlinkSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { homedir } from 'node:os'
const mode=process.argv[2]
if(!['--local-dev','--local-prod-check'].includes(mode)){console.error('Usage: node scripts/backup-restore-check.mjs --local-dev|--local-prod-check');process.exit(1)}
const prefix=mode==='--local-dev'?['compose','-p','civicflow-release-work','-f','docker-compose.yml','exec','-T','postgres']:['compose','-p','civicflow-prod-check','--env-file','.env.production.local','-f','compose.production.yml','exec','-T','db']
const exec=(args,options={})=>{const r=spawnSync('docker',[...prefix,...args],{encoding:'utf8',timeout:120000,stdio:['ignore','pipe','pipe'],...options});if(r.status!==0||r.error)throw new Error(`${args[0]} failed (exit ${r.status??'unavailable'}). Check the local Docker database.`);return r.stdout}
const qa='civicflow_restore_qa_'+randomBytes(8).toString('hex')
const directory=resolve(homedir(),'CivicFlow-Private-Backups');mkdirSync(directory,{recursive:true,mode:0o700})
const backup=join(directory,`civicflow-${mode==='--local-dev'?'dev':'prod-check'}-${new Date().toISOString().replace(/[:.]/g,'-')}-${randomBytes(4).toString('hex')}.dump`)
let created=false,dumped=false
try{
  const out=openSync(backup,'wx',0o600);try{exec(['pg_dump','-U','civicflow','-d','civicflow','-Fc','--no-owner','--no-privileges'],{stdio:['ignore',out,'pipe']});dumped=true}finally{closeSync(out)}
  if(statSync(backup).size===0)throw new Error('Backup is empty')
  exec(['createdb','-U','civicflow',qa]);created=true
  const input=openSync(backup,'r');try{exec(['pg_restore','-U','civicflow','-d',qa,'--exit-on-error','--no-owner','--no-privileges'],{stdio:[input,'pipe','pipe']})}finally{closeSync(input)}
  const result=exec(['psql','-U','civicflow','-d',qa,'-At','-v','ON_ERROR_STOP=1','-c','SELECT count(*) FROM "Token"; SELECT count(*) FROM "_prisma_migrations";']).trim().split(/\r?\n/)
  if(result.length!==2||result.some(x=>!/^\d+$/.test(x))||Number(result[1])<1)throw new Error('Restored data/schema verification failed')
  console.log(`PASS: backup restored into isolated QA database; ${result[0]} token records, ${result[1]} migrations.`)
  console.log('Private backup retained at: '+backup+' (contains citizen data; keep private, encrypt for long-term storage).')
}catch(e){console.error('FAIL: '+e.message);process.exitCode=1;if(!dumped){try{unlinkSync(backup)}catch{}}}
finally{if(created){try{exec(['dropdb','-U','civicflow',qa]);console.log('Temporary restore database removed. Original database not modified.')}catch{console.error('Cleanup failed for temporary database '+qa);process.exitCode=1}}}
