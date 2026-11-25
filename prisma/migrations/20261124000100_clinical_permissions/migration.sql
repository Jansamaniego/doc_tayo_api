-- Phase 5.0: the thirteen clinical permissions (plans/04-core-clinic-apis.md §5).
-- Source of truth: src/modules/access-control/catalog.ts (a test compares them).
-- Safe to run twice: every statement is ON CONFLICT DO NOTHING.

INSERT INTO "permissions" ("id", "key", "description") VALUES
  (gen_random_uuid(), 'patients.read', 'View and search patients'),
  (gen_random_uuid(), 'patients.manage', 'Register, edit and archive patients'),
  (gen_random_uuid(), 'directory.read', 'View the staff directory and doctor availability'),
  (gen_random_uuid(), 'practitioners.manage', 'Manage doctor profiles and schedules'),
  (gen_random_uuid(), 'services.read', 'View the services catalog'),
  (gen_random_uuid(), 'services.manage', 'Create and edit services'),
  (gen_random_uuid(), 'appointments.read', 'View appointments'),
  (gen_random_uuid(), 'appointments.manage', 'Book, move, cancel and check in appointments'),
  (gen_random_uuid(), 'encounters.read', 'Read consultations and medical records'),
  (gen_random_uuid(), 'encounters.intake', 'Start consultations and record complaints and vital signs'),
  (gen_random_uuid(), 'encounters.document', 'Write consultation notes, diagnoses and prescriptions'),
  (gen_random_uuid(), 'encounters.sign', 'Sign, amend and void consultations'),
  (gen_random_uuid(), 'reference.read', 'Look up reference data such as ICD-10 codes')
ON CONFLICT ("key") DO NOTHING;

-- Grants for the system roles of EXISTING clinics (new clinics get them from the
-- role templates when they are created). Medical-record permissions
-- (encounters.*) go to clinical roles only: owners, clinic admins and
-- receptionists never read medical records unless they also hold a clinical
-- role (plans/04 D2). Custom roles (is_system = false) are left alone.
INSERT INTO "role_permissions" ("id", "tenant_id", "role_id", "permission_id")
SELECT gen_random_uuid(), r."tenant_id", r."id", p."id"
FROM (VALUES
  ('owner', 'patients.read'), ('owner', 'patients.manage'), ('owner', 'directory.read'),
  ('owner', 'practitioners.manage'), ('owner', 'services.read'), ('owner', 'services.manage'),
  ('owner', 'appointments.read'), ('owner', 'appointments.manage'), ('owner', 'reference.read'),

  ('clinic_admin', 'patients.read'), ('clinic_admin', 'patients.manage'), ('clinic_admin', 'directory.read'),
  ('clinic_admin', 'practitioners.manage'), ('clinic_admin', 'services.read'), ('clinic_admin', 'services.manage'),
  ('clinic_admin', 'appointments.read'), ('clinic_admin', 'appointments.manage'), ('clinic_admin', 'reference.read'),

  ('doctor', 'patients.read'), ('doctor', 'patients.manage'), ('doctor', 'directory.read'),
  ('doctor', 'services.read'), ('doctor', 'appointments.read'), ('doctor', 'appointments.manage'),
  ('doctor', 'encounters.read'), ('doctor', 'encounters.intake'), ('doctor', 'encounters.document'),
  ('doctor', 'encounters.sign'), ('doctor', 'reference.read'),

  ('nurse', 'patients.read'), ('nurse', 'patients.manage'), ('nurse', 'directory.read'),
  ('nurse', 'services.read'), ('nurse', 'appointments.read'), ('nurse', 'appointments.manage'),
  ('nurse', 'encounters.read'), ('nurse', 'encounters.intake'), ('nurse', 'reference.read'),

  ('receptionist', 'patients.read'), ('receptionist', 'patients.manage'), ('receptionist', 'directory.read'),
  ('receptionist', 'services.read'), ('receptionist', 'appointments.read'), ('receptionist', 'appointments.manage'),
  ('receptionist', 'reference.read')
) AS grants ("role_key", "permission_key")
JOIN "roles" r ON r."key" = grants."role_key" AND r."is_system" = true
JOIN "permissions" p ON p."key" = grants."permission_key"
ON CONFLICT DO NOTHING;
