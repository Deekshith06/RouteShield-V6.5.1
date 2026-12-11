from fastapi.testclient import TestClient

from ner.main import app


def test_v61_status_exposes_backend_version() -> None:
    with TestClient(app) as client:
        res = client.get("/api/v1/status")
        assert res.status_code == 200
        body = res.json()
        assert body["backend_version"] == "6.5.1"


def test_v61_offline_slm_manifest_contract() -> None:
    with TestClient(app) as client:
        res = client.get("/api/v1/offline-slm-manifest")
        assert res.status_code == 200
        body = res.json()
        assert "model_id" in body or "modelId" in body or "files" in body
        files = body.get("files") or {}
        assert isinstance(files, dict)
        assert len(files) >= 1
        assert "config.json" in files
        assert all("sha256" in meta and "size_bytes" in meta for meta in files.values())


def test_v61_services_search_handles_sparse_telephones_and_empty_ambulance() -> None:
    with TestClient(app) as client:
        tel = client.get("/api/v1/services/search?subcategory=telephone&lon=91.7458&lat=26.1445&limit=10")
        assert tel.status_code == 200
        tel_body = tel.json()
        assert tel_body["count"] <= 5
        assert all(p["subcategory"] == "telephone" for p in tel_body["places"])

        amb = client.get("/api/v1/services/search?subcategory=ambulance_station&lon=91.7458&lat=26.1445&limit=10")
        assert amb.status_code == 200
        amb_body = amb.json()
        assert amb_body["count"] == 0
        assert amb_body["places"] == []
