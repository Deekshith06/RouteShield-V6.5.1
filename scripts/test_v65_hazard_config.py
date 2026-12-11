"""Exercise real config resolution in isolated directories without loading any model."""
import os,sys,tempfile
from pathlib import Path
from unittest.mock import patch
root=Path(sys.argv[1]).resolve() if len(sys.argv)>1 else Path(__file__).resolve().parents[1]
sys.path.insert(0,str(root/'backend'))
from ner import config
passed=failed=0
with tempfile.TemporaryDirectory() as tmp:
    data=Path(tmp)/'volume';data.mkdir();bundle=Path(tmp)/'bundle';bundle.mkdir();(bundle/'hazard.ubj').write_bytes(b'fixture only')
    model=data/'hazard.ubj'
    def check(name,expected,override=None):
        global passed,failed
        try:
            reader=getattr(config,'hazard_model_read_path',lambda primary=None:config.MODEL_PATH)
            actual=reader(override)
            assert actual==expected,(actual,expected)
            passed+=1; print('PASS',name)
        except Exception as e:failed+=1;print('FAIL',name,e)
    with patch.object(config,'DATA',data),patch.object(config,'MODEL_PATH',model),patch.dict(os.environ,{'NER_BUNDLED_HAZARD_DIR':str(bundle)}):
        check('empty fresh volume sees bundled path',bundle/'hazard.ubj')
        (data/'hazard_manifest.json').write_text('{}')
        check('partial existing generation never falls back',model)
        (data/'hazard_manifest.json').unlink();(data/'hazard_bundle.skops').write_bytes(b'fixture')
        check('existing calibrated local model takes precedence',model)
        check('explicit test/model override preserved',Path(tmp)/'explicit'/'hazard.ubj',Path(tmp)/'explicit'/'hazard.ubj')
        (data/'hazard_bundle.skops').unlink()
        with patch.dict(os.environ,{'NER_BUNDLED_HAZARD_DIR':''}):check('no bundled config retains local location',model)
print(f'RESULT {passed} passed, {failed} failed; configuration only, no inference')
sys.exit(bool(failed))
