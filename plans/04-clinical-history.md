# Plan 04 · 5.4a — Patient Clinical Summary (medical history)

> **Parent:** [`04-core-clinic-apis.md`](04-core-clinic-apis.md). The parent stays the source of truth for Phase 5; this plan adds sub-phase **5.4a**. It was written to come before 5.4 (encounters), but 5.4, 5.5 and 5.6 were built first, so it is built last, on top of them (H1).
> **Status:** **Implemented (2026-12-15).** Approved the same day (H1–H7 as recommended, H1 as reworded in §13); written 2026-11-28 and brought up to date with the code before building (§2, §3, §9, §12). The clinician questions in §14 are unanswered; the recommended answers are built as assumptions (§14). What was built, and where it differs from this plan, is in §15.
> **Milestone:** **M5a** of the parent.

Statements marked **(verified)** were checked against the repository on 2026-12-15. Everything else is a design decision.

---

## 1. Goal

When a doctor opens a patient, one screen answers **"what does this patient have?"** without opening past visits one by one:

- allergies, and whether the question was ever asked;
- ongoing and resolved illnesses and conditions;
- current and stopped medications;
- past surgeries and hospital stays, family history, social history;
- including what happened **before** the patient came to this clinic.

Nothing in it can silently disappear: an entry is never deleted or rewritten.

## 2. Baseline (verified)

| Finding | Where | Consequence |
|---|---|---|
| Encounters, vital signs, diagnoses, prescriptions and amendments exist (5.4, 5.5); a diagnosis belongs to one encounter and does not say whether the condition is ongoing | `prisma/schema/encounters.prisma`, `prescriptions.prisma` | History is spread over visits; nothing records what is ongoing, or what happened before the patient came to this clinic |
| `patients.allergies` is one free-text field, at most 2000 characters | `patients.prisma`, `patient.dto.ts` | Empty means both "none" and "never asked"; no reaction or severity |
| Every role holds `patients.read` and `patients.manage` | `access-control/catalog.ts` | Reception can read and overwrite allergies, although the parent (§6.9) says patient responses never include clinical data |
| Audit entries store changed field **names** only | `patient-records.service.ts`, `AuditService` | A replaced allergy text cannot be recovered |
| `GET /patients/:patientId/encounters` returns the chief complaint and every diagnosis of each visit | `encounter.dto.ts` (`ENCOUNTER_HISTORY_RELATIONS`) | §9 row 1 is already built |
| `POST /encounters` takes no date; backdated consultations are `L-34` | plans/04-encounters E14 | Older paper records have no place: they go in as summary entries (H5) |
| `PATIENT_ARCHIVED` exists (its message speaks of booking a visit); `CONFLICT_UNIQUE` is what a unique-index violation answers (`P2002`) | `error-codes.ts`, `to-api-error.ts` | Reused, with a static message of our own for the archived case (§6) |
| Column-level `GRANT UPDATE (…)` works with Prisma's updates | `practitioner_signatures` (5.5c, ADR-0018) | H4 needs no spike |
| ADR-0018 (signatures) and ADR-0019 (ICD-10) are taken | `docs/adr/` | This plan's ADR is **0020** |
| `encounters.read`, `.intake`, `.document` exist and go to clinical roles only (nurse: read and intake; doctor: all) | `catalog.ts` | Reusable here, no new permission keys (H2) |
| `/patients` responses already carry `Cache-Control: no-store` | `NO_STORE_PATH_PREFIXES` (plans/04-appointments §2) | New routes under `/patients/:patientId/` are covered |

## 3. Scope

**In:** four tables (§4); the clinical summary read and the write operations (§5); read logging and audit; moving the existing allergy text into the new table and removing `patients.allergies` from the patient API (H3); dev-seed histories; docs and plan sync.

**Out (deferred on approval, 2026-12-15):**

| Item | Why |
|---|---|
| Immunisation records | Needs a vaccine schedule design; confirm demand first (H6). `TODO-LATER L-44` |
| Lab results and attachments | Already outside Phase 5 (parent §3.2) |
| Backdated encounters, bulk import of paper records | Older history is entered as summary entries with partial dates (H5); backdating is `L-34` |
| Drug–allergy and drug–drug warnings | Needs a coded drug list (`L-39`). `TODO-LATER L-45` |
| Adding a diagnosis to the problem list, or a prescription item to the current medications, in one step (§9) | Kept out to keep this sub-phase small: the doctor enters the condition or medication in the summary. `TODO-LATER L-43` |
| Sharing history between clinics | Patient records are per clinic by design (master plan §6.3) |

