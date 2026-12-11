import argparse
import asyncio
import hashlib
import json
import logging
import math
import os
from collections import defaultdict
from pathlib import Path
from typing import NamedTuple

import asyncpg
import numpy as np
import osmnx as ox
from pyproj import Geod
from shapely import from_wkb, union_all
from shapely.geometry import LineString, MultiPolygon, box, shape
from shapely.geometry.base import BaseGeometry

from .config import DATA, GEOGRAPHY_LOCK, MIN_TERRAIN_COVERAGE, database_url
from .data_files import atomic_data_file
from .datasets import (
    GEOBOUNDARIES_ADM1_META,
    GEOBOUNDARIES_ADM2_META,
    GEOFABRIK_URLS,
    NASA_COOLR_CSV_URL,
    DatasetArtifact,
    LandslideEvent,
    download_resumable,
    load_ner_state_polygons,
    parse_coolr_csv,
    sha256_file,
    write_manifest,
)
from .dem_providers import DemProvider, load_terrain_tile, prefetch_dem_tiles
from .ml_hazard_model import load_model_with_digest, refresh
from .osm_pbf import LogisticsFacilityRecord, TurnRestrictionRecord, extract_from_pbf
from .regions import RegionPack, get_region_pack

ROAD_FILTER = (
    '["highway"~"^(motorway|trunk|primary|secondary|tertiary)(_link)?$"]'
    '["area"!="yes"]["access"!~"^(no|private)$"]["motor_vehicle"!="no"]["motorcar"!="no"]'
)
GEOD = Geod(ellps="WGS84")
CORRIDOR_REF = r"NH[ -]?(6|27|29)([^0-9]|$)"
LOG = logging.getLogger(__name__)


class RoadRecord(NamedTuple):
    source: int
    target: int
    edge_key: int
    osm_id: list[int]
    physical_key: str
    name: str | None
    highway_type: str
    highway_ref: str | None
    wkb: bytes
    length_m: float
    base_speed_kmh: float
    slope_deg: float | None
    elevation_m: float | None
    terrain_coverage: float
    dem_source: str | None
    oneway: bool
    bridge: bool
    tunnel: bool
    layer: int
    maxweight_t: float | None
    maxheight_m: float | None
    hgv_allowed: bool


DEM_BOUNDARY_EPS = 0.001


def _candidate_tiles_for_point(lon: float, lat: float) -> list[tuple[int, int]]:
    base_x, base_y = math.floor(lon), math.floor(lat)
    xs = [base_x]
    ys = [base_y]
    if abs(lon - round(lon)) <= DEM_BOUNDARY_EPS:
        for alt_x in (math.floor(lon + DEM_BOUNDARY_EPS), math.floor(lon - DEM_BOUNDARY_EPS)):
            if alt_x not in xs:
                xs.append(alt_x)
    if abs(lat - round(lat)) <= DEM_BOUNDARY_EPS:
        for alt_y in (math.floor(lat + DEM_BOUNDARY_EPS), math.floor(lat - DEM_BOUNDARY_EPS)):
            if alt_y not in ys:
                ys.append(alt_y)
    return [(tx, ty) for tx in xs for ty in ys]


def terrain_profile(line: LineString, length: float) -> tuple[list[tuple[int, int]], list[tuple[float, float]]]:
    n_pts = math.ceil(length / 30) + 1
    samples = [
        (pt.x, pt.y)
        for pt in (line.interpolate(i / (n_pts - 1), normalized=True) for i in range(n_pts))
    ]
    return [(math.floor(lon), math.floor(lat)) for lon, lat in samples], samples


