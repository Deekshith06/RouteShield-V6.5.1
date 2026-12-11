"""Resumable dataset downloads, checksums, provenance manifests, and NASA COOLR ingestion."""

from __future__ import annotations

import csv
import hashlib
import json
import logging
import time
import unicodedata
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx
from shapely.geometry import Point, shape
from shapely.geometry.base import BaseGeometry

LOG = logging.getLogger(__name__)

GEOFABRIK_URLS: dict[str, str] = {
    "north-eastern-zone": "https://download.geofabrik.de/asia/india/north-eastern-zone-latest.osm.pbf",
    "eastern-zone": "https://download.geofabrik.de/asia/india/eastern-zone-latest.osm.pbf",
}
NASA_COOLR_CSV_URL = "https://data.nasa.gov/docs/legacy/Global_Landslide_Catalog_Export/Global_Landslide_Catalog_Export_rows.csv"
GEOBOUNDARIES_ADM1_META = "https://www.geoboundaries.org/api/current/gbOpen/IND/ADM1/"
GEOBOUNDARIES_ADM2_META = "https://www.geoboundaries.org/api/current/gbOpen/IND/ADM2/"


class DownloadError(RuntimeError):
    """Raised when a resumable dataset download cannot be completed or verified."""


@dataclass(frozen=True, slots=True)
class DatasetArtifact:
    dataset_key: str
    source_url: str
    license: str
    local_path: str
    sha256: str
    size_bytes: int
    record_count: int | None = None
    notes: str = ""
    recorded_at: str = ""


@dataclass(frozen=True, slots=True)
class LandslideEvent:
    event_id: str
    source: str
    event_date: datetime
    lon: float
    lat: float
    state_name: str | None
    landslide_category: str | None
    landslide_trigger: str | None
    landslide_size: str | None
    fatality_count: int | None
    location_accuracy_m: float | None


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def download_resumable(
    url: str,
    destination: Path,
    *,
    params: dict[str, Any] | None = None,
    expected_sha256: str | None = None,
    min_bytes: int = 1,
    max_retries: int = 4,
    timeout_sec: float = 120.0,
    client: httpx.Client | None = None,
) -> Path:
    """Download a file with HTTP Range resume, exponential backoff, and atomic promotion."""
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.is_file() and destination.stat().st_size >= min_bytes:
        if expected_sha256 is None or sha256_file(destination) == expected_sha256:
            return destination
        LOG.warning("Cached file %s failed SHA-256 verification; re-downloading", destination)

    part = destination.with_name(f".{destination.name}.part")
    own_client = client is None
    http = client or httpx.Client(timeout=timeout_sec, follow_redirects=True)
    try:
        for attempt in range(max_retries):
            existing = part.stat().st_size if part.is_file() else 0
            headers: dict[str, str] = {}
            if existing > 0:
                headers["Range"] = f"bytes={existing}-"
            try:
                with http.stream("GET", url, params=params, headers=headers) as response:
                    if response.status_code == 416:
                        # Server rejected range (possibly complete or changed upstream)
                        if (
                            part.is_file()
                            and part.stat().st_size >= min_bytes
                            and (expected_sha256 is None or sha256_file(part) == expected_sha256)
                        ):
                            part.replace(destination)
                            return destination
                        part.unlink(missing_ok=True)
                        continue
                    if response.status_code in {429, 500, 502, 503, 504}:
                        raise DownloadError(f"Transient HTTP {response.status_code} from {url}")
                    if response.status_code not in {200, 206}:
                        raise DownloadError(f"Unexpected HTTP {response.status_code} from {url}")

                    mode = "ab" if response.status_code == 206 and existing > 0 else "wb"
                    with part.open(mode) as handle:
                        for chunk in response.iter_bytes(chunk_size=1024 * 256):
                            if chunk:
                                handle.write(chunk)

                actual_size = part.stat().st_size
                if actual_size < min_bytes:
                    raise DownloadError(f"Downloaded file {url} is smaller than {min_bytes} bytes ({actual_size})")
                if expected_sha256 is not None:
                    actual_hash = sha256_file(part)
                    if actual_hash != expected_sha256:
                        part.unlink(missing_ok=True)
                        raise DownloadError(f"SHA-256 mismatch for {url}: got {actual_hash}, expected {expected_sha256}")
                part.replace(destination)
                return destination
            except (httpx.HTTPError, OSError, DownloadError) as exc:
                if attempt + 1 >= max_retries:
                    raise DownloadError(f"Failed downloading {url} after {max_retries} attempts: {exc}") from exc
                time.sleep(min(10.0, 0.5 * (2**attempt)))
    finally:
        if own_client:
            http.close()
    raise DownloadError(f"Failed downloading {url}")


def _normalize_ascii(value: str) -> str:
    return unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode("ascii").strip()


def _parse_accuracy_m(raw: str | None) -> float | None:
    if not raw:
        return None
    text = raw.strip().lower()
    if text in {"", "unknown"}:
        return None
    if text == "exact":
        return 25.0
    if text.endswith("km"):
        try:
            return float(text[:-2]) * 1000.0
        except ValueError:
            return None
    if text.endswith("m"):
        try:
            return float(text[:-1])
        except ValueError:
            return None
    return None


