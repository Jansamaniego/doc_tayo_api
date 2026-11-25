-- Phase 5.0: clinical foundations (plans/04-core-clinic-apis.md §4.3, §7.5, §16).

-- ---------------------------------------------------------------------------
-- Extensions. All three are "trusted" (PostgreSQL 13+), so the database owner
-- role can create them without superuser rights (spike S1: PostgreSQL 16, 17).
--   pg_trgm     typo-tolerant patient search
--   btree_gist  GiST indexes and exclusion constraints on ordinary columns
--               (a patient search index per clinic, no double booking)
--   unaccent    "Jose" finds "José"
-- ---------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS unaccent;

-- `unaccent()` is only STABLE, so PostgreSQL refuses it in a generated column or
-- an index. The wrapper pins the dictionary, which makes it safe to call
-- IMMUTABLE. Everything that normalises a name goes through this function.
CREATE OR REPLACE FUNCTION "immutable_unaccent"(text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  AS $$ SELECT public.unaccent('public.unaccent'::regdictionary, $1) $$;

-- ---------------------------------------------------------------------------
-- Idempotency records (@nestjs/idempotency store, see PostgresIdempotencyStore).
-- ---------------------------------------------------------------------------
CREATE TABLE "idempotency_keys" (
    "key" TEXT NOT NULL,
    "owner" TEXT,
    "fingerprint" TEXT NOT NULL,
    "response" TEXT,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("key")
);

CREATE INDEX "idempotency_keys_expires_at_idx" ON "idempotency_keys"("expires_at");

-- A record is an in-flight lock (an owner, no response yet) or a finished one
-- (a response, no owner); never both, never neither. `owner` is the package's
-- per-attempt fencing token: an opaque string, not necessarily a UUID. `response`
-- is the serialized JSON answer, kept as text (jsonb refuses the \u0000 escape
-- that a replayed body could legitimately contain).
ALTER TABLE "idempotency_keys"
  ADD CONSTRAINT "idempotency_keys_state_check"
  CHECK (
    ("owner" IS NOT NULL AND "response" IS NULL)
    OR ("owner" IS NULL AND "response" IS NOT NULL)
  );