def parse_districts(
    payload: object,
    bounds: tuple[float, float, float, float] | None = None,
    state_geoms: dict[str, BaseGeometry] | None = None,
) -> list[tuple[str, str, str | None, bytes]]:
    if (
        not isinstance(payload, dict)
        or payload.get("type") != "FeatureCollection"
        or not isinstance(payload.get("features"), list)
    ):
        raise ValueError("District download must be a GeoJSON FeatureCollection")
    extent = box(*(bounds if bounds is not None else (-180.0, -90.0, 180.0, 90.0)))
    output: list[tuple[str, str, str | None, bytes]] = []
    used_ids: set[str] = set()
    for feature in payload["features"]:
        properties = feature["properties"]
        identifier, name = properties["shapeID"], properties["shapeName"]
        if not isinstance(identifier, str) or not identifier or not isinstance(name, str) or not name:
            raise ValueError("Invalid district identifiers")
        if identifier in used_ids:
            raise ValueError(f"Duplicate district identifier {identifier}")
        used_ids.add(identifier)
        geom = shape(feature["geometry"])
        if geom.geom_type not in {"Polygon", "MultiPolygon"} or geom.is_empty:
            raise ValueError(f"Invalid polygonal geometry for district {identifier}")
        if not geom.intersects(extent):
            continue
        matched_state: str | None = None
        if state_geoms:
            pt = geom.representative_point()
            for sname, sgeom in state_geoms.items():
                if sgeom.covers(pt):
                    matched_state = sname
                    break
            if matched_state is None:
                # Check intersection overlap for coastal/border districts
                best_area = 0.0
                for sname, sgeom in state_geoms.items():
                    if geom.intersects(sgeom):
                        area = geom.intersection(sgeom).area
                        if area > best_area:
                            best_area = area
                            matched_state = sname
                if best_area == 0.0:
                    continue
        multi = geom if isinstance(geom, MultiPolygon) else MultiPolygon([geom])
        output.append((identifier, name, matched_state, multi.wkb))
    if not output:
        raise ValueError("No district boundaries intersect the road import area")
    return output


def _resolve_geoboundaries_geojson(meta_url: str, destination: Path) -> Path:
    if destination.is_file() and destination.stat().st_size > 1000:
        return destination
    import httpx

    with httpx.Client(timeout=60, follow_redirects=True) as http:
        meta = http.get(meta_url)
        meta.raise_for_status()
        dl_url = meta.json()["gjDownloadURL"]
    return download_resumable(dl_url, destination, min_bytes=1000, timeout_sec=180)


def district_records(pack: RegionPack) -> tuple[list[tuple[str, str, str | None, bytes]], dict[str, BaseGeometry], Path, Path]:
    adm1_path = _resolve_geoboundaries_geojson(GEOBOUNDARIES_ADM1_META, DATA / "raw" / "india-adm1.geojson")
    adm2_path = _resolve_geoboundaries_geojson(GEOBOUNDARIES_ADM2_META, DATA / "raw" / "india-adm2.geojson")
    state_geoms = load_ner_state_polygons(adm1_path, pack.states)
    payload = json.loads(adm2_path.read_text(encoding="utf-8"))
    return parse_districts(payload, pack.bounds, state_geoms), state_geoms, adm1_path, adm2_path


