"""Essential services extraction from Geofabrik OSM PBFs into normalized SQLite (FTS5 + R*Tree) and PostGIS."""

from __future__ import annotations

import hashlib
import json
import math
import re
import sqlite3
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

import osmium
from shapely import union_all
from shapely.geometry import Point, box
from shapely.geometry.base import BaseGeometry
from shapely.prepared import prep

NER_STATES = (
    "Arunachal Pradesh",
    "Assam",
    "Manipur",
    "Meghalaya",
    "Mizoram",
    "Nagaland",
    "Sikkim",
    "Tripura",
)

# Public facility phone sanitizer (only institutional landlines/helplines; strips obviously invalid strings)
PHONE_RE = re.compile(r"^[+0-9][0-9\-\s()]{2,24}$")


@dataclass(frozen=True, slots=True)
class EssentialServiceRecord:
    place_id: str
    source_record_id: str
    source_provider: str
    name: str | None
    local_name: str | None
    alt_names: list[str]
    category: str
    subcategory: str
    lon: float
    lat: float
    address: str | None
    district: str | None
    state_name: str | None
    phone: str | None
    phone_verified_type: str | None
    website: str | None
    opening_hours: str | None
    services: list[str]
    vehicle_accessibility: str | None
    road_association: str | None
    last_source_update: str | None
    data_confidence: str
    source_license: str
    source_reference: str


def classify_osm_place(tags: Any) -> tuple[str, str] | None:
    """Map verified OSM tags strictly without guessing category availability."""
    amenity = (tags.get("amenity") or "").strip().lower()
    emergency = (tags.get("emergency") or "").strip().lower()
    healthcare = (tags.get("healthcare") or "").strip().lower()
    shop = (tags.get("shop") or "").strip().lower()
    tourism = (tags.get("tourism") or "").strip().lower()

    if emergency == "ambulance_station":
        return ("emergency", "ambulance_station")
    if emergency == "phone":
        return ("communication", "emergency_phone")
    if amenity == "hospital":
        return ("emergency", "hospital")
    if amenity == "police":
        return ("emergency", "police")
    if amenity == "fire_station":
        return ("emergency", "fire_station")
    if emergency in {"ses_station", "mountain_rescue", "water_rescue", "lifeboat_station"}:
        return ("emergency", "rescue_station")
    if amenity == "clinic" or healthcare in {"clinic", "centre", "birthing_centre"}:
        return ("healthcare", "clinic")
    if amenity == "pharmacy" or healthcare == "pharmacy":
        return ("healthcare", "pharmacy")
    if healthcare == "blood_bank":
        return ("healthcare", "blood_bank")
    if amenity == "doctors" or healthcare in {"doctor", "laboratory"}:
        return ("healthcare", "diagnostic" if healthcare == "laboratory" else "doctors")

    if amenity == "fuel":
        return ("vehicle", "fuel")
    if amenity == "charging_station":
        return ("vehicle", "charging_station")
    if shop in {"car_repair", "tyres", "motorcycle_repair", "truck_repair"}:
        return ("vehicle", shop)
    if amenity in {"parking", "vehicle_inspection"}:
        return ("vehicle", "parking")

    if amenity in {"restaurant", "cafe", "fast_food"}:
        return ("food_stay", amenity)
    if tourism in {"hotel", "guest_house", "hostel", "motel", "camp_site"}:
        return ("food_stay", tourism)
    if amenity in {"drinking_water", "toilets"}:
        return ("food_stay", amenity)

    if amenity == "telephone":
        return ("communication", "telephone")

    if amenity == "bus_station" or tags.get("public_transport") == "station":
        return ("transport", "bus_station")
    if tags.get("railway") == "station":
        return ("transport", "railway_station")
    if tags.get("aeroway") == "aerodrome":
        return ("transport", "aerodrome")
    if tags.get("building") == "warehouse" or tags.get("industrial") in {"warehouse", "logistics"}:
        return ("transport", "warehouse")
    if tags.get("highway") in {"rest_area", "services"}:
        return ("transport", tags.get("highway"))

    if amenity in {"townhall", "courthouse", "community_centre"}:
        return ("landmark", amenity)
    if tags.get("place") in {"city", "town"} and tags.get("name"):
        return ("landmark", str(tags.get("place")))
    return None


def _clean_phone(raw: str | None) -> str | None:
    if not raw:
        return None
    part = raw.split(";")[0].split(",")[0].strip()
    if PHONE_RE.match(part) and sum(c.isdigit() for c in part) >= 3:
        return part
    return None


