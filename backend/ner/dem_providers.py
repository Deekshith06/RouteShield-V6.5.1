"""Multi-provider 30m DEM ingestion (local GeoTIFF, Copernicus GLO-30, optional OpenTopography SRTM)."""

from __future__ import annotations

import logging
import os
from concurrent.futures import ThreadPoolExecutor, as_completed
from functools import lru_cache
from pathlib import Path
from typing import Literal

import httpx
import numpy as np
import rasterio
from affine import Affine
from pyproj import Geod
from rasterio.io import DatasetReader

from .config import DATA
from .datasets import download_resumable

LOG = logging.getLogger(__name__)
GEOD = Geod(ellps="WGS84")
ARCSECOND = 1.0 / 3600.0
TILE_PAD = 0.01
OPENTOPO_API = "https://portal.opentopography.org/API/globaldem"

DemProvider = Literal["auto", "local", "copernicus", "opentopography"]


def copernicus_tile_url(lon_floor: int, lat_floor: int) -> str:
    ns = "N" if lat_floor >= 0 else "S"
    ew = "E" if lon_floor >= 0 else "W"
    lat_str = f"{ns}{abs(lat_floor):02d}_00"
    lon_str = f"{ew}{abs(lon_floor):03d}_00"
    stem = f"Copernicus_DSM_COG_10_{lat_str}_{lon_str}_DEM"
    return f"https://copernicus-dem-30m.s3.amazonaws.com/{stem}/{stem}.tif"


def validate_dem_raster(dataset: DatasetReader, x: int, y: int, *, require_buffer: bool = False) -> None:
    """Verify single-band EPSG:4326 unrotated ~1-arc-second DEM covering the requested 1x1 deg tile."""
    transform = dataset.transform
    bounds = dataset.bounds
    if dataset.count != 1 or dataset.crs is None or dataset.crs.to_epsg() != 4326:
        raise ValueError(f"DEM tile {x},{y} must be single-band EPSG:4326")
    if transform.b != 0 or transform.d != 0:
        raise ValueError(f"DEM tile {x},{y} has rotated affine transform")
    # Copernicus GLO-30 uses 1 arc-second latitude and 1 arc-second longitude below 50 deg latitude.
    if not (0.5 * ARCSECOND <= transform.a <= 3.5 * ARCSECOND) or not (
        0.5 * ARCSECOND <= -transform.e <= 3.5 * ARCSECOND
    ):
        raise ValueError(f"DEM tile {x},{y} pixel size ({transform.a}, {transform.e}) is not ~1 arc-second")
    pad = 2 * ARCSECOND if require_buffer else -2 * ARCSECOND
    if (
        bounds.left > x - pad
        or bounds.bottom > y - pad
        or bounds.right < x + 1 + pad
        or bounds.top < y + 1 + pad
    ):
        raise ValueError(f"DEM tile {x},{y} does not cover tile extent [{x},{y}]..[{x+1},{y+1}]")


def compute_slope_deg(elevation: np.ndarray, transform: Affine) -> np.ndarray:
    """Compute terrain slope (degrees) using geodesic pixel spacing without eroding valid pixels next to NaNs."""
    rows, cols = elevation.shape
    latitudes = transform.f + (np.arange(rows) + 0.5) * transform.e
    lons = np.full_like(latitudes, transform.c)
    _, _, dx = GEOD.inv(lons, latitudes, lons + abs(transform.a), latitudes)
    _, _, dy = GEOD.inv(lons, latitudes, lons, latitudes + transform.e)

    dzdx = np.full_like(elevation, np.nan, dtype="float32")
    dzdy = np.full_like(elevation, np.nan, dtype="float32")

    # Central difference where both neighbors are finite; fall back to one-sided difference at void boundaries.
    if cols >= 2:
        if cols >= 3:
            both_x = np.isfinite(elevation[:, :-2]) & np.isfinite(elevation[:, 2:])
            dzdx[:, 1:-1] = np.where(both_x, (elevation[:, 2:] - elevation[:, :-2]) / 2.0, dzdx[:, 1:-1])
        fwd_x = np.isnan(dzdx[:, :-1]) & np.isfinite(elevation[:, :-1]) & np.isfinite(elevation[:, 1:])
        dzdx[:, :-1] = np.where(fwd_x, elevation[:, 1:] - elevation[:, :-1], dzdx[:, :-1])
        bwd_x = np.isnan(dzdx[:, 1:]) & np.isfinite(elevation[:, :-1]) & np.isfinite(elevation[:, 1:])
        dzdx[:, 1:] = np.where(bwd_x, elevation[:, 1:] - elevation[:, :-1], dzdx[:, 1:])

    if rows >= 2:
        if rows >= 3:
            both_y = np.isfinite(elevation[:-2, :]) & np.isfinite(elevation[2:, :])
            dzdy[1:-1, :] = np.where(both_y, (elevation[2:, :] - elevation[:-2, :]) / 2.0, dzdy[1:-1, :])
        fwd_y = np.isnan(dzdy[:-1, :]) & np.isfinite(elevation[:-1, :]) & np.isfinite(elevation[1:, :])
        dzdy[:-1, :] = np.where(fwd_y, elevation[1:, :] - elevation[:-1, :], dzdy[:-1, :])
        bwd_y = np.isnan(dzdy[1:, :]) & np.isfinite(elevation[:-1, :]) & np.isfinite(elevation[1:, :])
        dzdy[1:, :] = np.where(bwd_y, elevation[1:, :] - elevation[:-1, :], dzdy[1:, :])

    valid = np.isfinite(elevation) & np.isfinite(dzdx) & np.isfinite(dzdy)
    slope = np.full_like(elevation, np.nan, dtype="float32")
    slope[valid] = np.degrees(np.arctan(np.hypot(dzdx[valid] / dx[:, None].repeat(cols, axis=1)[valid],
                                                  dzdy[valid] / dy[:, None].repeat(cols, axis=1)[valid]))).astype("float32")
    return slope


