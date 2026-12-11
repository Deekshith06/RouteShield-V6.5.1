import asyncio
import hashlib
import io
import json
import logging
import math
import os
import secrets
from collections import OrderedDict, defaultdict
from collections.abc import AsyncIterator, Awaitable, Callable, Sequence
from contextlib import asynccontextmanager, suppress
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from time import perf_counter
from typing import Annotated, Any, Literal, TypeVar
from uuid import UUID

import asyncpg
import mapbox_vector_tile
from fastapi import (
    FastAPI,
    File,
    Form,
    Header,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
    WebSocket,
    WebSocketDisconnect,
)
from PIL import Image, UnidentifiedImageError
from pydantic import Field, ValidationError
from fastapi.responses import FileResponse
from starlette.middleware.gzip import GZipMiddleware
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .config import BOUNDS, GEOGRAPHY_LOCK, HUBS, MODEL_PATH, RISK_ALERT, database_url, hazard_model_read_path
from .contracts import (
    AuditLogEntry,
    Contract,
    CorridorWeatherRequest,
    CorridorWeatherResponse,
    DeviceRegisterRequest,
    DistrictScore,
    Feature,
    FeatureCollection,
    FleetFrame,
    IncidentInput,
    IncidentReceipt,
    IncidentReconcileRequest,
    IncidentSummary,
    LiveTelemetryInput,
    LiveTelemetryRecord,
    LoginRequest,
    LoginResponse,
    LogisticsRecommendationsResponse,
    NetworkStatus,
    OfflineGraphPack,
    OfflineTileManifest,
    PointGeometry,
    RegionPackInfo,
    RegisteredDeviceRecord,
    RoadViewport,
    RouteRequest,
    RouteResponse,
    UserStatusRequest,
)
from .ml_hazard_model import load_model_with_digest
from .regions import REGION_PACKS, get_region_pack
from .routing_engine import (
    GraphStore,
    RouteUnavailable,
    ScenarioCache,
    Snapshot,
    SnapshotUpdating,
    compare,
    score_edges,
)
from .security import (
    NO_STORE_HEADERS,
    SECURITY_HEADERS,
    Role,
    SlidingWindowLimiter,
    _session_secrets,
    authenticate_user_db,
    check_rate_limit_distributed,
    client_ip,
    extract_session_token,
    generate_sbom,
    hash_password,
    issue_token,
    persist_session_db,
    require_roles_db,
    revoke_all_user_sessions_db,
    revoke_token_db,
    sync_configured_users_db,
)
from .telematics_ws import Simulator, build_logistics_recommendations
from .weather_service import fetch_corridor_weather

LOG = logging.getLogger("routeshield.api")
MAX_PHOTO = 900_000
WGS84_MAX_LAT = 85.05112878
TILE_MIN, TILE_MAX = 6, 10
MAX_WS_PER_IP = 10
MAX_WS_SUBSCRIBERS = 250


@dataclass
class Runtime:
    pool: asyncpg.Pool
    graphs: GraphStore
    fleet: Simulator
    model: Any
    model_digest: str | None
    workers: asyncio.Semaphore
    scenario_cache: ScenarioCache | None = None
    offline_graph_cache: OrderedDict[tuple[str, int, int], bytes] = None  # type: ignore[assignment]
    tile_cache: OrderedDict[tuple[int, int, int, int], bytes] = None  # type: ignore[assignment]
    district_cache: OrderedDict[int, bytes] = None  # type: ignore[assignment]
    route_cache: OrderedDict[tuple[Any, ...], RouteResponse] = None  # type: ignore[assignment]
    route_inflight: dict[tuple[Any, ...], asyncio.Future[RouteResponse]] = field(default_factory=dict)
    pack_lock: asyncio.Lock = None  # type: ignore[assignment]
    tile_lock: asyncio.Lock = None  # type: ignore[assignment]
    ws_counts: dict[str, int] = field(default_factory=lambda: defaultdict(int))
    metrics: dict[str, int] = field(
        default_factory=lambda: {
            "requests_total": 0,
            "errors_5xx": 0,
            "rate_limited": 0,
            "route_cache_hits": 0,
            "route_cache_misses": 0,
        }
    )

    def __post_init__(self) -> None:
        if self.offline_graph_cache is None:
            self.offline_graph_cache = OrderedDict()
        if self.tile_cache is None:
            self.tile_cache = OrderedDict()
        if self.district_cache is None:
            self.district_cache = OrderedDict()
        if self.route_cache is None:
            self.route_cache = OrderedDict()
        if self.pack_lock is None:
            self.pack_lock = asyncio.Lock()
        if self.tile_lock is None:
            self.tile_lock = asyncio.Lock()


AUTH_LIMITER = SlidingWindowLimiter(limit=int(os.getenv("NER_AUTH_RATE_LIMIT", "25")), window_sec=60)
MUTATION_LIMITER = SlidingWindowLimiter(limit=int(os.getenv("NER_MUTATION_RATE_LIMIT", "120")), window_sec=60)
ROUTE_LIMITER = SlidingWindowLimiter(limit=int(os.getenv("NER_ROUTE_RATE_LIMIT", "300")), window_sec=60)
TILE_LIMITER = SlidingWindowLimiter(limit=int(os.getenv("NER_TILE_RATE_LIMIT", "1500")), window_sec=60)
PACK_LIMITER = SlidingWindowLimiter(limit=int(os.getenv("NER_PACK_RATE_LIMIT", "60")), window_sec=60)
READ_LIMITER = SlidingWindowLimiter(limit=int(os.getenv("NER_READ_RATE_LIMIT", "300")), window_sec=60)


async def write_audit_log(
    conn: asyncpg.Connection | asyncpg.Pool,
    *,
    actor_role: str,
    actor_id: str,
    action: str,
    resource: str,
    status_code: int,
    ip_addr: str = "",
    details: dict[str, Any] | None = None,
) -> None:
    has_table = await conn.fetchval("SELECT to_regclass('audit_logs') IS NOT NULL")
    if not has_table:
        return
    await conn.execute(
        """
        INSERT INTO audit_logs(actor_role, actor_id, action, resource, status_code, ip_addr, details)
        VALUES($1, $2, $3, $4, $5, $6, $7::jsonb)
        """,
        actor_role,
        actor_id,
        action,
        resource,
        status_code,
        ip_addr,
        json.dumps(details or {}),
    )


async def init_connection(conn: asyncpg.Connection) -> None:
    await conn.set_type_codec(
        "jsonb",
        encoder=lambda v: v if isinstance(v, str) else json.dumps(v),
        decoder=json.loads,
        schema="pg_catalog",
    )


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    # Fail fast in production if required session secret is weak or missing
    _session_secrets()
    pool = await asyncpg.create_pool(database_url(), min_size=1, max_size=16, init=init_connection,
                                     command_timeout=60)
    async with pool:
        await sync_configured_users_db(pool)
        store = GraphStore(pool)
        fleet = Simulator(store, pool)
        model_path = hazard_model_read_path()
        has_model = (
            model_path.exists()
            or model_path.with_name("hazard_bundle.skops").exists()
            or model_path.with_name("hazard_bundle.joblib").exists()
        )
        model, digest = await asyncio.to_thread(load_model_with_digest) if has_model else (None, None)
        worker_limit = max(6, min(16, (os.cpu_count() or 6) * 2))
        app.state.runtime = Runtime(pool, store, fleet, model, digest, asyncio.Semaphore(worker_limit))
        fleet_enabled = os.getenv("NER_FLEET_ENABLED", "true").lower() != "false"
        worker = asyncio.create_task(fleet.run()) if fleet_enabled else None
        try:
            yield
        finally:
            if worker is not None:
                worker.cancel()
                with suppress(asyncio.CancelledError):
                    await worker


class SelectiveGZipMiddleware(GZipMiddleware):
    """Skip gzip buffering for large quantized ONNX binary downloads."""

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope.get("path", "").startswith("/api/v1/offline-slm/"):
            await self.app(scope, receive, send)
            return
        await super().__call__(scope, receive, send)


app = FastAPI(title="NER Logistics Intelligence", version="2.0.0", lifespan=lifespan)
app.add_middleware(SelectiveGZipMiddleware, minimum_size=1024)


def _is_no_store_path(path: str) -> bool:
    return path.startswith(
        (
            "/api/v1/auth/",
            "/api/v1/telemetry",
            "/api/v1/devices",
            "/api/v1/users",
            "/api/v1/incidents/queue",
            "/api/v1/audit-logs",
            "/api/v1/admin/",
            "/api/v1/system/sbom",
        )
    )


@app.middleware("http")
async def security_and_rate_limit_middleware(request: Request, call_next: Callable[[Request], Awaitable[Response]]) -> Response:
    req_id = request.headers.get("x-request-id") or secrets.token_hex(8)
    started = perf_counter()
    ip = client_ip(request)
    path = request.url.path
    limiter: tuple[str, SlidingWindowLimiter] | None = None
    if path == "/api/v1/auth/login" and request.method == "POST":
        limiter = ("auth", AUTH_LIMITER)
    elif request.method in {"POST", "PATCH", "PUT", "DELETE"} and path.startswith(
        ("/api/v1/incidents", "/api/v1/telemetry", "/api/v1/devices", "/api/v1/users", "/api/v1/fleet", "/api/v1/admin")
    ):
        limiter = ("mutation", MUTATION_LIMITER)
    elif path == "/api/v1/route" and request.method == "POST":
        limiter = ("route", ROUTE_LIMITER)
    elif path.startswith("/api/v1/tiles/"):
        limiter = ("tile", TILE_LIMITER)
    elif path in {"/api/v1/offline-graph", "/api/v1/offline-tiles"}:
        limiter = ("pack", PACK_LIMITER)
    elif path.startswith("/api/v1/"):
        limiter = ("read", READ_LIMITER)

    state = getattr(app.state, "runtime", None)
    remaining_hdr: str | None = None
    if limiter is not None:
        bucket, engine = limiter
        pool = state.pool if state is not None else None
        ok, rem, retry = await check_rate_limit_distributed(pool, f"{bucket}:{ip}", engine)
        if not ok:
            if state is not None:
                state.metrics["rate_limited"] += 1
            return Response(
                content=json.dumps({"detail": "Rate limit exceeded; retry later", "request_id": req_id}),
                status_code=429,
                media_type="application/json",
                headers={
                    "Retry-After": str(retry),
                    "X-RateLimit-Remaining": "0",
                    "X-Request-ID": req_id,
                    **SECURITY_HEADERS,
                },
            )
        remaining_hdr = str(rem)

    response = await call_next(request)
    if state is not None:
        state.metrics["requests_total"] += 1
        if response.status_code >= 500:
            state.metrics["errors_5xx"] += 1
    for k, v in SECURITY_HEADERS.items():
        response.headers.setdefault(k, v)
    response.headers["X-Request-ID"] = req_id
    if _is_no_store_path(path):
        for k, v in NO_STORE_HEADERS.items():
            response.headers[k] = v
    if remaining_hdr is not None:
        response.headers["X-RateLimit-Remaining"] = remaining_hdr
    LOG.info(
        json.dumps(
            {
                "event": "http_request",
                "request_id": req_id,
                "method": request.method,
                "path": path,
                "status": response.status_code,
                "duration_ms": round((perf_counter() - started) * 1000, 2),
                "client_ip": ip,
            }
        )
    )
    return response


