-- Phase 5, sub-phase 5.2: practitioner profiles and weekly schedules
-- (plans/04-core-clinic-apis.md §4.1, §6.2).

CREATE TABLE "practitioner_profiles" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "display_name" TEXT NOT NULL,
    "specialization" TEXT,
    "prc_license_number" TEXT,
    "ptr_number" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "practitioner_profiles_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "practitioner_profiles_display_name_check" CHECK (length(btrim("display_name")) > 0)
);

CREATE UNIQUE INDEX "practitioner_profiles_tenant_id_id_key" ON "practitioner_profiles"("tenant_id", "id");
-- One profile per member.
CREATE UNIQUE INDEX "practitioner_profiles_tenant_id_membership_id_key" ON "practitioner_profiles"("tenant_id", "membership_id");

CREATE TABLE "practitioner_schedules" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "practitioner_profile_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "weekday" INTEGER NOT NULL,
    "start_minute" INTEGER NOT NULL,
    "end_minute" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "practitioner_schedules_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "practitioner_schedules_weekday_check" CHECK ("weekday" BETWEEN 1 AND 7),
    CONSTRAINT "practitioner_schedules_minutes_check" CHECK ("start_minute" >= 0 AND "end_minute" <= 1440 AND "start_minute" < "end_minute")
);

CREATE UNIQUE INDEX "practitioner_schedules_tenant_id_id_key" ON "practitioner_schedules"("tenant_id", "id");
CREATE INDEX "practitioner_schedules_tenant_id_practitioner_profile_id_idx" ON "practitioner_schedules"("tenant_id", "practitioner_profile_id");
CREATE INDEX "practitioner_schedules_tenant_id_branch_id_idx" ON "practitioner_schedules"("tenant_id", "branch_id");

-- Nobody is in two places at once: blocks of one practitioner on one weekday
-- never overlap, whatever the branch. Back-to-back is allowed (half-open ranges).
ALTER TABLE "practitioner_schedules" ADD CONSTRAINT "practitioner_schedules_no_overlap"
  EXCLUDE USING gist (
    "tenant_id" WITH =,
    "practitioner_profile_id" WITH =,
    "weekday" WITH =,
    int4range("start_minute", "end_minute", '[)') WITH &&
  );

ALTER TABLE "practitioner_profiles" ADD CONSTRAINT "practitioner_profiles_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "practitioner_profiles" ADD CONSTRAINT "practitioner_profiles_tenant_id_membership_id_fkey" FOREIGN KEY ("tenant_id", "membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "practitioner_schedules" ADD CONSTRAINT "practitioner_schedules_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "practitioner_schedules" ADD CONSTRAINT "practitioner_schedules_tenant_id_practitioner_profile_id_fkey" FOREIGN KEY ("tenant_id", "practitioner_profile_id") REFERENCES "practitioner_profiles"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "practitioner_schedules" ADD CONSTRAINT "practitioner_schedules_tenant_id_branch_id_fkey" FOREIGN KEY ("tenant_id", "branch_id") REFERENCES "branches"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Profiles are deactivated, never deleted (schedule blocks are replaced, so they stay deletable).
REVOKE DELETE ON "practitioner_profiles" FROM doctayo_app;
