-- Phase 5, sub-phase 5.3: appointments (plans/04-appointments.md §4).
-- CreateEnum
CREATE TYPE "appointment_kind" AS ENUM ('scheduled', 'walk_in');

-- CreateEnum
CREATE TYPE "appointment_status" AS ENUM ('scheduled', 'checked_in', 'completed', 'cancelled', 'no_show');

-- CreateTable
CREATE TABLE "appointments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "practitioner_membership_id" UUID NOT NULL,
    "service_id" UUID,
    "kind" "appointment_kind" NOT NULL,
    "status" "appointment_status" NOT NULL DEFAULT 'scheduled',
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "reason" TEXT,
    "checked_in_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by_membership_id" UUID NOT NULL,
    "updated_by_membership_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "appointments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "appointments_times_check" CHECK ("starts_at" < "ends_at" AND "ends_at" - "starts_at" <= interval '8 hours'),
    CONSTRAINT "appointments_reason_check" CHECK (length(btrim("reason")) > 0),
    -- A walk-in is already here; it is never merely scheduled.
    CONSTRAINT "appointments_walk_in_status_check" CHECK ("kind" <> 'walk_in' OR "status" <> 'scheduled'),
    CONSTRAINT "appointments_check_in_check" CHECK ("status" <> 'checked_in' OR "checked_in_at" IS NOT NULL),
    -- Cancelled with a time and a reason, or not cancelled at all.
    CONSTRAINT "appointments_cancellation_check" CHECK (
      ("status" = 'cancelled') = ("cancelled_at" IS NOT NULL)
      AND ("status" = 'cancelled') = ("cancel_reason" IS NOT NULL)
    ),
    CONSTRAINT "appointments_cancel_reason_check" CHECK (length(btrim("cancel_reason")) > 0),
    CONSTRAINT "appointments_version_check" CHECK ("version" >= 1)
);

-- CreateIndex
CREATE INDEX "appointments_tenant_id_branch_id_starts_at_idx" ON "appointments"("tenant_id", "branch_id", "starts_at");

-- CreateIndex
CREATE INDEX "appointments_tenant_id_practitioner_membership_id_starts_at_idx" ON "appointments"("tenant_id", "practitioner_membership_id", "starts_at");

-- CreateIndex
CREATE INDEX "appointments_tenant_id_patient_id_starts_at_idx" ON "appointments"("tenant_id", "patient_id", "starts_at");

-- CreateIndex
CREATE UNIQUE INDEX "appointments_tenant_id_id_key" ON "appointments"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_tenant_id_branch_id_fkey" FOREIGN KEY ("tenant_id", "branch_id") REFERENCES "branches"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_tenant_id_patient_id_fkey" FOREIGN KEY ("tenant_id", "patient_id") REFERENCES "patients"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_tenant_id_practitioner_membership_id_fkey" FOREIGN KEY ("tenant_id", "practitioner_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_tenant_id_service_id_fkey" FOREIGN KEY ("tenant_id", "service_id") REFERENCES "services"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_tenant_id_created_by_membership_id_fkey" FOREIGN KEY ("tenant_id", "created_by_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_tenant_id_updated_by_membership_id_fkey" FOREIGN KEY ("tenant_id", "updated_by_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- No double booking (plans/04 §7.4). Back-to-back is allowed (half-open ranges);
-- walk-ins never take a slot; cancelling or a no-show frees the slot at once.
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_no_overlap"
  EXCLUDE USING gist (
    "tenant_id" WITH =,
    "practitioner_membership_id" WITH =,
    tstzrange("starts_at", "ends_at", '[)') WITH &&
  ) WHERE ("kind" = 'scheduled' AND "status" IN ('scheduled', 'checked_in'));

-- Appointments are cancelled, never deleted.
REVOKE DELETE ON "appointments" FROM doctayo_app;
