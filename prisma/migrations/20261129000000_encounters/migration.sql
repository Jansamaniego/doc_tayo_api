-- Phase 5, sub-phase 5.4: encounters (plans/04-encounters.md §4).
-- CreateEnum
CREATE TYPE "encounter_status" AS ENUM ('draft', 'finalized', 'voided');

-- CreateTable
CREATE TABLE "encounters" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "practitioner_membership_id" UUID NOT NULL,
    "appointment_id" UUID,
    "status" "encounter_status" NOT NULL DEFAULT 'draft',
    "chief_complaint" TEXT,
    "subjective" TEXT,
    "objective" TEXT,
    "assessment" TEXT,
    "plan" TEXT,
    "started_at" TIMESTAMPTZ(6) NOT NULL,
    "finalized_at" TIMESTAMPTZ(6),
    "finalized_by_membership_id" UUID,
    "voided_at" TIMESTAMPTZ(6),
    "void_reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by_membership_id" UUID NOT NULL,
    "updated_by_membership_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "encounters_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "encounters_chief_complaint_check" CHECK (length(btrim("chief_complaint")) > 0),
    CONSTRAINT "encounters_notes_length_check" CHECK (
      char_length("subjective") <= 20000 AND char_length("objective") <= 20000
      AND char_length("assessment") <= 20000 AND char_length("plan") <= 20000
    ),
    -- Signed with a time and a signer, or not signed at all.
    CONSTRAINT "encounters_finalized_check" CHECK (
      ("status" = 'finalized') = ("finalized_at" IS NOT NULL)
      AND ("status" = 'finalized') = ("finalized_by_membership_id" IS NOT NULL)
    ),
    -- Voided with a time and a reason, or not voided at all.
    CONSTRAINT "encounters_voided_check" CHECK (
      ("status" = 'voided') = ("voided_at" IS NOT NULL)
      AND ("status" = 'voided') = ("void_reason" IS NOT NULL)
    ),
    CONSTRAINT "encounters_void_reason_check" CHECK (length(btrim("void_reason")) > 0),
    CONSTRAINT "encounters_version_check" CHECK ("version" >= 1)
);

-- CreateTable
CREATE TABLE "vital_signs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "encounter_id" UUID NOT NULL,
    "measured_at" TIMESTAMPTZ(6) NOT NULL,
    "systolic_mmhg" INTEGER,
    "diastolic_mmhg" INTEGER,
    "heart_rate_bpm" INTEGER,
    "respiratory_rate" INTEGER,
    "temperature_c" DECIMAL(4,1),
    "oxygen_saturation_pct" INTEGER,
    "weight_kg" DECIMAL(5,2),
    "height_cm" DECIMAL(5,1),
    "recorded_by_membership_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vital_signs_pkey" PRIMARY KEY ("id"),
    -- Typing-error ranges (plans/04 §7.6); the DTO checks the same limits.
    CONSTRAINT "vital_signs_ranges_check" CHECK (
      "systolic_mmhg" BETWEEN 40 AND 300 AND "diastolic_mmhg" BETWEEN 20 AND 200
      AND "heart_rate_bpm" BETWEEN 20 AND 250 AND "respiratory_rate" BETWEEN 4 AND 80
      AND "temperature_c" BETWEEN 30 AND 45 AND "oxygen_saturation_pct" BETWEEN 50 AND 100
      AND "weight_kg" BETWEEN 0.3 AND 400 AND "height_cm" BETWEEN 20 AND 260
    ),
    CONSTRAINT "vital_signs_blood_pressure_check" CHECK (
      ("systolic_mmhg" IS NULL) = ("diastolic_mmhg" IS NULL)
      AND "systolic_mmhg" > "diastolic_mmhg"
    ),
    CONSTRAINT "vital_signs_any_measurement_check" CHECK (
      num_nonnulls("systolic_mmhg", "heart_rate_bpm", "respiratory_rate", "temperature_c",
                   "oxygen_saturation_pct", "weight_kg", "height_cm") > 0
    )
);

