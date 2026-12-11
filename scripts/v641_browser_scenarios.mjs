/** Real application acceptance scenarios for authorized isolated test data only.
 * These must be executed with the regional graph and staging fixtures; no fabricated PASS. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {distanceM, installControlledWatch, waitMap} from './v64_browser_checks.mjs';

export async function verifyOffRouteRecovery(context, baseUrl, fixturePath) {
  if (!fixturePath) return {passed:false,status:'BLOCKED',reason:'Provide an independently prepared off-route trace for the installed regional graph.'};
  const fixture=JSON.parse(readFileSync(fixturePath,'utf8'));
  assert(Array.isArray(fixture.fixes)&&fixture.fixes.length>=4,'Need full initial and off-route observations');
  for(const f of fixture.fixes) assert(Number.isFinite(f.lon)&&Math.abs(f.lon)<=180&&Number.isFinite(f.lat)&&Math.abs(f.lat)<=90&&Number.isFinite(f.advanceMs)&&f.advanceMs>=1000&&Number.isFinite(f.speed)&&f.speed>=0&&f.speed<=100&&Number.isFinite(f.heading)&&f.heading>=0&&f.heading<360,'Invalid controlled fixture');
  const page=await context.newPage();
  try {
    await installControlledWatch(page);
    await page.goto(baseUrl+'?audit=1',{waitUntil:'domcontentloaded'});
    await page.getByRole('button',{name:/Compute locally/i}).first().click();
    const original=await waitMap(page,s=>s.planned?.length>0&&s.counts['primary-route-line']>0);
    const end=original.planned.at(-1).at(-1);
    assert(distanceM(original.planned[0][0],[fixture.fixes[0].lon,fixture.fixes[0].lat])<100,'Trace does not begin near actual route origin');
    let clock=Date.now();await page.clock.install({time:new Date(clock)});
    await page.getByRole('button',{name:/Start navigation|Start live/i}).first().click();
    const hud=page.getByTestId('live-navigation-hud');await hud.waitFor();
    const oldRev=Number(await hud.getAttribute('data-route-revision'));assert(oldRev>0);
    const observed=[];
    for(const fix of fixture.fixes){
      clock+=fix.advanceMs;await page.clock.setSystemTime(new Date(clock));
      const stamp=await page.evaluate(f=>window.__rsAuditEmitFix(f),fix);
      await page.waitForFunction(t=>Number(document.querySelector('[aria-label="Current device location"]')?.getAttribute('data-fix-timestamp'))===t,stamp,{timeout:5000});
      observed.push({state:await hud.getAttribute('data-session-state'),revision:Number(await hud.getAttribute('data-route-revision'))});
      await page.waitForTimeout(200);
    }
    await page.waitForFunction(rev=>Number(document.querySelector('[data-testid="live-navigation-hud"]')?.getAttribute('data-route-revision'))>rev,oldRev,{timeout:30000});
    const replacement=await waitMap(page,s=>s.planned?.length>0&&JSON.stringify(s.planned)!==JSON.stringify(original.planned));
    assert(distanceM(replacement.planned.at(-1).at(-1),end)<100,'Automatic reroute lost original destination');
    const last=fixture.fixes.at(-1);
    assert(distanceM(replacement.planned[0][0],[last.lon,last.lat])< (fixture.maxStartOffsetM??3000),'Replacement does not originate near controlled deviation');
    assert(Number(await hud.getAttribute('data-remaining-m'))>0,'Replacement incorrectly marked arrived');
    return {passed:true,status:'PASS',oldRev,newRev:Number(await hud.getAttribute('data-route-revision')),observations:observed.length,controlledOnly:true};
  } finally {await page.close()}
}

export async function verifyAuthorizedRecovery(page, context, baseUrl, env=process.env){
  // Never use arbitrary production credentials or write incident fixtures outside an explicitly authorized test DB.
  const device=env.NER_TEST_TELEMETRY_DEVICE_ID, expectedSeq=Number(env.NER_TEST_TELEMETRY_SEQ);
  if(env.NER_TEST_ALLOW_WRITES!=='1'||!env.NER_TEST_DATABASE_URL||!env.NER_TEST_OPERATOR_USERNAME||!env.NER_TEST_OPERATOR_PASSWORD||!device||!Number.isSafeInteger(expectedSeq)||expectedSeq<1)
    return {passed:false,status:'BLOCKED',reason:'Requires isolated writable test database, authorized test account and pre-existing telemetry fixture.'};
  await page.goto(baseUrl+'/field-report?audit=1',{waitUntil:'domcontentloaded'});
  await page.getByLabel('Operator ID',{exact:true}).fill(env.NER_TEST_OPERATOR_USERNAME);
  await page.getByLabel('Password',{exact:true}).fill(env.NER_TEST_OPERATOR_PASSWORD);
  const login=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/auth/login'&&r.ok());
  await page.getByRole('button',{name:/Sign in to sync reports/i}).click();await login;
  await page.getByRole('button',{name:/Sign out/i}).waitFor();
  await context.setOffline(true);
  try{
    await page.getByLabel('Latitude',{exact:true}).fill('26.1445');
    await page.getByLabel('Longitude',{exact:true}).fill('91.7458');
    const marker='isolated acceptance fixture '+Date.now();
    await page.getByLabel('Field notes / landmark',{exact:true}).fill(marker);
    await page.getByRole('button',{name:/Save incident report/i}).click();
    await page.getByText('Pending Sync (waiting for connection)',{exact:true}).waitFor();
    const sent=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/incidents'&&r.request().method()==='POST'&&(r.request().postData()??'').includes(marker)&&r.ok(),{timeout:45000});
    const tele=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/telemetry/live'&&r.ok(),{timeout:45000});
    await context.setOffline(false);
    const receipt=await(await sent).json();assert(typeof receipt.id==='string');
    await page.locator(`[data-report-id="${receipt.id}"]`).getByText(/^Synced/).waitFor();
    const records=await(await tele).json();assert(Array.isArray(records));assert(records.some(r=>r.device_id===device&&r.seq_no===expectedSeq),'Expected authorized staged telemetry missing');
    await page.getByRole('button',{name:'Tracking',exact:true}).first().click();
    await page.getByRole('tab',{name:'Authorized fleet'}).click();
    await page.locator(`[data-vehicle-id="dev:${device}"]`).waitFor();
    return {passed:true,status:'PASS',receiptId:receipt.id,stagedTelemetryRetrieved:true,nativeTelemetryUploadRecovery:'NOT RUN'};
  }finally{await context.setOffline(false)}
}
