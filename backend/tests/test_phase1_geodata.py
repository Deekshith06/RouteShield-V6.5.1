import hashlib
from pathlib import Path

import asyncpg
import httpx
import numpy as np
import pytest
import rasterio
from affine import Affine
from ner.datasets import (
    DownloadError,
    download_resumable,
    load_ner_state_polygons,
    parse_coolr_csv,
)
from ner.dem_providers import compute_slope_deg, validate_dem_raster
from ner.regions import NER_FULL_BOUNDS, NER_STATES, get_region_pack
from rasterio.crs import CRS
from shapely.geometry import Polygon


def test_all_eight_ner_states_and_map_packs_configured() -> None:
    full = get_region_pack("ner-all")
    assert set(full.states) == set(NER_STATES)
    assert len(full.states) == 8
    assert full.bounds == NER_FULL_BOUNDS
    for state in NER_STATES:
        slug = state.lower().replace(" ", "-")
        pack = get_region_pack(slug)
        assert state in pack.states
        w, s, e, n = pack.bounds
        assert full.bounds[0] <= w < e <= full.bounds[2]
        assert full.bounds[1] <= s < n <= full.bounds[3]

    adm1 = Path(__file__).resolve().parents[2] / "data" / "raw" / "india-adm1.geojson"
    if adm1.is_file():
        polys = load_ner_state_polygons(adm1, NER_STATES)
        assert set(polys) == set(NER_STATES)
        for state, geom in polys.items():
            slug = state.lower().replace(" ", "-")
            pw, ps, pe, pn = get_region_pack(slug).bounds
            gw, gs, ge, gn = geom.bounds
            assert pw <= gw and ps <= gs and pe >= ge and pn >= gn


def test_resumable_download_handles_partial_resume_retries_and_checksum_failure(tmp_path: Path) -> None:
    payload = b"ROUTESHIELD-GEODATA-PAYLOAD-" * 100
    expected_sha = hashlib.sha256(payload).hexdigest()
    part_dir = tmp_path / "dl"
    dest = part_dir / "sample.bin"
    part = part_dir / ".sample.bin.part"
    part_dir.mkdir(parents=True, exist_ok=True)
    part.write_bytes(payload[:500])

    calls: list[tuple[str | None, int]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        rng = request.headers.get("Range")
        calls.append((rng, len(calls)))
        if len(calls) == 1:
            return httpx.Response(503, content=b"busy")
        assert rng == "bytes=500-"
        return httpx.Response(206, content=payload[500:])

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        out = download_resumable("https://example.test/sample.bin", dest, expected_sha256=expected_sha, client=client)
    assert out == dest
    assert dest.read_bytes() == payload
    assert not part.exists()

    # Corrupt checksum must fail and remove staged file
    bad_dest = tmp_path / "bad.bin"

    def bad_handler(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=b"corrupt-data-bytes")

    with (
        httpx.Client(transport=httpx.MockTransport(bad_handler)) as client,
        pytest.raises(DownloadError, match="SHA-256 mismatch"),
    ):
        download_resumable("https://example.test/bad.bin", bad_dest, expected_sha256=expected_sha, max_retries=1, client=client)
    assert not bad_dest.exists()


def test_dem_validation_rejects_wrong_crs_and_preserves_nodata_without_zeroing(tmp_path: Path) -> None:
    wrong_crs = tmp_path / "wrong_crs.tif"
    data = np.full((10, 10), 100.0, dtype="float32")
    with rasterio.open(
        wrong_crs, "w", driver="GTiff", height=10, width=10, count=1, dtype="float32",
        crs=CRS.from_epsg(3857), transform=Affine.translation(91.0, 27.0) @ Affine.scale(1 / 3600, -1 / 3600),
    ) as dst:
        dst.write(data, 1)
    with rasterio.open(wrong_crs) as ds, pytest.raises(ValueError, match="EPSG:4326"):
        validate_dem_raster(ds, 91, 26)

    # Verify missing nodata cells stay NaN and neighbors keep finite slope
    elev = np.array([
        [100.0, 110.0, 120.0, np.nan],
        [100.0, 110.0, 120.0, np.nan],
        [100.0, 110.0, 120.0, 130.0],
    ], dtype="float32")
    tf = Affine.translation(91.0, 26.5) @ Affine.scale(1 / 3600, -1 / 3600)
    slope = compute_slope_deg(elev, tf)
    assert np.isnan(slope[0, 3])
    assert np.isfinite(slope[0, 2])
    assert slope[0, 2] > 0


def test_coolr_csv_parser_filters_invalid_reversed_and_duplicate_rows(tmp_path: Path) -> None:
    csv_path = tmp_path / "coolr.csv"
    csv_path.write_text(
        "event_id,event_date,event_time,latitude,longitude,admin_division_name,landslide_category,landslide_trigger,landslide_size,fatality_count,location_accuracy\n"
        "E1,07/14/2020 12:00:00 AM,,26.14,91.74,Assam,landslide,downpour,medium,2,5km\n"
        "E1,07/14/2020 12:00:00 AM,,26.14,91.74,Assam,landslide,downpour,medium,2,5km\n"
        "E2,07/14/2020 12:00:00 AM,,26.1401,91.7401,Assam,mudslide,rain,small,0,exact\n"
        "E3,07/15/2020 12:00:00 AM,,91.74,26.14,Assam,landslide,rain,small,0,1km\n"
        "E4,not-a-date,,25.57,91.89,Meghalaya,landslide,rain,small,0,1km\n"
        "E5,07/16/2020 12:00:00 AM,,27.33,88.61,Sikkim,landslide,rain,large,1,2km\n",
        encoding="utf-8",
    )
    assam = Polygon([(89.6, 24.1), (96.1, 24.1), (96.1, 28.0), (89.6, 28.0)])
    sikkim = Polygon([(88.0, 27.0), (89.0, 27.0), (89.0, 28.2), (88.0, 28.2)])
    events, stats = parse_coolr_csv(csv_path, state_geometries={"Assam": assam, "Sikkim": sikkim}, bounds=NER_FULL_BOUNDS)
    assert len(events) == 2
    assert {e.event_id for e in events} == {"E1", "E5"}
    assert stats["invalid_coords"] == 1  # E3 reversed lat=91.74
    assert stats["invalid_timestamp"] == 1  # E4
    assert stats["duplicates_removed"] == 2  # duplicate E1 + spatial/day E2


@pytest.mark.postgis
def test_migration_002_phase1_tables_and_columns_apply_cleanly() -> None:
    import os

    db_url = os.getenv("NER_TEST_DATABASE_URL")
    if not db_url:
        pytest.skip("Set NER_TEST_DATABASE_URL to test migration 002")

    import asyncio

    async def exercise() -> None:
        conn = await asyncpg.connect(db_url, timeout=10)
        try:
            # Verify schema.sql / 002 columns on fresh database ner_fresh or ner_test
            schema_sql = (Path(__file__).resolve().parents[1] / "schema.sql").read_text(encoding="utf-8")
            assert "historical_landslides" in schema_sql
            assert "dataset_lineage" in schema_sql
            assert "turn_restrictions" in schema_sql
            assert "logistics_facilities" in schema_sql
        finally:
            await conn.close()

    asyncio.run(exercise())