-- CreateTable
CREATE TABLE "diagnoses" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "encounter_id" UUID NOT NULL,
    "icd10_code" TEXT,
    "description" TEXT NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "created_by_membership_id" UUID NOT NULL,
    "updated_by_membership_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "diagnoses_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "diagnoses_description_check" CHECK (length(btrim("description")) > 0),
    -- ICD-10 as the WHO prints it: a letter, two digits, an optional dot and up to four more.
    CONSTRAINT "diagnoses_icd10_code_check" CHECK ("icd10_code" ~ '^[A-Z][0-9]{2}(\.[0-9A-Z]{1,4})?$')
);

-- CreateTable
CREATE TABLE "encounter_amendments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "encounter_id" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "author_membership_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "encounter_amendments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "encounter_amendments_text_check" CHECK (length(btrim("text")) > 0),
    CONSTRAINT "encounter_amendments_reason_check" CHECK (length(btrim("reason")) > 0)
);

-- CreateIndex
CREATE INDEX "encounters_tenant_id_patient_id_started_at_idx" ON "encounters"("tenant_id", "patient_id", "started_at" DESC);

-- CreateIndex
CREATE INDEX "encounters_tenant_id_practitioner_membership_id_status_star_idx" ON "encounters"("tenant_id", "practitioner_membership_id", "status", "started_at");

-- CreateIndex
CREATE UNIQUE INDEX "encounters_tenant_id_id_key" ON "encounters"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "vital_signs_tenant_id_encounter_id_measured_at_idx" ON "vital_signs"("tenant_id", "encounter_id", "measured_at");

-- CreateIndex
CREATE UNIQUE INDEX "vital_signs_tenant_id_id_key" ON "vital_signs"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "diagnoses_tenant_id_encounter_id_idx" ON "diagnoses"("tenant_id", "encounter_id");

