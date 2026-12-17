# Sharing a prescription: frontend integration guide (backend sub-phases 5.5d-1 to 5.5d-3)

For the people (or AI agent) building the DocTayo web app's prescription screens. This guide **adds to** [prescriptions-integration.md](prescriptions-integration.md): read that first (writing, signing, printing, the template and the signature), and before it [frontend-integration.md](frontend-integration.md) (sign-in, tokens, errors, conventions) and the "Rules that apply to every clinical request" in [clinical-integration.md](clinical-integration.md). **The exact request and response shapes are in [openapi.json](openapi.json)** (tags `encounters` and `public`): regenerate the client types from it. This guide covers what that file cannot say: which call each screen makes, the rules behind each answer, and what to show for each error. Paths below leave out the `/api/v1` prefix.

A signed prescription can now reach the patient without paper, through **whatever app they use**. The API does not connect to Messenger, Viber or any other platform: the device's share sheet does that, so every app on the phone works and nothing needs updating when a new one appears. Available since 2026-12-17. Background: [plans/04-prescription-sharing.md](../plans/04-prescription-sharing.md), [ADR-0021](adr/0021-server-side-prescription-pdf.md) (why the server makes the PDF), [ADR-0022](adr/0022-prescription-share-links.md) (share links).

| Part | Screens | Calls |
|---|---|---|
| [A. The PDF: share and download](#a-the-pdf-share-and-download) | "Share" (Messenger, Viber, email, any app on the device) and "Download PDF" on a signed prescription | `GET /encounters/:encounterId/prescription/pdf` |
| [B. Email to the patient](#b-email-to-the-patient) | "Email to patient": the clinic sends the PDF | `POST /encounters/:encounterId/prescription/email` |
| [C. The share link](#c-the-share-link) | "Copy link", its expiry, "Revoke" | `POST`/`GET`/`DELETE /encounters/:encounterId/prescription/share-link` |
| [D. The QR on the browser printout](#d-the-qr-on-the-browser-printout) | The print page of the existing print work | `verificationUrl` in `GET /encounters/:encounterId/prescription/print` |
| [E. The public page `/rx/:token`](#e-the-public-page-rxtoken) | The page a patient or pharmacy opens from a link or the QR, **without signing in** | `GET /public/prescriptions/:token`, `GET /public/prescriptions/:token/pdf` |
| [F. Errors](#f-errors) | Every screen above | |
| [G. Suggested phases](#g-suggested-phases) | How the work could be split; the frontend decides | |

## What changed in the contract

Everything below is **new and additive**. No existing field was removed or renamed, and no existing route behaves differently, with one exception: the print document has a new field.

- **Five new routes** under `encounters` (the PDF, the email, the three share-link calls) and **two public routes** under the new tag `public`.
- **The print document** (`GET …/prescription/print`, and the template specimen `GET /practitioners/:profileId/prescription-template/preview`) has a new field, **`verificationUrl`** (string or `null`): the active share link of an issued prescription. It is always `null` on a draft and on a specimen. Code that compares the whole document (a `toEqual` in a test, a fixture) needs the field.
- **Two new error codes:** `PRESCRIPTION_NOT_ISSUED` (409) and `PATIENT_EMAIL_MISSING` (422). Their messages are in [error-codes.md](error-codes.md).
- **Two answers that are not JSON:** both PDF routes answer `application/pdf`. The generated client types show them as `string`; read the body as a `Blob`.

## What the web app already has

Checked in `doc-tayo-web` on 2026-12-17, at commit `2796382` plus uncommitted work. Re-check before relying on it:

- `docs/openapi.json` is the same file as the backend's, and `src/api/schema.d.ts` already has the seven new paths. **The API copy is up to date: no `npm run api:sync` is needed** unless the backend changes again.
- `src/api/error-messages.ts` has no message yet for `PRESCRIPTION_NOT_ISSUED` or `PATIENT_EMAIL_MISSING`.
- Prescriptions 10.13 to 10.17 and 10.14a are built: the editor (`src/features/prescriptions/editor/`), the print page `/consultations/$encounterId/prescription` with its sheet (`src/features/prescriptions/print/`, `PrescriptionSheet`), the settings and the signature. **Printing uses the browser's print dialog, not a PDF** (the web app's P10-54), so part D (drawing the QR on the sheet) applies.
- `src/api/client.ts` adds `Authorization` whenever there is a session. The public routes ignore it, so sending it is harmless, but the `/rx/:token` page must also work with no session at all.
- The public pages (`login.tsx`, `reset-password.tsx`, …) sit at the root of `src/routes/`, outside `_app`. That is where `/rx/$token` belongs.
- The web server (`docker/nginx/default.conf.template`) sends a strict CSP (`img-src 'self' data:`, `connect-src 'self' {API}`) but **no `Referrer-Policy`**. Part E needs one for `/rx/`.
- `VITE_ERROR_REPORTING_DSN` exists in the config. An error reporter must not send the `/rx/…` URL (see part E).
- No share, download, email, link or QR control exists yet.

## Who may do what

Decide from `GET /me` → `permissions`, never from role names.

| Action | Rule | Default roles |
|---|---|---|
| Download or share the PDF | `encounters.read`, consultation **signed** | doctor, nurse |
| Email the prescription | `encounters.read`, consultation signed | doctor, nurse |
| Create, see, copy or revoke the share link | `encounters.read`, consultation signed | doctor, nurse |
| Open `/rx/:token` and download its PDF | the link itself, no sign-in | anyone who has the link |

Show these controls **only on a signed consultation's prescription** (`prescriptionNumber` is set) and only with `encounters.read`. On a draft every one of these calls answers `409 PRESCRIPTION_NOT_ISSUED`. A draft is still printed from the existing print page, marked as a draft.

## A. The PDF: share and download

`GET /encounters/:encounterId/prescription/pdf` answers the **issued** prescription as a PDF file. It has the same layout as the print document, on its `paperSize`, with the stored signature when it was issued with one. While a share link is active, the PDF also has a "Scan to verify" QR.

- **Headers:** `Content-Type: application/pdf`, `Content-Disposition: attachment; filename="RX-000123.pdf"`, `Cache-Control: no-store`. A four-item prescription is about 20 KB.
- **Every download is logged** as a read of the medical record. When the log cannot be written, the call fails with `500` and sends no PDF. So fetch the PDF when the user asks for it, never in advance. The one exception is the user-gesture timing described below.
- **Share** uses the device's share sheet (the Web Share API). The operating system lists every installed app (Messenger, Viber, Gmail and other mail apps, WhatsApp, Telegram, SMS, Nearby Share, AirDrop), and the user picks the app and the contact.

  ```ts
  // apiFetchBlob: the API client's fetch, returning response.blob()
  const pdfBlob = await apiFetchBlob(`/encounters/${encounterId}/prescription/pdf`);
  const pdfFile = new File([pdfBlob], `${prescriptionNumber}.pdf`, { type: 'application/pdf' });

  // on the tap (a user gesture is required; HTTPS or localhost only)
  if (navigator.canShare?.({ files: [pdfFile] })) {
    await navigator.share({ files: [pdfFile], title: `Prescription ${prescriptionNumber}` });
  } else {
    downloadBlob(pdfBlob, `${prescriptionNumber}.pdf`); // desktop Firefox, Linux browsers
  }
  ```

  - **User gesture:** Safari, and Chrome after a slow `await`, refuse `navigator.share` once too much time has passed since the tap (`NotAllowedError`). A dependable pattern: the first tap ("Share…") fetches the PDF and shows a small sheet, and a second tap ("Send") calls `navigator.share` straight away. That fetch is still a request from the user, so the logged read is honest.
  - `navigator.share` rejects with `AbortError` when the user closes the sheet. Do not show an error for it.
  - Files can be shared from Chrome and Edge on Android and Windows and from Safari on iOS and macOS. Always test with `navigator.canShare`. **Not confirmed on real devices yet:** which apps accept a PDF from the sheet (Messenger on iOS especially). When a target app does not take the file, the link of part C is the fallback.
- **Download PDF:** the same call, saved under the name from `Content-Disposition` (or `{prescriptionNumber}.pdf`).
- **Never keep the PDF:** no browser storage and no query cache that outlives the action. Call `URL.revokeObjectURL` after the download starts.
- Near Share, show **"Check the recipient before sending."** A prescription is health data, and once it is sent it is outside the clinic's control.

## B. Email to the patient

`POST /encounters/:encounterId/prescription/email` with `{ to?, message? }` has the **clinic** email the issued prescription, with the PDF of part A attached. It works on any device, desktop Firefox included, and does not need the staff member's own email app.

| Field | Rule |
|---|---|
| `to` | Optional. Leave it out (or send `null`) to use the patient's email (`GET /patients/:patientId` → `email`). Any other address is allowed (a parent, a carer). It is stored in lower case. |
| `message` | Optional, at most 500 characters. Shown above the standard text ("Please take the first dose tonight."). |

- **The dialog:** prefill **To** with the patient's email so the user sees where the email goes, and let them change it. When the patient has no email, leave the field empty and say so.
- **Answer:** `202 { data: { queuedAt, to } }`, where `to` is the address actually used. The email is **queued** and sent within seconds. Show "Sent to {to}." There is no delivery status to poll, and a bounce is not reported back.
- **Always send an `Idempotency-Key`:** a new UUID each time Send is pressed, reused when that same send is retried after a timeout or network error. Without the key, a retry sends a second email. Reusing a key for a different body is `409 IDEMPOTENCY_KEY_REUSED`.
- **What the patient receives:**
  - **From:** the platform's address, with the clinic's name shown ("Samaniego Clinic").
  - **Reply-To:** the clinic's email as it was at issue, when there was one.
  - **Subject:** "Your prescription from {clinic} (RX-000123)".
  - **Body:** names the clinic, the doctor, the date and the number, but **never a medicine** (email previews show on lock screens). The medicines are only in the attached `RX-000123.pdf`.
- **Logged** (`encounter.prescription_emailed`) in the same transaction as the queued email. When the log cannot be written, nothing is queued and the answer is `500`.
- **Limit:** 20 emails per user per hour (`429 RATE_LIMITED`, wait `Retry-After` seconds).
- Show **"Check the address before sending."**
- **In development** the API's `MAIL_TRANSPORT=log` only logs the email. Set `MAIL_TRANSPORT=file` in the API's `.env` to have each email written, with its attachment, under the API's `var/mail/`.

## C. The share link

A link that opens the issued prescription **without signing in, for 30 days**. It is plain text, so it fits any chat, SMS or app that takes no files.

| Call | Answer |
|---|---|
| `POST …/prescription/share-link` | `201 { data: { url, createdAt, expiresAt } }`. **Answers the active link when there is one** (the same `url`), so call it each time the user taps "Copy link". A new link is made only when there is none, or the last one expired or was revoked. |
| `GET …/prescription/share-link` | The active link, or `{ data: null }`. Use it to show "Link active until {date}" without creating one. |
| `DELETE …/prescription/share-link` | `200 { data: null }`. The link stops opening **at once**, and the QR leaves the PDF and the print document. `404` when there is no active link. |

- **Copy or share it:** `navigator.share({ url, title: 'Prescription RX-…' })` where available, otherwise `navigator.clipboard.writeText(url)` with "Link copied."
- Next to it, show **when it expires** (`expiresAt`, as a date in the clinic's zone) and a **Revoke** action, with a confirmation that says anyone holding the link will lose access.
- **The URL is a secret** (whoever has it can open the prescription). Never put it in the address bar of a staff screen, a page title, a toast, logs, analytics or error reports. Keep it in component state only.
- The URL is `{APP_PUBLIC_URL}/rx/{token}`, where `APP_PUBLIC_URL` is the API's setting for the web app's origin (`http://localhost:5173` in development). Do not build it yourself. The token is 43 characters (`A–Z a–z 0–9 - _`).
- Creating and revoking are logged.
- Only one link is active per prescription. Two staff pressing "Copy link" at the same time get the same link.

## D. The QR on the browser printout

The web app prints prescriptions from the print document in the browser, so it draws the QR itself. The PDF of part A already has its own.

- The print document's `verificationUrl` is the active link, or `null`. When it is set, draw a QR code of it in the footer with the caption **"Scan to verify"** and the host name beneath it (`doctayo.example`). The PDF uses about 20 mm (56 pt) with error correction `M`. Leave the area out when it is `null`.
- A QR library that renders in the browser to SVG or a `data:` URL fits the CSP (`img-src 'self' data:`). The backend uses `qrcode` (npm), which also runs in the browser (`QRCode.toString(url, { type: 'svg' })`).
- Do not keep the URL beyond the print page's state, as for the rest of the print document.
- `verificationUrl` reflects the link when the print document was read. A link created or revoked later shows up on the next print.

## E. The public page `/rx/:token`

The page a patient or pharmacy opens from the link or the QR. It is **public**: no sign-in, no clinic picker, no app shell (menus, user name).

1. Read `token` from the path, and call `GET /public/prescriptions/:token`. Send no `X-Expected-Tenant-Id`. The route ignores `Authorization`, so whether a staff member is signed in on the device does not matter.
2. The answer is `{ data: { status: 'valid', expiresAt, prescription } }`, where `prescription` is the print document of the existing print work, exactly as issued (`isDraft: false`, with `verificationUrl` set to this same link).
3. Show:
   - a banner, **"Verified: issued by {header.clinicName} on {patient.date}"**, with the prescription number;
   - the prescription, using the same sheet component as the print page (P10-53), as read-only;
   - "This link works until {expiresAt}";
   - **Download PDF**: `GET /public/prescriptions/:token/pdf` (same file as part A, QR included);
   - optionally, **Print** (the browser's print dialog, as on the print page).
4. **Every refusal is the same `404`:** unknown, mistyped, expired, revoked, a voided consultation, or a clinic that is suspended. Show one message, **"This link is not valid. Ask the clinic for a new one."** Do not try to tell the cases apart: the API does not, on purpose.
5. `429 RATE_LIMITED` after 30 requests a minute from one address. Show "Too many tries. Wait a minute and try again."

This page has the token in its URL, so whoever sees the URL can open the prescription:

- **No third-party anything:** no analytics, no CDN fonts, no chat widget, no external images. The current CSP already keeps out most of these; keep it so.
- **Error reporting:** do not report from this route, or scrub the path to `/rx/[token]` before sending (the API's own logs mask it the same way).
- **No referrer:** add `<meta name="referrer" content="no-referrer">` while the page is shown, and preferably `Referrer-Policy: no-referrer` for `/rx/` in the web server and the CDN. Then the PDF link and any outbound link do not leak the URL.
- **Not indexed:** `<meta name="robots" content="noindex">` while the page is shown (and an `X-Robots-Tag: noindex` header for `/rx/` if the server can).
- **No storage:** keep the answer only in page state (`gcTime: 0`, no retry on `404`, no refetch on focus). The API's answers are already `Cache-Control: no-store`, `X-Robots-Tag: noindex` and `Referrer-Policy: no-referrer`.
- Each open and each PDF download is logged for the clinic, **without the visitor's IP address**.
- The page must load on a cheap phone over mobile data. Keep its bundle small (a route-level split, so the staff app's code is not loaded).

## F. Errors

| Code | HTTP | When | What to show |
|---|---|---|---|
| `PRESCRIPTION_NOT_ISSUED` | 409 | The PDF, the email or the share link of a prescription whose consultation is not signed | Should not happen if the controls show only once signed. Otherwise, "This prescription is not issued yet. Sign the consultation first." |
| `CONFLICT` | 409 | The consultation was voided | "This consultation was voided." |
| `NOT_FOUND` | 404 | Unknown consultation, no prescription, no active link to revoke, anything of another clinic; **every refusal on the public routes** | Staff screens: read again. `/rx/:token`: "This link is not valid. Ask the clinic for a new one." |
| `PATIENT_EMAIL_MISSING` | 422 | Email without `to`, and the patient has no email | Ask for an address in the dialog, or offer to add one to the patient |
| `VALIDATION_FAILED` | 400 | `to` is not an email address; `message` is over 500 characters | `details[].message` at the field |
| `IDEMPOTENCY_KEY_REUSED` | 409 | The same `Idempotency-Key` with a different email body | A new key per Send fixes it |
| `RATE_LIMITED` | 429 | Over 20 emails per user per hour; over 30 public requests per minute from one address | Wait `Retry-After` seconds |
| `FORBIDDEN` | 403 | No `encounters.read` | Should not happen if controls follow "Who may do what" |
| (none) | 500 | The access log could not be written (PDF, email) | The error with its request id and "Try again". Nothing was sent. |

## G. Suggested phases

A proposal only: **the frontend team decides the order, the split, the numbering** (10.18 onward looks free in the web app's `plans/10-consultations.md`) **and the design**. Each step is usable on its own.

| Step | Scope | Needs | Done when |
|---|---|---|---|
| S1. Share and download | Part A: "Share" through the share sheet with the download fallback, "Download PDF", the warning, the two new error messages | the read-only prescription (built) | On a phone, the seeded `RX-000001` opens the share sheet and reaches Messenger or Viber as a PDF. On desktop Firefox it downloads. |
| S2. Email to patient | Part B: the dialog (To prefilled, Message), `Idempotency-Key`, `422`/`429`/`400` | S1's placement of the controls | With the API's `MAIL_TRANSPORT=file`, emailing `RX-000001` writes an email with the PDF under the API's `var/mail/` |
| S3. Copy link | Part C: "Copy link" (share or clipboard), the expiry, "Revoke" with confirmation | S1's placement | A copied link opens in a private window, and after Revoke the same link shows "not valid" |
| S4. The public page | Part E: the `/rx/$token` route outside the app shell, the verified banner, the sheet, Download PDF, the one `404` message, referrer, robots, no error reporting with the token | the print sheet (built) | The seeded link (printed by the API's `npm run db:seed:dev` as "Share link:") opens without signing in, and a wrong token shows the message |
| S5. QR on the printout | Part D: the QR from `verificationUrl` on the browser print sheet | S4, so the QR leads somewhere | Scanning the printed `RX-000001` with a phone opens the S4 page |

Possible changes of order: S1 alone is the quickest way to get a prescription to a patient (it needs no layout of its own). S3 and S4 belong together, because a link without its page leads nowhere. S5 is optional while the clinic shares the PDF, which already has the QR.

**Decisions for the frontend to make** (no backend change needed for any of them):

1. **Where the controls sit:** in the prescription section of the consultation page, on the print page, or both. One "Share" menu (Share, Download PDF, Email, Copy link) or separate buttons.
2. **Whether Email shows everywhere** or only where the share sheet cannot share files.
3. **How the share-sheet gesture is handled** (two taps, or fetching when the menu opens).
4. **Whether to print the PDF** (open the API's PDF and print it) instead of the browser sheet. That would make part D unnecessary, but the web app chose the browser sheet in P10-54.
5. **Whether the public page offers Print**, and how much of the app's design it carries.
6. **Whether "Copy link" shows the link's state first** (`GET`) or creates it on the tap (`POST`).

## Seeded data

After the backend's `npm run db:migrate:deploy` and `npm run db:seed:dev` (password `dev-password-change-me-123`), at Sunrise Clinic's Main branch:

- Angela Reyes's **signed** consultation has `RX-000001`. Its PDF downloads, and it has an **active share link**: the seed prints its URL as "Share link:" (it opens `http://localhost:5173/rx/…`). The PDF and the print document carry the QR.
- Lourdes Navarro's **draft** has a one-item prescription: every call in this guide answers `409 PRESCRIPTION_NOT_ISSUED` for it.
- `doctor@sunrise.test` and `nurse@sunrise.test` may share. `owner@sunrise.test` and `reception@sunrise.test` get `403`.
- Angela Reyes's email is `angela.reyes@patients.test`, so emailing `RX-000001` without `to` goes there. To see `422 PATIENT_EMAIL_MISSING`, clear a test patient's email first, or use a patient registered without one.

## Not available yet

- A delivery or bounce status for emails.
- Sending by SMS or Viber from the server (the share sheet covers these), and short links.
- Several links per prescription, or a link with a different lifetime.
- Signing the PDF digitally (a cryptographic signature in the file). The QR and the public page are the way to check a paper or a file against what the clinic issued.
