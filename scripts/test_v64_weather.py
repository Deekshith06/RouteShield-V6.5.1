"""Controlled provider-response regressions; no real network or forecast validation claim."""
import asyncio,sys
from datetime import datetime,UTC
from pathlib import Path
from unittest.mock import patch
root=Path(sys.argv[1]).resolve() if len(sys.argv)>1 else Path(__file__).resolve().parents[1]
sys.path.insert(0,str(root/'backend'))
from ner import weather_service as w
async def main():
    now=datetime.now(UTC).replace(minute=0,second=0,microsecond=0).isoformat()
    record={'latitude':26,'longitude':91,'hourly':{'time':[now],'temperature_2m':[20],'precipitation':[None],'precipitation_probability':[None],'wind_speed_10m':[80],'visibility':[100],'weather_code':[95]}}
    class Client:
        def __init__(self,*a,**k):pass
        async def __aenter__(self):return self
        async def __aexit__(self,*a):return False
        async def get(self,*a,**k):return self
        def raise_for_status(self):pass
        def json(self):return record
    async def fetch():
        w._WEATHER_CACHE.clear()
        with patch.object(w.httpx,'AsyncClient',Client):
            return (await w.fetch_corridor_weather([{'label':'Fixture','lon':91,'lat':26,'eta_offset_sec':0}],force_refresh=True))['checkpoints'][0]
    results=[]
    for label,lat,lon,expected in [('exact',26,91,'live'),('near grid',26.03,91.03,'live'),('wrong region',0,0,'unavailable'),('reversed',91,26,'unavailable'),('missing',None,None,'unavailable')]:
        record.update(latitude=lat,longitude=lon);got=(await fetch())['freshness'];results.append((f'0025 {label}',got==expected,got))
    record.update(latitude=26,longitude=91);got=await fetch();results.append(('0026 missing rain with severe observed metrics',got['advisory_level']=='severe',got['advisory_level']))
    record['hourly'].update(temperature_2m=['20'],precipitation=[-10],wind_speed_10m=[-80],visibility=[-100],weather_code=[999]);got=await fetch();results.append(('0021 all invalid provider measurements unavailable',got['freshness']=='unavailable',got['freshness']))
    for name,ok,actual in results:print('PASS' if ok else 'FAIL',name,actual)
    n=sum(x[1] for x in results);print(f'RESULT {n}/{len(results)} controlled provider checks');return n==len(results)
if __name__=='__main__':sys.exit(0 if asyncio.run(main()) else 1)