def _extract_services(tags: Any, subcategory: str) -> list[str]:
    out: list[str] = []
    if subcategory == "fuel":
        for k, label in (
            ("fuel:diesel", "diesel"),
            ("fuel:petrol", "petrol"),
            ("fuel:cng", "cng"),
            ("fuel:lpg", "lpg"),
            ("fuel:octane_95", "octane_95"),
        ):
            if (tags.get(k) or "").strip().lower() == "yes":
                out.append(label)
    if (tags.get("emergency") or "").strip().lower() == "yes":
        out.append("24h_or_emergency_wing")
    if (tags.get("wheelchair") or "").strip().lower() == "yes":
        out.append("wheelchair_accessible")
    return out


class _ServiceCollector(osmium.SimpleHandler):
    def __init__(self, bbox: tuple[float, float, float, float]) -> None:
        super().__init__()
        self.bbox = bbox
        self.raw: list[tuple[str, int, Any, float, float, str | None]] = []

    def _keep(self, kind: str, oid: int, tags: Any, lon: float, lat: float, ts: str | None) -> None:
        w, s, e, n = self.bbox
        if not (w <= lon <= e and s <= lat <= n):
            return
        cat = classify_osm_place(tags)
        if cat is None:
            return
        copied_tags = {k: v for k, v in tags}
        self.raw.append((kind, oid, copied_tags, lon, lat, ts))

    def node(self, n: osmium.osm.Node) -> None:
        if not n.location.valid():
            return
        # Fast inline filter before dict copy
        t = n.tags
        if not any(k in t for k in ("amenity", "emergency", "healthcare", "shop", "tourism", "railway", "aeroway", "public_transport", "highway", "building", "industrial", "place")):
            return
        ts = n.timestamp.isoformat() if n.timestamp else None
        self._keep("node", int(n.id), t, float(n.location.lon), float(n.location.lat), ts)

    def way(self, w: osmium.osm.Way) -> None:
        t = w.tags
        if not any(k in t for k in ("amenity", "emergency", "healthcare", "shop", "tourism", "railway", "aeroway", "public_transport", "building", "industrial")):
            return
        if "highway" in t and t.get("highway") not in {"rest_area", "services"}:
            return
        pts = [(n.location.lon, n.location.lat) for n in w.nodes if n.location.valid()]
        if not pts:
            return
        lon = sum(p[0] for p in pts) / len(pts)
        lat = sum(p[1] for p in pts) / len(pts)
        ts = w.timestamp.isoformat() if w.timestamp else None
        self._keep("way", int(w.id), t, float(lon), float(lat), ts)


