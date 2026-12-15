# Clinical summary: frontend integration guide (backend sub-phase 5.4a)

For the people (or AI agent) building the DocTayo web app's patient and consultation screens. Read [frontend-integration.md](frontend-integration.md) first for sign-in, tokens, clinic selection, errors and conventions, and the "Rules that apply to every clinical request" in [clinical-integration.md](clinical-integration.md) (`X-Expected-Tenant-Id`, `Idempotency-Key`, `version`, no caching). **The exact request and response shapes are in [openapi.json](openapi.json)**: regenerate the client types from it. Paths below leave out the `/api/v1` prefix.

The clinical summary answers "what does this patient have?" on one screen: allergies, conditions (the problem list), medications, and past, family and social history, including what happened before the patient came to this clinic. Available since 2026-12-15. Background: [plans/04-clinical-history.md](../plans/04-clinical-history.md), [ADR-0020](adr/0020-clinical-summary-entries-never-edited.md).

| Part | Screens | Calls |
|---|---|---|
| [0. Do this first](#0-do-this-first-allergies-left-the-patient) | Patient form, patient page, consultation page | Stop using `patient.allergies` |
| [A. Reading the summary](#a-reading-the-summary) | Summary section on the patient page and beside a consultation | `GET /patients/:patientId/clinical-summary` |
| [B. The allergy state](#b-the-allergy-state) | Allergy banner, "No known allergies" button | `POST …/allergies/no-known` |
| [C. Recording entries](#c-recording-entries) | Add allergy, condition, medication, history | `POST …/allergies`, `…/conditions`, `…/medications`, `…/history-entries` |
| [D. Changing an entry's status](#d-changing-an-entrys-status) | "No longer applies", "Resolved", "Stopped", "Entered in error" | `POST …/:entryId/inactivate`, `/resolve`, `/stop`, `/entered-in-error` |
| [E. Errors](#e-errors) | Every form above | |

## 0. Do this first: allergies left the patient

**This is a breaking change, and it affects patient safety.** The free-text `allergies` field was removed from the patient:

- `GET /patients/:patientId` and every patient list no longer return `allergies`. A screen that still reads `patient.allergies` gets `undefined`, and if it shows "None recorded" for a missing value it now says that **for every patient, including those with allergies**. Remove those reads before anything else.
- `POST /patients` and `PATCH /patients/:patientId` refuse a body that contains `allergies` (even `null` or blank text): `400 VALIDATION_FAILED`, `UNKNOWN_FIELD` on `allergies`. Remove the field from the registration and edit forms, their default values and their length limits.
- Allergies are now clinical data: only clinical roles (`encounters.read`) see them. Reception, owners and clinic admins no longer see allergies anywhere. Show the allergies section only to someone who holds `encounters.read`, and read it from the summary (part A).
- Existing allergy text was **moved**, not lost: each patient who had text got one active allergy entry with the text as typed, `category: other`, `severity: unknown` and the note "Moved from the patient record; not yet reviewed by a clinician". The text may even say "none" or "NKA". Recognise them by that exact `notes` text and show them with a "needs review" mark, so a doctor marks them entered in error and records them properly (part D).

In the web app as of commit `fa21332` this touches the patient form values and fields (`src/features/patients/form/`), the patient page's Allergies section (`src/features/patients/record/PatientPage.tsx`) and the consultation page's Allergies section (`src/features/consultations/record/RecordSections.tsx`, which reads the patient record and says "not logged": the summary read **is** logged, see A).

## Who may do what

Decide from `GET /me` → `permissions`, never from role names.

| Action | Permission | Default roles |
|---|---|---|
| Read the summary | `encounters.read` | doctor, nurse |
| Record an allergy, a medication or a history entry; confirm "no known allergies" | `encounters.intake` | doctor, nurse |
| Record a condition; take any entry off a list (inactivate, resolve, stop, entered in error) | `encounters.document` | doctor |

So a nurse records what the patient reports but does not decide that something no longer applies. Hide each control the person cannot use; the API answers `403 FORBIDDEN` otherwise.

## A. Reading the summary

`GET /patients/:patientId/clinical-summary` (optional `?includeEnteredInError=true`) answers, in one response and never paginated:

```json
{
  "data": {
    "patientId": "…",
    "allergyState": "has_allergies",
    "noKnownAllergiesAt": null,
    "allergies": [
      {
        "id": "…", "substance": "Penicillin", "category": "medication",
        "reaction": "Anaphylaxis", "severity": "severe", "onset": "2012", "notes": null,
        "status": "active", "statusReason": null, "version": 1,
        "recordedBy": { "membershipId": "…", "fullName": "Dr. Dan Doctor" },
        "createdAt": "2026-12-15T01:00:00.000Z", "updatedAt": "2026-12-15T01:00:00.000Z"
      }
    ],
    "conditions": [ … ],
    "medications": [ … ],
    "history": [ … ]
  }
}
```

- **Already sorted; keep the order.** Allergies: active first, then most severe first (`severe`, `moderate`, `mild`, `unknown`), then newest. Conditions: `active`, then `resolved`. Medications: `current`, then `stopped`. History: by category (`surgery`, `hospitalisation`, `family`, `social`, `other`), then latest date first.
- **Entries in error are left out** unless `includeEnteredInError=true` (offer it as "Show entries entered in error", shown struck through).
- **Every read is logged** with who read it (as opening a consultation is). Fetch it when the screen or section opens, once; do not poll, prefetch on hover, or re-fetch on window focus. If the log cannot be written the read fails with `500`: show "The clinical summary could not be loaded" and a retry, never an empty summary.
- It works for an **archived** patient (read only; see E).
- `recordedBy` is who entered it; `updatedAt` moves when its status changes.
- Each section holds at most 200 entries per patient.

**Where to show it:** a section on the patient page (for `encounters.read` holders only) and beside the consultation being written. Put allergies first and make `severe` ones stand out.

## B. The allergy state

`allergyState` is one of three values. Show each differently, because **an empty allergy list does not mean "no allergies"**:

| `allergyState` | Meaning | Show |
|---|---|---|
| `not_assessed` | Nobody has recorded an allergy or confirmed there is none | "Allergies not yet asked", a prompt to ask the patient, and a **No known allergies** button for `encounters.intake` |
| `no_known_allergies` | A clinician confirmed none (`noKnownAllergiesAt`) | "No known allergies (confirmed 15 Dec 2026)" |
| `has_allergies` | At least one active allergy | The list |

- **No known allergies:** `POST /patients/:patientId/allergies/no-known` with no body. It answers `{ patientId, allergyState, noKnownAllergiesAt }`. Pressing it again moves the time (a fresh confirmation). It is `409 CONFLICT` while an allergy is active: take that allergy off the list first.
- **Recording an allergy ends the confirmation:** the state becomes `has_allergies`. If that allergy is later taken off the list, the state becomes `not_assessed` again, not "no known allergies": someone must confirm again.

## C. Recording entries

Each is a `POST` that creates one entry and answers `201` with it. **Send an `Idempotency-Key`** (a fresh UUID per press of Save, the same one for retries), so a double tap records one entry. Text is trimmed; optional text left blank is stored as none. Fields not listed are refused (`UNKNOWN_FIELD`): never send `status`, `version`, `patientId` or author fields.

| Call | Fields (max length) | Permission |
|---|---|---|
| `POST /patients/:patientId/allergies` | `substance`* (200), `category`* (`medication`, `food`, `environment`, `other`), `reaction` (500), `severity` (`severe`, `moderate`, `mild`, `unknown`; default `unknown`), `onset` (partial date), `notes` (1000) | `encounters.intake` |
| `POST /patients/:patientId/conditions` | `description`* (500), `icd10Code` (format only, any case; pick it with `GET /icd10-codes?q=`, as for diagnoses), `onset` (partial date), `notes` (1000) | `encounters.document` |
| `POST /patients/:patientId/medications` | `genericName`* (200), `brandName` (200), `strength` (50), `instructions` (500), `startedOn` (partial date), `notes` (1000) | `encounters.intake` |
| `POST /patients/:patientId/history-entries` | `category`* (`surgery`, `hospitalisation`, `family`, `social`, `other`), `description`* (500), `relative` (100, **family only**), `occurredOn` (partial date), `notes` (1000) | `encounters.intake` |

\* required.

- **Partial dates:** `YYYY`, `YYYY-MM` or `YYYY-MM-DD`, from 1900 and not in the future (patients often remember only a year). Offer a year field with optional month and day, and send only what was entered, zero padded (`2018-03`). Show them as entered ("2018", "Mar 2018"); never convert them to a date-time.
- **No duplicates while active:** a second active allergy to the same substance, or a second active condition with the same description (any letter case), is `409 CONFLICT_UNIQUE`. Point the user at the existing entry. Medications and history have no such rule (the same drug can be listed at two strengths).
- **A medication someone else prescribed** goes here too; the doctor's own prescriptions in a consultation are not copied into the summary automatically (and there is no "add to medications" button yet).
- After a save, re-read the summary (A) rather than inserting the entry yourself: ordering and the allergy state are computed by the API.

## D. Changing an entry's status

**Entries are never edited or deleted.** There is no edit form. A wrong entry is marked **entered in error** (with a reason) and entered again; an entry that stopped being true changes status. Each call sends the entry's `version` and answers `200` with the changed entry (its `version` moved on).

| Action | Call | Body | Allowed from |
|---|---|---|---|
| Allergy no longer applies | `POST …/allergies/:entryId/inactivate` | `reason`* (500), `version` | `active` |
| Condition resolved | `POST …/conditions/:entryId/resolve` | `resolvedOn` (partial date, optional), `version` | `active` |
| Medication stopped | `POST …/medications/:entryId/stop` | `stoppedOn` (partial date, optional), `version` | `current` |
| Entered in error (any section) | `POST …/{allergies,conditions,medications,history-entries}/:entryId/entered-in-error` | `reason`* (500), `version` | any status except `entered_in_error` |

`…` is `/patients/:patientId`. All four need `encounters.document` (doctor).

- `resolvedOn` / `stoppedOn` may not be before the start (`onset` / `startedOn`). They are compared at the coarser of the two precisions, so `2020` is not before `2020-05`. Otherwise `400`, `OUT_OF_RANGE` on that field.
- Nothing can be done with an entry that is `entered_in_error`; hide its actions.
- A condition that comes back after being resolved is a **new** entry, not a reactivation.
- Ask for the reason in the confirm dialog ("Why is this entered in error?"); it is shown to the next clinician in `statusReason`.

## E. Errors

| Code | When | What the screen does |
|---|---|---|
| `VALIDATION_FAILED` | A bad, missing or unknown field (`details[]` has the field and a code such as `REQUIRED`, `TOO_LONG`, `INVALID_FORMAT`, `INVALID_VALUE`, `OUT_OF_RANGE`, `UNKNOWN_FIELD`) | Show each `details[].message` at its field |
| `NOT_FOUND` | Unknown patient or entry, an entry of another patient, or anything of another clinic | "We could not find this"; go back to the patient |
| `CONFLICT_UNIQUE` | An active allergy to the same substance, or an active condition with the same description, already exists | "Already on the list" |
| `CONFLICT` | The entry is not in a status this change starts from; "no known allergies" while an allergy is active; a section already holds 200 entries | Re-read the summary |
| `VERSION_CONFLICT` | Someone changed the entry first | Re-read the summary and let the user decide again |
| `PATIENT_ARCHIVED` | Any write for an archived patient (message: "This patient record is archived. Restore it before changing it.") | Show the message; hide the add and change controls on an archived patient |
| `FORBIDDEN` | Not a clinical role, or a nurse taking an entry off a list or recording a condition | Should not happen if controls follow the permission table |
| `IDEMPOTENCY_KEY_REUSED` / `_IN_USE` | See [clinical-integration.md](clinical-integration.md) | As for other creates |
| `INTERNAL_ERROR` on the summary read | Also when the read could not be logged | "Could not be loaded", retry; never show an empty summary |

## Suggested order of work

1. **Part 0**, in one change: remove `allergies` from the patient types, forms and pages; regenerate the client types from `openapi.json`. Ship this before or with step 2, so no screen says "None recorded" from a field that no longer exists.
2. **The read (A, B)**: the summary section on the patient page and the consultation page, with the three allergy states and the "needs review" mark on moved allergies. This restores what part 0 removed, for clinical roles.
3. **Recording (C)** and the "No known allergies" button.
4. **Status changes (D)**, then "Show entries entered in error".

## Seeded data

After `npm run db:seed:dev` on a fresh database, Sunrise Clinic patients have summaries recorded by `doctor@sunrise.test`:

| Patient | Summary |
|---|---|
| Pedro Bautista Jr. | Diabetes and hypertension active, pneumonia resolved; Metformin and Losartan current, Amoxicillin stopped; a sulfonamide allergy (moderate); an appendectomy, family and social history |
| Maria Santos | A severe penicillin allergy, asthma |
| Lourdes Navarro | Osteoarthritis and hypothyroidism; two current medications and one entered in error; a hospital stay |
| Angela Reyes | "No known allergies" confirmed, nothing else |
| Maria Theresa Santos | Nothing: `not_assessed` |

On a database seeded **before** 5.4a, Maria Santos instead keeps the allergy moved from her old patient field (a "needs review" entry), and the seed does not add hers. Sign in as `doctor@sunrise.test` to change entries and as `nurse@sunrise.test` to see the nurse's limits.

## Not available yet

- Editing an entry (by design, see D) and deleting one (never).
- Adding a consultation's diagnosis to the problem list, or a prescription item to the medications, in one step (`L-43` in the API's `later.md`).
- Immunisations (`L-44`); drug–allergy and drug–drug warnings when prescribing (`L-45`).
- A "has allergies" flag for reception (asked of clinicians in plans/04-clinical-history §14 item 2).
