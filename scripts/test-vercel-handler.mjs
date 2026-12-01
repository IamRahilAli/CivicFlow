import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const dir=await mkdtemp(join(tmpdir(),'civicflow-vercel-test-'))
Object.assign(process.env,{NODE_ENV:'test',ALLOW_FILE_STORE:'true',SESSION_SECRET:'test-secret-at-least-16-chars',NOTIFICATIONS_ENABLED:'false',DATA_FILE:join(dir,'store.json')})
let server
try {
  const {default:handler}=await import('../api/index.js')
  server=createServer(handler)
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const base=`http://127.0.0.1:${server.address().port}`
  for(const [path,status] of [['/api/v1/health',200],['/api/index?civicflowRoute=health',200],['/api/index?civicflowRoute=offices',200],['/api/index?civicflowRoute=queue',401],['/api/index?civicflowRoute=admin%2Fmetrics',401],['/api/index?civicflowRoute=does-not-exist',404],['/api/index',404]]){
    const r=await fetch(base+path)
    assert.equal(r.status,status,path)
    assert.equal(r.headers.get('cache-control'),'no-store',path)
    await r.json()
    console.log('PASS',path,status)
  }
  const r=await fetch(base+'/api/index?civicflowRoute=auth%2Flogin',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'staff@civicflow.test',password:'Staff123!'})})
  assert.equal(r.status,200);assert.ok((await r.json()).accessToken)
  console.log('PASS rewritten JSON POST and authentication')
} finally {
  if(server)await new Promise(resolve=>server.close(resolve))
  await rm(dir,{recursive:true,force:true})
}
