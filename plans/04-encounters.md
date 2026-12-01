# Plan 04 · §6.5 — Encounters (sub-phase 5.4)

> **Parent:** [`04-core-clinic-apis.md`](04-core-clinic-apis.md) §6.5 (and §4.1, §7.6–§7.9, §8, §9, §10, §12.1, §12.6, M6). The parent stays the source of truth for Phase 5; this plan details sub-phase 5.4 and settles what the parent leaves open.
> **Status:** **Implemented (2026-11-29).** E1–E14 approved as recommended the same day (§14). The clinician questions Q8 items 1–3 (parent §17) are still unanswered; their recommended answers are built and recorded as assumptions (§14). What was built and where it differs from this plan: §17.
> **Closes:** milestone **M6** of the parent (encounters without prescriptions; prescriptions and ICD-10 are 5.5, M7). It unblocks frontend Phase 10 (consultations, frontend request D-15, without prescriptions and ICD-10 search).
> **Order with 5.4a:** this plan works whether or not the proposed clinical summary ([`04-clinical-history.md`](04-clinical-history.md)) is built first. What changes if it is: §15.

Statements marked **(verified)** were checked against the repository on 2026-11-29. §2 describes the repository **before** the work; the rest describes what was built (§17 lists where it differs from the first draft).

---

## 1. Goal

A doctor and a nurse can run a consultation from arrival to signature:

- the nurse (or the doctor) starts the consultation for a checked-in patient and records the chief complaint and vital signs;
- the doctor writes SOAP notes that are saved on the server every few seconds, so a long note is never lost and never stored on the device (frontend D-15);
- the doctor records diagnoses, ICD-10 coded where they know the code;
- the doctor signs. From then on the record cannot change, through the API or by any SQL the application role can run. A correction is an **amendment**, added beside the original;
- a consultation started by mistake is voided, with a reason, never deleted;
- every read of a medical record is logged with who read it, and only clinical roles can read one.

## 2. Baseline (verified): what already exists

| Piece | Where | Use here |
|---|---|---|
| Keys `encounters.read`, `.intake`, `.document`, `.sign`; doctor holds all four, nurse holds `read` and `intake`; owner, clinic admin and receptionist hold none (D2) | `src/modules/access-control/catalog.ts` (`MEDICAL_RECORD_PERMISSIONS`, `ROLE_TEMPLATES`), migration `clinical_permissions` | Used as they are; no permission migration |
| `PermissionsGuard` requires **every** listed key; `RequestContext.permissions` exposes the caller's keys to services | `src/common/guards/permissions.guard.ts`, `src/context/request-context.ts` | The field-level split of `PATCH /encounters/:id` (§5.2) |
| `TENANT_OWNED_MODELS` (12 models today) and `TenantPrismaService`; `AuditLog` is append-only through the tenant client | `src/prisma/tenant-owned-models.ts` | Four new models join both |
| `updateWithVersion` (`VERSION_CONFLICT`, no current version in the body) | `src/common/versioning/update-with-version.ts` (its comment already names encounters) | Draft saving, sign, void, every child write (§8) |
| `getPostgresErrorCode`, `getPostgresErrorMessage`; they read `originalCode` and `originalMessage` only, **not** the `hint` that spike S2 found on a trigger `RAISE` | `src/common/errors/postgres-error.ts` | Gains `getPostgresErrorHint` (§8) |
| `AuditService.recordAuditEntry(db, entry)`, field names only; `changedFieldNames` | `src/modules/audit/audit.service.ts` | Write audit and read logging (§9) |
| `@IdempotentRoute()`, `PostgresIdempotencyStore` (successful answers only, 24 h) | `src/common/decorators/`, `src/modules/idempotency/` | Three creating routes (§5.4) |
| `Clock` and `TestClock` (`setTime`, added in 5.3) | `src/common/security/clock.ts`, `test/support/test-clock.ts` | `startedAt`, `measuredAt` limits, `finalizedAt` |
| Appointment statuses include `completed`, with no producer yet; `assertTransitionAllowed` handles `check_in`, `cancel`, `no_show` only ("Completing arrives with consultations (5.4)") | `prisma/schema/appointments.prisma`, `src/modules/appointments/lifecycle/appointment.policy.ts` | Signing completes the appointment (§7) |
| `NOT_A_PRACTITIONER` (422) and `PATIENT_ARCHIVED` (409) exist since 5.3; `RECORD_FINALIZED`, `NOT_ENCOUNTER_PRACTITIONER`, `ENCOUNTER_INCOMPLETE` do not | `src/common/errors/error-codes.ts` | Reused, and three new codes (§10) |
| Migrations revoke `DELETE` from `doctayo_app` per table (`patients`, `practitioner_profiles`, `services`, `appointments`) and `UPDATE, DELETE, TRUNCATE` on `audit_logs`; **no trigger exists in any migration yet** | `prisma/migrations/*/migration.sql` | §4 raw SQL; the first triggers of the project |
| `NO_STORE_PATH_PREFIXES` covers `/patients` (so `/patients/:id/encounters`), not `/encounters`; its comment says "later: encounters" | `src/app.setup.ts` | Add `/encounters` |
| Dev seed accounts: owner, receptionist, clinic admin, doctor, platform admin, a second clinic's owner, a two-clinic member. **No nurse** | `src/dev/seed.ts` (`DEV_SEED`) | A nurse account is added (§13, E13) |
| `docs/openapi.json` has **69 operations** | counted 2026-11-29 | 69 → 82 (§13) |
| ADR numbers 0015 (immutable clinical records) and 0017 (medical-record access logging) are reserved for 5.4; 0016 exists | `docs/adr/`, parent §15 | Written with this sub-phase |
| The master plan names the action `POST /encounters/:encounterId/finalize` and `POST …/prescriptions`; the parent names it `…/sign` | `plan.md` (§7 examples and route list), parent §6.5 | E1 settles it; `plan.md` is aligned in the same change |

## 3. Scope

