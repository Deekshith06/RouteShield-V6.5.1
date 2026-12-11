\set ON_ERROR_STOP on

BEGIN;

CREATE TABLE IF NOT EXISTS public.ner_schema_migrations (
    version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.ner_schema_migrations(version) VALUES (6) ON CONFLICT (version) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.essential_services (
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

CREATE INDEX IF NOT EXISTS essential_services_geom_idx ON public.essential_services USING gist(geom);
CREATE INDEX IF NOT EXISTS essential_services_cat_idx ON public.essential_services(category, subcategory);
CREATE INDEX IF NOT EXISTS essential_services_state_idx ON public.essential_services(state_name);

GRANT SELECT ON public.essential_services TO ner_web;

COMMIT;
