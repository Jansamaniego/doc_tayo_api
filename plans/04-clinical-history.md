# Plan 04 · 5.4a — Patient Clinical Summary (medical history)

> **Parent:** [`04-core-clinic-apis.md`](04-core-clinic-apis.md). The parent stays the source of truth for Phase 5; this plan proposes a new sub-phase **5.4a**, built **before** 5.4 (encounters).
> **Status:** **Draft, awaiting approval (written 2026-11-28). Nothing in this plan is built.** The decisions in §13 and the clinician questions in §14 are open.
> **Note (2026-11-29):** sub-phase 5.4 (encounters, [`04-encounters.md`](04-encounters.md)) was built first, so H1 ("before encounters") no longer applies as written, and §2 is out of date where it says no encounter, diagnosis or vital-sign model exists. Of §9, the first row is built (the history row carries the chief complaint and all diagnoses); the second (adding a diagnosis to the problem list, `source_encounter_id`) is planned in 04-encounters §15 for when this plan is built.
> **Proposed milestone:** **M5a**, between M5 and M6.

Statements marked **(verified)** were checked against the repository on 2026-11-28. Everything else is a proposed design decision.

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
| No encounter, diagnosis, vital-sign or prescription model exists | `prisma/schema/` | The clinic has no medical history data today |
| `patients.allergies` is one free-text field, at most 2000 characters | `patients.prisma`, `patient.dto.ts` | Empty means both "none" and "never asked"; no reaction or severity |
| Every role holds `patients.read` and `patients.manage` | `access-control/catalog.ts` | Reception can read and overwrite allergies, although the parent (§6.9) says patient responses never include clinical data |
| Audit entries store changed field **names** only | `patient-records.service.ts`, `AuditService` | A replaced allergy text cannot be recovered |
| The planned encounter history returns date, practitioner, status and primary diagnosis | parent §6.5 | Secondary diagnoses are hidden until the visit is opened |
| The planned diagnoses belong to one encounter each | parent §4.1 | Nothing says whether a condition is ongoing or resolved |
| The planned `POST /encounters` takes no date | parent §6.5 | Older paper records have no place |
| `encounters.read`, `.intake`, `.document` exist and go to clinical roles only (nurse: read and intake; doctor: all) | `catalog.ts` | Reusable here, no new permission keys (H2) |
| `/patients` responses already carry `Cache-Control: no-store` | `NO_STORE_PATH_PREFIXES` (plans/04-appointments §2) | New routes under `/patients/:patientId/` are covered |

## 3. Scope

**In:** four tables (§4); the clinical summary read and the write operations (§5); read logging and audit; moving the existing allergy text into the new table and removing `patients.allergies` from the patient API (H3); dev-seed histories; docs and plan sync.

**Out (proposed deferrals, added to `later.md` only once approved):**

| Item | Why |
|---|---|
| Immunisation records | Needs a vaccine schedule design; confirm demand first (H6) |
| Lab results and attachments | Already outside Phase 5 (parent §3.2) |
| Backdated encounters, bulk import of paper records | Older history is entered as summary entries with partial dates (H5) |
| Drug–allergy and drug–drug warnings | Needs a coded drug list |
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

**`patient_allergy_assessments`** (a fifth, one-row-per-patient table): `patient_id` (`UNIQUE(tenant_id, patient_id)`), `no_known_allergies_at?`, `no_known_allergies_by_membership_id?` (both or neither), `version`.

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
| Any write for an archived patient | `409 PATIENT_ARCHIVED` |
| A lifecycle change from the wrong status (resolve a resolved condition, change an entry that is `entered_in_error`) | `409 CONFLICT` |
| Duplicate active allergy or condition | `409 CONFLICT` |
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

| Sub-phase | Change |
|---|---|
| 5.4 | `GET /patients/:patientId/encounters` returns the chief complaint and **all** diagnoses, not only the primary one |
| 5.4 | A diagnosis can be added to the problem list in one step; `patient_conditions` gains an optional `source_encounter_id`. Nothing is added automatically |
| 5.5 | A prescription item can be added to current medications in one step. Nothing is added automatically |

## 10. Code layout (planned)

```
src/modules/clinical-summary/
  clinical-summary.module.ts
  clinical-summary.controller.ts          the summary read
  allergies.controller.ts, conditions.controller.ts,
  medications.controller.ts, history-entries.controller.ts
  dto/
  summary/        patient-clinical-summary.service.ts (read + read logging)
  allergies/      patient-allergies.service.ts, allergy-state.ts (+ spec)
  conditions/     patient-conditions.service.ts
  medications/    patient-medications.service.ts
  history/        patient-history-entries.service.ts
  clinical-entry.policy.ts (+ spec)       status transitions, archived patient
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

**Docs:** `docs/clinical-integration.md` (screens to calls; how to show the three allergy states; the removed field), `docs/authorization.md`, `docs/database.md`, `docs/security-privacy.md`, `docs/openapi.json`, `README.md` (seed), new ADR-0018 (clinical entries are never edited or deleted), the parent plan and `plan.md`.

| Step | Done when |
|---|---|
| S0 | H1–H7 answered; §14 answered or explicitly assumed |
| S1 | §11 tests written and failing for the expected reason; a short check that column-level grants work with Prisma's updates |
| S2 | Schema, migrations, module; `clinical-summary` and `clinical-schema` green |
| S3 | Allergy field moved; `patients` green |
| S4 | Seed, matrices, docs and plan sync; all suites green |

## 13. Decisions (`REQUIRES APPROVAL`)

- **H1 — Build this as 5.4a, before encounters.** It gives the doctor history first and does not depend on 5.4. *Alternative:* build it inside 5.4 (one delivery, later).
- **H2 — Reuse `encounters.read` / `.intake` / `.document`** with the split in §5. Their descriptions are reworded to cover the summary (a small migration). *Alternative:* new `clinical_summary.*` keys, useful only if a clinic needs someone to see the summary but not consultations.
- **H3 — Move allergies into the clinical record and remove them from the patient API.** Reception no longer sees or edits them. *Alternative:* reception keeps a read-only warning ("has allergies") in patient responses, with no detail. A clinician should confirm (§14).
- **H4 — Entries are never edited or deleted**, enforced by database grants. *Alternative:* editable entries with a revision table (friendlier for typos, more to build).
- **H5 — Older history goes in as summary entries with partial dates**; encounters are not backdated.
- **H6 — Defer immunisations.** *Alternative:* include them now if the first clinics see many children.
- **H7 — One unpaginated summary, 200 entries per section.** An exception to master plan §7.4, so a doctor never misses an entry on a second page. *Alternative:* paginate each section.

## 14. Questions for a clinician

1. Is anything missing from the summary in §1 that you check before treating a patient (for example blood type, pregnancy, latest vital signs)?
2. Should reception see that a patient has allergies?
3. May a nurse record allergies, medications and history, or only a doctor?
4. Are immunisations needed at launch?
5. Is "mild, moderate, severe, unknown" enough for allergy severity?
6. Is correcting by "entered in error" and re-entering acceptable?
