-- CreateTable
CREATE TABLE "prescriptions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "encounter_id" UUID NOT NULL,
    "notes" TEXT,
    "created_by_membership_id" UUID NOT NULL,
    "updated_by_membership_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "prescription_number" TEXT,
    "issued_at" TIMESTAMPTZ(6),
    "prescriber_name" TEXT,
    "prescriber_specialization" TEXT,
    "prescriber_prc_license_number" TEXT,
    "prescriber_ptr_number" TEXT,
    "clinic_name" TEXT,
    "branch_name" TEXT,
    "branch_address" TEXT,
    "clinic_contact_phone" TEXT,
    "clinic_contact_email" TEXT,
    "patient_full_name" TEXT,
    "patient_sex" "patient_sex",
    "patient_birth_date" DATE,
    "patient_age_years" INTEGER,
    "patient_address" TEXT,

    CONSTRAINT "prescriptions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "prescriptions_notes_check" CHECK (
      length(btrim("notes")) > 0 AND char_length("notes") <= 1000
    ),
    -- The snapshot is written once, whole, when the consultation is signed
    -- (plans/04-prescriptions §4): its required columns are all null (draft) or
    -- all filled (issued).
    CONSTRAINT "prescriptions_snapshot_check" CHECK (
      num_nulls("prescription_number", "issued_at", "prescriber_name",
                "prescriber_prc_license_number", "clinic_name", "branch_name",
                "patient_full_name") IN (0, 7)
    ),
    CONSTRAINT "prescriptions_patient_age_check" CHECK ("patient_age_years" >= 0)
);

-- CreateTable
CREATE TABLE "prescription_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "prescription_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "generic_name" TEXT NOT NULL,
    "brand_name" TEXT,
    "strength" TEXT,
    "dosage_form" TEXT,
    "quantity" TEXT,
    "instructions" TEXT NOT NULL,
    "duration" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "prescription_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "prescription_items_position_check" CHECK ("position" BETWEEN 1 AND 30),
    -- Generic name and directions are required (Generics Act); the DTO checks the same lengths.
    CONSTRAINT "prescription_items_required_check" CHECK (
      length(btrim("generic_name")) > 0 AND length(btrim("instructions")) > 0
    ),
    CONSTRAINT "prescription_items_length_check" CHECK (
      char_length("generic_name") <= 200 AND char_length("brand_name") <= 200
      AND char_length("strength") <= 50 AND char_length("dosage_form") <= 50
      AND char_length("quantity") <= 50 AND char_length("instructions") <= 500
      AND char_length("duration") <= 100
    )
);

-- CreateIndex
CREATE UNIQUE INDEX "prescriptions_tenant_id_id_key" ON "prescriptions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "prescriptions_tenant_id_encounter_id_key" ON "prescriptions"("tenant_id", "encounter_id");

-- CreateIndex
CREATE UNIQUE INDEX "prescriptions_tenant_id_prescription_number_key" ON "prescriptions"("tenant_id", "prescription_number");

-- CreateIndex
CREATE UNIQUE INDEX "prescription_items_tenant_id_id_key" ON "prescription_items"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "prescription_items_tenant_id_prescription_id_position_key" ON "prescription_items"("tenant_id", "prescription_id", "position");

-- AddForeignKey
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_tenant_id_encounter_id_fkey" FOREIGN KEY ("tenant_id", "encounter_id") REFERENCES "encounters"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_tenant_id_created_by_membership_id_fkey" FOREIGN KEY ("tenant_id", "created_by_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_tenant_id_updated_by_membership_id_fkey" FOREIGN KEY ("tenant_id", "updated_by_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_items" ADD CONSTRAINT "prescription_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_items" ADD CONSTRAINT "prescription_items_tenant_id_prescription_id_fkey" FOREIGN KEY ("tenant_id", "prescription_id") REFERENCES "prescriptions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Immutability backstop, as for vital signs and diagnoses (plans/04 §7.7, D3;
-- ADR-0015). Signing writes the snapshot while the encounter is still a draft,
-- so the trigger allows it; after that nothing changes.
CREATE TRIGGER "prescriptions_draft_only" BEFORE INSERT OR UPDATE OR DELETE ON "prescriptions"
  FOR EACH ROW EXECUTE FUNCTION "encounter_must_be_draft"();

-- Items reach their encounter through the prescription. A prescription that
-- does not exist (in this clinic) is left to the foreign key; `FOR SHARE` makes
-- an item write wait for a signature in progress.
CREATE FUNCTION "prescription_must_be_draft"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  "encounter_status_now" "encounter_status";
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    SELECT "encounters"."status" INTO "encounter_status_now"
      FROM "prescriptions"
      JOIN "encounters" ON "encounters"."tenant_id" = "prescriptions"."tenant_id"
                       AND "encounters"."id" = "prescriptions"."encounter_id"
      WHERE "prescriptions"."tenant_id" = OLD."tenant_id" AND "prescriptions"."id" = OLD."prescription_id"
      FOR SHARE OF "encounters";
    IF FOUND AND "encounter_status_now" <> 'draft' THEN
      RAISE EXCEPTION 'encounter is not a draft' USING HINT = 'RECORD_FINALIZED';
    END IF;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT "encounters"."status" INTO "encounter_status_now"
      FROM "prescriptions"
      JOIN "encounters" ON "encounters"."tenant_id" = "prescriptions"."tenant_id"
                       AND "encounters"."id" = "prescriptions"."encounter_id"
      WHERE "prescriptions"."tenant_id" = NEW."tenant_id" AND "prescriptions"."id" = NEW."prescription_id"
      FOR SHARE OF "encounters";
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

CREATE TRIGGER "prescription_items_draft_only" BEFORE INSERT OR UPDATE OR DELETE ON "prescription_items"
  FOR EACH ROW EXECUTE FUNCTION "prescription_must_be_draft"();
