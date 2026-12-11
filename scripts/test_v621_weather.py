"""Run actual weather service with controlled upstream responses; no network claim."""
import asyncio
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from ner import weather_service as service

async def main():
    now = datetime.now(UTC).replace(minute=0,second=0,microsecond=0)
    assert service._select_hour_index(['not-a-date'],now) is None
    assert service._select_hour_index([(now-timedelta(hours=2)).isoformat()],now) is None
    assert service._select_hour_index([now.isoformat()],now)==0
    payload={'latitude':26,'longitude':91,'hourly':{'time':[now.isoformat()], 'temperature_2m':[22], 'precipitation':[None], 'weather_code':[0]}}
    class Client:
        async def __aenter__(self):return self
        async def __aexit__(self,*args):return False
        def __init__(self,*args,**kwargs):pass
        async def get(self,*args,**kwargs):return self
        def raise_for_status(self):pass
        def json(self):return payload
    point={'label':'Fixture','lon':91,'lat':26,'eta_offset_sec':0}
    with patch.object(service.httpx,'AsyncClient',Client):
        service._WEATHER_CACHE.clear()
        res=await service.fetch_corridor_weather([point]);c=res['checkpoints'][0]
        assert c['precipitation_mm'] is None and c['advisory_level']=='unknown'
        assert c['condition_label']=='Clear sky'
        payload['hourly']['precipitation']=[0]
        res=await service.fetch_corridor_weather([point],force_refresh=True);assert res['checkpoints'][0]['precipitation_mm']==0
        payload['hourly']['time']=[(now-timedelta(hours=2)).isoformat()]
        res=await service.fetch_corridor_weather([point],force_refresh=True);assert res['checkpoints'][0]['freshness']=='unavailable'
    print('PASS: actual backend weather function with controlled upstream: invalid/out-of-range hours, missing rainfall, zero rainfall, WMO clear-sky code.')
if __name__=='__main__':asyncio.run(main())