def _sample_dem(
    roads: list[RoadRecord],
    expected_samples: list[int],
    tile_samples: dict[tuple[int, int], list[tuple[int, float, float]]],
    dem_provider: DemProvider,
) -> list[RoadRecord]:
    needed_tiles: set[tuple[int, int]] = set(tile_samples)
    boundary_fallbacks: dict[tuple[int, float, float], list[tuple[int, int]]] = {}
    for points in tile_samples.values():
        for index, lon, lat in points:
            cands = _candidate_tiles_for_point(lon, lat)
            if len(cands) > 1:
                needed_tiles.update(cands)
                boundary_fallbacks[(index, lon, lat)] = cands
    available = prefetch_dem_tiles(needed_tiles, provider=dem_provider)
    elevations: list[list[float]] = [[] for _ in roads]
    slopes: list[list[float]] = [[] for _ in roads]
    sources: list[set[str]] = [set() for _ in roads]
    missed_boundary: list[tuple[int, float, float]] = []
    for (x, y), points in sorted(tile_samples.items()):
        loaded = load_terrain_tile(x, y, provider=dem_provider) if (x, y) in available else None
        for index, lon, lat in points:
            matched = False
            if loaded is not None:
                elevation, slope, inverse, src_name = loaded
                col, row = inverse * (lon, lat)
                r, c = math.floor(row), math.floor(col)
                if (
                    0 <= r < slope.shape[0]
                    and 0 <= c < slope.shape[1]
                    and np.isfinite(slope[r, c])
                    and np.isfinite(elevation[r, c])
                ):
                    elevations[index].append(float(elevation[r, c]))
                    slopes[index].append(float(slope[r, c]))
                    sources[index].add(src_name)
                    matched = True
            if not matched and (index, lon, lat) in boundary_fallbacks:
                missed_boundary.append((index, lon, lat))

    for index, lon, lat in missed_boundary:
        for alt_x, alt_y in boundary_fallbacks[(index, lon, lat)]:
            if (alt_x, alt_y) not in available:
                continue
            elevation, slope, inverse, src_name = load_terrain_tile(alt_x, alt_y, provider=dem_provider)
            col, row = inverse * (lon, lat)
            r, c = math.floor(row), math.floor(col)
            if (
                0 <= r < slope.shape[0]
                and 0 <= c < slope.shape[1]
                and np.isfinite(slope[r, c])
                and np.isfinite(elevation[r, c])
            ):
                elevations[index].append(float(elevation[r, c]))
                slopes[index].append(float(slope[r, c]))
                sources[index].add(src_name)
                break

    updated: list[RoadRecord] = []
    for index, road in enumerate(roads):
        heights = elevations[index]
        gradients = slopes[index]
        expected = expected_samples[index]
        coverage = len(gradients) / expected if expected > 0 else 0.0
        updated.append(
            road._replace(
                slope_deg=float(np.percentile(gradients, 90)) if coverage >= MIN_TERRAIN_COVERAGE else None,
                elevation_m=float(np.median(heights)) if heights else None,
                terrain_coverage=float(coverage),
                dem_source=",".join(sorted(sources[index])) if sources[index] else None,
            )
        )
    unscored = sum(row.slope_deg is None for row in updated)
    if unscored:
        LOG.warning("%d/%d edges have insufficient DEM coverage for hazard scoring", unscored, len(updated))
    return updated