def runtime() -> Runtime:
    return app.state.runtime


def allows_origin(origin: str | None, host: str | None) -> bool:
    if origin is None:
        return True
    configured = os.getenv("NER_PUBLIC_ORIGIN")
    allowed = {configured} if configured else {f"http://{host}", f"https://{host}"}
    return origin in allowed


@app.middleware("http")
async def guard_incident_write(request: Request, call_next: Callable[[Request], Awaitable[Response]]) -> Response:
    if (
        request.method in {"POST", "PATCH", "PUT", "DELETE"}
        and request.url.path.startswith(
            ("/api/v1/incidents", "/api/v1/telemetry", "/api/v1/devices", "/api/v1/users", "/api/v1/fleet", "/api/v1/admin")
        )
        and not allows_origin(request.headers.get("origin"), request.headers.get("host"))
    ):
        return Response(status_code=403)
    return await call_next(request)


class IncidentUploadLimit:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if (scope["type"] != "http" or scope["method"] != "POST"
                or scope["path"].rstrip("/") != "/api/v1/incidents"):
            await self.app(scope, receive, send)
            return
        limit = MAX_PHOTO + 24_000
        length = next((value for key, value in scope["headers"] if key == b"content-length"), None)
        if length is not None:
            if not length.isdigit():
                await Response(status_code=400)(scope, receive, send)
                return
            if len(length) > 9 or int(length) > limit:
                await Response(status_code=413)(scope, receive, send)
                return

        body: bytearray | None = bytearray()
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            chunk = message.get("body", b"")
            if len(body) + len(chunk) > limit:
                await Response(status_code=413)(scope, receive, send)
                return
            body.extend(chunk)
            if not message.get("more_body", False):
                break

        async def replay() -> Message:
            nonlocal body
            if body is None:
                return await receive()
            data = bytes(body)
            body = None
            return {"type": "http.request", "body": data, "more_body": False}

        await self.app(scope, replay, send)


app.add_middleware(IncidentUploadLimit)


T = TypeVar("T")


async def bounded_work(operation: Callable[[], T]) -> T:
    gate = runtime().workers
    try:
        await asyncio.wait_for(gate.acquire(), timeout=1.5)
    except TimeoutError as exc:
        raise HTTPException(503, "Routing service is busy; retry shortly", headers={"Retry-After": "1"}) from exc
    task = asyncio.create_task(asyncio.to_thread(operation))

    def release(finished: asyncio.Task[T]) -> None:
        gate.release()
        if not finished.cancelled():
            finished.exception()

    task.add_done_callback(release)
    # A disconnected caller must not release the slot while its thread still runs.
    return await asyncio.shield(task)


@app.get("/healthz")
async def healthz() -> dict[str, Any]:
    state = runtime()
    db_ok = bool(await state.pool.fetchval("SELECT 1"))
    return {"status": "ok" if db_ok else "degraded", "db": db_ok, "model_loaded": state.model is not None}


@app.get("/api/v1/status", response_model=NetworkStatus)
async def status() -> NetworkStatus:
    state = runtime()
    row = await state.pool.fetchrow("""
      SELECT (SELECT revision FROM graph_revision) AS revision,
             (SELECT value FROM geography_generation) AS geography_generation,
             count(*) AS edges, count(*) FILTER (WHERE blocked) AS closed_edges,
             count(*) FILTER (WHERE NOT blocked AND risk_score >= $1::double precision
               AND weather_at > transaction_timestamp() - interval '3 hours') AS elevated_edges,
             count(*) FILTER (WHERE risk_score IS NOT NULL
               AND weather_at > transaction_timestamp() - interval '3 hours') AS scored_edges,
             count(*) FILTER (WHERE soil_saturation_index IS NOT NULL
               AND weather_at > transaction_timestamp() - interval '3 hours') AS fresh_wetness,
             count(*) FILTER (WHERE risk_score IS NOT NULL
               AND weather_at > transaction_timestamp() - interval '3 hours'
               AND hazard_model_sha256 IS NOT NULL AND hazard_model_sha256 <> $2::text) AS model_mismatches,
             max(weather_at) AS weather_at
      FROM effective_road_segments
    """, RISK_ALERT, state.model_digest)
    values = dict(row)
    wetness = values.pop("fresh_wetness")
    mismatches = values.pop("model_mismatches")
    return NetworkStatus(**values, hubs=HUBS, risk_alert=RISK_ALERT,
                         model_loaded=state.model is not None, weather_fresh=wetness > 0,
                         scenario_available=state.model is not None and wetness > 0 and mismatches == 0,
                         backend_version="6.5.1")


def scenario_model(state: Runtime, snapshot: Snapshot) -> tuple[Any, str]:
    if state.model is None or state.model_digest is None:
        raise RouteUnavailable("Train the hazard model before using simulated rainfall")
    if snapshot.model_digests - {state.model_digest}:
        raise RouteUnavailable("Weather scores use a different model. Refresh weather and restart the API.")
    if not any(edge.saturation is not None for edge in snapshot.edges.values()):
        raise RouteUnavailable("Refresh weather before simulating rainfall. Antecedent moisture is unavailable.")
    return state.model, state.model_digest


def _route_cache_key(snapshot: Snapshot, request: RouteRequest, model_digest: str | None) -> tuple[Any, ...]:
    origin_key = request.origin if isinstance(request.origin, str) else (round(request.origin.lon, 5), round(request.origin.lat, 5))
    dest_key = (
        request.destination
        if isinstance(request.destination, str)
        else (round(request.destination.lon, 5), round(request.destination.lat, 5))
    )
    rain_key = None if request.simulation_rain_mm is None else round(request.simulation_rain_mm, 2)
    return (
        snapshot.revision,
        model_digest if rain_key is not None else None,
        origin_key,
        dest_key,
        request.risk_aversion.value,
        request.mode.value,
        rain_key,
        request.vehicle_weight_t,
        request.vehicle_height_m,
        request.require_hgv,
    )


@app.post("/api/v1/route", response_model=RouteResponse)
async def route(request: RouteRequest) -> RouteResponse:
    try:
        state = runtime()
        snapshot = await state.graphs.get()
        rain = request.simulation_rain_mm
        digest: str | None = None
        model: Any = None
        if rain is not None:
            model, digest = scenario_model(state, snapshot)

        key = _route_cache_key(snapshot, request, digest)
        cached = state.route_cache.get(key)
        if cached is not None and cached.valid_until > datetime.now(UTC):
            state.route_cache.move_to_end(key)
            state.metrics["route_cache_hits"] += 1
            return cached
        if cached is not None:
            state.route_cache.pop(key, None)

        inflight = state.route_inflight.get(key)
        if inflight is not None:
            state.metrics["route_cache_hits"] += 1
            return await asyncio.shield(inflight)

        state.metrics["route_cache_misses"] += 1
        loop = asyncio.get_running_loop()
        future: asyncio.Future[RouteResponse] = loop.create_future()
        state.route_inflight[key] = future
        try:
            if rain is None:
                result = await bounded_work(lambda: compare(snapshot, request))
            else:
                result = await bounded_work(
                    lambda: compare(snapshot, request, snapshot.evaluate_scenario(str(digest), rain, model))
                )
            state.route_cache[key] = result
            if len(state.route_cache) > 512:
                state.route_cache.popitem(last=False)
            if not future.done():
                future.set_result(result)
            return result
        except Exception as exc:
            if not future.done():
                future.set_exception(exc)
            raise
        finally:
            state.route_inflight.pop(key, None)
    except SnapshotUpdating as exc:
        raise HTTPException(503, detail=str(exc)) from exc
    except RouteUnavailable as exc:
        raise HTTPException(422, detail=str(exc)) from exc


@app.get("/api/v1/district-connectivity", response_model=list[DistrictScore])
async def districts() -> list[DistrictScore]:
    try:
        return (await runtime().graphs.get()).districts
    except SnapshotUpdating as exc:
        raise HTTPException(503, detail=str(exc)) from exc
    except RouteUnavailable as exc:
        if str(exc) == "The road network has not been imported":
            return []
        raise HTTPException(503, detail=str(exc)) from exc


@app.get("/api/v1/boundaries/districts")
async def district_boundaries() -> Response:
    """Return topology-simplified NER district polygons as GeoJSON for self-hosted offline/CSP basemap."""
    state = runtime()
    current_gen = int((await state.pool.fetchval("SELECT value FROM geography_generation WHERE singleton")) or 0)
    cached = state.district_cache.get(current_gen)
    if cached is not None:
        state.district_cache.move_to_end(current_gen)
        return Response(content=cached, media_type="application/json", headers={"Cache-Control": "private, max-age=300"})
    rows = await state.pool.fetch(
        """
        SELECT id, name, state_name,
               ST_AsGeoJSON(ST_SimplifyPreserveTopology(geom, 0.008), 5)::jsonb AS geometry
        FROM districts
        ORDER BY state_name NULLS LAST, name
        """
    )
    payload = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": row["geometry"],
                "properties": {"id": row["id"], "name": row["name"], "state_name": row["state_name"]},
            }
            for row in rows
            if row["geometry"] is not None
        ],
    }
    encoded = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    state.district_cache[current_gen] = encoded
    while len(state.district_cache) > 4:
        state.district_cache.popitem(last=False)
    return Response(content=encoded, media_type="application/json", headers={"Cache-Control": "private, max-age=300"})


ROAD_VIEWPORT_SQL = """
    SELECT DISTINCT ON (physical_key) id, physical_key FROM effective_road_segments
    WHERE geom && ST_MakeEnvelope($1,$2,$3,$4,4326)
    ORDER BY physical_key, blocked DESC,
      CASE WHEN weather_at > transaction_timestamp() - interval '3 hours' THEN risk_score END DESC NULLS LAST,
      id LIMIT 14001
"""


