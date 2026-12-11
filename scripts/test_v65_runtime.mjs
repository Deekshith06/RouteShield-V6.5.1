/** Loopback HTTP regressions; browser fixture uses real Chromium if Python Playwright is installed. */
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import http from 'node:http';import assert from 'node:assert/strict';import {execFile} from 'node:child_process';import {promisify} from 'node:util';
import {createAcceptanceGateway,startTestBackend} from './v65_runtime.mjs';import {attachWebsocketProxy} from './v62_websocket_proxy.mjs';
const old=process.argv.includes('--baseline'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'rs65-'));const dist=path.join(tmp,'dist');fs.mkdirSync(dist);fs.writeFileSync(path.join(dist,'index.html'),'<html><title>Gateway fixture</title><h1>Fixture only</h1><script src="/fixture.js"></script></html>');fs.writeFileSync(path.join(dist,'fixture.js'),'window.fixtureLoaded=true;');fs.writeFileSync(path.join(tmp,'outside.txt'),'isolated outside fixture');fs.symlinkSync(path.join(tmp,'outside.txt'),path.join(dist,'link.txt'));
let pass=0,fail=0;async function test(name,fn){try{await fn();pass++;console.log('PASS',name);}catch(e){fail++;console.log('FAIL',name,e.message);}}
const backend=http.createServer((req,res)=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({status:'ok',db:true}));});await new Promise(r=>backend.listen(0,'127.0.0.1',r));const apiPort=backend.address().port;
let proxy,port;try{
 if(old){const source=fs.readFileSync(new URL('./verify_v641_acceptance.mjs',import.meta.url),'utf8');const a=source.indexOf('function createServer('),b=source.indexOf('\n}',a)+2;const make=new Function('http','fs','path','DIST','MIME','attachWebsocketProxy','return ('+source.slice(a,b)+')')(http,fs,path,dist,{'.html':'text/html','.js':'application/javascript'},attachWebsocketProxy);const reserve=http.createServer();await new Promise(r=>reserve.listen(0,'127.0.0.1',r));port=reserve.address().port;await new Promise(r=>reserve.close(r));proxy=make(apiPort,port);await proxy.start();}else{proxy=createAcceptanceGateway({dist,apiPort});port=await proxy.start();}
 const base=`http://127.0.0.1:${port}`;
 const raw=(p)=>new Promise((resolve,reject)=>{const req=http.get({host:'127.0.0.1',port,path:p},r=>{let body='';r.on('data',v=>body+=v);r.on('end',()=>resolve({status:r.statusCode,body}));});req.on('error',reject);});
 await test('health response forwards JSON',async()=>{const r=await fetch(base+'/healthz');assert.equal((await r.json()).db,true)});
 await test('declared deep link renders shell',async()=>{assert.match(await (await fetch(base+'/directions')).text(),/Fixture only/)});
 await test('missing JS is 404, never HTML success',async()=>{assert.equal((await fetch(base+'/assets/missing.js')).status,404)});
 await test('missing wasm is 404',async()=>{assert.equal((await fetch(base+'/missing.wasm')).status,404)});
 await test('missing model file is 404',async()=>{assert.equal((await fetch(base+'/missing.onnx')).status,404)});
 await test('unrecognized route is 404',async()=>{assert.equal((await fetch(base+'/invalid-route')).status,404)});
 await test('raw traversal rejected',async()=>{const r=await raw('/../outside.txt');assert.equal(r.status,400);assert(!r.body.includes('isolated outside fixture'))});
 await test('encoded traversal rejected',async()=>{assert.equal((await raw('/%2e%2e/outside.txt')).status,400)});
 await test('symlink outside served directory rejected',async()=>{assert.equal((await raw('/link.txt')).status,404)});
 await test('malformed URL rejected',async()=>{assert.equal((await raw('/%zz')).status,400)});
 await test('POST to static file rejected',async()=>{assert.equal((await fetch(base+'/fixture.js',{method:'POST'})).status,405)});
 await test('disabled backend returns 503',async()=>{proxy.setBackendUp(false);assert.equal((await fetch(base+'/healthz')).status,503);proxy.setBackendUp(true)});
 if(process.env.V65_REAL_BROWSER==='1')await test('real Chromium: valid script executes and missing asset is 404',async()=>{const {stdout}=await promisify(execFile)('python3',[new URL('./test_v65_browser_fixture.py',import.meta.url).pathname,base]);console.log(stdout.trim());});
 if(!old)await test('missing backend executable reports failure without uncaught spawn error',async()=>{const oldPython=process.env.NER_TEST_PYTHON,oldDb=process.env.NER_TEST_DATABASE_URL;process.env.NER_TEST_PYTHON=path.join(tmp,'nonexistent-python');process.env.NER_TEST_DATABASE_URL='postgresql://isolated-test.invalid/fixture';try{await assert.rejects(startTestBackend({root:path.resolve(new URL('..',import.meta.url).pathname),port:0,logDir:tmp}),/ENOENT/);}finally{if(oldPython===undefined)delete process.env.NER_TEST_PYTHON;else process.env.NER_TEST_PYTHON=oldPython;if(oldDb===undefined)delete process.env.NER_TEST_DATABASE_URL;else process.env.NER_TEST_DATABASE_URL=oldDb;}});
}finally{if(proxy)await proxy.stop();backend.closeAllConnections?.();await new Promise(r=>backend.close(r));fs.rmSync(tmp,{recursive:true,force:true});}
console.log(`RESULT ${pass} passed, ${fail} failed; fixture gateway only`);process.exitCode=fail?1:0;
