# Consultations: frontend integration guide (backend sub-phases 5.4 and 5.5a-c)

For the people (or AI agent) building the DocTayo web app's consultation screens (frontend Phase 10). Read [frontend-integration.md](frontend-integration.md) first for sign-in, tokens, clinic selection, errors and conventions, and the "Rules that apply to every clinical request" in [clinical-integration.md](clinical-integration.md). **The exact request and response shapes are in [openapi.json](openapi.json)** (tags `encounters` and `practitioners`; 91 operations in total). This guide covers what that file cannot say: which call each screen makes, the rules behind each answer, and what to show for each error.

The API calls a consultation an **encounter**: one time a patient is seen. Paths below leave out the `/api/v1` prefix. Writing a prescription is available since backend sub-phase 5.5a ([part F](#f-the-prescription)), printing it with each doctor's header and footer since 5.5b ([part G](#g-printing-a-prescription), [part H](#h-prescription-settings)), and the doctor's stored signature on it since 5.5c ([part I](#i-the-doctors-signature)), and the ICD-10 code search for diagnoses since 5.5 ([part J](#j-icd-10-code-search)).

| Part | Screens | Calls |
|---|---|---|
| [A. Start a consultation](#a-start-a-consultation) | "Start consultation" on a checked-in appointment or walk-in | `POST /encounters`, `GET /encounters?appointmentId=` |
| [B. Intake](#b-intake) | The nurse's chief complaint and vital signs | `PATCH /encounters/:id`, `POST`/`DELETE …/vital-signs` |
| [C. The doctor's note](#c-the-doctors-note) | SOAP notes with autosave, diagnoses | `PATCH /encounters/:id`, `POST`/`PATCH`/`DELETE …/diagnoses` |
| [D. Sign, amend, void](#d-sign-amend-void) | The sign button; corrections; "started by mistake" | `POST …/sign`, `…/amendments`, `…/void` |
| [E. Reading records](#e-reading-records) | The consultation page; a patient's history; "my unsigned drafts" | `GET /encounters/:id`, `GET /patients/:patientId/encounters`, `GET /encounters?practitionerMembershipId=&status=draft` |
| [F. The prescription](#f-the-prescription) | The prescription editor inside the doctor's note | `PUT`/`DELETE /encounters/:id/prescription` |
| [G. Printing a prescription](#g-printing-a-prescription) | "Print" on a prescription, draft or signed | `GET /encounters/:id/prescription/print` |
| [H. Prescription settings](#h-prescription-settings) | A doctor's header and footer; the branch phone | `GET`/`PUT /practitioners/:profileId/prescription-template`, `…/preview`, `PATCH /branches/:id` |
| [I. The doctor's signature](#i-the-doctors-signature) | "My signature" (draw or upload); removing a departed doctor's | `GET`/`PUT`/`DELETE /practitioners/:profileId/signature` |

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

- `icd10Code` is checked for format only, never against the code list: a letter; then two digits, a digit and a letter, or a letter and a digit; then an optional dot and up to four more (`J06.9`, `A90`, `C4A.0`, `S72.001A`, `QA0.0101`). It is stored in capitals, so `j06.9` is fine. A bad one is `400 INVALID_FORMAT` on `icd10Code`. Offer the code search ([part J](#j-icd-10-code-search)) to fill it.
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

## F. The prescription

One prescription per consultation, written by the doctor (`encounters.document`) while the consultation is a draft. It is part of the record: `GET /encounters/:id` returns it as `prescription` (`null` when there is none), and every encounter write answers with it.

- **Save:** `PUT /encounters/:id/prescription` with `{ items: [...], notes? }`. It replaces the whole list and the notes each time; send the list in the order to print. Each item: `genericName` (required, at most 200 characters; the Generics Act asks for it), `brandName`, `strength` (e.g. `500 mg`), `dosageForm` (e.g. `capsule`), `quantity` (e.g. `#21`), `instructions` (the "sig", required, at most 500), `duration` (e.g. `7 days`). 1 to 30 items; `notes` at most 1 000 characters (printed below the items, e.g. a follow-up date). Item fields are trimmed and blank optional ones become `null`; `notes` is kept as typed. The answer is the whole consultation with its new `version`. No `version` is sent: like a diagnosis, saving moves the consultation's version on, so take the new one from the answer before the next autosave or the sign.
- **Remove:** `DELETE /encounters/:id/prescription` (a consultation without one is `404`). To have no prescription, remove it; an empty list is `400`.
- **Errors:** `400 VALIDATION_FAILED` with fields such as `items[1].instructions`; `409 RECORD_FINALIZED` once the consultation is signed or voided.
- **Signing issues it.** When the consultation is signed, the prescription gets its number (`prescriptionNumber`, `RX-000123`, per clinic) and `issuedAt` (the signing time), and the API keeps a copy of the doctor's name, specialization, PRC and PTR numbers, the clinic and branch with its address, and the patient's name, age, sex and address **as they are at that moment**. Later changes to any of them never change an issued prescription. Signing needs the doctor's PRC licence number on their practitioner profile when there is a prescription (`422 PRESCRIBER_DETAILS_MISSING`, [part D](#sign)).

## G. Printing a prescription

`GET /encounters/:id/prescription/print` (`encounters.read`: doctors and nurses) answers everything needed to lay out the page: data, not HTML. **Every call is logged** as a read of the medical record, like opening the consultation; if the log cannot be written the call fails (`500`) and returns nothing.

- **Signed consultation:** the prescription exactly as it was issued: `prescriptionNumber`, `issuedAt`, and the doctor, clinic, branch, patient and template details copied at signing. Printing it again a year later, after the doctor changed their template or the patient moved, gives the same page.
- **Draft:** a preview built from the current details, with `isDraft: true`, no number and no signature. Print it visibly marked "DRAFT – not a valid prescription"; never hand it to a patient.
- **Layout** (the fields of the answer): `header` (clinic name, branch name, address and phone, the doctor's name and specialization, the template's `headerLines`, and `clinicHoursLines` when the doctor shows their hours), the "Rx" symbol, `patient` (name, age, sex, address, `date`), `items` in order with the **generic name above the brand** (brand in parentheses), each with strength, form, quantity, directions and duration, then `notes`, then `footer` (`footerNote`, and above the doctor's name, PRC and PTR numbers the signature area). `paperSize` is `half_letter`, `a5`, `letter` or `a4`.
- **Signature area:** `footer.signatureLine` is `embedded` on a prescription issued with the doctor's stored signature: print `footer.signature.imageDataUrl` (an `<img src>`, no request needed) above the doctor's name, at most `widthPx` by `heightPx`. `wet` when the doctor's template asks for a hand signature (or the prescription was issued before stored signatures): print a line to sign on. `none` on a draft or a specimen: print no signature at all.
- **Errors:** `404` when the consultation has no prescription; `409 CONFLICT` for a voided consultation; `403 FORBIDDEN` for receptionists, clinic admins and owners without a clinical role.

## H. Prescription settings

Each doctor has a **prescription template**: what is printed around the items besides the required details (those always come from the clinic and the doctor's profile, so a template cannot leave them out).

- `GET /practitioners/:profileId/prescription-template`: the saved template, or the defaults with `version: 0` (no header lines, no footer note, no hours, `embedSignature: true`, `half_letter`).
- `PUT /practitioners/:profileId/prescription-template` with the whole template and the `version` you read (`0` creates it): `headerLines` (0-3 lines of at most 120 characters, e.g. "Diplomate, Philippine Academy of Family Physicians"), `footerNote` (at most 300), `showClinicHours` (print the doctor's weekly hours at the consultation's branch, from their schedule), `embedSignature` (place the doctor's stored signature on signed prescriptions, the default; `false` prints a line to sign by hand) and `paperSize`. `409 VERSION_CONFLICT` when someone saved first: reload.
- `GET /practitioners/:profileId/prescription-template/preview?branchId=`: a specimen page (`isSpecimen: true`) for that branch, with an invented patient and items, for the settings screen. Not logged.
- **Who:** the doctor themselves (a doctor's `GET /me` gives their `practitionerProfileId`), or anyone with `practitioners.manage` (owners, clinic admins) setting up a doctor. Anyone else, another doctor included: `403 NOT_PROFILE_OWNER`.
- **Branch phone:** `PATCH /branches/:id` with `contactPhone` (E.164, e.g. `+63281234567`; `null` clears it). When set, it is printed on that branch's prescriptions instead of the clinic's phone.
- The template answer also carries `hasActiveSignature`: show a warning in the settings when it is `false` and `embedSignature` is `true`, because the doctor cannot sign prescriptions until they store a signature.
- A change to the template, the profile, the schedule or the branch never changes a prescription already issued.

## I. The doctor's signature

Each doctor stores an image of their handwritten signature once; it is then placed on every prescription they sign (when their template's `embedSignature` is on). It is the most sensitive image in the system, so the rules are strict:

- **Only the doctor** reads or stores it: `GET /practitioners/:profileId/signature` (their own `practitionerProfileId` from `GET /me`) answers `{ id, imageDataUrl, contentType, widthPx, heightPx, uploadedAt }` or `{ data: null }`. Anyone else, an owner or clinic admin included, gets `403` (`NOT_PROFILE_OWNER`, or `FORBIDDEN` without `encounters.sign`).
- **Store or replace:** `PUT /practitioners/:profileId/signature` with `{ imageBase64, currentPassword }`. `imageBase64` is a **PNG**, plain base64 or the `data:image/png;base64,...` URL a `<canvas>` gives (`canvas.toDataURL('image/png')`): offer "draw with finger or mouse" and "upload a photo of your signature" (convert an upload to PNG in the browser, ideally on a transparent background). At most 200 KB, 100-2 000 px wide, 30-1 000 px high. The doctor types their password again. The new signature replaces the old one at once; prescriptions already issued keep the one they were issued with.
- **Errors:** `400 VALIDATION_FAILED` with `PASSWORD_INCORRECT` on `currentPassword`, or on `imageBase64` `INVALID_FORMAT` (not a PNG), `TOO_LONG` (over 200 KB), `OUT_OF_RANGE` (size); `422 NOT_A_PRACTITIONER` for an inactive profile; `429 RATE_LIMITED` after five attempts in 15 minutes (wait `Retry-After` seconds); `409 CONFLICT` if two uploads ran at the same moment (send again).
- **Remove:** `DELETE /practitioners/:profileId/signature` answers `{ data: null }`. The doctor may remove their own; an owner or clinic admin may remove any doctor's (a doctor leaves, a device is lost) but never see or store one. `404` when none is stored.
- **Signing:** when the doctor's template places the signature and none is stored, signing a consultation with a prescription is refused with `422 SIGNATURE_MISSING`; nothing is signed. Lead the doctor to store one, or to switch the template to a hand signature.
- Never cache or keep the image: the API answers `Cache-Control: no-store`; do not put it in local storage.

## J. ICD-10 code search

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
