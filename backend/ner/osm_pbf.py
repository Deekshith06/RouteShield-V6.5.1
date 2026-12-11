"""High-speed Geofabrik OSM PBF road, turn-restriction, and logistics facility extractor using pyosmium."""

from __future__ import annotations

import hashlib
import re
from collections import Counter, defaultdict
from dataclasses import dataclass
from pathlib import Path

import osmium
from pyproj import Geod
from shapely.geometry import LineString, Point
from shapely.geometry.base import BaseGeometry
from shapely.prepared import prep

GEOD = Geod(ellps="WGS84")

ALLOWED_HIGHWAYS = frozenset({
    "motorway",
    "trunk",
    "primary",
    "secondary",
    "tertiary",
    "motorway_link",
    "trunk_link",
    "primary_link",
    "secondary_link",
    "tertiary_link",
})

HWY_SPEEDS_KMH: dict[str, float] = {
    "motorway": 85.0,
    "trunk": 65.0,
    "primary": 55.0,
    "secondary": 45.0,
    "tertiary": 35.0,
    "motorway_link": 45.0,
    "trunk_link": 35.0,
    "primary_link": 30.0,
    "secondary_link": 25.0,
    "tertiary_link": 20.0,
}

WEIGHT_RE = re.compile(r"^\s*(\d+(?:\.\d+)?)\s*(?:t|tonnes?|tons?)?\s*$", re.IGNORECASE)
HEIGHT_RE = re.compile(r"^\s*(\d+(?:\.\d+)?)\s*(?:m|meters?)?\s*$", re.IGNORECASE)


@dataclass(frozen=True, slots=True)
class RawWay:
    osm_id: int
    node_refs: tuple[int, ...]
    node_coords: tuple[tuple[float, float], ...]
    highway_type: str
    name: str | None
    highway_ref: str | None
    oneway_mode: int  # 0 = bidirectional, 1 = forward-only, -1 = reverse-only
    speed_kmh: float
    bridge: bool
    tunnel: bool
    layer: int
    maxweight_t: float | None
    maxheight_m: float | None
    hgv_allowed: bool


@dataclass(frozen=True, slots=True)
class TurnRestrictionRecord:
    osm_relation_id: int
    from_osm_way: int
    via_osm_node: int
    to_osm_way: int
    restriction_type: str
    via_kind: str = "node"
    via_osm_ways: tuple[int, ...] = ()
    applies_to_vehicle: str = "all"


@dataclass(frozen=True, slots=True)
class LogisticsFacilityRecord:
    osm_id: int
    facility_type: str
    name: str | None
    lon: float
    lat: float


@dataclass(frozen=True, slots=True)
class ExtractedEdge:
    source: int
    target: int
    edge_key: int
    osm_id: list[int]
    physical_key: str
    name: str | None
    highway_type: str
    highway_ref: str | None
    line: LineString
    length_m: float
    base_speed_kmh: float
    oneway: bool
    bridge: bool
    tunnel: bool
    layer: int
    maxweight_t: float | None
    maxheight_m: float | None
    hgv_allowed: bool


def _parse_float_tag(raw: str | None, pattern: re.Pattern[str], upper: float) -> float | None:
    if not raw:
        return None
    m = pattern.match(raw)
    if not m:
        return None
    val = float(m.group(1))
    return val if 0 < val < upper else None


def _parse_layer(raw: str | None) -> int:
    if not raw:
        return 0
    try:
        return max(-10, min(10, int(raw.strip())))
    except ValueError:
        return 0


def _parse_speed(raw_maxspeed: str | None, highway_type: str) -> float:
    default = HWY_SPEEDS_KMH.get(highway_type, 35.0)
    if not raw_maxspeed:
        return default
    text = raw_maxspeed.strip().lower().split(";")[0].strip()
    if text.endswith("mph"):
        num = text[:-3].strip()
        if num.replace(".", "", 1).isdigit():
            return max(5.0, min(130.0, float(num) * 1.60934))
    cleaned = text.replace("km/h", "").replace("kmh", "").strip()
    if cleaned.replace(".", "", 1).isdigit():
        return max(5.0, min(130.0, float(cleaned)))
    return default


def _oneway_mode(tags: osmium.osm.TagList, highway_type: str) -> int:
    oneway = (tags.get("oneway") or "").strip().lower()
    if oneway in {"yes", "true", "1"}:
        return 1
    if oneway in {"-1", "reverse"}:
        return -1
    if oneway in {"no", "false", "0"}:
        return 0
    if highway_type in {"motorway", "motorway_link"} or tags.get("junction") == "roundabout":
        return 1
    return 0


