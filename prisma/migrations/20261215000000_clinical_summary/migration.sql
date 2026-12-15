-- Phase 5, sub-phase 5.4a: the patient clinical summary (plans/04-clinical-history.md §4, §8).

-- CreateEnum
CREATE TYPE "allergy_category" AS ENUM ('medication', 'food', 'environment', 'other');

-- CreateEnum
CREATE TYPE "allergy_severity" AS ENUM ('mild', 'moderate', 'severe', 'unknown');

-- CreateEnum
CREATE TYPE "allergy_status" AS ENUM ('active', 'inactive', 'entered_in_error');

-- CreateEnum
CREATE TYPE "condition_status" AS ENUM ('active', 'resolved', 'entered_in_error');

-- CreateEnum
CREATE TYPE "medication_status" AS ENUM ('current', 'stopped', 'entered_in_error');

-- CreateEnum
CREATE TYPE "history_category" AS ENUM ('surgery', 'hospitalisation', 'family', 'social', 'other');

-- CreateEnum
CREATE TYPE "history_entry_status" AS ENUM ('recorded', 'entered_in_error');

-- CreateTable
CREATE TABLE "patient_allergies" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "substance" TEXT NOT NULL,
    "category" "allergy_category" NOT NULL,
    "reaction" TEXT,
    "severity" "allergy_severity" NOT NULL DEFAULT 'unknown',
    "onset" TEXT,
    "notes" TEXT,
    "status" "allergy_status" NOT NULL DEFAULT 'active',
    "status_reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by_membership_id" UUID NOT NULL,
    "updated_by_membership_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "patient_allergies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patient_allergy_assessments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "no_known_allergies_at" TIMESTAMPTZ(6),
    "no_known_allergies_by_membership_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "patient_allergy_assessments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patient_conditions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "description" TEXT NOT NULL,
    "icd10_code" TEXT,
    "onset" TEXT,
    "notes" TEXT,
    "status" "condition_status" NOT NULL DEFAULT 'active',
    "status_reason" TEXT,
    "resolved_on" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by_membership_id" UUID NOT NULL,
    "updated_by_membership_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "patient_conditions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patient_medications" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "generic_name" TEXT NOT NULL,
    "brand_name" TEXT,
    "strength" TEXT,
    "instructions" TEXT,
    "started_on" TEXT,
    "notes" TEXT,
    "status" "medication_status" NOT NULL DEFAULT 'current',
    "status_reason" TEXT,
    "stopped_on" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by_membership_id" UUID NOT NULL,
    "updated_by_membership_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "patient_medications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patient_history_entries" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "category" "history_category" NOT NULL,
    "description" TEXT NOT NULL,
    "relative" TEXT,
    "occurred_on" TEXT,
    "notes" TEXT,
    "status" "history_entry_status" NOT NULL DEFAULT 'recorded',
    "status_reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by_membership_id" UUID NOT NULL,
    "updated_by_membership_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "patient_history_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "patient_allergies_tenant_id_patient_id_idx" ON "patient_allergies"("tenant_id", "patient_id");

-- CreateIndex
CREATE UNIQUE INDEX "patient_allergies_tenant_id_id_key" ON "patient_allergies"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "patient_allergy_assessments_tenant_id_id_key" ON "patient_allergy_assessments"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "patient_allergy_assessments_tenant_id_patient_id_key" ON "patient_allergy_assessments"("tenant_id", "patient_id");

-- CreateIndex
CREATE INDEX "patient_conditions_tenant_id_patient_id_idx" ON "patient_conditions"("tenant_id", "patient_id");

-- CreateIndex
CREATE UNIQUE INDEX "patient_conditions_tenant_id_id_key" ON "patient_conditions"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "patient_medications_tenant_id_patient_id_idx" ON "patient_medications"("tenant_id", "patient_id");

-- CreateIndex
CREATE UNIQUE INDEX "patient_medications_tenant_id_id_key" ON "patient_medications"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "patient_history_entries_tenant_id_patient_id_idx" ON "patient_history_entries"("tenant_id", "patient_id");