def road_records_overpass(
    districts: list[tuple[str, str, str | None, bytes]],
    pack: RegionPack,
    dem_provider: DemProvider,
    skip_dem: bool = False,
) -> list[RoadRecord]:
    ox.settings.use_cache = True
    ox.settings.cache_folder = DATA / "osm-cache"
    ox.settings.requests_timeout = 300
    ox.settings.overpass_url = os.getenv("OSMNX_OVERPASS_URL", ox.settings.overpass_url)
    footprint = union_all([from_wkb(blob).buffer(0) for _, _, _, blob in districts]).intersection(box(*pack.bounds)).buffer(0)
    if footprint.is_empty:
        raise ValueError("No polygonal OSM import footprint")
    graph = ox.graph_from_polygon(
        footprint, network_type="drive", custom_filter=ROAD_FILTER, simplify=False, retain_all=True
    )
    graph = ox.routing.add_edge_speeds(
        graph,
        hwy_speeds={
            "motorway": 85, "trunk": 65, "primary": 55, "secondary": 45, "tertiary": 35,
            "motorway_link": 45, "trunk_link": 35, "primary_link": 30,
            "secondary_link": 25, "tertiary_link": 20,
        },
        fallback=35,
    )
    output: list[RoadRecord] = []
    expected_samples: list[int] = []
    tile_samples: dict[tuple[int, int], list[tuple[int, float, float]]] = defaultdict(list)
    for u, v, key, edge in graph.edges(keys=True, data=True):
        start, finish = ((graph.nodes[node]["x"], graph.nodes[node]["y"]) for node in (u, v))
        line = edge.get("geometry") or LineString((start, finish))
        if line.coords[0][:2] != start and line.coords[-1][:2] == start:
            line = LineString(list(line.coords)[::-1])
        if line.coords[0][:2] != start or line.coords[-1][:2] != finish:
            raise ValueError(f"OSM edge geometry disagrees with node IDs {(u, v, key)}")
        length = max(GEOD.geometry_length(line), GEOD.inv(*start, *finish)[2])
        if length <= 0:
            continue
        values = edge["osmid"]
        osm_ids = sorted(set(values if isinstance(values, list) else [values]))
        coords = tuple(line.coords)
        canonical = min(coords, coords[::-1])
        physical_key = hashlib.sha256(
            repr((tuple(osm_ids), min(u, v), max(u, v), canonical)).encode("utf-8")
        ).hexdigest()

        def tag(name: str, row: dict[str, object] = edge) -> str | None:
            value = row.get(name)
            return "; ".join(map(str, value)) if isinstance(value, list) else (str(value) if value is not None else None)

        highway_type = tag("highway")
        if not highway_type:
            raise ValueError(f"OSM edge {(u, v, key)} lacks a highway tag")
        row_index = len(output)
        output.append(
            RoadRecord(
                u, v, key, osm_ids, physical_key, tag("name"), highway_type, tag("ref"),
                line.wkb, float(length), float(max(5.0, min(130.0, edge["speed_kph"]))),
                None, None, 0.0, None, bool(edge.get("oneway", False)), False, False, 0, None, None, True,
            )
        )
        tiles, samples = terrain_profile(line, length)
        expected_samples.append(len(samples))
        for tile, (lon, lat) in zip(tiles, samples, strict=True):
            tile_samples[tile].append((row_index, lon, lat))
    if not output:
        raise RuntimeError("OSM returned no usable road segments")
    return output if skip_dem else _sample_dem(output, expected_samples, tile_samples, dem_provider)


def road_records_pbf(
    state_geoms: dict[str, BaseGeometry],
    pack: RegionPack,
    dem_provider: DemProvider,
    skip_dem: bool = False,
) -> tuple[list[RoadRecord], list[TurnRestrictionRecord], list[LogisticsFacilityRecord], list[Path]]:
    pbf_paths: list[Path] = []
    zone_bboxes: list[tuple[float, float, float, float]] = []
    for zone in pack.geofabrik_zones:
        dest = DATA / "raw" / f"{zone}-latest.osm.pbf"
        download_resumable(GEOFABRIK_URLS[zone], dest, min_bytes=1_000_000, timeout_sec=300)
        pbf_paths.append(dest)
        # Scope eastern-zone strictly to the North Bengal Siliguri-Alipurduar NH-10/NH-27 corridor connecting Sikkim to Assam
        zone_bboxes.append((88.20, 26.20, 89.90, 27.15) if zone == "eastern-zone" else pack.bounds)
    # Include the narrow NH-10 / NH-27 Siliguri-Alipurduar connector between Sikkim and Assam when building full NER
    geoms = list(state_geoms.values())
    if pack.id == "ner-all":
        geoms.append(box(88.20, 26.20, 89.90, 27.15))
    footprint = union_all(geoms).intersection(box(*pack.bounds)).buffer(0)
    extracted_edges, restrictions, facilities = extract_from_pbf(pbf_paths, footprint, zone_bboxes=zone_bboxes)
    if not extracted_edges:
        raise RuntimeError(f"No road segments extracted from PBFs for region {pack.id}")

    output: list[RoadRecord] = []
    expected_samples: list[int] = []
    tile_samples: dict[tuple[int, int], list[tuple[int, float, float]]] = defaultdict(list)
    for idx, e in enumerate(extracted_edges):
        output.append(
            RoadRecord(
                e.source, e.target, e.edge_key, e.osm_id, e.physical_key, e.name, e.highway_type,
                e.highway_ref, e.line.wkb, e.length_m, e.base_speed_kmh,
                None, None, 0.0, None, e.oneway, e.bridge, e.tunnel, e.layer,
                e.maxweight_t, e.maxheight_m, e.hgv_allowed,
            )
        )
        tiles, samples = terrain_profile(e.line, e.length_m)
        expected_samples.append(len(samples))
        for tile, (lon, lat) in zip(tiles, samples, strict=True):
            tile_samples[tile].append((idx, lon, lat))
    if not skip_dem:
        output = _sample_dem(output, expected_samples, tile_samples, dem_provider)
    return output, restrictions, facilities, pbf_paths