## 4. Data model

New schema file `prisma/schema/clinical-summary.prisma`. Every table is tenant-owned: `tenant_id`, `UNIQUE(tenant_id, id)`, composite FK to `patients(tenant_id, id)` and to `tenant_memberships` for the author columns, indexed on `(tenant_id, patient_id)`, registered in `TENANT_OWNED_MODELS`.

**Partial date:** patients often remember only a year. Clinical dates are text in the form `YYYY`, `YYYY-MM` or `YYYY-MM-DD` (check constraint and DTO validation: a real date, from 1900, not in the future).

| Table | Content columns (never change after insert) | Lifecycle columns |
|---|---|---|
| `patient_allergies` | `substance`, `category` (`medication`, `food`, `environment`, `other`), `reaction?`, `severity` (`mild`, `moderate`, `severe`, `unknown`), `onset?`, `notes?` | `status` (`active`, `inactive`, `entered_in_error`) |
| `patient_conditions` | `description`, `icd10_code?`, `onset?`, `notes?` | `status` (`active`, `resolved`, `entered_in_error`), `resolved_on?` |
| `patient_medications` | `generic_name`, `brand_name?`, `strength?`, `instructions?`, `started_on?`, `notes?` | `status` (`current`, `stopped`, `entered_in_error`), `stopped_on?` |
| `patient_history_entries` | `category` (`surgery`, `hospitalisation`, `family`, `social`, `other`), `description`, `relative?` (only for `family`), `occurred_on?`, `notes?` | `status` (`recorded`, `entered_in_error`) |

All four also have `status_reason?`, `version`, `created_by_membership_id`, `updated_by_membership_id`, `created_at`, `updated_at`.

**`patient_allergy_assessments`** (a fifth, one-row-per-patient table): `patient_id` (`UNIQUE(tenant_id, patient_id)`), `no_known_allergies_at?`, `no_known_allergies_by_membership_id?` (both or neither), `created_at`, `updated_at`. No `version`: the API never edits the row directly, it is only the lock below. The row is created on first use with `INSERT … ON CONFLICT DO NOTHING` (as the patient-number counter), then updated, which takes the row lock.

The **allergy state** is derived, not stored:

| State | When |
|---|---|
| `has_allergies` | At least one active allergy |
| `no_known_allergies` | No active allergy, and a clinician confirmed "no known allergies" |
| `not_assessed` | Otherwise (the default for every patient) |

Adding an allergy clears the confirmation. Both operations first write the patient's assessment row, so the row lock stops "no known allergies" and a new allergy from being saved at the same time.

Database rules (raw SQL in the migration):

- Check constraints: non-blank text; partial-date form; ICD-10 format; `status_reason` present exactly when the status is `inactive` or `entered_in_error`; `resolved_on` only when `resolved`; `stopped_on` only when `stopped`; `relative` only for `family`; `version >= 1`.
- One active allergy per substance and one active condition per description for a patient (partial unique indexes on `lower(...)`).
- The runtime role has no `DELETE`, and `UPDATE` only on the lifecycle, `version`, `updated_by_membership_id` and `updated_at` columns (column-level grants), so the database refuses a rewrite of clinical content (H4).

## 5. Endpoints

All under `/api/v1/patients/:patientId`, tenant-scoped. An unknown id, another clinic's id, and an entry id that belongs to a different patient all answer `404 NOT_FOUND`.

### 5.1 Read (`encounters.read`)

`GET …/clinical-summary?includeEnteredInError=false` →

```
{ data: {
  patientId,
  allergyState, noKnownAllergiesAt,
  allergies:  [ … ],     // active first, severe first
  conditions: [ … ],     // active first, then resolved
  medications:[ … ],     // current first, then stopped
  history:    [ … ]      // grouped by category, newest first
} }
```

Each entry carries its columns, `version`, `recordedBy { membershipId, fullName }` and `createdAt`. Not paginated: each section holds at most 200 entries per patient (H7). Works for an archived patient. **Logged** (§7).

### 5.2 Writes