class _WayAndRestrictionCollector(osmium.SimpleHandler):
    def __init__(self, bbox: tuple[float, float, float, float]) -> None:
        super().__init__()
        self.bbox = bbox
        self.ways: list[RawWay] = []
        self.restrictions: list[TurnRestrictionRecord] = []
        self.raw_node_facilities: list[LogisticsFacilityRecord] = []

    def node(self, n: osmium.osm.Node) -> None:
        if not n.location.valid():
            return
        lon, lat = n.location.lon, n.location.lat
        w, s, e, north = self.bbox
        if not (w <= lon <= e and s <= lat <= north):
            return
        ftype = _classify_facility(n.tags)
        if ftype is not None:
            self.raw_node_facilities.append(
                LogisticsFacilityRecord(n.id, ftype, n.tags.get("name"), lon, lat)
            )

    def way(self, w: osmium.osm.Way) -> None:
        hw = w.tags.get("highway")
        if hw in ALLOWED_HIGHWAYS:
            if w.tags.get("area") == "yes":
                return
            if (w.tags.get("access") or "") in {"no", "private"}:
                return
            if w.tags.get("motor_vehicle") == "no" or w.tags.get("motorcar") == "no":
                return
            refs: list[int] = []
            pts: list[tuple[float, float]] = []
            w_min, s_min, e_max, n_max = self.bbox
            in_bbox = False
            for n in w.nodes:
                if not n.location.valid():
                    return
                lon, lat = n.location.lon, n.location.lat
                if w_min <= lon <= e_max and s_min <= lat <= n_max:
                    in_bbox = True
                refs.append(n.ref)
                pts.append((lon, lat))
            if len(refs) < 2 or not in_bbox:
                return
            self.ways.append(
                RawWay(
                    osm_id=w.id,
                    node_refs=tuple(refs),
                    node_coords=tuple(pts),
                    highway_type=hw,
                    name=w.tags.get("name"),
                    highway_ref=w.tags.get("ref"),
                    oneway_mode=_oneway_mode(w.tags, hw),
                    speed_kmh=_parse_speed(w.tags.get("maxspeed"), hw),
                    bridge=(w.tags.get("bridge") or "").lower() not in {"", "no"},
                    tunnel=(w.tags.get("tunnel") or "").lower() not in {"", "no"},
                    layer=_parse_layer(w.tags.get("layer")),
                    maxweight_t=_parse_float_tag(w.tags.get("maxweight"), WEIGHT_RE, 200.0),
                    maxheight_m=_parse_float_tag(w.tags.get("maxheight"), HEIGHT_RE, 20.0),
                    hgv_allowed=(w.tags.get("hgv") or "").lower() not in {"no", "private"},
                )
            )
            return

        ftype = _classify_facility(w.tags)
        if ftype is not None and len(w.nodes) >= 1:
            pts = [(n.location.lon, n.location.lat) for n in w.nodes if n.location.valid()]
            if pts:
                lon = sum(p[0] for p in pts) / len(pts)
                lat = sum(p[1] for p in pts) / len(pts)
                w_min, s_min, e_max, n_max = self.bbox
                if w_min <= lon <= e_max and s_min <= lat <= n_max:
                    self.raw_node_facilities.append(
                        LogisticsFacilityRecord(w.id, ftype, w.tags.get("name"), lon, lat)
                    )

    def relation(self, r: osmium.osm.Relation) -> None:
        if r.tags.get("type") != "restriction":
            return
        raw_default = r.tags.get("restriction")
        raw_hgv = r.tags.get("restriction:hgv")
        rtype = raw_default or raw_hgv
        if not rtype:
            return
        applies_to = "all" if raw_default else "hgv"
        from_ways = [m.ref for m in r.members if m.role == "from" and m.type == "w"]
        via_nodes = [m.ref for m in r.members if m.role == "via" and m.type == "n"]
        via_ways = tuple(m.ref for m in r.members if m.role == "via" and m.type == "w")
        to_ways = [m.ref for m in r.members if m.role == "to" and m.type == "w"]
        if len(from_ways) != 1 or len(to_ways) != 1:
            return
        if len(via_nodes) == 1 and not via_ways:
            self.restrictions.append(
                TurnRestrictionRecord(
                    r.id,
                    from_ways[0],
                    via_nodes[0],
                    to_ways[0],
                    rtype,
                    via_kind="node",
                    via_osm_ways=(),
                    applies_to_vehicle=applies_to,
                )
            )
        elif via_ways and not via_nodes:
            self.restrictions.append(
                TurnRestrictionRecord(
                    r.id,
                    from_ways[0],
                    0,
                    to_ways[0],
                    rtype,
                    via_kind="way",
                    via_osm_ways=via_ways,
                    applies_to_vehicle=applies_to,
                )
            )


def _classify_facility(tags: osmium.osm.TagList) -> str | None:
    amenity = tags.get("amenity")
    if amenity == "hospital":
        return "hospital"
    if amenity == "fuel":
        return "fuel"
    if tags.get("aeroway") == "aerodrome":
        return "aerodrome"
    if tags.get("railway") == "station":
        return "railway_station"
    if tags.get("building") == "warehouse" or tags.get("industrial") in {"warehouse", "logistics"}:
        return "warehouse"
    return None