async def ingest(
    roads: list[RoadRecord],
    districts: list[tuple[str, str, str | None, bytes]],
    restrictions: list[TurnRestrictionRecord],
    facilities: list[LogisticsFacilityRecord],
    landslides: list[LandslideEvent],
    landslide_sha: str,
    lineage: list[DatasetArtifact],
    pack: RegionPack,
    weather: bool,
) -> None:
    conn = await asyncpg.connect(database_url())
    try:
        async with conn.transaction():
            await conn.execute("SELECT pg_advisory_xact_lock($1::bigint)", GEOGRAPHY_LOCK)
            await conn.executemany(
                """
                INSERT INTO districts(id, name, state_name, geom)
                VALUES($1, $2, $3, ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_GeomFromWKB($4,4326)),3)))
                ON CONFLICT(id) DO UPDATE SET name=excluded.name, state_name=excluded.state_name, geom=excluded.geom
                """,
                districts,
            )
            await conn.execute(
                """
                CREATE TEMP TABLE ingest_stage(
                    source bigint, target bigint, edge_key integer, osm_id bigint[],
                    physical_key text, name text, highway_type text, highway_ref text, wkb bytea,
                    length_m float8, base_speed_kmh real, slope_deg real, elevation_m real,
                    terrain_coverage real, dem_source text, oneway boolean, bridge boolean,
                    tunnel boolean, layer smallint, maxweight_t real, maxheight_m real, hgv_allowed boolean,
                    PRIMARY KEY(source, target, edge_key)
                ) ON COMMIT DROP
                """
            )
            await conn.copy_records_to_table("ingest_stage", records=roads)
            await conn.execute("CREATE INDEX ON ingest_stage(physical_key)")
            await conn.execute(
                """
                INSERT INTO orphaned_road_closures(physical_key, geom)
                SELECT DISTINCT ON (r.physical_key) r.physical_key, r.geom
                FROM road_segments r WHERE r.is_blocked AND NOT EXISTS (
                    SELECT 1 FROM ingest_stage i WHERE i.physical_key=r.physical_key
                ) ORDER BY r.physical_key, r.id
                ON CONFLICT(physical_key) DO UPDATE SET geom=excluded.geom,
                    detected_at=transaction_timestamp(), reconciled_at=NULL
                WHERE orphaned_road_closures.reconciled_at IS NOT NULL
                """
            )
            await conn.execute(
                """
                CREATE TEMP TABLE ingest_direct_closures ON COMMIT DROP AS
                SELECT DISTINCT physical_key FROM road_segments WHERE is_blocked
                """
            )
            await conn.execute("CREATE UNIQUE INDEX ON ingest_direct_closures(physical_key)")
            await conn.execute(
                """
                INSERT INTO road_segments(
                    source, target, edge_key, osm_id, physical_key, name, highway_type,
                    highway_ref, geom, length_m, base_speed_kmh, slope_deg, elevation_m,
                    terrain_coverage, dem_source, oneway, bridge, tunnel, layer,
                    maxweight_t, maxheight_m, hgv_allowed, district_id, is_blocked
                )
                SELECT
                    s.source, s.target, s.edge_key, s.osm_id, s.physical_key, s.name, s.highway_type,
                    s.highway_ref, g.geom, s.length_m, s.base_speed_kmh, s.slope_deg, s.elevation_m,
                    s.terrain_coverage, s.dem_source, s.oneway, s.bridge, s.tunnel, s.layer,
                    s.maxweight_t, s.maxheight_m, s.hgv_allowed, d.id,
                    c.physical_key IS NOT NULL
                FROM ingest_stage s
                LEFT JOIN ingest_direct_closures c USING(physical_key)
                CROSS JOIN LATERAL (SELECT ST_GeomFromWKB(s.wkb, 4326) AS geom) g
                LEFT JOIN LATERAL (
                    SELECT id FROM districts
                    WHERE id=ANY($1::text[]) AND ST_Covers(geom, ST_LineInterpolatePoint(g.geom, 0.5))
                    ORDER BY id LIMIT 1
                ) d ON true
                ON CONFLICT(source, target, edge_key) DO UPDATE SET
                    osm_id=excluded.osm_id, physical_key=excluded.physical_key, name=excluded.name,
                    highway_type=excluded.highway_type, highway_ref=excluded.highway_ref,
                    geom=excluded.geom, length_m=excluded.length_m, base_speed_kmh=excluded.base_speed_kmh,
                    slope_deg=excluded.slope_deg, elevation_m=excluded.elevation_m,
                    terrain_coverage=excluded.terrain_coverage, dem_source=excluded.dem_source,
                    oneway=excluded.oneway, bridge=excluded.bridge, tunnel=excluded.tunnel,
                    layer=excluded.layer, maxweight_t=excluded.maxweight_t, maxheight_m=excluded.maxheight_m,
                    hgv_allowed=excluded.hgv_allowed, district_id=excluded.district_id,
                    rainfall_mm_24h=NULL, forecast_mm_24h=NULL, soil_saturation_index=NULL,
                    weather_grid_deg=NULL, flood_discharge_m3s=NULL, flood_hazard_score=NULL,
                    risk_score=NULL, weather_at=NULL, weather_requested_at=NULL,
                    hazard_model_sha256=NULL, is_blocked=excluded.is_blocked
                """,
                [district[0] for district in districts],
            )
            await conn.execute(
                """
                DELETE FROM road_segments r WHERE NOT EXISTS (
                    SELECT 1 FROM ingest_stage s WHERE (s.source, s.target, s.edge_key)=(r.source, r.target, r.edge_key)
                )
                """
            )
            await conn.execute("DELETE FROM turn_restrictions")
            if restrictions:
                await conn.executemany(
                    """
                    INSERT INTO turn_restrictions(
                        osm_relation_id, from_osm_way, via_osm_node, to_osm_way,
                        restriction_type, via_kind, via_osm_ways, applies_to_vehicle
                    )
                    VALUES($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING
                    """,
                    [
                        (
                            r.osm_relation_id,
                            r.from_osm_way,
                            r.via_osm_node,
                            r.to_osm_way,
                            r.restriction_type,
                            r.via_kind,
                            list(r.via_osm_ways),
                            r.applies_to_vehicle,
                        )
                        for r in restrictions
                    ],
                )
            await conn.execute("DELETE FROM logistics_facilities")
            if facilities:
                await conn.executemany(
                    """
                    INSERT INTO logistics_facilities(osm_id, facility_type, name, state_name, district_id, geom)
                    SELECT $1, $2, $3, d.state_name, d.id, p.geom
                    FROM (SELECT ST_SetSRID(ST_MakePoint($4, $5), 4326) AS geom) p
                    LEFT JOIN LATERAL (
                        SELECT id, state_name FROM districts WHERE ST_Covers(geom, p.geom) ORDER BY id LIMIT 1
                    ) d ON true
                    ON CONFLICT (osm_id, facility_type) DO UPDATE SET name=excluded.name, state_name=excluded.state_name, district_id=excluded.district_id
                    """,
                    [(f.osm_id, f.facility_type, f.name, f.lon, f.lat) for f in facilities],
                )
            if landslides:
                await conn.executemany(
                    """
                    INSERT INTO historical_landslides(
                        event_id, source, event_date, state_name, district_id,
                        landslide_category, landslide_trigger, landslide_size,
                        fatality_count, location_accuracy_m, geom, dataset_sha256
                    )
                    SELECT $1, $2, $3, COALESCE($4, d.state_name), d.id, $5, $6, $7, $8, $9, p.geom, $10
                    FROM (SELECT ST_SetSRID(ST_MakePoint($11, $12), 4326) AS geom) p
                    LEFT JOIN LATERAL (
                        SELECT id, state_name FROM districts WHERE ST_Covers(geom, p.geom) ORDER BY id LIMIT 1
                    ) d ON true
                    ON CONFLICT(event_id) DO UPDATE SET
                        state_name=excluded.state_name, district_id=excluded.district_id, dataset_sha256=excluded.dataset_sha256
                    """,
                    [
                        (
                            ev.event_id, ev.source, ev.event_date, ev.state_name,
                            ev.landslide_category, ev.landslide_trigger, ev.landslide_size,
                            ev.fatality_count, ev.location_accuracy_m, landslide_sha, ev.lon, ev.lat,
                        )
                        for ev in landslides
                    ],
                )
            for item in lineage:
                await conn.execute(
                    """
                    INSERT INTO dataset_lineage(dataset_key, source_url, license, sha256, record_count, coverage_bounds, region_pack, metadata)
                    VALUES($1, $2, $3, $4, $5, $6, $7, $8)
                    """,
                    item.dataset_key, item.source_url, item.license, item.sha256,
                    item.record_count or 0, list(pack.bounds), pack.id,
                    json.dumps({"local_path": item.local_path, "notes": item.notes}),
                )
            await conn.execute(
                """
                UPDATE incidents i SET physical_key=NULL, needs_road_review=true
                WHERE NOT i.resolved AND i.physical_key IS NOT NULL AND NOT EXISTS (
                    SELECT 1 FROM road_segments r WHERE r.physical_key=i.physical_key
                )
                """
            )
            await conn.execute("UPDATE geography_generation SET value=value+1 WHERE singleton")
        print(
            f"Imported {len(roads):,} directed edges, {len(districts)} districts, "
            f"{len(restrictions):,} turn restrictions, {len(facilities):,} facilities, "
            f"{len(landslides):,} historical landslides (region={pack.id})"
        )
        for row in await conn.fetch(
            """
            SELECT highway_ref, count(*) AS directed_edges FROM road_segments
            WHERE highway_ref ~* $1 GROUP BY highway_ref ORDER BY highway_ref
            """,
            CORRIDOR_REF,
        ):
            print(dict(row))
        if weather:
            model, digest = load_model_with_digest()
            print(f"Updated weather for {await refresh(conn, model, digest):,} edges")
    finally:
        await conn.close()


