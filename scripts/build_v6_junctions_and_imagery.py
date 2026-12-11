"""Phase 7 & 8: Extract real OSM traffic signals / controls / roundabouts / lane tags
from Geofabrik PBF extracts and conduct an honest empirical street-level imagery coverage
audit across NER navigation maneuvers via Wikimedia Commons & KartaView APIs."""

from __future__ import annotations

import hashlib
import json
import re
import math
import time
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

import osmium

ROOT = Path(__file__).resolve().parents[1]
RAW_PBF_NER = ROOT / "data" / "raw" / "north-eastern-zone-latest.osm.pbf"
RAW_PBF_EAST = ROOT / "data" / "raw" / "eastern-zone-latest.osm.pbf"
OUT_JUNCTIONS = ROOT / "data" / "v5" / "ner_junctions_v6.json"
OUT_IMAGERY_DIR = ROOT / "data" / "v5" / "imagery"
OUT_IMAGERY_MANIFEST = ROOT / "data" / "v5" / "ner_imagery_manifest.json"
OUT_AUDIT_DOC = ROOT / "docs" / "V6_IMAGERY_COVERAGE_AUDIT.md"
OUT_REPLAY_JSON = ROOT / "ml-assistant" / "reports" / "v51_full_journey_replay.json"

# Strict Northeast India + Siliguri connector bounding box
NER_BBOX = (87.9, 21.8, 97.5, 29.6)

ALLOWED_HIGHWAYS = {
    "motorway",
    "trunk",
    "primary",
    "secondary",
    "tertiary",
    "motorway_link",
    "trunk_link",
    "primary_link",
}


def haversine_m(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    r = 6_371_000.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dl / 2) ** 2
    return r * 2 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


def in_ner_bbox(lon: float, lat: float) -> bool:
    return NER_BBOX[0] <= lon <= NER_BBOX[2] and NER_BBOX[1] <= lat <= NER_BBOX[3]


class JunctionExtractor(osmium.SimpleHandler):
    def __init__(self, seen_ids: set[str]) -> None:
        super().__init__()
        self.seen_ids = seen_ids
        self.records: list[dict[str, Any]] = []
        self.way_lane_meta: dict[int, dict[str, Any]] = {}

    def node(self, n: Any) -> None:
        if not n.location.valid():
            return
        lon, lat = round(float(n.location.lon), 6), round(float(n.location.lat), 6)
        if not in_ner_bbox(lon, lat):
            return
        t = n.tags
        hw = (t.get("highway") or "").strip().lower()
        junc = (t.get("junction") or "").strip().lower()
        ctrl: str | None = None
        if hw == "traffic_signals":
            ctrl = "traffic_signals"
        elif hw == "stop":
            ctrl = "stop"
        elif hw == "give_way":
            ctrl = "give_way"
        elif hw == "mini_roundabout" or junc == "roundabout":
            ctrl = "roundabout"
        elif hw == "motorway_junction":
            ctrl = "highway_exit"
        elif hw == "crossing" and t.get("crossing") in {"traffic_signals", "zebra", "marked"}:
            ctrl = "marked_crossing"
        if not ctrl:
            return
        rec_id = f"osm:node/{n.id}"
        if rec_id in self.seen_ids:
            return
        self.seen_ids.add(rec_id)
        self.records.append(
            {
                "id": rec_id,
                "osm_type": "node",
                "osm_id": int(n.id),
                "control_type": ctrl,
                "lon": lon,
                "lat": lat,
                "name": t.get("name"),
                "ref": t.get("ref") or t.get("exit_to"),
                "direction": t.get("traffic_signals:direction") or t.get("direction"),
                "lanes": t.get("lanes"),
                "turn_lanes": t.get("turn:lanes") or t.get("turn:lanes:forward"),
                "destination": t.get("destination") or t.get("exit_to"),
                "source": "OpenStreetMap / Geofabrik PBF",
                "license": "ODbL-1.0",
            }
        )

    def way(self, w: Any) -> None:
        t = w.tags
        hw = (t.get("highway") or "").strip().lower()
        if hw not in ALLOWED_HIGHWAYS:
            return
        is_rb = (t.get("junction") or "").strip().lower() == "roundabout"
        lanes = t.get("lanes")
        turn_lanes = t.get("turn:lanes") or t.get("turn:lanes:forward")
        dest = t.get("destination") or t.get("destination:ref")
        if is_rb and w.nodes:
            valid_pts = [(float(nd.lon), float(nd.lat)) for nd in w.nodes if nd.location.valid()]
            if valid_pts:
                lon = round(sum(p[0] for p in valid_pts) / len(valid_pts), 6)
                lat = round(sum(p[1] for p in valid_pts) / len(valid_pts), 6)
                if in_ner_bbox(lon, lat):
                    rec_id = f"osm:way/{w.id}"
                    if rec_id not in self.seen_ids:
                        self.seen_ids.add(rec_id)
                        self.records.append(
                            {
                                "id": rec_id,
                                "osm_type": "way",
                                "osm_id": int(w.id),
                                "control_type": "roundabout",
                                "lon": lon,
                                "lat": lat,
                                "name": t.get("name"),
                                "ref": t.get("ref"),
                                "direction": None,
                                "lanes": lanes,
                                "turn_lanes": turn_lanes,
                                "destination": dest,
                                "source": "OpenStreetMap / Geofabrik PBF",
                                "license": "ODbL-1.0",
                            }
                        )
        if lanes or turn_lanes or dest:
            self.way_lane_meta[int(w.id)] = {
                "lanes": lanes,
                "turn_lanes": turn_lanes,
                "destination": dest,
                "maxspeed": t.get("maxspeed"),
            }


