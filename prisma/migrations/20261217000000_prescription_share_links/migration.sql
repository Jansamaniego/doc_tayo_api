-- CreateTable
-- Links that open an issued prescription without signing in (sub-phase 5.5d-3).
CREATE TABLE "prescription_share_links" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "prescription_id" UUID NOT NULL,
    "created_by_membership_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "revoked_by_membership_id" UUID,

    CONSTRAINT "prescription_share_links_pkey" PRIMARY KEY ("id"),
    -- A link always ends (plans/04-prescription-sharing S10).
    CONSTRAINT "prescription_share_links_expiry_check" CHECK ("expires_at" > "created_at"),
    -- Revoked with a time and by whom, or not revoked at all.
    CONSTRAINT "prescription_share_links_revoked_check" CHECK (
      ("revoked_at" IS NULL) = ("revoked_by_membership_id" IS NULL)
    )
);

-- CreateIndex
CREATE INDEX "prescription_share_links_tenant_id_prescription_id_idx" ON "prescription_share_links"("tenant_id", "prescription_id");

-- CreateIndex
CREATE UNIQUE INDEX "prescription_share_links_tenant_id_id_key" ON "prescription_share_links"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "prescription_share_links" ADD CONSTRAINT "prescription_share_links_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_share_links" ADD CONSTRAINT "prescription_share_links_tenant_id_prescription_id_fkey" FOREIGN KEY ("tenant_id", "prescription_id") REFERENCES "prescriptions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_share_links" ADD CONSTRAINT "prescription_share_links_tenant_id_created_by_membership_i_fkey" FOREIGN KEY ("tenant_id", "created_by_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_share_links" ADD CONSTRAINT "prescription_share_links_tenant_id_revoked_by_membership_i_fkey" FOREIGN KEY ("tenant_id", "revoked_by_membership_id") REFERENCES "tenant_memberships"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- At most one link per prescription is not revoked (S13); an expired one is
-- revoked before a new one is made.
CREATE UNIQUE INDEX "prescription_share_links_one_active" ON "prescription_share_links"("tenant_id", "prescription_id")
  WHERE "revoked_at" IS NULL;

-- A link's id is what its URL is derived from: the runtime role adds links and
-- may revoke one, but never changes where a link points, extends it or deletes
-- it, so a revoked URL can never open again.
REVOKE UPDATE, DELETE, TRUNCATE ON "prescription_share_links" FROM doctayo_app;
GRANT UPDATE ("revoked_at", "revoked_by_membership_id") ON "prescription_share_links" TO doctayo_app;
