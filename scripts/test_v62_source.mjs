import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
const require = createRequire(import.meta.url);
let ts; try {ts=require('../frontend/node_modules/typescript');} catch {ts=require(path.join(execFileSync('npm',['root','-g'],{encoding:'utf8'}).trim(),'typescript'));}
const files=['MapCanvas.tsx','components/MapHomeView.tsx','components/RouteSheet.tsx','components/AssistantPanel.tsx','AppContext.tsx','localAiClient.ts','main.tsx','sw.ts','buildInfo.ts','v61AuditRegression.test.tsx'];
for(const name of files){const filename='frontend/src/'+name;const result=ts.transpileModule(fs.readFileSync(filename,'utf8'),{fileName:filename,reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX,isolatedModules:true}});assert.equal(result.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0,filename);}
console.log(`PASS: TypeScript syntax transpilation (${files.length} files); not dependency-aware type checking`);
// Execute the actual updated readiness function from source with an isolated test cache/runtime.
const code=fs.readFileSync('frontend/src/localAiClient.ts','utf8');const ast=ts.createSourceFile('localAiClient.ts',code,ts.ScriptTarget.Latest,true);const decl=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='getVerifiedLocalAiRuntimeState');assert(decl);
const src=decl.getText(ast).replace(/^export /,'');const js=ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
const ctx={webLlmEngine:null,SLM_CACHE_NAME:'model',ROUTESHIELD_FINE_TUNED_ONNX_MANIFEST_PATH:'/manifest',caches:{keys:async()=>['model'],open:async()=>({match:async()=>({})})},initVerifiedOnnxSlmFromCache:async()=>({ok:false,detail:'missing shard'})};vm.createContext(ctx);vm.runInContext(js,ctx);
assert.equal((await ctx.getVerifiedLocalAiRuntimeState()).ready,false);ctx.initVerifiedOnnxSlmFromCache=async()=>({ok:true,detail:'no engine'});assert.equal((await ctx.getVerifiedLocalAiRuntimeState()).ready,false);ctx.initVerifiedOnnxSlmFromCache=async()=>{ctx.webLlmEngine={};return {ok:true,detail:'initialized'}};assert.equal((await ctx.getVerifiedLocalAiRuntimeState()).ready,true);
ctx.webLlmEngine=null;ctx.caches.keys=async()=>['unrelated-onnx'];assert.equal((await ctx.getVerifiedLocalAiRuntimeState()).ready,false);
console.log('PASS: 4 isolated readiness scenarios (missing shard, false-success without engine, initialized engine, unrelated cache); no actual model inference');