| Method and path | Permission |
|---|---|
| `POST …/allergies` (idem) | `encounters.intake` |
| `POST …/allergies/no-known` | `encounters.intake` |
| `POST …/allergies/:entryId/inactivate` `{ reason, version }` | `encounters.document` |
| `POST …/allergies/:entryId/entered-in-error` `{ reason, version }` | `encounters.document` |
| `POST …/conditions` (idem) | `encounters.document` |
| `POST …/conditions/:entryId/resolve` `{ resolvedOn?, version }` | `encounters.document` |
| `POST …/conditions/:entryId/entered-in-error` `{ reason, version }` | `encounters.document` |
| `POST …/medications` (idem) | `encounters.intake` |
| `POST …/medications/:entryId/stop` `{ stoppedOn?, version }` | `encounters.document` |
| `POST …/medications/:entryId/entered-in-error` `{ reason, version }` | `encounters.document` |
| `POST …/history-entries` (idem) | `encounters.intake` |
| `POST …/history-entries/:entryId/entered-in-error` `{ reason, version }` | `encounters.document` |

So a nurse can record what a patient reports; only a doctor records a condition or takes anything off the active list.

There is no edit endpoint. A mistake is marked `entered_in_error` and entered again. A condition that returns after being resolved is a new entry.

## 6. Rules and errors

No new error codes.

