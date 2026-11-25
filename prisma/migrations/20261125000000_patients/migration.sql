-- Phase 5, sub-phase 5.1: patients (plans/04-core-clinic-apis.md §4.1, §7.1, §7.2).

CREATE TYPE "patient_sex" AS ENUM ('female', 'male', 'unknown');

-- ---------------------------------------------------------------------------
-- Per-clinic counters (the patient number). Rows are created on first use
-- (INSERT ... ON CONFLICT DO NOTHING) and incremented by a row-locked UPDATE
-- in the same transaction as the insert that uses the number.
-- ---------------------------------------------------------------------------
CREATE TABLE "tenant_counters" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "value" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_counters_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "tenant_counters_value_check" CHECK ("value" >= 0)
);

CREATE UNIQUE INDEX "tenant_counters_tenant_id_id_key" ON "tenant_counters"("tenant_id", "id");
CREATE UNIQUE INDEX "tenant_counters_tenant_id_key_key" ON "tenant_counters"("tenant_id", "key");
ALTER TABLE "tenant_counters" ADD CONSTRAINT "tenant_counters_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Patients.
-- ---------------------------------------------------------------------------
CREATE TABLE "patients" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "patient_number" TEXT NOT NULL,
    "first_name" TEXT NOT NULL,
    "middle_name" TEXT,
    "last_name" TEXT NOT NULL,
    "suffix" TEXT,
    "sex" "patient_sex" NOT NULL DEFAULT 'unknown',
    "birth_date" DATE,
    "phone" TEXT,
    "email" TEXT,
    "address_line" TEXT,
    "city" TEXT,
    "province" TEXT,
    "guardian_name" TEXT,
    "guardian_phone" TEXT,
    "allergies" TEXT,
    "notes" TEXT,
    "archived_at" TIMESTAMPTZ(6),
    "archive_reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    -- Lower case, no accents, single spaces: what the typo-tolerant search compares.
    "search_name" TEXT GENERATED ALWAYS AS (
      lower(immutable_unaccent(regexp_replace(btrim(
        "first_name" || ' ' || coalesce("middle_name" || ' ', '') || "last_name"
      ), '\s+', ' ', 'g')))
    ) STORED,
    "created_by_membership_id" UUID NOT NULL,
    "updated_by_membership_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "patients_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "patients_names_check" CHECK (length(btrim("first_name")) > 0 AND length(btrim("last_name")) > 0),
    CONSTRAINT "patients_patient_number_check" CHECK ("patient_number" ~ '^P-[0-9]{6,}$'),
    CONSTRAINT "patients_phone_check" CHECK ("phone" IS NULL OR "phone" ~ '^\+[0-9]{7,15}$'),
    CONSTRAINT "patients_guardian_phone_check" CHECK ("guardian_phone" IS NULL OR "guardian_phone" ~ '^\+[0-9]{7,15}$'),
    CONSTRAINT "patients_archive_check" CHECK (("archived_at" IS NULL) = ("archive_reason" IS NULL)),
    CONSTRAINT "patients_version_check" CHECK ("version" >= 1)
);

CREATE UNIQUE INDEX "patients_tenant_id_id_key" ON "patients"("tenant_id", "id");
CREATE UNIQUE INDEX "patients_tenant_id_patient_number_key" ON "patients"("tenant_id", "patient_number");
CREATE INDEX "patients_tenant_id_phone_idx" ON "patients"("tenant_id", "phone");
CREATE INDEX "patients_tenant_id_last_name_first_name_idx" ON "patients"("tenant_id", "last_name", "first_name");
-- One index serves "this clinic's patients whose name looks like ..." (spike S4:
-- p95 9-13 ms at 1,000,000 patients over 20 clinics; a plain GIN index was 10x slower).
CREATE INDEX "patients_tenant_id_search_name_idx" ON "patients" USING GIST ("tenant_id", "search_name" gist_trgm_ops);

ALTER TABLE "patients" ADD CONSTRAINT "patients_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "patients" ADD CONSTRAINT "patients_tenant_id_created_by_membership_id_fkey" FOREIGN KEY ("tenant_id", "created_by_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "patients" ADD CONSTRAINT "patients_tenant_id_updated_by_membership_id_fkey" FOREIGN KEY ("tenant_id", "updated_by_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Patients are archived, never deleted (master plan §6.5).
REVOKE DELETE ON "patients" FROM doctayo_app;