@app.get("/api/v1/roads", response_model=RoadViewport)
async def roads(west: Annotated[float, Query(ge=-180, le=180)],
                south: Annotated[float, Query(ge=-90, le=90)],
                east: Annotated[float, Query(ge=-180, le=180)],
                north: Annotated[float, Query(ge=-90, le=90)],
                rain: Annotated[float | None, Query(ge=0, le=250)] = None) -> RoadViewport:
    if west >= east or south >= north:
        raise HTTPException(422, "Supply an ordered viewport")
    state = runtime()
    try:
        for _ in range(3):
            snapshot = await state.graphs.get()
            async with (
                state.pool.acquire() as conn,
                conn.transaction(isolation="repeatable_read", readonly=True),
            ):
                    values = await conn.fetchrow(
                        "SELECT revision, transaction_timestamp() AS now FROM graph_revision"
                    )
                    if values["revision"] != snapshot.revision or values["now"] >= snapshot.valid_until:
                        continue
                    rows = await conn.fetch(ROAD_VIEWPORT_SQL, west, south, east, north)
                    break
        else:
            raise SnapshotUpdating("Road graph is updating; retry shortly")
    except SnapshotUpdating as exc:
        raise HTTPException(503, detail=str(exc)) from exc
    except RouteUnavailable as exc:
        if str(exc) == "The road network has not been imported":
            return RoadViewport(truncated=False,
                revision=await state.pool.fetchval("SELECT revision FROM graph_revision"),
                roads=FeatureCollection(features=[]))
        raise HTTPException(503, detail=str(exc)) from exc
    selected = [snapshot.edges[row["id"]] for row in rows[:14_000]]
    scores = None
    if rain is not None:
        try:
            model, _ = scenario_model(state, snapshot)
        except RouteUnavailable as exc:
            raise HTTPException(422, detail=str(exc)) from exc
        if selected:
            scores = await bounded_work(lambda: score_edges(model, selected, rain))
    features = [edge.feature(scores[edge.id] if scores is not None else edge.risk) for edge in selected]
    return RoadViewport(truncated=len(rows) > 14_000, revision=snapshot.revision,
                        roads=FeatureCollection(features=features))


@app.get("/api/v1/incidents", response_model=FeatureCollection)
async def get_incidents() -> FeatureCollection:
    rows = await runtime().pool.fetch("""
      SELECT id,ST_X(geom) AS lon,ST_Y(geom) AS lat,incident_type,severity,passability,
         verified,physical_key IS NOT NULL AS matched,
         (needs_road_review OR physical_key IS NULL) AS needs_road_review,
         location_source,position_accuracy_m,reported_at
      FROM incidents WHERE NOT resolved ORDER BY received_at DESC LIMIT 500
    """)
    return FeatureCollection(features=[
        Feature(geometry=PointGeometry(coordinates=(row["lon"], row["lat"])),
                properties={"id": str(row["id"]), "incident_type": row["incident_type"],
                 "severity": row["severity"], "passability": row["passability"],
                 "verified": row["verified"], "matched": row["matched"],
                 "needs_road_review": row["needs_road_review"],
                 "location_source": row["location_source"],
                 "position_accuracy_m": row["position_accuracy_m"],
                 "reported_at": row["reported_at"].isoformat()}) for row in rows
    ])