-- CreateIndex
CREATE UNIQUE INDEX "patient_history_entries_tenant_id_id_key" ON "patient_history_entries"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "patient_allergies" ADD CONSTRAINT "patient_allergies_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_allergies" ADD CONSTRAINT "patient_allergies_tenant_id_patient_id_fkey" FOREIGN KEY ("tenant_id", "patient_id") REFERENCES "patients"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_allergies" ADD CONSTRAINT "patient_allergies_tenant_id_created_by_membership_id_fkey" FOREIGN KEY ("tenant_id", "created_by_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_allergies" ADD CONSTRAINT "patient_allergies_tenant_id_updated_by_membership_id_fkey" FOREIGN KEY ("tenant_id", "updated_by_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_allergy_assessments" ADD CONSTRAINT "patient_allergy_assessments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_allergy_assessments" ADD CONSTRAINT "patient_allergy_assessments_tenant_id_patient_id_fkey" FOREIGN KEY ("tenant_id", "patient_id") REFERENCES "patients"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_allergy_assessments" ADD CONSTRAINT "patient_allergy_assessments_tenant_id_no_known_allergies_b_fkey" FOREIGN KEY ("tenant_id", "no_known_allergies_by_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_conditions" ADD CONSTRAINT "patient_conditions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_conditions" ADD CONSTRAINT "patient_conditions_tenant_id_patient_id_fkey" FOREIGN KEY ("tenant_id", "patient_id") REFERENCES "patients"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_conditions" ADD CONSTRAINT "patient_conditions_tenant_id_created_by_membership_id_fkey" FOREIGN KEY ("tenant_id", "created_by_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_conditions" ADD CONSTRAINT "patient_conditions_tenant_id_updated_by_membership_id_fkey" FOREIGN KEY ("tenant_id", "updated_by_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_medications" ADD CONSTRAINT "patient_medications_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_medications" ADD CONSTRAINT "patient_medications_tenant_id_patient_id_fkey" FOREIGN KEY ("tenant_id", "patient_id") REFERENCES "patients"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_medications" ADD CONSTRAINT "patient_medications_tenant_id_created_by_membership_id_fkey" FOREIGN KEY ("tenant_id", "created_by_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_medications" ADD CONSTRAINT "patient_medications_tenant_id_updated_by_membership_id_fkey" FOREIGN KEY ("tenant_id", "updated_by_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_history_entries" ADD CONSTRAINT "patient_history_entries_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_history_entries" ADD CONSTRAINT "patient_history_entries_tenant_id_patient_id_fkey" FOREIGN KEY ("tenant_id", "patient_id") REFERENCES "patients"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_history_entries" ADD CONSTRAINT "patient_history_entries_tenant_id_created_by_membership_id_fkey" FOREIGN KEY ("tenant_id", "created_by_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_history_entries" ADD CONSTRAINT "patient_history_entries_tenant_id_updated_by_membership_id_fkey" FOREIGN KEY ("tenant_id", "updated_by_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Checks (plans/04-clinical-history §4). Clinical dates are partial: YYYY,
-- YYYY-MM or YYYY-MM-DD from 1900; the DTO also refuses impossible days and
-- the future. A status reason is present exactly when the status needs one.
ALTER TABLE "patient_allergies" ADD CONSTRAINT "patient_allergies_text_check" CHECK (
    length(btrim("substance")) > 0 AND length(btrim("reaction")) > 0 AND length(btrim("notes")) > 0
  ),
  ADD CONSTRAINT "patient_allergies_onset_check" CHECK ("onset" ~ '^(19|20)[0-9]{2}(-(0[1-9]|1[0-2])(-(0[1-9]|[12][0-9]|3[01]))?)?$'),
  ADD CONSTRAINT "patient_allergies_status_reason_check" CHECK (
    ("status" IN ('inactive', 'entered_in_error')) = ("status_reason" IS NOT NULL)
    AND length(btrim("status_reason")) > 0
  ),
  ADD CONSTRAINT "patient_allergies_version_check" CHECK ("version" >= 1);

ALTER TABLE "patient_allergy_assessments" ADD CONSTRAINT "patient_allergy_assessments_confirmed_check" CHECK (
    ("no_known_allergies_at" IS NULL) = ("no_known_allergies_by_membership_id" IS NULL)
  );

ALTER TABLE "patient_conditions" ADD CONSTRAINT "patient_conditions_text_check" CHECK (
    length(btrim("description")) > 0 AND length(btrim("notes")) > 0
  ),
  -- The ICD-10-CM shapes, as on diagnoses (ADR-0019).
  ADD CONSTRAINT "patient_conditions_icd10_code_check" CHECK ("icd10_code" ~ '^[A-Z]([0-9][0-9A-Z]|[A-Z][0-9])(\.[0-9A-Z]{1,4})?$'),
  ADD CONSTRAINT "patient_conditions_dates_check" CHECK ("onset" ~ '^(19|20)[0-9]{2}(-(0[1-9]|1[0-2])(-(0[1-9]|[12][0-9]|3[01]))?)?$' AND "resolved_on" ~ '^(19|20)[0-9]{2}(-(0[1-9]|1[0-2])(-(0[1-9]|[12][0-9]|3[01]))?)?$'),
  ADD CONSTRAINT "patient_conditions_resolved_on_check" CHECK ("resolved_on" IS NULL OR "status" = 'resolved'),
  ADD CONSTRAINT "patient_conditions_status_reason_check" CHECK (
    ("status" = 'entered_in_error') = ("status_reason" IS NOT NULL)
    AND length(btrim("status_reason")) > 0
  ),
  ADD CONSTRAINT "patient_conditions_version_check" CHECK ("version" >= 1);

ALTER TABLE "patient_medications" ADD CONSTRAINT "patient_medications_text_check" CHECK (
    length(btrim("generic_name")) > 0 AND length(btrim("brand_name")) > 0 AND length(btrim("strength")) > 0
    AND length(btrim("instructions")) > 0 AND length(btrim("notes")) > 0
  ),
  ADD CONSTRAINT "patient_medications_dates_check" CHECK ("started_on" ~ '^(19|20)[0-9]{2}(-(0[1-9]|1[0-2])(-(0[1-9]|[12][0-9]|3[01]))?)?$' AND "stopped_on" ~ '^(19|20)[0-9]{2}(-(0[1-9]|1[0-2])(-(0[1-9]|[12][0-9]|3[01]))?)?$'),
  ADD CONSTRAINT "patient_medications_stopped_on_check" CHECK ("stopped_on" IS NULL OR "status" = 'stopped'),
  ADD CONSTRAINT "patient_medications_status_reason_check" CHECK (
    ("status" = 'entered_in_error') = ("status_reason" IS NOT NULL)
    AND length(btrim("status_reason")) > 0
  ),
  ADD CONSTRAINT "patient_medications_version_check" CHECK ("version" >= 1);

ALTER TABLE "patient_history_entries" ADD CONSTRAINT "patient_history_entries_text_check" CHECK (
    length(btrim("description")) > 0 AND length(btrim("relative")) > 0 AND length(btrim("notes")) > 0
  ),
  ADD CONSTRAINT "patient_history_entries_relative_check" CHECK ("relative" IS NULL OR "category" = 'family'),
  ADD CONSTRAINT "patient_history_entries_occurred_on_check" CHECK ("occurred_on" ~ '^(19|20)[0-9]{2}(-(0[1-9]|1[0-2])(-(0[1-9]|[12][0-9]|3[01]))?)?$'),
  ADD CONSTRAINT "patient_history_entries_status_reason_check" CHECK (
    ("status" = 'entered_in_error') = ("status_reason" IS NOT NULL)
    AND length(btrim("status_reason")) > 0
  ),
  ADD CONSTRAINT "patient_history_entries_version_check" CHECK ("version" >= 1);

-- One active allergy per substance and one active condition per description,
-- ignoring case. A violation arrives as P2002 (409 CONFLICT_UNIQUE).
CREATE UNIQUE INDEX "patient_allergies_one_active_substance" ON "patient_allergies"("tenant_id", "patient_id", lower("substance"))
  WHERE "status" = 'active';
CREATE UNIQUE INDEX "patient_conditions_one_active_description" ON "patient_conditions"("tenant_id", "patient_id", lower("description"))
  WHERE "status" = 'active';

-- Entries are never edited or deleted (ADR-0020): the runtime role changes
-- only the lifecycle columns, so clinical content cannot be rewritten.
REVOKE UPDATE, DELETE, TRUNCATE ON "patient_allergies", "patient_conditions", "patient_medications", "patient_history_entries" FROM doctayo_app;
GRANT UPDATE ("status", "status_reason", "version", "updated_by_membership_id", "updated_at") ON "patient_allergies" TO doctayo_app;
GRANT UPDATE ("status", "status_reason", "resolved_on", "version", "updated_by_membership_id", "updated_at") ON "patient_conditions" TO doctayo_app;
GRANT UPDATE ("status", "status_reason", "stopped_on", "version", "updated_by_membership_id", "updated_at") ON "patient_medications" TO doctayo_app;
GRANT UPDATE ("status", "status_reason", "version", "updated_by_membership_id", "updated_at") ON "patient_history_entries" TO doctayo_app;
REVOKE DELETE, TRUNCATE ON "patient_allergy_assessments" FROM doctayo_app;

-- Move the old free-text allergy field (plans/04-clinical-history §8, H3):
-- one active entry per patient with text, kept as typed, for a doctor to
-- review (the text may even mean "none"). No audit entry is written.
INSERT INTO "patient_allergies" ("id", "tenant_id", "patient_id", "substance", "category", "severity", "status", "notes",
    "created_by_membership_id", "updated_by_membership_id", "created_at", "updated_at")
SELECT gen_random_uuid(), "tenant_id", "id", btrim("allergies"), 'other', 'unknown', 'active',
    'Moved from the patient record; not yet reviewed by a clinician',
    "updated_by_membership_id", "updated_by_membership_id", now(), now()
FROM "patients"
WHERE "allergies" IS NOT NULL AND btrim("allergies") <> '';

ALTER TABLE "patients" DROP COLUMN "allergies";

-- H2: the clinical summary reuses the encounter permissions; their wording now
-- covers it (src/modules/access-control/catalog.ts is the source).
UPDATE "permissions" SET "description" = 'Start consultations, record complaints and vital signs, and record the allergies, medications and history a patient reports'
  WHERE "key" = 'encounters.intake';
UPDATE "permissions" SET "description" = 'Write consultation notes, diagnoses and prescriptions, record conditions, and take entries off the clinical summary'
  WHERE "key" = 'encounters.document';
