-- CreateEnum
CREATE TYPE "prescription_paper_size" AS ENUM ('half_letter', 'a5', 'letter', 'a4');

-- AlterTable: the branch's own phone, printed on prescriptions instead of the
-- clinic's when set (plans/04-prescriptions P6). E.164, like the clinic's.
ALTER TABLE "branches" ADD COLUMN     "contact_phone" TEXT,
ADD CONSTRAINT "branches_contact_phone_check" CHECK ("contact_phone" ~ '^\+[1-9][0-9]{6,14}$');

-- AlterTable
ALTER TABLE "prescriptions" ADD COLUMN     "clinic_hours_lines" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "paper_size" "prescription_paper_size",
ADD COLUMN     "prescriber_footer_note" TEXT,
ADD COLUMN     "prescriber_header_lines" TEXT[] DEFAULT ARRAY[]::TEXT[],
-- The template part of the snapshot (5.5b). Prescriptions issued in 5.5a get
-- the empty defaults; the print document prints them on half-letter paper.
ADD CONSTRAINT "prescriptions_template_lines_check" CHECK (
  cardinality("prescriber_header_lines") <= 3 AND char_length("prescriber_footer_note") <= 300
);

-- CreateTable
CREATE TABLE "prescription_templates" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "practitioner_profile_id" UUID NOT NULL,
    "header_lines" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "footer_note" TEXT,
    "show_clinic_hours" BOOLEAN NOT NULL DEFAULT false,
    "embed_signature" BOOLEAN NOT NULL DEFAULT true,
    "paper_size" "prescription_paper_size" NOT NULL DEFAULT 'half_letter',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by_membership_id" UUID NOT NULL,
    "updated_by_membership_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "prescription_templates_pkey" PRIMARY KEY ("id"),
    -- Each line is 1-120 characters (checked by the DTO; PostgreSQL checks cannot loop over an array).
    CONSTRAINT "prescription_templates_header_lines_check" CHECK (cardinality("header_lines") <= 3),
    CONSTRAINT "prescription_templates_footer_note_check" CHECK (
      length(btrim("footer_note")) > 0 AND char_length("footer_note") <= 300
    ),
    CONSTRAINT "prescription_templates_version_check" CHECK ("version" >= 1)
);

-- CreateIndex
CREATE UNIQUE INDEX "prescription_templates_tenant_id_id_key" ON "prescription_templates"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "prescription_templates_tenant_id_practitioner_profile_id_key" ON "prescription_templates"("tenant_id", "practitioner_profile_id");

-- AddForeignKey
ALTER TABLE "prescription_templates" ADD CONSTRAINT "prescription_templates_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_templates" ADD CONSTRAINT "prescription_templates_tenant_id_practitioner_profile_id_fkey" FOREIGN KEY ("tenant_id", "practitioner_profile_id") REFERENCES "practitioner_profiles"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_templates" ADD CONSTRAINT "prescription_templates_tenant_id_created_by_membership_id_fkey" FOREIGN KEY ("tenant_id", "created_by_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_templates" ADD CONSTRAINT "prescription_templates_tenant_id_updated_by_membership_id_fkey" FOREIGN KEY ("tenant_id", "updated_by_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Templates are edited, never deleted.
REVOKE DELETE ON "prescription_templates" FROM doctayo_app;