-- CreateIndex
CREATE UNIQUE INDEX "diagnoses_tenant_id_id_key" ON "diagnoses"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "encounter_amendments_tenant_id_encounter_id_created_at_idx" ON "encounter_amendments"("tenant_id", "encounter_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "encounter_amendments_tenant_id_id_key" ON "encounter_amendments"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "encounters" ADD CONSTRAINT "encounters_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "encounters" ADD CONSTRAINT "encounters_tenant_id_patient_id_fkey" FOREIGN KEY ("tenant_id", "patient_id") REFERENCES "patients"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "encounters" ADD CONSTRAINT "encounters_tenant_id_branch_id_fkey" FOREIGN KEY ("tenant_id", "branch_id") REFERENCES "branches"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "encounters" ADD CONSTRAINT "encounters_tenant_id_practitioner_membership_id_fkey" FOREIGN KEY ("tenant_id", "practitioner_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "encounters" ADD CONSTRAINT "encounters_tenant_id_appointment_id_fkey" FOREIGN KEY ("tenant_id", "appointment_id") REFERENCES "appointments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "encounters" ADD CONSTRAINT "encounters_tenant_id_finalized_by_membership_id_fkey" FOREIGN KEY ("tenant_id", "finalized_by_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "encounters" ADD CONSTRAINT "encounters_tenant_id_created_by_membership_id_fkey" FOREIGN KEY ("tenant_id", "created_by_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "encounters" ADD CONSTRAINT "encounters_tenant_id_updated_by_membership_id_fkey" FOREIGN KEY ("tenant_id", "updated_by_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vital_signs" ADD CONSTRAINT "vital_signs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vital_signs" ADD CONSTRAINT "vital_signs_tenant_id_encounter_id_fkey" FOREIGN KEY ("tenant_id", "encounter_id") REFERENCES "encounters"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vital_signs" ADD CONSTRAINT "vital_signs_tenant_id_recorded_by_membership_id_fkey" FOREIGN KEY ("tenant_id", "recorded_by_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "diagnoses" ADD CONSTRAINT "diagnoses_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "diagnoses" ADD CONSTRAINT "diagnoses_tenant_id_encounter_id_fkey" FOREIGN KEY ("tenant_id", "encounter_id") REFERENCES "encounters"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "diagnoses" ADD CONSTRAINT "diagnoses_tenant_id_created_by_membership_id_fkey" FOREIGN KEY ("tenant_id", "created_by_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "diagnoses" ADD CONSTRAINT "diagnoses_tenant_id_updated_by_membership_id_fkey" FOREIGN KEY ("tenant_id", "updated_by_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "encounter_amendments" ADD CONSTRAINT "encounter_amendments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "encounter_amendments" ADD CONSTRAINT "encounter_amendments_tenant_id_encounter_id_fkey" FOREIGN KEY ("tenant_id", "encounter_id") REFERENCES "encounters"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "encounter_amendments" ADD CONSTRAINT "encounter_amendments_tenant_id_author_membership_id_fkey" FOREIGN KEY ("tenant_id", "author_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- One consultation per appointment; a voided one (started by mistake) frees it
-- (plans/04-encounters E4).
CREATE UNIQUE INDEX "encounters_one_per_appointment" ON "encounters"("tenant_id", "appointment_id")
  WHERE "status" <> 'voided';

-- At most one primary diagnosis per encounter.
CREATE UNIQUE INDEX "diagnoses_one_primary" ON "diagnoses"("tenant_id", "encounter_id")
  WHERE "is_primary";

-- Immutability backstop (plans/04 §7.7, D3; ADR-0015). The service refuses these
-- writes first; the triggers make sure a future bug or a raw statement cannot
-- change a signed record. The HINT carries the API error code, so the code is
-- never guessed from message text. `FOR SHARE` makes a child write wait for a
-- signature in progress instead of slipping in beside it.
CREATE FUNCTION "encounter_must_be_draft"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  "encounter_status_now" "encounter_status";
BEGIN
  -- An encounter that does not exist (in this clinic) is left to the foreign key.
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    SELECT "status" INTO "encounter_status_now" FROM "encounters"
      WHERE "tenant_id" = OLD."tenant_id" AND "id" = OLD."encounter_id" FOR SHARE;
    IF FOUND AND "encounter_status_now" <> 'draft' THEN
      RAISE EXCEPTION 'encounter is not a draft' USING HINT = 'RECORD_FINALIZED';
    END IF;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT "status" INTO "encounter_status_now" FROM "encounters"
      WHERE "tenant_id" = NEW."tenant_id" AND "id" = NEW."encounter_id" FOR SHARE;
    IF FOUND AND "encounter_status_now" <> 'draft' THEN
      RAISE EXCEPTION 'encounter is not a draft' USING HINT = 'RECORD_FINALIZED';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "vital_signs_draft_only" BEFORE INSERT OR UPDATE OR DELETE ON "vital_signs"
  FOR EACH ROW EXECUTE FUNCTION "encounter_must_be_draft"();

CREATE TRIGGER "diagnoses_draft_only" BEFORE INSERT OR UPDATE OR DELETE ON "diagnoses"
  FOR EACH ROW EXECUTE FUNCTION "encounter_must_be_draft"();

-- Signing and voiding both leave `draft`, so they are the last change an
-- encounter ever gets.
CREATE FUNCTION "encounter_frozen_after_draft"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" <> 'draft' THEN
    RAISE EXCEPTION 'encounter is not a draft' USING HINT = 'RECORD_FINALIZED';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "encounters_frozen_after_draft" BEFORE UPDATE OR DELETE ON "encounters"
  FOR EACH ROW EXECUTE FUNCTION "encounter_frozen_after_draft"();

-- A correction is added only beside a signed record.
CREATE FUNCTION "encounter_must_be_finalized"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  "encounter_status_now" "encounter_status";
BEGIN
  SELECT "status" INTO "encounter_status_now" FROM "encounters"
    WHERE "tenant_id" = NEW."tenant_id" AND "id" = NEW."encounter_id";
  IF FOUND AND "encounter_status_now" <> 'finalized' THEN
    RAISE EXCEPTION 'encounter is not finalized' USING HINT = 'CONFLICT';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "encounter_amendments_finalized_only" BEFORE INSERT ON "encounter_amendments"
  FOR EACH ROW EXECUTE FUNCTION "encounter_must_be_finalized"();

-- Encounters are voided, never deleted; amendments are never changed or removed.
REVOKE DELETE ON "encounters" FROM doctayo_app;
REVOKE UPDATE, DELETE, TRUNCATE ON "encounter_amendments" FROM doctayo_app;
