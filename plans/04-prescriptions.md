# Plan 04 · §6.6 — Prescriptions, prescription templates and stored signatures (sub-phase 5.5)

> **Parent:** [`04-core-clinic-apis.md`](04-core-clinic-apis.md) §6.6 (and §4.1, §7.7, §9, §10, §12.6, M7). The parent stays the source of truth for Phase 5; this plan details the prescription half of sub-phase 5.5 and **extends** it with per-practitioner prescription templates (header and footer) and a stored, replaceable signature, requested by the product owner on 2026-12-01. The ICD-10 lookup (the other half of 5.5, parent §6.7 and D8) is not covered here.
> **Status:** **In progress (written 2026-12-01; P1–P15 approved as recommended the same day, §15).** Split into three phases (§3a): **all three are implemented (2026-12-01)**: 5.5a (prescriptions in the consultation), 5.5b (templates, branch phone, print document) and 5.5c (stored signatures). The ICD-10 lookup, the other half of sub-phase 5.5, is not part of this plan. The clinician/pharmacist questions (§16) are still unanswered; 5.5a built the "built as" answers of items 1–3 as assumptions (§17).
> **Closes, when built:** the prescription part of milestone **M7** of the parent. It unblocks the prescription part of frontend Phase 10 (consultations).

Statements marked **(verified)** were checked against the repository on 2026-12-01. Legal statements are marked **(to confirm)** where they come from general knowledge or sources whose current force was not confirmed (§16).

---

## 1. Goal

A doctor finishes a consultation and hands the patient a prescription a Philippine pharmacy will accept:

- the doctor writes the prescription in the consultation (generic name first, brand optional, strength, form, quantity, directions);
- each doctor has a **prescription template**: the header and footer printed around every prescription they issue, with the clinic name, the address and phone of the branch where the consultation happened, the doctor's name, specialization, PRC licence and PTR numbers, and a few lines the doctor chooses (sub-specialty, affiliations, clinic hours, a footer note);
- each doctor stores **their own signature** once; it is placed on every prescription they sign automatically, and they can replace it at any time;
- once the consultation is signed, the printed prescription never changes: a later change to the doctor's profile, template, signature, the clinic's address or the patient's record does not alter a prescription already issued;
- a draft prescription can be previewed but **never carries the signature**, so a printed draft cannot pass as a real one.

## 2. Baseline (verified): what already exists

| Piece | Where | Use here |
|---|---|---|
| `practitioner_profiles`: `display_name`, `specialization?`, `prc_license_number?`, `ptr_number?`, `is_active`; created and edited by `practitioners.manage` (owner, clinic admin) | `prisma/schema/practitioners.prisma`, `src/modules/practitioners/` | Prescriber details. Signature and template hang off the profile |
| `practitioner_schedules` (weekday, minutes, branch) | same | Optional "clinic hours" line on the header (P7) |
| `tenants.name`, `contact_email?`, `contact_phone?`; `branches.name`, `address_line?`, `city?`, `province?`, `timezone?`; **branches have no phone** | `prisma/schema/tenancy.prisma` | Header. A branch phone is P6 |
| `patients`: names, `sex`, `birth_date?`, `address_line?`, `city?`, `province?` | `prisma/schema/patients.prisma` | Patient block (name, age, sex, address) |
| Encounters with `draft` / `finalized` / `voided`, `encounter_must_be_draft()` trigger, `lockDraftEncounter`, `rethrowEncounterWriteError`; every write answers with the whole encounter | `src/modules/encounters/`, migration `20261129000000_encounters` | Prescription writes follow the same pattern |
| The sign transaction leaves a marked place for the snapshot: `// 5.5: the prescriber snapshot is written here, while the record is still a draft.` | `src/modules/encounters/lifecycle/encounter-signing.service.ts:69` | Issuing (§7.3) |
| `encounters.document` (doctor) and `encounters.sign` (doctor), `encounters.read` (doctor, nurse) | `src/modules/access-control/catalog.ts` | No new permission (P11) |
| `TenantCounter` (row-locked counter, used for patient numbers) | `prisma/schema/patients.prisma`, plans/04 §7.1 | Prescription numbers (P5) |
| Password verification used by `POST /me/password`, with its per-user throttle and lockout | `src/modules/auth/password/` | Step-up before a signature upload (P3) |
| JSON body limit `1mb`; `multer` is present only as a dependency of `@nestjs/platform-express`; no image, PDF or object-storage library, no AWS SDK | `src/app.setup.ts:33`, `node_modules` | Signature sent as base64 in JSON and stored in PostgreSQL (P1, P2) |
| Access tokens travel in the `Authorization` header, so a browser `<img src>` cannot fetch a protected image | ADR-0012, `docs/frontend-integration.md` | Images are returned inline as data URLs (§5.4) |
| `docs/openapi.json` has 82 operations | plans/04-encounters §17 | 82 → 91 (§13) |

## 3. Scope

**In:**
- Prescriptions and prescription items per encounter (parent §4.1, §6.6), with the immutability trigger of ADR-0015.
- A **snapshot** written when the consultation is signed: prescriber, clinic/branch, patient block, template lines, signature reference, prescription number and issue date.
- `practitioner_signatures`: the doctor's signature image, versioned (a replacement is a new row; the old row is kept because issued prescriptions point at it).
- `prescription_templates`: one per practitioner profile, structured (no free HTML).
- A **print document** endpoint: everything the frontend needs to lay out and print the prescription, signature included once signed.
- Optional `branches.contact_phone` (P6).
- New error codes, audit actions, read logging of the print document, dev seed, docs and plan sync.

