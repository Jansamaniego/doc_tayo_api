-- Phase 5, sub-phase 5.2: the services catalog (plans/04-services-catalog.md §4).

CREATE TABLE "services" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    -- ICU collation: names sort ignoring case whatever the server's locale.
    "name" TEXT COLLATE "und-x-icu" NOT NULL,
    "description" TEXT,
    "default_duration_minutes" INTEGER NOT NULL,
    "price" DECIMAL(12,2),
    "currency" TEXT NOT NULL DEFAULT 'PHP',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "services_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "services_name_check" CHECK (length(btrim("name")) > 0),
    CONSTRAINT "services_duration_check" CHECK ("default_duration_minutes" BETWEEN 5 AND 480),
    CONSTRAINT "services_price_check" CHECK ("price" >= 0),
    CONSTRAINT "services_currency_check" CHECK ("currency" = 'PHP')
);

CREATE UNIQUE INDEX "services_tenant_id_id_key" ON "services"("tenant_id", "id");
-- Names are unique per clinic regardless of case: "Consultation" and "consultation" are one service.
CREATE UNIQUE INDEX "services_tenant_id_lower_name_key" ON "services"("tenant_id", lower("name"));

ALTER TABLE "services" ADD CONSTRAINT "services_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Services are deactivated, never deleted.
REVOKE DELETE ON "services" FROM doctayo_app;

-- Existing clinics get the same default service as new ones; running it again inserts nothing.
INSERT INTO "services" ("id", "tenant_id", "name", "default_duration_minutes")
SELECT gen_random_uuid(), t."id", 'General consultation', 30 FROM "tenants" t
WHERE NOT EXISTS (SELECT 1 FROM "services" s WHERE s."tenant_id" = t."id" AND lower(s."name") = 'general consultation');
