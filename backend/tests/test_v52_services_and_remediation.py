from fastapi.testclient import TestClient

from ner.main import _v5_data_dir, app


def test_v52_data_dir_prefers_populated_v5_directory() -> None:
    d = _v5_data_dir()
    assert (d / "ner_essential_services.json").is_file() or (d / "ner_places_v5.sqlite").is_file()


def test_v52_online_services_search_fallback_returns_real_places_with_strict_ontology() -> None:
    with TestClient(app) as client:
        fuel = client.get("/api/v1/services/search?subcategory=fuel&lon=91.7458&lat=26.1445&limit=5")
        assert fuel.status_code == 200
        fuel_body = fuel.json()
        assert fuel_body["total_dataset_places"] == 11267
        assert fuel_body["count"] >= 1
        assert all(p["subcategory"] == "fuel" for p in fuel_body["places"])

        hosp = client.get("/api/v1/services/search?subcategory=hospital&lon=91.7458&lat=26.1445&limit=5")
        assert hosp.status_code == 200
        hosp_body = hosp.json()
        assert hosp_body["count"] >= 1
        assert all(p["subcategory"] == "hospital" for p in hosp_body["places"])
        assert "straightLineDistanceM" in hosp_body["places"][0]

        # Strict ontology: charging_station never returns petrol/fuel pumps
        ev = client.get("/api/v1/services/search?subcategory=charging_station&lon=91.7458&lat=26.1445&limit=5")
        assert ev.status_code == 200
        ev_body = ev.json()
        assert all(p["subcategory"] == "charging_station" for p in ev_body["places"])
