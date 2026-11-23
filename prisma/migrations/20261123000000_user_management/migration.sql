-- Phase 4: user management and authorization (plans/03-user-management-and-authorization.md §4).

-- ---------------------------------------------------------------------------
-- Email change: a verification token that carries the address being verified.
-- ---------------------------------------------------------------------------
ALTER TYPE "user_token_type" ADD VALUE 'email_change';

ALTER TABLE "user_tokens" ADD COLUMN "new_email" TEXT;

-- `new_email` is set exactly for email_change tokens. Compared as text: a new
-- enum value cannot be referenced in the transaction that adds it.
ALTER TABLE "user_tokens"
  ADD CONSTRAINT "user_tokens_new_email_check"
  CHECK (("type"::text = 'email_change') = ("new_email" IS NOT NULL));

-- ---------------------------------------------------------------------------
-- New permissions (source of truth: src/modules/access-control/catalog.ts),
-- granted to the existing owner and clinic_admin roles of every tenant.
-- ---------------------------------------------------------------------------
INSERT INTO "permissions" ("id", "key", "description") VALUES
  (gen_random_uuid(), 'members.read', 'View staff, invitations and roles'),
  (gen_random_uuid(), 'members.manage', 'Change staff roles and suspend or remove staff')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("id", "tenant_id", "role_id", "permission_id")
SELECT gen_random_uuid(), r."tenant_id", r."id", p."id"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE p."key" IN ('members.read', 'members.manage')
  AND r."key" IN ('owner', 'clinic_admin')
ON CONFLICT DO NOTHING;