**In:** the tables `encounters`, `vital_signs`, `diagnoses`, `encounter_amendments` with their checks, grants and immutability triggers; the thirteen operations of §5; the encounter state machine and rules (§6, §7); signing completes the linked appointment; medical-record read logging; the three new error codes; dev-seed consultations and a nurse account; `docs/openapi.json`; a frontend guide; ADR-0015 and ADR-0017; the docs and plan sync of §13.

**Out:**
- **Prescriptions and the prescriber snapshot** (5.5, parent §6.6). The sign transaction leaves a marked place for the snapshot (§8); 5.5 fills it.
- **ICD-10 lookup** (built in 5.5: `GET /icd10-codes`, ADR-0019). A diagnosis code stays checked for format only, never against the list.
- Attachments, dangerous-drug prescriptions (parent §3.2, D14).
- A reminder or list for drafts left unsigned at the end of the day beyond the `status=draft` filter of §5.1: `TODO-LATER L-33` (E14).
- Backdated consultations (paper records): `TODO-LATER L-34` (E14); 5.4a handles older history if approved (its H5).
- Editing or deleting an amendment; un-signing; un-voiding. Never planned (master plan §6.5).

## 4. Data model

New schema file `prisma/schema/encounters.prisma`; enum `EncounterStatus` (`encounter_status`: `draft`, `finalized`, `voided`); migration `<timestamp>_encounters`. Every table: `id` uuid v7, `tenant_id`, `UNIQUE(tenant_id, id)`, composite FKs to tenant-owned parents, indexes leading with `tenant_id`, `created_at`/`updated_at` (amendments: `created_at` only), registered in `TENANT_OWNED_MODELS` and the tenant client.

**`encounters`**