def validate_photo(data: bytes) -> None:
    if len(data) > MAX_PHOTO:
        raise HTTPException(413, "The compressed photograph exceeds 900 KB")
    try:
        with Image.open(io.BytesIO(data), formats=["JPEG"]) as image:
            if image.width * image.height > 4_000_000:
                raise ValueError("JPEG pixel count exceeds the upload limit")
            image.load()
    except (ValueError, UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
        raise HTTPException(422, "Submit a valid compressed JPEG photograph") from exc


@app.post("/api/v1/incidents", response_model=IncidentReceipt)
async def create_incident(
    http_req: Request,
    report: Annotated[str, Form()],
    photo: Annotated[UploadFile | None, File()] = None,
    authorization: Annotated[str | None, Header()] = None,
    x_session_token: Annotated[str | None, Header()] = None,
) -> IncidentReceipt:
    actor_id, role = await require_roles_db(
        runtime().pool,
        (Role.FIELD_ENGINEER, Role.DRIVER, Role.DISPATCHER, Role.REVIEWER, Role.ADMINISTRATOR),
        authorization=authorization,
        x_session_token=x_session_token,
    )
    try:
        data = IncidentInput.model_validate_json(report)
    except ValidationError as exc:
        raise HTTPException(422, json.loads(exc.json(include_url=False))) from exc
    west, south, east, north = BOUNDS
    lon, lat = data.position.lon, data.position.lat
    if not (west <= lon <= east and south <= lat <= north):
        raise HTTPException(422, "Report coordinates are outside the imported NER area")
    if data.reported_at > datetime.now(UTC) + timedelta(minutes=10):
        raise HTTPException(422, "The device clock is more than 10 minutes ahead")
    image = await photo.read(MAX_PHOTO + 1) if photo is not None else None
    if image is not None:
        await asyncio.to_thread(validate_photo, image)
    digest = hashlib.sha256(data.model_dump_json().encode() + (image or b"")).hexdigest()
    audit_init = [{
        "action": "submitted",
        "at": datetime.now(UTC).isoformat(),
        "location_source": data.location_source,
        "reporter": actor_id,
        "role": role.value,
    }]
    async with runtime().pool.acquire() as conn, conn.transaction():
            await conn.execute("SELECT pg_advisory_xact_lock_shared($1::bigint)", GEOGRAPHY_LOCK)
            await conn.execute("SELECT pg_advisory_xact_lock(hashtextextended($1::text,42))", str(data.id))
            has_ext = await conn.fetchval(
                "SELECT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid = 'incidents'::regclass AND attname = 'location_source' AND NOT attisdropped)"
            )
            has_channel = await conn.fetchval(
                "SELECT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid = 'incidents'::regclass AND attname = 'reporter_username' AND NOT attisdropped)"
            )
            if has_channel:
                prior = await conn.fetchrow(
                    "SELECT physical_key,verified,payload_hash,reporter_username FROM incidents WHERE id=$1",
                    data.id,
                )
            else:
                prior = await conn.fetchrow("SELECT physical_key,verified,payload_hash FROM incidents WHERE id=$1", data.id)

            if prior is None:
                if has_channel:
                    await conn.execute("""
                  INSERT INTO incidents(id,geom,physical_key,incident_type,severity,passability,reported_at,photo,payload_hash,
                                        location_source,position_accuracy_m,position_timestamp,description,reporter_name,
                                        reporter_username,submission_channel,audit_history)
                  SELECT $1,p.geom,r.physical_key,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'operator_authenticated',$16::jsonb
                  FROM (SELECT ST_SetSRID(ST_MakePoint($2,$3),4326) AS geom) p
                  LEFT JOIN LATERAL (
                    SELECT min(candidates.physical_key) AS physical_key
                    FROM (
                        SELECT physical_key FROM road_segments
                        WHERE ST_DWithin(geom::geography, p.geom::geography, 120)
                        GROUP BY physical_key
                    ) candidates
                    HAVING count(*) = 1
                  ) r ON true ON CONFLICT(id) DO NOTHING
                """, data.id, lon, lat, data.incident_type, data.severity, data.passability,
                    data.reported_at, image, digest, data.location_source, data.position_accuracy_m,
                    data.position_timestamp, data.description, actor_id, actor_id, json.dumps(audit_init))
                elif has_ext:
                    await conn.execute("""
                  INSERT INTO incidents(id,geom,physical_key,incident_type,severity,passability,reported_at,photo,payload_hash,
                                        location_source,position_accuracy_m,position_timestamp,description,reporter_name,audit_history)
                  SELECT $1,p.geom,r.physical_key,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb
                  FROM (SELECT ST_SetSRID(ST_MakePoint($2,$3),4326) AS geom) p
                  LEFT JOIN LATERAL (
                    SELECT min(candidates.physical_key) AS physical_key
                    FROM (
                        SELECT physical_key FROM road_segments
                        WHERE ST_DWithin(geom::geography, p.geom::geography, 120)
                        GROUP BY physical_key
                    ) candidates
                    HAVING count(*) = 1
                  ) r ON true ON CONFLICT(id) DO NOTHING
                """, data.id, lon, lat, data.incident_type, data.severity, data.passability,
                    data.reported_at, image, digest, data.location_source, data.position_accuracy_m,
                    data.position_timestamp, data.description, actor_id, json.dumps(audit_init))
                else:
                    await conn.execute("""
                  INSERT INTO incidents(id,geom,physical_key,incident_type,severity,passability,reported_at,photo,payload_hash)
                  SELECT $1,p.geom,r.physical_key,$4,$5,$6,$7,$8,$9
                  FROM (SELECT ST_SetSRID(ST_MakePoint($2,$3),4326) AS geom) p
                  LEFT JOIN LATERAL (
                    SELECT min(candidates.physical_key) AS physical_key
                    FROM (
                        SELECT physical_key FROM road_segments
                        WHERE ST_DWithin(geom::geography, p.geom::geography, 120)
                        GROUP BY physical_key
                    ) candidates
                    HAVING count(*) = 1
                  ) r ON true ON CONFLICT(id) DO NOTHING
                """, data.id, lon, lat, data.incident_type, data.severity, data.passability,
                    data.reported_at, image, digest)
                await write_audit_log(
                    conn,
                    actor_role=role.value,
                    actor_id=actor_id,
                    action="incident.submit",
                    resource=f"incidents/{data.id}",
                    status_code=200,
                    ip_addr=client_ip(http_req),
                    details={"incident_type": data.incident_type, "passability": data.passability},
                )
            elif has_channel and prior["reporter_username"] and prior["reporter_username"] != actor_id and role not in {Role.ADMINISTRATOR, Role.DISPATCHER}:
                raise HTTPException(403, "Report ID belongs to a different operator")
            row = prior or await conn.fetchrow("SELECT physical_key,verified,payload_hash FROM incidents WHERE id=$1", data.id)
            if row["payload_hash"] != digest:
                raise HTTPException(409, "This report ID is already bound to a different payload")
            revision = await conn.fetchval("SELECT revision FROM graph_revision")
    return IncidentReceipt(id=data.id, matched=row["physical_key"] is not None, verified=row["verified"],
                           revision=revision)


class Review(Contract):
    action: Literal["verify", "resolve"]


@app.patch("/api/v1/incidents/{report_id}", response_model=IncidentReceipt)
async def review_incident(
    report_id: UUID,
    request: Review,
    http_req: Request,
    authorization: Annotated[str | None, Header()] = None,
    x_review_token: Annotated[str | None, Header()] = None,
    x_session_token: Annotated[str | None, Header()] = None,
) -> IncidentReceipt:
    actor_id, role = await require_roles_db(
        runtime().pool,
        (Role.REVIEWER, Role.DISPATCHER, Role.ADMINISTRATOR),
        authorization=authorization,
        x_reviewer_token=x_review_token,
        reviewer_secret=os.getenv("NER_REVIEW_TOKEN", ""),
        x_session_token=x_session_token,
    )
    async with runtime().pool.acquire() as conn, conn.transaction():
            has_ext = await conn.fetchval(
                "SELECT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid = 'incidents'::regclass AND attname = 'audit_history' AND NOT attisdropped)"
            )
            if has_ext:
                row = await conn.fetchrow("""
                    SELECT physical_key, verified, resolved, needs_road_review, audit_history,
                           COALESCE(routing_valid_until > transaction_timestamp(), false) AS active
                    FROM incidents WHERE id=$1 FOR UPDATE
                """, report_id)
            else:
                row = await conn.fetchrow("""
                    SELECT physical_key, verified, resolved, needs_road_review,
                           COALESCE(routing_valid_until > transaction_timestamp(), false) AS active
                    FROM incidents WHERE id=$1 FOR UPDATE
                """, report_id)
            if row is None:
                raise HTTPException(404, "Unknown report")
            should_update = not row["resolved"] and (
                request.action == "resolve" or
                (row["physical_key"] is not None and not row["needs_road_review"] and not row["active"])
            )
            if should_update:
                if has_ext:
                    hist = list(row["audit_history"] or [])
                    hist.append({"action": request.action, "actor": actor_id, "role": role.value, "at": datetime.now(UTC).isoformat()})
                    row = await conn.fetchrow("""
                        UPDATE incidents SET verified=verified OR $2='verify',resolved=resolved OR $2='resolve',
                            audit_history=$3::jsonb, reconciled_by=$4, reconciled_at=now()
                        WHERE id=$1 RETURNING physical_key,verified
                    """, report_id, request.action, json.dumps(hist), actor_id)
                else:
                    row = await conn.fetchrow("""
                        UPDATE incidents SET verified=verified OR $2='verify',resolved=resolved OR $2='resolve'
                        WHERE id=$1 RETURNING physical_key,verified
                    """, report_id, request.action)
                await write_audit_log(
                    conn,
                    actor_role=role.value,
                    actor_id=actor_id,
                    action=f"incident.{request.action}",
                    resource=f"incidents/{report_id}",
                    status_code=200,
                    ip_addr=client_ip(http_req),
                )
            revision = await conn.fetchval("SELECT revision FROM graph_revision")
    return IncidentReceipt(id=report_id, matched=row["physical_key"] is not None,
                           verified=row["verified"], revision=revision)


@app.get("/api/v1/incidents/queue", response_model=list[IncidentSummary])
async def list_incident_queue(
    needs_road_review: Annotated[bool | None, Query()] = None,
    authorization: Annotated[str | None, Header()] = None,
    x_review_token: Annotated[str | None, Header()] = None,
    x_session_token: Annotated[str | None, Header()] = None,
) -> list[IncidentSummary]:
    await require_roles_db(
        runtime().pool,
        (Role.REVIEWER, Role.DISPATCHER, Role.ADMINISTRATOR, Role.ANALYST),
        authorization=authorization,
        x_reviewer_token=x_review_token,
        reviewer_secret=os.getenv("NER_REVIEW_TOKEN", ""),
        x_session_token=x_session_token,
    )
    rows = await runtime().pool.fetch(
        """
        SELECT id, incident_type, severity, passability, ST_X(geom) AS lon, ST_Y(geom) AS lat,
               physical_key, (needs_road_review OR physical_key IS NULL) AS needs_road_review,
               verified, resolved, location_source, position_accuracy_m,
               description, reporter_name, reporter_username, submission_channel, reported_at
        FROM incidents
        WHERE ($1::boolean IS NULL OR (needs_road_review OR physical_key IS NULL) = $1)
        ORDER BY resolved ASC, received_at DESC LIMIT 200
        """,
        needs_road_review,
    )
    return [IncidentSummary(**dict(r)) for r in rows]


@app.post("/api/v1/incidents/{report_id}/reconcile", response_model=IncidentReceipt)
async def reconcile_incident(
    report_id: UUID,
    body: IncidentReconcileRequest,
    http_req: Request,
    authorization: Annotated[str | None, Header()] = None,
    x_review_token: Annotated[str | None, Header()] = None,
    x_session_token: Annotated[str | None, Header()] = None,
) -> IncidentReceipt:
    actor_id, role = await require_roles_db(
        runtime().pool,
        (Role.REVIEWER, Role.DISPATCHER, Role.ADMINISTRATOR),
        authorization=authorization,
        x_reviewer_token=x_review_token,
        reviewer_secret=os.getenv("NER_REVIEW_TOKEN", ""),
        x_session_token=x_session_token,
    )
    async with runtime().pool.acquire() as conn, conn.transaction():
        existing = await conn.fetchrow(
            "SELECT physical_key, verified, resolved, needs_road_review, audit_history FROM incidents WHERE id=$1 FOR UPDATE",
            report_id,
        )
        if existing is None:
            raise HTTPException(404, "Unknown incident report")
        if body.physical_key is not None:
            exists_road = await conn.fetchval(
                "SELECT EXISTS(SELECT 1 FROM road_segments WHERE physical_key=$1)",
                body.physical_key,
            )
            if not exists_road:
                raise HTTPException(422, f"Unknown road physical_key '{body.physical_key}'")
        new_key = body.physical_key if body.physical_key is not None else existing["physical_key"]
        new_needs_review = body.needs_road_review if body.needs_road_review is not None else (new_key is None)
        new_verified = body.verified if body.verified is not None else existing["verified"]
        new_resolved = body.resolved if body.resolved is not None else existing["resolved"]
        hist = list(existing["audit_history"] or [])
        hist.append({
            "action": "reconcile",
            "actor": actor_id,
            "role": role.value,
            "physical_key": new_key,
            "note": body.note,
            "at": datetime.now(UTC).isoformat(),
        })
        updated = await conn.fetchrow(
            """
            UPDATE incidents
            SET physical_key=$2, needs_road_review=$3, verified=$4, resolved=$5,
                audit_history=$6::jsonb, reconciled_by=$7, reconciled_at=now()
            WHERE id=$1
            RETURNING physical_key, verified
            """,
            report_id, new_key, new_needs_review, new_verified, new_resolved, json.dumps(hist), actor_id,
        )
        await write_audit_log(
            conn,
            actor_role=role.value,
            actor_id=actor_id,
            action="incident.reconcile",
            resource=f"incidents/{report_id}",
            status_code=200,
            ip_addr=client_ip(http_req),
            details={"physical_key": new_key, "verified": updated["verified"], "resolved": new_resolved},
        )
        revision = await conn.fetchval("SELECT revision FROM graph_revision")
    return IncidentReceipt(id=report_id, matched=updated["physical_key"] is not None, verified=updated["verified"], revision=revision)


def tile_at(lon: float, lat: float, z: int) -> tuple[int, int]:
    count = 1 << z
    lat = max(-WGS84_MAX_LAT, min(WGS84_MAX_LAT, lat))
    return (math.floor((lon + 180) / 360 * count),
            math.floor((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * count))


def tile_limits(z: int, extent: tuple[float, float, float, float] = BOUNDS) -> tuple[int, int, int, int]:
    west, south, east, north = extent
    min_x, min_y = tile_at(west, north, z)
    max_x, max_y = tile_at(east, south, z)
    return min_x, min_y, max_x, max_y


@app.get("/api/v1/regions", response_model=list[RegionPackInfo])
async def list_regions() -> list[RegionPackInfo]:
    return [
        RegionPackInfo(
            id=pack.id,
            name=pack.name,
            states=list(pack.states),
            bounds=pack.bounds,
            hubs=list(pack.hubs),
            description=pack.description,
        )
        for pack in REGION_PACKS.values()
    ]


@app.get("/api/v1/offline-tiles", response_model=OfflineTileManifest)
async def offline_tiles(region: Annotated[str, Query()] = "ner-all") -> OfflineTileManifest:
    try:
        pack = get_region_pack(region)
    except ValueError as exc:
        raise HTTPException(422, detail=str(exc)) from exc
    state = await runtime().pool.fetchrow("""
        SELECT value, EXISTS(SELECT 1 FROM road_segments) AS has_roads FROM geography_generation
    """)
    if not state["has_roads"]:
        raise HTTPException(503, "Import the real corridor geography before downloading offline coverage")
    urls = []
    for z in range(TILE_MIN, TILE_MAX + 1):
        left, top, right, bottom = tile_limits(z, pack.bounds)
        urls.extend(f"/api/v1/tiles/{z}/{x}/{y}.pbf"
                    for x in range(left, right + 1) for y in range(top, bottom + 1))
    return OfflineTileManifest(
        generation=state["value"],
        region=pack.id,
        bounds=pack.bounds,
        urls=urls,
        estimated_bytes=len(urls) * 14_000,
    )


def _sample_mid_coords(coords: Sequence[tuple[float, float]]) -> list[list[float]] | None:
    if len(coords) <= 2:
        return None
    mids = coords[1:-1]
    if len(mids) > 6:
        step = (len(mids) - 1) / 5.0
        mids = [mids[round(i * step)] for i in range(6)]
    return [[round(lon, 6), round(lat, 6)] for lon, lat in mids]


def _canonical_graph_bytes(
    packed_nodes: list[tuple[int, float, float]],
    packed_edges: list[tuple],
    packed_turns: list[tuple[Any, ...]],
) -> bytes:
    """Integer-normalized canonical graph payload matching JS JSON.stringify byte-for-byte."""
    q_nodes = [[int(n[0]), round(float(n[1]) * 1_000_000), round(float(n[2]) * 1_000_000)] for n in packed_nodes]
    q_edges = [
        [
            int(e[0]),
            int(e[1]),
            int(e[2]),
            round(float(e[3]) * 100),
            round(float(e[4]) * 100),
            None if e[6] is None else round(float(e[6]) * 10_000),
            bool(e[8]),
            bool(e[9]),
            bool(e[11]),
            [int(w) for w in e[19]] if len(e) > 19 and e[19] is not None else ([int(e[14])] if e[14] is not None else []),
        ]
        for e in packed_edges
    ]
    q_turns = [
        [int(t[0]), int(t[1]), int(t[2]), str(t[3])]
        if len(t) <= 4
        else [int(t[0]), int(t[1]), int(t[2]), str(t[3]), str(t[4]), [int(w) for w in t[5]], str(t[6])]
        for t in packed_turns
    ]
    return json.dumps(
        {"nodes": q_nodes, "edges": q_edges, "turn_restrictions": q_turns},
        separators=(",", ":"),
        ensure_ascii=False,
    ).encode("utf-8")


def _build_offline_graph_bytes(pack_cfg: Any, snapshot: Snapshot, generation: int) -> bytes:
    min_lon, min_lat, max_lon, max_lat = pack_cfg.bounds
    used_nodes: set[int] = set()
    packed_edges: list[tuple] = []
    used_ways: set[int] = set()
    for e in snapshot.edges.values():
        p0, p1 = e.coords[0], e.coords[-1]
        if (
            (min_lon <= p0[0] <= max_lon and min_lat <= p0[1] <= max_lat)
            or (min_lon <= p1[0] <= max_lon and min_lat <= p1[1] <= max_lat)
        ):
            used_nodes.add(e.u)
            used_nodes.add(e.v)
            osm_ways = [int(w) for w in e.osm_ids]
            used_ways.update(osm_ways)
            first_way = osm_ways[0] if osm_ways else None
            packed_edges.append((
                e.id,
                e.u,
                e.v,
                round(e.length, 2),
                round(e.speed * (2 if e.single_lane else 1), 2),
                round(e.slope, 2) if e.slope is not None else None,
                round(e.risk, 4) if e.risk is not None else None,
                round(e.flood_risk, 4) if e.flood_risk is not None else None,
                bool(e.blocked),
                bool(e.single_lane),
                bool(e.oneway),
                bool(e.hgv_allowed),
                e.maxweight_t,
                e.maxheight_m,
                first_way,
                e.name,
                e.ref,
                e.physical_key,
                _sample_mid_coords(e.coords),
                osm_ways,
                e.highway_type,
                bool(e.bridge),
                bool(e.tunnel),
            ))

    packed_nodes = [
        (nid, round(snapshot.positions[nid][0], 6), round(snapshot.positions[nid][1], 6))
        for nid in sorted(used_nodes)
        if nid in snapshot.positions
    ]
    packed_turns: list[tuple[Any, ...]] = []
    for (fw, via), to_ways in snapshot.no_turns.items():
        if via in used_nodes or fw in used_ways:
            for tw in sorted(to_ways):
                packed_turns.append((fw, via, tw, "no_turn"))
    for (fw, via), to_ways in snapshot.only_turns.items():
        if via in used_nodes or fw in used_ways:
            for tw in sorted(to_ways):
                packed_turns.append((fw, via, tw, "only_turn"))
    for (fw, via), to_ways in snapshot.no_turns_hgv.items():
        if via in used_nodes or fw in used_ways:
            for tw in sorted(to_ways):
                packed_turns.append((fw, via, tw, "no_turn", "node", [], "hgv"))
    for (fw, via), to_ways in snapshot.only_turns_hgv.items():
        if via in used_nodes or fw in used_ways:
            for tw in sorted(to_ways):
                packed_turns.append((fw, via, tw, "only_turn", "node", [], "hgv"))
    for seq, to_ways in snapshot.way_no_turns.items():
        if seq[0] in used_ways:
            for tw in sorted(to_ways):
                packed_turns.append((seq[0], 0, tw, "no_turn", "way", list(seq[1:]), "all"))
    for seq, to_ways in snapshot.way_only_turns.items():
        if seq[0] in used_ways:
            for tw in sorted(to_ways):
                packed_turns.append((seq[0], 0, tw, "only_turn", "way", list(seq[1:]), "all"))
    for seq, to_ways in snapshot.way_no_turns_hgv.items():
        if seq[0] in used_ways:
            for tw in sorted(to_ways):
                packed_turns.append((seq[0], 0, tw, "no_turn", "way", list(seq[1:]), "hgv"))
    for seq, to_ways in snapshot.way_only_turns_hgv.items():
        if seq[0] in used_ways:
            for tw in sorted(to_ways):
                packed_turns.append((seq[0], 0, tw, "only_turn", "way", list(seq[1:]), "hgv"))
    canonical = _canonical_graph_bytes(packed_nodes, packed_edges, packed_turns)
    digest = hashlib.sha256(canonical).hexdigest()

    model = OfflineGraphPack(
        version="1.0",
        region=pack_cfg.id,
        generation=generation,
        revision=snapshot.revision,
        bounds=pack_cfg.bounds,
        generated_at=snapshot.as_of,
        valid_until=snapshot.valid_until,
        sha256=digest,
        node_count=len(packed_nodes),
        edge_count=len(packed_edges),
        nodes=packed_nodes,
        edges=packed_edges,
        turn_restrictions=packed_turns,
    )
    return model.model_dump_json().encode("utf-8")


@app.get("/api/v1/offline-graph", response_model=OfflineGraphPack)
async def offline_graph(region: Annotated[str, Query()] = "ner-all") -> Response:
    try:
        pack = get_region_pack(region)
    except ValueError as exc:
        raise HTTPException(422, detail=str(exc)) from exc
    state = runtime()
    gen = int((await state.pool.fetchval("SELECT value FROM geography_generation WHERE singleton")) or 1)
    snapshot = await state.graphs.get()
    cache_key = (pack.id, snapshot.revision, gen)
    cached = state.offline_graph_cache.get(cache_key)
    if cached is not None:
        state.offline_graph_cache.move_to_end(cache_key)
        return Response(content=cached, media_type="application/json", headers={"Cache-Control": "private, max-age=120"})
    async with state.pack_lock:
        cached = state.offline_graph_cache.get(cache_key)
        if cached is not None:
            state.offline_graph_cache.move_to_end(cache_key)
            return Response(content=cached, media_type="application/json", headers={"Cache-Control": "private, max-age=120"})
        payload_bytes = await asyncio.to_thread(_build_offline_graph_bytes, pack, snapshot, gen)
        state.offline_graph_cache[cache_key] = payload_bytes
        if len(state.offline_graph_cache) > 12:
            state.offline_graph_cache.popitem(last=False)
        return Response(content=payload_bytes, media_type="application/json", headers={"Cache-Control": "private, max-age=120"})


def _v5_data_dir() -> Path:
    candidates = [
        MODEL_PATH.parent / "v5",
        Path("/opt/ner-v5-data"),
        Path(__file__).resolve().parents[2] / "data" / "v5",
    ]
    for cand in candidates:
        if (cand / "ner_essential_services.json").is_file() or (cand / "ner_places_v5.sqlite").is_file():
            return cand
    for cand in candidates:
        if cand.is_dir():
            return cand
    return candidates[0]


_V5_PLACES_CACHE: dict[str, Any] = {"mtime": None, "places": []}


def _load_v5_json_places() -> list[dict[str, Any]]:
    bundle_path = _v5_data_dir() / "ner_essential_services.json"
    if not bundle_path.is_file():
        return []
    mtime = bundle_path.stat().st_mtime
    if _V5_PLACES_CACHE["mtime"] == mtime and _V5_PLACES_CACHE["places"]:
        return _V5_PLACES_CACHE["places"]
    raw = json.loads(bundle_path.read_text(encoding="utf-8"))
    places = raw.get("places", []) if isinstance(raw, dict) else []
    _V5_PLACES_CACHE["mtime"] = mtime
    _V5_PLACES_CACHE["places"] = places
    return places


def _haversine_m(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    r = 6_371_000.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


@app.get("/api/v1/offline-slm-manifest")
async def offline_slm_manifest() -> dict[str, Any]:
    manifest_path = _v5_data_dir() / "assistant_v51_onnx_manifest.json"
    if not manifest_path.is_file():
        return {"available": False, "model_name": None, "files": {}}
    unavailable = {"available": False, "model_name": None, "files": {}}
    try:
        raw = json.loads(manifest_path.read_text(encoding="utf-8"))
        b_manifest = raw["browser_onnx_q4_manifest"]
        declared = Path(b_manifest["directory"])
        base = (_v5_data_dir() / "routeshield-qwen05b-v51-browser-onnx").resolve()
        files = {}
        for key, meta in b_manifest["files"].items():
            rel = Path(key).relative_to(declared)
            target = (base / rel).resolve()
            if (not target.is_relative_to(base) or not target.is_file()
                    or target.stat().st_size != meta["size_bytes"]
                    or len(meta["sha256"]) != 64):
                return unavailable
            files[rel.as_posix()] = meta
        if not {"config.json", "tokenizer.json", "onnx/model_q4.onnx"}.issubset(files):
            return unavailable
    except (OSError, ValueError, KeyError, TypeError):
        return unavailable
    return {"available": True, "model_name": b_manifest.get("model_name"),
            "total_bytes": sum(meta["size_bytes"] for meta in files.values()), "files": files}


@app.get("/api/v1/offline-slm/{file_path:path}")
async def offline_slm_file(file_path: str) -> Response:
    base_dir = (_v5_data_dir() / "routeshield-qwen05b-v51-browser-onnx").resolve()
    target = (base_dir / file_path).resolve()
    if not target.is_relative_to(base_dir) or not target.is_file():
        raise HTTPException(404, detail="Offline SLM artifact file not found")
    media = (
        "application/octet-stream"
        if target.suffix == ".onnx"
        else "application/json"
        if target.suffix == ".json"
        else "text/plain"
    )
    return FileResponse(
        path=target,
        media_type=media,
        headers={"Cache-Control": "private, max-age=86400"},
    )


@app.get("/api/v1/emergency-contacts")
async def emergency_contacts() -> dict[str, Any]:
    path = _v5_data_dir() / "ner_emergency_contacts.json"
    if not path.is_file():
        return {"version": "1.0", "national": [{"id": "erss-112", "number": "112", "label": "Emergency Response Support System"}], "states": {}}
    return json.loads(path.read_text(encoding="utf-8"))


@app.get("/api/v1/offline-places")
async def offline_places(region: Annotated[str, Query()] = "ner-all") -> Response:
    try:
        pack = get_region_pack(region)
    except ValueError as exc:
        raise HTTPException(422, detail=str(exc)) from exc
    bundle_path = _v5_data_dir() / "ner_essential_services.json"
    contacts_path = _v5_data_dir() / "ner_emergency_contacts.json"
    contacts_data = json.loads(contacts_path.read_text(encoding="utf-8")) if contacts_path.is_file() else {"national": [], "states": {}}
    places_list: list[dict[str, Any]] = []
    if bundle_path.is_file():
        raw = json.loads(bundle_path.read_text(encoding="utf-8"))
        w, s, e, n = pack.bounds
        places_list = [
            p for p in raw.get("places", [])
            if w <= float(p.get("lon", 0)) <= e and s <= float(p.get("lat", 0)) <= n
        ]
    else:
        rows = await runtime().pool.fetch(
            "SELECT place_id, source_record_id, source_provider, name, local_name, alt_names, category, subcategory, "
            "lon, lat, address, district, state_name, phone, phone_verified_type, website, opening_hours, "
            "services, vehicle_accessibility, road_association, last_source_update, data_confidence, "
            "source_license, source_reference FROM essential_services "
            "WHERE lon BETWEEN $1 AND $3 AND lat BETWEEN $2 AND $4",
            *pack.bounds,
        ) if await runtime().pool.fetchval("SELECT to_regclass('essential_services') IS NOT NULL") else []
        places_list = [
            {
                "placeId": r["place_id"], "sourceRecordId": r["source_record_id"],
                "sourceProvider": r["source_provider"], "name": r["name"], "localName": r["local_name"],
                "altNames": r["alt_names"], "category": r["category"], "subcategory": r["subcategory"],
                "lon": r["lon"], "lat": r["lat"], "address": r["address"], "district": r["district"],
                "state": r["state_name"], "phone": r["phone"], "phoneVerifiedType": r["phone_verified_type"],
                "website": r["website"], "openingHours": r["opening_hours"], "services": r["services"],
                "vehicleAccessibility": r["vehicle_accessibility"], "roadAssociation": r["road_association"],
                "lastSourceUpdate": r["last_source_update"], "dataConfidence": r["data_confidence"],
                "sourceLicense": r["source_license"], "sourceReference": r["source_reference"],
            }
            for r in rows
        ]
    canonical_payload = {
        "places": [
            [
                p.get("placeId") or "",
                p.get("sourceRecordId") or "",
                p.get("sourceProvider") or "",
                p.get("category") or "",
                p.get("subcategory") or "",
                round(float(p.get("lon", 0)) * 1_000_000),
                round(float(p.get("lat", 0)) * 1_000_000),
                p.get("name") or "",
                p.get("localName") or "",
                p.get("district") or "",
                p.get("state") or "",
                p.get("phone") or "",
                p.get("phoneVerifiedType") or "",
                p.get("openingHours") or "",
                p.get("services") or [],
                p.get("vehicleAccessibility") or "",
                p.get("roadAssociation") or "",
                p.get("lastSourceUpdate") or "",
                p.get("dataConfidence") or "",
                p.get("sourceReference") or "",
            ]
            for p in places_list
        ],
        "emergency_contacts": {
            "version": contacts_data.get("version") or "1.0",
            "national": [
                [c.get("id") or "", c.get("number") or "", c.get("label") or ""]
                for c in contacts_data.get("national", [])
            ],
            "states": {
                st: [[c.get("id") or "", c.get("number") or "", c.get("label") or ""] for c in lst]
                for st, lst in sorted((contacts_data.get("states") or {}).items())
            },
        },
    }
    canonical_places = json.dumps(canonical_payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    sha = hashlib.sha256(canonical_places).hexdigest()
    payload = {
        "version": "5.1",
        "region": pack.id,
        "count": len(places_list),
        "sha256": sha,
        "emergency_contacts": contacts_data,
        "places": places_list,
    }
    return Response(
        content=json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8"),
        media_type="application/json",
        headers={"Cache-Control": "private, max-age=120"},
    )


@app.get("/api/v1/services/search")
async def search_essential_services(
    q: Annotated[str, Query(max_length=160)] = "",
    category: Annotated[str | None, Query(max_length=40)] = None,
    subcategory: Annotated[str | None, Query(max_length=40)] = None,
    subcategories: Annotated[str | None, Query(max_length=160)] = None,
    state: Annotated[str | None, Query(max_length=80)] = None,
    lon: Annotated[float | None, Query(ge=-180, le=180)] = None,
    lat: Annotated[float | None, Query(ge=-90, le=90)] = None,
    limit: Annotated[int, Query(ge=1, le=25)] = 8,
) -> dict[str, Any]:
    """Read-only online essential-services search fallback when client local places index is not yet downloaded."""
    places_list = _load_v5_json_places()
    if not places_list:
        has_tbl = await runtime().pool.fetchval("SELECT to_regclass('essential_services') IS NOT NULL")
        if has_tbl:
            rows = await runtime().pool.fetch(
                "SELECT place_id, source_record_id, source_provider, name, local_name, alt_names, category, subcategory, "
                "lon, lat, address, district, state_name, phone, phone_verified_type, website, opening_hours, "
                "services, vehicle_accessibility, road_association, last_source_update, data_confidence, "
                "source_license, source_reference FROM essential_services"
            )
            places_list = [
                {
                    "placeId": r["place_id"], "sourceRecordId": r["source_record_id"],
                    "sourceProvider": r["source_provider"], "name": r["name"], "localName": r["local_name"],
                    "altNames": r["alt_names"], "category": r["category"], "subcategory": r["subcategory"],
                    "lon": r["lon"], "lat": r["lat"], "address": r["address"], "district": r["district"],
                    "state": r["state_name"], "phone": r["phone"], "phoneVerifiedType": r["phone_verified_type"],
                    "website": r["website"], "openingHours": r["opening_hours"], "services": r["services"],
                    "vehicleAccessibility": r["vehicle_accessibility"], "roadAssociation": r["road_association"],
                    "lastSourceUpdate": r["last_source_update"], "dataConfidence": r["data_confidence"],
                    "sourceLicense": r["source_license"], "sourceReference": r["source_reference"],
                }
                for r in rows
            ]

    subcat_set = {s.strip().lower() for s in (subcategories or "").split(",") if s.strip()}
    if subcategory and subcategory.strip():
        subcat_set.add(subcategory.strip().lower())
    cat_filter = category.strip().lower() if category else None
    state_filter = state.strip().lower() if state else None
    stop = {"the", "a", "an", "in", "near", "on", "my", "route", "ahead", "find", "where", "is", "nearest", "reachable", "me", "please", "for"}
    tokens = [t for t in q.lower().split() if len(t) >= 2 and t not in stop]

    scored: list[tuple[float, float | None, dict[str, Any]]] = []
    for p in places_list:
        p_cat = str(p.get("category") or "").lower()
        p_sub = str(p.get("subcategory") or "").lower()
        if subcat_set:
            if p_sub not in subcat_set:
                continue
        elif cat_filter and p_cat != cat_filter:
            continue
        if state_filter and state_filter not in str(p.get("state") or "").lower():
            continue

        dist_m: float | None = None
        if lon is not None and lat is not None:
            dist_m = _haversine_m(lon, lat, float(p.get("lon", 0)), float(p.get("lat", 0)))

        hay = " ".join(
            str(x or "")
            for x in (
                p.get("name"), p.get("localName"), p.get("district"), p.get("state"),
                p_sub, p_cat, p.get("roadAssociation"),
            )
        ).lower()
        tok_hits = sum(1 for tok in tokens if tok in hay)
        if not subcat_set and not cat_filter and tokens and tok_hits == 0:
            continue

        score = tok_hits * 30.0 + (20.0 if p.get("name") else 0.0) + (8.0 if p.get("phone") else 0.0)
        if dist_m is not None:
            score -= min(100.0, dist_m / 2500.0)
        scored.append((score, dist_m, p))

    scored.sort(key=lambda item: (-item[0], item[1] if item[1] is not None else 1e12))
    results = []
    for _, dist_m, p in scored[:limit]:
        rec = dict(p)
        if dist_m is not None:
            rec["straightLineDistanceM"] = round(dist_m)
        results.append(rec)

    return {
        "source": "server_v5_dataset",
        "version": "5.1",
        "total_dataset_places": len(places_list),
        "count": len(results),
        "places": results,
    }


@app.post("/api/v1/weather/corridor", response_model=CorridorWeatherResponse)
async def corridor_weather(req: CorridorWeatherRequest) -> dict[str, Any]:
    """Fetch ETA-indexed hourly Open-Meteo weather across up to 8 corridor checkpoints."""
    cps = [c.model_dump() for c in req.checkpoints]
    return await fetch_corridor_weather(cps, force_refresh=req.force_refresh)


@app.get("/api/v1/offline-junctions")
def offline_junctions() -> Response:
    """Serve geofabrik OSM-extracted traffic signals, stop/give-way controls, roundabouts, and lane metadata."""
    j_path = _v5_data_dir() / "ner_junctions_v6.json"
    if not j_path.is_file():
        raise HTTPException(503, "Offline metadata resource unavailable")
    raw = j_path.read_bytes()
    return Response(content=raw, media_type="application/json", headers={"Cache-Control": "private, max-age=120", "X-Resource-SHA256": hashlib.sha256(raw).hexdigest()})


@app.get("/api/v1/offline-imagery")
def offline_imagery_manifest() -> Response:
    """Serve verified CC BY-SA / CC BY street-level imagery coverage manifest for NER corridors."""
    m_path = _v5_data_dir() / "ner_imagery_manifest.json"
    if not m_path.is_file():
        raise HTTPException(503, "Offline metadata resource unavailable")
    raw = m_path.read_bytes()
    return Response(content=raw, media_type="application/json", headers={"Cache-Control": "private, max-age=120", "X-Resource-SHA256": hashlib.sha256(raw).hexdigest()})


@app.get("/api/v1/offline-imagery/file/{filename:path}")
def offline_imagery_file(filename: str) -> FileResponse:
    """Serve licensed local imagery thumbnails cleanly with strict path-traversal protection."""
    img_dir = (_v5_data_dir() / "imagery").resolve()
    target = (img_dir / filename).resolve()
    if target == img_dir or not target.is_relative_to(img_dir) or not target.is_file():
        raise HTTPException(404, "Imagery artifact not found")
    mime = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png"}.get(target.suffix.lower())
    if mime is None:
        raise HTTPException(404, "Unsupported imagery format")
    return FileResponse(path=str(target), media_type=mime, headers={"Cache-Control": "public, max-age=86400"})


@app.get("/api/v1/tiles/{z}/{x}/{y}.pbf")
async def vector_tile(z: int, x: int, y: int, generation: Annotated[int | None, Query(ge=0)] = None) -> Response:
    if not TILE_MIN <= z <= TILE_MAX:
        return Response(content=b"", media_type="application/x-protobuf")
    left, top, right, bottom = tile_limits(z)
    if not (left <= x <= right and top <= y <= bottom):
        return Response(content=b"", media_type="application/x-protobuf")
    state = runtime()
    current_gen = int((await state.pool.fetchval("SELECT value FROM geography_generation WHERE singleton")) or 0)
    if generation is not None and generation != current_gen:
        raise HTTPException(409, "Map pack version changed; download the new manifest")
    tile_key = (current_gen, z, x, y)
    cached = state.tile_cache.get(tile_key)
    if cached is not None:
        state.tile_cache.move_to_end(tile_key)
        return Response(content=cached, media_type="application/x-protobuf",
                        headers={"Cache-Control": "private, max-age=300"})
    async with state.tile_lock:
        cached = state.tile_cache.get(tile_key)
        if cached is not None:
            state.tile_cache.move_to_end(tile_key)
            return Response(content=cached, media_type="application/x-protobuf",
                            headers={"Cache-Control": "private, max-age=300"})
        async with (
            state.pool.acquire() as conn,
            conn.transaction(isolation="repeatable_read", readonly=True),
        ):
            tx_gen = int((await conn.fetchval("SELECT value FROM geography_generation WHERE singleton")) or 0)
            if generation is not None and generation != tx_gen:
                raise HTTPException(409, "Map pack version changed; download the new manifest")
            rows = await conn.fetch("""
              WITH envelope AS (SELECT ST_TileEnvelope($1,$2,$3) AS b),
              tile AS (
                SELECT b, ((ST_XMax(b)-ST_XMin(b))/4096) AS resolution,
                  ST_Expand(b,(ST_XMax(b)-ST_XMin(b))/64) AS clipping
                FROM envelope
              ), raw AS (
                SELECT r.highway_type, t.b, ST_CollectionExtract(
                  ST_Intersection(ST_Simplify(ST_Transform(r.geom,3857), t.resolution), t.clipping), 2) AS geom
                FROM road_segments r CROSS JOIN tile t
                WHERE r.geom && ST_Transform(t.clipping,4326)
                  AND (r.source<r.target OR NOT EXISTS (
                    SELECT 1 FROM road_segments rev
                    WHERE rev.physical_key=r.physical_key AND rev.source<rev.target))
              )
              SELECT highway_type, ST_AsBinary(geom) AS wkb,
                 ST_XMin(b) AS west, ST_YMin(b) AS south, ST_XMax(b) AS east, ST_YMax(b) AS north
              FROM raw WHERE NOT ST_IsEmpty(geom)
            """, z, x, y)
        data = await asyncio.to_thread(encode_tile, rows) if rows else b""
        state.tile_cache[(tx_gen, z, x, y)] = data
        if len(state.tile_cache) > 512:
            state.tile_cache.popitem(last=False)
    return Response(content=data, media_type="application/x-protobuf",
                    headers={"Cache-Control": "private, max-age=300"})


def encode_tile(rows: list[asyncpg.Record]) -> bytes:
    extent = tuple(rows[0][key] for key in ("west", "south", "east", "north"))
    features = [{"geometry": row["wkb"], "properties": {"highway": row["highway_type"]}}
                for row in rows]
    return mapbox_vector_tile.encode({"name": "roads", "features": features},
                                    default_options={"quantize_bounds": extent})


@app.websocket("/ws/telematics")
async def telematics(websocket: WebSocket) -> None:
    if not allows_origin(websocket.headers.get("origin"), websocket.headers.get("host")):
        await websocket.close(code=1008)
        return
    state = runtime()
    fleet = state.fleet
    peer = websocket.client.host if websocket.client else "unknown"
    if state.ws_counts[peer] >= MAX_WS_PER_IP or len(fleet.subscribers) >= MAX_WS_SUBSCRIBERS:
        await websocket.close(code=1008, reason="Too many concurrent telematics connections")
        return
    await websocket.accept()
    state.ws_counts[peer] += 1
    queue: asyncio.Queue[FleetFrame] = asyncio.Queue(maxsize=1)
    fleet.subscribers.add(queue)
    incoming = asyncio.create_task(websocket.receive())
    try:
        if fleet.frame:
            await asyncio.wait_for(websocket.send_text(fleet.frame.model_dump_json()), timeout=5)
        while True:
            outgoing = asyncio.create_task(queue.get())
            try:
                done, _ = await asyncio.wait({incoming, outgoing}, timeout=25,
                                             return_when=asyncio.FIRST_COMPLETED)
                if incoming in done:
                    msg = incoming.result()
                    if msg["type"] == "websocket.disconnect":
                        break
                    if len(str(msg.get("text", ""))) > 4096:
                        await websocket.close(code=1009)
                        break
                    incoming = asyncio.create_task(websocket.receive())
                if outgoing in done:
                    await asyncio.wait_for(websocket.send_text(outgoing.result().model_dump_json()), timeout=5)
                elif not done:
                    await asyncio.wait_for(websocket.send_json({"type": "heartbeat"}), timeout=5)
            finally:
                outgoing.cancel()
                await asyncio.gather(outgoing, return_exceptions=True)
    except (RuntimeError, TimeoutError, OSError, WebSocketDisconnect):
        pass
    finally:
        fleet.subscribers.discard(queue)
        state.ws_counts[peer] = max(0, state.ws_counts[peer] - 1)
        if state.ws_counts[peer] == 0:
            state.ws_counts.pop(peer, None)
        incoming.cancel()
        await asyncio.gather(incoming, return_exceptions=True)


@app.post("/api/v1/auth/login", response_model=LoginResponse)
async def login(body: LoginRequest, http_req: Request) -> LoginResponse:
    ip = client_ip(http_req)
    async with runtime().pool.acquire() as conn:
        has_audit = await conn.fetchval("SELECT to_regclass('public.audit_logs') IS NOT NULL")
        if has_audit:
            recent_failures = await conn.fetchval(
                """
                SELECT count(*)::int FROM audit_logs
                WHERE action = 'auth.login_failed' AND ip_addr = $1
                  AND created_at > now() - interval '60 seconds'
                """,
                ip,
            )
            if recent_failures >= int(os.getenv("NER_AUTH_RATE_LIMIT", "25")):
                raise HTTPException(429, "Too many failed login attempts; retry later", headers={"Retry-After": "60"})

        user = await authenticate_user_db(conn, body.username, body.password)
        if user is None:
            await write_audit_log(
                conn,
                actor_role="anonymous",
                actor_id=body.username,
                action="auth.login_failed",
                resource="auth/login",
                status_code=401,
                ip_addr=ip,
            )
            raise HTTPException(401, "Invalid username or password, or account suspended")
        token, exp = issue_token(user.username, user.role, token_version=user.token_version)
        await persist_session_db(conn, token, ip_addr=ip)
        await write_audit_log(
            conn,
            actor_role=user.role.value,
            actor_id=user.username,
            action="auth.login_success",
            resource="auth/login",
            status_code=200,
            ip_addr=ip,
        )
    return LoginResponse(access_token=token, username=user.username, role=user.role.value, expires_at=exp)


@app.post("/api/v1/auth/logout")
async def logout(
    http_req: Request,
    authorization: Annotated[str | None, Header()] = None,
    x_session_token: Annotated[str | None, Header()] = None,
) -> dict[str, bool]:
    actor_id, role = await require_roles_db(
        runtime().pool,
        tuple(Role),
        authorization=authorization,
        x_session_token=x_session_token,
    )
    raw_token = extract_session_token(authorization, x_session_token)
    async with runtime().pool.acquire() as conn:
        revoked = await revoke_token_db(conn, raw_token, reason="logout") if raw_token else False
        await write_audit_log(
            conn,
            actor_role=role.value,
            actor_id=actor_id,
            action="auth.logout",
            resource="auth/logout",
            status_code=200,
            ip_addr=client_ip(http_req),
            details={"revoked": revoked},
        )
    return {"revoked": revoked}


@app.get("/api/v1/auth/me")
async def whoami(
    authorization: Annotated[str | None, Header()] = None,
    x_session_token: Annotated[str | None, Header()] = None,
) -> dict[str, str]:
    actor_id, role = await require_roles_db(
        runtime().pool,
        tuple(Role),
        authorization=authorization,
        x_session_token=x_session_token,
    )
    return {"username": actor_id, "role": role.value}


@app.post("/api/v1/devices", response_model=RegisteredDeviceRecord)
async def register_device(
    body: DeviceRegisterRequest,
    http_req: Request,
    authorization: Annotated[str | None, Header()] = None,
    x_session_token: Annotated[str | None, Header()] = None,
) -> RegisteredDeviceRecord:
    actor_id, role = await require_roles_db(
        runtime().pool,
        (Role.ADMINISTRATOR, Role.DISPATCHER),
        authorization=authorization,
        x_session_token=x_session_token,
    )
    owner = body.owner_username.strip().lower()
    async with runtime().pool.acquire() as conn, conn.transaction():
        row = await conn.fetchrow(
            """
            INSERT INTO public.registered_devices(device_id, owner_username, vehicle_code, status)
            VALUES($1, $2, $3, $4)
            ON CONFLICT(device_id) DO UPDATE
            SET owner_username = EXCLUDED.owner_username,
                vehicle_code = COALESCE(EXCLUDED.vehicle_code, registered_devices.vehicle_code),
                status = EXCLUDED.status,
                updated_at = now()
            RETURNING device_id, owner_username, vehicle_code, status, last_seq, last_recorded_at, registered_at
            """,
            body.device_id,
            owner,
            body.vehicle_code,
            body.status,
        )
        await write_audit_log(
            conn,
            actor_role=role.value,
            actor_id=actor_id,
            action="device.register",
            resource=f"devices/{body.device_id}",
            status_code=200,
            ip_addr=client_ip(http_req),
            details={"owner_username": owner, "status": body.status},
        )
    return RegisteredDeviceRecord(**dict(row))


@app.get("/api/v1/devices", response_model=list[RegisteredDeviceRecord])
async def list_devices(
    authorization: Annotated[str | None, Header()] = None,
    x_session_token: Annotated[str | None, Header()] = None,
) -> list[RegisteredDeviceRecord]:
    actor_id, role = await require_roles_db(
        runtime().pool,
        (Role.DRIVER, Role.FIELD_ENGINEER, Role.DISPATCHER, Role.ANALYST, Role.ADMINISTRATOR),
        authorization=authorization,
        x_session_token=x_session_token,
    )
    if role in {Role.ADMINISTRATOR, Role.DISPATCHER, Role.ANALYST}:
        rows = await runtime().pool.fetch(
            "SELECT device_id, owner_username, vehicle_code, status, last_seq, last_recorded_at, registered_at "
            "FROM public.registered_devices ORDER BY device_id LIMIT 200"
        )
    else:
        rows = await runtime().pool.fetch(
            "SELECT device_id, owner_username, vehicle_code, status, last_seq, last_recorded_at, registered_at "
            "FROM public.registered_devices WHERE owner_username=$1 ORDER BY device_id LIMIT 200",
            actor_id,
        )
    return [RegisteredDeviceRecord(**dict(r)) for r in rows]


@app.post("/api/v1/users/{username}/status")
async def update_user_status(
    username: str,
    body: UserStatusRequest,
    http_req: Request,
    authorization: Annotated[str | None, Header()] = None,
    x_session_token: Annotated[str | None, Header()] = None,
) -> dict[str, Any]:
    actor_id, role = await require_roles_db(
        runtime().pool,
        (Role.ADMINISTRATOR,),
        authorization=authorization,
        x_session_token=x_session_token,
    )
    uname = username.strip().lower()
    async with runtime().pool.acquire() as conn, conn.transaction():
        existing = await conn.fetchrow("SELECT username, role, active, token_version FROM public.users WHERE username=$1", uname)
        if existing is None:
            raise HTTPException(404, f"Unknown user '{uname}'")
        new_role = existing["role"]
        if body.role is not None:
            try:
                new_role = Role(body.role).value
            except ValueError as exc:
                raise HTTPException(422, f"Invalid role '{body.role}'") from exc
        if body.password is not None:
            new_hash = hash_password(body.password)
            await conn.execute(
                "UPDATE public.users SET password_hash=$2, role=$3, updated_at=now() WHERE username=$1",
                uname,
                new_hash,
                new_role,
            )
        elif body.role is not None:
            await conn.execute("UPDATE public.users SET role=$2, updated_at=now() WHERE username=$1", uname, new_role)

        revoked_count = 0
        if body.revoke_sessions or body.active is not None or body.password is not None or body.role is not None:
            revoked_count = await revoke_all_user_sessions_db(
                conn,
                uname,
                reason="admin_status_update",
                active=body.active,
            )
        updated = await conn.fetchrow("SELECT username, role, active, token_version FROM public.users WHERE username=$1", uname)
        await write_audit_log(
            conn,
            actor_role=role.value,
            actor_id=actor_id,
            action="user.status_update",
            resource=f"users/{uname}",
            status_code=200,
            ip_addr=client_ip(http_req),
            details={"active": updated["active"], "role": updated["role"], "revoked_sessions": revoked_count},
        )
    return {
        "username": updated["username"],
        "role": updated["role"],
        "active": updated["active"],
        "token_version": updated["token_version"],
        "revoked_sessions": revoked_count,
    }


@app.post("/api/v1/telemetry", response_model=LiveTelemetryRecord)
async def ingest_live_telemetry(
    body: LiveTelemetryInput,
    http_req: Request,
    authorization: Annotated[str | None, Header()] = None,
    x_session_token: Annotated[str | None, Header()] = None,
) -> LiveTelemetryRecord:
    actor_id, role = await require_roles_db(
        runtime().pool,
        (Role.DRIVER, Role.FIELD_ENGINEER, Role.DISPATCHER, Role.ADMINISTRATOR),
        authorization=authorization,
        x_session_token=x_session_token,
    )
    if body.recorded_at > datetime.now(UTC) + timedelta(minutes=5):
        raise HTTPException(422, "Telemetry timestamp cannot exceed 5 minutes ahead of server clock")
    west, south, east, north = BOUNDS
    if not (west <= body.position.lon <= east and south <= body.position.lat <= north):
        raise HTTPException(422, "Telemetry coordinates are outside the NER service area")

    async with runtime().pool.acquire() as conn, conn.transaction():
        device = await conn.fetchrow(
            """
            SELECT device_id, owner_username, status, last_seq, last_recorded_at
            FROM public.registered_devices
            WHERE device_id = $1
            FOR UPDATE
            """,
            body.device_id,
        )
        if device is None:
            raise HTTPException(403, f"Device '{body.device_id}' is not enrolled")
        if device["status"] != "active":
            raise HTTPException(403, f"Device '{body.device_id}' is {device['status']}")
        if role not in {Role.ADMINISTRATOR, Role.DISPATCHER} and device["owner_username"] != actor_id:
            raise HTTPException(403, f"Device '{body.device_id}' belongs to another operator")
        if body.seq_no <= int(device["last_seq"]):
            raise HTTPException(409, f"Out-of-order or replayed telemetry seq_no {body.seq_no} <= {device['last_seq']}")
        if device["last_recorded_at"] is not None and body.recorded_at < device["last_recorded_at"] - timedelta(seconds=60):
            raise HTTPException(409, "Telemetry timestamp rewound behind device last_recorded_at")

        await conn.execute(
            """
            UPDATE public.registered_devices
            SET last_seq = $2, last_recorded_at = $3, updated_at = now()
            WHERE device_id = $1
            """,
            body.device_id,
            body.seq_no,
            body.recorded_at,
        )
        row = await conn.fetchrow(
            """
            INSERT INTO live_telemetry_packets(device_id, owner_username, seq_no, source, lon, lat,
                                               accuracy_m, speed_mps, heading_deg, cargo, recorded_at)
            VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
            RETURNING id, device_id, owner_username, seq_no, source, lon, lat,
                      accuracy_m, speed_mps, heading_deg, cargo, recorded_at, received_at
            """,
            body.device_id,
            device["owner_username"],
            body.seq_no,
            body.source,
            body.position.lon,
            body.position.lat,
            body.accuracy_m,
            body.speed_mps,
            body.heading_deg,
            body.cargo,
            body.recorded_at,
        )
        await write_audit_log(
            conn,
            actor_role=role.value,
            actor_id=actor_id,
            action="telemetry.ingest_live",
            resource=f"telemetry/{body.device_id}",
            status_code=200,
            ip_addr=client_ip(http_req),
            details={"seq_no": body.seq_no},
        )
    return LiveTelemetryRecord(**dict(row))


@app.get("/api/v1/telemetry/live", response_model=list[LiveTelemetryRecord])
async def list_live_telemetry(
    device_id: Annotated[str | None, Query(max_length=64)] = None,
    authorization: Annotated[str | None, Header()] = None,
    x_session_token: Annotated[str | None, Header()] = None,
) -> list[LiveTelemetryRecord]:
    actor_id, role = await require_roles_db(
        runtime().pool,
        (Role.DRIVER, Role.FIELD_ENGINEER, Role.DISPATCHER, Role.ANALYST, Role.ADMINISTRATOR),
        authorization=authorization,
        x_session_token=x_session_token,
    )
    if role in {Role.ADMINISTRATOR, Role.DISPATCHER, Role.ANALYST}:
        rows = await runtime().pool.fetch(
            """
            SELECT id, device_id, owner_username, seq_no, source, lon, lat,
                   accuracy_m, speed_mps, heading_deg, cargo, recorded_at, received_at
            FROM live_telemetry_packets
            WHERE ($1::text IS NULL OR device_id = $1)
            ORDER BY received_at DESC LIMIT 50
            """,
            device_id,
        )
    else:
        rows = await runtime().pool.fetch(
            """
            SELECT id, device_id, owner_username, seq_no, source, lon, lat,
                   accuracy_m, speed_mps, heading_deg, cargo, recorded_at, received_at
            FROM live_telemetry_packets
            WHERE owner_username = $1 AND ($2::text IS NULL OR device_id = $2)
            ORDER BY received_at DESC LIMIT 50
            """,
            actor_id,
            device_id,
        )
    return [LiveTelemetryRecord(**dict(r)) for r in rows]


class FleetConfigRequest(Contract):
    scenario: Literal["normal", "monsoon_surge", "nh6_blockade", "sikkim_relief"] | None = None
    max_vehicles: Annotated[int | None, Field(default=None, ge=1, le=25)] = None


@app.post("/api/v1/fleet/configure")
async def configure_fleet(
    body: FleetConfigRequest,
    authorization: Annotated[str | None, Header()] = None,
    x_session_token: Annotated[str | None, Header()] = None,
) -> dict[str, Any]:
    await require_roles_db(
        runtime().pool,
        (Role.DISPATCHER, Role.ADMINISTRATOR),
        authorization=authorization,
        x_session_token=x_session_token,
    )
    runtime().fleet.configure(scenario=body.scenario, max_vehicles=body.max_vehicles)
    return {"scenario": runtime().fleet.scenario, "max_vehicles": runtime().fleet.max_vehicles}


@app.get("/api/v1/logistics/recommendations", response_model=LogisticsRecommendationsResponse)
async def logistics_recommendations() -> LogisticsRecommendationsResponse:
    snapshot = await runtime().graphs.get()
    rows = await runtime().pool.fetch("SELECT facility_type, count(*)::int AS cnt FROM logistics_facilities GROUP BY 1")
    counts = {str(r["facility_type"]): int(r["cnt"]) for r in rows}
    return await asyncio.to_thread(build_logistics_recommendations, snapshot, counts)


@app.get("/api/v1/landslides/historical", response_model=FeatureCollection)
async def historical_landslides(state: Annotated[str | None, Query()] = None) -> FeatureCollection:
    rows = await runtime().pool.fetch(
        """
        SELECT event_id, event_date, state_name, landslide_trigger, landslide_size,
               ST_X(geom) AS lon, ST_Y(geom) AS lat
        FROM historical_landslides
        WHERE ($1::text IS NULL OR state_name = $1)
        ORDER BY event_date DESC LIMIT 500
        """,
        state,
    )
    return FeatureCollection(
        features=[
            Feature(
                geometry=PointGeometry(coordinates=(r["lon"], r["lat"])),
                properties={
                    "event_id": r["event_id"],
                    "event_date": r["event_date"].date().isoformat(),
                    "state_name": r["state_name"],
                    "trigger": r["landslide_trigger"],
                    "size": r["landslide_size"],
                },
            )
            for r in rows
        ]
    )


@app.get("/api/v1/audit-logs", response_model=list[AuditLogEntry])
async def get_audit_logs(
    authorization: Annotated[str | None, Header()] = None,
    x_session_token: Annotated[str | None, Header()] = None,
) -> list[AuditLogEntry]:
    await require_roles_db(
        runtime().pool,
        (Role.ADMINISTRATOR, Role.ANALYST),
        authorization=authorization,
        x_session_token=x_session_token,
    )
    rows = await runtime().pool.fetch(
        "SELECT id, actor_role, actor_id, action, resource, status_code, ip_addr, details, created_at FROM audit_logs ORDER BY id DESC LIMIT 200"
    )
    return [AuditLogEntry(**dict(r)) for r in rows]


@app.post("/api/v1/admin/retention-purge")
async def retention_purge(
    http_req: Request,
    older_than_days: Annotated[int, Query(ge=30, le=3650)] = 365,
    authorization: Annotated[str | None, Header()] = None,
    x_session_token: Annotated[str | None, Header()] = None,
) -> dict[str, Any]:
    actor_id, role = await require_roles_db(
        runtime().pool,
        (Role.ADMINISTRATOR,),
        authorization=authorization,
        x_session_token=x_session_token,
    )
    async with runtime().pool.acquire() as conn, conn.transaction():
        res = await conn.execute(
            """
            UPDATE incidents SET reporter_name='redacted', reporter_username='redacted',
                                 description='[redacted per retention policy]'
            WHERE resolved AND received_at < now() - ($1::text || ' days')::interval
              AND reporter_name <> 'redacted'
            """,
            str(older_than_days),
        )
        affected = int(res.rsplit(" ", 1)[-1])
        sess_res = await conn.execute(
            "DELETE FROM public.user_sessions WHERE expires_at < now() - interval '1 day'"
        )
        purged_sessions = int(sess_res.rsplit(" ", 1)[-1])
        tel_res = await conn.execute(
            "DELETE FROM public.live_telemetry_packets WHERE received_at < now() - ($1::text || ' days')::interval",
            str(min(older_than_days, 90)),
        )
        purged_telemetry = int(tel_res.rsplit(" ", 1)[-1])
        await write_audit_log(
            conn,
            actor_role=role.value,
            actor_id=actor_id,
            action="admin.retention_purge",
            resource="incidents",
            status_code=200,
            ip_addr=client_ip(http_req),
            details={
                "older_than_days": older_than_days,
                "anonymized_records": affected,
                "purged_sessions": purged_sessions,
                "purged_telemetry": purged_telemetry,
            },
        )
    return {
        "anonymized_records": affected,
        "purged_sessions": purged_sessions,
        "purged_telemetry": purged_telemetry,
        "older_than_days": older_than_days,
    }


@app.get("/api/v1/system/metrics")
async def system_metrics() -> dict[str, Any]:
    state = runtime()
    root = Path(__file__).resolve().parents[2]
    eval_path = root / "artifacts" / "model-evaluation" / "evaluation_report.json"
    eval_summary: dict[str, Any] = {}
    if eval_path.exists():
        raw = json.loads(eval_path.read_text(encoding="utf-8"))
        eval_summary = {
            "selected_model": raw.get("selected_model"),
            "chronological_holdout": raw.get("chronological_calibrated") or raw.get("selected_calibrated_chronological"),
            "dataset": raw.get("dataset"),
        }
    return {
        "service": "RouteShield NER",
        "version": "2.0.0",
        "model_digest": state.model_digest,
        "telemetry_mode": "simulated_fleet_plus_optional_live_device",
        "counters": dict(state.metrics),
        "cache_sizes": {
            "route_cache": len(state.route_cache),
            "tile_cache": len(state.tile_cache),
            "offline_graph_cache": len(state.offline_graph_cache),
            "ws_subscribers": len(state.fleet.subscribers),
        },
        "evaluation": eval_summary,
    }


@app.get("/api/v1/system/sbom")
async def get_sbom(
    authorization: Annotated[str | None, Header()] = None,
    x_session_token: Annotated[str | None, Header()] = None,
) -> dict[str, Any]:
    await require_roles_db(
        runtime().pool,
        (Role.ADMINISTRATOR, Role.ANALYST),
        authorization=authorization,
        x_session_token=x_session_token,
    )
    root = Path(__file__).resolve().parents[2]
    return await asyncio.to_thread(generate_sbom, root / "frontend" / "package-lock.json")
