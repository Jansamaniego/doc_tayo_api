# Prescriptions: frontend integration guide (backend sub-phases 5.5a to 5.5c; sharing, 5.5d, in its own guide)

For the people (or AI agent) building the DocTayo web app's prescription screens. Read [frontend-integration.md](frontend-integration.md) first for sign-in, tokens, clinic selection, errors and conventions, the "Rules that apply to every clinical request" in [clinical-integration.md](clinical-integration.md), and the consultation rules in [consultations-integration.md](consultations-integration.md) (a prescription lives inside a consultation, so its `version`, autosave and sign rules apply). **The exact request and response shapes are in [openapi.json](openapi.json)** (tags `encounters` and `practitioners`): regenerate the client types from it. This guide covers what that file cannot say: which call each screen makes, the rules behind each answer, and what to show for each error. Paths below leave out the `/api/v1` prefix.

Background: [plans/04-prescriptions.md](../plans/04-prescriptions.md), [plans/04-prescription-sharing.md](../plans/04-prescription-sharing.md) (sharing: the PDF, email and share links are built), [ADR-0021](adr/0021-server-side-prescription-pdf.md) (the PDF), [ADR-0022](adr/0022-prescription-share-links.md) (share links), [ADR-0015](adr/0015-immutable-clinical-records.md) (a signed record never changes), [ADR-0018](adr/0018-stored-signature-images.md) (stored signatures).