| Column | Type | Rule |
|---|---|---|
| `patient_id`, `branch_id` | uuid | Composite FKs → `patients`, `branches` |
| `practitioner_membership_id` | uuid | Composite FK → `tenant_memberships` (as appointments, A4 of 5.3). The signer |
| `appointment_id` | uuid, nullable | Composite FK → `appointments`. At most one **non-voided** encounter per appointment: partial unique index `(tenant_id, appointment_id) WHERE status <> 'voided'` (E4; the parent's plain `UNIQUE` would block a restart after a void) |
| `status` | `encounter_status` | Default `draft` |
| `chief_complaint` | text, nullable | At most 1 000 characters (DTO); non-blank when present (check) |
| `subjective`, `objective`, `assessment`, `plan` | text, nullable | Each at most 20 000 characters (DTO and check) |
| `started_at` | timestamptz(6) | Set by the server at start |
| `finalized_at`, `finalized_by_membership_id` | timestamptz(6), uuid, nullable | Both present exactly when `finalized` (check); FK → `tenant_memberships` |
| `voided_at`, `void_reason` | timestamptz(6), text, nullable | Both present exactly when `voided` (check); reason non-blank, at most 500 (DTO) |
| `version` | int, default 1 | Check `version >= 1` |
| `created_by_membership_id`, `updated_by_membership_id` | uuid | Composite FKs → `tenant_memberships` |

Indexes: `(tenant_id, patient_id, started_at DESC)` (history), `(tenant_id, practitioner_membership_id, status, started_at)` (a doctor's drafts), plus the partial unique index above.

**`vital_signs`**: `encounter_id` (composite FK), `measured_at`, `systolic_mmhg?`, `diastolic_mmhg?`, `heart_rate_bpm?`, `respiratory_rate?` (int), `temperature_c numeric(4,1)?`, `oxygen_saturation_pct?` (int), `weight_kg numeric(5,2)?`, `height_cm numeric(5,1)?`, `recorded_by_membership_id`. Checks: the ranges of parent §7.6; systolic and diastolic both or neither, and systolic > diastolic; at least one measurement. Index `(tenant_id, encounter_id, measured_at)`.

**`diagnoses`**: `encounter_id`, `icd10_code?`, `description` (non-blank, at most 500), `is_primary` (default false), `created_by_membership_id`, `updated_by_membership_id`. Checks: ICD-10 format, built as `^[A-Z][0-9]{2}(\.[0-9A-Z]{1,4})?$` and widened in 5.5 to the ICD-10-CM shapes `^[A-Z]([0-9][0-9A-Z]|[A-Z][0-9])(\.[0-9A-Z]{1,4})?$` (migration `20261204000000_icd10_codes`, ADR-0019) (stored upper case). Partial unique index `(tenant_id, encounter_id) WHERE is_primary`: at most one primary.

**`encounter_amendments`**: `encounter_id`, `text` (non-blank, at most 5 000), `reason` (non-blank, at most 500), `author_membership_id`, `created_at`. Index `(tenant_id, encounter_id, created_at)`.

Raw SQL in the migration (Prisma cannot express it):

```sql
-- Immutability backstop (parent §7.7, D3). The HINT carries our error code so the
-- API maps it without reading message text (spike S2).
CREATE FUNCTION encounter_must_be_draft() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  target_encounter_id uuid := COALESCE(NEW.encounter_id, OLD.encounter_id);
  target_tenant_id uuid := COALESCE(NEW.tenant_id, OLD.tenant_id);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM encounters
                 WHERE tenant_id = target_tenant_id AND id = target_encounter_id
                   AND status = 'draft') THEN
    RAISE EXCEPTION 'encounter is not a draft' USING HINT = 'RECORD_FINALIZED';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE TRIGGER vital_signs_draft_only BEFORE INSERT OR UPDATE OR DELETE ON vital_signs
  FOR EACH ROW EXECUTE FUNCTION encounter_must_be_draft();
CREATE TRIGGER diagnoses_draft_only BEFORE INSERT OR UPDATE OR DELETE ON diagnoses
  FOR EACH ROW EXECUTE FUNCTION encounter_must_be_draft();

-- An encounter changes only while it is a draft: signing and voiding (both leave
-- draft) are the last change it ever gets.
CREATE FUNCTION encounter_frozen_after_draft() RETURNS trigger ...
  -- raises with HINT 'RECORD_FINALIZED' unless OLD.status = 'draft'
CREATE TRIGGER encounters_frozen BEFORE UPDATE OR DELETE ON encounters ...;

-- Amendments only on a signed encounter.
CREATE FUNCTION encounter_must_be_finalized() ...  -- HINT 'CONFLICT'
CREATE TRIGGER encounter_amendments_finalized_only BEFORE INSERT ON encounter_amendments ...;

REVOKE DELETE ON encounters FROM doctayo_app;
REVOKE UPDATE, DELETE, TRUNCATE ON encounter_amendments FROM doctayo_app;
```

`vital_signs` and `diagnoses` keep `DELETE` (a draft's mistyped value is removed); the trigger refuses it once the encounter has left `draft`. 5.5 attaches the same `encounter_must_be_draft` trigger to its prescription tables.

## 5. Endpoints

All tenant-scoped under `/api/v1`, envelopes `{ data }` / `{ data, meta }`. An unknown id, another clinic's id, and a child id that belongs to another encounter all answer `404 NOT_FOUND`. "(idem)" honours `Idempotency-Key`. "(logged)" writes a read-log row (§9).

### 5.1 Reads (`encounters.read`)

| Method and path | Behaviour |
|---|---|
| `GET /encounters/:encounterId` (logged) | The whole record (§5.3), in any status. |
| `GET /patients/:patientId/encounters?includeVoided=&page=&pageSize=` (logged) | History, newest `startedAt` first: `id`, `status`, `startedAt`, `finalizedAt`, branch `{ id, name }`, practitioner `{ membershipId, profileId, displayName }`, `chiefComplaint`, `diagnoses` (all, primary first: `{ icd10Code, description, isPrimary }`), `amendmentCount`. Voided hidden by default (E7). Works for an archived patient. Unknown patient → `404`. |
| `GET /encounters?appointmentId=` or `?practitionerMembershipId=&status=` | Summary rows with **no clinical text** (`id`, `status`, `startedAt`, patient `{ id, patientNumber, firstName, lastName }`, practitioner `{ membershipId, profileId, displayName }`, `appointmentId`): "open the consultation of this appointment" and "my unsigned drafts". At least one of `appointmentId`, `practitionerMembershipId`, `status` is required (`400 VALIDATION_FAILED`, `REQUIRED` on `appointmentId`, otherwise). Paginated, newest first. Not logged (E8). |

### 5.2 Writes

| Method and path | Permission | Behaviour |
|---|---|---|
| `POST /encounters` (idem) | `encounters.intake` | `{ patientId, branchId, practitionerMembershipId, appointmentId? }` → `201`, `draft`, `version` 1, `startedAt = now`. Rules §7.1. |
| `PATCH /encounters/:encounterId` | `encounters.intake` on the route; **plus `encounters.document`** when the body has any of `subjective`, `objective`, `assessment`, `plan` (checked in the service from `RequestContext.permissions`; `403 FORBIDDEN` otherwise) | Draft saving: any of `chiefComplaint`, the four SOAP fields (`null` clears), `practitionerMembershipId` (E5), plus `version` (required). Only while `draft`. A save that changes nothing writes no audit row and does not bump the version, but a stale version is still `409 VERSION_CONFLICT`. The answer is the whole encounter with its new `version`. |
| `POST /encounters/:encounterId/vital-signs` (idem) | `encounters.intake` | One measurement set (`measuredAt?` defaults to now; with a zone, seconds allowed; not in the future, not more than 24 hours before `startedAt`) → `201`. An empty set is `400` on `measurements`. At most 20 sets per encounter (`409 CONFLICT`). |
| `DELETE /encounters/:encounterId/vital-signs/:vitalSignsId` | `encounters.intake` | Only while `draft` → `200`. |
| `POST /encounters/:encounterId/diagnoses` | `encounters.document` | `{ description, icd10Code?, isPrimary? }` → `201`. At most 20 per encounter. Setting `isPrimary: true` moves the flag from the current primary in the same transaction (E10). |
| `PATCH /encounters/:encounterId/diagnoses/:diagnosisId` | `encounters.document` | Any of `description`, `icd10Code` (`null` clears), `isPrimary`. |
| `DELETE /encounters/:encounterId/diagnoses/:diagnosisId` | `encounters.document` | → `200`. |
| `POST /encounters/:encounterId/sign` | `encounters.sign` | `{ version }`. Rules §7.3. → `200`, `finalized`. Completes a linked `checked_in` appointment. Irreversible. |
| `POST /encounters/:encounterId/amendments` (idem) | `encounters.sign` | `{ text, reason }` → `201` with the amendment. Only when `finalized`. Any holder of `encounters.sign` (parent §5), the author recorded. |
| `POST /encounters/:encounterId/void` | `encounters.sign` | `{ reason, version }`. Only while `draft` → `200`, `voided`. The appointment stays `checked_in`, so a new encounter can be started for it (E4). |

Child writes (vital signs, diagnoses) take **no** `version` but bump the encounter's (E9, §8). **Every write, child writes and `DELETE`s included, answers with the whole encounter (§5.3)**, so the client always holds the new `version`, the moved primary flag and the measurement just added.

### 5.3 Response (`GET /encounters/:encounterId`, and the answer to every encounter write)

```
{ id, status, branchId, appointmentId,
  patient: { id, patientNumber, firstName, lastName, sex, birthDate },
  practitioner: { membershipId, profileId, displayName },
  chiefComplaint, subjective, objective, assessment, plan,
  vitalSigns: [ { id, measuredAt, systolicMmhg, …, heightCm, bmi, recordedBy: { membershipId, fullName } } ],
  diagnoses:  [ { id, icd10Code, description, isPrimary } ],
  amendments: [ { id, text, reason, author: { membershipId, fullName }, createdAt } ],
  startedAt, finalizedAt, finalizedBy: { membershipId, fullName } | null,
  voidedAt, voidReason, version, createdAt, updatedAt }
```

`sex` and `birthDate` are included because a doctor reads vitals against age and sex; no phone, address or front-desk notes (parent §6.9). `bmi` is computed (one decimal) when the set has both weight and height, else `null`; it is not stored. Decimals (`temperatureC`, `weightKg`, `heightCm`) are JSON numbers: they are measurements, not money (D11 is about money). `vitalSigns` are oldest `measuredAt` first, `diagnoses` primary first and then in the order added, `amendments` oldest first. Prescriptions join this shape in 5.5. SOAP notes and the chief complaint are stored exactly as typed (only blank text becomes `null`), so an autosave never eats the space the user just typed.

### 5.4 Mass assignment, caching, idempotency

- Bodies cannot set `status`, `tenantId`, `startedAt`, `finalizedAt`, `finalizedByMembershipId`, `voidedAt`, `patientId` or `branchId` after start, `createdByMembershipId`, or `version` except as the expected version; `forbidNonWhitelisted` refuses them and the tests prove it.
- `/encounters` joins `NO_STORE_PATH_PREFIXES`; `/patients/:id/encounters` is already covered.
- `@IdempotentRoute()` on `POST /encounters`, `POST …/vital-signs` and `POST …/amendments`: a double tap must not create two drafts, two measurement sets or two permanent amendments. Their stored answers hold clinical text for up to 24 hours, unencrypted (`TODO-LATER L-28`, already open). Sign and void are protected by `version`.

## 6. Status state machine (`encounter.policy.ts`, pure)

| From | To | How | Otherwise |
|---|---|---|---|
| `draft` | `draft` | save, vital signs, diagnoses | — |
| `draft` | `finalized` | sign, by the encounter's practitioner, with an assessment or a diagnosis | `403 NOT_ENCOUNTER_PRACTITIONER`, `422 ENCOUNTER_INCOMPLETE` |
| `draft` | `voided` | void, with a reason | |
| `finalized` | `finalized` | amendment (a new row; the encounter itself is unchanged) | |
| `finalized`, `voided` | anything else | — | `409 RECORD_FINALIZED` (writes to the record); `409 CONFLICT` (sign, void or amend from the wrong status) |

As in 5.3, the service checks the version first and the policy second, so a stale caller gets `VERSION_CONFLICT` and reloads before being told the action is impossible. Exception: `RECORD_FINALIZED` comes before `VERSION_CONFLICT` for saves and child writes, because a signed record cannot be merged into (the client must stop autosaving, not reload and retry).

## 7. Rules

Checked in the write transaction, in this order (the first failure answers).

### 7.1 Starting

| Rule | Answer |
|---|---|
| Patient, branch, practitioner (by membership) or appointment unknown or in another clinic | `404 NOT_FOUND` |
| Branch inactive | `400 VALIDATION_FAILED` on `branchId` (`INVALID_VALUE`) |
| Practitioner profile inactive, or membership not `active` | `422 NOT_A_PRACTITIONER` |
| Patient archived | `409 PATIENT_ARCHIVED` |
| Appointment not `checked_in`, or for another patient, or at another branch | `409 CONFLICT` |
| Appointment already has a non-voided encounter | `409 CONFLICT` (from the partial unique index, mapped by name) |

The encounter's practitioner may differ from the appointment's (a covering doctor; E5). An encounter without an appointment is allowed (E3). A patient who has since been archived keeps their open drafts: saving, child writes and signing still work (as 5.3's A9).

### 7.2 Editing (every write to a draft)

- The encounter is `draft`, else `409 RECORD_FINALIZED`.
- The SOAP fields need `encounters.document` (§5.2).
- Changing `practitionerMembershipId` re-checks `NOT_A_PRACTITIONER`; only `encounters.document` may change it (a nurse cannot reassign a doctor's consultation; E5).
- Vital signs: the ranges of parent §7.6 (DTO and check constraint; Q8 item 2 open), at least one measurement, systolic with diastolic.
- Diagnoses: ICD-10 format (upper-cased before the check), description required.

### 7.3 Signing

| Rule | Answer |
|---|---|
| Stale `version` | `409 VERSION_CONFLICT` |
| Not `draft` | `409 CONFLICT` |
| Caller's membership is not the encounter's practitioner | `403 NOT_ENCOUNTER_PRACTITIONER` |
| No non-blank `assessment` and no diagnosis (Q8 item 1; E6) | `422 ENCOUNTER_INCOMPLETE` |

Then, in the same transaction: (5.5: prescriber snapshot); the linked appointment `checked_in` → `completed` with its `version` incremented and an `appointment.completed` audit row (an appointment cancelled meanwhile is left alone: E11); the encounter becomes `finalized` with `finalizedAt = now` and `finalizedByMembershipId`.

### 7.4 Amending and voiding

- Amend: only when `finalized` (`409 CONFLICT`); `text` and `reason` required.
- Void: only when `draft` (`409 CONFLICT`); `reason` required; `version`.

## 8. Mechanics

- **One row lock serialises a draft.** Every write to a draft (save, child write, sign, void) starts with `updateWithVersion` on the encounter row (`WHERE id, version` for saves, sign and void; for child writes a plain `version: { increment: 1 }` guarded by `status = 'draft'`). The update takes the row lock, so a diagnosis added while the doctor signs either commits before the sign reads the diagnoses or waits and then meets the trigger. Without it, a child row could commit into a signed record between the sign's completeness check and its commit. The helper is `lockDraftEncounter(tx, { encounterId, expectedVersion? })` in `drafting/`.
- **Sign order.** Lock (bump the version while still `draft`) → load diagnoses and assessment, apply §7.3 → (5.5: snapshot rows) → complete the appointment → set `finalized`. The trigger allows the last update because `OLD.status` is still `draft`.
- **Trigger errors.** `getPostgresErrorHint(error)` is added beside `getPostgresErrorCode` (reads `cause.hint`; confirmed in M1 for a typed Prisma call inside `$transaction`: `P2039` with `meta.driverAdapterError.cause.originalCode = 'P0001'` and `cause.hint`). Every encounter write wraps its transaction in `rethrowEncounterWriteError`: SQLSTATE `P0001` with hint `RECORD_FINALIZED` → `409 RECORD_FINALIZED`, hint `CONFLICT` → `409 CONFLICT`, a unique violation (`23505`: a second consultation for one appointment) → `409 CONFLICT`; anything else passes through (still `500`). The triggers leave an encounter that does not exist to the foreign key, and lock the encounter row (`FOR SHARE`) so a raw child write also waits for a signature in progress.
- **Field-level permission.** The route guard requires `encounters.intake`; the drafting service checks `RequestContext.permissions.has('encounters.document')` when a SOAP field or the practitioner is present. Tested for nurse and doctor.
- **No-change saves.** `changedFieldNames` decides: nothing changed → no update, no audit, the current record returned (with its unchanged `version`), stale version still refused.
- **Appointment completion** lives with appointments: `AppointmentCompletionService.completeAppointment(tx, { appointmentId })` in `appointments/lifecycle/`, exported by `AppointmentsModule`; `assertTransitionAllowed` gains `{ action: 'complete' }` (`checked_in` only). The encounters module never writes the appointments table directly.
- **Read logging.** After a successful read, `recordAuditEntry(tenantPrisma, …)` outside any transaction; if the insert throws, the request fails with `500` and no record is returned (D9). One row per request (the history page logs one `patient.history_viewed`, not one per row).

## 9. Audit

Writes: same transaction, field names only, never values.

| Action | Entity | `changedFields` |
|---|---|---|
| `encounter.started` | `encounter` | Fields the caller sent |
| `encounter.updated` | `encounter` | Fields whose value changed (one row per save that changed something; E12) |
| `encounter.vital_signs_recorded` / `_removed` | `encounter` | Measurement names present |
| `encounter.diagnosis_added` / `_changed` / `_removed` | `encounter` | Fields of the diagnosis (`isPrimary` when the flag moved) |
| `encounter.signed` | `encounter` | `status`, `finalizedAt` |
| `encounter.amended` | `encounter` | `text`, `reason` |
| `encounter.voided` | `encounter` | `status`, `voidReason` |
| `appointment.completed` | `appointment` | `status` |

Reads: **`encounter.viewed`** (entity `encounter`) and **`patient.history_viewed`** (entity `patient`), with the reader's user and membership, request id and IP. The write answers (which return the record) are not logged as reads: the write row already names the actor. The summary list (§5.1) is not logged (E8).

## 10. Error codes

**New** (in `error-codes.ts`, `docs/error-codes.md`, the OpenAPI error enum):

| Code | Status | When |
|---|---|---|
| `RECORD_FINALIZED` | 409 | Any change to a signed or voided encounter or its vital signs or diagnoses (service rule or trigger) |
| `NOT_ENCOUNTER_PRACTITIONER` | 403 | Signing an encounter whose practitioner is someone else |
| `ENCOUNTER_INCOMPLETE` | 422 | Signing without an assessment or a diagnosis |

Also used: `VALIDATION_FAILED`, `NOT_FOUND`, `FORBIDDEN`, `CONFLICT`, `VERSION_CONFLICT`, `PATIENT_ARCHIVED`, `NOT_A_PRACTITIONER`, the idempotency codes, `TENANT_MISMATCH` and the guard codes. Messages stay static catalogue strings: no clinical text ever reaches an error body.

## 11. Code layout (planned)

More than eight source files, so subfolders by concern (CLAUDE.md). Refines parent §11.

```
src/modules/encounters/
  encounters.module.ts
  encounters.controller.ts               start, list, get, save, sign, amend, void
  encounter-vital-signs.controller.ts    POST/DELETE …/vital-signs
  encounter-diagnoses.controller.ts      POST/PATCH/DELETE …/diagnoses
  patient-encounters.controller.ts       GET /patients/:patientId/encounters
  dto/                                   encounter.dto.ts, vital-signs.dto.ts, diagnosis.dto.ts
  starting/
    encounter-start.service.ts           startEncounter (§7.1)
  drafting/
    encounter-drafting.service.ts        saveEncounterDraft (PATCH)
    encounter-draft-guard.ts             lockDraftEncounter, rethrowEncounterWriteError (+ spec)
  vital-signs/
    encounter-vital-signs.service.ts     recordVitalSigns, removeVitalSigns
    vital-sign-ranges.ts                 ranges, pairing, BMI (+ spec)
  diagnoses/
    encounter-diagnoses.service.ts       addDiagnosis, changeDiagnosis, removeDiagnosis
  lifecycle/
    encounter-signing.service.ts         signEncounter
    encounter-amendments.service.ts      amendEncounter
    encounter-voiding.service.ts         voidEncounter
    encounter.policy.ts                  §6, §7.1 and §7.3, assertIsActivePractitioner (+ spec)
  records/
    encounter-queries.service.ts         getEncounter, listEncounters, listPatientEncounters, read logging
src/modules/appointments/lifecycle/appointment-completion.service.ts   completeAppointment
src/common/errors/postgres-error.ts      + getPostgresErrorHint (+ spec)
src/common/errors/domain-error.ts        + rejectField (one field's VALIDATION_FAILED)
src/common/validation/instant.decorator.ts  + IsInstant (an instant with a zone, seconds allowed)
src/common/validation/trim.ts            + BlankToNull (blank text becomes null, other text kept as typed)
```

Also: four models in `tenant-owned-models.ts` and `TenantPrismaService`; `EncountersModule` in `src/app.module.ts`, on the tenant client only (`prisma-access.spec.ts`); `/encounters` in `NO_STORE_PATH_PREFIXES`.

## 12. Tests (written first, run red, then the code)

Real PostgreSQL (`doc_tayo_test`), real tokens where the suite already uses them, `TestClock`, the Clinic A / Clinic B fixtures plus a Clinic A doctor and a second Clinic A doctor (both with profiles), a Clinic A nurse, a doctor-owner (owner + doctor roles), and a Clinic B doctor.

**Pure units**
- `encounter.policy.spec.ts`: every row of §6 and §7.3, allowed and refused; assessment of only spaces counts as blank.
- `vital-sign-ranges.spec.ts`: each limit at the edge (allowed) and one step past (refused); systolic without diastolic; systolic ≤ diastolic; an empty set; BMI rounding and `null` without both values.
- `encounter-draft-guard.spec.ts`: `P0001` + hint `RECORD_FINALIZED` → `RECORD_FINALIZED`; hint `CONFLICT` → `CONFLICT`; the unique index name → `CONFLICT`; any other error unchanged.
- `postgres-error.spec.ts` (extended): the hint from each S2 shape; `undefined` without one.
- `appointment.policy.spec.ts` (extended): `complete` from `checked_in` only.

**`test/encounters.e2e-spec.ts` (new)**
- Start: from a checked-in appointment and from a walk-in appointment; without an appointment; `201` with the §5.3 shape. Refused: a `scheduled`, `cancelled` or `completed` appointment, another patient's appointment, another branch's appointment (`409 CONFLICT`); a second encounter for the same appointment (`409`), and allowed again after the first is voided; inactive branch (`400`); a receptionist as practitioner, an inactive profile, a suspended doctor (`422 NOT_A_PRACTITIONER`); an archived patient (`409 PATIENT_ARCHIVED`); Clinic B patient, branch, practitioner or appointment (`404`, nothing written).
- Draft saving: changed fields saved, version up; stale version → `409 VERSION_CONFLICT`; two parallel saves with one version → one `200`, one `409`; a no-change save writes no audit row and keeps the version; `null` clears; 20 001 characters → `400`; the nurse saves `chiefComplaint` (`200`) but a body with `assessment` → `403` and nothing saved; the nurse cannot change the practitioner.
- Vital signs: record, BMI in the answer, the whole encounter returned with its version up; out-of-range, unpaired pressure, empty set, `measuredAt` in the future or 25 hours before start → `400`; the 21st set → `409`; delete while draft; another encounter's set id → `404`.
- Diagnoses: with and without ICD-10; lower-case code stored upper case; bad format → `400`; a second primary moves the flag (exactly one primary afterwards); change and delete; the 21st → `409`; the nurse → `403`.
- Sign: by the practitioner → `finalized`, `finalizedAt` = the clock; by the second doctor → `403 NOT_ENCOUNTER_PRACTITIONER`; by the nurse → `403 FORBIDDEN`; without assessment or diagnosis → `422 ENCOUNTER_INCOMPLETE`; stale version → `409 VERSION_CONFLICT`; the linked appointment is `completed` with its version up and an `appointment.completed` row; a linked appointment cancelled before signing stays `cancelled`; **a diagnosis added in parallel with the sign either is in the signed record or gets `409 RECORD_FINALIZED`, never both missing from the check and present afterwards** (repeated 20 times).
- After signing: every save, child write and void → `409 RECORD_FINALIZED` / `409 CONFLICT`, nothing changed; sign twice → `409 CONFLICT`.
- Amend: appended, author recorded, original fields unchanged; on a draft → `409 CONFLICT`; the doctor-owner and the second doctor may amend; the nurse → `403`; idempotent with a key.
- Void: draft → `voided`, appointment still `checked_in`; afterwards every write → `409 RECORD_FINALIZED`; void a signed one → `409 CONFLICT`.
- Reads: get in every status; history newest first, all diagnoses primary first, voided hidden unless `includeVoided`, archived patient listed; summary list by appointment and by practitioner and status, no clinical text in its rows, no filter → `400`.
- **Read logging:** each `GET /encounters/:id` and `GET /patients/:id/encounters` writes exactly one row with the reader's membership; the summary list and the write answers write none; a receptionist, clinic admin, owner without a clinical role → `403` and no row; when the audit insert is made to fail, the read answers `500` with no record in the body.
- Idempotency: the same key twice on start, vital signs and amendments → one row, the same `201` body.
- Audit: one row per write with the §9 action and field names; no note, complaint, diagnosis or amendment text in any row.
- Isolation: every route with an id answers `404` for Clinic B's encounter, patient, vital-signs or diagnosis id, and Clinic B rows are unchanged; user M sees only the active clinic.
- Caching: `Cache-Control: no-store` on every `/encounters` route and on `/patients/:id/encounters`.
- Log hygiene: a chief complaint, a SOAP note, a diagnosis description and an amendment text never appear in captured logs, including on validation errors and a forced `500`.

**Extended suites**
- `test/clinical-schema.e2e-spec.ts`: the four models in the registry; composite FKs refuse a Clinic B patient, branch, membership, appointment and encounter in raw inserts; every check of §4; one primary diagnosis; the partial unique index allows a second encounter only after a void; **as the runtime role, in raw SQL:** `UPDATE` of a finalized or voided encounter, `INSERT`/`UPDATE`/`DELETE` of its vital signs and diagnoses, and an amendment on a draft are refused with the hints of §4; `DELETE` on `encounters` and `UPDATE`/`DELETE` on `encounter_amendments` are refused by grants.
- `test/appointments.e2e-spec.ts`: a `completed` appointment refuses check-in, cancel, no-show and reschedule (`409 CONFLICT`).
- `test/authorization-matrix.e2e-spec.ts`: thirteen rows (`encounters.read`: three reads; `encounters.intake`: start, save, record and remove vital signs; `encounters.document`: three diagnosis routes; `encounters.sign`: sign, amend, void).
- `test/dev-seed.e2e-spec.ts`: the nurse account, the draft and the signed consultation exist; seeding twice on the same day creates nothing new.
- Unchanged and green: `route-registry`, `openapi-contract` (thirteen new operations, path parameters declared), `architecture/*`, the rest of the suite.

**Acceptance (M6 done):** all of the above green; lint, format check, typecheck and build clean; `prisma migrate diff` against the migrated test database empty; `npm run db:seed:dev` twice creates nothing new; parent §14 items 3 and 4 (finalized records unchangeable through the API and raw SQL; every clinical mutation and read audited) demonstrated by named tests.

## 13. Dev seed, docs and plan sync

- **Seed** (`src/dev/seed.ts`, through the real services, with the seed's own clock as in 5.3): a new account **`nurse@sunrise.test`** ("Nina Nurse", nurse role, Sunrise; E13). For today's walk-in: a **draft** consultation started by the nurse with a chief complaint and one vital-signs set. For today's checked-in appointment: a consultation with SOAP notes, two diagnoses (one primary, one with an ICD-10 code), **signed** by `doctor@sunrise.test` (the appointment becomes `completed`), and one amendment. Skipped when today's walk-in already has an encounter.
- **`docs/openapi.json`** regenerated (69 → 82 operations).
- **`docs/consultations-integration.md`** (its own guide, like the appointments one): screens to calls, autosave with `version` and what to do on `VERSION_CONFLICT` and `RECORD_FINALIZED`, who sees which fields, the sign flow and its errors, amendments, voiding, read logging (why opening a record is recorded), seeded data. A short "5.4 Consultations" section in **`docs/clinical-integration.md`** pointing to it, status **Available**.
- **`docs/error-codes.md`** (three codes), **`docs/database.md`** (tables, the first triggers and their hints, grants), **`docs/authorization.md`** (thirteen routes, the field-level split, `encounter.policy.ts`), **`docs/security-privacy.md`** (medical-record read logging, no-store on `/encounters`, clinical text in idempotency records), **`docs/architecture.md`** (module line), **`docs/frontend-integration.md`** (status row, seeded data), **`README.md`** (nurse account, seed contents).
- **ADR-0015** immutable clinical records (service rule + trigger + grants; hint-carried codes), **ADR-0017** medical-record access logging (synchronous, fail closed, what is and is not logged).
- **`plans/04-core-clinic-apis.md`**: status line, §4.1 rows (partial unique index, void columns, amendments), §6.5 marked built and its sign/history notes, §7.7 (amendment trigger), §9 (`appointment.completed`, the list not logged), §11 layout, M6 done, §17 D3 and D9 marked applied, Q8 items 1–3 answered or assumed, §19 entry. **`plan.md`**: §0, the schema-file list, the route list and the `finalize` example (E1), §10 Phase 5 status, §15 Q8.
- **`later.md`**: the E14 items, added on approval as `L-33` and `L-34` (2026-11-29).
- This file: status to "Implemented" and a §17 "As Built".

## 14. Decisions (all approved as recommended, 2026-11-29)

- **E1 — The action is `POST /encounters/:id/sign`** (parent §6.5, the permission `encounters.sign`, the UI word "Sign"). `plan.md`'s `/finalize` example and route list are changed to match. The status stays `finalized`. *Alternative:* `/finalize` everywhere.
- **E2 — Prescriptions and the prescriber snapshot stay in 5.5**, and the sign transaction leaves a place for them (§8). 5.4 ships consultations a doctor can sign without a prescription. *Alternative:* hold 5.4 until prescriptions are ready (one later delivery).
- **E3 — An encounter may exist without an appointment** (parent §6.5: `appointmentId?`): a doctor sees a patient who never passed the front desk. Walk-ins usually still have a walk-in appointment. *Alternative:* require an appointment (reception always registers the visit first).
- **E4 — One non-voided encounter per appointment** (partial unique index), so voiding a mistaken start frees the appointment. *Alternative:* the parent's plain unique (a void leaves the appointment unusable for a consultation).
- **E5 — The practitioner may differ from the appointment's and may be changed while `draft`, by a holder of `encounters.document` only.** A covering doctor takes over without voiding the nurse's intake. *Alternative:* fixed at start; void and restart (loses the intake).
- **E6 — Signing needs a non-blank assessment or at least one diagnosis** (parent §7.8 recommendation; Q8 item 1 still to be confirmed). *Alternative:* no completeness rule.
- **E7 — Voided encounters are hidden from the patient history by default** and shown with `includeVoided=true`; they stay readable by id. *Alternative:* always listed.
- **E8 — A summary list `GET /encounters?appointmentId= | practitionerMembershipId=&status=`, with no clinical text and not read-logged**, so the appointment screen can open its consultation and a doctor can find unsigned drafts. *Alternative:* no list; the appointment response gains `encounterId` (then every role learns that a consultation exists, which the appointment's `completed` status already tells them).
- **E9 — Child writes take no `version` but bump the encounter's**, which also takes the row lock that serialises a draft (§8). The doctor therefore signs exactly the version they last saw. *Alternative:* children carry their own version (more fields, and the sign race of §8 still needs a lock).
- **E10 — Marking a diagnosis primary moves the flag** from the current primary in one transaction. *Alternative:* `409` until the client clears the old primary first.
- **E11 — Signing completes the linked appointment only if it is still `checked_in`**; an appointment cancelled while the doctor wrote is left `cancelled`, and the consultation still signs. *Alternative:* refuse to sign (the record of a real consultation would be blocked by a front-desk mistake).
- **E12 — One `encounter.updated` audit row per save that changed something** (parent D9), none for a no-change save. At one save every few seconds while typing, this is the largest audit producer; the frontend guide asks for a save after a pause in typing (about 3 seconds), not on a timer. *Alternative:* coalesce to one row per encounter and user per minute.
- **E13 — Add `nurse@sunrise.test` to the dev seed** so intake can be tried. *Alternative:* give the existing receptionist a nurse role (mixes two personas).
- **E14 — Deferred to `later.md`:** a list or reminder of drafts left unsigned past the day, beyond `status=draft` (`TODO-LATER L-33`); backdated consultations for paper records (`TODO-LATER L-34`).

Clinician questions this sub-phase depends on (parent §17, Q8): item 1 (what a signed consultation must contain: E6), item 2 (vital-sign ranges: §7.2), item 3 (who may start a consultation and record vitals: today nurse and doctor, not reception). **Unanswered when building started (2026-11-29), so the recommended answers are built as assumptions:** a non-blank assessment or a diagnosis; the parent §7.6 ranges; nurses and doctors only. Each is one change if clinicians answer otherwise (a policy function, the range constants and the migration's check, or a role template).

## 15. If 5.4a (clinical summary) is built first

From [`04-clinical-history.md`](04-clinical-history.md) §9, only if H1 is approved:

- The history row already carries the chief complaint and all diagnoses (§5.1 adopts this either way).
- **Add a diagnosis to the problem list in one step:** `POST /encounters/:id/diagnoses/:diagnosisId/add-to-problem-list` (`encounters.document`) creates a `patient_conditions` row with `source_encounter_id`; nothing is added automatically. Not built if 5.4a is not.
- The encounter response does not embed the summary; the screen calls `GET /patients/:id/clinical-summary` (one more logged read).

## 16. Milestones

| # | Milestone | Done when |
|---|---|---|
| M0 | Answers to E1–E14; Q8 items 1–3 answered or explicitly assumed | **Done (2026-11-29).** E1–E14 approved; Q8 items 1–3 built as assumptions (§14) |
| M1 | Short check (scratch, not committed): a trigger `RAISE … USING HINT` through a **typed** Prisma call inside `$transaction` gives `P0001` and the hint at `cause.hint`; the row lock of §8 serialises a child insert with a sign. Tests of §12 written and run red | Failures are for the expected reason (missing tables, `404` routes, missing codes). **Done** |
| M2 | Migration, schema, registry, triggers, grants, error codes, `getPostgresErrorHint`, `encounter-draft-guard`, policy | `clinical-schema` and unit suites green. **Done** |
| M3 | Start, save, reads, read logging | The start, save, read and logging parts of `encounters` green. **Done** |
| M4 | Vital signs and diagnoses | Their parts green. **Done** |
| M5 | Sign, amend, void, appointment completion | Those parts and `appointments` green, the parallel sign test included. **Done** |
| M6 | Dev seed, authorization matrix, idempotency, isolation, log hygiene | Those suites green; seed twice creates nothing new. **Done** in `dev-seed.e2e-spec.ts` (the development database was not seeded, §17) |
| M7 | Docs, ADRs and plan sync (§13) | Lint, format check, typecheck, build, unit and e2e suites green; `prisma migrate diff` empty. **Done**, with one e2e failure that predates this sub-phase (§17) |

## 17. As Built (2026-11-29)

**Built:** migration `20261129000000_encounters`; `prisma/schema/encounters.prisma` (`Encounter`, `VitalSigns`, `Diagnosis`, `EncounterAmendment`, enum `EncounterStatus`); `modules/encounters/` (§11, four controllers); the thirteen operations of §5; the four models in the tenant registry and the tenant client; the codes `RECORD_FINALIZED`, `NOT_ENCOUNTER_PRACTITIONER`, `ENCOUNTER_INCOMPLETE`; `getPostgresErrorHint`; `AppointmentCompletionService` and the `complete` transition in `appointment.policy.ts`; `no-store` on `/encounters`; the nurse account and today's sample consultations in the dev seed; `docs/openapi.json` (69 → 82 operations; the only change to an existing entry is the error-code enum, checked by comparing the documents); `docs/consultations-integration.md`, ADR-0015, ADR-0017 and the docs of §13.

**Deviations from this plan, and why:**

1. **Every child write answers with the whole encounter, and `DELETE` answers `200`, not `204`.** §5.2 had a `204` for removals and an `encounterVersion` field on child answers. A `204` has no body, so after removing a vital-signs set or a diagnosis the client could not know the encounter's new `version` and its next autosave would always be stale. One answer shape (§5.3) for every write also gives the client the moved primary flag without a second read.
2. **Lists inside the record:** vital signs are ordered by `measuredAt` (a back-dated set comes first), diagnoses primary first and then in the order added, amendments oldest first. §5.3 said only "oldest first".
3. **The triggers leave a missing encounter to the foreign key and lock the encounter they check** (`SELECT … FOR SHARE`). The first version raised "not a draft" for an encounter of another clinic, which hid the composite foreign key's refusal (found by `clinical-schema`); the lock makes a raw child write wait for a signature, as the service's row lock does.
4. **Amendment times come from the app's clock**, like `finalizedAt` and `voidedAt`, not from the database default (found by the amendment test with the test clock). The time beside a signed record is clinically meaningful and must agree with the signature's.
5. **Names and small helpers:** `rethrowEncounterWriteError` (the plan's `rethrowFinalizedAsDomainError`; it also maps unique violations), `assertIsActivePractitioner` in the policy (shared by starting and handing over), `rejectField` in `common/errors/domain-error.ts` (the module's three field errors; earlier modules keep their own copies, smallest change), `IsInstant` (a measurement time may carry seconds; `IsInstantToTheMinute` refuses them) and `BlankToNull` (notes kept exactly as typed, §5.3).
6. **`GET /encounters` accepts any one of its three filters**; with none, `400` names `appointmentId` as `REQUIRED`.
7. **The dev seed's request context now carries the member's permissions** (read from their roles), because draft saving checks `encounters.document` in the service. Earlier seed steps are unaffected.
8. **Tests:** isolation, log hygiene and the no-store checks live in `encounters.e2e-spec.ts` (as for the earlier clinical suites). Two existing assertions changed because requirements changed: `dev-seed` expects today's checked-in appointment to be `completed` (its seeded consultation is signed, §13), and the seeded totals grew by the nurse (users, memberships and membership roles 7 → 8, and the clinic admin's member list; E13). The new `appointments` test ("a completed appointment can no longer change") passed before any code: the existing policy already refuses every change from `completed`; it stays as a regression guard.
9. **The test database had to be reset** (the migration was changed after it was first applied there). `npm run db:test:reset` does not work: it leaves the `nest_outbox` schema behind and the recreated `public` schema loses the runtime role's grants. The database was restored by hand (steps in `docs/database.md`, "Test database"); fixing the script is `TODO-LATER L-35`.

**Verified (2026-11-29):** `npm run lint`, `format:check`, `typecheck` and `build` clean; 542 unit tests green; the whole e2e suite 1297 of 1298 green (40 files; `encounters.e2e-spec.ts` 73 tests); `prisma migrate diff` against the migrated test database empty. The one failure, `me-profile.e2e-spec.ts` "a used, expired, unknown or other-type token is TOKEN_INVALID", fails the same way on the committed code before this sub-phase (run in a temporary worktree of `HEAD`): it reads the "last mail", which is the change notice instead of the verification link (also recorded in plans/04-appointments §15).

**Not verified:** the migration and `npm run db:seed:dev` against the development database; the GitHub Actions run and the Docker `migrate` image with the new migration; the frontend against these endpoints; the parallel-sign test was repeated 20 times per run, not under a load test.
