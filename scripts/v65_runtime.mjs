import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {attachWebsocketProxy} from './v62_websocket_proxy.mjs';
const views=new Set(['','directions','offline-map','offline','field-report','field','tracking','satellites','operations','settings']);
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.woff2':'font/woff2','.woff':'font/woff','.wasm':'application/wasm','.webmanifest':'application/manifest+json'};
export function createAcceptanceGateway({dist,apiPort,httpPort=0}) {
  const root=fs.realpathSync(dist); let backendUp=true;
  const server=http.createServer((req,res)=>{
    const raw=(req.url||'/').split('?')[0];
    const fail=(status,message)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({detail:message}));};
    if(raw==='/healthz'||raw==='/api'||raw.startsWith('/api/')||raw==='/openapi.json'||raw==='/docs'||raw==='/redoc') {
      if(!backendUp)return fail(503,'Backend unavailable in controlled offline experiment');
      const up=http.request({host:'127.0.0.1',port:apiPort,path:req.url,method:req.method,headers:{...req.headers,host:`127.0.0.1:${apiPort}`}},u=>{res.writeHead(u.statusCode||502,u.headers);u.on('error',()=>res.destroy());u.pipe(res);});
      up.setTimeout(60000,()=>up.destroy(new Error('Upstream timeout')));up.on('error',()=>{if(!res.headersSent)fail(502,'Backend request failed');else res.destroy();});req.on('aborted',()=>up.destroy());res.on('close',()=>{if(!res.writableFinished)up.destroy();});req.pipe(up);return;
    }
    if(req.method!=='GET'&&req.method!=='HEAD')return fail(405,'Method not allowed');
    let decoded;try{decoded=decodeURIComponent(raw);}catch{return fail(400,'Invalid path encoding');}
    if(!decoded.startsWith('/')||decoded.includes('\\')||decoded.includes('\0')||decoded.split('/').some(s=>s==='..'||s==='.'))return fail(400,'Invalid path');
    const view=decoded.slice(1).replace(/\/$/,'');
    let candidate=path.resolve(root,views.has(view)?'index.html':'.'+decoded);
    try {candidate=fs.realpathSync(candidate);if(!candidate.startsWith(root+path.sep)||!fs.statSync(candidate).isFile())return fail(404,'Resource not found');}catch{return fail(404,'Resource not found');}
    res.writeHead(200,{'Content-Type':mime[path.extname(candidate)]||'application/octet-stream','X-Content-Type-Options':'nosniff','Cache-Control':'no-cache'});
    if(req.method==='HEAD')return res.end();
    const stream=fs.createReadStream(candidate);stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res);
  });
  const closeWs=attachWebsocketProxy(server,apiPort,()=>backendUp);
  return {setBackendUp:v=>{backendUp=v;},start:()=>new Promise((resolve,reject)=>{server.once('error',reject);server.listen(httpPort,'127.0.0.1',()=>{server.removeListener('error',reject);resolve(server.address().port);});}),stop:()=>{closeWs();server.closeAllConnections?.();return new Promise(resolve=>server.close(()=>resolve()));}};
}
export async function startTestBackend({root,port,logDir}) {
  if(!process.env.NER_TEST_DATABASE_URL)throw Error('Explicit isolated test database required');
  const python=process.env.NER_TEST_PYTHON||path.join(root,'backend','.venv','bin','python');
  const fd=fs.openSync(path.join(logDir,`backend-${Date.now()}.log`),'a');
  let proc;try {proc=spawn(python,['-m','uvicorn','ner.main:app','--host','127.0.0.1','--port',String(port),'--log-level','warning'],{cwd:path.join(root,'backend'),env:{...process.env,DATABASE_URL:process.env.NER_TEST_DATABASE_URL,NER_ALLOW_DEV_DEFAULTS:'1'},stdio:['ignore',fd,fd]});}finally{fs.closeSync(fd);}
  let failure;proc.once('error',e=>{failure=e;});proc.once('exit',(code,signal)=>{failure=Error(`Backend exited: ${code??signal}`);});
  try {for(let i=0;i<60;i++){if(failure)throw failure;try{const r=await fetch(`http://127.0.0.1:${port}/healthz`,{signal:AbortSignal.timeout(1000)});if(r.ok&&r.headers.get('content-type')?.includes('application/json')){const h=await r.json();if(h.status==='ok'&&h.db===true&&!failure)return proc;}}catch{}await new Promise(r=>setTimeout(r,300));}throw Error('Backend readiness timed out; see backend logs');}catch(e){proc.kill();throw e;}
}