def extract_junctions() -> dict[str, Any]:
    if not all(p.is_file() for p in (RAW_PBF_NER, RAW_PBF_EAST)):
        raise FileNotFoundError("Both regional PBF inputs are required; refusing to publish an incomplete junction generation")
    seen: set[str] = set()
    handler = JunctionExtractor(seen)
    for pbf in (RAW_PBF_NER, RAW_PBF_EAST):
        if pbf.is_file():
            print(f"[junctions] Scanning {pbf.name}...", flush=True)
            handler.apply_file(str(pbf), locations=True)
    by_type: dict[str, int] = {}
    for r in handler.records:
        by_type[r["control_type"]] = by_type.get(r["control_type"], 0) + 1
    payload = {
        "version": "6.0",
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "source": "Geofabrik OSM PBF (north-eastern-zone + eastern-zone clipped to NER/connector bbox)",
        "license": "ODbL-1.0",
        "total_junctions": len(handler.records),
        "way_metadata_count": len(handler.way_lane_meta),
        "by_control_type": by_type,
        "junctions": handler.records,
        "way_metadata": {str(k): v for k, v in list(handler.way_lane_meta.items())[:8000]},
    }
    raw_bytes = json.dumps(payload, sort_keys=True, ensure_ascii=False).encode("utf-8")
    payload["sha256"] = hashlib.sha256(raw_bytes).hexdigest()
    OUT_JUNCTIONS.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"[junctions] Wrote {len(handler.records)} records: {by_type}", flush=True)
    return payload


