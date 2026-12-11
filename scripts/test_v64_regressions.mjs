import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {mkdtempSync,writeFileSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
const root=resolve(process.argv[2]||'.'),tmp=mkdtempSync(join(tmpdir(),'rs64-'));
let passed=0,failed=0;
async function test(name,fn){try{await fn();console.log('PASS',name);passed++}catch(e){console.log('FAIL',name,e.message);failed++}}
try{
 execFileSync('tsc',['--strict','--skipLibCheck','--target','ES2022','--module','commonjs','--lib','ES2022,DOM','--outDir',tmp,...['weatherClient','offlineVoice','serviceGeometry'].map(n=>join(root,'frontend/src',n+'.ts'))]);
 writeFileSync(join(tmp,'package.json'),' {"type":"commonjs"}');const req=createRequire(join(tmp,'package.json'));const w=req('./weatherClient.js'),voice=req('./offlineVoice.js'),geo=req('./serviceGeometry.js');
 const store=new Map();globalThis.localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)};
 const now=Date.now(),point={label:'Fixture',lon:91,lat:26,eta_offset_sec:0},hour=new Date(Math.floor(now/3600000)*3600000).toISOString();
 const cp={...point,forecast_for_iso:hour,issued_at_iso:new Date(now).toISOString(),freshness:'live',source:'Fixture',temperature_c:20,precipitation_mm:0,precipitation_probability_pct:0,wind_speed_kmh:10,visibility_m:10000,weather_code:0,condition_label:'Clear sky',advisory_level:'clear',advisory_note:'Fixture'};
 const payload={provider:'Fixture',imd_gateway_configured:false,imd_note:'Fixture',generated_at_iso:new Date(now).toISOString(),freshness:'live',checkpoints:[cp]};
 const key='routeshield_corridor_weather_v6';
 async function fetchPayload(data){store.clear();globalThis.fetch=async()=>new Response(JSON.stringify(data));return w.fetchCorridorWeather([point],{online:true});}
 await test('0021 valid complete weather, zero values preserved',async()=>assert.equal((await fetchPayload(payload)).checkpoints[0].precipitation_mm,0));
 for(const [name,patch] of [['invalid freshness',{freshness:'bogus'}],['invalid number',{temperature_c:'invalid'}],['negative rain',{precipitation_mm:-200}],['invalid visibility',{visibility_m:-1}],['invalid probability',{precipitation_probability_pct:101}],['invalid advisory',{advisory_level:'safe'}],['invalid code',{weather_code:999}],['invalid coordinate',{lon:999}],['invalid timestamp',{issued_at_iso:123}]])await test('0021 rejects '+name,async()=>assert.equal(await fetchPayload({...payload,checkpoints:[{...cp,...patch}]}),null));
 await test('0021 rejects invalid aggregate',async()=>assert.equal(await fetchPayload({...payload,freshness:'bogus'}),null));
 const unavailable={...payload,freshness:'unavailable',checkpoints:[{...cp,freshness:'unavailable',issued_at_iso:null,temperature_c:null,precipitation_mm:null,precipitation_probability_pct:null,wind_speed_kmh:null,visibility_m:null,weather_code:null,advisory_level:'unknown'}]};
 await test('0022 all unavailable cache stays unavailable',()=>{store.set(key,JSON.stringify(unavailable));assert.equal(w.readCachedCorridorWeather([point]).freshness,'unavailable')});
 await test('0021 invalid unavailable envelope cannot bypass validation',async()=>assert.equal(await fetchPayload({...unavailable,checkpoints:[{...unavailable.checkpoints[0],precipitation_mm:100}]}),null));
 const jkey='routeshield_offline_junctions_v6';const j={id:'j1',osm_type:'node',osm_id:123,control_type:'stop',lon:91,lat:26,name:null,ref:null,direction:null,lanes:null,turn_lanes:null,destination:null,source:'Fixture',license:'ODbL-1.0'};
 const seed=records=>store.set(jkey,JSON.stringify({version:'6.0',revision:new Date(now).toISOString(),records,junctions:records}));
 await test('0023 invalid cached records rejected',()=>{seed([{...j,lon:999}]);assert.equal(w.loadCachedJunctions().length,0)});
 await test('0023 valid cached records accepted',()=>{seed([j]);assert.equal(w.loadCachedJunctions().length,1)});
 await test('0033 absent, corrupted and authoritative empty distinct',()=>{store.delete(jkey);assert.equal(w.junctionCacheStatus(),'missing');seed([{...j,control_type:'bad'}]);assert.equal(w.junctionCacheStatus(),'corrupt');seed([]);assert.equal(w.junctionCacheStatus(),'ready')});
 let rec,aborted=0,ended=0,spoken=0;class Recognition{constructor(){rec=this}start(){}abort(){aborted++}stop(){aborted++}}
 Object.defineProperty(globalThis,'navigator',{value:{onLine:true},configurable:true});globalThis.window={SpeechRecognition:Recognition};
 await test('0024 natural end without result finalizes once',()=>{const session=voice.startPushToTalkRecognition(()=>spoken++,()=>{},'en-IN',()=>ended++);assert(session);const oldEnd=rec.onend;assert.equal(typeof oldEnd,'function');oldEnd();oldEnd();assert.equal(ended,1);assert.equal(rec.onresult,null)});
 await test('0034 explicit cancel invalidates late callback and stops capture',()=>{const session=voice.startPushToTalkRecognition(()=>spoken++,()=>{},'en-IN',()=>ended++);const late=rec.onresult;session.stop();session.stop();late({results:[[{transcript:'unexpected'}]]});assert.equal(aborted,1);assert.equal(spoken,0)});
 await test('0032 middle of long edge offset not endpoint distance',()=>{const edge={coords:[[91,26],[91.1,26]]};const d=geo.distanceFromRouteM([91.05,26.001],[edge]);assert(Math.abs(d-111.2)<2);assert.equal(geo.distanceFromRouteM([91,26],[]),Infinity)});
 console.log(`RESULT ${passed} passed, ${failed} failed (controlled isolated execution only)`);process.exitCode=failed?1:0;
}finally{rmSync(tmp,{recursive:true,force:true})}
