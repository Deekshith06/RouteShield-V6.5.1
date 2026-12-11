\set ON_ERROR_STOP on

BEGIN;

CREATE TABLE IF NOT EXISTS public.ner_schema_migrations (
    version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.ner_schema_migrations(version) VALUES (5) ON CONFLICT (version) DO NOTHING;

CREATE UNLOGGED TABLE IF NOT EXISTS public.rate_limit_buckets (
    bucket_key text PRIMARY KEY,
    window_start timestamptz NOT NULL DEFAULT now(),
    hit_count integer NOT NULL DEFAULT 1 CHECK (hit_count >= 1),
    expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_limit_buckets_expires_idx ON public.rate_limit_buckets(expires_at);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.rate_limit_buckets TO ner_web;

COMMIT;