def retrieve_dem_tile(x: int, y: int, *, provider: DemProvider = "auto", local_dir: Path | None = None) -> tuple[Path, str]:
    """Retrieve and validate a 1x1 deg DEM GeoTIFF from local cache, Copernicus GLO-30, or OpenTopography."""
    srtm_path = DATA / "srtm" / f"e{x}_n{y}.tif"
    cop_path = DATA / "dem" / f"copernicus_e{x}_n{y}.tif"
    local_candidates = []
    if local_dir is not None:
        local_candidates.extend([local_dir / f"e{x}_n{y}.tif", local_dir / f"copernicus_e{x}_n{y}.tif"])
    local_candidates.extend([cop_path, srtm_path])

    if provider in {"auto", "local"}:
        for candidate in local_candidates:
            if candidate.is_file():
                try:
                    with rasterio.open(candidate) as ds:
                        validate_dem_raster(ds, x, y)
                    src = "copernicus_glo30" if "copernicus" in candidate.name else "local_geotiff"
                    return candidate, src
                except (OSError, ValueError, rasterio.errors.RasterioError):
                    LOG.warning("Cached DEM %s failed validation; ignoring", candidate)
        if provider == "local":
            raise FileNotFoundError(f"No valid local DEM GeoTIFF found for tile ({x}, {y})")

    if provider in {"auto", "copernicus"}:
        try:
            url = copernicus_tile_url(x, y)
            download_resumable(url, cop_path, min_bytes=1024, timeout_sec=180.0)
            with rasterio.open(cop_path) as ds:
                validate_dem_raster(ds, x, y)
            return cop_path, "copernicus_glo30"
        except Exception as exc:
            cop_path.unlink(missing_ok=True)
            if provider == "copernicus":
                raise RuntimeError(f"Copernicus DEM tile ({x}, {y}) failed: {exc}") from exc
            LOG.warning("Copernicus DEM tile (%s,%s) failed (%s); falling back if OpenTopography configured", x, y, exc)

    key = os.getenv("OPENTOPOGRAPHY_API_KEY")
    if not key:
        raise RuntimeError(
            f"DEM tile ({x}, {y}) unavailable via Copernicus/local and OPENTOPOGRAPHY_API_KEY is unset"
        )
    try:
        download_resumable(
            OPENTOPO_API,
            srtm_path,
            params={
                "demtype": "SRTMGL1",
                "south": y - TILE_PAD,
                "north": y + 1 + TILE_PAD,
                "west": x - TILE_PAD,
                "east": x + 1 + TILE_PAD,
                "outputFormat": "GTiff",
                "API_Key": key,
            },
            min_bytes=1024,
            timeout_sec=180.0,
        )
        with rasterio.open(srtm_path) as ds:
            validate_dem_raster(ds, x, y, require_buffer=True)
        return srtm_path, "opentopography_srtmgl1"
    except httpx.HTTPError as exc:
        srtm_path.unlink(missing_ok=True)
        raise RuntimeError(f"OpenTopography SRTM tile ({x}, {y}) failed") from exc


def prefetch_dem_tiles(
    tiles: set[tuple[int, int]],
    *,
    provider: DemProvider = "auto",
    max_workers: int = 6,
) -> dict[tuple[int, int], str]:
    """Download/validate needed 1x1 deg DEM tiles concurrently before sampling."""
    results: dict[tuple[int, int], str] = {}
    if not tiles:
        return results
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        futures = {pool.submit(retrieve_dem_tile, x, y, provider=provider): (x, y) for x, y in sorted(tiles)}
        for future in as_completed(futures):
            coord = futures[future]
            try:
                _, source = future.result()
                results[coord] = source
            except (OSError, RuntimeError, ValueError, httpx.HTTPError, rasterio.errors.RasterioError) as exc:
                LOG.warning("DEM tile %s failed during prefetch (%s); edges there will stay unscored", coord, exc)
    return results


@lru_cache(maxsize=6)
def load_terrain_tile(
    x: int, y: int, provider: DemProvider = "auto"
) -> tuple[np.ndarray, np.ndarray, Affine, str]:
    path, source = retrieve_dem_tile(x, y, provider=provider)
    with rasterio.open(path) as dem:
        elevation = dem.read(1, masked=True).astype("float32").filled(np.nan)
        transform = dem.transform
    slope = compute_slope_deg(elevation, transform)
    return elevation, slope, ~transform, source