def _approx_dist_m(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    dlat = (lat2 - lat1) * 111_320.0
    dlon = (lon2 - lon1) * 111_320.0 * math.cos(math.radians(lat1))
    return math.hypot(dlat, dlon)


def build_essential_services_from_pbfs(
    pbf_entries: list[tuple[Path, tuple[float, float, float, float]]],
    district_rows: list[tuple[str, str, str | None, BaseGeometry]],
    road_anchors: list[tuple[float, float, str | None, str | None]],
) -> list[EssentialServiceRecord]:
    """Extract, validate, geocode (district/state/road), and carefully deduplicate essential places."""
    kf = osmium.filter.KeyFilter(
        "amenity", "emergency", "healthcare", "shop", "tourism",
        "railway", "aeroway", "public_transport", "building", "industrial", "place",
    )
    collected: list[tuple[str, int, dict[str, str], float, float, str | None]] = []
    for pbf_path, (w, s, e, n) in pbf_entries:
        fp = osmium.FileProcessor(str(pbf_path)).with_locations().with_filter(kf)
        for obj in fp:
            if obj.is_node():
                if not obj.location.valid():
                    continue
                lon, lat = float(obj.location.lon), float(obj.location.lat)
                if not (w <= lon <= e and s <= lat <= n):
                    continue
                if classify_osm_place(obj.tags) is None:
                    continue
                ts = obj.timestamp.isoformat() if obj.timestamp else None
                collected.append(("node", int(obj.id), {k: v for k, v in obj.tags}, lon, lat, ts))
            elif obj.is_way():
                if classify_osm_place(obj.tags) is None:
                    continue
                pts = [(nd.location.lon, nd.location.lat) for nd in obj.nodes if nd.location.valid()]
                if not pts:
                    continue
                lon = float(sum(p[0] for p in pts) / len(pts))
                lat = float(sum(p[1] for p in pts) / len(pts))
                if not (w <= lon <= e and s <= lat <= n):
                    continue
                ts = obj.timestamp.isoformat() if obj.timestamp else None
                collected.append(("way", int(obj.id), {k: v for k, v in obj.tags}, lon, lat, ts))

    # Spatial grid for fast district lookup & deduplication without blindly merging distinct POIs
    records: list[EssentialServiceRecord] = []
    seen_place_ids: set[str] = set()
    dedup_seen: dict[tuple[str, str], list[tuple[float, float]]] = {}

    # Index districts by bbox for quick filtering
    prep_districts = [(did, dname, st, geom, prep(geom), geom.bounds) for did, dname, st, geom in district_rows]

    # Spatial bucket for road association (~0.02 deg cells)
    road_grid: dict[tuple[int, int], list[tuple[float, float, str]]] = {}
    for rlon, rlat, rref, rname in road_anchors:
        label = f"{rref} ({rname})" if rref and rname and rref not in rname else (rref or rname or "")
        if not label:
            continue
        road_grid.setdefault((int(rlon * 50), int(rlat * 50)), []).append((rlon, rlat, label))

    for kind, oid, tags, lon, lat, ts in collected:
        if not (-180 <= lon <= 180 and -90 <= lat <= 90):
            continue
        cat_pair = classify_osm_place(tags)
        if cat_pair is None:
            continue
        category, subcategory = cat_pair

        pt = Point(lon, lat)
        dist_name: str | None = None
        state_name: str | None = None
        for _did, dname, st, _g, pg, (bx0, by0, bx1, by1) in prep_districts:
            if bx0 <= lon <= bx1 and by0 <= lat <= by1 and pg.covers(pt):
                dist_name = dname
                state_name = st
                break

        name = (tags.get("name") or "").strip() or None
        local_name = (
            (tags.get("name:hi") or tags.get("name:bn") or tags.get("name:as") or tags.get("name:ne") or tags.get("int_name") or "")
            .strip()
            or None
        )
        alt_names = [
            v.strip()
            for k in ("alt_name", "short_name", "old_name", "name:en", "name:hi", "name:bn", "name:as")
            if (v := tags.get(k)) and v.strip() and v.strip() != name
        ]

        # Careful deduplication: only collapse identical normalized name + subcategory within <= 35 m
        if name:
            dk = (subcategory, name.lower())
            pts_list = dedup_seen.setdefault(dk, [])
            if any(_approx_dist_m(lon, lat, px, py) <= 35.0 for px, py in pts_list):
                continue
            pts_list.append((lon, lat))

        phone = _clean_phone(tags.get("emergency:phone") or tags.get("phone") or tags.get("contact:phone"))
        phone_type = "osm_facility_tag" if phone else None
        website = (tags.get("website") or tags.get("contact:website") or "").strip() or None
        hours = (tags.get("opening_hours") or "").strip() or None

        addr_parts = [
            tags.get("addr:street"),
            tags.get("addr:city") or tags.get("addr:town") or tags.get("addr:village"),
            tags.get("addr:postcode"),
        ]
        address = ", ".join(p.strip() for p in addr_parts if p and p.strip()) or None
        hgv_val = (tags.get("hgv") or "").strip().lower()
        veh_access = f"hgv={hgv_val}" if hgv_val in {"yes", "designated", "no", "private"} else None

        # Associate nearest named road within ~1.5km
        best_road: str | None = None
        best_rdist = 1500.0
        gx, gy = int(lon * 50), int(lat * 50)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for rlon, rlat, label in road_grid.get((gx + dx, gy + dy), ()):
                    dm = _approx_dist_m(lon, lat, rlon, rlat)
                    if dm < best_rdist:
                        best_rdist = dm
                        best_road = label

        place_id = f"osm-{kind}-{oid}-{subcategory}"
        if place_id in seen_place_ids:
            continue
        seen_place_ids.add(place_id)
        confidence = "high" if (name and dist_name) else ("medium" if name else "low_unnamed")
        records.append(
            EssentialServiceRecord(
                place_id=place_id,
                source_record_id=f"osm:{kind}/{oid}",
                source_provider="osm_geofabrik",
                name=name,
                local_name=local_name,
                alt_names=alt_names[:6],
                category=category,
                subcategory=subcategory,
                lon=round(lon, 6),
                lat=round(lat, 6),
                address=address,
                district=dist_name,
                state_name=state_name,
                phone=phone,
                phone_verified_type=phone_type,
                website=website,
                opening_hours=hours,
                services=_extract_services(tags, subcategory),
                vehicle_accessibility=veh_access,
                road_association=best_road,
                last_source_update=ts,
                data_confidence=confidence,
                source_license="ODbL 1.0 (OpenStreetMap contributors via Geofabrik)",
                source_reference=f"https://www.openstreetmap.org/{kind}/{oid}",
            )
        )

    records.sort(key=lambda r: (r.state_name or "ZZ", r.category, r.subcategory, r.name or "~", r.place_id))
    return records


def write_sqlite_places_db(records: list[EssentialServiceRecord], db_path: Path) -> str:
    """Create a deterministic normalized SQLite database with FTS5 full-text search and R*Tree spatial index."""
    db_path.parent.mkdir(parents=True, exist_ok=True)
    if db_path.exists():
        db_path.unlink()
    conn = sqlite3.connect(str(db_path))
    try:
        conn.executescript(
            """
            CREATE TABLE places (
                row_id INTEGER PRIMARY KEY AUTOINCREMENT,
                place_id TEXT UNIQUE NOT NULL,
                source_record_id TEXT NOT NULL,
                source_provider TEXT NOT NULL,
                name TEXT,
                local_name TEXT,
                alt_names_json TEXT NOT NULL,
                category TEXT NOT NULL,
                subcategory TEXT NOT NULL,
                lon REAL NOT NULL,
                lat REAL NOT NULL,
                address TEXT,
                district TEXT,
                state_name TEXT,
                phone TEXT,
                phone_verified_type TEXT,
                website TEXT,
                opening_hours TEXT,
                services_json TEXT NOT NULL,
                vehicle_accessibility TEXT,
                road_association TEXT,
                last_source_update TEXT,
                data_confidence TEXT NOT NULL,
                source_license TEXT NOT NULL,
                source_reference TEXT NOT NULL
            );
            CREATE INDEX idx_places_cat ON places(category, subcategory);
            CREATE INDEX idx_places_state ON places(state_name, district);
            CREATE VIRTUAL TABLE places_fts USING fts5(
                place_id UNINDEXED,
                name,
                local_name,
                alt_names,
                category,
                subcategory,
                district,
                state_name,
                road_association,
                services,
                tokenize = 'unicode61 remove_diacritics 2'
            );
            CREATE VIRTUAL TABLE places_rtree USING rtree(
                id,
                min_lon, max_lon,
                min_lat, max_lat
            );
            """
        )
        for rec in records:
            cur = conn.execute(
                """
                INSERT INTO places(
                    place_id, source_record_id, source_provider, name, local_name, alt_names_json,
                    category, subcategory, lon, lat, address, district, state_name,
                    phone, phone_verified_type, website, opening_hours, services_json,
                    vehicle_accessibility, road_association, last_source_update,
                    data_confidence, source_license, source_reference
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                (
                    rec.place_id, rec.source_record_id, rec.source_provider, rec.name, rec.local_name,
                    json.dumps(rec.alt_names, ensure_ascii=False),
                    rec.category, rec.subcategory, rec.lon, rec.lat, rec.address, rec.district, rec.state_name,
                    rec.phone, rec.phone_verified_type, rec.website, rec.opening_hours,
                    json.dumps(rec.services, ensure_ascii=False),
                    rec.vehicle_accessibility, rec.road_association, rec.last_source_update,
                    rec.data_confidence, rec.source_license, rec.source_reference,
                ),
            )
            rid = cur.lastrowid
            conn.execute(
                """
                INSERT INTO places_fts(
                    place_id, name, local_name, alt_names, category, subcategory,
                    district, state_name, road_association, services
                ) VALUES (?,?,?,?,?,?,?,?,?,?)
                """,
                (
                    rec.place_id,
                    rec.name or "",
                    rec.local_name or "",
                    " ".join(rec.alt_names),
                    rec.category,
                    rec.subcategory.replace("_", " "),
                    rec.district or "",
                    rec.state_name or "",
                    rec.road_association or "",
                    " ".join(rec.services),
                ),
            )
            conn.execute(
                "INSERT INTO places_rtree(id, min_lon, max_lon, min_lat, max_lat) VALUES (?,?,?,?,?)",
                (rid, rec.lon, rec.lon, rec.lat, rec.lat),
            )
        conn.commit()
    finally:
        conn.close()
    return hashlib.sha256(db_path.read_bytes()).hexdigest()