def extract_from_pbf(
    pbf_paths: list[Path],
    footprint: BaseGeometry,
    zone_bboxes: list[tuple[float, float, float, float]] | None = None,
) -> tuple[list[ExtractedEdge], list[TurnRestrictionRecord], list[LogisticsFacilityRecord]]:
    """Extract directed road edges split at intersections, turn restrictions, and logistics facilities."""
    default_bbox = footprint.bounds
    prep_footprint = prep(footprint.simplify(0.001, preserve_topology=True))

    raw_ways: dict[int, RawWay] = {}
    restrictions: list[TurnRestrictionRecord] = []
    node_facilities: dict[tuple[int, str], LogisticsFacilityRecord] = {}

    for idx, pbf in enumerate(pbf_paths):
        bbox = zone_bboxes[idx] if zone_bboxes and idx < len(zone_bboxes) else default_bbox
        c1 = _WayAndRestrictionCollector(bbox)
        c1.apply_file(str(pbf), locations=True)
        for way in c1.ways:
            raw_ways[way.osm_id] = way
        restrictions.extend(c1.restrictions)
        for fac in c1.raw_node_facilities:
            if prep_footprint.intersects(Point(fac.lon, fac.lat)):
                node_facilities[(fac.osm_id, fac.facility_type)] = fac

    coords: dict[int, tuple[float, float]] = {}
    # Identify graph junction/endpoint nodes (nodes appearing in >=2 ways or endpoints of any way)
    degree_count: Counter[int] = Counter()
    in_footprint_ways: list[RawWay] = []
    for way in raw_ways.values():
        line = LineString(way.node_coords)
        if not prep_footprint.intersects(line):
            continue
        in_footprint_ways.append(way)
        for nid, pt in zip(way.node_refs, way.node_coords, strict=True):
            coords[nid] = pt
        degree_count[way.node_refs[0]] += 2
        degree_count[way.node_refs[-1]] += 2
        for mid in way.node_refs[1:-1]:
            degree_count[mid] += 1

    # Split each way at junction nodes (degree > 1) to match unsimplified OSMnx topology
    edge_key_tracker: dict[tuple[int, int], int] = defaultdict(int)
    edges: list[ExtractedEdge] = []
    kept_way_ids: set[int] = set()

    for way in in_footprint_ways:
        kept_way_ids.add(way.osm_id)
        refs = way.node_refs
        seg_start = 0
        for idx in range(1, len(refs)):
            is_last = idx == len(refs) - 1
            if is_last or degree_count[refs[idx]] > 1:
                sub_refs = refs[seg_start : idx + 1]
                seg_start = idx
                u, v = sub_refs[0], sub_refs[-1]
                if u == v and len(sub_refs) < 3:
                    continue
                sub_coords = [coords[nid] for nid in sub_refs]
                line = LineString(sub_coords)
                length = max(GEOD.geometry_length(line), GEOD.inv(*sub_coords[0], *sub_coords[-1])[2])
                if length <= 0:
                    continue
                canon_coords = tuple(sub_coords)
                canonical = min(canon_coords, canon_coords[::-1])
                physical_key = hashlib.sha256(
                    repr(((way.osm_id,), min(u, v), max(u, v), canonical)).encode("utf-8")
                ).hexdigest()

                directions: list[tuple[int, int, LineString]] = []
                if way.oneway_mode in {0, 1}:
                    directions.append((u, v, line))
                if way.oneway_mode in {0, -1}:
                    directions.append((v, u, LineString(list(reversed(sub_coords)))))
                for src_node, dst_node, dir_line in directions:
                    ek = edge_key_tracker[(src_node, dst_node)]
                    edge_key_tracker[(src_node, dst_node)] = ek + 1
                    edges.append(
                        ExtractedEdge(
                            source=src_node,
                            target=dst_node,
                            edge_key=ek,
                            osm_id=[way.osm_id],
                            physical_key=physical_key,
                            name=way.name,
                            highway_type=way.highway_type,
                            highway_ref=way.highway_ref,
                            line=dir_line,
                            length_m=float(length),
                            base_speed_kmh=way.speed_kmh,
                            oneway=way.oneway_mode != 0,
                            bridge=way.bridge,
                            tunnel=way.tunnel,
                            layer=way.layer,
                            maxweight_t=way.maxweight_t,
                            maxheight_m=way.maxheight_m,
                            hgv_allowed=way.hgv_allowed,
                        )
                    )

    valid_restrictions = [
        r
        for r in restrictions
        if r.from_osm_way in kept_way_ids
        and r.to_osm_way in kept_way_ids
        and all(vw in kept_way_ids for vw in r.via_osm_ways)
    ]
    return edges, valid_restrictions, list(node_facilities.values())
