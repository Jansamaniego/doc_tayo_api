# Plan 04 — Core Clinic Management APIs (Master Plan Phase 5)

> **Parent:** [`../plan.md`](../plan.md) (source of truth). This plan implements **Phase 5 — Core Clinic Management APIs** only.
> **Status:** **Implemented (written 2026-11-24, completed 2026-12-02).** Sub-phases **5.0 (foundations, M1–M2), 5.1 (patients, M3) and 5.2 (practitioners and directory §6.2, services catalog §6.3 detailed in [`04-services-catalog.md`](04-services-catalog.md); M4) are implemented and verified**, as are **5.3 (appointments, §6.4; M5; [`04-appointments.md`](04-appointments.md))** and **5.4 (encounters, §6.5; M6; [`04-encounters.md`](04-encounters.md), decisions E1–E14 approved 2026-11-29)**; 5.5 is **in progress**: its prescription half is detailed in the child plan [`04-prescriptions.md`](04-prescriptions.md) (decisions P1–P15 approved 2026-12-01), which extends it with prescription templates and stored signatures and splits it into 5.5a, 5.5b and 5.5c; **5.5a (writing and issuing prescriptions), 5.5b (templates, branch phone, printing) and 5.5c (stored signatures) are implemented (2026-12-01)**, and so is **the ICD-10 lookup (§6.7; D8 approved 2026-12-01 with the ICD-10-CM list, ADR-0019)**, which completes 5.5; and **5.6 (completion, M8–M9) is done (2026-12-02)**: the isolation matrix now covers every route with an id, the seed is checked as a whole, and the docs and plans were reviewed. A further sub-phase **5.4a (patient clinical summary: allergies, conditions, medications, history)** was **approved and implemented on 2026-12-15**, after 5.6, as detailed in [`04-clinical-history.md`](04-clinical-history.md) (decisions H1–H7; it moved `patients.allergies` into the summary). Starting 5.0 applied the recommended option of D1, D2 (the permission split), D6, D7 and D10; the other decisions in §17 still need answers before the sub-phase that depends on them, and the body describes their recommended option. What each sub-phase actually did, and where it differs from this plan, is in §19.
> **Builds on:** [`01-multitenancy.md`](01-multitenancy.md), [`02-authentication.md`](02-authentication.md) and [`03-user-management-and-authorization.md`](03-user-management-and-authorization.md) (all implemented).

Statements marked **(verified)** were checked against the repository or the development database on 2026-11-24. Everything else is a design decision, or an assumption the M1 spike must confirm (§16).

---

## 1. Goal

Give a clinic what it needs for a normal day, and nothing it cannot keep safe:

- reception registers and finds patients quickly, even with a misspelled name, and never creates the same patient twice by tapping twice;
- reception books, moves, cancels and checks in appointments, and a doctor can never be double-booked, even when two people book the same slot at the same second;
- a nurse records vital signs; a doctor writes the consultation (notes, diagnoses, prescriptions) and signs it; a signed consultation can never be changed, only amended, and the database itself refuses an edit;
- every read of a medical record is logged with who read it;
- staff who are not clinicians (reception, and owners or clinic admins who are not also doctors or nurses) never see medical records;
- everything is isolated per clinic, like every existing resource.

The work is split into **six sub-phases** (§3.3), each usable by the frontend on its own: patients (frontend Phase 6), appointments (frontend Phase 7) and consultations (frontend Phase 8) can start as soon as their sub-phase ships.

---

## 2. Baseline (verified): what already exists and is reused

| Item | Where | Used for |
|---|---|---|
| Composite-FK convention, `@@unique([tenantId, id])` on every tenant-owned model, enforced by `test/architecture/tenant-registry.spec.ts` | `prisma/schema/*.prisma` | Every new table (§4) |
| `TENANT_OWNED_MODELS` registry (today: `Branch`, `TenantMembership`, `Role`, `RolePermission`, `MembershipRole`, `Invitation`) and `TenantPrismaService` | `src/prisma/` | Every new tenant model joins the registry |
| Deny-by-default `PermissionsGuard`, `@RequirePermissions()`, the pinned role × endpoint matrix | `src/common/guards/`, `test/authorization-matrix.e2e-spec.ts` | New permissions (§5); the matrix fails until each new route is added |
| Permission catalog and role templates in code; the migration that introduces a key inserts it and grants it to existing tenants' system roles (pattern in `docs/authorization.md`) | `src/modules/access-control/catalog.ts` | §5 |
| Pure policy functions (`membership.policy.ts`) loaded with facts by the service | `src/modules/members/administration/` | `encounter.policy.ts`, `appointment.policy.ts` (§7) |
| `AuditService.recordAuditEntry(db, entry)`: same transaction, field **names** only | `src/modules/audit/audit.service.ts` | Every mutation, and medical-record reads (§9) |
| Serializable-transaction retry (P2034 and `DriverAdapterError` 40001), inside the member-administration service | `src/modules/members/administration/member-admin.service.ts` | Moved to a shared helper if a Phase 5 rule needs it (schedule replacement, §6.2) |
| `TenantPrismaService` exposes **model delegates and `$transaction` only**, no `$queryRaw`; domain modules may not use the unscoped `PrismaService` (`test/architecture/prisma-access.spec.ts`); the only tagged raw queries are in `tenancy/membership-resolver.ts` and `auth/session/refresh.service.ts`; the `…Unsafe` variants are forbidden (`forbidden-patterns.spec.ts`) | `src/prisma/`, `test/architecture/` | §7.2: the patient search needs a new, narrow raw query |
| `Cache-Control: no-store` is set for `/api/v1/auth/*` and `/api/v1/me*` only | `src/app.setup.ts` | §8 extends it to patient and clinical routes |
| Offset pagination: `DEFAULT_PAGE_SIZE` 20, `MAX_PAGE_SIZE` 100, `pageMeta()` | `src/common/dto/pagination.ts` | Every list |
| IANA time-zone validator; tenant `timezone` (default `Asia/Manila`) and branch `timezone` override | `src/common/validation/`, `tenants`, `branches` | "Today" in the branch's zone (§7.3) |
| `Idempotency-Key` is allowed by CORS, but **nothing reads it** | `src/app.setup.ts` | §7.5 adds the behaviour |
| `GET /me` has no practitioner or branch information | `src/modules/users/dto/me.dto.ts` | §6.2 (frontend request D-9) |
| No date or time-zone library is installed (dependencies checked) | `package.json` | §7.3, D10 |
| PostgreSQL extensions `pg_trgm` 1.6 and `btree_gist` 1.7 are **available but not installed** on the development database (PostgreSQL 16.15 locally; CI uses 17) | `pg_available_extensions` | §4.3, spike S1 |
| The committed contract declared **no path parameters** (14 operations had `parameters: []`): frontend request D-30. **Fixed in 5.0** (§6.10) | `docs/openapi.json` | §6.10 |
| Frontend request **D-1** (an expected-clinic header so a stale tab cannot write into another clinic) is still open | frontend `plan.md` §15 | §6.10; it matters far more once clinical data can be written |

---

## 3. Scope

### 3.1 In scope

- **Patients:** register, get, edit, archive and unarchive; a clinic-unique patient number; typo-tolerant search; a possible-duplicates check; idempotent registration.
- **Practitioner profiles** (1:1 with a membership: PRC licence, PTR, specialization) and **weekly schedules** per branch, with an availability query.
- **Staff directory:** a read-only list of active staff for pickers, visible to every clinic role.
- **Services catalog:** name, default duration, price.
- **Appointments:** book (scheduled or walk-in), reschedule, cancel, check in, no-show, complete; double booking made impossible by an exclusion constraint; idempotent booking; day and range queries in the branch's time zone.
- **Encounters (consultations):** start, intake (chief complaint, vital signs), SOAP notes with server-side draft saving, diagnoses (ICD-10 coded where possible), prescriptions, sign (finalize), amend, void a draft; medical-record read logging; a database-level immutability backstop.
- **ICD-10 code lookup** (D8, approved with the ICD-10-CM list; built in 5.5).
- **Optimistic locking** (`version`) on patients, appointments and encounters.
- **Contract fixes the clinical screens need:** path parameters in the OpenAPI document (D-30) and an optional expected-clinic header (D-1).
- **Dev seed:** sample patients, a practitioner profile and schedule for `doctor@sunrise.test`, services, and today's appointments.
- **Docs:** a frontend integration guide for the clinical API (`docs/clinical-integration.md`) and updates to the existing docs (§15).

### 3.2 Out of scope

| Item | Why | Where it goes |
|---|---|---|
| Invoices, payments, Senior Citizen/PWD discounts, PhilHealth numbers | Billing | Phase 6 (`plans/05-additional-clinic-apis.md`) |
| Appointment reminders, reports, the audit-log read API | Notifications and insight | Phase 6 |
| Waiting-room queue and TV display (frontend D-18 to D-23) | Not in any backend phase | Proposed for `later.md` (D14) |
| Per-branch service prices | No clinic has asked; one price list is enough to start | Proposed for `later.md` (D14) |
| Encounter attachments (scans, lab results) | Needs file storage and its own security review | Proposed for `later.md` (D14) |
| Dangerous-drug (S2) prescriptions and the yellow prescription form | Separate legal requirements; must be confirmed with clinicians (Q8) | `TODO-LATER L-36` (recorded by plans/04-prescriptions P15, 2026-12-01); the frontend guide points clinics to the special form |
| A default branch for non-practitioner staff (frontend D-9, second half) | The frontend can remember the last branch per device | Proposed for `later.md` (D14) |
| Duplicate-patient merge | Already `TODO-LATER L-09` | `later.md` |
| Patient portal | Already `TODO-LATER L-07`; the patient model stays portal-ready (master plan §6.3) | `later.md` |
| Branch-restricted memberships | Already `TODO-LATER L-08`: every member sees every branch | `later.md` |
| PostgreSQL row-level security | Q2; recommended to stay deferred (D13) | `TODO-LATER L-13` |

### 3.3 Sub-phases

Each sub-phase ends with its tests green, its endpoints in `docs/openapi.json`, its part of `docs/clinical-integration.md` written **and its own dev-seed data added** (so the frontend finds something to show in the development database: patients with 5.1, a doctor's profile and schedule and the services with 5.2, today's appointments with 5.3, a signed and a draft consultation with 5.4), so the frontend can start on it. Every new route is added to the authorization matrix (§12.8) and, when it takes an id in its path, to the isolation matrix (§12.9) in the sub-phase that adds it: both suites fail for an unlisted route (the isolation matrix since 5.6, which built it and checked the complete picture).

| Sub-phase | Milestones | Delivers | Frontend phase it unblocks |
|---|---|---|---|
| 5.0 Foundations **(done)** | M1–M2 | Spike, extensions, catalog and role grants, the Phase 5.0 error codes, version helper, branch-day helper, idempotency, D-1 header, D-30 path parameters | — (improves every existing screen) |
| 5.1 Patients **(done)** | M3 | Patients, numbers, search, duplicates | 6 Patients |
| 5.2 Practitioners, directory, services **(done)** | M4 | Profiles, schedules, availability, directory, services, `GET /me` practitioner id | 7 Appointments (pickers) |
| 5.3 Appointments **(done)** | M5 | Booking, transitions, exclusion constraint, day and range queries | 7 Appointments |
| 5.4a Clinical summary (**implemented 2026-12-15**, [`04-clinical-history.md`](04-clinical-history.md)) | M5a | Allergies, problem list, medications, past/family/social history, one logged summary read; moves `patients.allergies` out of the patient API | 8 Consultations |
| 5.4 Encounters **(done)** ([`04-encounters.md`](04-encounters.md)) | M6 | Start, intake, vitals, notes, diagnoses, sign, amend, void, read logging, immutability trigger | 8 Consultations |
| 5.5 Prescriptions and ICD-10 **(done)** ([`04-prescriptions.md`](04-prescriptions.md) for prescriptions) | M7 | Prescriptions with an issue-time snapshot, per-practitioner prescription templates, stored signatures, a print document; ICD-10 lookup (D8, ICD-10-CM) | 8 Consultations |
| 5.6 Completion **(done)** | M8–M9 | Dev seed, authorization matrix, isolation matrix, docs, plan sync | — |

---

## 4. Data Model

