\set ON_ERROR_STOP on
\getenv web_password NER_WEB_DB_PASSWORD
\getenv ingest_password NER_INGEST_DB_PASSWORD
\getenv weather_password NER_WEATHER_DB_PASSWORD
\getenv database_name POSTGRES_DB

BEGIN;

DO $$
DECLARE role_name text;
BEGIN
    FOREACH role_name IN ARRAY ARRAY['ner_web','ner_ingest','ner_weather'] LOOP
        IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = role_name) THEN
            EXECUTE format('CREATE ROLE %I LOGIN', role_name);
        END IF;
    END LOOP;
END $$;
ALTER ROLE ner_web WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS
    PASSWORD :'web_password';
ALTER ROLE ner_ingest WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS
    PASSWORD :'ingest_password';
ALTER ROLE ner_weather WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS
    PASSWORD :'weather_password';

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE CONNECT, TEMPORARY ON DATABASE :"database_name" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"database_name" TO ner_web, ner_ingest, ner_weather;
GRANT TEMPORARY ON DATABASE :"database_name" TO ner_ingest, ner_weather;
GRANT USAGE ON SCHEMA public TO ner_web, ner_ingest, ner_weather;

GRANT SELECT ON public.road_segments, public.effective_road_segments,
    public.graph_revision, public.geography_generation,
    public.turn_restrictions, public.logistics_facilities,
    public.historical_landslides, public.dataset_lineage, public.districts TO ner_web;
GRANT SELECT (id, geom, physical_key, incident_type, severity, passability, reported_at,
    received_at, verified, resolved, payload_hash, needs_road_review, routing_valid_until,
    location_source, position_accuracy_m, position_timestamp, description, reporter_name,
    reporter_username, submission_channel, audit_history, reconciled_by, reconciled_at)
    ON public.incidents TO ner_web;
GRANT INSERT (id, geom, physical_key, incident_type, severity, passability, reported_at,
    photo, payload_hash, location_source, position_accuracy_m, position_timestamp,
    description, reporter_name, reporter_username, submission_channel, audit_history)
    ON public.incidents TO ner_web;
GRANT UPDATE (physical_key, verified, resolved, needs_road_review, audit_history,
    reconciled_by, reconciled_at, description, reporter_name, reporter_username) ON public.incidents TO ner_web;
GRANT SELECT, INSERT ON public.fleet_vehicles TO ner_web;
GRANT UPDATE ON public.fleet_vehicles TO ner_web;
GRANT SELECT, INSERT ON public.audit_logs TO ner_web;
GRANT SELECT, INSERT, DELETE ON public.live_telemetry_packets TO ner_web;
GRANT SELECT, INSERT, UPDATE (role, password_hash, active, token_version, updated_at)
    ON public.users TO ner_web;
GRANT SELECT, INSERT, UPDATE (revoked_at, revoked_reason), DELETE
    ON public.user_sessions TO ner_web;
GRANT SELECT, INSERT, UPDATE (owner_username, vehicle_code, status, last_seq, last_recorded_at, updated_at)
    ON public.registered_devices TO ner_web;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rate_limit_buckets TO ner_web;

GRANT SELECT, INSERT, UPDATE ON public.districts TO ner_ingest;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.road_segments TO ner_ingest;
GRANT USAGE ON SEQUENCE public.road_segments_id_seq TO ner_ingest;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.turn_restrictions TO ner_ingest;
GRANT USAGE ON SEQUENCE public.turn_restrictions_id_seq TO ner_ingest;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.logistics_facilities TO ner_ingest;
GRANT USAGE ON SEQUENCE public.logistics_facilities_id_seq TO ner_ingest;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.historical_landslides TO ner_ingest;
GRANT SELECT, INSERT ON public.dataset_lineage TO ner_ingest;
GRANT USAGE ON SEQUENCE public.dataset_lineage_id_seq TO ner_ingest;
GRANT SELECT (physical_key, resolved, verified, needs_road_review),
    UPDATE (physical_key, needs_road_review) ON public.incidents TO ner_ingest;
GRANT SELECT, INSERT ON public.orphaned_road_closures TO ner_ingest;
GRANT UPDATE (geom, detected_at, reconciled_at) ON public.orphaned_road_closures TO ner_ingest;
GRANT SELECT, UPDATE (value) ON public.geography_generation TO ner_ingest;

GRANT SELECT ON public.road_segments, public.geography_generation TO ner_weather;
GRANT UPDATE (rainfall_mm_24h, forecast_mm_24h, soil_saturation_index, weather_grid_deg,
    flood_discharge_m3s, flood_hazard_score, risk_score,
    weather_at, weather_requested_at, hazard_model_sha256) ON public.road_segments TO ner_weather;

COMMIT;
