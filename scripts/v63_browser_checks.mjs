/** Browser-only controlled tests. No application production position-injection hook. */
import assert from 'node:assert/strict';

export async function readMap(page) {
  return page.evaluate(() => {
    const map=document.querySelector('.maplibregl-map');
    if (!map) return null;
    const detail={result:null};
    map.dispatchEvent(new CustomEvent('routeshield:inspect-map',{detail}));
    return detail.result;
  });
}
export async function waitMap(page, predicate, timeout=15000) {
  const start=Date.now();
  while(Date.now()-start<timeout){const snap=await readMap(page);if(snap&&predicate(snap))return snap;await page.waitForTimeout(200);}
  throw new Error('Actual MapLibre observation failed to meet assertion');
}
export async function installControlledWatch(page) {
  await page.addInitScript(() => {
    const watchers=new Map(); let id=0;
    Object.defineProperty(navigator.geolocation,'watchPosition',{configurable:true,value:success=>{watchers.set(++id,success);return id;}});
    Object.defineProperty(navigator.geolocation,'clearWatch',{configurable:true,value:key=>watchers.delete(key)});
    // This function exists only in the isolated Playwright-controlled page.
    window.__rsAuditEmitFix=fix=>{
      if (!watchers.size) throw new Error('Start navigation did not register a location watch');
      const pos={timestamp:Date.now(),coords:{longitude:fix.lon,latitude:fix.lat,accuracy:5,altitude:null,altitudeAccuracy:null,heading:fix.heading,speed:fix.speed}};
      for(const callback of watchers.values())callback(pos);
      return pos.timestamp;
    };
  });
}
const rad=x=>x*Math.PI/180;
export function distanceM(a,b){const q=Math.sin(rad(b[1]-a[1])/2)**2+Math.cos(rad(a[1]))*Math.cos(rad(b[1]))*Math.sin(rad(b[0]-a[0])/2)**2;return 6371000*2*Math.asin(Math.min(1,Math.sqrt(q)));}
function heading(a,b){const dl=rad(b[0]-a[0]);const la=rad(a[1]),lb=rad(b[1]);return (Math.atan2(Math.sin(dl)*Math.cos(lb),Math.cos(la)*Math.sin(lb)-Math.sin(la)*Math.cos(lb)*Math.cos(dl))*180/Math.PI+360)%360;}
export function traceFromGeometry(lines, spacingM=120){
  const fixes=[];let total=0;
  for(const line of lines){if(line.length<2)continue;
    if(!fixes.length)fixes.push({lon:line[0][0],lat:line[0][1],heading:heading(line[0],line[1]),speed:15,travelled:0});
    const last=fixes.at(-1);assert(distanceM([last.lon,last.lat],line[0])<50,'Disconnected displayed route geometry');
    for(let i=1;i<line.length;i++){
      const a=line[i-1],b=line[i],d=distanceM(a,b);if(d<.01)continue;
      const n=Math.ceil(d/spacingM);
      for(let j=1;j<=n;j++){const f=j/n;fixes.push({lon:a[0]+(b[0]-a[0])*f,lat:a[1]+(b[1]-a[1])*f,heading:heading(a,b),speed:15,travelled:total+d*f});} total+=d;
    }
  }
  assert(fixes.length>2&&total>0,'Route trace has insufficient real geometry');
  return {fixes,total};
}
export async function replayCompleteJourney(page, totalSteps){
  const snap=await waitMap(page,s=>s.planned?.length>0&&s.counts['primary-route-line']>0);
  const {fixes,total}=traceFromGeometry(snap.planned);
  // Explicit synthetic browser clock + browser location callbacks, never RF/GNSS evidence.
  let clock=Date.now();await page.clock.install({time:new Date(clock)});
  const hud=page.getByTestId('live-navigation-hud');
  const start=page.getByRole('button',{name:/Start navigation|Start live/i}).first();await start.click();await hud.waitFor();
  const read=async()=>({remaining:Number(await hud.getAttribute('data-remaining-m')),sec:Number(await hud.getAttribute('data-remaining-sec')),step:Number(await hud.getAttribute('data-step-index')),state:await hud.getAttribute('data-session-state')});
  const initial=await read();assert(initial.remaining>0&&initial.sec>0);
  const seen=new Set();let last=0,prevRemaining=initial.remaining,previousStep=-1,maxError=0;
  const push=async(fix)=>{
    clock+=Math.max(1200,Math.ceil((fix.travelled-last)/15*1000));last=fix.travelled;
    await page.clock.setSystemTime(new Date(clock));
    const ts=await page.evaluate(f=>window.__rsAuditEmitFix(f),fix);
    const marker=page.getByRole('img',{name:'Current device location'});
    await page.waitForFunction(t=>Number(document.querySelector('[aria-label="Current device location"]')?.getAttribute('data-fix-timestamp'))===t,ts,{timeout:5000});
    assert(Math.abs(Number(await marker.getAttribute('data-lon'))-fix.lon)<1e-7&&Math.abs(Number(await marker.getAttribute('data-lat'))-fix.lat)<1e-7,'Marker does not match controlled observation');
    await page.waitForFunction(t=>{const h=document.querySelector('[data-testid="live-navigation-hud"]');return Number(h?.getAttribute('data-fix-timestamp'))===t||h?.getAttribute('data-session-state')==='ARRIVED';},ts,{timeout:5000});
    const current=await read();assert(Number.isFinite(current.remaining)&&current.remaining>=0&&Number.isFinite(current.sec)&&current.sec>=0);assert(current.remaining<=prevRemaining+10,'Remaining distance regressed');assert(current.step>=previousStep,'Maneuver went backwards');
    const expected=initial.remaining*Math.max(0,1-fix.travelled/total);const err=Math.abs(current.remaining-expected);maxError=Math.max(maxError,err);
    // Route edge metadata distances and independently measured geographic length differ; explicit bounded comparison.
    assert(err<=Math.max(150,initial.remaining*.015),`Remaining distance deviates from independent polyline progress: ${err} m`);
    if(current.step!==previousStep){seen.add(current.step);const m=await waitMap(page,s=>distanceM(s.center,[fix.lon,fix.lat])<400,5000);assert(m);}
    prevRemaining=current.remaining;previousStep=current.step;
    return current;
  };
  for(const fix of fixes)await push(fix);
  let result=await read();
  for(let i=0;i<3&&result.state!=='ARRIVED';i++)result=await push({...fixes.at(-1),speed:0});
  assert.equal(result.state,'ARRIVED');assert.equal(result.remaining,0);assert.equal(result.sec,0);
  assert.equal(seen.size,totalSteps,'Not every actual maneuver was visited by the controlled trace');
  const end=await waitMap(page,s=>s.counts['completed-route-line']>0&&s.counts['primary-route-line']===0);
  assert(end);
  return {passed:true,tracePoints:fixes.length,visitedManeuvers:seen.size,expectedManeuvers:totalSteps,geodesicDistanceM:total,maxRemainingDistanceErrorM:maxError,source:'controlled browser geolocation and clock; no physical RF evidence'};
}