One Prisma schema file per domain (master plan §6.1): `patients.prisma`, `practitioners.prisma`, `appointments.prisma`, `encounters.prisma`, and `reference.prisma` for global lookup data. One migration per sub-phase. Every tenant-owned table has `tenant_id`, `UNIQUE(tenant_id, id)`, composite FKs to its tenant-owned parents, indexes that lead with `tenant_id`, `created_at`/`updated_at`, and joins `TENANT_OWNED_MODELS`.

### 4.1 Tables

| Table | Key columns | Constraints and notes |
|---|---|---|
| `tenant_counters` | `key` (`patient_number`), `value int` | `UNIQUE(tenant_id, key)`. Incremented in the same transaction as the insert that uses it (§7.1). |
| `patients` | `patient_number` (text, e.g. `P-000123`), `first_name`, `middle_name?`, `last_name`, `suffix?`, `sex` (`female` \| `male` \| `unknown`), `birth_date? date`, `phone?` (E.164), `email?`, `address_line?`, `city?`, `province?`, `guardian_name?`, `guardian_phone?`, `notes? text` (non-clinical; the free-text `allergies?` column was moved into the clinical summary and dropped in 5.4a, [`04-clinical-history.md`](04-clinical-history.md) §8, e.g. "prefers Tagalog"), `archived_at?`, `archive_reason?`, `version int`, `created_by_membership_id`, `updated_by_membership_id` | `UNIQUE(tenant_id, patient_number)`; check constraints (non-blank names, number format, E.164 phones, archive date and reason together, `version >= 1`); the runtime role has no `DELETE`; composite GiST index `(tenant_id, search_name gist_trgm_ops)` on the normalised full name (§7.2; spike S4 chose GiST over GIN); index `(tenant_id, phone)`; index `(tenant_id, last_name, first_name)`. No PhilHealth, senior-citizen or PWD numbers yet (Phase 6, data minimisation). |
| `practitioner_profiles` | `membership_id`, `display_name` (as printed, e.g. "Dra. Ana Cruz, MD"), `specialization?`, `prc_license_number?`, `ptr_number?`, `is_active` | `UNIQUE(tenant_id, membership_id)`; composite FK to `tenant_memberships`. |
| `practitioner_schedules` | `practitioner_profile_id`, `branch_id`, `weekday` (1–7, ISO), `start_minute`, `end_minute` | Minutes of the day (0–1440), check `start_minute < end_minute`; composite FKs to the profile and the branch. Wall clock of the branch's zone. Overlapping blocks for the same practitioner and weekday are refused by the service and by an exclusion constraint. |
| `services` | `name`, `description?`, `default_duration_minutes` (5–480), `price numeric(12,2)?`, `currency` (`PHP`), `is_active` | Unique `(tenant_id, lower(name))`. Deactivate, never delete (master plan §6.5). Every clinic has a default "General consultation". |
| `appointments` | `branch_id`, `patient_id`, `practitioner_membership_id`, `service_id?`, `kind` (`scheduled` \| `walk_in`), `starts_at`, `ends_at`, `status` (`scheduled` \| `checked_in` \| `completed` \| `cancelled` \| `no_show`), `reason?` (short, non-clinical), `cancelled_at?`, `cancel_reason?`, `checked_in_at?`, `version`, `created_by_membership_id`, `updated_by_membership_id` | Checks (times at most 8 hours apart, cancellation and check-in fields, walk-in never `scheduled`); no `DELETE` for the runtime role; composite FKs to branch, patient, membership, service; **exclusion constraint** (§7.4); indexes `(tenant_id, branch_id, starts_at)`, `(tenant_id, practitioner_membership_id, starts_at)` and `(tenant_id, patient_id, starts_at)`. |
| `encounters` | `patient_id`, `branch_id`, `practitioner_membership_id`, `appointment_id?`, `status` (`draft` \| `finalized` \| `voided`), `chief_complaint?`, `subjective?`, `objective?`, `assessment?`, `plan?` (each text, at most 20 000 characters), `started_at`, `finalized_at?`, `finalized_by_membership_id?`, `voided_at?`, `void_reason?`, `version`, `created_by_membership_id`, `updated_by_membership_id` | **Built in 5.4.** Partial unique `(tenant_id, appointment_id) WHERE status <> 'voided'` (one non-voided encounter per appointment; plans/04-encounters E4); `voided_at` with `void_reason`; composite FKs; index `(tenant_id, patient_id, started_at DESC)`. |
| `vital_signs` | `encounter_id`, `measured_at`, `systolic_mmhg?`, `diastolic_mmhg?`, `heart_rate_bpm?`, `respiratory_rate?`, `temperature_c numeric(4,1)?`, `oxygen_saturation_pct?`, `weight_kg numeric(5,2)?`, `height_cm numeric(5,1)?`, `recorded_by_membership_id` | Check constraints for plausible ranges (§7.6); blood pressure as a pair; at least one measurement present. **Built in 5.4.** |
| `diagnoses` | `encounter_id`, `icd10_code?`, `description`, `is_primary` | At most one primary per encounter (partial unique index); ICD-10 format check. **Built in 5.4.** |
| `prescriptions` | `encounter_id`, `notes?`, and a **snapshot** filled at sign time: prescription number, prescriber, clinic and branch, patient block, template lines, signature reference (full list: [`04-prescriptions.md`](04-prescriptions.md) §4) | One per encounter for now (`UNIQUE(tenant_id, encounter_id)`); items are the list. Also `practitioner_signatures` and `prescription_templates` (same child plan). |
| `prescription_items` | `prescription_id`, `position`, `generic_name`, `brand_name?`, `strength?` (e.g. "500 mg"), `dosage_form?`, `quantity?`, `instructions` (the "sig"), `duration?` | `UNIQUE(tenant_id, prescription_id, position)`. |
| `encounter_amendments` | `encounter_id`, `text` (at most 5 000), `reason`, `author_membership_id` | Append-only; only on a signed encounter (trigger). **Built in 5.4.** |
| `icd10_codes` (global) | `code` (PK, with its dot), `description`, `is_complete`, `searchable` (generated: lower case, no accents, single spaces) | Read-only reference data (the runtime role has only `SELECT`), the ICD-10-CM list loaded by `npm run icd10:load` with the owner role; GIN trigram indexes on `searchable` and `code`; code-format and non-blank checks. **Built in 5.5** (ADR-0019). |
| `idempotency_keys` (**built in 5.0**, global) | `key` (text, primary key: the package's `<clinicId>:<userId>` scope plus the client's key), `owner` (text, the package's per-attempt fencing token), `fingerprint`, `response` (serialized JSON, text), `expires_at`, `created_at` | A check constraint makes a row either a lock (owner, no response) or a finished record (response, no owner). **No `tenant_id` column and not in the tenant registry**: the scope is part of the key. `PostgresIdempotencyStore` (§7.5). Index on `expires_at` for the nightly cleanup. |

`created_by_membership_id` / `updated_by_membership_id` follow master plan §6.1 (audit columns on clinical records) and are composite FKs to `tenant_memberships`.

### 4.2 Enums (PostgreSQL)

`patient_sex`, `appointment_kind`, `appointment_status`, `encounter_status`. Stable sets; a new value is a migration.

### 4.3 Raw SQL in migrations (what Prisma cannot express)

- `CREATE EXTENSION IF NOT EXISTS pg_trgm;`, `btree_gist` and `unaccent` (all *trusted* extensions since PostgreSQL 13, so the database owner role can create them without superuser rights; **spike S1 confirmed** on 16 and 17 with `doctayo_owner`; **built in 5.0**, migration `clinical_foundations`).
- `immutable_unaccent(text)`, the `IMMUTABLE` wrapper PostgreSQL needs to allow `unaccent` in a generated column or index (**built in 5.0**).
- The appointment exclusion constraint (§7.4).
- The composite GiST trigram index `(tenant_id, search_name gist_trgm_ops)` on the patient's normalised name, and GIN trigram indexes on `icd10_codes.searchable` and `icd10_codes.code` (5.5).
- Check constraints (ranges, one primary diagnosis, ICD-10 format).
- The immutability triggers on clinical tables (§7.7).
- `REVOKE DELETE` from the runtime role on `encounters`, `encounter_amendments` and `appointments` (draft child rows stay deletable; the trigger guards them).

---

## 5. Permissions and Default Roles

Thirteen new keys. Owners and clinic admins get the administrative ones; **clinical reads and writes go only to clinical roles** (D2). A person who is both an owner and a doctor holds both roles (a membership has 1–5 roles), so a doctor-owner keeps full access.

| Permission | owner | clinic_admin | doctor | nurse | receptionist | Used by |
|---|---|---|---|---|---|---|
| `patients.read` | yes | yes | yes | yes | yes | patient list, search, get, duplicates |
| `patients.manage` | yes | yes | yes | yes | yes | register, edit, archive, unarchive |
| `directory.read` | yes | yes | yes | yes | yes | `GET /directory`, practitioner list, availability |
| `practitioners.manage` | yes | yes | | | | practitioner profiles and schedules |
| `services.read` | yes | yes | yes | yes | yes | services list and get |
| `services.manage` | yes | yes | | | | create and edit services |
| `appointments.read` | yes | yes | yes | yes | yes | appointment lists and get |
| `appointments.manage` | yes | yes | yes | yes | yes | book, reschedule, cancel, check in, no-show |
| `encounters.read` | | | yes | yes | | encounter get and patient history (**logged**, §9) |
| `encounters.intake` | | | yes | yes | | start an encounter, chief complaint, vital signs |
| `encounters.document` | | | yes | | | SOAP notes, diagnoses, prescriptions |
| `encounters.sign` | | | yes | | | sign (finalize), amend, void a draft |
| `reference.read` | yes | yes | yes | yes | yes | ICD-10 lookup (`GET /icd10-codes`, 5.5) |

Rules on top of permissions (pure policies, §7.8): only the encounter's own practitioner signs it; amendments by any holder of `encounters.sign`, with the author recorded; nothing changes on a finalized or voided encounter.

The migration that introduces the keys inserts them and grants them to the matching system roles of **existing** tenants; `ROLE_TEMPLATES` changes so new tenants get them at onboarding.

---

## 6. Endpoints

All tenant-scoped, under `/api/v1`, with response DTOs and the existing envelopes (`{ data }`, `{ data, meta }`). Lists are paginated (`page`, `pageSize` ≤ 100). Mutations on versioned resources take `version` in the body (§7.9). "(idem)" marks endpoints that honour `Idempotency-Key` (§7.5).

### 6.1 Patients (`modules/patients`) — sub-phase 5.1 (**built**)

| Method and path | Permission | Notes |
|---|---|---|
| `GET /patients?q=&includeArchived=&page=&pageSize=` | `patients.read` | `q`: name (typo-tolerant), patient number (exact) or phone (normalised, exact). Results by relevance when `q` is given, else by last name. Archived hidden by default. |
| `GET /patients/possible-duplicates?firstName=&lastName=&birthDate=&phone=` | `patients.read` | Up to 5 candidates with a reason (`same_phone`, `similar_name_same_birth_date`). Never blocks registration. |
| `POST /patients` (idem) | `patients.manage` | `201`; assigns the patient number. |
| `GET /patients/:patientId` | `patients.read` | Demographics only; no clinical data. |
| `PATCH /patients/:patientId` | `patients.manage` | `version` required. |
| `POST /patients/:patientId/archive` / `unarchive` | `patients.manage` | `archive` takes `reason`; `version` required. |

Search terms are personal data: `q` is never logged (query strings are already obfuscated, `docs/security-privacy.md`), and search is a `GET` with `Cache-Control: no-store`.

### 6.2 Practitioners and directory (`modules/practitioners`) — sub-phase 5.2 (**built**)

| Method and path | Permission | Notes |
|---|---|---|
| `GET /directory?branchId=&practitionersOnly=` | `directory.read` | Active members: `membershipId`, full name, job title, roles (`key`, `name`), and `practitioner { profileId, displayName, specialization, isActive }` or `null`. Paginated. No email addresses (data minimisation). |
| `GET /practitioners/:profileId` | `directory.read` | Profile and weekly schedule. |
| `POST /practitioners` | `practitioners.manage` | `{ membershipId, displayName, specialization?, prcLicenseNumber?, ptrNumber? }`; the membership must be active. |
| `PATCH /practitioners/:profileId` | `practitioners.manage` | Including `isActive`. |
| `PUT /practitioners/:profileId/schedule` | `practitioners.manage` | Replaces the whole weekly schedule (`{ blocks: [{ branchId, weekday, startsAt, endsAt }] }`): simpler and safer than per-block edits for a small list. |
| `GET /practitioners/:profileId/availability?branchId=&date=` | `directory.read` | Free intervals on that date (branch zone): schedule, **minus the practitioner's booked slots at any branch** (scheduled kind, `scheduled` or `checked_in`; since 5.3). Informational only (D5). |
| `GET /me` gains `practitionerProfileId` and `membershipId` | signed in | `null` without an active clinic or a profile (frontend D-9, first half). `membershipId` (the caller's own active membership, frontend D-35) was added with appointments in 5.3. |

### 6.3 Services (`modules/service-catalog`, routes `/services`) — sub-phase 5.2 (**built**)

Detailed in the child plan [`04-services-catalog.md`](04-services-catalog.md) (built; decisions S1–S5 answered 2026-11-26: names unique ignoring case, no `version`, no idempotency key, a default "General consultation" for every clinic, `null` price = no fixed price).

| Method and path | Permission | Notes |
|---|---|---|
| `GET /services?includeInactive=&page=&pageSize=` | `services.read` | By name ignoring case, paginated, active only by default. |
| `GET /services/:serviceId` | `services.read` | |
| `POST /services` | `services.manage` | `price` is a decimal string (`"500.00"`) or `null`; currency `PHP` (D11). |
| `PATCH /services/:serviceId` | `services.manage` | Including `isActive`. |

### 6.4 Appointments (`modules/appointments`) — sub-phase 5.3 (**built**)

Detailed in the child plan [`04-appointments.md`](04-appointments.md) (built; decisions A1–A12 approved 2026-11-27). Beyond the table below: walk-ins are created checked in with an estimated end, every transition takes `version`, `from`/`to` are inclusive, check-in is only on the appointment's own day, and availability subtracts booked slots at every branch.

| Method and path | Permission | Notes |
|---|---|---|
| `GET /appointments?branchId=&date=` | `appointments.read` | `date` (`YYYY-MM-DD`) is a day in the **branch's** zone; default today. Optional `practitionerMembershipId`, `status`. Ordered by `startsAt`, walk-ins by arrival. |
| `GET /appointments?branchId=&from=&to=` | `appointments.read` | A range of days (at most 31) for week views. |
| `GET /patients/:patientId/appointments` | `appointments.read` | The patient's past and upcoming appointments. |
| `GET /appointments/:appointmentId` | `appointments.read` | |
| `POST /appointments` (idem) | `appointments.manage` | `{ kind, branchId, patientId, practitionerMembershipId, serviceId?, startsAt, endsAt, reason? }`; a walk-in sends no times (it starts now, checked in). |
| `PATCH /appointments/:appointmentId` | `appointments.manage` | Reschedule (times, practitioner, service, reason) while `scheduled`; `version`. |
| `POST /appointments/:appointmentId/check-in` | `appointments.manage` | `scheduled` → `checked_in`; `version`; only on the appointment's day. |
| `POST /appointments/:appointmentId/cancel` | `appointments.manage` | `{ reason, version }`; from `scheduled` or `checked_in`. |
| `POST /appointments/:appointmentId/no-show` | `appointments.manage` | `version`; from `scheduled`, only once `startsAt` has passed. |
| (automatic) | — | Signing the encounter linked to an appointment sets it to `completed` in the same transaction. |

### 6.5 Encounters (`modules/encounters`) — sub-phase 5.4

**Built in 5.4.** Detailed in the child plan [`04-encounters.md`](04-encounters.md) (decisions E1–E14 approved 2026-11-29). Beyond the table below: every write answers with the whole encounter (a removal answers `200`, not `204`), so the client always holds the new `version`; one **non-voided** encounter per appointment (E4), the practitioner may differ from the appointment's and be changed while `draft` (E5), a summary list `GET /encounters?appointmentId= | practitionerMembershipId=&status=` with no clinical text and not read-logged (E8), child writes bump the encounter's `version` (E9), and the prescriber snapshot arrives with prescriptions in 5.5 (E2).

| Method and path | Permission | Notes |
|---|---|---|
| `POST /encounters` | `encounters.intake` | `{ patientId, branchId, practitionerMembershipId, appointmentId? }`; an appointment must be `checked_in` and match the patient. |
| `GET /encounters?appointmentId= \| practitionerMembershipId=&status=` | `encounters.read` | Summary rows (no clinical text): an appointment's consultation, a doctor's drafts. Not logged. |
| `GET /encounters/:encounterId` | `encounters.read` | The whole record: notes, vitals, diagnoses, amendments (the prescription's items, number and issue date from 5.5; the printable header, footer and signature only from the print endpoint, §6.6). **Logged** (§9). |
| `GET /patients/:patientId/encounters` | `encounters.read` | History, newest first: date, practitioner, status, chief complaint and all diagnoses (primary first); voided hidden unless `includeVoided`. **Logged**. |
| `PATCH /encounters/:encounterId` | `encounters.intake` for `chiefComplaint`; `encounters.document` also for the SOAP fields and `practitionerMembershipId` (checked in the service) | Server-side draft saving (frontend D-15): the client sends the changed fields and `version` after a pause in typing; the answer carries the new `version`. Only while `draft`. |
| `POST /encounters/:encounterId/vital-signs` | `encounters.intake` | One measurement set; several per encounter. |
| `DELETE /encounters/:encounterId/vital-signs/:vitalSignsId` | `encounters.intake` | Only while `draft` (a mistyped value). |
| `POST /encounters/:encounterId/diagnoses`, `PATCH` and `DELETE …/diagnoses/:diagnosisId` | `encounters.document` | Only while `draft`. |
| `POST /encounters/:encounterId/sign` | `encounters.sign` | The encounter's own practitioner only; `version`. Sets a linked `checked_in` appointment `completed` (E11); from 5.5 also issues the prescription (number and snapshot, [`04-prescriptions.md`](04-prescriptions.md) §7.3). Irreversible. |
| `POST /encounters/:encounterId/amendments` | `encounters.sign` | `{ text, reason }`; only when `finalized`. |
| `POST /encounters/:encounterId/void` | `encounters.sign` | `{ reason, version }`; only while `draft` (started by mistake). |

The history row already carries the chief complaint and all diagnoses, which [`04-clinical-history.md`](04-clinical-history.md) §9 asked for.

### 6.6 Prescriptions (`modules/encounters/prescriptions`) — sub-phase 5.5

**Detailed in [`04-prescriptions.md`](04-prescriptions.md)** (P1–P15 approved 2026-12-01; `PUT` and `DELETE` built in 5.5a, printing and the template routes in 5.5b, the signature routes in 5.5c), which also adds per-practitioner prescription templates (`GET/PUT /practitioners/:profileId/prescription-template`, a preview) and the doctor's own stored signature (`GET/PUT/DELETE /practitioners/:profileId/signature`). Nine operations in all; the prescription routes are:

| Method and path | Permission | Notes |
|---|---|---|
| `PUT /encounters/:encounterId/prescription` | `encounters.document` | Replaces the item list (`[{ genericName, brandName?, strength?, dosageForm?, quantity?, instructions, duration? }]`, 1–30 items) and notes; only while `draft`. |
| `DELETE /encounters/:encounterId/prescription` | `encounters.document` | Only while `draft`. |
| `GET /encounters/:encounterId/prescription/print` | `encounters.read` | The print document: a draft preview without signature or number, or the signed snapshot with the signature. **Logged.** |
| `GET /encounters/:encounterId/prescription/pdf` | `encounters.read` | The issued prescription as a PDF, for sharing and download (5.5d-1, [`04-prescription-sharing.md`](04-prescription-sharing.md), ADR-0021). A draft is `409 PRESCRIPTION_NOT_ISSUED`. **Logged.** |
| `POST`/`GET`/`DELETE /encounters/:encounterId/prescription/share-link` | `encounters.read` | The issued prescription's share link: create (or answer the active one), read, revoke (5.5d-3, ADR-0022). **Creation and revocation logged.** |
| `GET /public/prescriptions/:token`, `GET /public/prescriptions/:token/pdf` | public (the token) | The shared prescription and its PDF; every refusal `404`; 30 per minute per IP. **Each open logged, without IP.** |
| `POST /encounters/:encounterId/prescription/email` | `encounters.read` | Emails the issued prescription with the PDF attached, to `to` or the patient's email (5.5d-2). `202`; `422 PATIENT_EMAIL_MISSING`; 20 per user per hour. **Logged** with the queued email in one transaction. |

### 6.7 Reference data (`modules/reference`) — sub-phase 5.5 (built; ADR-0019)

| Method and path | Permission | Notes |
|---|---|---|
| `GET /icd10-codes?q=` | `reference.read` | `q` 2–100 characters. Up to 20 matches `{ code, description, isComplete }`. The start of a code (dot optional) matches by prefix, shortest first; anything else, or a code shape that starts no code, matches description words (containing the text, then trigram word similarity; accents and case ignored). An empty list when nothing matches or no list is loaded. |

The list is ICD-10-CM (D8), loaded from the CDC's order file by `npm run icd10:load` (§19). Diagnosis codes stay checked for format only, not against the list.

### 6.8 Mass assignment

`forbidNonWhitelisted` already rejects unknown fields. Tests prove that `tenantId`, `status`, `patientNumber`, `finalizedAt`, `createdByMembershipId` and similar cannot be set through any body.

### 6.9 Response shapes

- Dates: instants as ISO 8601 UTC; `birthDate` as `YYYY-MM-DD`; schedule times as `HH:mm`.
- Money: decimal string, never a number (D11).
- Patient responses never include clinical data; encounter responses never include contact details beyond the patient's name and number.

### 6.10 Contract fixes (sub-phase 5.0)

**Both built in 5.0.**

- **Path parameters (D-30):** every route parameter class carries `@ApiProperty({ format: 'uuid' })` next to `@IsUUID()` (the six existing classes were missing it, which left 14 operations with `parameters: []`), so `docs/openapi.json` lists each `{id}` as a required `string` / `uuid` path parameter. A contract test fails for an undeclared one, so every new route is covered.
- **Expected-clinic header (D-1, D7):** an optional `X-Expected-Tenant-Id` header, checked by `TenantGuard` after authentication and the "clinic selected" check and before the membership lookup. When present on a tenant-scoped route and different from the session's active tenant (compared case-insensitively), the request is refused with `409 TENANT_MISMATCH` before any handler runs. An empty or malformed value is a mismatch, never "absent". Ignored on public, no-clinic and platform-admin routes. Allowed by CORS. Absent header: unchanged behaviour. The answer names neither clinic.

---

## 7. Rules and Mechanics

### 7.1 Patient numbers

`tenant_counters` row `patient_number`, incremented with one `UPDATE … SET value = value + 1 RETURNING value` (Prisma `update` with `increment`) **in the registration transaction**. The row lock serialises concurrent registrations in one clinic only; numbers have no gaps unless a transaction rolls back. Format `P-` + six digits (more digits when needed). **As built:** the counter row is created on first use only (`INSERT … ON CONFLICT DO NOTHING` inside the registration transaction, safe when two first registrations race); nothing changes at onboarding and no backfill is needed.

### 7.2 Patient search

- Names are normalised (lower case, accents removed with `immutable_unaccent`, extra spaces collapsed) into a generated column `search_name`, indexed with a composite GiST index `(tenant_id, search_name gist_trgm_ops)` (spike S4: p95 9–13 ms at 1,000,000 patients over 20 clinics, against 80–97 ms for a plain GIN index).
- `q` that looks like a patient number → exact match; like a phone → normalised exact match; otherwise trigram similarity on `search_name` (`%` operator, threshold 0.3) **or** a name or any **word** of it that starts with the text (so "cruz" finds "Juan Dela Cruz"), ordered by similarity then last name. `%`, `_` and `\` in the text are escaped: they are plain characters.
- The trigram query is one **tagged `$queryRaw`** returning ids (Prisma has no `%` operator). The tenant client has no `$queryRaw` (verified), and `modules/patients` may not use the unscoped `PrismaService`, so the query lives in **`src/prisma/patient-name-search.ts`**: a small injectable next to `TenantPrismaService` that reads the tenant id from `RequestContext` itself (it throws without one, like the tenant client) and writes `tenant_id = ${tenantId}` into the SQL, so a caller cannot forget or pass the wrong tenant. It returns ids only; the rows are then loaded through the tenant client. A test proves that a Clinic B patient never comes back, and `prisma-access.spec.ts` keeps `patients` on the tenant client.

### 7.3 Time zones

- The branch's zone is `branches.timezone ?? tenants.timezone`.
- "`date` in the branch zone" becomes the UTC interval [local midnight, next local midnight), computed with a small dependency (D10: `@date-fns/tz`, which the frontend already uses), so daylight-saving zones are right even though Manila has none.
- Schedules are wall-clock times in the branch zone; availability converts them per date.

### 7.4 No double booking

```sql
ALTER TABLE appointments ADD CONSTRAINT appointments_no_overlap
  EXCLUDE USING gist (
    tenant_id WITH =,
    practitioner_membership_id WITH =,
    tstzrange(starts_at, ends_at, '[)') WITH &&
  ) WHERE (kind = 'scheduled' AND status IN ('scheduled', 'checked_in'));
```

- Back-to-back appointments are allowed (half-open ranges). Walk-ins are not in the constraint (D4): they wait in arrival order and do not take a slot.
- A violation (SQLSTATE `23P01`) becomes `409 APPOINTMENT_OVERLAP` (**built in 5.3**; its shape through Prisma 7 and the pg adapter: spike S2, §16). A slot write that deadlocks with a conflicting one (`40P01`) is run again.
- Cancelling or marking no-show frees the slot at once.
- Patients may hold two overlapping appointments with different practitioners (rare and legitimate).

### 7.5 Idempotency

**Built in 5.0** (ADR-0016): `@nestjs/idempotency` 0.0.4 with our own `PostgresIdempotencyStore`. `POST /patients` and `POST /appointments` (and later, Phase 6, invoices and payments) carry `@IdempotentRoute()` and honour an optional `Idempotency-Key` header (1–255 printable ASCII characters; a UUID is recommended). The first request's status and body are stored for 24 hours under (clinic, user, key). A repeat with the same body returns the stored answer; a repeat with a different body or on another URL returns `422 IDEMPOTENCY_KEY_REUSED`; a repeat while the first is still running returns `409 IDEMPOTENCY_KEY_IN_USE` with `Retry-After`; an invalid key is `400 IDEMPOTENCY_KEY_INVALID`. The key is optional, so existing clients keep working. **Only successful (`< 300`) outcomes are stored**: the package would otherwise replay a failed request as Nest's generic exception and lose our error `code`; a failed request created nothing, so the retry just runs again and gets its real error.

### 7.6 Vital-sign ranges (check constraints and DTO validation)

| Field | Range |
|---|---|
| Systolic / diastolic (mmHg) | 40–300 / 20–200, systolic > diastolic |
| Heart rate (bpm) | 20–250 |
| Respiratory rate (per minute) | 4–80 |
| Temperature (°C) | 30.0–45.0 |
| SpO₂ (%) | 50–100 |
| Weight (kg) / height (cm) | 0.3–400 / 20–260 |

These refuse typing errors, not unusual patients; the exact limits are to be confirmed with a clinician (Q8). BMI is computed in the response, not stored.

### 7.7 Immutable clinical records

- **Service rule (built in 5.4, ADR-0015):** every write to an encounter or its children first takes the encounter's row lock while it is a `draft` (`lockDraftEncounter`); otherwise `409 RECORD_FINALIZED`.
- **Database backstop (D3):** `BEFORE INSERT OR UPDATE OR DELETE` triggers on `vital_signs`, `diagnoses`, `prescriptions` and `prescription_items` raise unless their encounter is `draft`; a `BEFORE UPDATE OR DELETE` trigger on `encounters` raises unless `OLD.status = 'draft'`, so signing and voiding (both leave `draft`) are the last change an encounter ever gets. Signing therefore writes the prescriber snapshot **before** it changes the encounter's status, in the same transaction. Amendments are inserts into `encounter_amendments`, which has no `UPDATE`/`DELETE` grant, and a trigger refuses one on an encounter that is not signed. **Built in 5.4** for `encounters`, `vital_signs`, `diagnoses` and `encounter_amendments`; 5.5a attached it to `prescriptions` and a sibling, `prescription_must_be_draft()`, to `prescription_items` (migration `prescriptions`). The triggers leave an encounter that does not exist to the foreign key.
- A trigger error is mapped to `409 RECORD_FINALIZED` through its `HINT` (`getPostgresErrorHint`; the shape was confirmed for a typed Prisma call on 2026-11-29), so a bug in a service still cannot change a signed record.

### 7.8 Policies (pure functions, like `membership.policy.ts`)

| Policy | Rule | Error |
|---|---|---|
| `appointment.policy.ts` | Transitions: `scheduled` → `checked_in` \| `cancelled` \| `no_show`; `checked_in` → `completed` (by signing only) \| `cancelled`; no-show only after `startsAt`; reschedule only while `scheduled` | `409 CONFLICT` |
| | The practitioner has an **active** practitioner profile and an **active** membership | `422 NOT_A_PRACTITIONER` |
| | The patient is not archived | `409 PATIENT_ARCHIVED` |
| `encounter.policy.ts` | Edit only while `draft` | `409 RECORD_FINALIZED` |
| | Sign only by the encounter's practitioner | `403 NOT_ENCOUNTER_PRACTITIONER` |
| | Sign needs at least one diagnosis or a non-blank assessment (Q8 item 1; assumed in 5.4) | `422 ENCOUNTER_INCOMPLETE` |
| | Amend only when `finalized`; void only when `draft` | `409 CONFLICT` |
| | A linked appointment must be `checked_in` and for the same patient | `409 CONFLICT` |

### 7.9 Optimistic locking

`version int` on `patients`, `appointments`, `encounters`. A write is `updateMany({ where: { id, version }, data: { …, version: { increment: 1 } } })`; zero rows → a second read tells `404 NOT_FOUND` from `409 VERSION_CONFLICT`. The `409` body does **not** carry the current `version` (built that way in 5.0: the frontend never asked for it and the client reloads the record to merge anyway). The helper is `updateWithVersion` (`src/common/versioning/update-with-version.ts`): the caller passes the guarded `updateMany` and a `findCurrent` as callbacks, so each call site stays fully typed against its own Prisma delegate. Draft saving relies on this: two tabs editing one note cannot silently overwrite each other.

### 7.10 Phone numbers

Patient and guardian phones accept local formats and are stored as E.164: separators removed; `09XXXXXXXXX` → `+639XXXXXXXXX`; `639XXXXXXXXX` → `+639…`; anything else must already be `+` and 7–15 digits. A small pure function with unit tests (D12); no phone library.

---

## 8. Security and Privacy

- **Medical records are the most sensitive data the system will hold** (sensitive personal information under RA 10173; this is not legal advice, master plan §8). Only clinical roles read them (§5, D2), every read is logged (§9), nothing is ever deleted through the API (§7.7, master plan §6.5).
- **No clinical data in logs, traces or errors.** Error messages stay static catalogue strings (`docs/security-privacy.md`); the log-hygiene tests are extended with a patient name, a note and a diagnosis, which must never appear in captured logs.
- **Isolation:** every new resource enters the isolation matrix (§12.9): Clinic B ids answer `404` on every route and nothing in Clinic B changes; composite FKs reject cross-tenant references in raw inserts.
- **Platform admins** get nothing here: they have no clinic membership, so `TENANT_ACCESS_DENIED` (already tested); no `/admin` route returns clinical data.
- **Response caching:** the existing `no-store` rule in `app.setup.ts` (today `/auth/*` and `/me*`) is extended to `/patients`, `/appointments`, `/encounters` and `/directory`.
- **RLS:** still deferred (D13, `TODO-LATER L-13`). The new tables follow the registry and composite-FK rules, so RLS can be added later without schema changes.

---

## 9. Audit

Same transaction as the write (`AuditService`, field names only, never values):

| Action | Entity |
|---|---|
| `patient.registered`, `patient.updated`, `patient.archived`, `patient.unarchived` | `patient` |
| `practitioner_profile.created`, `practitioner_profile.updated`, `practitioner_schedule.replaced` | `practitioner_profile` |
| `service.created`, `service.updated` | `service` |
| `appointment.booked`, `appointment.rescheduled`, `appointment.checked_in`, `appointment.cancelled`, `appointment.no_show`, `appointment.completed` | `appointment` |
| `encounter.started`, `encounter.updated`, `encounter.vital_signs_recorded`, `encounter.vital_signs_removed`, `encounter.diagnosis_added` / `_changed` / `_removed`, `encounter.signed`, `encounter.amended`, `encounter.voided` (**built in 5.4**); `encounter.prescription_saved` / `_removed` / `_issued` (**built in 5.5a**), read log `encounter.prescription_printed` (**built in 5.5b**); `practitioner.prescription_template_saved` (**built in 5.5b**), `practitioner.signature_uploaded` / `_removed` (**built in 5.5c**) (entity `practitioner_profile`; [`04-prescriptions.md`](04-prescriptions.md) §9) | `encounter` |
| **`encounter.viewed`** (`GET /encounters/:id`), **`patient.history_viewed`** (`GET /patients/:id/encounters`) | `encounter` / `patient` |

- Read logging is a separate insert after the read succeeds (a read has no transaction); a failed insert fails the request with `500` rather than returning an unlogged record (D9).
- Draft saving writes one `encounter.updated` row per save that changed something (none for a no-change save; plans/04-encounters E12), and the frontend saves after a pause in typing. D9 records the trade-off (alternative: one row per minute per encounter and user).
- The summary list `GET /encounters` (no clinical text) and the answers to writes are not read-logged (plans/04-encounters E8, ADR-0017).
- Patient search and demographic reads are **not** logged (volume, and they hold no clinical data). Possible-duplicate checks are not logged.

---

## 10. New Error Codes

| Code | Status | When |
|---|---|---|
| `VERSION_CONFLICT` | 409 | Stale `version` (§7.9); the client reloads and merges. **Added in 5.0** |
| `APPOINTMENT_OVERLAP` | 409 | The practitioner already has an appointment then (§7.4) |
| `PATIENT_ARCHIVED` | 409 | Booking or starting an encounter for an archived patient |
| `RECORD_FINALIZED` | 409 | Any change to a signed or voided encounter (§7.7). **Added in 5.4** |
| `NOT_A_PRACTITIONER` | 422 | The chosen member has no active practitioner profile |
| `NOT_ENCOUNTER_PRACTITIONER` | 403 | Signing someone else's encounter. **Added in 5.4** |
| `ENCOUNTER_INCOMPLETE` | 422 | Signing without an assessment or a diagnosis (Q8 item 1 assumed, plans/04-encounters §14). **Added in 5.4** |
| `IDEMPOTENCY_KEY_REUSED` | 422 | Same key, different request body or URL. **Added in 5.0** |
| `IDEMPOTENCY_KEY_IN_USE` | 409 | Same key while the first request is still running (`Retry-After`); replaces the drafted `IDEMPOTENCY_IN_PROGRESS`, which became the package's own name. **Added in 5.0** |
| `IDEMPOTENCY_KEY_INVALID` | 400 | The key is not 1–255 printable ASCII characters. **Added in 5.0** |
| `TENANT_MISMATCH` | 409 | `X-Expected-Tenant-Id` differs from the active clinic (D7). **Added in 5.0** |
| `NOT_PROFILE_OWNER` | 403 | Someone else's template or signature, [`04-prescriptions.md`](04-prescriptions.md) §10. **Added in 5.5b** |
| `SIGNATURE_MISSING` | 422 | Signing a prescription whose template places a stored signature, with none stored. **Added in 5.5c** |
| `PRESCRIBER_DETAILS_MISSING` | 422 | Signing a prescription without the profile's PRC number. **Added in 5.5a** |
| `SIGNATURE_MISSING` | 422 | Signing a prescription that embeds a signature when none is stored (planned 5.5) |

Wrong-state transitions keep the existing `409 CONFLICT`, as in Phase 4. Each code goes into `src/common/errors/error-codes.ts` and `docs/error-codes.md` (the sync test covers them) and into the OpenAPI error enum **in the sub-phase that produces it**, as the master plan §6 rule says (a code with no producer would be dead surface). 5.0 added the five marked above, 5.3 added `APPOINTMENT_OVERLAP`, `PATIENT_ARCHIVED` and `NOT_A_PRACTITIONER`, 5.4 added `RECORD_FINALIZED`, `NOT_ENCOUNTER_PRACTITIONER` and `ENCOUNTER_INCOMPLETE`, 5.5a added `PRESCRIBER_DETAILS_MISSING`, 5.5b added `NOT_PROFILE_OWNER`, and 5.5c added `SIGNATURE_MISSING`.

---

## 11. Code Layout (planned)

Modules with more than about eight source files are grouped by concern (CLAUDE.md):

```
src/modules/
  patients/          patients.module.ts, patients.controller.ts, dto/,
                     registration/ (patient-registration.service.ts, patient-number.ts),
                     search/ (patient-search.service.ts: search and duplicates, using src/prisma/patient-name-search.ts),
                     records/ (patient-records.service.ts: get, edit, archive),
                     phone-number.ts (+ spec)
  practitioners/     practitioners.module.ts, practitioners.controller.ts, directory.controller.ts, dto/,
                     profiles/, schedules/ (incl. availability), directory/;
                     prescriber/, prescription-templates/ (5.5b) and signatures/ (5.5c) (04-prescriptions §11)
  service-catalog/   service-catalog.module.ts, services.controller.ts, services.service.ts, dto/
  appointments/      (built in 5.3) appointments.module.ts, two controllers, dto/,
                     booking/ (incl. overlap mapping and rules), lifecycle/ (transitions, appointment.policy.ts),
                     queries/ (day and range in the branch zone)
  encounters/        encounters.module.ts, encounters.controller.ts, dto/,
                     drafting/, vital-signs/, diagnoses/, prescriptions/, signing/ (sign, amend, void),
                     history/ (reads + read logging), encounter.policy.ts (+ spec)
  reference/         (built in 5.5) icd10-codes.controller.ts, reference.module.ts, dto/; icd10/ (icd10-code.ts,
                     icd10-search-text.ts, icd10-order-file.ts, icd10-code-search.service.ts, load-icd10-codes.ts);
                     the script is scripts/db/load-icd10.mjs
  idempotency/       (built in 5.0) idempotency.module.ts (ApiIdempotencyModule: package wiring, scope, storeIf),
                     postgres-idempotency.store.ts; added to the unscoped-Prisma allow-list like `mail`
src/common/
  decorators/        (built in 5.0) idempotent-route.decorator.ts
  versioning/        (built in 5.0) update-with-version.ts (shared optimistic-lock helper) (+ spec)
  time/              (built in 5.0) branch-day.ts (date + zone -> UTC interval) (+ spec)
src/modules/tenancy/ (built in 5.0) the expected-clinic check lives in tenant.guard.ts
```
The Postgres error-code helper (`getPostgresErrorCode`, spike S2, `src/common/errors/postgres-error.ts`) was built in 5.3 for appointment overlaps.

Specs sit next to the code; e2e suites in `test/` (§12).

---

## 12. Test Plan (written before implementation, per CLAUDE.md)

All e2e suites run against the real `doc_tayo_test` PostgreSQL with real tokens (`createTestApp({ productionAuthenticator: true })`) and the Clinic A / Clinic B / user M fixtures, extended with a doctor, a nurse and a receptionist in Clinic A and a doctor in Clinic B.

### 12.1 Schema (`test/clinical-schema.e2e-spec.ts`)
- **5.0 (done):** the three extensions are installed; `immutable_unaccent` removes accents, is `IMMUTABLE` and works in a generated column; trigram similarity finds a misspelled unaccented name; a composite `(tenant_id, search_name gist_trgm_ops)` index can be built; `idempotency_keys` is writable by the runtime role, has a unique key, enforces the lock-or-record check and has no tenant column; the permissions table equals the catalog (keys and descriptions); re-running the `clinical_permissions` migration SQL on a clinic stripped of the new grants gives each system role exactly its template (twice without duplicates; custom roles untouched; no cross-clinic rows; a clinic without roles untouched).
- The `permissions` table equals the catalog; existing tenants' system roles received exactly the §5 grants.
- Every new model is in the registry; composite FKs reject a cross-tenant `patient_id`, `branch_id`, `practitioner_membership_id` and `encounter_id` in raw inserts.
- Check constraints: vital ranges, `starts_at < ends_at`, one primary diagnosis, ICD-10 format.
- The runtime role cannot `DELETE` from `encounters`, `appointments`, `encounter_amendments`, nor `UPDATE` amendments.
- The immutability trigger refuses `UPDATE` of a finalized encounter and `INSERT`/`UPDATE`/`DELETE` of its vitals, diagnoses and prescription rows when issued as raw SQL by the runtime role.

### 12.2 Pure units
- `phone-number.spec.ts`: every format of §7.10, plus refusals.
- `branch-day.spec.ts` (**5.0, done**): Manila, UTC, daylight-saving 23- and 25-hour days, a half-hour shift, contiguous days across a change-over, month and year ends, leap days, malformed and impossible dates, invalid zones.
- `update-with-version.spec.ts` (**5.0, done**): match, stale, future version, missing row, two writers, errors passing through. Its integration with a real versioned table is tested by the first sub-phase that has one (5.1: patients).
- `catalog.spec.ts` (**5.0, done**): the §5 table pinned independently of `catalog.ts`; the D2 split; every role keeps `tenant.read` and `branches.read`.
- `appointment.policy.spec.ts` and `encounter.policy.spec.ts`: every row of §7.8, allowed and refused.
- `patient-number.spec.ts`: formatting past six digits.

### 12.3 Patients (`test/patients.e2e-spec.ts`; **5.1, done**, 112 tests; isolation and the audit/log checks live in this suite, the schema checks in `test/clinical-schema.e2e-spec.ts`, the sample data in `test/dev-seed.e2e-spec.ts`)
- Register → number `P-000001`, then `P-000002`; **20 parallel registrations** give 20 distinct consecutive numbers.
- Search: a misspelling ("Dela Crus") finds "Dela Cruz"; accents ignored; exact number and local-format phone; archived hidden unless asked; Clinic B patients never returned (including through the raw query); `q` absent from captured logs.
- Possible duplicates: same phone; same birth date with a similar name; nothing for a different person.
- Idempotency: the same key twice → one patient, the same `201` body; a different body → `422 IDEMPOTENCY_KEY_REUSED`; parallel same-key requests → one patient.
- Edit with a stale `version` → `409 VERSION_CONFLICT` (without the current version, §7.9); archive and unarchive; validation (blank names, future birth date, bad phone, over-long fields).
- Permissions: every role may read and manage patients (§5); none sees clinical data in a patient response.

### 12.4 Practitioners, directory, services (`test/practitioners.e2e-spec.ts`, `test/services.e2e-spec.ts`)
- Profile for an active member; refused for a removed one, for a Clinic B membership (`404`) and twice for the same member (`409`).
- Schedule replace: overlapping blocks refused, a Clinic B branch refused, times outside 00:00–24:00 refused; availability subtracts appointments and respects the branch zone.
- Directory: no emails, removed and suspended members absent, every role may read it.
- `GET /me` has `practitionerProfileId` in the right clinic and `null` in another; `membershipId` is the membership of the active clinic and `null` without one or when suspended.
- Services: unique names, price as a decimal string (`"500.00"`, not `500`), negative price refused, deactivate.

### 12.5 Appointments (`test/appointments.e2e-spec.ts`; **5.3, done**, [`04-appointments.md`](04-appointments.md) §11)
- Book, reschedule, check in, cancel, no-show (only after `startsAt`, with `TestClock`), wrong transitions `409 CONFLICT`.
- **Double booking:** an overlapping booking → `409 APPOINTMENT_OVERLAP`; back-to-back allowed; another practitioner allowed; a cancelled slot can be booked again; **10 parallel bookings of one slot → exactly one succeeds**, the others get `APPOINTMENT_OVERLAP`, never `500`.
- Walk-ins do not conflict with scheduled appointments.
- Day query: an appointment at 23:30 Manila time appears on that Manila date, not the UTC date; a branch with its own zone uses it; range limit 31 days.
- `NOT_A_PRACTITIONER`, `PATIENT_ARCHIVED`, a Clinic B patient or branch → `404`.
- Idempotent booking (as §12.3).
- Signing the linked encounter completes the appointment (in §12.6).

### 12.6 Encounters and prescriptions (`test/encounters.e2e-spec.ts`, `test/prescriptions.e2e-spec.ts`)
- Start from a checked-in appointment and as a walk-in; refused for a `scheduled` appointment and for another patient's appointment; one encounter per appointment.
- Nurse: records vitals and chief complaint; cannot write SOAP notes, diagnoses or prescriptions (`403`), cannot sign.
- Doctor: draft saving with versions (stale → `409`); diagnoses with and without ICD-10 codes; at most one primary; prescription with items (empty list, 31 items, missing generic name refused).
- Sign: only the encounter's practitioner (`403 NOT_ENCOUNTER_PRACTITIONER`); then every write → `409 RECORD_FINALIZED`; the prescriber snapshot is filled; the appointment is `completed`; later edits to the practitioner profile do not change the snapshot.
- Amend: appended, author recorded, original unchanged; void a draft; a voided encounter refuses changes.
- **Read logging:** each `GET /encounters/:id` and `GET /patients/:id/encounters` writes one audit row with the reader's membership; a reader without `encounters.read` (receptionist, owner without a clinical role) gets `403` and no row; if the audit insert fails, the request fails.
- Receptionist and clinic admin never see notes, vitals, diagnoses or prescriptions anywhere.

### 12.7 Contract fixes (`test/openapi-contract.e2e-spec.ts`, `test/tenancy-guards.e2e-spec.ts`)
- **5.0, done:** every route with a `:param` declares it in `docs/openapi.json` (required `string`, ids `uuid`); the committed contract equals the generated one.
- **5.0, done:** `X-Expected-Tenant-Id` equal (also in capitals) → normal answer; different → `409 TENANT_MISMATCH` and nothing written (a real `PATCH /tenant` leaves both clinics unchanged, and the same write succeeds with the right header); absent → unchanged; empty, malformed or repeated → refused; ignored on `@TenantNotRequired()` and public routes; `TENANT_NOT_SELECTED`, 401 and 403 keep their precedence; the answer names neither clinic; the CORS preflight allows the header (`cors-credentials.e2e-spec.ts`).

### 12.12 Idempotency (`test/idempotency.e2e-spec.ts`, `test/idempotency-store.e2e-spec.ts`, 5.0, done)
- Same key and body: the handler runs once, the replay has the same status and body; the record sits under the clinic and user; a different body or URL is `422 IDEMPOTENCY_KEY_REUSED`; no key, an empty key or an unmarked route behaves as before; invalid keys are `400 IDEMPOTENCY_KEY_INVALID`.
- Scope: another user, or the same user in another clinic, with the same key runs on its own and never sees the other's answer.
- Concurrency: ten identical requests at once run the handler exactly once; the others are `409 IDEMPOTENCY_KEY_IN_USE` with `Retry-After` or the same `201`; a retry after completion gets the stored answer.
- Failures are never stored: a crash (500) and a business error (`LAST_OWNER`, 409) run again on retry and keep their own `code`; an expired record or an expired lock is taken over.
- Authentication still comes first (401, nothing stored); the contract documents an optional `Idempotency-Key` header on marked routes only.
- The package's own **store contract suite** runs against `PostgresIdempotencyStore`, with 16 callers racing and time moved by shifting stored expiry timestamps (deterministic; see ADR-0016).
- The nightly cleanup (`cleanup.e2e-spec.ts`) deletes expired records and abandoned locks and keeps live ones.

### 12.8 Authorization matrix (`test/authorization-matrix.e2e-spec.ts`)
- Every new route is added to the pinned list; each of the five system roles gets `403 FORBIDDEN` exactly where §5 says, and passes the permission check elsewhere.

### 12.9 Isolation (`test/isolation-matrix.e2e-spec.ts`, **5.6, done**; `test/tenant-isolation.e2e-spec.ts` for tenants and branches)
- For **every** tenant route with an id in its path (45 in 5.6), a Clinic A user holding every permission sends a request that Clinic A's own record would accept, naming Clinic B's record, and gets `404 NOT_FOUND`; every Clinic B row of every registered tenant table (and its audit rows) is unchanged, and Clinic A's audit has no row about a Clinic B id. The suite lists the routes and fails for one it does not list. Clinic B's records are created through the API by Clinic B's own staff.
- Ids in a body or a query (booking with another clinic's patient, a list filtered by another clinic's practitioner) and user M's two memberships are tested in each resource's own suite.

### 12.10 Log hygiene (`test/request-id-and-logging.e2e-spec.ts` and each resource's suite; **done**)
- A patient name, a search term, a SOAP note, a diagnosis and a drug name never appear in captured logs, including on validation errors and `500`s. Each resource's suite checks its own data on success and on validation errors; `request-id-and-logging` (5.6) makes PostgreSQL refuse a patient row and checks that the logged `500` (with its stack) does not quote the row.

### 12.11 Existing suites
- `route-registry`, `architecture/*` (`patients` and the other new modules stay on the tenant client), `openapi-contract`, `dev-seed` and every Phase 1–4 suite stay green.

---

## 13. Milestones (each: tests first, then code, then the relevant suites)

| # | Milestone | Done when |
|---|---|---|
| M0 | Approvals (§17) and answers to Q8 that the rules depend on (§7.6, §7.8) | Decisions recorded in this file. **Partly done:** starting 5.0 applied the recommended option of D1, D2 (permissions), D6, D7, D10; the rest are answered by the sub-phase that needs them (Q8 before M5 and M6) |
| M1 | **Spike** (scratch, not committed): S1–S5 (§16) | **Done (2026-11-24).** Findings in §16; the plan was adjusted (GiST index, idempotency code names, `branch-day` validation) |
| M2 | **5.0 Foundations:** extensions migration, permission keys and grants, error codes, `update-with-version`, `branch-day`, idempotency (D6), `X-Expected-Tenant-Id` (D7), path parameters in the contract (D-30) | **Done (2026-11-24).** §12.1 (permissions and extensions part), §12.2 (`branch-day`, `update-with-version`), §12.7, §12.12 green; as built: §19 |
| M3 | **5.1 Patients** | **Done (2026-11-25).** §12.3 green; patients part of `docs/clinical-integration.md` written; as built: §19 |
| M4 | **5.2 Practitioners, directory, services** | §12.4 green; guide updated. **Done:** practitioners and directory 2026-11-25, services 2026-11-26 ([`04-services-catalog.md`](04-services-catalog.md)) |
| M5 | **5.3 Appointments** | **Done (2026-11-27).** §12.5 green; guide updated ([`04-appointments.md`](04-appointments.md) §15) |
| M5a | **5.4a Clinical summary** ([`04-clinical-history.md`](04-clinical-history.md)) | **Done (2026-12-15)**, built after M9; its own §11 green ([`04-clinical-history.md`](04-clinical-history.md) §15) |
| M6 | **5.4 Encounters** (without prescriptions) | **Done (2026-11-29).** §12.6 except prescriptions green; immutability part of §12.1 green ([`04-encounters.md`](04-encounters.md) §17) |
| M7 | **5.5 Prescriptions and ICD-10** (ICD-10 only with D8; prescriptions per [`04-prescriptions.md`](04-prescriptions.md) §14) | §12.6 prescriptions and [`04-prescriptions.md`](04-prescriptions.md) §12 green. **Done (2026-12-01)**: 5.5a, 5.5b, 5.5c and the ICD-10 lookup |
| M8 | Completion: the dev seed, authorization matrix and isolation matrix were extended sub-phase by sub-phase (§3.3); here they are reviewed as a whole, the seed is re-run twice, and log hygiene is added | **Done (2026-12-02).** §12.8–§12.11 green; `npm run db:seed:dev` twice creates nothing new |
| M9 | Docs (§15) and plan sync (`plan.md` and §19 "As Built") | **Done (2026-12-02).** Lint, format, typecheck, unit, e2e and Docker build green |

---

## 14. Phase 5 Completion Criteria (master plan §10, made testable)

- The full isolation matrix passes for every new resource (§12.9).
- Double booking is impossible under concurrent requests (§12.5, ten parallel bookings).
- Finalized encounters cannot be edited, only amended, through the API and through raw SQL by the runtime role (§12.1, §12.6).
- Every clinical mutation and every medical-record read is audited (§12.6).
- Every new route is in the authorization matrix with the §5 table (§12.8).

---

## 15. Documentation

- **New:** `docs/clinical-integration.md`, the frontend guide for patients, appointments and consultations (like `staff-management-integration.md`), written sub-phase by sub-phase.
- **Updated:** `docs/authorization.md` (twenty keys and the clinical-role split **done in 5.0**; `appointment.policy.ts` **done in 5.3**, `encounter.policy.ts` **done in 5.4**), `docs/error-codes.md` (5.0 codes done; each sub-phase adds its own), `docs/database.md` (extensions, the `immutable_unaccent` function, `idempotency_keys` and the search-index finding **done in 5.0**; exclusion constraint, triggers and the counter table with their sub-phases; the triggers **done in 5.4**), `docs/security-privacy.md` (idempotency records and the header **done in 5.0**; medical-record read logging and no-store on `/encounters` **done in 5.4**), `docs/api-conventions.md` (path parameters, `X-Expected-Tenant-Id`, `Idempotency-Key`, `version` **done in 5.0**; money as decimal strings **done in 5.2**), `docs/frontend-integration.md` (status table **updated in 5.0**; links and seeded data per sub-phase), `docs/openapi.json` (**regenerated in 5.0**), `README.md` (seed contents, per sub-phase).
- **ADRs:** ADR-0016 idempotency keys (**written in 5.0**), ADR-0015 immutable clinical records (service rule + trigger; **written in 5.4**), ADR-0017 medical-record access logging (**written in 5.4**). The consultation screens have their own guide, `docs/consultations-integration.md` (5.4), like appointments.
- `plan.md`: §0, §3.2 "as built" list, §6.2–§6.3, §7.7 endpoint list, §10 Phase 5, §15 (Q8, Q9 answers).

---

## 16. Spike (M1): assumptions confirmed before building

Run on 2026-11-24 in scratch databases and scratch scripts (nothing committed, scratch databases dropped). **All five assumptions hold, with the adjustments below.**

| # | Assumption | Result | What changes in the plan |
|---|---|---|---|
| S1 | `doctayo_owner` can create `pg_trgm`, `btree_gist` and `unaccent` on PostgreSQL 16.15 (local) and 17 (Docker); `unaccent` in a generated column; exclusion constraint on `int4range` | **Confirmed on 16 and 17.** `unaccent` directly in a generated column fails (`generation expression is not immutable`), as feared; a wrapper `immutable_unaccent(text)` (`LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT`, calling `public.unaccent('public.unaccent'::regdictionary, $1)`) works. Trigram match found "mria santos" for Maria and Mario. The `int4range` schedule constraint and the §7.4 appointment constraint behave as designed: back-to-back allowed, overlap refused, walk-ins and cancelled rows exempt | §4.3 lists the wrapper function. Its schema must be `public` (the `DATABASE_SCHEMA` default) |
| S2 | How `23P01` and a trigger `RAISE` arrive through Prisma 7.10.1 + `@prisma/adapter-pg` | **Two shapes, one place for the SQLSTATE.** Raw `$queryRaw`/`$executeRaw`: `PrismaClientKnownRequestError` code `P2010`. Typed calls (`create`, `update`, inside or outside `$transaction`): code `P2039` for an exclusion violation (`23P01`) and for a trigger `RAISE` (`P0001`), `P2002` for a unique index (the same as today). In every shape the SQLSTATE is `meta.driverAdapterError.cause.originalCode` (a raw `DriverAdapterError` carries it at `cause.originalCode`); the constraint or index name is only in `cause.originalMessage` (exclusion) or `meta.driverAdapterError.cause.constraint` (unique); a `RAISE`'s `HINT` arrives as `cause.hint` | One helper `getPostgresErrorCode(error)` in `src/common/errors/` reads all shapes; services map `23P01` to `APPOINTMENT_OVERLAP` by constraint name and `P0001` with hint `RECORD_FINALIZED` to `RECORD_FINALIZED` (§7.4, §7.7). The trigger `RAISE` uses `HINT = 'RECORD_FINALIZED'` so the code is not guessed from message text |
| S3 | `@nestjs/idempotency`: storage, scoping, concurrency, licence, maturity | **Adopt it (D6 positive).** 0.0.4, MIT, no third-party dependencies, pre-1.0 (pin exactly, like the mail and outbox packages). Storage is a pluggable `IdempotencyStore` of four atomic compare-and-set methods (`acquire`, `complete`, `release`, `extend`) that suits `INSERT ... ON CONFLICT` and `UPDATE ... WHERE owner = ? AND expires_at > now()`; the default is in memory and **refuses to start in production without a registered store**. `scope` runs after the guards, so the key is namespaced by tenant and user. It fingerprints method, URL, scope and body, so the same key with another body is `422`. Errors are plain `HttpException`s with a `code` field, which `toApiError` maps | **Code names follow the package:** `IDEMPOTENCY_KEY_REUSED` (422, as planned), `IDEMPOTENCY_KEY_IN_USE` (409, with `Retry-After`; replaces the planned `IDEMPOTENCY_IN_PROGRESS`), plus `IDEMPOTENCY_KEY_INVALID` (400: not 1–255 printable ASCII characters). Our own store `PostgresIdempotencyStore` over an `idempotency_keys` table (§4.1); `IDEMPOTENCY_RECORD_UNREADABLE` is mapped to `INTERNAL_ERROR` (it needs encryption, which is not enabled) |
| S4 | Trigram search p95 under 100 ms (50 000 patients per clinic, 20 clinics = 1 000 000 rows) | **A plain GIN trigram index just passes and degrades with total rows:** p95 80–97 ms, because the index is not split by clinic (about 18 000 candidates from all clinics, then filtered to one). **A composite GiST index `(tenant_id, search_name gist_trgm_ops)` is ten times faster:** p95 9–13 ms for full name, one typo and a three-letter prefix, and it does not grow with the other clinics' data | §4.1 and §4.3 use `CREATE INDEX ... USING gist (tenant_id, search_name gist_trgm_ops)` (needs `btree_gist`, already installed) instead of a GIN index. The patient-number and phone lookups stay on btree indexes |
| S5 | `@date-fns/tz` gives correct local-midnight intervals | **Confirmed.** Manila 24 h; New York 23 h (2026-03-08) and 25 h (2026-11-01); Lord Howe 24.5 h (a 30-minute shift). Two traps: an impossible date (`2026-02-30`) silently rolls over to 2 March, and an unknown zone throws `RangeError` | `branch-day` validates `YYYY-MM-DD` as a real calendar date and the zone itself, and returns a `DomainError` (`VALIDATION_FAILED` at the HTTP edge) for both; §12.2 tests them. Installed as `@date-fns/tz` 1.5.0 (exact) |

---

## 17. Decisions (`REQUIRES APPROVAL`)

- **D1 — Split into six sub-phases (§3.3), each shipped to the frontend on its own. (Applied: 5.0 was started on this basis.)** Alternative: one delivery at the end of the phase.
- **D2 — Clinical data only for clinical roles. (Applied in 5.0 as the permission grants; to be confirmed by clinicians with Q8.)** Owners, clinic admins and receptionists get no `encounters.*` permission; a doctor-owner holds both roles. Alternative: give owners `encounters.read` (simpler for small clinics, but every owner who is not a clinician could read every record).
- **D3 — A database trigger as the immutability backstop (§7.7)**, in addition to the service rule. (Applied in 5.4: ADR-0015.) Alternative: the service rule only (simpler migrations, but a future bug could alter a signed record).
- **D4 — Walk-ins are appointments of kind `walk_in` that never take a slot (§7.4).** Fits clinics that mix booked and walk-in patients without a queue system. Alternative: walk-ins only as encounters without an appointment (then reception has no list of who is waiting).
- **D5 — Schedules and availability are informational; booking outside the schedule is allowed.** Front desks book overtime and special cases. Alternative: refuse bookings outside the schedule (needs an override flag and more rules).
- **D6 — Idempotency through `@nestjs/idempotency` if spike S3 is positive, otherwise our own interceptor and table. (Applied in 5.0: S3 was positive; ADR-0016.)** Alternative: no idempotency in Phase 5 (the duplicate-patient check helps, but double taps would still book twice).
- **D7 — (Applied in 5.0.) Add `X-Expected-Tenant-Id` (frontend D-1) now**, before clinical writes exist. Alternative: rely on the client's own checks.
- **D8 — ICD-10 lookup: build the table, search endpoint and a loader script that reads a file the product owner supplies;** commit no code list (the WHO ICD-10 that PhilHealth uses is licensed; the US ICD-10-CM is published free by the CDC but differs). Diagnoses work without it (free text and an optional code). Alternative: skip the lookup in Phase 5. **(Approved 2026-12-01 with the ICD-10-CM list; built in 5.5, ADR-0019. The loader reads the CDC's order file, not a CSV: §19.)**
- **D9 — Medical-record reads are logged synchronously, and a failed log fails the read;** every draft save is audited (settled for 5.4 by plans/04-encounters E12, approved 2026-11-29: one row per save that changed something). (Applied in 5.4: ADR-0017.) Alternative: log reads asynchronously (faster, but a record could be read unlogged), or coalesce draft-save audit rows.
- **D10 — (Applied in 5.0.) Add `@date-fns/tz`** for branch-day intervals. Alternative: compute the interval in SQL with `AT TIME ZONE` (no dependency, but raw SQL in the query module).
- **D11 — Money as a decimal string (`"500.00"`), currency fixed to `PHP`** (frontend D-12). Alternative: integer centavos.
- **D12 — Our own Philippine-first phone normaliser** (§7.10). Alternative: `libphonenumber-js` (complete, but larger than the need).
- **D13 — Keep RLS deferred to the Phase 7 spike (Q2).** The new tables are RLS-ready. Alternative: RLS on clinical tables now (more migration work and a per-request `SET` of the tenant).
- **D14 — Record the §3.2 deferrals in `later.md`** (queue and TV display, per-branch prices, attachments, S2 prescriptions, a default branch for non-practitioner staff) with new ids once approved. S2 prescriptions were recorded as `TODO-LATER L-36` by plans/04-prescriptions P15 (2026-12-01); the others still wait for D14.
- **D15 — Every practitioner is a member with an account (Q9 keeps its assumption).** Visiting doctors get an invitation. Alternative: practitioner profiles without a membership (bookable but unable to sign; contradicts D2's signing rule).

### Domain questions for clinicians (Q8, needed before M5 and M6)

1. Which fields must a signed consultation contain (an assessment, at least one diagnosis)? (§7.8)
2. Are the vital-sign ranges in §7.6 right for typing-error checks?
3. Who may start an encounter and record vitals: nurse and doctor only, or also reception (for weight and temperature at the desk)?
4. Must prescriptions follow the Generics Act format beyond "generic name required" (e.g. generic name printed above the brand)? Expanded into seven questions in [`04-prescriptions.md`](04-prescriptions.md) §16.
5. What appointment length do clinics use by default, and do they need to block whole days (leave, holidays) in Phase 5?

---

## 18. Risks

| Risk | Mitigation |
|---|---|
| A cross-tenant leak through the raw search query (the tenant client does not cover raw SQL) | The query reads the tenant from `RequestContext` itself and writes it into the SQL (§7.2); an isolation test searches for a Clinic B name |
| A signed record changed by a later bug | Trigger backstop (D3) and a raw-SQL test as the runtime role |
| Audit volume from read logging and draft saves | Index `(tenant_id, occurred_at)`; measure in the spike; coalescing is the fallback (D9) |
| Clinicians disagree with the role split or rules | Q8 answered before M5; permissions are data, so a template change is one migration |
| Extensions unavailable on the managed database chosen later (Q4) | `pg_trgm`, `btree_gist` and `unaccent` are on the AWS RDS supported list (to be confirmed against the chosen provider before Phase 7) |
| Exclusion-constraint errors surface as `500` | Spike S2; the concurrency test expects only `201` and `409` |
| The frontend starts before a sub-phase's contract is stable | Each sub-phase publishes `openapi.json` and its guide section only when its tests are green |

---

## 19. As Built

### Sub-phase 5.0 — foundations (M1–M2), 2026-11-24

**Built and verified:** extensions and the `immutable_unaccent` function; the `idempotency_keys` table with its store, module, decorator and cleanup; the thirteen clinical permissions with the D2 role split; the five Phase 5.0 error codes; `X-Expected-Tenant-Id`; uuid path parameters in the contract; `updateWithVersion`; `getBranchDayInterval`. Migrations `20261124000000_clinical_foundations` and `20261124000100_clinical_permissions`. Tests: §12.1 (5.0 part), §12.2, §12.7, §12.12. ADR-0016. `later.md` L-28.

**Deviations from this plan, and why:**

1. **Two migrations, not one.** The plan said one migration per sub-phase. The permission grants are a separate, idempotent migration so a test can run exactly that SQL again against a clinic stripped of the new grants (§12.1) without re-running the table and function DDL.
2. **Idempotency error codes follow the package.** `IDEMPOTENCY_KEY_IN_USE` (409) replaces the drafted `IDEMPOTENCY_IN_PROGRESS`; `IDEMPOTENCY_KEY_INVALID` (400) is new. The package's other codes are mapped to `BAD_REQUEST` and `INTERNAL_ERROR` and cannot normally occur.
3. **Only successful requests are remembered** (`storeIf: status < 300`), not "the first request's status and body" in general. Found while reading the package: it stores a `DomainError` (which carries a numeric 4xx `status`) as Nest's generic exception for that status, so a replay would have turned `LAST_OWNER` into plain `CONFLICT`.
4. **`idempotency_keys` shape.** The drafted columns (`tenant_id`, `principal_user_id`, `request_hash`, `status_code`, `response_body`) are replaced by the package's own model: `key` (scope included), `owner` (a text fencing token, not a UUID), `fingerprint`, `response` (text: `jsonb` refuses `\u0000`), `expires_at`. Keys longer than a btree entry allows are stored as their SHA-256 digest (the package contract allows any string).
5. **`VERSION_CONFLICT` does not carry the current `version`** (§7.9). The frontend never asked for it and the client reloads the record to merge.
6. **Patient search index is GiST, not GIN** (spike S4, §16): `(tenant_id, search_name gist_trgm_ops)`. Applied when the patients table is created in 5.1.
7. **Error codes are added by the sub-phase that produces them** (§10), not all in 5.0, following the master plan §6 rule. `getPostgresErrorCode` (spike S2) likewise waits for its first user (5.2).
8. **`branch-day`'s time zone is not validation input.** An invalid zone throws `RangeError` (a programming or data error); only the `YYYY-MM-DD` date is user input and fails with `VALIDATION_FAILED`.
9. **Seed data and the authorization and isolation matrices are extended per sub-phase** (§3.3, M8), not all in 5.6, so the frontend finds data as soon as its sub-phase ships.
10. **Existing tests changed because requirements changed (D2):** `tenant-onboarding` (the owner no longer holds every key: it holds all but the four `encounters.*` keys), and `auth-me`, `dev-seed`, `invitations` and `tenancy-guards` now read the role templates (`permissionsOfRole`) instead of repeating a literal permission list. No assertion was weakened: each now states the same fact, derived from the source of truth that `catalog.spec.ts` pins independently.

**Verified (2026-11-24):** `npm run lint`, `format:check`, `typecheck` clean; unit tests and the whole e2e suite green; `prisma migrate diff` of the migrated database against the schema is empty; the extension and index findings in §16 were measured on PostgreSQL 16.15 (local) and 17 (Docker).

**Not verified:** the GitHub Actions run, the Docker `migrate` image with the new migrations (`docker compose run --rm --build migrate`) and the production build against a TLS database were not executed in this change. The extensions were confirmed on stock PostgreSQL 16 and 17 only, not on a managed database (Q4, before Phase 7).

**Environment note:** the e2e store-contract suite moves time by shifting stored expiry timestamps instead of sleeping, because this development machine (WSL2) occasionally stalls for about a second, which made a real-time version flaky (ADR-0016).

### Sub-phase 5.1 — patients (M3), 2026-11-25

**Built and verified:** migration `20261125000000_patients` (`patient_sex`, `tenant_counters`, `patients` with the generated `search_name` and the composite GiST index, check constraints, no `DELETE` for the runtime role); `patients.prisma`; the six `/patients` endpoints (§6.1) in `modules/patients/` (`registration/`, `records/`, `search/`, `dto/`, `phone-number.ts`); `PatientNameSearch` in `src/prisma/`; `Patient` and `TenantCounter` in the tenant client and registry; `no-store` on `/patients*`; sample patients in the dev seed; `docs/clinical-integration.md` (patients part). Tests: `phone-number.spec.ts`, `patient-number.spec.ts`, `patients.e2e-spec.ts` (112), the patients section of `clinical-schema.e2e-spec.ts`, the sample patients in `dev-seed.e2e-spec.ts`, six rows in the authorization matrix, and the existing registry, contract and architecture suites.

**Deviations from this plan, and why:**

1. **The counter is created on first use only**, not "at onboarding and lazily" (§7.1): `ON CONFLICT DO NOTHING` inside the registration transaction is race-free and needs no onboarding change or backfill.
2. **Word-start matching** was added to the name search (§7.2): any word of the name may start the text ("cruz" finds "Juan Dela Cruz"). The drafted rule matched only the start of the whole name, which would have missed last-name searches.
3. **The Prisma model carries the search index in full** (`@@index([tenantId(ops: raw("gist_uuid_ops")), searchName(ops: raw("gist_trgm_ops"))], type: Gist)`) and `searchName` is `String?` with `dbgenerated()`. Without them `prisma migrate dev` would generate a migration that drops the index and sets the generated column `NOT NULL` (found with `prisma migrate diff`; it is empty now).
4. **Possible duplicates** need first name, last name and birth date together for the name rule (a name alone is too weak a signal), ignore a phone that is not a usable number instead of refusing it (the form may be half typed), and include archived patients.
5. **Archived patients can still be edited** (corrections), and are still readable by id; only lists and searches hide them. `PATIENT_ARCHIVED` stays reserved for booking and starting consultations (5.3, 5.4).
6. **The runtime role has no `DELETE` on `patients`** (patients are archived, never deleted), tested as that role. Not in the draft's list of revokes.
7. **Isolation checks for patients live in `patients.e2e-spec.ts`**, not in `tenant-isolation.e2e-spec.ts`: that suite is about tenants and branches. 5.6 added the shared isolation matrix (`isolation-matrix.e2e-spec.ts`, §12.9), which now covers every route with an id; the search and body-id checks stay in this suite. The authorization matrix has the six new rows.
8. **The audit entry lists only the fields the caller sent** (`suppliedColumns`). A validated body object carries every declared field as `undefined`, so `Object.keys(dto)` would list them all. Branches still do this: `TODO-LATER L-29`.
9. **The seed supplies phones in E.164**: it calls the service directly, which trusts validated input; the database check constraint caught a local-format number during development.
10. **`DELETE` is not the only thing the database refuses**: the phone, number-format and archive-pair rules are check constraints as well as DTO rules, so a future code path that skips the DTO cannot store bad data.

**Verified (2026-11-25):** lint, format check and typecheck clean; unit tests and the whole e2e suite green; `prisma migrate diff` empty; the 20-way parallel registration gives P-000001 to P-000020; search was measured in spike S4 (the index is the one measured there), not re-measured on the built table.

**Not verified:** the GitHub Actions run and the Docker `migrate` image with the new migration; search latency through the built endpoint on a large data set.

**Fixed later (2026-12-01, after the ICD-10 lookup):** the name search and the possible-duplicates check normalised the search text with `regexp_replace(..., '\s+', ...)` written inside a tagged template, which reaches SQL as `'s+'`: every `s` became a space before matching. Fuzzy matches usually still worked ("Maria Santos"), but a prefix such as "sant" found nothing, and an exact "Jesus Sisson" on the same birth date was not reported as a possible duplicate. The regex is now written `'\\s+'`; regression tests in `patients.e2e-spec.ts` cover both. `patients.search_name` itself (built by the migration's SQL) was always right, so no data changes.

### Sub-phase 5.2, first half — practitioners and directory (§6.2), 2026-11-25

**Built and verified:** migration `20261125000100_practitioners`; `practitioners.prisma`; `modules/practitioners/` (`profiles/`, `schedules/`, `directory/`, `dto/`, two controllers); the six endpoints of §6.2; `GET /me` `practitionerProfileId`; `no-store` on `/directory`; both models in the tenant client and registry; sample practitioners in the dev seed; the clinical guide. Tests: `schedule-blocks.spec.ts`, `practitioners.e2e-spec.ts` (58), the practitioner parts of `clinical-schema` and `dev-seed`, six authorization-matrix rows. The services catalog (§6.3) followed on 2026-11-26 (below).

**Deviations from this plan, and why:**

1. **Schedule times are minutes of the day** (`start_minute`, `end_minute`), not `time` columns: Prisma maps `time` to a date in 1970 and cannot express `24:00`. The API speaks `HH:mm`.
2. **The schedule body is `{ blocks: [...] }`**, not a bare array, so the global validation pipe validates and reports each block (`blocks[1].startsAt`). At most 50 blocks.
3. **Concurrent replacements are serialised by locking the profile row** (it is updated first in the transaction), not by serializable retries or by mapping the constraint error. The exclusion constraint is the backstop.
4. **The directory also returns `practitioner.isActive`**: without it an administrator could not find a deactivated profile to reactivate it. `practitionersOnly` and `branchId` list active profiles only.
5. **`branchId` on the directory means "practitioners scheduled at this branch"**: staff have no branch assignment (D14).
6. **Availability was the schedule alone** until appointments arrived (5.3 now subtracts booked slots); back-to-back blocks are merged; hours skipped by daylight saving disappear.
7. **There is no `GET /practitioners` list**: the directory covers it (§5 mentions a "practitioner list" for `directory.read`).
8. **Isolation checks live in `practitioners.e2e-spec.ts`** (as for patients).
9. **D5 and D15 applied** as recommended: schedules are informational, and a practitioner is always a member.

**Verified (2026-11-25):** lint, format check, typecheck, unit and e2e suites green; `prisma migrate diff` empty. **Not verified:** the GitHub Actions run and the Docker `migrate` image with the new migration.

### Sub-phase 5.2, second half — services catalog (§6.3), 2026-11-26

Built and verified; M4 is done. Details, deviations and what was not verified: [`04-services-catalog.md`](04-services-catalog.md) §13. Beyond §6.3 as first written: every clinic has a default service, names are unique ignoring case, and the list is paginated.

### Sub-phase 5.3 — appointments (M5), 2026-11-27

Built and verified. Details, deviations and what was not verified: [`04-appointments.md`](04-appointments.md) §15.

### Sub-phase 5.4 — encounters (M6), 2026-11-29

Built and verified, without prescriptions and ICD-10 lookup (5.5). Details, deviations and what was not verified: [`04-encounters.md`](04-encounters.md) §17. Beyond §6.5 as first written: one non-voided encounter per appointment, a summary list `GET /encounters`, every write answering with the whole encounter (removals `200`, not `204`), and the dev seed's nurse account. Q8 items 1–3 were unanswered and are built as assumptions (§17 of the child plan, §14). `npm run db:test:reset` was found not to work (`TODO-LATER L-35`).

### Sub-phase 5.5a — prescriptions in the consultation (part of M7), 2026-12-01

Built and verified: writing a prescription in a draft consultation (`PUT`/`DELETE /encounters/:encounterId/prescription`) and issuing it when the consultation is signed (a per-clinic `RX-` number and a snapshot of prescriber, clinic, branch and patient), the tables `prescriptions` and `prescription_items` with the immutability trigger of §7.7 attached, and `PRESCRIBER_DETAILS_MISSING`. Templates, printing and stored signatures are 5.5b and 5.5c. Details, deviations (a shared `EncounterDraftWriter`, the profile read through the encounter in 5.5a, assumptions for the open prescription questions) and what was not verified: [`04-prescriptions.md`](04-prescriptions.md) §17.

### Sub-phase 5.5b — prescription templates and printing (part of M7), 2026-12-01

Built and verified: each doctor's prescription template (`GET`/`PUT /practitioners/:profileId/prescription-template`, a specimen preview), the branch phone, and the print document (`GET /encounters/:encounterId/prescription/print`: a draft preview from live data, an issued prescription from its snapshot only; logged), with the template lines and the doctor's hours copied at signing, and `NOT_PROFILE_OWNER`. The stored signature is 5.5c. Details and deviations (the template routes declare `directory.read` and the service applies the "own or manager" rule; the preview route sits in the encounters module): [`04-prescriptions.md`](04-prescriptions.md) §17.

### Sub-phase 5.5c — stored signatures (part of M7), 2026-12-01

Built and verified: each doctor's stored signature (`GET`/`PUT`/`DELETE /practitioners/:profileId/signature`; only the doctor sees or stores it, with the password again; a manager may only remove it), placed on prescriptions signed while the template embeds it, refused with `SIGNATURE_MISSING` when none is stored, and printed from the signature the prescription was issued with (ADR-0018). The prescription half of 5.5 is complete; the ICD-10 lookup (§6.7, D8) followed the same day (below). Details and deviations (a shared `CurrentPasswordService`; a wrong password is throttled, not counted toward lockout): [`04-prescriptions.md`](04-prescriptions.md) §17.

### Sub-phase 5.5 — ICD-10 lookup (completes M7), 2026-12-01

Built and verified: the global `icd10_codes` table (migration `20261204000000_icd10_codes`), `GET /icd10-codes?q=` (`reference.read`), `modules/reference`, and `npm run icd10:load -- <file>`, which loads the CDC's ICD-10-CM order file with the owner role. ADR-0019. Tests: unit (`icd10-code`, `icd10-search-text`, `icd10-order-file`, against a 50-line fixture of real 2026 lines in `test/fixtures/`), `test/icd10-codes.e2e-spec.ts` (search, validation, access for every role, loading, table grants and checks), one authorization-matrix row, and diagnosis-format cases in `encounters` and `clinical-schema`.

**Deviations from this plan, and why:**

1. **The list is ICD-10-CM** (the product owner's choice for D8), so the code format changes: the 2026 file has codes with a letter in the **third** place (`C4A.0`, 594 lines) and, new in 2026, in the **second** (`QA0.0101`, 20 lines). The shared `ICD10_CODE_PATTERN` (`modules/reference/icd10/icd10-code.ts`) accepts these three shapes, and the migration widens `diagnoses_icd10_code_check` to match, so a code picked from the search can be saved. `XYZ` and the other refused shapes stay refused.
2. **The loader reads the CDC's fixed-column order file**, not a CSV: that is the file the CDC publishes, so nobody has to convert it. It refuses the whole file, naming the line, on anything unexpected, and replaces the table in one transaction, then runs `ANALYZE` (the runtime role cannot). The file is not committed (about 98 000 codes, 25 MB).
3. **`is_complete`** (not in the drafted columns) carries the file's "valid for submission" flag, so the frontend can tell a heading (`J06`) from a complete code (`J06.9`).
4. **Code-prefix search uses a GIN trigram index on `code`**, not a `text_pattern_ops` btree: Prisma does not keep the btree operator class in sync (`migrate diff` was not empty), and the trigram index also serves `LIKE 'J06%'`.
5. **Text shaped like a code that starts no code** (`B12`, `A1C`) falls back to the description search, so "vitamin B12" style words still work.
6. **`modules/reference` joins the unscoped-Prisma allow-list** (architecture test): the table is global, like the permission catalog; the runtime role's read-only grant is the backstop.

**Found while building:** `src/prisma/patient-name-search.ts` (5.1) wrote `'\s+'` inside a tagged template, which reaches SQL as `'s+'`, so the search text lost every `s` before matching. The ICD-10 query uses `'\\s+'`; the patient search was fixed right after, in its own change (see 5.1 above, "Fixed later").

**Measured** (local Docker PostgreSQL 17, the full 2026 list of 98 186 codes): loading takes about 6 s; a code-prefix search about 5 ms; description searches 1–11 ms, except common multi-word text such as "fracture of femur" (about 0.4 s). Abbreviations (`UTI`) find nothing useful. Both are `TODO-LATER L-42`.

**Not verified:** loading in Docker or CI; the frontend typeahead; whether clinicians accept ICD-10-CM codes where PhilHealth uses WHO ICD-10 (plan.md §15 item 8). The licence statement (free of charge, treated as public domain by D8) was not checked for use outside the US.

### Sub-phase 5.6 — completion (M8–M9), 2026-12-02

Built and verified:
- **Isolation matrix** (`test/isolation-matrix.e2e-spec.ts`, §12.9): every tenant route with an id in its path (45). A Clinic A user holding the owner and doctor roles (every tenant permission) sends each one a request that its own clinic's record would accept, naming a Clinic B record that Clinic B's staff created through the API. Every case answers `404 NOT_FOUND`, leaves every row of Clinic B in every registered tenant table and its audit rows unchanged, and adds no Clinic A audit row about a Clinic B id. A first test fails for a route with an id that the suite does not list. It was shown to fail both ways: with a route left out, and with Clinic B's own user as the caller (40 of 44 cases then answered 2xx; the other four were explained, and the three that name a branch answered 200 with the caller's own branch).
- **The seed as a whole** (`test/dev-seed.e2e-spec.ts`): a second run adds no row to any registered tenant table, `users` or `audit_logs`. `npm run db:seed:dev` was run twice on the development database.
- **Log hygiene for `500`s** (`test/request-id-and-logging.e2e-spec.ts`, §12.10): a temporary check constraint makes PostgreSQL refuse a patient row; the request answers `500 INTERNAL_ERROR`, the error is logged with its request id and stack, and neither the log nor the response contains the patient's name, phone or allergies.
- **Authorization matrix** (§12.8): reviewed; it already listed every tenant route (it fails for an unlisted one), so nothing was added.
- **Docs and plans** (M9): this plan, `plan.md` (status, §0, test layout, §10 Phase 5, §11.6), `README.md`, `docs/multitenancy.md` (adding a model or route). `docs/openapi.json` is unchanged (re-exported, no difference).

**Deviations from this plan, and why:**

1. **The isolation matrix is a new suite**, not an extension of `tenant-isolation.e2e-spec.ts` (§12.9 named that file). That suite tests tenants and branches in depth with its own fixture; the matrix needs Clinic B's clinical records and runs every route the same way, like the authorization matrix.
2. **Only ids in the path are in the matrix.** Ids in a body or a query (booking another clinic's patient, filtering a list by another clinic's practitioner) stay in each resource's suite, where they were already tested; a generic request cannot know which body field holds an id.
3. **The log-hygiene `500` check found no leak.** Prisma's message for a refused row names the constraint and quotes our source line, not the row (PostgreSQL's "Failing row contains" detail is not in it). The test was written to fail if that changes; no code changed.
4. **Found while reviewing the seed:** the summary `npm run db:seed:dev` prints still called the doctor a "read-only role", left out the nurse, and did not mention the services, appointments, consultations, prescription template and signature it seeds. `scripts/db/seed-dev.mjs` now lists them. The summary has no test (the script only prints).

**Verification:** lint, format check, build and typecheck clean; unit 653/653; e2e 1481/1482 (the one failure is the `me-profile` "TOKEN_INVALID" test, which failed before this phase too); `prisma migrate diff` empty; `docker build` of the runtime and `migrate` targets succeeded locally.

**Not verified:** the GitHub Actions run; starting the built image against a database; the frontend against the reviewed seed.

### Sub-phase 5.4a — clinical summary (M5a), 2026-12-15

Approved and built after 5.6; detailed, with its deviations and verification, in [`04-clinical-history.md`](04-clinical-history.md) §15. In short: allergies (with the derived allergy state and the "no known allergies" confirmation), conditions, medications and past, family and social history per patient, never edited or deleted (column grants, ADR-0020); one logged, unpaginated summary read; thirteen routes under `/patients/:patientId` reusing the `encounters.*` permissions (H2); `patients.allergies` moved into the summary and removed from the patient API (a breaking change for the frontend). The isolation matrix of 5.6 now covers 58 routes with an id, the authorization matrix the thirteen new routes. The one-step links from a diagnosis or a prescription item are `TODO-LATER L-43`.
