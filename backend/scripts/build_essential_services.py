"""Build and verify the V5 NER essential services SQLite FTS5/R*Tree database, JSON bundle, and PostGIS table."""

from __future__ import annotations

import asyncio
import hashlib
import json
import sys
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path

import asyncpg
from shapely import from_wkb

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from ner.config import DATA, database_url
from ner.datasets import GEOBOUNDARIES_ADM1_META, GEOBOUNDARIES_ADM2_META, load_ner_state_polygons
from ner.essential_services import NER_STATES, build_essential_services_from_pbfs, write_sqlite_places_db
from ner.ingest_ner_geodata import _resolve_geoboundaries_geojson, parse_districts
from ner.regions import get_region_pack


async def load_road_anchors_and_sync_db(records: list[Any], emergency_path: Path) -> list[tuple[float, float, str | None, str | None]]:
    conn = await asyncpg.connect(database_url())
    try:
        rows = await conn.fetch(
            "SELECT ST_X(ST_LineInterpolatePoint(geom, 0.5)) AS lon, ST_Y(ST_LineInterpolatePoint(geom, 0.5)) AS lat, highway_ref, name FROM road_segments"
        )
        return [(float(r["lon"]), float(r["lat"]), r["highway_ref"], r["name"]) for r in rows]
    finally:
        await conn.close()


async def populate_postgis(records: list[Any]) -> None:
    conn = await asyncpg.connect(database_url())
    try:
        sql_path = Path(__file__).resolve().parents[1] / "migrations" / "006_v5_essential_services.sql"
        raw_sql = "\n".join(line for line in sql_path.read_text().splitlines() if not line.startswith("\\"))
        await conn.execute(raw_sql)
        async with conn.transaction():
            await conn.execute("DELETE FROM essential_services")
            await conn.executemany(
                """
                INSERT INTO essential_services(
                    place_id, source_record_id, source_provider, name, local_name, alt_names,
                    category, subcategory, lon, lat, geom, address, district, state_name,
                    phone, phone_verified_type, website, opening_hours, services,
                    vehicle_accessibility, road_association, last_source_update,
                    data_confidence, source_license, source_reference
                ) VALUES (
                    $1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,
                    ST_SetSRID(ST_MakePoint($9, $10), 4326),
                    $11,$12,$13,$14,$15,$16,$17,$18::jsonb,$19,$20,$21,$22,$23,$24
                )
                ON CONFLICT (place_id) DO NOTHING
                """,
                [
                    (
                        r.place_id, r.source_record_id, r.source_provider, r.name, r.local_name,
                        json.dumps(r.alt_names, ensure_ascii=False),
                        r.category, r.subcategory, r.lon, r.lat,
                        r.address, r.district, r.state_name,
                        r.phone, r.phone_verified_type, r.website, r.opening_hours,
                        json.dumps(r.services, ensure_ascii=False),
                        r.vehicle_accessibility, r.road_association, r.last_source_update,
                        r.data_confidence, r.source_license, r.source_reference,
                    )
                    for r in records
                ],
            )
    finally:
        await conn.close()


def main() -> None:
    pack = get_region_pack("ner-all")
    adm1 = _resolve_geoboundaries_geojson(GEOBOUNDARIES_ADM1_META, DATA / "raw" / "india-adm1.geojson")
    adm2 = _resolve_geoboundaries_geojson(GEOBOUNDARIES_ADM2_META, DATA / "raw" / "india-adm2.geojson")
    state_geoms = load_ner_state_polygons(adm1, NER_STATES)
    adm2_payload = json.loads(adm2.read_text(encoding="utf-8"))
    parsed_districts = parse_districts(adm2_payload, pack.bounds, state_geoms)
    district_rows = [(did, dname, st, from_wkb(wkb)) for did, dname, st, wkb in parsed_districts]

    conn_anchors = asyncio.run(load_road_anchors_and_sync_db([], DATA / "v5" / "ner_emergency_contacts.json"))
    pbf_entries = [
        (DATA / "raw" / "north-eastern-zone-latest.osm.pbf", pack.bounds),
        (DATA / "raw" / "eastern-zone-latest.osm.pbf", (88.20, 26.20, 89.90, 27.15)),
    ]
    records = build_essential_services_from_pbfs(pbf_entries, district_rows, conn_anchors)
    asyncio.run(populate_postgis(records))

    out_dir = DATA / "v5"
    out_dir.mkdir(parents=True, exist_ok=True)
    sqlite_path = out_dir / "ner_places_v5.sqlite"
    sqlite_sha = write_sqlite_places_db(records, sqlite_path)

    emergency_path = out_dir / "ner_emergency_contacts.json"
    emergency_contacts = json.loads(emergency_path.read_text(encoding="utf-8"))
    bundle = {
        "version": "5.0",
        "generated_at": datetime.now(UTC).isoformat(),
        "count": len(records),
        "emergency_contacts": emergency_contacts,
        "places": [
            {
                "placeId": r.place_id,
                "sourceRecordId": r.source_record_id,
                "sourceProvider": r.source_provider,
                "name": r.name,
                "localName": r.local_name,
                "altNames": r.alt_names,
                "category": r.category,
                "subcategory": r.subcategory,
                "lon": r.lon,
                "lat": r.lat,
                "address": r.address,
                "district": r.district,
                "state": r.state_name,
                "phone": r.phone,
                "phoneVerifiedType": r.phone_verified_type,
                "website": r.website,
                "openingHours": r.opening_hours,
                "services": r.services,
                "vehicleAccessibility": r.vehicle_accessibility,
                "roadAssociation": r.road_association,
                "lastSourceUpdate": r.last_source_update,
                "dataConfidence": r.data_confidence,
                "sourceLicense": r.source_license,
                "sourceReference": r.source_reference,
            }
            for r in records
        ],
    }
    json_bytes = json.dumps(bundle, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    json_path = out_dir / "ner_essential_services.json"
    json_path.write_bytes(json_bytes)
    json_sha = hashlib.sha256(json_bytes).hexdigest()

    by_cat = Counter(r.category for r in records)
    by_sub = Counter(r.subcategory for r in records)
    by_state = Counter(r.state_name or "Connector/Border" for r in records)
    manifest = {
        "version": "5.0",
        "generated_at": bundle["generated_at"],
        "total_places": len(records),
        "with_phone": sum(1 for r in records if r.phone),
        "with_hours": sum(1 for r in records if r.opening_hours),
        "with_local_name": sum(1 for r in records if r.local_name),
        "sqlite_path": str(sqlite_path),
        "sqlite_size_bytes": sqlite_path.stat().st_size,
        "sqlite_sha256": sqlite_sha,
        "json_path": str(json_path),
        "json_size_bytes": len(json_bytes),
        "json_sha256": json_sha,
        "by_category": dict(by_cat),
        "by_subcategory": dict(by_sub),
        "by_state": dict(by_state),
    }
    (out_dir / "ner_places_manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    from typing import Any
    main()
