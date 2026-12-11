BEGIN;

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgrouting;

CREATE TABLE IF NOT EXISTS ner_schema_migrations (
    version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO ner_schema_migrations(version) VALUES (1), (2), (3), (4), (5) ON CONFLICT (version) DO NOTHING;

CREATE TABLE IF NOT EXISTS districts (
    id text PRIMARY KEY, name text NOT NULL,
    state_name text,
    geom geometry(MultiPolygon,4326) NOT NULL
);
CREATE INDEX IF NOT EXISTS districts_geom ON districts USING gist(geom);

CREATE TABLE IF NOT EXISTS road_segments (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    osm_id bigint[] NOT NULL, source bigint NOT NULL, target bigint NOT NULL,
    edge_key integer NOT NULL, physical_key text NOT NULL,
    name text, highway_type text NOT NULL, highway_ref text,
    district_id text REFERENCES districts(id),
    geom geometry(LineString,4326) NOT NULL
        CHECK (NOT ST_IsEmpty(geom) AND ST_IsValid(geom)),
    length_m double precision NOT NULL CHECK(length_m > 0 AND length_m < 'Infinity'::double precision),
    slope_deg real CHECK(slope_deg BETWEEN 0 AND 90),
    elevation_m real CHECK(elevation_m > '-Infinity'::real AND elevation_m < 'Infinity'::real),
    terrain_coverage real NOT NULL DEFAULT 0 CHECK(terrain_coverage BETWEEN 0 AND 1),
    dem_source text,
    base_speed_kmh real NOT NULL CHECK(base_speed_kmh > 0 AND base_speed_kmh <= 130),
    oneway boolean NOT NULL DEFAULT false,
    bridge boolean NOT NULL DEFAULT false,
    tunnel boolean NOT NULL DEFAULT false,
    layer smallint NOT NULL DEFAULT 0,
    maxweight_t real CHECK(maxweight_t IS NULL OR (maxweight_t > 0 AND maxweight_t < 200)),
    maxheight_m real CHECK(maxheight_m IS NULL OR (maxheight_m > 0 AND maxheight_m < 20)),
    hgv_allowed boolean NOT NULL DEFAULT true,
    rainfall_mm_24h real CHECK(rainfall_mm_24h >= 0 AND rainfall_mm_24h < 'Infinity'::real),
    forecast_mm_24h real CHECK(forecast_mm_24h >= 0 AND forecast_mm_24h < 'Infinity'::real),
    soil_saturation_index real CHECK(soil_saturation_index BETWEEN 0 AND 1),
    weather_grid_deg real CHECK(weather_grid_deg IS NULL OR weather_grid_deg > 0),
    flood_discharge_m3s real CHECK(flood_discharge_m3s IS NULL OR flood_discharge_m3s >= 0),
    flood_hazard_score double precision CHECK(flood_hazard_score IS NULL OR (flood_hazard_score BETWEEN 0 AND 1)),
    risk_score double precision CHECK(risk_score BETWEEN 0 AND 1),
    weather_requested_at timestamptz,
    hazard_model_sha256 text CHECK(hazard_model_sha256 ~ '^[0-9a-f]{64}$'),
    weather_at timestamptz, is_blocked boolean NOT NULL DEFAULT false,
    UNIQUE(source,target,edge_key)
);
CREATE INDEX IF NOT EXISTS road_geom ON road_segments USING gist(geom);
CREATE INDEX IF NOT EXISTS road_geography ON road_segments USING gist((geom::geography));
CREATE INDEX IF NOT EXISTS road_physical ON road_segments(physical_key);

CREATE TABLE IF NOT EXISTS turn_restrictions (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    osm_relation_id bigint NOT NULL,
    from_osm_way bigint NOT NULL,
    via_osm_node bigint NOT NULL,
    to_osm_way bigint NOT NULL,
    restriction_type text NOT NULL,
    via_kind text NOT NULL DEFAULT 'node' CHECK (via_kind IN ('node', 'way')),
    via_osm_ways bigint[] NOT NULL DEFAULT '{}'::bigint[],
    applies_to_vehicle text NOT NULL DEFAULT 'all',
    UNIQUE(osm_relation_id, from_osm_way, via_osm_node, to_osm_way)
);
CREATE INDEX IF NOT EXISTS turn_restrictions_via_idx ON turn_restrictions(via_osm_node);

CREATE TABLE IF NOT EXISTS logistics_facilities (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    osm_id bigint NOT NULL,
    facility_type text NOT NULL CHECK(facility_type IN
      ('hospital','fuel','warehouse','aerodrome','railway_station','depot')),
    name text,
    state_name text,
    district_id text REFERENCES districts(id),
    geom geometry(Point,4326) NOT NULL CHECK (NOT ST_IsEmpty(geom)),
    UNIQUE(osm_id, facility_type)
);
CREATE INDEX IF NOT EXISTS logistics_facilities_geom ON logistics_facilities USING gist(geom);

CREATE TABLE IF NOT EXISTS essential_services (
    place_id text PRIMARY KEY,
    source_record_id text NOT NULL,
    source_provider text NOT NULL,
    name text,
    local_name text,
    alt_names jsonb NOT NULL DEFAULT '[]'::jsonb,
    category text NOT NULL CHECK (category IN (
        'emergency', 'healthcare', 'vehicle', 'food_stay', 'communication', 'transport', 'landmark'
    )),
    subcategory text NOT NULL,
    lon double precision NOT NULL CHECK (lon BETWEEN -180 AND 180),
    lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
    geom geometry(Point, 4326) NOT NULL CHECK (NOT ST_IsEmpty(geom)),
    address text,
    district text,
    state_name text,
    phone text,
    phone_verified_type text,
    website text,
    opening_hours text,
    services jsonb NOT NULL DEFAULT '[]'::jsonb,
    vehicle_accessibility text,
    road_association text,
    last_source_update text,
    data_confidence text NOT NULL,
    source_license text NOT NULL,
    source_reference text NOT NULL
);
CREATE INDEX IF NOT EXISTS essential_services_geom_idx ON essential_services USING gist(geom);
CREATE INDEX IF NOT EXISTS essential_services_cat_idx ON essential_services(category, subcategory);
CREATE INDEX IF NOT EXISTS essential_services_state_idx ON essential_services(state_name);

CREATE TABLE IF NOT EXISTS historical_landslides (
    event_id text PRIMARY KEY,
    source text NOT NULL,
    event_date timestamptz NOT NULL,
    state_name text,
    district_id text REFERENCES districts(id),
    landslide_category text,
    landslide_trigger text,
    landslide_size text,
    fatality_count integer,
    location_accuracy_m real,
    geom geometry(Point,4326) NOT NULL CHECK (NOT ST_IsEmpty(geom)),
    dataset_sha256 text NOT NULL
);
CREATE INDEX IF NOT EXISTS historical_landslides_geom ON historical_landslides USING gist(geom);

CREATE TABLE IF NOT EXISTS dataset_lineage (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    dataset_key text NOT NULL,
    source_url text NOT NULL,
    license text NOT NULL,
    sha256 text NOT NULL,
    record_count integer NOT NULL CHECK (record_count >= 0),
    coverage_bounds double precision[] NOT NULL,
    region_pack text,
    metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
    ingested_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS incidents (
    id uuid PRIMARY KEY,
    geom geometry(Point,4326) NOT NULL CHECK (NOT ST_IsEmpty(geom)),
    physical_key text,
    incident_type text NOT NULL CHECK(incident_type IN
      ('landslide','flash_flood','road_washout','road_subsidence','pothole','blockage')),
    severity smallint NOT NULL CHECK(severity BETWEEN 1 AND 5),
    passability text NOT NULL CHECK(passability IN ('blocked','single_lane','passable')),
    reported_at timestamptz NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
    verified boolean NOT NULL DEFAULT false,
    resolved boolean NOT NULL DEFAULT false,
    routing_valid_until timestamptz,
    needs_road_review boolean NOT NULL DEFAULT false,
    location_source text NOT NULL DEFAULT 'browser_geolocation',
    position_accuracy_m real,
    position_timestamp timestamptz,
    description text NOT NULL DEFAULT '',
    reporter_name text NOT NULL DEFAULT 'field-operator',
    audit_history jsonb NOT NULL DEFAULT '[]'::jsonb,
    reconciled_by text,
    reconciled_at timestamptz,
    reporter_username text,
    submission_channel text NOT NULL DEFAULT 'operator_authenticated'
        CHECK (submission_channel IN ('operator_authenticated')),
    photo bytea, payload_hash text NOT NULL
);
CREATE INDEX IF NOT EXISTS incident_geom ON incidents USING gist(geom);
CREATE INDEX IF NOT EXISTS incident_active ON incidents(physical_key) WHERE NOT resolved;
CREATE INDEX IF NOT EXISTS incidents_active_recent_idx
    ON incidents(received_at DESC) WHERE NOT resolved;

CREATE TABLE IF NOT EXISTS audit_logs (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    actor_role text NOT NULL,
    actor_id text NOT NULL,
    action text NOT NULL,
    resource text NOT NULL,
    status_code integer NOT NULL,
    ip_addr text NOT NULL DEFAULT '',
    details jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_logs_created_idx ON audit_logs(created_at DESC);

CREATE TABLE IF NOT EXISTS live_telemetry_packets (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    device_id text NOT NULL,
    owner_username text NOT NULL DEFAULT 'system',
    seq_no bigint,
    source text NOT NULL DEFAULT 'live-device' CHECK (source IN ('live-device', 'android_native_gnss')),
    lon double precision NOT NULL,
    lat double precision NOT NULL,
    accuracy_m real,
    speed_mps real,
    heading_deg real,
    cargo text NOT NULL DEFAULT 'Medical',
    recorded_at timestamptz NOT NULL DEFAULT now(),
    received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS live_telemetry_recent_idx ON live_telemetry_packets(received_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS live_telemetry_device_seq_uniq
    ON live_telemetry_packets(device_id, seq_no)
    WHERE seq_no IS NOT NULL;
CREATE INDEX IF NOT EXISTS live_telemetry_device_recent_idx
    ON live_telemetry_packets(device_id, received_at DESC);

CREATE TABLE IF NOT EXISTS users (
    username text PRIMARY KEY,
    role text NOT NULL CHECK (role IN (
        'Administrator', 'Dispatcher', 'Field Engineer',
        'Reviewer', 'Analyst', 'Driver', 'Viewer'
    )),
    password_hash text NOT NULL,
    active boolean NOT NULL DEFAULT true,
    token_version integer NOT NULL DEFAULT 1 CHECK (token_version >= 1),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_sessions (
    jti text PRIMARY KEY,
    username text NOT NULL,
    role text NOT NULL,
    token_version integer NOT NULL DEFAULT 1 CHECK (token_version >= 1),
    issued_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz,
    revoked_reason text,
    ip_addr text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS user_sessions_username_idx ON user_sessions(username);
CREATE INDEX IF NOT EXISTS user_sessions_expires_idx ON user_sessions(expires_at);

CREATE TABLE IF NOT EXISTS registered_devices (
    device_id text PRIMARY KEY,
    owner_username text NOT NULL,
    vehicle_code text,
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'revoked')),
    last_seq bigint NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
    last_recorded_at timestamptz,
    registered_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS registered_devices_owner_idx ON registered_devices(owner_username);

CREATE UNLOGGED TABLE IF NOT EXISTS rate_limit_buckets (
    bucket_key text PRIMARY KEY,
    window_start timestamptz NOT NULL DEFAULT now(),
    hit_count integer NOT NULL DEFAULT 1 CHECK (hit_count >= 1),
    expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_limit_buckets_expires_idx ON rate_limit_buckets(expires_at);

CREATE TABLE IF NOT EXISTS orphaned_road_closures (
    physical_key text PRIMARY KEY,
    geom geometry(LineString,4326) NOT NULL CHECK (NOT ST_IsEmpty(geom)),
    detected_at timestamptz NOT NULL DEFAULT now(),
    reconciled_at timestamptz
);

CREATE TABLE IF NOT EXISTS geography_generation (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    value bigint NOT NULL DEFAULT 0 CHECK (value >= 0)
);
INSERT INTO geography_generation(singleton) VALUES(true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS fleet_vehicles (
    id uuid PRIMARY KEY, vehicle_code text NOT NULL UNIQUE,
    cargo_type text NOT NULL CHECK(cargo_type IN ('Medical','Fuel','Food Grains')),
    current_geom geometry(Point,4326) NOT NULL CHECK (NOT ST_IsEmpty(current_geom)),
    status text NOT NULL CHECK(status IN ('moving','rerouting','waiting')),
    assigned_route jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS graph_revision (
    singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
    revision bigint NOT NULL DEFAULT 0
);
INSERT INTO graph_revision(singleton) VALUES(true) ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.bump_graph_revision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    UPDATE public.graph_revision SET revision=revision+1 WHERE singleton;
    RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS road_revision ON road_segments;
CREATE TRIGGER road_revision AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON road_segments
FOR EACH STATEMENT EXECUTE FUNCTION bump_graph_revision();
DROP TRIGGER IF EXISTS incident_revision ON incidents;
CREATE TRIGGER incident_revision AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON incidents
FOR EACH STATEMENT EXECUTE FUNCTION bump_graph_revision();

REVOKE ALL ON FUNCTION public.bump_graph_revision() FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.set_incident_routing_validity() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF NEW.needs_road_review THEN
        NEW.verified := false;
    END IF;
    IF NEW.resolved OR NOT NEW.verified OR NEW.physical_key IS NULL THEN
        NEW.routing_valid_until := NULL;
    ELSIF TG_OP = 'UPDATE' THEN
        NEW.routing_valid_until := transaction_timestamp() + interval '6 hours';
    END IF;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS incident_routing_validity ON incidents;
CREATE TRIGGER incident_routing_validity
BEFORE INSERT OR UPDATE OF verified, resolved, physical_key, needs_road_review ON incidents
FOR EACH ROW EXECUTE FUNCTION public.set_incident_routing_validity();

CREATE OR REPLACE VIEW effective_road_segments AS
SELECT r.*, d.name AS district, d.state_name AS state_name,
       r.is_blocked OR coalesce(i.blocked,false) AS blocked,
       coalesce(i.single_lane,false) AS single_lane
FROM road_segments r LEFT JOIN districts d ON d.id=r.district_id
LEFT JOIN (
    SELECT physical_key, bool_or(passability='blocked') AS blocked,
           bool_or(passability='single_lane') AS single_lane
    FROM incidents
    WHERE NOT resolved AND verified AND NOT needs_road_review
      AND physical_key IS NOT NULL AND routing_valid_until > transaction_timestamp()
    GROUP BY physical_key
) i ON i.physical_key=r.physical_key;

CREATE OR REPLACE VIEW pgr_effective_edges AS
SELECT id, source, target,
       CASE WHEN blocked THEN -1 ELSE length_m*3.6/base_speed_kmh
            * CASE WHEN single_lane THEN 2 ELSE 1 END END AS cost,
       -1::double precision AS reverse_cost
FROM effective_road_segments;

COMMIT;
