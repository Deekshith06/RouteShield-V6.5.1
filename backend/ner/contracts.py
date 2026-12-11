from datetime import datetime
from enum import StrEnum
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Position(Contract):
    lon: float = Field(ge=-180, le=180)
    lat: float = Field(ge=-90, le=90)


class Aversion(StrEnum):
    LOW = "low"
    BALANCED = "balanced"
    MAXIMUM = "maximum_safety"


class RoutingMode(StrEnum):
    FASTEST = "fastest"
    SHORTEST = "shortest"
    RISK_WEIGHTED = "risk_weighted"
    ESSENTIAL_COMMODITY = "essential_commodity"
    EMERGENCY = "emergency"
    VEHICLE_RESTRICTED = "vehicle_restricted"


class RouteRequest(Contract):
    origin: str | Position
    destination: str | Position
    risk_aversion: Aversion = Aversion.BALANCED
    simulation_rain_mm: float | None = Field(default=None, ge=0, le=250)
    mode: RoutingMode = RoutingMode.RISK_WEIGHTED
    vehicle_weight_t: float | None = Field(default=None, gt=0, le=120)
    vehicle_height_m: float | None = Field(default=None, gt=0, le=10)
    require_hgv: bool = False


Longitude = Annotated[float, Field(ge=-180, le=180, strict=True)]
Latitude = Annotated[float, Field(ge=-90, le=90, strict=True)]
Coordinate = tuple[Longitude, Latitude]


class PointGeometry(Contract):
    type: Literal["Point"] = "Point"
    coordinates: Coordinate


class LineGeometry(Contract):
    type: Literal["LineString"] = "LineString"
    coordinates: list[Coordinate] = Field(min_length=2)


Geometry = Annotated[PointGeometry | LineGeometry, Field(discriminator="type")]


class Feature(Contract):
    type: Literal["Feature"] = "Feature"
    geometry: Geometry
    properties: dict[str, str | int | float | bool | None]


class FeatureCollection(Contract):
    type: Literal["FeatureCollection"] = "FeatureCollection"
    features: list[Feature]


class RouteLine(Contract):
    geojson: FeatureCollection
    distance_m: float
    eta_sec: float
    weighted_cost: float
    unknown_risk_edges: int
    max_known_risk: float | None


class RouteResponse(Contract):
    revision: int
    fastest: RouteLine
    detour: RouteLine
    avoided: FeatureCollection
    identical: bool
    scenario_rain_mm: float | None
    latency_ms: float
    valid_until: AwareDatetime
    snapped_origin: Position
    snapped_destination: Position
    district_connectivity: list["DistrictScore"]
    mode: RoutingMode = RoutingMode.RISK_WEIGHTED
    explanation: str = ""
    risk_data_age_sec: int | None = None
    safety_disclaimer: str = "Risk-informed passable route alternative based on available evidence; not a safety guarantee."


class DistrictScore(Contract):
    district_id: str
    district: str
    percent: float
    mapped_km: float


LocationSourceLiteral = Literal[
    "browser_geolocation",
    "android_native_gnss",
    "manual",
    "last_known",
    "dead_reckoning",
    "map_matched",
    "simulated_test",
]


class IncidentInput(Contract):
    id: UUID
    position: Position
    incident_type: Literal["landslide", "flash_flood", "road_washout", "road_subsidence", "pothole", "blockage"]
    severity: Annotated[int, Field(ge=1, le=5, strict=True)]
    passability: Literal["blocked", "single_lane", "passable"]
    reported_at: AwareDatetime
    location_source: LocationSourceLiteral = "browser_geolocation"
    position_accuracy_m: float | None = Field(default=None, gt=0, le=50_000)
    position_timestamp: AwareDatetime | None = None
    description: str = Field(default="", max_length=500)
    reporter_name: str = Field(default="field-operator", max_length=80)


class IncidentReceipt(Contract):
    id: UUID
    matched: bool
    verified: bool
    revision: int


class IncidentSummary(Contract):
    id: UUID
    incident_type: str
    severity: int
    passability: str
    lon: float
    lat: float
    physical_key: str | None
    needs_road_review: bool
    verified: bool
    resolved: bool
    location_source: str = "browser_geolocation"
    position_accuracy_m: float | None = None
    description: str = ""
    reporter_name: str = "field-operator"
    reporter_username: str | None = None
    submission_channel: Literal["operator_authenticated"] = "operator_authenticated"
    reported_at: AwareDatetime


class IncidentReconcileRequest(Contract):
    physical_key: str | None = Field(default=None, min_length=1, max_length=120)
    verified: bool | None = None
    resolved: bool | None = None
    needs_road_review: bool | None = None
    note: str = Field(default="", max_length=300)


class RoadViewport(Contract):
    truncated: bool
    revision: int
    roads: FeatureCollection


class NetworkStatus(Contract):
    revision: int
    geography_generation: int
    edges: int
    closed_edges: int
    elevated_edges: int
    scored_edges: int
    risk_alert: float
    weather_at: AwareDatetime | None
    weather_fresh: bool
    model_loaded: bool
    scenario_available: bool
    hubs: dict[str, Coordinate]
    backend_version: str = "6.4.1"


