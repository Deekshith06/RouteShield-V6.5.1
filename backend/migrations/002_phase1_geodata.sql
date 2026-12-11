\set ON_ERROR_STOP on

BEGIN;

CREATE TABLE IF NOT EXISTS public.ner_schema_migrations (
    version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.ner_schema_migrations(version) VALUES (2) ON CONFLICT (version) DO NOTHING;

ALTER TABLE public.districts
    ADD COLUMN IF NOT EXISTS state_name text;

ALTER TABLE public.road_segments
    ADD COLUMN IF NOT EXISTS oneway boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS bridge boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS tunnel boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS layer smallint NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS maxweight_t real CHECK (maxweight_t IS NULL OR (maxweight_t > 0 AND maxweight_t < 200)),
    ADD COLUMN IF NOT EXISTS maxheight_m real CHECK (maxheight_m IS NULL OR (maxheight_m > 0 AND maxheight_m < 20)),
    ADD COLUMN IF NOT EXISTS hgv_allowed boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS dem_source text,
    ADD COLUMN IF NOT EXISTS weather_grid_deg real CHECK (weather_grid_deg IS NULL OR weather_grid_deg > 0),
    ADD COLUMN IF NOT EXISTS flood_discharge_m3s real CHECK (flood_discharge_m3s IS NULL OR flood_discharge_m3s >= 0),
    ADD COLUMN IF NOT EXISTS flood_hazard_score double precision CHECK (flood_hazard_score IS NULL OR (flood_hazard_score BETWEEN 0 AND 1));

ALTER TABLE public.incidents DROP CONSTRAINT IF EXISTS incidents_incident_type_check;
ALTER TABLE public.incidents ADD CONSTRAINT incidents_incident_type_check CHECK (
    incident_type IN ('landslide','flash_flood','road_washout','road_subsidence','pothole','blockage')
);
ALTER TABLE public.incidents DROP CONSTRAINT IF EXISTS incidents_passability_check;
ALTER TABLE public.incidents ADD CONSTRAINT incidents_passability_check CHECK (
    passability IN ('blocked','single_lane','passable')
);

CREATE TABLE IF NOT EXISTS public.turn_restrictions (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    osm_relation_id bigint NOT NULL,
    from_osm_way bigint NOT NULL,
    via_osm_node bigint NOT NULL,
    to_osm_way bigint NOT NULL,
    restriction_type text NOT NULL,
    UNIQUE(osm_relation_id, from_osm_way, via_osm_node, to_osm_way)
);
CREATE INDEX IF NOT EXISTS turn_restrictions_via_idx ON public.turn_restrictions(via_osm_node);

CREATE TABLE IF NOT EXISTS public.logistics_facilities (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    osm_id bigint NOT NULL,
    facility_type text NOT NULL CHECK (facility_type IN
        ('hospital','fuel','warehouse','aerodrome','railway_station','depot')),
    name text,
    state_name text,
    district_id text REFERENCES public.districts(id),
    geom geometry(Point,4326) NOT NULL CHECK (NOT ST_IsEmpty(geom)),
    UNIQUE(osm_id, facility_type)
);
CREATE INDEX IF NOT EXISTS logistics_facilities_geom ON public.logistics_facilities USING gist(geom);

CREATE TABLE IF NOT EXISTS public.historical_landslides (
    event_id text PRIMARY KEY,
    source text NOT NULL,
    event_date timestamptz NOT NULL,
    state_name text,
    district_id text REFERENCES public.districts(id),
    landslide_category text,
    landslide_trigger text,
    landslide_size text,
    fatality_count integer,
    location_accuracy_m real,
    geom geometry(Point,4326) NOT NULL CHECK (NOT ST_IsEmpty(geom)),
    dataset_sha256 text NOT NULL
);
CREATE INDEX IF NOT EXISTS historical_landslides_geom ON public.historical_landslides USING gist(geom);

CREATE TABLE IF NOT EXISTS public.dataset_lineage (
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

DROP VIEW IF EXISTS public.pgr_effective_edges;
DROP VIEW IF EXISTS public.effective_road_segments;

CREATE VIEW public.effective_road_segments AS
SELECT r.*, d.name AS district, d.state_name AS state_name,
       r.is_blocked OR coalesce(i.blocked, false) AS blocked,
       coalesce(i.single_lane, false) AS single_lane
FROM public.road_segments r
LEFT JOIN public.districts d ON d.id = r.district_id
LEFT JOIN (
    SELECT physical_key,
           bool_or(passability = 'blocked') AS blocked,
           bool_or(passability = 'single_lane') AS single_lane
    FROM public.incidents
    WHERE NOT resolved AND verified AND NOT needs_road_review
      AND physical_key IS NOT NULL AND routing_valid_until > transaction_timestamp()
    GROUP BY physical_key
) i ON i.physical_key = r.physical_key;

CREATE VIEW public.pgr_effective_edges AS
SELECT id, source, target,
       CASE WHEN blocked THEN -1 ELSE length_m * 3.6 / base_speed_kmh
            * CASE WHEN single_lane THEN 2 ELSE 1 END END AS cost,
       -1::double precision AS reverse_cost
FROM public.effective_road_segments;

GRANT SELECT ON public.effective_road_segments TO ner_web;

COMMIT;