**Out (deferred by P15, approved 2026-12-01; each is in `later.md`):**
- Dangerous-drug (S2) prescriptions and the DOH special (yellow) prescription form (parent §3.2, D14). The API has no drug list, so it cannot refuse an S2 drug; the frontend guide tells clinics to use the special form for those. **(to confirm)** `TODO-LATER L-36`
- Server-side PDF generation and sending a prescription to the patient by email or SMS. `TODO-LATER L-37`
- A clinic logo on the header (needs a tenant-level image; the signature storage of §4 can be reused). `TODO-LATER L-38`
- A drug catalogue or formulary with autocomplete. `TODO-LATER L-39`
- A cryptographic digital signature (PKI) on an electronic prescription (§8.3). `TODO-LATER L-40`
- More than one prescription per consultation (parent keeps one per encounter; a second page is the frontend's layout concern).

## 3a. Delivery phases (split 2026-12-01)

The work ships in three phases, each with its own migration, tests, OpenAPI update, dev-seed data and docs, so the frontend can build on each one as it lands. Each phase is test-first (CLAUDE.md) and ends with the whole suite green.

| Phase | Delivers | Sections | Operations | Status |
|---|---|---|---|---|
| **5.5a Prescriptions in the consultation** | Tables `prescriptions` and `prescription_items` with the immutability triggers; `PUT` and `DELETE /encounters/:encounterId/prescription`; the prescription inside the encounter response; issuing at signing (number, snapshot of prescriber, clinic and branch, patient); `PRESCRIBER_DETAILS_MISSING`; audit `encounter.prescription_saved` / `_removed` / `_issued` | §4 (`prescriptions` without the template and signature columns, `prescription_items`), §5.3 (writes and the encounter response), §6, §7.2, §7.3 (first row), §9, §10 | 82 → 84 | **Done (2026-12-01)**, §17 |
| **5.5b Templates, branch phone and the print document** | `prescription_templates`; `branches.contact_phone` (P6); template `GET`/`PUT`/preview; `GET …/prescription/print` (draft preview and signed snapshot; the signature line is `wet` until 5.5c); the template columns of the snapshot (`prescriber_header_lines`, `prescriber_footer_note`, `paper_size`, `clinic_hours_lines`); `NOT_PROFILE_OWNER`; read log `encounter.prescription_printed`; `prescriber-details.service.ts` | §4 (`prescription_templates`, template snapshot columns), §5.2, §5.3 (print), §5.4, §7.3 (branch phone), §9, §10 | 84 → 88 | **Done (2026-12-01)**, §17 |
| **5.5c Stored signatures** | `practitioner_signatures` with the column grant; `GET`/`PUT`/`DELETE …/signature` with the password step-up and throttle; `signature_id` in the snapshot and the signature in the print document; `SIGNATURE_MISSING`; ADR-0018 | §4 (`practitioner_signatures`, `signature_id`), §5.1, §7.1, §7.3 (second row), §7.4, §8 | 88 → 91 | **Done (2026-12-01)**, §17 |

A prescription signed in 5.5a, before 5.5b exists, has no template lines in its snapshot; the print document of 5.5b treats them as empty (no extra header lines, no footer note, `half_letter`). In the development database this affects only seeded data.

## 4. Data model

New schema file `prisma/schema/prescriptions.prisma`; one migration `<timestamp>_prescriptions`. Every table: `id` uuid v7, `tenant_id`, `UNIQUE(tenant_id, id)`, composite FKs, indexes leading with `tenant_id`, registered in `TENANT_OWNED_MODELS` and the tenant client.

**`practitioner_signatures`** (P1, P2)

| Column | Type | Rule |
|---|---|---|
| `practitioner_profile_id` | uuid | Composite FK → `practitioner_profiles` |
| `image` | bytea | The image as uploaded (no re-encoding, P2). Never selected by default (Prisma `omit`, like `password_hash`) |
| `content_type` | text | `image/png` (or `image/jpeg` if P2 allows it); check |
| `byte_size`, `width_px`, `height_px` | int | Checks: size 1–204 800; width 100–2 000; height 30–1 000 |
| `sha256` | text | Hex digest, for audit correlation and duplicate-upload detection |
| `uploaded_by_membership_id` | uuid | Composite FK → `tenant_memberships`; always the profile's own membership (§7.1) |
| `created_at` | timestamptz(6) | |
| `retired_at`, `retired_by_membership_id` | timestamptz(6), uuid, nullable | Both or neither (check) |

- Partial unique index `(tenant_id, practitioner_profile_id) WHERE retired_at IS NULL`: at most one active signature per profile.
- Grants: `REVOKE UPDATE, DELETE, TRUNCATE ON practitioner_signatures FROM doctayo_app; GRANT UPDATE (retired_at, retired_by_membership_id) ON practitioner_signatures TO doctayo_app;` The image of a signature can never be changed in place, only replaced by a new row.

**`prescription_templates`** (P4)

| Column | Type | Rule |
|---|---|---|
| `practitioner_profile_id` | uuid | Composite FK; `UNIQUE(tenant_id, practitioner_profile_id)` |
| `header_lines` | text[] | 0–3 lines, each 1–120 characters (DTO and check on `cardinality`), printed under the doctor's name: e.g. "Diplomate, Philippine College of Physicians", "Adult Cardiology" |
| `footer_note` | text, nullable | At most 300 characters: e.g. "Please bring this prescription on your next visit." |
| `show_clinic_hours` | boolean, default false | Prints the doctor's schedule at the consultation's branch (P7) |
| `embed_signature` | boolean, default true | False: a blank line is printed for a wet signature (P8) |
| `paper_size` | enum `prescription_paper_size` (`half_letter`, `a5`, `letter`, `a4`), default `half_letter` | Layout hint for the frontend |
| `version` | int, default 1 | Optimistic locking |
| `created_by_membership_id`, `updated_by_membership_id`, `created_at`, `updated_at` | | |

A profile without a row uses the defaults above; `GET` answers them with `version: 0` and the first `PUT` creates the row.

**`prescriptions`** (parent §4.1, extended)

| Column | Type | Rule |
|---|---|---|
| `encounter_id` | uuid | Composite FK; `UNIQUE(tenant_id, encounter_id)` |
| `notes` | text, nullable | At most 1 000 characters: printed below the items (e.g. follow-up date) |
| `created_by_membership_id`, `updated_by_membership_id`, `created_at`, `updated_at` | | |
| **Snapshot, written at sign time, all null while draft:** | | |
| `prescription_number` | text | `UNIQUE(tenant_id, prescription_number)`; from `TenantCounter` key `prescription` (P5), e.g. `RX-000123` |
| `issued_at` | timestamptz(6) | Equals the encounter's `finalized_at` |
| `prescriber_name`, `prescriber_specialization?`, `prescriber_prc_license_number`, `prescriber_ptr_number?` | text | From the profile at sign time |
| `prescriber_header_lines` | text[] | From the template |
| `prescriber_footer_note?`, `paper_size` | | From the template |
| `clinic_hours_lines` | text[] | Rendered schedule lines, empty unless `show_clinic_hours` |
| `clinic_name`, `branch_name`, `branch_address?`, `clinic_contact_phone?`, `clinic_contact_email?` | text | Tenant and branch at sign time; phone = branch phone, else the clinic's (P6) |
| `patient_full_name`, `patient_sex`, `patient_birth_date?`, `patient_age_years?`, `patient_address?` | | Patient at sign time; age in whole years at `issued_at` in the branch's zone |
| `signature_id` | uuid, nullable | Composite FK → `practitioner_signatures`; null when `embed_signature` was false |

Check: `issued_at IS NULL` exactly when `prescription_number`, `prescriber_name`, `prescriber_prc_license_number`, `clinic_name`, `branch_name`, `patient_full_name` are null (all-or-nothing snapshot).

**`prescription_items`** (parent §4.1): `prescription_id` (composite FK), `position` (1–30, `UNIQUE(tenant_id, prescription_id, position)`), `generic_name` (required, 1–200), `brand_name?` (≤ 200), `strength?` (≤ 50, e.g. "500 mg"), `dosage_form?` (≤ 50, e.g. "tablet"), `quantity?` (≤ 50, e.g. "#30" or "1 bottle"), `instructions` (the sig, required, 1–500), `duration?` (≤ 100). Non-blank checks on required text.

**Raw SQL in the migration:**

```sql
-- Same backstop as vital signs and diagnoses (ADR-0015).
CREATE TRIGGER prescriptions_draft_only BEFORE INSERT OR UPDATE OR DELETE ON prescriptions
  FOR EACH ROW EXECUTE FUNCTION encounter_must_be_draft();

-- Items reach their encounter through the prescription, so they need their own function.
CREATE FUNCTION prescription_must_be_draft() RETURNS trigger ...
  -- joins prescriptions -> encounters, FOR SHARE, raises HINT 'RECORD_FINALIZED'
  -- unless status = 'draft'; a missing prescription is left to the foreign key.
CREATE TRIGGER prescription_items_draft_only BEFORE INSERT OR UPDATE OR DELETE ON prescription_items ...;

REVOKE UPDATE, DELETE, TRUNCATE ON practitioner_signatures FROM doctayo_app;
GRANT UPDATE (retired_at, retired_by_membership_id) ON practitioner_signatures TO doctayo_app;
REVOKE DELETE ON prescription_templates FROM doctayo_app;
```

The snapshot is written while the encounter is still `draft` (parent §7.7: signing writes the snapshot before it changes the status), so the trigger allows it; after that the prescription can never change.

## 5. Endpoints

All tenant-scoped under `/api/v1`, envelopes `{ data }`. An unknown id or another clinic's id answers `404 NOT_FOUND`.

### 5.1 Signature (`modules/practitioners`)

| Method and path | Permission | Behaviour |
|---|---|---|
| `GET /practitioners/:profileId/signature` | `encounters.sign`, **own profile only** | `{ id, imageDataUrl, contentType, widthPx, heightPx, uploadedAt }`, or `{ data: null }` when none. `no-store` |
| `PUT /practitioners/:profileId/signature` | `encounters.sign`, own profile only | `{ imageBase64, currentPassword }`. Validates the image (§7.1), checks the password, retires the active signature and inserts the new one in one transaction → `200` with the GET shape. Throttled per user like `POST /me/password` |
| `DELETE /practitioners/:profileId/signature` | own profile with `encounters.sign`, **or** `practitioners.manage` | Retires the active signature → `200 { data: null }`; `404` when none is stored. Issued prescriptions keep theirs. The route declares `directory.read`; the service applies the rule (§17) |

"Own profile only" means the caller's membership is the profile's membership; otherwise `403 NOT_PROFILE_OWNER`. A clinic admin can **remove** a signature (a doctor leaves, a laptop is lost) but can never **see** or **upload** one (P3).

### 5.2 Prescription template (`modules/practitioners`)

| Method and path | Permission | Behaviour |
|---|---|---|
| `GET /practitioners/:profileId/prescription-template` | own profile with `encounters.sign`, or `practitioners.manage` (the route declares `directory.read`; the service applies this rule, §17) | The stored template or the defaults (`version: 0`) |
| `PUT /practitioners/:profileId/prescription-template` | same | `{ headerLines, footerNote, showClinicHours, embedSignature, paperSize, version }` (whole template; `version` 0 creates). Stale → `409 VERSION_CONFLICT` |
| `GET /practitioners/:profileId/prescription-template/preview?branchId=` | same | A print document (§5.4) for that branch with a **sample** patient and two sample items, `isSpecimen: true`, **no signature** (`hasActiveSignature` joins with 5.5c). For the settings screen. Built in the encounters module beside the print builder (§17) |

### 5.3 Prescription in a consultation (`modules/encounters`)

| Method and path | Permission | Behaviour |
|---|---|---|
| `PUT /encounters/:encounterId/prescription` | `encounters.document` | `{ items: [{ genericName, brandName?, strength?, dosageForm?, quantity?, instructions, duration? }], notes? }`, 1–30 items, replaces the list; only while `draft`. Bumps the encounter's `version` like other child writes (encounters E9) → `200`, the whole encounter |
| `DELETE /encounters/:encounterId/prescription` | `encounters.document` | Only while `draft` → `200`, the whole encounter |
| `GET /encounters/:encounterId/prescription/print` | `encounters.read` | The print document (§5.4). Draft: a preview with `isDraft: true`, **no signature, no number**, details read live. Signed: built from the snapshot only. Voided: `409 CONFLICT`. No prescription: `404`. **Logged** (§9) |

The encounter response (encounters §5.3) gains `prescription: { id, items, notes, prescriptionNumber, issuedAt } | null`. It carries no header, footer or signature: those come only from the print endpoint.

### 5.4 Print document shape

```
{ isDraft, isSpecimen, paperSize,
  prescriptionNumber, issuedAt,                    // null while draft
  header: { clinicName, branchName, branchAddress, contactPhone, contactEmail,
            prescriberName, specialization, headerLines[], clinicHoursLines[] },
  patient: { fullName, ageYears, sex, address, date },   // date = issuedAt, or today while draft
  items: [ { position, genericName, brandName, strength, dosageForm, quantity, instructions, duration } ],
  notes,
  footer: { prescriberName, prcLicenseNumber, ptrNumber, footerNote,
            signature: { imageDataUrl, widthPx, heightPx } | null,
            signatureLine: 'embedded' | 'wet' | 'none' } }   // 'none' only while draft
```

The frontend lays this out (the "Rx" symbol, generic name above the brand in parentheses, the signature above the prescriber's name). The API gives data, not HTML (P9).

## 6. Status rules

| Encounter | Prescription writes | Print document |
|---|---|---|
| `draft` | allowed | preview: live data, no signature, no number |
| `finalized` | `409 RECORD_FINALIZED` (service and trigger) | the snapshot, signature embedded if it was taken |
| `voided` | `409 RECORD_FINALIZED` | `409 CONFLICT` |

## 7. Rules

### 7.1 Signature upload

| Rule | Answer |
|---|---|
| Caller's membership is not the profile's | `403 NOT_PROFILE_OWNER` |
| Profile inactive | `422 NOT_A_PRACTITIONER` |
| `imageBase64` not valid base64, or the decoded bytes are not a PNG (P2) by **magic bytes** (the declared type is ignored) | `400 VALIDATION_FAILED` on `imageBase64`, `INVALID_FORMAT` |
| Over 200 KB | the same, `TOO_LONG` |
| The dimensions from the PNG `IHDR` chunk are outside §4 | the same, `OUT_OF_RANGE` |
| `currentPassword` wrong (checked last: the most expensive check) | `400 VALIDATION_FAILED`, field code `PASSWORD_INCORRECT` on `currentPassword`. Not counted toward account lockout, exactly as `POST /me/password`: the route's per-user limit (five attempts per 15 minutes, `UserThrottleGuard`) stops guessing |

The image is checked by a small pure parser (`signature-image.ts`: signature bytes, `IHDR` width and height, no other chunk read); no image library is added. A transparent background is recommended; the frontend may offer "draw with finger or mouse" (canvas → PNG) as well as upload.

### 7.2 Writing a prescription

- The encounter is `draft`, else `409 RECORD_FINALIZED` (before the version check, as for other child writes).
- 1–30 items, `genericName` and `instructions` required and non-blank (Generics Act, **to confirm** exact format, §16 item 1). An empty list is refused: use `DELETE`.
- Text is stored as typed (blank becomes `null`), like SOAP notes.

### 7.3 Signing (extends encounters §7.3)

When the encounter has a prescription, after the existing checks and in the same transaction, before the status changes:

| Rule | Answer |
|---|---|
| The practitioner profile has no PRC licence number (and no PTR number if §16 item 2 says it is required) | `422 PRESCRIBER_DETAILS_MISSING`, `details` naming the missing profile fields |
| The template has `embed_signature` (or there is no template) and there is no active signature | `422 SIGNATURE_MISSING` (P8: the doctor uploads one, or switches the template to a wet signature) |

Then: take the next prescription number, write the snapshot (§4) and set `signature_id` to the active signature. A consultation without a prescription signs exactly as today.

### 7.4 Replacing or removing a signature

- A replacement never changes an issued prescription: it keeps its `signature_id`, and the old row stays (no `DELETE` grant).
- After removal, signing a consultation with a prescription and `embed_signature` gives `422 SIGNATURE_MISSING` until a new one is uploaded.
- A signature replaced while a draft is open: the draft takes whichever is active **at the moment of signing**.

## 8. Security and privacy

### 8.1 Access to the signature image

The signature is the most forgeable thing the system stores. It is returned only:
1. to its owner (`GET /practitioners/:profileId/signature`), and
2. embedded in the print document of a **signed** prescription, to holders of `encounters.read` (doctors, nurses).

Never to a clinic admin or owner without a clinical role, never on a draft or a specimen, never in a list, never in an audit row, log line, error body or idempotency record. `Cache-Control: no-store` on every route of §5 (`/practitioners/:id/signature`, `…/prescription-template*`, and `/encounters` already).

### 8.2 Upload

Step-up with the current password (P3), the per-user throttle of `POST /me/password`, the owner's membership as the only uploader, one audit row per upload and removal. Request-body capture is already off in Observe; the log-hygiene test proves the base64 text and the password never appear in logs.

### 8.3 What a stored signature image is, legally **(to confirm)**

An image of a handwritten signature on a printed prescription is the same thing a rubber stamp or a pre-signed pad is: it shows who issued the prescription, it does not prove it. The 2020 FDA circulars on electronic prescriptions (FDA Circular 2020-007 and its reissuances) asked for a "digital signature", name, licence number and PTR number; whether they are still in force, and whether an embedded image satisfies "digital signature", was **not confirmed**. The design therefore keeps the wet-signature option (`embed_signature: false`) and the prescription number, so a pharmacy can call the clinic to verify. A PKI digital signature is out of scope (§3).

## 9. Audit

Writes: same transaction, field names only.

| Action | Entity | `changedFields` |
|---|---|---|
| `practitioner.signature_uploaded` | `practitioner_profile` | `signature` |
| `practitioner.signature_removed` | `practitioner_profile` | `signature` |
| `practitioner.prescription_template_saved` | `practitioner_profile` | All five template fields when the template is created; afterwards the fields that changed, and no row for a save that changes nothing (5.5b) |
| `encounter.prescription_saved` | `encounter` | `items` and/or `notes`, those whose value changed; no row for a save that changes nothing (5.5a) |
| `encounter.prescription_removed` | `encounter` | `items`, and `notes` when the removed prescription had notes (5.5a) |
| `encounter.prescription_issued` | `encounter` | `prescriptionNumber` (written by signing, beside `encounter.signed`) |

Reads: **`encounter.prescription_printed`** (entity `encounter`, no `changedFields`) for every `GET …/prescription/print`, draft or signed, synchronous and fail-closed like ADR-0017 (built in 5.5b). The template preview contains no patient data and is not logged.

## 10. Error codes

**New:**

| Code | Status | When |
|---|---|---|
| `NOT_PROFILE_OWNER` | 403 | Seeing or uploading a signature, or editing a template without `practitioners.manage`, for someone else's profile |
| `PRESCRIBER_DETAILS_MISSING` | 422 | Signing a consultation with a prescription while the profile lacks the required licence details |
| `SIGNATURE_MISSING` | 422 | Signing with `embed_signature` and no active signature |

Also used: `VALIDATION_FAILED` (with `PASSWORD_INCORRECT`), `NOT_FOUND`, `CONFLICT`, `VERSION_CONFLICT`, `RECORD_FINALIZED`, `NOT_A_PRACTITIONER`, `RATE_LIMITED`.

## 11. Code layout

Built in 5.5a: `encounter-prescription.controller.ts` (`PUT`/`DELETE` only), `prescriptions/encounter-prescription.service.ts`, `prescriptions/prescription-issuing.service.ts`, and two files not in the first draft (§17): `prescriptions/prescription-snapshot.ts` (pure: number format, snapshot columns, age, address; + spec) and `drafting/encounter-draft-writer.service.ts`. Built in 5.5b: `prescription-template.controller.ts` (`GET`/`PUT`), `dto/prescription-template.dto.ts`, `prescriber/prescriber-details.service.ts` (`findManageablePractitionerProfile`, `loadPrescriberDetails`, the template defaults), `prescriber/clinic-hours.ts` (+ spec), `prescription-templates/prescription-template.service.ts`, and in encounters `prescriptions/prescription-print.service.ts`, `prescriptions/prescription-print-document.ts` (+ spec), the print route, and `prescription-template-preview.controller.ts` (the preview, §17). Built in 5.5c: `practitioner-signature.controller.ts`, `dto/signature.dto.ts`, `signatures/practitioner-signature.service.ts`, `signatures/signature-image.ts` (+ spec), additions to `prescriber/prescriber-details.service.ts` (`findOwnPractitionerProfile`, `hasActiveSignature`, `loadSignatureForPrint`, the active signature id), and two files outside the module (§17): `auth/password/current-password.service.ts` and `src/dev/sample-signature-png.ts`. The layout as planned:

```
src/modules/practitioners/
  practitioner-signature.controller.ts           GET/PUT/DELETE …/signature
  prescription-template.controller.ts            GET/PUT …/prescription-template, …/preview
  dto/                                           + signature.dto.ts, prescription-template.dto.ts
  signatures/
    practitioner-signature.service.ts            getOwnSignature, replaceSignature, removeSignature
    signature-image.ts                           decode, PNG magic bytes, IHDR size (+ spec)
  prescription-templates/
    prescription-template.service.ts             getPrescriptionTemplate, savePrescriptionTemplate, previewPrescriptionTemplate
  prescriber/
    prescriber-details.service.ts                loadPrescriberDetails(tx, { membershipId, branchId }) — profile, template or defaults,
                                                 active signature, clinic-hours lines; exported for encounters
src/modules/encounters/
  encounter-prescription.controller.ts           PUT/DELETE …/prescription, GET …/prescription/print
  prescriptions/
    encounter-prescription.service.ts            savePrescription, removePrescription
    prescription-issuing.service.ts              issuePrescription(tx, { encounterId, issuedAt }) — called by signing (§7.3); built 5.5a
    prescription-snapshot.ts                     pure: formatPrescriptionNumber, buildPrescriptionSnapshot (+ spec); built 5.5a
    prescription-print.service.ts                getPrescriptionPrintDocument + read logging
    prescription-print-document.ts               pure: builds §5.4 from live data or a snapshot; age, address, clinic-hours lines (+ spec)
```

Since 5.5b, `prescriber-details.service.ts` is the only way encounters read the practitioner tables beyond the profile relation the encounter already includes (as `AppointmentCompletionService` is for appointments); issuing and printing load the prescriber through it. Also: four models in the tenant registry (two since 5.5a); `/practitioners` routes of §5.1–5.2 added to the no-store prefixes (5.5b, 5.5c).

## 12. Tests (written first, run red, then the code)

Real PostgreSQL, the Clinic A / Clinic B fixtures, two Clinic A doctors with profiles, a Clinic A nurse, a clinic admin, a doctor-owner, a Clinic B doctor; `TestClock`.

**Pure units**
- `signature-image.spec.ts`: a valid PNG accepted with its width and height; JPEG, GIF, SVG text, a PNG with a wrong declared type, truncated bytes, invalid base64, 204 801 bytes, width 99 and 2 001, height 29 and 1 001 refused.
- `prescription-print-document.spec.ts`: age at the issue date in the branch's zone (birthday today, tomorrow, 29 February); address joined without empty parts; branch phone falls back to the clinic's; draft has no signature and no number; `embed_signature: false` gives `signatureLine: 'wet'`; clinic-hours lines from schedule blocks.
- `encounter.policy.spec.ts` (extended): signing with a prescription needs a PRC number and, with `embed_signature`, a signature.

**`test/prescriptions.e2e-spec.ts` (new)**
- Signature: upload with the right password → `200`, active; a second upload retires the first (exactly one active row); wrong password → `400 PASSWORD_INCORRECT` and nothing stored, and repeated failures lock as `POST /me/password`; the other doctor, the nurse and the clinic admin cannot see or upload it (`403`); the clinic admin can remove it; Clinic B's profile id → `404`; `no-store` on every route; throttled after the limit.
- Template: defaults with `version: 0`; create, edit, stale version → `409`; 4 header lines or a 121-character line → `400`; the clinic admin may edit; the nurse cannot (`403`); preview shows the branch address and no signature and no patient data.
- Prescription: save, replace, remove while draft, the encounter `version` up each time; 0 and 31 items, missing generic name or instructions → `400`; the nurse → `403`; another clinic's encounter → `404`.
- Signing: with a prescription and a signature → `prescriptionNumber` assigned (consecutive per clinic, independent per clinic), snapshot filled, `signature_id` set; without a PRC number → `422 PRESCRIBER_DETAILS_MISSING` and nothing signed; without a signature and `embed_signature` → `422 SIGNATURE_MISSING`; with `embed_signature: false` signs without one; a consultation without a prescription signs as before.
- **Immutability of the issued prescription:** after signing, change the profile's name and licence, the template, the branch address, the clinic phone, the patient's name and address, and replace the signature; the print document is unchanged, byte for byte, including the old signature image.
- After signing: `PUT` and `DELETE` → `409 RECORD_FINALIZED`; voided encounter's print → `409`.
- Print: draft preview `isDraft: true` with no signature; signed shows the signature; the receptionist and clinic admin → `403`; each print writes one `encounter.prescription_printed` row; when the audit insert fails, `500` with no document.
- Audit: §9 rows with field names only; no drug name, sig, image or hash value in any row.
- Log hygiene: the base64 image, the password, a generic name and a sig never appear in captured logs, including on a `400`.
- Isolation: every route with an id answers `404` for Clinic B's ids; Clinic B rows unchanged.

**Extended suites**
- `test/clinical-schema.e2e-spec.ts`: four models in the registry; composite FKs refuse cross-clinic references (raw inserts); the checks of §4; one active signature per profile; **as the runtime role in raw SQL:** `UPDATE image` and `DELETE` on `practitioner_signatures` refused by grants, `UPDATE retired_at` allowed; `INSERT/UPDATE/DELETE` on a finalized encounter's prescription and items refused with hint `RECORD_FINALIZED`.
- `test/branches.e2e-spec.ts` (only with P6): `contactPhone` normalised and returned.
- `test/authorization-matrix.e2e-spec.ts`: nine rows; `test/route-registry`, `openapi-contract` (nine operations), `dev-seed`.

**Acceptance:** all of the above green; lint, format check, typecheck, build clean; `prisma migrate diff` empty; parent §14 items 3 and 4 extended to prescriptions by named tests.

## 13. Dev seed, docs and plan sync (when built)

- **Seed:** `doctor@sunrise.test` gets a PRC and PTR number (if missing), a template with one header line and a footer note, and a generated sample signature (a small PNG drawn in code, clearly marked "SAMPLE"); today's signed consultation gets a two-item prescription; the draft gets one item.
- **`docs/openapi.json`** 82 → 91 operations.
- **`docs/prescriptions-integration.md`** (its own guide since 2026-12-17; first written as parts F to I of `docs/consultations-integration.md`, which now points to it): the prescription editor, the print document and how to lay it out (Rx, generic above brand), the signature and template settings screens, the three new errors, why a draft has no signature, and suggested frontend phases.
- **`docs/error-codes.md`**, **`docs/database.md`** (tables, column grant, triggers), **`docs/authorization.md`** (own-profile rule), **`docs/security-privacy.md`** (§8), **`docs/clinical-integration.md`** (status), **ADR-0018** (stored signature images: in PostgreSQL, versioned, owner-only, step-up).
- **`plans/04-core-clinic-apis.md`** §4.1, §6.6, §9, §10, §11, M7, §19; **`plan.md`** §0, §6.3, §7.7 route list, §10; **`later.md`** L-36 to L-40 (added on approval, 2026-12-01) stay open.

## 14. Milestones

Per phase of §3a; each phase runs the same four steps (tests red → schema → endpoints → seed, docs and plan sync).

| # | Milestone | Done when |
|---|---|---|
| M0 | P1–P15 answered; §16 answered or explicitly assumed | P1–P15 **approved (2026-12-01)**; §16 still open |
| M1a | 5.5a: its tests of §12 (prescription writes, issuing, the encounter response, the schema checks and triggers of the two tables) written and run red | **Done (2026-12-01):** failures were the missing module, policy function, models and routes |
| M2a | 5.5a: migration, schema, registry, triggers, error code, writes, issuing at sign, seed, OpenAPI, docs | **Done (2026-12-01)**, with the one e2e failure that predates this work (§17) |
| M1b / M2b | 5.5b: templates, branch phone, print document, read logging | **Done (2026-12-01)**, §17 |
| M1c / M2c | 5.5c: signatures, step-up, embedding, ADR-0018 | **Done (2026-12-01)**, §17 |

## 15. Decisions (all approved as recommended, 2026-12-01)

- **P1 — Store signature images in PostgreSQL (`bytea`)**, not in object storage. They are small (≤ 200 KB, a few per doctor), stay inside the tenant-isolation model, transactions and backups, and need no new dependency or bucket. *Alternative:* `@nestjs/storage` with S3 (needed later for attachments; then signatures could move).
- **P2 — PNG only, ≤ 200 KB, sent as base64 in JSON, checked by magic bytes and `IHDR`, not re-encoded.** PNG keeps a transparent background; JSON keeps the existing validation, error envelope and OpenAPI. *Alternatives:* also accept JPEG; multipart upload (`FileInterceptor`); re-encode with `sharp` to strip metadata (a native dependency).
- **P3 — Only the doctor uploads or sees their own signature, after re-entering their password;** a clinic admin can only remove it. Prevents staff from placing a doctor's signature on their behalf. *Alternative:* admins upload for doctors (easier onboarding, but a forgery path).
- **P4 — A structured template (fixed legal fields + up to 3 header lines, a footer note, clinic hours, signature mode, paper size), no free-form HTML or rich text.** Required fields cannot be removed by a template, and no HTML injection reaches a printout. *Alternative:* free-form header/footer text blocks.
- **P5 — A per-clinic prescription number (`RX-000123`)** assigned at signing, printed, so a pharmacy can quote it when calling to verify. *Alternative:* no number (the encounter date and doctor identify it).
- **P6 — Add optional `branches.contact_phone`**, printed instead of the clinic's phone when set (a pharmacy calls the branch that issued it). Small change to the branches module and its DTOs. *Alternative:* clinic phone only.
- **P7 — Optional clinic-hours lines generated from the doctor's schedule at that branch** (`show_clinic_hours`). *Alternative:* a free-text hours line in `header_lines`.
- **P8 — Signing a consultation with a prescription requires an active signature unless the template says "wet signature".** *Alternative:* sign without a signature and print a blank line (the doctor may forget, and an unsigned printout goes out).
- **P9 — The API returns a print document (data); the frontend renders and prints it.** No PDF library on the server. *Alternative:* server-side PDF (consistent output, emailable; Puppeteer or `pdfkit`, larger image and more code); deferred (`TODO-LATER L-37`). **Amended 2026-12-17 by ADR-0021** (sub-phase 5.5d-1, [`04-prescription-sharing.md`](04-prescription-sharing.md)): the server also renders an **issued** prescription to PDF (`pdfkit`) for sharing and download; printing still uses the print document described here.
- **P10 — Snapshot as explicit columns on `prescriptions`** (queryable, checkable), not one JSON blob. *Alternative:* a `jsonb` snapshot (fewer columns, no checks).
- **P11 — No new permission.** Signature and own template use `encounters.sign` + own profile; templates for others use `practitioners.manage`; prescriptions use the existing encounter permissions. *Alternative:* a `prescriptions.*` family.
- **P12 — Signatures and templates are per clinic (per practitioner profile)**, not per user: a doctor at two clinics uploads once in each. Keeps tenant isolation absolute. *Alternative:* one signature per user across clinics.
- **P13 — The print endpoint is read-logged** (`encounter.prescription_printed`), so reprints are visible. *Alternative:* not logged (it is a part of the already-logged record).
- **P14 — A draft never shows the signature or a number**, even to its author. *Alternative:* show the signature on the preview (looks final; a printed draft could be used).
- **P15 — Deferred to `later.md`:** S2 prescriptions and the yellow form (`TODO-LATER L-36`); server-side PDF and sending to the patient (`TODO-LATER L-37`); a clinic logo on the header (`TODO-LATER L-38`); a drug catalogue/formulary (`TODO-LATER L-39`); a PKI digital signature for electronic prescriptions (`TODO-LATER L-40`). Added 2026-12-01.

## 16. Questions for clinicians and a pharmacist (extends Q8 item 4)

1. **Generics Act format:** is "generic name, then brand in parentheses below it" the required order, and is a brand name allowed at all on clinic prescriptions? (The print document carries both; the frontend lays them out.) **(to confirm)**
2. **Required prescriber details:** PRC licence number and PTR number on every prescription? Is PTR required or "if applicable"? Is the PTR's year and place of issue also printed? (Built as: PRC required, PTR optional.)
3. **Patient details:** are name, age, sex, address and date enough? Is the address required? (Built as: printed when known, not required.)
4. **Validity:** do clinics print a validity or expiry ("valid for 30 days")? Should refills be supported?
5. **Signature acceptance:** do pharmacies the clinic works with accept a printed prescription with an embedded signature image, and an electronic one (PDF/photo)? Are the 2020 FDA e-prescription circulars still in force? (§8.3)
6. **Senior citizen / PWD purchases:** does anything on the prescription need to change for discounted purchases (e.g. the patient's OSCA or PWD ID number)? (Billing discounts are Phase 6; this is about the prescription text.)
7. **Paper:** which size do clinics print on (half letter, A5)?

## 17. As Built

### Phase 5.5a — prescriptions in the consultation (2026-12-01)

**Built:** migration `20261201000000_prescriptions` (applied to the test and the development databases); `prisma/schema/prescriptions.prisma` (`Prescription`, `PrescriptionItem`) with the back-relations on `Encounter`, `Tenant` and `TenantMembership`; both models in `TENANT_OWNED_MODELS` and the tenant client; `PUT` and `DELETE /encounters/:encounterId/prescription` (`encounters.document`); `prescription` in the encounter response (`{ id, items: [{ position, genericName, brandName, strength, dosageForm, quantity, instructions, duration }], notes, prescriptionNumber, issuedAt }` or `null`); issuing inside `signEncounter`, at the place 5.4 left for it, before the appointment is completed and the status changes; `assertPrescriberDetailsComplete` in `encounter.policy.ts`; the error code `PRESCRIBER_DETAILS_MISSING`; audit `encounter.prescription_saved`, `_removed`, `_issued`; the dev seed's prescriptions; `docs/openapi.json` (82 → 84 operations; existing entries changed only in the sign route's descriptions, the encounter `version` description and the new `prescription` property); the docs listed in §13 that apply to 5.5a.

**Deviations from this plan, and why:**

1. **Two files not in §11.** `prescriptions/prescription-snapshot.ts` keeps the number format and the snapshot (name, address, age in the branch zone) pure and unit-tested, as `patient-number.ts` does for patients. `drafting/encounter-draft-writer.service.ts` (`EncounterDraftWriter.writeToDraft`) holds the "lock the draft, change, audit, answer with the whole consultation" block: the prescription service would have been its third copy (CLAUDE.md, duplication), so diagnoses moved onto it in the same change (behaviour unchanged, its suite green). Vital signs keep their own inline version: they read the encounter inside the transaction for the `measuredAt` limits, a different shape.
2. **5.5a reads the prescriber's profile through the encounter's practitioner relation**, not through `prescriber-details.service.ts` (§11). That service exists to combine the profile with the template, the signature and the schedule, which arrive in 5.5b and 5.5c; it is built then.
3. **`clinic_contact_phone` is the clinic's phone** in 5.5a: the branch phone (P6) arrives in 5.5b, and from then the branch's number wins when set.
4. **Audit details (§9):** a save that changes nothing writes no audit row (as diagnoses), though the consultation's `version` still moves on (the draft lock always does, E9); a removal lists `notes` as well when the prescription had notes.
5. **Text handling:** item fields are trimmed and blank optional ones become `null` (they are short fields, not autosaved prose); `notes` is kept as typed with blank becoming `null`, like the SOAP notes.
6. **Assumptions for §16, built because the questions are still open:** item 1, generic name required and the brand optional, the print order left to 5.5b; item 2, PRC licence number required to sign a prescription, PTR optional; item 3, patient address and birth date copied when known, not required.
7. **Tests:** `test/prescriptions.e2e-spec.ts` (19 tests, including isolation, audit, log hygiene, no-store and a parallel save-and-sign race repeated 10 times); six tests in `test/clinical-schema.e2e-spec.ts`; two rows in the authorization matrix; `prescription-snapshot.spec.ts` and two policy tests. Two existing tests changed because requirements changed: `encounters.e2e-spec.ts` lists the new `prescription` key in the encounter shape, and `dev-seed.e2e-spec.ts` expects the seeded prescriptions and counts them in "running again creates nothing new".

**Verified (2026-12-01):** `npm run lint`, `format:check`, `tsc --noEmit` and `build` clean; 562 unit tests green; the whole e2e suite 1332 of 1333 green (41 files). The one failure, `me-profile.e2e-spec.ts` "a used, expired, unknown or other-type token is TOKEN_INVALID", is the failure that predates sub-phase 5.4 (plans/04-encounters §17). `prisma migrate diff` against the migrated test database: empty.

**Not verified:** `npm run db:seed:dev` against the development database (only the seed's e2e test ran); the GitHub Actions run and the Docker `migrate` image with the new migration; the frontend against these endpoints; the race test ran 10 times per run, not under load.

### Phase 5.5b — templates, branch phone and the print document (2026-12-01)

**Built:** migration `20261202000000_prescription_templates` (applied to the test and the development databases): enum `prescription_paper_size`, table `prescription_templates`, `branches.contact_phone` (E.164 check), the snapshot columns `prescriber_header_lines`, `prescriber_footer_note`, `paper_size`, `clinic_hours_lines`; `PrescriptionTemplate` in the tenant registry and client; `GET`/`PUT /practitioners/:profileId/prescription-template`, `GET …/prescription-template/preview?branchId=`, `GET /encounters/:encounterId/prescription/print`; `contactPhone` on branch create, edit and response; issuing now copies the template lines, the doctor's hours at the branch and the branch phone; `NOT_PROFILE_OWNER`; audit `practitioner.prescription_template_saved` and the read log `encounter.prescription_printed`; `/practitioners` answers `no-store`; a template for `doctor@sunrise.test` in the dev seed; `docs/openapi.json` 84 → 88 operations.

**Deviations from this plan, and why:**

1. **The template routes declare `directory.read`, and the service decides** (`PrescriberDetailsService.findManageablePractitionerProfile`): the doctor's own profile with `encounters.sign`, or `practitioners.manage`, else `403 NOT_PROFILE_OWNER`. The permission guard requires every listed key and cannot express "or", and the route registry requires every tenant route to declare one; `directory.read` is held by every role and is what reading a profile already needs. The authorization matrix lists them under `directory.read`.
2. **The preview route lives in the encounters module** (`prescription-template-preview.controller.ts`, path `/practitioners/...`): it is laid out by the print builder, which belongs to prescriptions; putting it in the practitioners module would have made practitioners depend on encounters, which already depends on practitioners.
3. **One shared builder for issuing, the draft preview and the specimen.** `buildPrescriptionSnapshot` of 5.5a became `buildPrescriptionDetails` (everything but the number and the issue time, age counted at a given instant); issuing adds the number and time. `PRESCRIPTION_PLACE_AND_PATIENT_SELECT` names the branch, clinic and patient fields both issuing and printing load. The 5.5a unit tests moved to the new name with the same assertions, plus the branch phone.
4. **`changedFieldNames` compares lists element by element** (`audit.service.ts`, with a unit test): `headerLines` would otherwise always count as changed.
5. **The print date of an issued prescription** is its issue date in the branch's *current* time zone; the zone is not part of the snapshot. Only a change of a branch's time zone after issuing could move it, by at most a day.
6. **All of `/practitioners` answers `no-store`**, not only the template routes: profiles already carry licence numbers, and 5.5c adds the signature there.
7. **`footer.signature` is documented in the contract with its 5.5c shape** (`{ imageDataUrl, widthPx, heightPx }`, nullable) and is always `null`; every issued prescription prints `signatureLine: 'wet'` whatever `embed_signature` says, until 5.5c.
8. **Clinic hours are written in the 12-hour clock**, days with the same hours on one line, three or more consecutive days as a range (`Mon–Fri 9:00 AM–12:00 PM, 1:00 PM–5:00 PM`); P7 did not fix a format.
9. **Header lines are trimmed one by one**; a blank or too long line is reported on the field `headerLines` (class-validator's `each` checks do not give an index).
10. **`branch.created` now also lists `contactPhone`** among its changed fields whether sent or not: the existing defect `TODO-LATER L-29` (every declared field is listed) covers it; not fixed here (smallest change).

**Tests:** 14 more tests in `test/prescriptions.e2e-spec.ts` (33 in all: templates, access, validation, the specimen, the branch phone, the draft and signed print documents, unchanged after later edits, read logging fail-closed, isolation, no-store); three in `test/clinical-schema.e2e-spec.ts`; four authorization-matrix rows; unit specs `clinic-hours.spec.ts`, `prescription-print-document.spec.ts`, and one test each in `prescription-snapshot.spec.ts` and `audit.service.spec.ts`. `dev-seed.e2e-spec.ts` expects the seeded template's lines on the signed prescription and counts templates in "running again creates nothing new".

**Verified (2026-12-01):** `npm run lint`, `format:check`, `tsc --noEmit` and `build` clean; 573 unit and architecture tests green; the whole e2e suite 1369 of 1370 green, the one failure being the `me-profile` test that predates 5.4. In the first full run `auth-security.e2e-spec.ts` "across login, refresh, switch-tenant, password change/reset, setup, invitations and logout" also failed once; it passed alone and in the next full run, and touches nothing of this phase (recorded as a possibly timing-dependent test, not investigated further). `prisma migrate diff` against the migrated test database: empty.

**Not verified:** `npm run db:seed:dev` against the development database; the GitHub Actions run and the Docker `migrate` image; the frontend laying out the print document.

### Phase 5.5c — stored signatures (2026-12-01)

**Built:** migration `20261203000000_practitioner_signatures` (applied to the test and the development databases): the table with its checks, the one-active partial unique index, the column grant, and `prescriptions.signature_id` (composite FK; only once issued); `PractitionerSignature` in the tenant registry and client, its `image` omitted from every query by default; `GET`/`PUT`/`DELETE /practitioners/:profileId/signature`; signing places the active signature when the template embeds one and refuses with the new `422 SIGNATURE_MISSING` when none is stored; the print document of an issued prescription carries the signature (`signatureLine: embedded`) or a line (`wet`); `hasActiveSignature` on the template; audit `practitioner.signature_uploaded` / `_removed`; ADR-0018; a generated sample signature for `doctor@sunrise.test` in the dev seed; `docs/openapi.json` 88 → 91 operations.

**Deviations from this plan, and why:**

1. **The current-password check became a shared service**, `CurrentPasswordService.assertCurrentPassword` in `auth/password/`: the signature upload would have been its third copy (after password change and email change), so both existing flows moved onto it in the same change (their e2e suites green). The practitioners module imports `AuthModule` for it.
2. **A wrong password does not count toward account lockout** (§7.1 said it did "as `POST /me/password`"; it does not there either). The upload uses the same per-user limit as `POST /me/password`, five attempts per 15 minutes (`UserThrottleGuard`); §7.1 is corrected.
3. **Field codes:** `INVALID_FORMAT` (not base64, not a PNG), `TOO_LONG` (over 200 KB), `OUT_OF_RANGE` (size), the catalogue's existing codes (§7.1 had named `INVALID_VALUE` / `TOO_LARGE`, which is not a code). A missing `currentPassword` answers `INVALID_TYPE` and `TOO_SHORT`, like `POST /me/password`. The order is: own profile, active profile, image, password (cheap checks first).
4. **`DELETE` declares `directory.read`** and the service applies "own with `encounters.sign`, or `practitioners.manage`" (the same reason as the template routes in 5.5b); removing when none is stored answers `404`. `GET` and `PUT` declare `encounters.sign`, so a manager gets `403 FORBIDDEN` from the guard and another doctor `403 NOT_PROFILE_OWNER` from the service.
5. **`hasActiveSignature` is on the template answer** (`GET`/`PUT …/prescription-template`), not on the preview (§5.2): the settings screen of a clinic admin needs it without seeing the image, and the preview is a print document.
6. **The image check also accepts a `data:image/png;base64,` prefix** (what a canvas gives), and a JPEG data URL holding PNG bytes is refused.
7. **`createdAt` comes from the app's clock**, as amendment times and `finalizedAt` do, so `uploadedAt` and `retired_at` agree with signing times.
8. **A dev-only PNG encoder**, `src/dev/sample-signature-png.ts` (Node's `zlib`, no library), draws the seeded scribble and the test images.
9. **`byte_size` must equal the image's length** (a check constraint beyond §4), so the column cannot lie.
10. **Tests changed because requirements changed:** the fixtures of `test/prescriptions.e2e-spec.ts` now store a signature for every licensed doctor (otherwise every signed prescription would be refused), the 5.5b print test expects `embedded` with the signature and stays unchanged after the signature is replaced, the 5.5b template-defaults test includes `hasActiveSignature`, and the print-document unit tests pass `signature`. `dev-seed.e2e-spec.ts` expects the seeded prescription's signature and counts signatures in "running again creates nothing new".

**Tests added:** 10 in `test/prescriptions.e2e-spec.ts` (43 in all: store, read, replace, wrong password, bad images, the per-user limit, who may see, store or remove, inactive profile, `hasActiveSignature`, `SIGNATURE_MISSING` and the wet alternative, issuing with the active signature and printing it unchanged after removal, a draft never showing it, log and audit hygiene, no-store); three in `test/clinical-schema.e2e-spec.ts` (checks, one active, foreign keys, the column grant, `signature_id` only once issued); three authorization-matrix rows; `signature-image.spec.ts` (19), three policy tests, two print-document tests.

**Verified (2026-12-01):** `npm run lint`, `format:check`, `tsc --noEmit` and `build` clean; 600 unit and architecture tests green; the whole e2e suite 1397 of 1398 green on the last run, the one failure being the `me-profile` test that predates 5.4. The previous full run also had the intermittent `auth-security.e2e-spec.ts` failure seen once in 5.5b; it passed three times alone and in the next full run, and failed before this phase changed any auth code; recorded as `TODO-LATER L-41`. `prisma migrate diff` against the migrated test database: empty. The local PostgreSQL container had stopped during the work (Docker exit 255) and was started again with `docker compose up -d postgres`; no data was lost.

**Not verified:** `npm run db:seed:dev` against the development database; the GitHub Actions run and the Docker `migrate` image; the frontend drawing, uploading and printing the signature; whether pharmacies accept an embedded signature image (§16 item 5).

