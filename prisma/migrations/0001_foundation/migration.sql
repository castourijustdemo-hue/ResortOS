CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS "foundation_health" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "checked_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE SCHEMA IF NOT EXISTS app;

CREATE OR REPLACE FUNCTION app.set_resort_context(resort_id UUID)
RETURNS VOID
LANGUAGE SQL
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT set_config('app.current_resort_id', resort_id::TEXT, true);
$$;

CREATE OR REPLACE FUNCTION app.current_resort_id()
RETURNS UUID
LANGUAGE SQL
STABLE
AS $$
  SELECT NULLIF(current_setting('app.current_resort_id', true), '')::UUID;
$$;
