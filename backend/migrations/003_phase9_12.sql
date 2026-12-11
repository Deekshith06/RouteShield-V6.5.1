\set ON_ERROR_STOP on

BEGIN;

CREATE TABLE IF NOT EXISTS public.ner_schema_migrations (
    version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.ner_schema_migrations(version) VALUES (3) ON CONFLICT (version) DO NOTHING;

ALTER TABLE public.incidents
    ADD COLUMN IF NOT EXISTS location_source text NOT NULL DEFAULT 'browser_geolocation',
    ADD COLUMN IF NOT EXISTS position_accuracy_m real,
    ADD COLUMN IF NOT EXISTS position_timestamp timestamptz,
    ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS reporter_name text NOT NULL DEFAULT 'field-operator',
    ADD COLUMN IF NOT EXISTS audit_history jsonb NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS reconciled_by text,
    ADD COLUMN IF NOT EXISTS reconciled_at timestamptz;

CREATE TABLE IF NOT EXISTS public.audit_logs (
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
CREATE INDEX IF NOT EXISTS audit_logs_created_idx ON public.audit_logs(created_at DESC);

CREATE TABLE IF NOT EXISTS public.live_telemetry_packets (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    device_id text NOT NULL,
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
CREATE INDEX IF NOT EXISTS live_telemetry_recent_idx ON public.live_telemetry_packets(received_at DESC);

GRANT SELECT, INSERT ON public.audit_logs TO ner_web;
GRANT SELECT, INSERT ON public.live_telemetry_packets TO ner_web;
GRANT SELECT (location_source, position_accuracy_m, position_timestamp, description,
    reporter_name, audit_history, reconciled_by, reconciled_at)
    ON public.incidents TO ner_web;
GRANT INSERT (location_source, position_accuracy_m, position_timestamp, description,
    reporter_name, audit_history)
    ON public.incidents TO ner_web;
GRANT UPDATE (physical_key, verified, resolved, needs_road_review, audit_history,
    reconciled_by, reconciled_at, description, reporter_name)
    ON public.incidents TO ner_web;

COMMIT;
