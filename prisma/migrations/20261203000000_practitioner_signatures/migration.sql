-- AlterTable
-- The signature placed on an issued prescription (5.5c); only once issued.
ALTER TABLE "prescriptions" ADD COLUMN     "signature_id" UUID,
ADD CONSTRAINT "prescriptions_signature_issued_check" CHECK ("signature_id" IS NULL OR "issued_at" IS NOT NULL);

-- CreateTable
CREATE TABLE "practitioner_signatures" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "practitioner_profile_id" UUID NOT NULL,
    "image" BYTEA NOT NULL,
    "content_type" TEXT NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "width_px" INTEGER NOT NULL,
    "height_px" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "uploaded_by_membership_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retired_at" TIMESTAMPTZ(6),
    "retired_by_membership_id" UUID,

    CONSTRAINT "practitioner_signatures_pkey" PRIMARY KEY ("id"),
    -- What the upload accepts (plans/04-prescriptions §4, P2); the service checks the same.
    CONSTRAINT "practitioner_signatures_image_check" CHECK (
      "content_type" = 'image/png'
      AND "byte_size" BETWEEN 1 AND 204800 AND "byte_size" = octet_length("image")
      AND "width_px" BETWEEN 100 AND 2000 AND "height_px" BETWEEN 30 AND 1000
    ),
    -- Retired with a time and by whom, or not retired at all.
    CONSTRAINT "practitioner_signatures_retired_check" CHECK (
      ("retired_at" IS NULL) = ("retired_by_membership_id" IS NULL)
    )
);

-- CreateIndex
CREATE INDEX "practitioner_signatures_tenant_id_practitioner_profile_id_idx" ON "practitioner_signatures"("tenant_id", "practitioner_profile_id");

-- CreateIndex
CREATE UNIQUE INDEX "practitioner_signatures_tenant_id_id_key" ON "practitioner_signatures"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_tenant_id_signature_id_fkey" FOREIGN KEY ("tenant_id", "signature_id") REFERENCES "practitioner_signatures"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "practitioner_signatures" ADD CONSTRAINT "practitioner_signatures_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "practitioner_signatures" ADD CONSTRAINT "practitioner_signatures_tenant_id_practitioner_profile_id_fkey" FOREIGN KEY ("tenant_id", "practitioner_profile_id") REFERENCES "practitioner_profiles"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "practitioner_signatures" ADD CONSTRAINT "practitioner_signatures_tenant_id_uploaded_by_membership_i_fkey" FOREIGN KEY ("tenant_id", "uploaded_by_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "practitioner_signatures" ADD CONSTRAINT "practitioner_signatures_tenant_id_retired_by_membership_id_fkey" FOREIGN KEY ("tenant_id", "retired_by_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- At most one active signature per practitioner profile.
CREATE UNIQUE INDEX "practitioner_signatures_one_active" ON "practitioner_signatures"("tenant_id", "practitioner_profile_id")
  WHERE "retired_at" IS NULL;

-- A signature is the most forgeable thing the system stores (ADR-0018): the
-- runtime role adds rows and may retire one, but never changes an image or
-- deletes a row, because issued prescriptions point at old signatures.
REVOKE UPDATE, DELETE, TRUNCATE ON "practitioner_signatures" FROM doctayo_app;
GRANT UPDATE ("retired_at", "retired_by_membership_id") ON "practitioner_signatures" TO doctayo_app;