class OfflineTileManifest(Contract):
    generation: int
    region: str = "ner-all"
    bounds: tuple[float, float, float, float]
    urls: list[str]
    estimated_bytes: int = 0


class RegionPackInfo(Contract):
    id: str
    name: str
    states: list[str]
    bounds: tuple[float, float, float, float]
    hubs: list[str]
    description: str


class OfflineGraphPack(Contract):
    version: str = "1.0"
    region: str
    generation: int
    revision: int
    bounds: tuple[float, float, float, float]
    generated_at: AwareDatetime
    valid_until: AwareDatetime
    sha256: str
    node_count: int
    edge_count: int
    nodes: list[tuple[int, float, float]]
    edges: list[tuple[Any, ...]]
    turn_restrictions: list[tuple[Any, ...]]


class VehicleState(Contract):
    id: UUID
    code: str
    cargo: Literal["Medical", "Fuel", "Food Grains"]
    position: Position
    status: Literal["moving", "rerouting", "waiting"]


class Alert(Contract):
    id: str
    code: str
    edge_id: int
    distance_m: int
    blocked: bool
    time: datetime


class FleetFrame(Contract):
    simulated: Literal[True] = True
    scenario: str = "normal"
    revision: int
    vehicles: list[VehicleState]
    alerts: list[Alert]


class LoginRequest(Contract):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)


class LoginResponse(Contract):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    username: str
    role: str
    expires_at: int


class LiveTelemetryInput(Contract):
    device_id: str = Field(min_length=2, max_length=64, pattern=r"^[A-Za-z0-9_.:-]+$")
    seq_no: int = Field(ge=1)
    source: Literal["live-device", "android_native_gnss"] = "live-device"
    position: Position
    accuracy_m: float | None = Field(default=None, gt=0, le=10_000)
    speed_mps: float | None = Field(default=None, ge=0, le=100)
    heading_deg: float | None = Field(default=None, ge=0, le=360)
    cargo: Literal["Medical", "Fuel", "Food Grains"] = "Medical"
    recorded_at: AwareDatetime


class LiveTelemetryRecord(Contract):
    id: int
    device_id: str
    owner_username: str = "system"
    seq_no: int | None = None
    source: str
    lon: float
    lat: float
    accuracy_m: float | None
    speed_mps: float | None
    heading_deg: float | None
    cargo: str
    recorded_at: AwareDatetime
    received_at: AwareDatetime


class DeviceRegisterRequest(Contract):
    device_id: str = Field(min_length=2, max_length=64, pattern=r"^[A-Za-z0-9_.:-]+$")
    owner_username: str = Field(min_length=1, max_length=64)
    vehicle_code: str | None = Field(default=None, max_length=64)
    status: Literal["active", "suspended", "revoked"] = "active"


class RegisteredDeviceRecord(Contract):
    device_id: str
    owner_username: str
    vehicle_code: str | None = None
    status: Literal["active", "suspended", "revoked"]
    last_seq: int
    last_recorded_at: AwareDatetime | None = None
    registered_at: AwareDatetime


class UserStatusRequest(Contract):
    active: bool | None = None
    role: str | None = None
    revoke_sessions: bool = False
    password: str | None = Field(default=None, min_length=12, max_length=256)


class CorridorRecommendation(Contract):
    corridor: str
    origin_hub: str
    destination_hub: str
    priority_cargo: Literal["Medical", "Fuel", "Food Grains"]
    status: Literal["reroute_advised", "passable_elevated", "clear"]
    blocked_edges: int
    high_risk_edges: int
    recommended_action: str


class LogisticsRecommendationsResponse(Contract):
    revision: int
    simulated_disclaimer: str = "Priority recommendations combine live road hazards with depot connectivity; convoy simulation is synthetic."
    total_blocked_edges: int
    total_elevated_edges: int
    facility_counts: dict[str, int]
    recommendations: list[CorridorRecommendation]


class AuditLogEntry(Contract):
    id: int
    actor_role: str
    actor_id: str
    action: str
    resource: str
    status_code: int
    ip_addr: str
    details: dict[str, Any]
    created_at: AwareDatetime


class CorridorWeatherCheckpointIn(Contract):
    label: str = Field(min_length=1, max_length=80)
    lon: float = Field(ge=-180, le=180)
    lat: float = Field(ge=-90, le=90)
    eta_offset_sec: int = Field(default=0, ge=0, le=259200)


class CorridorWeatherRequest(Contract):
    checkpoints: list[CorridorWeatherCheckpointIn] = Field(min_length=1, max_length=8)
    force_refresh: bool = False


class CorridorWeatherCheckpointOut(Contract):
    label: str
    lon: float
    lat: float
    eta_offset_sec: int
    forecast_for_iso: str
    issued_at_iso: str | None = None
    freshness: str
    source: str
    temperature_c: float | None = None
    precipitation_mm: float | None = None
    precipitation_probability_pct: int | None = None
    wind_speed_kmh: float | None = None
    visibility_m: int | None = None
    weather_code: int | None = None
    condition_label: str
    advisory_level: str
    advisory_note: str


class CorridorWeatherResponse(Contract):
    provider: str
    imd_gateway_configured: bool
    imd_note: str
    generated_at_iso: str
    freshness: str
    checkpoints: list[CorridorWeatherCheckpointOut]
