\set ON_ERROR_STOP on

BEGIN;

CREATE TABLE IF NOT EXISTS public.ner_schema_migrations (
    version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.ner_schema_migrations(version) VALUES (4) ON CONFLICT (version) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.users (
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

CREATE TABLE IF NOT EXISTS public.user_sessions (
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
CREATE INDEX IF NOT EXISTS user_sessions_username_idx ON public.user_sessions(username);
CREATE INDEX IF NOT EXISTS user_sessions_expires_idx ON public.user_sessions(expires_at);

CREATE TABLE IF NOT EXISTS public.registered_devices (
    device_id text PRIMARY KEY,
    owner_username text NOT NULL,
    vehicle_code text,
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'revoked')),
    last_seq bigint NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
    last_recorded_at timestamptz,
    registered_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS registered_devices_owner_idx ON public.registered_devices(owner_username);

ALTER TABLE public.live_telemetry_packets
    ADD COLUMN IF NOT EXISTS owner_username text NOT NULL DEFAULT 'system',
    ADD COLUMN IF NOT EXISTS seq_no bigint;
CREATE UNIQUE INDEX IF NOT EXISTS live_telemetry_device_seq_uniq
    ON public.live_telemetry_packets(device_id, seq_no)
    WHERE seq_no IS NOT NULL;
CREATE INDEX IF NOT EXISTS live_telemetry_device_recent_idx
    ON public.live_telemetry_packets(device_id, received_at DESC);

ALTER TABLE public.incidents
    ADD COLUMN IF NOT EXISTS reporter_username text,
    ADD COLUMN IF NOT EXISTS submission_channel text NOT NULL DEFAULT 'operator_authenticated'
        CHECK (submission_channel IN ('operator_authenticated'));

ALTER TABLE public.turn_restrictions
    ADD COLUMN IF NOT EXISTS via_kind text NOT NULL DEFAULT 'node'
        CHECK (via_kind IN ('node', 'way')),
    ADD COLUMN IF NOT EXISTS via_osm_ways bigint[] NOT NULL DEFAULT '{}'::bigint[],
    ADD COLUMN IF NOT EXISTS applies_to_vehicle text NOT NULL DEFAULT 'all';

GRANT SELECT, INSERT, UPDATE (role, password_hash, active, token_version, updated_at)
    ON public.users TO ner_web;
GRANT SELECT, INSERT, UPDATE (revoked_at, revoked_reason), DELETE
    ON public.user_sessions TO ner_web;
GRANT SELECT, INSERT, UPDATE (owner_username, vehicle_code, status, last_seq, last_recorded_at, updated_at)
    ON public.registered_devices TO ner_web;
GRANT SELECT, INSERT, DELETE ON public.live_telemetry_packets TO ner_web;
GRANT SELECT (reporter_username, submission_channel),
      INSERT (reporter_username, submission_channel),
      UPDATE (reporter_username)
    ON public.incidents TO ner_web;

COMMIT;