def _parse_coolr_timestamp(raw_date: str | None, raw_time: str | None) -> datetime | None:
    if not raw_date:
        return None
    text = raw_date.strip()
    if not text:
        return None
    for fmt in ("%m/%d/%Y %I:%M:%S %p", "%m/%d/%Y %H:%M:%S", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d", "%m/%d/%Y"):
        try:
            dt = datetime.strptime(text, fmt).replace(tzinfo=UTC)
            if raw_time and ":" in raw_time and fmt in {"%Y-%m-%d", "%m/%d/%Y"}:
                parts = raw_time.strip().split(":")
                if len(parts) >= 2 and parts[0].isdigit() and parts[1].isdigit():
                    dt = dt.replace(hour=min(23, int(parts[0])), minute=min(59, int(parts[1])))
            return dt
        except ValueError:
            continue
    return None


def parse_coolr_csv(
    csv_path: Path,
    state_geometries: dict[str, BaseGeometry] | None = None,
    bounds: tuple[float, float, float, float] | None = None,
) -> tuple[list[LandslideEvent], dict[str, int]]:
    """Parse NASA COOLR / GLC CSV, validate coordinates, deduplicate, and assign NER states."""
    west, south, east, north = bounds if bounds is not None else (-180.0, -90.0, 180.0, 90.0)
    events: list[LandslideEvent] = []
    seen_ids: set[str] = set()
    seen_spatial_day: set[tuple[str, float, float]] = set()
    stats = {
        "total_rows": 0,
        "invalid_coords": 0,
        "invalid_timestamp": 0,
        "out_of_scope": 0,
        "duplicates_removed": 0,
        "kept": 0,
    }

    with csv_path.open("r", encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle)
        for row in reader:
            stats["total_rows"] += 1
            raw_lat, raw_lon = row.get("latitude", ""), row.get("longitude", "")
            try:
                lat, lon = float(raw_lat), float(raw_lon)
            except (TypeError, ValueError):
                stats["invalid_coords"] += 1
                continue
            if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0) or (lat == 0.0 and lon == 0.0):
                stats["invalid_coords"] += 1
                continue
            if not (west <= lon <= east and south <= lat <= north):
                stats["out_of_scope"] += 1
                continue

            event_dt = _parse_coolr_timestamp(row.get("event_date"), row.get("event_time"))
            if event_dt is None:
                stats["invalid_timestamp"] += 1
                continue

            matched_state: str | None = None
            if state_geometries:
                pt = Point(lon, lat)
                for state_name, geom in state_geometries.items():
                    if geom.covers(pt):
                        matched_state = state_name
                        break
                if matched_state is None:
                    stats["out_of_scope"] += 1
                    continue
            else:
                raw_state = _normalize_ascii(row.get("admin_division_name") or "")
                matched_state = raw_state or None

            event_id = (row.get("event_id") or "").strip() or hashlib.sha256(
                f"{event_dt.isoformat()}:{lat:.5f}:{lon:.5f}:{row.get('event_title', '')}".encode()
            ).hexdigest()[:16]
            spatial_day = (event_dt.strftime("%Y-%m-%d"), round(lat, 3), round(lon, 3))
            if event_id in seen_ids or spatial_day in seen_spatial_day:
                stats["duplicates_removed"] += 1
                continue
            seen_ids.add(event_id)
            seen_spatial_day.add(spatial_day)

            raw_fatal = (row.get("fatality_count") or "").strip()
            fatalities = int(float(raw_fatal)) if raw_fatal.replace(".", "", 1).isdigit() else None
            events.append(
                LandslideEvent(
                    event_id=event_id,
                    source="NASA_GLC_COOLR",
                    event_date=event_dt,
                    lon=lon,
                    lat=lat,
                    state_name=matched_state,
                    landslide_category=(row.get("landslide_category") or "").strip() or None,
                    landslide_trigger=(row.get("landslide_trigger") or "").strip() or None,
                    landslide_size=(row.get("landslide_size") or "").strip() or None,
                    fatality_count=fatalities,
                    location_accuracy_m=_parse_accuracy_m(row.get("location_accuracy")),
                )
            )
    stats["kept"] = len(events)
    return events, stats


def load_ner_state_polygons(adm1_geojson_path: Path, state_names: tuple[str, ...]) -> dict[str, BaseGeometry]:
    payload = json.loads(adm1_geojson_path.read_text(encoding="utf-8"))
    if not isinstance(payload, dict) or payload.get("type") != "FeatureCollection":
        raise ValueError("ADM1 GeoJSON must be a FeatureCollection")
    wanted = set(state_names)
    result: dict[str, BaseGeometry] = {}
    for feat in payload.get("features", []):
        props = feat.get("properties") or {}
        name = props.get("shapeName")
        if name in wanted:
            geom = shape(feat["geometry"]).buffer(0)
            if not geom.is_empty:
                result[name] = geom
    return result


def write_manifest(artifacts: list[DatasetArtifact], manifest_path: Path) -> None:
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    now = datetime.now(UTC).isoformat()
    records = [asdict(a) | {"recorded_at": a.recorded_at or now} for a in artifacts]
    manifest_path.write_text(json.dumps({"generated_at": now, "datasets": records}, indent=2), encoding="utf-8")
