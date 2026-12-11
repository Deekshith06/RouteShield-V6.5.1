import os
from pathlib import Path
from urllib.parse import quote

from .regions import ALL_HUBS, CORRIDOR_BOUNDS, NER_FULL_BOUNDS

# Coordinates are longitude, latitude. City centres are snapped to the imported graph.
HUBS: dict[str, tuple[float, float]] = dict(ALL_HUBS)
BOUNDS = NER_FULL_BOUNDS
LEGACY_CORRIDOR_BOUNDS = CORRIDOR_BOUNDS
RISK_ALERT = 0.70
GEOGRAPHY_LOCK = 746631
MIN_TERRAIN_COVERAGE = 0.80

_DEFAULT_DATA = Path(__file__).resolve().parents[2] / "data"
DATA = Path(os.getenv("NER_DATA_DIR", str(_DEFAULT_DATA)))
MODEL_PATH = DATA / "hazard.ubj"


def hazard_model_read_path(primary: Path | None = None) -> Path:
    """Prefer the entire local generation; never mix or mask a partial update."""
    if primary is not None and primary != MODEL_PATH:
        return primary
    names = ("hazard.ubj", "hazard_bundle.skops", "hazard_bundle.joblib", "hazard_manifest.json")
    if any((DATA / name).exists() for name in names):
        return MODEL_PATH
    bundled = os.getenv("NER_BUNDLED_HAZARD_DIR")
    return Path(bundled) / "hazard.ubj" if bundled else MODEL_PATH


def database_url() -> str:
    configured = os.getenv("DATABASE_URL")
    if configured:
        return configured
    host = os.getenv("NER_DB_HOST")
    port = os.getenv("NER_DB_PORT", "5432").strip() or "5432"
    name = os.getenv("NER_DB_NAME", "ner").strip() or "ner"
    user = os.getenv("NER_DB_USER")
    password = os.getenv("NER_DB_PASSWORD")
    if not host or not user or not password:
        raise RuntimeError("Set DATABASE_URL or NER_DB_HOST, NER_DB_USER and NER_DB_PASSWORD")
    return f"postgresql://{quote(user, safe='')}:{quote(password, safe='')}@{host}:{port}/{quote(name, safe='')}"