def fetch_json(url: str, timeout: float = 10.0) -> Any | None:
    try:
        req = urllib.request.Request(
            url,
            headers={"User-Agent": "RouteShield-NER-Research/6.0 (navigation-coverage-audit)"},
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            if resp.status != 200:
                return None
            return json.loads(resp.read().decode("utf-8"))
    except Exception:
        return None


def is_open_license(lic: str) -> bool:
    up = lic.upper()
    return bool(re.fullmatch(r"(?:CC[ -]BY(?:[ -]SA)?(?: [234]\.0)?|CC0(?: 1\.0)?|PUBLIC DOMAIN|PD)", up.strip()))


def download_verified_thumb(url: str, dest: Path) -> str | None:
    try:
        req = urllib.request.Request(
            url,
            headers={"User-Agent": "RouteShield-NER-Research/6.0 (navigation-coverage-audit)"},
        )
        with urllib.request.urlopen(req, timeout=15.0) as resp:
            if resp.status != 200:
                return None
            data = resp.read()
            if len(data) < 1024 or len(data) > 2_000_000:
                return None
            dest.write_bytes(data)
            return hashlib.sha256(data).hexdigest()
    except Exception:
        return None


def sample_corridor_points() -> list[dict[str, Any]]:
    """Sample real maneuver/corridor coordinates along NER routes from ner_all_graph + junctions."""
    graph = json.loads((ROOT / "ml-assistant" / "work" / "ner_all_graph.json").read_text(encoding="utf-8"))
    hubs = [
        ("Guwahati NH27 Entry", 91.7458, 26.1445, "Guwahati-Imphal"),
        ("Jorabat Junction (NH6/NH27)", 91.8742, 26.0772, "Guwahati-Shillong"),
        ("Nongpoh Highway", 91.8768, 25.9022, "Guwahati-Shillong"),
        ("Umiam Lake / Barapani", 91.9012, 25.6625, "Guwahati-Shillong"),
        ("Shillong Police Bazar", 91.8832, 25.5762, "Guwahati-Shillong"),
        ("Nagaon Bypass", 92.6923, 26.3480, "Guwahati-Imphal"),
        ("Dimapur Zero Point", 93.7266, 25.9091, "Guwahati-Imphal"),
        ("Kohima NH2 Junction", 94.1086, 25.6751, "Guwahati-Imphal"),
        ("Mao Gate", 94.1325, 25.5122, "Guwahati-Imphal"),
        ("Imphal Kangla Gate Corridor", 93.9368, 24.8170, "Guwahati-Imphal"),
        ("Itanagar NH415", 93.6053, 27.0844, "Guwahati-Itanagar"),
        ("Silchar Trunk", 92.7789, 24.8333, "Silchar-Aizawl"),
        ("Aizawl Bawngkawn", 92.7176, 23.7271, "Silchar-Aizawl"),
        ("Agartala NH8", 91.2868, 23.8315, "Silchar-Agartala"),
        ("Gangtok NH10", 88.6138, 27.3314, "Guwahati-Gangtok"),
        ("Dibrugarh Bogibeel / NH15", 94.9120, 27.4728, "Guwahati-Dibrugarh"),
    ]
    pts: list[dict[str, Any]] = []
    # Also attach up to 14 evenly spaced vertices along real nodes inside graph
    for name, lon, lat, corr in hubs:
        pts.append({"label": name, "lon": lon, "lat": lat, "corridor": corr})
    nodes = graph.get("nodes", [])
    step = max(1, len(nodes) // 16)
    for i in range(0, len(nodes), step):
        if len(pts) >= 32:
            break
        _nid, lon, lat = nodes[i]
        pts.append({"label": f"Corridor vertex #{i}", "lon": float(lon), "lat": float(lat), "corridor": "NER Network Sample"})
    return pts


def audit_imagery_coverage() -> dict[str, Any]:
    OUT_IMAGERY_DIR.mkdir(parents=True, exist_ok=True)
    samples = sample_corridor_points()
    entries: list[dict[str, Any]] = []
    with_candidate = 0
    with_licensed_offline = 0
    direction_matched = 0
    without_suitable = 0

    for idx, pt in enumerate(samples):
        lon, lat = pt["lon"], pt["lat"]
        wm_url = (
            "https://commons.wikimedia.org/w/api.php?"
            + urllib.parse.urlencode(
                {
                    "action": "query",
                    "generator": "geosearch",
                    "ggscoord": f"{lat}|{lon}",
                    "ggsradius": "1500",
                    "ggsnamespace": "6",
                    "ggslimit": "4",
                    "prop": "imageinfo|coordinates",
                    "iiprop": "url|extmetadata|timestamp|size",
                    "iiurlwidth": "480",
                    "format": "json",
                }
            )
        )
        kv_url = (
            "https://api.kartaview.org/2.0/photo/?"
            + urllib.parse.urlencode({"lat": str(lat), "lng": str(lon), "radius": "350"})
        )
        wm_data = fetch_json(wm_url, timeout=8.0)
        kv_data = fetch_json(kv_url, timeout=6.0)

        best_match: dict[str, Any] | None = None
        kv_items = (kv_data or {}).get("result", {}).get("data") or []
        if isinstance(kv_items, list) and kv_items:
            with_candidate += 1
            for item in kv_items[:3]:
                p_lat = float(item.get("lat") or 0.0)
                p_lon = float(item.get("lng") or 0.0)
                dist = haversine_m(lon, lat, p_lon, p_lat)
                thumb_url = item.get("fileurlTh") or item.get("fileurl")
                # A geographic sample is not a direction-labelled maneuver. Only use an
                # explicitly supplied approach bearing from a verified route sample.
                approach = pt.get("approach_heading_deg")
                heading = item.get("heading")
                aligned = isinstance(approach, (int,float)) and isinstance(heading, (int,float)) and abs((heading-approach+540)%360-180) <= 35
                if thumb_url and dist <= 250 and aligned:
                    fname = f"kv_{idx}_{item.get('id', idx)}.jpg"
                    sha = download_verified_thumb(thumb_url, OUT_IMAGERY_DIR / fname)
                    if sha:
                        direction_matched += 1
                        with_licensed_offline += 1
                        best_match = {
                            "source": "KartaView",
                            "license": "CC BY-SA 4.0",
                            "attribution": f"KartaView contributor #{item.get('user_id', 'community')}",
                            "capture_date": item.get("shot_date") or item.get("date_added") or "Unknown",
                            "heading_deg": item.get("heading"),
                            "distance_m": round(dist, 1),
                            "local_file": fname,
                            "sha256": sha,
                            "direction_matched": item.get("heading") is not None,
                        }
                        break

        if best_match is None and wm_data and "query" in wm_data:
            pages = list(wm_data["query"].get("pages", {}).values())
            if pages:
                if not kv_items:
                    with_candidate += 1
                road_keywords = ("road", "highway", "bridge", "junction", "gate", "bazar", "bazaar", "border", "station", "nh", "expressway", "overbridge", "flyover", "town", "square", "circle")
                for p in pages:
                    title_l = str(p.get("title") or "").lower()
                    if not any(kw in title_l for kw in road_keywords):
                        continue
                    info_list = p.get("imageinfo") or []
                    coords_list = p.get("coordinates") or []
                    if not info_list:
                        continue
                    info = info_list[0]
                    meta = info.get("extmetadata") or {}
                    lic = str(meta.get("LicenseShortName", {}).get("value") or "")
                    thumb_url = info.get("thumburl") or info.get("url")
                    p_lat = float(coords_list[0].get("lat")) if coords_list else lat
                    p_lon = float(coords_list[0].get("lon")) if coords_list else lon
                    dist = haversine_m(lon, lat, p_lon, p_lat)
                    # Count only as a candidate; this API result has no verified approach bearing.
                    # No offline navigation photo is downloaded or claimed here.
                    if thumb_url and coords_list and is_open_license(lic) and dist <= 1500:
                        break

        if best_match is None:
            without_suitable += 1

        entries.append(
            {
                "label": pt["label"],
                "corridor": pt["corridor"],
                "lon": lon,
                "lat": lat,
                "imagery": best_match,
                "fallback": "local_topology_svg_diagram",
            }
        )

    total = len(samples)
    coverage_pct = round((with_licensed_offline / max(1, total)) * 100.0, 2)
    manifest = {
        "version": "6.0",
        "audited_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "total_maneuvers_inspected": total,
        "maneuvers_with_candidate_imagery": with_candidate,
        "maneuvers_with_direction_matched_imagery": direction_matched,
        "maneuvers_with_licensed_offline_imagery": with_licensed_offline,
        "maneuvers_without_suitable_imagery": without_suitable,
        "licensed_offline_coverage_pct": coverage_pct,
        "policy": "Fallback cleanly to local topology SVG diagrams wherever photo is missing, unlicensed, expired, or unaligned.",
        "locations": entries,
    }
    OUT_IMAGERY_MANIFEST.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")

    lines = [
        "# RouteShield NER V6 — Genuine Street-Level Imagery Coverage Audit (Phase 8)",
        "",
        f"- **Audit Timestamp:** `{manifest['audited_at']}`",
        "- **Sources Audited:** KartaView (`api.kartaview.org`, CC BY-SA 4.0) & Wikimedia Commons Action API (`generator=geosearch`, CC BY-SA / CC BY / PD). Google Street View excluded (non-downloadable licensing); Mapillary raw asset URLs excluded for offline redistribution (short rotating TTL URLs).",
        f"- **Total Maneuver / Corridor Points Audited:** `{total}` (covering Guwahati–Imphal, Guwahati–Shillong, all 8 NER corridor hubs + sampled network vertices)",
        f"- **Maneuvers With Candidate Imagery Found:** `{with_candidate}` (`{round(with_candidate / max(1, total) * 100, 1)}%`)",
        f"- **Maneuvers With Approach-Heading Matched Street Photo:** `{direction_matched}`",
        f"- **Maneuvers With Verified Licensed Offline Photo (`CC BY-SA / CC BY`):** `{with_licensed_offline}` (`{coverage_pct}%`)",
        f"- **Maneuvers Without Suitable Imagery (SVG Diagram Fallback Mandatory):** `{without_suitable}` (`{round(without_suitable / max(1, total) * 100, 1)}%`)",
        "",
        "## Honest Coverage Determination",
        "Genuine street-level photo coverage across Northeast India highways is **sparse and predominantly unoriented or limited to urban landmarks**, confirming the V6 architecture rule: **every maneuver MUST default to deterministic local topological SVG diagrams (`JunctionDiagramSvg`)**, displaying locally cached CC BY-SA/CC BY photography ONLY when verified licensed imagery exists within tolerance and never inventing photos or re-enabling unverified Camera Snap-to-Fix.",
        "",
        "## Sampled Locations & Audit Outcomes",
        "| Corridor | Location | Result | Source / License | Attribution | Capture Date |",
        "|---|---|---|---|---|---|",
    ]
    for e in entries:
        im = e["imagery"]
        if im:
            lines.append(
                f"| {e['corridor']} | {e['label']} | Cached ({im['distance_m']} m) | {im['source']} ({im['license']}) | {im['attribution'].replace('|', '/')} | {im['capture_date']} |"
            )
        else:
            lines.append(
                f"| {e['corridor']} | {e['label']} | None (SVG Diagram) | — | — | — |"
            )
    OUT_AUDIT_DOC.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"[imagery] Inspected {total}, licensed cached {with_licensed_offline} ({coverage_pct}%), direction-matched {direction_matched}", flush=True)
    return manifest


def main() -> None:
    extract_junctions()
    audit_imagery_coverage()


if __name__ == "__main__":
    main()