| Case | Answer |
|---|---|
| Any write for an archived patient | `409 PATIENT_ARCHIVED`, with the static message "This patient record is archived. Restore it before changing it." (the catalog's default speaks of booking) |
| A lifecycle change from the wrong status (resolve a resolved condition, change an entry that is `entered_in_error`) | `409 CONFLICT` |
| Duplicate active allergy or condition | `409 CONFLICT_UNIQUE` (raised by the partial unique index, so two parallel creates get the same answer) |
| "No known allergies" while an allergy is active | `409 CONFLICT` |
| A section is full (200 entries) | `409 CONFLICT` |
| Stale `version` | `409 VERSION_CONFLICT` |
| Bad date, a stop or resolve date before the start date (when both are comparable), unknown field | `400 VALIDATION_FAILED` |

Dates are compared at the coarser precision of the two (`2020` is not before `2020-05`).

## 7. Audit, security, privacy

- Writes, in the same transaction, field names only: `patient_allergy.recorded` / `.inactivated` / `.marked_in_error`, `patient_allergy.no_known_confirmed`, `patient_condition.recorded` / `.resolved` / `.marked_in_error`, `patient_medication.recorded` / `.stopped` / `.marked_in_error`, `patient_history_entry.recorded` / `.marked_in_error`.
- Every summary read writes `patient.clinical_summary_viewed`; if that insert fails, the request fails (as parent D9 for encounters).
- Reception, owners and clinic admins without a clinical role get `403` and see no clinical data, allergies included (H3).
- No clinical text in logs, traces or error messages.
- Idempotency records of these creates hold clinical data for up to 24 hours, unencrypted (existing item `L-28`).

## 8. Moving the existing allergy field (H3)

One migration, after the new tables:

1. Each patient with non-blank `allergies` gets one `patient_allergies` row: `substance` = the old text unchanged (the column allows 2000 characters; new entries are limited to 200 by the DTO), `category` `other`, `severity` `unknown`, `status` `active`, `notes` "Moved from the patient record; not yet reviewed by a clinician", author = the patient's `updated_by_membership_id`.
2. Drop `patients.allergies`.

No audit entry is written for the moved rows, and the old text may mean "none" (for example "NKA"); a doctor reviews them. **This breaks the patient API:** `allergies` leaves the request and response bodies, and a client still sending it gets `400`. The frontend must change in the same release.

## 9. Changes to later sub-phases

| Sub-phase | Change | State |
|---|---|---|
| 5.4 | `GET /patients/:patientId/encounters` returns the chief complaint and **all** diagnoses, not only the primary one | **Built in 5.4** |
| 5.4 | A diagnosis can be added to the problem list in one step; `patient_conditions` gains an optional `source_encounter_id`. Nothing is added automatically | Deferred, `TODO-LATER L-43` |
| 5.5 | A prescription item can be added to current medications in one step. Nothing is added automatically | Deferred, `TODO-LATER L-43` |

## 10. Code layout (as built)

```
src/modules/clinical-summary/
  clinical-summary.module.ts              exports the four write services for the dev seed
  clinical-summary.controller.ts          GET …/clinical-summary
  allergies.controller.ts, conditions.controller.ts,
  medications.controller.ts, history-entries.controller.ts
  dto/            clinical-entry.dto.ts (params, shared bodies and response fields, partial-date and text decorators),
                  allergy.dto.ts, condition.dto.ts, medication.dto.ts, history-entry.dto.ts, clinical-summary.dto.ts
  entries/        clinical-entry.policy.ts (+ spec): archived patient, status transitions, the 200-entry limit
                  clinical-entry-writer.service.ts: one transaction per write (patient, archived check, change, audit);
                  changeEntryStatus for every lifecycle change
  summary/        patient-clinical-summary.service.ts (read, ordering, read logging)
  allergies/      patient-allergies.service.ts, allergy-state.ts (+ spec)
  conditions/     patient-conditions.service.ts
  medications/    patient-medications.service.ts
  history/        patient-history-entries.service.ts
src/common/validation/partial-date.decorator.ts (+ spec)
```

The module uses only the tenant client.

## 11. Tests (written first, run red, then the code)

Real PostgreSQL, the Clinic A / Clinic B fixtures.

**Pure units**
- `partial-date`: each precision; impossible dates, `2026-13`, `2026-02-30`, 1899, the future, a time part; comparison across precisions.
- `allergy-state`: all three states, including all allergies inactive without a confirmation.
- `clinical-entry.policy`: every allowed and refused transition; archived patient.

**`test/clinical-summary.e2e-spec.ts` (new)**
- An untouched patient: `not_assessed`, four empty lists.
- Each create and lifecycle action: status, body, version, author, ordering of the summary.
- Allergy state through: confirm none → add (confirmation cleared) → inactivate (`not_assessed`); confirm with an active allergy → `409`; a confirmation and a create in parallel never leave both.
- Duplicates (any letter case) → `409`, also two parallel creates; allowed again once the first is resolved or in error.
- Entries in error hidden by default, shown with the flag; no action on them.
- Validation (`400`), including `status`, `tenantId`, `patientId`, `version` and author fields in a create body, and `relative` outside `family`.
- Stale version → `409 VERSION_CONFLICT`; the 201st entry of a section → `409`.
- Archived patient: summary readable, every write `409 PATIENT_ARCHIVED`.
- Roles: nurse records and reads but cannot add a condition or take anything off a list; receptionist, owner and clinic admin get `403` everywhere, with no audit read row.
- Isolation: Clinic B patient or entry id, and another patient's entry id → `404`, nothing changed; user M sees only the active clinic.
- Audit: one row per write and per read; no clinical text in the row; a failed read log fails the read.
- Idempotency: the same key twice creates one entry.
- Logs never contain a substance, condition or drug name.

**Extended suites**
- `clinical-schema`: registry; composite FKs refuse cross-clinic patients and authors; every check and unique index; the runtime role cannot `DELETE` or update a content column.
- `patients`: `allergies` is gone from responses and refused in bodies.
- A migration test: the §8 data move on rows with text, blank text and none.
- `authorization-matrix` (13 new rows), `dev-seed`, `openapi-contract`, `route-registry`, `architecture/*`.

**Acceptance:** all of the above green with lint, format check and typecheck; `prisma migrate diff` empty; `npm run db:seed:dev` twice creates nothing new; a doctor reads a seeded patient's whole summary in one request.

## 12. Dev seed, docs, milestones

**Seed** (through the real services, as `doctor@sunrise.test`; added only to a patient with no entries):

| Patient (already seeded) | History |
|---|---|
| Pedro Bautista Jr. | Diabetes and hypertension active, pneumonia resolved, two current medications and one stopped, an appendectomy, family and social history, a drug allergy |
| Maria Santos | Severe penicillin allergy, asthma active |
| Lourdes Navarro | Several conditions and medications, a hospital stay, one entry marked in error |
| Angela Reyes (child) | "No known allergies" confirmed, nothing else |
| Maria Theresa Santos | Nothing: shows `not_assessed` |

**Docs:** `docs/clinical-integration.md` (screens to calls; how to show the three allergy states; the removed field), `docs/authorization.md`, `docs/database.md`, `docs/security-privacy.md`, `docs/error-codes.md` (no new code; where the reused ones appear), `docs/openapi.json`, `README.md` (seed), new **ADR-0020** (clinical entries are never edited or deleted), the parent plan and `plan.md`.

| Step | Done when | State |
|---|---|---|
| S0 | H1–H7 answered; §14 answered or explicitly assumed | **Done (2026-12-15):** H1–H7 approved; §14 built as assumptions |
| S1 | §11 tests written and failing for the expected reason; a short check that column-level grants work with Prisma's updates | **Done:** failures were the missing modules, models, tables and routes, and the old patient shape; the grant check was not needed (5.5c already proved it, §2) |
| S2 | Schema, migrations, module; `clinical-summary` and `clinical-schema` green | **Done** |
| S3 | Allergy field moved; `patients` green | **Done** |
| S4 | Seed, matrices, docs and plan sync; all suites green | **Done**, with the one e2e failure that predates 5.4 (§15) |

## 13. Decisions (approved as recommended, 2026-12-15)

- **H1 — Build this as its own sub-phase, 5.4a.** Written as "before encounters"; 5.4–5.6 were built first, so on approval it is built after them, and the two one-step links of §9 are deferred (`TODO-LATER L-43`). *Alternative:* fold it into a later phase.
- **H2 — Reuse `encounters.read` / `.intake` / `.document`** with the split in §5. Their descriptions are reworded to cover the summary (a small migration). *Alternative:* new `clinical_summary.*` keys, useful only if a clinic needs someone to see the summary but not consultations.
- **H3 — Move allergies into the clinical record and remove them from the patient API.** Reception no longer sees or edits them. *Alternative:* reception keeps a read-only warning ("has allergies") in patient responses, with no detail. A clinician should confirm (§14).
- **H4 — Entries are never edited or deleted**, enforced by database grants. *Alternative:* editable entries with a revision table (friendlier for typos, more to build).
- **H5 — Older history goes in as summary entries with partial dates**; encounters are not backdated.
- **H6 — Defer immunisations** (`TODO-LATER L-44`). *Alternative:* include them now if the first clinics see many children.
- **H7 — One unpaginated summary, 200 entries per section.** An exception to master plan §7.4, so a doctor never misses an entry on a second page. *Alternative:* paginate each section.

## 14. Questions for a clinician

1. Is anything missing from the summary in §1 that you check before treating a patient (for example blood type, pregnancy, latest vital signs)?
2. Should reception see that a patient has allergies?
3. May a nurse record allergies, medications and history, or only a doctor?
4. Are immunisations needed at launch?
5. Is "mild, moderate, severe, unknown" enough for allergy severity?
6. Is correcting by "entered in error" and re-entering acceptable?

**Unanswered on approval (2026-12-15); built as assumptions:** 1, nothing added beyond §1 (the latest vital signs are on the consultation); 2, reception sees nothing (H3); 3, a nurse records allergies, medications and history but not conditions, and takes nothing off a list (§5.2); 4, no (H6); 5, yes; 6, yes (H4). Each is a small change if a clinician answers otherwise.

## 15. As Built (2026-12-15)

**Built:** migration `20261215000000_clinical_summary` (applied to the test and the development databases): seven enums, the five tables of §4 with their checks, the two case-insensitive partial unique indexes, the column grants (ADR-0020), the move of `patients.allergies` and the drop of the column, and the reworded descriptions of `encounters.intake` and `encounters.document`; `prisma/schema/clinical-summary.prisma` with the back-relations on `Patient`, `Tenant` and `TenantMembership`; the five models in `TENANT_OWNED_MODELS` and the tenant client; the module of §10 with the thirteen routes of §5 (one read, twelve writes; the four creates take an `Idempotency-Key`); `allergies` removed from the patient DTOs and response; the audit actions of §7 and the read log `patient.clinical_summary_viewed`; `isPartialDate` / `isPartialDateInRange` in the validation code map; the dev-seed summaries of §12; `docs/openapi.json` 92 → 105 operations (existing operations unchanged; only the three patient schemas lost `allergies`); ADR-0020 and the docs of §12, plus the frontend guide `docs/clinical-summary-integration.md` (written 2026-12-16; `docs/clinical-integration.md` points to it, as it does for appointments and consultations).

**Deviations from this plan, and why:**

1. **The §9 one-step links are deferred** (`TODO-LATER L-43`), to keep the sub-phase small now that encounters and prescriptions exist; no `source_encounter_id` column. Recorded on approval (§3, §9, H1).
2. **`patient_allergy_assessments` has no `version`** (§4 listed one): the API never edits the row, it only holds the confirmation and is the lock. It gained `created_at` / `updated_at` like every table.
3. **A duplicate active allergy or condition is `409 CONFLICT_UNIQUE`**, not `CONFLICT` (§6 first said `CONFLICT`): the partial unique index raises it, so a duplicate sent alone and two sent in parallel get the same answer, and the catalog code says what happened. Recorded on approval.
4. **`PATIENT_ARCHIVED` carries its own static message** ("Restore it before changing it."): the catalog's default speaks of booking a visit. No new error code (§6).
5. **The policy and the shared writer live in `entries/`**, not at the module root (§10 first draft): CLAUDE.md keeps a module root to the module, controllers and `dto/`. The writer (`ClinicalEntryWriter.writeForPatient`, `changeEntryStatus`) holds the transaction, patient check, version check and audit row that seven lifecycle changes and four creates would otherwise repeat.
6. **Write responses** (§5.2 did not say): each create and lifecycle change answers with the entry (`201` / `200`), and `…/allergies/no-known` answers with `{ patientId, allergyState, noKnownAllergiesAt }`; the client re-reads the summary. Severity defaults to `unknown`; the allergy category is required.
7. **Marking a resolved condition or a stopped medication entered in error clears its `resolved_on` / `stopped_on`** (the checks allow those dates only on `resolved` / `stopped`); the audit row lists `status` and `statusReason`.
8. **The database's partial-date check is the shape only** (years 1900–2099, month 01–12, day 01–31); the DTO also refuses impossible days (`2026-02-30`) and the future (one day of grace for clinics ahead of UTC, as birth dates).
9. **`createdAt` / `updatedAt` of a new entry come from the app's clock**, as signing and amendment times do.
10. **No automated test of the §8 data move** (§11 listed one): the migration runs once per database before any test can seed rows. It was checked by hand on the development database, which had one patient with allergy text: Maria Santos's "Penicillin" became one active entry (`other`, `unknown`, the review note, authored by her last editor) and the column is gone. Blank text and no text are not covered by a test.
11. **The seed skips a patient who already has any summary entry or an assessment row**, and archived patients, so a rerun (also after archiving by hand) adds nothing. On a development database seeded before 5.4a, Maria Santos therefore keeps her moved allergy instead of the seeded penicillin allergy and asthma.
12. **Tests changed because requirements changed:** `patients.e2e-spec.ts` (`allergies` left the documented response keys; it is now refused on register and edit, `UNKNOWN_FIELD`; the 2000-character length case moved to `notes`; the log-hygiene marker moved to `notes`), `request-id-and-logging.e2e-spec.ts` (its marker moved from `allergies` to `notes`).

**Tests added:** `test/clinical-summary.e2e-spec.ts` (48: shapes, validation, ordering, the allergy state including a parallel confirmation and allergy repeated 10 times, lifecycle changes, entries in error, duplicates also in parallel, the 200 limit, an archived patient, roles, isolation, audit rows with field names only, the fail-closed read log, idempotency, log hygiene); five in `test/clinical-schema.e2e-spec.ts` (registry, composite foreign keys, checks, the unique indexes, the column grants as the runtime role); thirteen rows in each of the authorization and isolation matrices (the isolation matrix now covers 58 routes with an id); two in `test/dev-seed.e2e-spec.ts`; `partial-date.decorator.spec.ts`, `allergy-state.spec.ts`, `clinical-entry.policy.spec.ts`.

**Verified (2026-12-15):** `npm run lint` (no warnings), `format:check`, `tsc --noEmit` and `build` clean; 719 unit and architecture tests green; the whole e2e suite 1616 of 1617 green (44 files), the one failure being `me-profile.e2e-spec.ts` "a used, expired, unknown or other-type token is TOKEN_INVALID", which predates 5.4 (plans/04-encounters §17); `prisma migrate diff` against the migrated test database: empty; `npm run db:seed:dev` run twice against the development database.

**Not verified:** the GitHub Actions run and the Docker `migrate` image with the new migration; the frontend against these endpoints; the parallel tests ran 10 times, not under load.
