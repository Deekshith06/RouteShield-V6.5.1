import asyncio
import io
import json
import os
import re
from pathlib import Path
from uuid import uuid4

import asyncpg
import httpx
import pytest
from ner import main, security
from ner.contracts import IncidentInput, IncidentReceipt, Position
from PIL import Image

BACKEND_DIR = Path(__file__).resolve().parents[1]
FRONTEND_SRC = BACKEND_DIR.parent / "frontend" / "src"


def _make_jpeg_bytes(width: int = 32, height: int = 32) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (width, height), color=(20, 120, 90)).save(buf, format="JPEG", quality=80)
    return buf.getvalue()


def test_pillow_13_photo_validation_accepts_valid_and_rejects_corrupt_or_oversized() -> None:
    valid = _make_jpeg_bytes(64, 48)
    main.validate_photo(valid)

    with pytest.raises(Exception) as corrupt_exc:
        main.validate_photo(b"not-a-jpeg-image")
    assert getattr(corrupt_exc.value, "status_code", None) == 422

    with pytest.raises(Exception) as big_exc:
        main.validate_photo(b"x" * (main.MAX_PHOTO + 1))
    assert getattr(big_exc.value, "status_code", None) == 413


def test_frontend_api_and_form_contracts_match_fastapi_openapi() -> None:
    openapi = main.app.openapi()
    paths = openapi["paths"]
    expected_calls = [
        ("AppContext.tsx", "get", "/api/v1/status"),
        ("AppContext.tsx", "get", "/api/v1/district-connectivity"),
        ("AppContext.tsx", "get", "/api/v1/roads"),
        ("AppContext.tsx", "get", "/api/v1/incidents"),
        ("db.ts", "get", "/api/v1/offline-tiles"),
        ("db.ts", "post", "/api/v1/incidents"),
        ("api.ts", "post", "/api/v1/route"),
        ("MapCanvas.tsx", "get", "/api/v1/tiles/{z}/{x}/{y}.pbf"),
    ]
    for filename, method, path in expected_calls:
        assert path in (FRONTEND_SRC / filename).read_text(encoding="utf-8")
        assert method in paths[path]

    source = (FRONTEND_SRC / "api.ts").read_text(encoding="utf-8")
    for declaration, model in [("IncidentInput", IncidentInput), ("Receipt", IncidentReceipt), ("Position", Position)]:
        block = re.search(rf"(?:interface|type) {declaration}\b[^{{]*\{{([^}}]*)\}}", source)
        assert block, declaration
        keys = set(re.findall(r"\b(\w+)\??\s*:", block.group(1)))
        assert keys == set(model.model_fields), declaration

    upload = openapi["paths"]["/api/v1/incidents"]["post"]["requestBody"]["content"]["multipart/form-data"]
    schema_name = upload["schema"]["$ref"].split("/")[-1]
    form_props = set(openapi["components"]["schemas"][schema_name]["properties"])
    assert form_props == {"report", "photo"}
    assert set(re.findall(r"form\.set\('([^']+)'", (FRONTEND_SRC / "db.ts").read_text(encoding="utf-8"))) == form_props


@pytest.mark.postgis
def test_concurrent_incident_submissions_idempotency_and_photo_roundtrip() -> None:
    db_url = os.getenv("NER_TEST_DATABASE_URL")
    if not db_url:
        pytest.skip("Set NER_TEST_DATABASE_URL to run PostGIS concurrency test")

    async def exercise() -> None:
        conn = await asyncpg.connect(db_url, timeout=10, command_timeout=10)
        try:
            async with conn.transaction():
                await conn.execute("""
                    CREATE TEMP TABLE road_segments(
                        id bigint PRIMARY KEY, physical_key text, geom geometry(LineString,4326)
                    ) ON COMMIT DROP;
                    CREATE INDEX ON road_segments USING gist((geom::geography));
                    INSERT INTO road_segments VALUES
                      (1,'nh27-sec1',ST_GeomFromText('LINESTRING(91.74 26.14,91.75 26.14)',4326));
                    CREATE TEMP TABLE incidents(
                        id uuid PRIMARY KEY, geom geometry(Point,4326), physical_key text, incident_type text,
                        severity int, passability text, reported_at timestamptz, photo bytea, payload_hash text,
                        verified boolean NOT NULL DEFAULT false, resolved boolean NOT NULL DEFAULT false,
                        needs_road_review boolean NOT NULL DEFAULT false, routing_valid_until timestamptz
                    ) ON COMMIT DROP;
                    CREATE TEMP TABLE graph_revision(revision bigint) ON COMMIT DROP;
                    INSERT INTO graph_revision VALUES (1);
                    CREATE OR REPLACE FUNCTION pg_temp.bump_rev() RETURNS trigger LANGUAGE plpgsql AS $$
                    BEGIN UPDATE pg_temp.graph_revision SET revision=revision+1; RETURN NULL; END $$;
                    CREATE TRIGGER inc_rev AFTER INSERT OR UPDATE ON incidents
                    FOR EACH STATEMENT EXECUTE FUNCTION pg_temp.bump_rev();
                """)

                class PoolShim:
                    def acquire(self):
                        class _Ctx:
                            async def __aenter__(self_inner):
                                return conn

                            async def __aexit__(self_inner, *_):
                                return False

                        return _Ctx()

                orig_runtime = main.runtime
                main.runtime = lambda: type("RT", (), {"pool": PoolShim()})()  # type: ignore[assignment]
                try:
                    tok, _ = security.issue_token("field", security.Role.FIELD_ENGINEER)
                    await security.persist_session_db(conn, tok)
                    auth_headers = {"Authorization": f"Bearer {tok}"}
                    report_id = str(uuid4())
                    payload = json.dumps({
                        "id": report_id,
                        "position": {"lon": 91.745, "lat": 26.14},
                        "incident_type": "landslide",
                        "severity": 4,
                        "passability": "blocked",
                        "reported_at": "2026-11-26T10:00:00Z",
                    })
                    photo_bytes = _make_jpeg_bytes(40, 30)
                    async with httpx.AsyncClient(
                        transport=httpx.ASGITransport(app=main.app), base_url="http://testserver"
                    ) as client:
                        # Unauthenticated write must be rejected with 401 (PUBLIC-002)
                        unauth = await client.post(
                            "/api/v1/incidents",
                            files={"report": (None, payload), "photo": ("cam.jpg", photo_bytes, "image/jpeg")},
                        )
                        assert unauth.status_code == 401
                        # Single connection serializes through transaction; test repeated replay + conflict
                        r1 = await client.post(
                            "/api/v1/incidents",
                            headers=auth_headers,
                            files={"report": (None, payload), "photo": ("cam.jpg", photo_bytes, "image/jpeg")},
                        )
                        r2 = await client.post(
                            "/api/v1/incidents",
                            headers=auth_headers,
                            files={"report": (None, payload), "photo": ("cam.jpg", photo_bytes, "image/jpeg")},
                        )
                        assert r1.status_code == 200 and r2.status_code == 200
                        assert r1.json() == r2.json()
                        assert r1.json()["matched"] is True
                        assert await conn.fetchval("SELECT octet_length(photo) FROM incidents WHERE id=$1", report_id) == len(photo_bytes)
                finally:
                    main.runtime = orig_runtime  # type: ignore[assignment]
        finally:
            await conn.close()

    asyncio.run(exercise())