def export_road_midpoints(
    roads: list[RoadRecord],
    state_geometries: dict[str, BaseGeometry],
    output_path: Path,
    *,
    max_points: int = 8000,
) -> int:
    """Export deterministic deduplicated [lon, lat, state] road midpoints for ML background sampling."""
    seen: set[str] = set()
    points: list[list[float | str]] = []
    ordered_states = list(state_geometries.items())
    for r in roads:
        if r.physical_key in seen:
            continue
        seen.add(r.physical_key)
        mid = from_wkb(r.wkb).interpolate(0.5, normalized=True)
        matched_state = next((st for st, geom in ordered_states if geom.covers(mid)), None)
        if matched_state is not None:
            points.append([round(float(mid.x), 7), round(float(mid.y), 7), matched_state])
    if len(points) > max_points:
        step = len(points) / max_points
        points = [points[int(i * step)] for i in range(max_points)]
    with atomic_data_file(output_path) as tmp_out:
        tmp_out.write_text(json.dumps(points), encoding="utf-8")
    return len(points)


def main() -> None:
    parser = argparse.ArgumentParser(description="Import 8-state NER OSM, 30m DEM, geoBoundaries, and NASA COOLR data")
    parser.add_argument("--region", default="ner-all", help="Region pack ID (e.g. ner-all, ner-central-corridor, sikkim)")
    parser.add_argument("--osm-source", choices=("pbf", "overpass"), default="pbf")
    parser.add_argument("--dem-provider", choices=("auto", "local", "copernicus", "opentopography"), default="auto")
    parser.add_argument("--skip-dem", action="store_true", help="Skip DEM raster sampling (for fast topology-only checks)")
    parser.add_argument("--geography-only", action="store_true")
    parser.add_argument("--export-midpoints", action="store_true", help="Export data/raw/ner_road_midpoints.json from road segments")
    parser.add_argument(
        "--manifest-out",
        default=str(Path(__file__).resolve().parents[2] / "artifacts" / "dataset-manifests" / "ner_geodata_manifest.json"),
    )
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO)
    logging.getLogger("httpx").setLevel(logging.WARNING)

    pack = get_region_pack(args.region)
    districts, state_geoms, adm1_path, adm2_path = district_records(pack)

    coolr_path = download_resumable(NASA_COOLR_CSV_URL, DATA / "raw" / "nasa_glc_coolr.csv", min_bytes=10_000)
    coolr_sha = sha256_file(coolr_path)
    landslides, coolr_stats = parse_coolr_csv(coolr_path, state_geometries=state_geoms, bounds=pack.bounds)
    LOG.info("NASA COOLR stats for %s: %s", pack.id, coolr_stats)

    lineage: list[DatasetArtifact] = [
        DatasetArtifact("geoBoundaries-IND-ADM1", GEOBOUNDARIES_ADM1_META, "CC BY 4.0", str(adm1_path), sha256_file(adm1_path), adm1_path.stat().st_size, len(state_geoms)),
        DatasetArtifact("geoBoundaries-IND-ADM2", GEOBOUNDARIES_ADM2_META, "CC BY 4.0", str(adm2_path), sha256_file(adm2_path), adm2_path.stat().st_size, len(districts)),
        DatasetArtifact("NASA-GLC-COOLR", NASA_COOLR_CSV_URL, "CC0 / Public Domain (NASA Open Data)", str(coolr_path), coolr_sha, coolr_path.stat().st_size, len(landslides), notes=json.dumps(coolr_stats)),
    ]

    restrictions: list[TurnRestrictionRecord] = []
    facilities: list[LogisticsFacilityRecord] = []
    if args.osm_source == "pbf":
        roads, restrictions, facilities, pbfs = road_records_pbf(state_geoms, pack, args.dem_provider, skip_dem=args.skip_dem)
        for pbf in pbfs:
            zone = pbf.name.replace("-latest.osm.pbf", "")
            lineage.append(
                DatasetArtifact(
                    f"geofabrik-{zone}",
                    GEOFABRIK_URLS[zone],
                    "ODbL 1.0",
                    str(pbf),
                    sha256_file(pbf),
                    pbf.stat().st_size,
                    len(roads),
                )
            )
    else:
        roads = road_records_overpass(districts, pack, args.dem_provider, skip_dem=args.skip_dem)

    with atomic_data_file(Path(args.manifest_out)) as tmp_manifest:
        write_manifest(lineage, tmp_manifest)

    if args.export_midpoints or args.region == "ner-all":
        mid_count = export_road_midpoints(roads, state_geoms, DATA / "raw" / "ner_road_midpoints.json")
        LOG.info("Exported %s deterministic road midpoints to %s", mid_count, DATA / "raw" / "ner_road_midpoints.json")

    asyncio.run(
        ingest(
            roads, districts, restrictions, facilities, landslides, coolr_sha, lineage, pack, not args.geography_only
        )
    )


if __name__ == "__main__":
    main()
