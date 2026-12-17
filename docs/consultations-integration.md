# Consultations: frontend integration guide (backend sub-phases 5.4 and 5.5a-c)

For the people (or AI agent) building the DocTayo web app's consultation screens (frontend Phase 10). Read [frontend-integration.md](frontend-integration.md) first for sign-in, tokens, clinic selection, errors and conventions, and the "Rules that apply to every clinical request" in [clinical-integration.md](clinical-integration.md). **The exact request and response shapes are in [openapi.json](openapi.json)** (tags `encounters` and `practitioners`; 91 operations in total). This guide covers what that file cannot say: which call each screen makes, the rules behind each answer, and what to show for each error.

The API calls a consultation an **encounter**: one time a patient is seen. Paths below leave out the `/api/v1` prefix. Prescriptions (backend sub-phases 5.5a to 5.5c: writing, printing, each doctor's template, the stored signature) have their own guide, [prescriptions-integration.md](prescriptions-integration.md) ([part F](#f-prescriptions)); the ICD-10 code search for diagnoses is available since 5.5 ([part G](#g-icd-10-code-search)).

| Part | Screens | Calls |
|---|---|---|
| [A. Start a consultation](#a-start-a-consultation) | "Start consultation" on a checked-in appointment or walk-in | `POST /encounters`, `GET /encounters?appointmentId=` |
| [B. Intake](#b-intake) | The nurse's chief complaint and vital signs | `PATCH /encounters/:id`, `POST`/`DELETE …/vital-signs` |
| [C. The doctor's note](#c-the-doctors-note) | SOAP notes with autosave, diagnoses | `PATCH /encounters/:id`, `POST`/`PATCH`/`DELETE …/diagnoses` |
| [D. Sign, amend, void](#d-sign-amend-void) | The sign button; corrections; "started by mistake" | `POST …/sign`, `…/amendments`, `…/void` |
| [E. Reading records](#e-reading-records) | The consultation page; a patient's history; "my unsigned drafts" | `GET /encounters/:id`, `GET /patients/:patientId/encounters`, `GET /encounters?practitionerMembershipId=&status=draft` |
| [F. Prescriptions](#f-prescriptions) | The prescription editor, printing, template settings, the doctor's signature | In [prescriptions-integration.md](prescriptions-integration.md) |
| [G. ICD-10 code search](#g-icd-10-code-search) | The diagnosis code typeahead | `GET /icd10-codes?q=` |

Build them in that order.

**Test accounts** (after the backend's `npm run db:seed:dev`; password `dev-password-change-me-123`): `doctor@sunrise.test` (writes, signs, amends), `nurse@sunrise.test` (intake only), `reception@sunrise.test` and `owner@sunrise.test` (no access to medical records). The seed is described in [Seeded data](#seeded-data).

---

## Rules for every consultation call

- **Medical records are for clinical roles only.** Decide from `GET /me` → `permissions`, never from role names:

  | Permission | Default holders | Unlocks |
  |---|---|---|
  | `encounters.read` | doctor, nurse | the record, a patient's history, the consultation lists |
  | `encounters.intake` | doctor, nurse | start a consultation, chief complaint, vital signs |
  | `encounters.document` | doctor | the four SOAP notes, diagnoses, the prescription, handing over to another doctor |
  | `encounters.sign` | doctor | sign, amend, void |

  Owners, clinic admins and receptionists hold none of them: do not show them a "Consultation" tab at all. A doctor who also owns the clinic has both roles and sees everything.
- **Opening a record is recorded.** Every `GET /encounters/:id` and `GET /patients/:patientId/encounters` writes a row (who, when) that the clinic can audit. Do not prefetch records the user did not open, and do not poll them. If the row cannot be written, the API answers `500` and returns no record: show a generic error and let the user try again.
- **Keep the `version` of the last answer.** Saving, signing and voiding send `version`. Every write answers with the whole consultation, and adding or removing vital signs or diagnoses moves `version` on too, so always replace your copy with the answer.
- **Send one write at a time per consultation.** Two writes in flight can make the second one stale (`409 VERSION_CONFLICT`). Queue them in the order the user made them.
- **Send `X-Expected-Tenant-Id`** on every call, and an **`Idempotency-Key`** on `POST /encounters`, `POST …/vital-signs` and `POST …/amendments` (a fresh UUID per user action, reused for retries of that action).
- **Nothing is cached** (`Cache-Control: no-store`). Never keep notes in `localStorage` or `sessionStorage`; the server-side draft is the copy (that is why autosave exists).

### The consultation

`status`: `draft` (being written), `finalized` (signed; the record can no longer change), `voided` (started by mistake; kept, never deleted). The `patient` holds only what the screen needs: number, name, `sex` and `birthDate` (a date, never a time); for contact details call `GET /patients/:patientId`. `practitioner` is the doctor who will sign. `vitalSigns` are oldest measurement first, `diagnoses` primary first, `amendments` oldest first. Measurements are JSON numbers (`37.2`), not strings; `bmi` is computed when a set has weight and height.

---

## A. Start a consultation

From the appointment page or the day view, for an appointment that is `checked_in` (booked or walk-in):

1. `GET /encounters?appointmentId=<id>`: if a row comes back, open it (`GET /encounters/:id`) instead of starting another.
2. Otherwise `POST /encounters` with `{ patientId, branchId, practitionerMembershipId, appointmentId }`, using the appointment's patient, branch and practitioner.

`appointmentId` is optional: a patient may be seen without one (no front-desk visit). The practitioner may differ from the appointment's (a covering doctor).

| Answer | What to show |
|---|---|
| `201` | Open the consultation (it is a `draft`, `version` 1) |
| `409 CONFLICT` | The appointment is not checked in, belongs to another patient or branch, or already has a consultation: reload the appointment, and open its consultation if it has one |
| `409 PATIENT_ARCHIVED` | The patient record is archived; restore it first |
| `422 NOT_A_PRACTITIONER` | The chosen doctor has no active practitioner profile |
| `400` on `branchId` | The branch is closed |

## B. Intake

- **Chief complaint:** `PATCH /encounters/:id` with `{ version, chiefComplaint }` (at most 1 000 characters). The nurse can save this field only.
- **Vital signs:** `POST /encounters/:id/vital-signs` with at least one measurement. Limits refuse typing errors, not unusual patients:

  | Field | Range |
  |---|---|
  | `systolicMmhg` / `diastolicMmhg` | 40–300 / 20–200, both or neither, systolic above diastolic |
  | `heartRateBpm` | 20–250 |
  | `respiratoryRate` | 4–80 per minute |
  | `temperatureC` | 30.0–45.0, one decimal |
  | `oxygenSaturationPct` | 50–100 |
  | `weightKg` / `heightCm` | 0.3–400 (two decimals) / 20–260 (one decimal) |

  `measuredAt` is optional (default now); it may not be in the future or more than 24 hours before the consultation started. An empty set is `400` on `measurements`. At most 20 sets (`409 CONFLICT`).
- **A mistyped set:** `DELETE /encounters/:id/vital-signs/:vitalSignsId` while a draft. It answers `200` with the consultation (not `204`), because its `version` moved on.

## C. The doctor's note

### Autosave

`PATCH /encounters/:id` with `version` and only the fields that changed: `chiefComplaint`, `subjective`, `objective`, `assessment`, `plan` (each SOAP note at most 20 000 characters; `null` or blank text clears one). Text is stored exactly as typed, spaces included.

- **Save after a pause in typing (about 3 seconds)**, and when the user leaves the field or the page, not on a timer: every save that changes something is written to the clinic's audit log. A save that changes nothing answers `200` with the same `version`.
- **`409 VERSION_CONFLICT`**: the consultation changed elsewhere (another tab, the nurse added vital signs). Reload it, show what changed, and let the user decide; do not overwrite blindly.
- **`409 RECORD_FINALIZED`**: it was signed or voided meanwhile. **Stop autosaving**, reload it read-only, and offer an amendment if the user had more to say.
- **`403 FORBIDDEN`**: the user lacks `encounters.document` (a nurse sending a SOAP note). Nothing was saved. Hide those fields for them.

**Handing over:** `PATCH` with `practitionerMembershipId` (needs `encounters.document`; `422 NOT_A_PRACTITIONER` for someone who cannot sign). The new doctor is then the only one who can sign.

### Diagnoses

`POST /encounters/:id/diagnoses` with `{ description, icd10Code?, isPrimary? }`; `PATCH …/diagnoses/:diagnosisId` with any of those (`icd10Code: null` clears the code); `DELETE …/diagnoses/:diagnosisId`. All need `encounters.document` and a draft, and answer with the whole consultation.

- `icd10Code` is checked for format only, never against the code list: a letter; then two digits, a digit and a letter, or a letter and a digit; then an optional dot and up to four more (`J06.9`, `A90`, `C4A.0`, `S72.001A`, `QA0.0101`). It is stored in capitals, so `j06.9` is fine. A bad one is `400 INVALID_FORMAT` on `icd10Code`. Offer the code search ([part G](#g-icd-10-code-search)) to fill it.
- **One primary:** marking a diagnosis primary moves the flag from the current one; you never need to clear it first.
- At most 20 per consultation (`409 CONFLICT`).

## D. Sign, amend, void

### Sign

`POST /encounters/:id/sign` with `{ version }`. Only the consultation's own practitioner, with a non-blank `assessment` or at least one diagnosis. Show a confirmation first: **signing cannot be undone.** A linked checked-in appointment becomes `completed` at the same moment.

| Answer | What to show |
|---|---|
| `200` | The record, now `finalized`; switch the screen to read-only |
| `403 NOT_ENCOUNTER_PRACTITIONER` | Another doctor's consultation ("Only Dr. X can sign this") |
| `422 ENCOUNTER_INCOMPLETE` | Ask for an assessment or a diagnosis |
| `422 PRESCRIBER_DETAILS_MISSING` | There is a prescription and the doctor's practitioner profile has no PRC licence number (`details[].field` is `prcLicenseNumber`). A clinic admin fills it in on the doctor's profile; then sign again. Nothing was signed |
| `422 SIGNATURE_MISSING` | There is a prescription, the doctor's template places a stored signature, and none is stored ([prescriptions-integration.md](prescriptions-integration.md#b-signing-issues-it)). Nothing was signed |
| `409 VERSION_CONFLICT` | It changed since the doctor last saw it (for example a diagnosis was added): reload and let them review what they sign |
| `409 CONFLICT` | Already signed or voided |

### Amend

After signing, the record never changes. A correction is `POST /encounters/:id/amendments` with `{ text, reason }` (at most 5 000 and 500 characters), with an `Idempotency-Key`: an amendment is permanent. Any doctor may amend; the author is recorded and shown in `amendments`. On a draft or a voided consultation: `409 CONFLICT`. Show amendments beside the note, with author and time, never merged into it.

### Void

A draft started by mistake (wrong patient): `POST /encounters/:id/void` with `{ version, reason }`. It is kept as `voided`, never deleted, and its appointment stays checked in, so a new consultation can be started for it. A signed consultation cannot be voided (`409 CONFLICT`): amend it instead.

## E. Reading records

- **The consultation page:** `GET /encounters/:id` (logged).
- **A patient's history:** `GET /patients/:patientId/encounters?page=&pageSize=` (logged): newest first, each row with its date, branch, practitioner, status, chief complaint, every diagnosis (primary first) and the number of amendments. Drafts are listed (show them as "In progress"); voided ones only with `includeVoided=true`. It works for an archived patient.
- **"My unsigned consultations":** `GET /encounters?practitionerMembershipId=<your membershipId from GET /me>&status=draft`. **The consultation of an appointment:** `GET /encounters?appointmentId=`. These rows carry no clinical text (patient, practitioner, status, start time) and are not logged. At least one filter is required (`400` otherwise).

## F. Prescriptions

Moved to their own guide, **[prescriptions-integration.md](prescriptions-integration.md)**: writing the prescription inside the doctor's note (`PUT`/`DELETE /encounters/:id/prescription`), how signing numbers and issues it, printing (`GET /encounters/:id/prescription/print`, logged), each doctor's template and the branch phone, the doctor's stored signature, every error, and suggested phases for the work. In short: the doctor writes it while the consultation is a draft (`encounters.document`); it is part of the record (`prescription` on every consultation answer); signing gives it its number (`RX-000123`) and freezes it.

## G. ICD-10 code search

`GET /icd10-codes?q=` (`reference.read`, held by every role) answers up to 20 matches, best first: `{ data: [{ code, description, isComplete }] }`. Use it as a typeahead on the diagnosis form (debounce about 250 ms) and put the chosen `code` in `icd10Code`; keep the doctor's own wording in `description` if they prefer it.

- **What it searches:** the **ICD-10-CM** list (the US clinical modification of ICD-10, 2026 release), not the WHO ICD-10 that PhilHealth uses: most common codes are the same, but ICD-10-CM has more detail (up to seven characters) and some codes of its own (ADR-0019).
- **What `q` can be:** the start of a code, with or without its dot (`j06`, `J069`, `c4a`): that code and the ones below it, shortest first. Anything else is words of the description (`dengue`, `upper respiratory`, `type 2 diabetes`), in any case, accents ignored, typing errors tolerated (`hypertensoin`). Abbreviations (`UTI`) find nothing useful (`TODO-LATER L-42`). 2 to 100 characters, otherwise `400 VALIDATION_FAILED` (`TOO_SHORT`, `TOO_LONG`, `REQUIRED` on `q`).
- **`isComplete: false`** marks a heading with more specific codes below it (`J06`, "Acute upper respiratory infections of multiple and unspecified sites"). Show it, but suggest a complete code.
- **Empty list:** nothing matched, or the list has not been loaded on that server (`npm run icd10:load`, see the README). The diagnosis form works without it.

---

## Changes to existing screens

- **Appointments:** a signed consultation sets its appointment to `completed`. A `completed` appointment can no longer be checked in, cancelled, marked no-show or moved (`409 CONFLICT`). Show "Completed" in the day view.
- **Patient page:** for users with `encounters.read`, a "Consultations" tab from `GET /patients/:patientId/encounters`. Do not load it until the tab is opened (every load is logged).

### New error codes

| Code | HTTP | When |
|---|---|---|
| `RECORD_FINALIZED` | 409 | A change to a signed or voided consultation, its vital signs or diagnoses |
| `NOT_ENCOUNTER_PRACTITIONER` | 403 | Signing another doctor's consultation |
| `ENCOUNTER_INCOMPLETE` | 422 | Signing without an assessment or a diagnosis |
| `PRESCRIBER_DETAILS_MISSING` | 422 | Signing a consultation with a prescription while the doctor's profile has no PRC licence number (5.5a) |
| `NOT_PROFILE_OWNER` | 403 | Reading, saving or previewing another doctor's prescription template without `practitioners.manage` (5.5b); reading or storing another doctor's signature, or removing it without `practitioners.manage` (5.5c) |
| `SIGNATURE_MISSING` | 422 | Signing a prescription when the template places a stored signature and none is stored (5.5c) |

Their messages are in [error-codes.md](error-codes.md).

## Seeded data

`npm run db:seed:dev` adds, at Sunrise Clinic's Main branch, for today (in the branch's zone): the nurse's **draft** for today's walk-in, Lourdes Navarro (chief complaint and one set of vital signs), and a **signed** consultation for today's checked-in appointment (the child Angela Reyes: SOAP notes, two diagnoses with one primary and coded `J06.9`, a two-item prescription issued as `RX-000001`, one amendment), which completes that appointment. The doctor has also started a one-item prescription on the nurse's draft. `doctor@sunrise.test` has a prescription template (one header line, a footer note, clinic hours shown), and a stored sample signature (a generated scribble), so the signed prescription prints with them and with `signatureLine: embedded`. Running the seed again the same day adds nothing; on a later day it adds that day's set. All texts are invented.

## Not available yet

- Attachments (scans, lab results): not planned in Phase 5. Dangerous-drug (S2) prescriptions and the special yellow form: `TODO-LATER L-36`.
- A reminder for consultations left unsigned past their day (`TODO-LATER L-33`), backdated consultations for paper records (`TODO-LATER L-34`).