| Part | Screens | Calls |
|---|---|---|
| [A. Writing the prescription](#a-writing-the-prescription) | The prescription editor inside the doctor's note | `PUT`/`DELETE /encounters/:encounterId/prescription` |
| [B. Signing issues it](#b-signing-issues-it) | The existing sign button, two new errors | `POST /encounters/:encounterId/sign` |
| [C. Printing](#c-printing) | "Print" on a prescription, draft or signed | `GET /encounters/:encounterId/prescription/print` |
| [C2. Sharing as a PDF](prescription-sharing-integration.md#a-the-pdf-share-and-download) (in the sharing guide) | "Share" (Messenger, Viber, email and any other app on the device) and "Download PDF" on a signed prescription | `GET /encounters/:encounterId/prescription/pdf` |
| [C3. Email to the patient](prescription-sharing-integration.md#b-email-to-the-patient) (in the sharing guide) | "Email to patient" on a signed prescription, sent by the clinic with the PDF attached | `POST /encounters/:encounterId/prescription/email` |
| [C4. Share links and the verification page](prescription-sharing-integration.md#c-the-share-link) (in the sharing guide) | "Copy link" on a signed prescription; the public `/rx/:token` page a patient or pharmacy opens | `POST`/`GET`/`DELETE /encounters/:encounterId/prescription/share-link`, `GET /public/prescriptions/:token`, `…/pdf` |
| [D. The doctor's template](#d-the-doctors-template) | A doctor's prescription settings with a live specimen; the branch phone | `GET`/`PUT /practitioners/:profileId/prescription-template`, `…/preview?branchId=`, `PATCH /branches/:branchId` |
| [E. The doctor's signature](#e-the-doctors-signature) | "My signature" (draw or upload); removing a departed doctor's | `GET`/`PUT`/`DELETE /practitioners/:profileId/signature` |
| [F. Errors](#f-errors) | Every screen above | |
| [G. Suggested phases](#g-suggested-phases) | How the work could be split; the frontend decides | |

## What the web app already has

Checked in `doc-tayo-web` at commit `2796382` (2026-12-17). Re-check before relying on it:

- `docs/openapi.json` was the same file as the backend's, and `src/api/schema.d.ts` has the six prescription paths of 5.5a to 5.5c. (Since then the web app has synced the sharing routes of 5.5d and built 10.13 to 10.17 in uncommitted work; see [prescription-sharing-integration.md](prescription-sharing-integration.md#what-the-web-app-already-has).)
- `src/api/error-messages.ts` already has messages for `NOT_PROFILE_OWNER`, `SIGNATURE_MISSING` and `PRESCRIBER_DETAILS_MISSING`.
- The practitioner form (`src/features/practitioners/form/PractitionerFields.tsx`) already edits `prcLicenseNumber`, which signing a prescription needs.
- The clinic profile edits the clinic's `contactPhone`. **No branch form edits the branch's `contactPhone`** (it was found only in a spec), so the branch phone of part D is new work.
- No prescription screen, print layout, template or signature screen exists yet.

## Who may do what

Decide from `GET /me` → `permissions` (and `practitionerProfileId` for "the doctor's own"), never from role names.

| Action | Rule | Default roles |
|---|---|---|
| Write or remove a consultation's prescription | `encounters.document`, consultation is a draft | doctor |
| Print it (draft preview or issued) | `encounters.read` | doctor, nurse |
| Download or share the PDF of an issued one | `encounters.read` | doctor, nurse |
| Email an issued one to the patient | `encounters.read` | doctor, nurse |
| Create, copy or revoke an issued one's share link | `encounters.read` | doctor, nurse |
| Open a shared prescription from its link | the link itself (no sign-in) | anyone who has the link |
| Read, save or preview a doctor's template | the doctor's own profile (with `encounters.sign`), or anyone with `practitioners.manage` | the doctor; owner, clinic admin |
| Read or store a signature | the doctor's own profile only, with `encounters.sign`; **nobody else, not even the owner** | the doctor |
| Remove a signature | the doctor's own, or anyone with `practitioners.manage` | the doctor; owner, clinic admin |

Receptionists, owners and clinic admins without a clinical role never see a prescription (`403 FORBIDDEN`). Hide every control the person cannot use.

## A. Writing the prescription

One prescription per consultation, written by the doctor while the consultation is a `draft`. It is part of the record: `GET /encounters/:encounterId` returns it as `prescription` (`null` when there is none), and every consultation write answers with it.

- **Save:** `PUT /encounters/:encounterId/prescription` with `{ items: [...], notes? }`. It **replaces** the whole list and the notes each time; send the items in the order to print.

  | Item field | Rule |
  |---|---|
  | `genericName` | required, at most 200 characters (the Generics Act asks for it; it is printed above the brand) |
  | `brandName` | optional, at most 200 |
  | `strength` | optional, at most 50 (`500 mg`) |
  | `dosageForm` | optional, at most 50 (`capsule`) |
  | `quantity` | optional, at most 50 (`#21`) |
  | `instructions` | required, at most 500 (the "sig": `One capsule three times a day`) |
  | `duration` | optional, at most 100 (`7 days`) |

  1 to 30 items. `notes` at most 1 000 characters, printed below the items (a follow-up date, for example). Item fields are trimmed and blank optional ones become `null`; `notes` is kept as typed (blank becomes `null`).
- **No `version` is sent**, but saving moves the consultation's `version` on, like adding a diagnosis. Replace your copy of the consultation with the answer before the next notes autosave or the sign, and queue a prescription save behind any other write in flight for the same consultation (one write at a time, as in [consultations-integration.md](consultations-integration.md)).
- **Remove:** `DELETE /encounters/:encounterId/prescription` answers `200` with the consultation. An empty list is `400`; to have no prescription, remove it. A consultation without one is `404`.
- **Answer items** carry `position` (1 to 30) in print order. `prescriptionNumber` and `issuedAt` are `null` until signing.
- Drug names are free text: there is no drug list to search yet (`L-39` in the API's `later.md`), and nothing is checked against the patient's allergies (`L-45`). The clinical summary (allergies, current medications) is worth showing beside the editor.

## B. Signing issues it

Signing stays `POST /encounters/:encounterId/sign` with `{ version }` ([consultations-integration.md](consultations-integration.md#sign)). When the consultation has a prescription, signing also:

1. checks the doctor's practitioner profile has a PRC licence number, else **`422 PRESCRIBER_DETAILS_MISSING`** (`details[].field` is `prcLicenseNumber`). A clinic admin fills it in on the doctor's profile; then sign again;
2. when the doctor's template places a stored signature (`embedSignature: true`, the default) and none is stored, refuses with **`422 SIGNATURE_MISSING`**. Lead the doctor to store one (part E) or to switch the template to a hand signature (part D);
3. gives the prescription its number, per clinic (`RX-000001`, `RX-000002`, …), and `issuedAt` (the signing time), and keeps a copy of the doctor's name, specialization, PRC and PTR numbers, the clinic and branch with address and phone, the patient's name, age, sex and address, the template and the signature **as they are at that moment**.

On either `422`, **nothing was signed**: the consultation is still a draft with the same `version`. After signing, the prescription never changes (`409 RECORD_FINALIZED` on `PUT`/`DELETE`); a later change to the doctor, patient, branch, template or signature never changes an issued prescription.

To avoid a failed sign, warn before the doctor presses Sign: their own template (part D) answers `hasActiveSignature` and `embedSignature`; a missing PRC number is visible on their practitioner profile.

## C. Printing

`GET /encounters/:encounterId/prescription/print` (`encounters.read`) answers **data, not HTML**: the frontend lays out the page. **Every call is logged** as a read of the medical record; fetch it when the user asks to print, not in advance. If the log cannot be written the call fails (`500`) and returns nothing.

- **Signed consultation:** the prescription exactly as issued (`isDraft: false`, with `prescriptionNumber` and `issuedAt`). Printing it a year later gives the same page.
- **Draft:** a preview from the current details: `isDraft: true`, no number, no signature. Print it visibly marked "DRAFT – not a valid prescription"; it must never pass for a real one.
- **Voided consultation:** `409 CONFLICT`. **No prescription:** `404`.

### Laying out the page

| Area | Fields |
|---|---|
| Header | `header.clinicName`, `branchName`, `branchAddress`, `contactPhone` (the branch's phone when it has one, else the clinic's), `contactEmail`; `prescriberName`, `specialization`; the template's `headerLines`; `clinicHoursLines` (the doctor's hours at that branch, e.g. `Mon–Fri 9:00 AM–12:00 PM`, empty unless the template shows them) |
| Number | `prescriptionNumber` (`null` on a draft or specimen) |
| Patient | `patient.fullName`, `ageYears` (may be `null`), `sex` (`female`, `male`, `unknown`), `address`, `date` (`YYYY-MM-DD` in the branch's zone: the issue date, or today on a draft) |
| Rx | The "Rx" symbol, drawn by the frontend |
| Items | In the given order. **Generic name first, the brand below it in parentheses**, then strength, form, quantity, `instructions`, `duration` |
| Notes | `notes` below the items |
| Footer | `footer.footerNote`; the signature area (below); `prescriberName`, `prcLicenseNumber`, `ptrNumber` (may be `null`: leave the line out) |

`paperSize` is `half_letter` (the default), `a5`, `letter` or `a4`; use it for the page size of the print stylesheet.

**Signature area** (`footer.signatureLine`):

| Value | When | Print |
|---|---|---|
| `embedded` | Issued with the doctor's stored signature | `footer.signature.imageDataUrl` as an `<img src>` (inline, no request) above the doctor's name, at most `widthPx` by `heightPx` |
| `wet` | Issued with a template that asks for a hand signature, or before stored signatures existed | A line to sign on |
| `none` | A draft or a specimen | No signature and no line; the page is marked as draft or specimen |

Do not keep the answer (it holds patient data and possibly the signature image): the API sends `Cache-Control: no-store`.

## C2. Sharing as a PDF

Moved to **[prescription-sharing-integration.md](prescription-sharing-integration.md#a-the-pdf-share-and-download)**, part A: the PDF of an issued prescription, the device's share sheet (Messenger, Viber, email, any app) and the download fallback.

## C3. Email to the patient

Moved to **[prescription-sharing-integration.md](prescription-sharing-integration.md#b-email-to-the-patient)**, part B.

## C4. Share links and the verification page

Moved to **[prescription-sharing-integration.md](prescription-sharing-integration.md#c-the-share-link)**, parts C to E: the share link, the QR on the browser printout from the print document's `verificationUrl`, and the public `/rx/:token` page.

## D. The doctor's template

Each doctor has a **prescription template**: what is printed around the items besides the legally required details (clinic, branch, licence numbers), which always come from the clinic and the profile so a template cannot leave them out.

- **Read:** `GET /practitioners/:profileId/prescription-template` answers the saved template, or the defaults with `version: 0` (no header lines, no footer note, hours hidden, `embedSignature: true`, `half_letter`), plus `hasActiveSignature` and `updatedAt`.
- **Save:** `PUT /practitioners/:profileId/prescription-template` with the whole template and the `version` you read (`0` creates it):

  | Field | Rule |
  |---|---|
  | `headerLines` | 0 to 3 lines, each 1 to 120 characters, trimmed ("Diplomate, Philippine Academy of Family Physicians") |
  | `footerNote` | optional, at most 300 |
  | `showClinicHours` | print the doctor's weekly hours at the consultation's branch, from their schedule |
  | `embedSignature` | place the doctor's stored signature on signed prescriptions; `false` prints a line to sign by hand |
  | `paperSize` | `half_letter`, `a5`, `letter`, `a4` |
  | `version` | the one you read; `409 VERSION_CONFLICT` when someone saved first: reload |

  A save that changes nothing keeps the same `version`.
- **Specimen:** `GET /practitioners/:profileId/prescription-template/preview?branchId=` answers the same print document as part C, with `isSpecimen: true`, an invented patient (Juan Dela Cruz) and two invented items, for the branch given. It is **not** logged, so it can refresh as the settings change (after a save; it reads the saved template, not unsaved form values).
- **Warn** in the settings when `embedSignature` is `true` and `hasActiveSignature` is `false`: the doctor cannot sign a prescription until they store a signature (part E) or turn `embedSignature` off.
- **Where:** a doctor reaches their own with `GET /me` → `practitionerProfileId`; an owner or clinic admin sets one up from the doctor's practitioner page. Another doctor: `403 NOT_PROFILE_OWNER`.
- **Branch phone:** `PATCH /branches/:branchId` with `contactPhone` (E.164, e.g. `+63281234567`; `null` clears it; `branches.manage`). When set, it is printed on that branch's prescriptions instead of the clinic's phone.

## E. The doctor's signature

A doctor stores an image of their handwritten signature once; it is placed on each prescription they sign while their template's `embedSignature` is on. It is the most sensitive image in the system:

- **Only the doctor** reads or stores it. `GET /practitioners/:profileId/signature` (their own `practitionerProfileId`) answers `{ data: { id, imageDataUrl, contentType, widthPx, heightPx, uploadedAt } }` or `{ data: null }`. Anyone else, owner and clinic admin included, gets `403` (`NOT_PROFILE_OWNER`, or `FORBIDDEN` without `encounters.sign`).
- **Store or replace:** `PUT /practitioners/:profileId/signature` with `{ imageBase64, currentPassword }`:
  - `imageBase64` is a **PNG**, plain base64 or the `data:image/png;base64,…` URL that `canvas.toDataURL('image/png')` gives. At most 200 KB; 100 to 2 000 px wide, 30 to 1 000 px high. A transparent background prints best. Offer drawing (finger or mouse on a `<canvas>`) and uploading a photo (convert it to PNG in the browser, and scale it into the size limits).
  - `currentPassword`: the doctor types their password again.
  - The new signature replaces the old one at once; prescriptions already issued keep the one they were issued with.
  - At most **five attempts in 15 minutes** per user (`429 RATE_LIMITED`, wait `Retry-After` seconds).
- **Remove:** `DELETE /practitioners/:profileId/signature` answers `{ data: null }`. The doctor may remove their own; an owner or clinic admin may remove any doctor's (a doctor leaves, a device is lost) without ever seeing it. `404` when none is stored.
- **Never keep the image:** no `localStorage`, no `sessionStorage`, no long-lived query cache; drop it when the screen closes.

## F. Errors

| Code | HTTP | When | What to show |
|---|---|---|---|
| `VALIDATION_FAILED` | 400 | A bad field: `items[1].instructions`, `headerLines`, `imageBase64` (`INVALID_FORMAT` not a PNG, `TOO_LONG` over 200 KB, `OUT_OF_RANGE` size), `currentPassword` (`PASSWORD_INCORRECT`) | Each `details[].message` at its field |
| `RECORD_FINALIZED` | 409 | Saving or removing the prescription of a signed or voided consultation | Reload read-only; changes after signing are amendments |
| `CONFLICT` | 409 | Printing a voided consultation's prescription, or its PDF; two signature uploads at the same moment | Reload; for the upload, send again |
| `PRESCRIPTION_NOT_ISSUED` | 409 | The PDF, the email or a share link of a prescription whose consultation is not signed | Should not happen if Share, Download, Email and Copy link show only once signed |
| `VERSION_CONFLICT` | 409 | A stale template `version`; a stale consultation `version` on sign | Reload and let the user decide |
| `NOT_FOUND` | 404 | Unknown consultation or profile; no prescription to print, download or remove; no signature or active share link to remove; anything of another clinic; **any refusal of a public share link** | "We could not find this"; on `/rx/:token`, "This link is not valid. Ask the clinic for a new one." |
| `PATIENT_EMAIL_MISSING` | 422 | Emailing without `to` when the patient has no email | Ask for an address, or offer to add one to the patient |
| `PRESCRIBER_DETAILS_MISSING` | 422 | Signing with a prescription; the doctor's profile has no PRC licence number | Point to the practitioner profile; nothing was signed |
| `SIGNATURE_MISSING` | 422 | Signing with a prescription; the template places a signature and none is stored | Point to "My signature" or the template; nothing was signed |
| `NOT_A_PRACTITIONER` | 422 | Storing a signature on an inactive profile | Show the message |
| `NOT_PROFILE_OWNER` | 403 | Another doctor's template or signature | Should not happen if controls follow "Who may do what" |
| `FORBIDDEN` | 403 | No clinical role, or a nurse writing a prescription | As above |
| `RATE_LIMITED` | 429 | More than five signature uploads in 15 minutes, or more than 20 prescription emails in an hour, by one user; more than 30 public share-link requests a minute from one address | Wait `Retry-After` seconds |

Messages are in [error-codes.md](error-codes.md).

## G. Suggested phases

A proposal only: **the frontend team decides the order, the split, the numbering** (the web app's `plans/10-consultations.md` reserves 10.13 onward for this work) **and the design**. Each step is usable on its own, and each needs only the steps before it.

| Step | Scope | Needs | Done when |
|---|---|---|---|
| P1. Editor | Part A in the consultation page: add, reorder and remove items; notes; save (on blur or with a button: your call); remove the prescription; read-only once signed, showing `prescriptionNumber` and `issuedAt` | nothing new | A doctor writes a prescription, signs the consultation and sees `RX-…`; a nurse sees it read-only |
| P2. Sign errors | Part B: handle `PRESCRIBER_DETAILS_MISSING` and `SIGNATURE_MISSING` in the sign dialog, with a link to the place that fixes each; optionally warn before signing | P1 | Each `422` leads the doctor to the fix, and the draft is untouched |
| P3. Printing | Part C: a print view with a print stylesheet per `paperSize`; the draft mark; the three signature areas | P1 | The seeded `RX-000001` prints with the embedded signature, a draft prints marked |
| P4. Template settings | Part D: the doctor's own settings and the admin's view on the practitioner page; the specimen preview (it reuses the P3 layout); the `hasActiveSignature` warning; the branch phone on the branch form | P3 for the specimen | A saved header line appears on the specimen and on the next signed prescription |
| P5. Signature | Part E: draw or upload, password again, replace, remove; the admin's remove on the practitioner page | P4 for the warning | A doctor stores a signature, signs, and it prints `embedded` |
| P6 to P8. Sharing | The PDF and share sheet, email, share links, the QR and the public page | P1, P3 | Planned in [prescription-sharing-integration.md](prescription-sharing-integration.md#g-suggested-phases), part G (steps S1 to S5) |

Possible changes of order: P5 before P4 when `SIGNATURE_MISSING` blocks testing (the seeded doctor already has a signature, so it should not); P2 folded into P1; the branch phone moved out of P4 to the branch screens.

**Decisions for the frontend to make** (no backend change needed for any of them):

1. **How to print:** the browser's print dialog with an `@page` stylesheet sized from `paperSize`, or open the API's PDF (part C2) and print that, which keeps one layout instead of two (signed prescriptions only; a draft still needs the print document).
2. **Where the editor sits:** inside the doctor's note section, or as its own tab of the consultation page.
3. **When to save the prescription:** autosave like the notes, or an explicit Save. Either way, one write at a time per consultation.
4. **Signature input:** drawing only, upload only, or both; and how an upload is cropped, scaled and converted to PNG.
5. **Where the template and signature settings live:** under the account page ("My prescriptions"), on the practitioner page, or both.
6. **Whether to warn before Sign** about a missing PRC number or signature, or only handle the `422`.
7. **Where Share, Download, Email and Copy link sit:** on the consultation page, in the prescription's print view, or both; and whether Email is offered everywhere or only where the share sheet cannot share files.

## Seeded data

After the backend's `npm run db:seed:dev` (password `dev-password-change-me-123`), at Sunrise Clinic's Main branch, for today:

- A **signed** consultation for the child Angela Reyes with a two-item prescription issued as `RX-000001`. It prints with `signatureLine: embedded`, and its PDF downloads. It has an **active share link**, whose URL the seed prints ("Share link:"); its PDF and print document carry the QR.
- The nurse's **draft** for the walk-in Lourdes Navarro, on which the doctor started a one-item prescription: it prints as a draft.
- `doctor@sunrise.test` has a PRC and PTR number, a template (one header line, a footer note, clinic hours shown) and a stored sample signature (a generated scribble).

Running the seed again the same day adds nothing; on a later day it adds that day's set (and the next numbers). Use `nurse@sunrise.test` to see the read-only view and `owner@sunrise.test` to see that a non-clinical role sees no prescription but can manage the doctor's template and remove their signature.

## Not available yet

- Dangerous-drug (S2) prescriptions and the yellow form (`L-36` in the API's `later.md`).
- A drug list to search (`L-39`), and drug–allergy and drug–drug warnings (`L-45`).
- Adding a prescription's items to the patient's medications in one step (`L-43`).
