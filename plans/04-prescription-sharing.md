# Plan 04 · 5.5d — Sharing a prescription (PDF, the phone's share sheet, email, secure links)

> **Parent:** [`04-core-clinic-apis.md`](04-core-clinic-apis.md) and [`04-prescriptions.md`](04-prescriptions.md) (5.5a to 5.5c, implemented). This plan adds sub-phase **5.5d** on top of them and schedules `TODO-LATER L-37` (server-side PDF and sending a prescription to the patient).
> **Status:** **Approved 2026-12-17 (S1–S14 as recommended, §13). Implemented 2026-12-17: 5.5d-1 (the PDF), 5.5d-2 (email) and 5.5d-3 (share links and the QR)** (§15 "As Built"). Written the same day. The questions in §14 are unanswered; the recommended answers are built as assumptions.
> **Delivery:** three backend milestones, each shippable and approvable on its own (§3a): **5.5d-1** PDF, **5.5d-2** email from the clinic, **5.5d-3** secure share links with a verification QR.

Statements marked **(verified)** were checked against the repository or the web on 2026-12-17. Statements about third-party platforms and the law are marked **(to confirm)** where they were not confirmed.

---

## 1. Goal

After signing a consultation, the doctor (or nurse) hands the patient their prescription **without paper**, through whatever the patient uses: Messenger, Viber, email, WhatsApp, Telegram, SMS, or anything else on the phone.

- One tap on "Share" opens the phone's own share menu with the prescription as a PDF: every installed app is offered, with **no integration per platform**.
- "Email to patient" sends it from the clinic, to the address on the patient's record, without the staff member's own email account.
- Optionally, a **secure link** that works in any chat as plain text (and on any old phone), expires, can be revoked, and doubles as a **verification QR** on the PDF and the printout: a pharmacy scans it and sees the prescription as the clinic issued it, so a forged or altered paper is caught.

A shared prescription is the issued one, never a draft: the same snapshot that prints (ADR-0015).

## 2. Why this design (and not one integration per app)

| Option | Messenger | Viber | Email | Other apps | Cost and effort | Verdict |
|---|---|---|---|---|---|---|
| **A. The device's share sheet (Web Share API) with a server-made PDF** | yes | yes | yes (the phone's mail app) | every installed app (WhatsApp, Telegram, Gmail, SMS/MMS, Nearby Share, AirDrop) | one PDF endpoint; the frontend calls `navigator.share` | **Recommended (5.5d-1)** |
| **B. Email sent by the API** | no | no | yes, from the clinic, with the PDF attached | no | reuses the transactional outbox and `@nestjs/mail` (verified, attachments supported) | **Recommended (5.5d-2)**: works on desktops and without the staff's own email |
| **C. A secure link, shared as text** | yes | yes | yes | any app that takes text, SMS on any phone | one table, two public routes, a QR | **Recommended (5.5d-3)**: the universal fallback, plus verification |
| D. Messenger Send API from the server | only after the patient messages the clinic's Facebook Page first, inside a 24-hour window (verified: Meta's Send API documentation); a Page and an app review per clinic | — | — | — | high; per-clinic setup | **Not now** (`TODO-LATER L-46`) |
| E. Viber bot or Viber Business Messages | — | a bot can message only users who subscribed to it (verified: Viber REST Bot API); sending to a phone number goes through paid, approved business-messaging partners **(to confirm)** | — | — | high; paid per message | **Not now** (`TODO-LATER L-46`) |

Option A is the "share to a lot of platforms" answer: the operating system already knows every messaging app the user has, so the web app shares a **file** and the user picks the app and the contact. The API only has to produce a good PDF.

**What A needs (verified, web.dev and MDN, 2026-12-17):** HTTPS, a user gesture (a tap), and browser support for files: Chrome and Edge on Android and Windows, Safari on iOS and macOS; `navigator.canShare({ files })` must be checked first, and Firefox desktop and Linux browsers generally lack it. PDF (`application/pdf`) is a shareable type. Whether every target app accepts a PDF from the share sheet (for example Messenger on iOS) is **(to confirm on real devices)**; the link of option C is the fallback where it does not.

## 3. Scope

**In:** a PDF of an issued prescription (5.5d-1); emailing it to the patient from the clinic (5.5d-2); share links with expiry and revocation, a public verification page's API and a QR on the PDF (5.5d-3); audit and read logging for each; the frontend contract (§10).

**Out:** sending through Messenger or Viber from the server (`TODO-LATER L-46`), or the link by SMS (`TODO-LATER L-47`); a patient portal (`L-07`); a PKI digital signature (`L-40`); S2 prescriptions (`L-36`); sharing a draft or a specimen; sharing other records (consultation notes, lab results).

## 3a. Delivery

| Milestone | Delivers | Frontend can then build | Depends on |
|---|---|---|---|
| **5.5d-1 PDF** | `GET /encounters/:encounterId/prescription/pdf` | "Share" (share sheet) and "Download PDF"; Messenger, Viber, email apps and the rest on phones | 5.5c |
| **5.5d-2 Email** | `POST /encounters/:encounterId/prescription/email` | "Email to patient" | 5.5d-1 (the attachment) |
| **5.5d-3 Links and QR** | share-link routes, the public routes, the QR on the PDF | "Copy link", a public `/rx/:token` page, "scan to verify" | 5.5d-1 |

5.5d-2 and 5.5d-3 are independent of each other; either may come first or be dropped.

## 4. Baseline (verified)

| What exists | Where | Used for |
|---|---|---|
| The print document of an issued prescription, built from its snapshot only | `encounters/prescriptions/prescription-print.service.ts`, `prescription-print-document.ts` | The PDF lays out exactly this document |
| Issued prescriptions cannot change (triggers) | migration `20261201000000_prescriptions` | Share state lives in a **new table**, never on `prescriptions` |
| The stored signature, inline on the print document | `prescriber-details.service.ts` `loadSignatureForPrint` | Drawn on the PDF |
| Transactional outbox mail (`MailQueue.enqueue(tx, kind, payload)`), relay with retries, `MAIL_TRANSPORT` log/file/memory/smtp | `src/modules/mail/` | The email of 5.5d-2 |
| `@nestjs/mail` attachments (`MailAttachment`) | `node_modules/@nestjs/mail` types | The PDF attachment |
| `patients.email` (optional) | `prisma/schema/patients.prisma` | The default recipient |
| `APP_PUBLIC_URL` (required in production), used to build emailed links | `src/config/env.validation.ts`, `mails/emails.ts` | The share link's address |
| `@Public()` routes pinned by `test/route-registry.e2e-spec.ts`; global `ThrottlerGuard`; `UserThrottleGuard` | `docs/authorization.md` | The public routes of 5.5d-3 and the email throttle |
| `test/isolation-matrix.e2e-spec.ts` fails for an unlisted tenant route with an id | `test/` | Every new route is listed |
| No PDF, font or QR library before 5.5d (`package.json` dependencies); 5.5d-1 added `pdfkit` and the Noto Sans fonts, 5.5d-3 adds `qrcode` | `package.json` | New dependencies (S2, S9) |

## 5. Data model (5.5d-3 only; 5.5d-1 and 5.5d-2 add no table)

```prisma
/// A link that opens one issued prescription without signing in (5.5d-3).
/// The URL token is derived from `id` with a server secret (S8): nothing in
/// this row is enough to rebuild the URL. Never updated except to revoke.
model PrescriptionShareLink {
  id                    String    @id @default(uuid(7)) @db.Uuid
  tenantId              String    @map("tenant_id") @db.Uuid
  prescriptionId        String    @map("prescription_id") @db.Uuid
  createdByMembershipId String    @map("created_by_membership_id") @db.Uuid
  createdAt             DateTime  @default(now()) @map("created_at") @db.Timestamptz(6)
  expiresAt             DateTime  @map("expires_at") @db.Timestamptz(6)
  revokedAt             DateTime? @map("revoked_at") @db.Timestamptz(6)
  revokedByMembershipId String?   @map("revoked_by_membership_id") @db.Uuid
  // composite relations to Prescription and TenantMembership, as elsewhere

  @@unique([tenantId, id])
  @@index([tenantId, prescriptionId])
  @@map("prescription_share_links")
}
```

Migration: a check `expires_at > created_at`; both revocation columns null or both set; **a partial unique index, one active (not revoked) link per prescription**; a column grant so the runtime role may only update `revoked_at` and `revoked_by_membership_id`, as for signatures (ADR-0018). The model joins `TENANT_OWNED_MODELS`.

## 6. Endpoints

### 6.1 The PDF (5.5d-1) — `encounters.read`

`GET /encounters/:encounterId/prescription/pdf` → `200 application/pdf`, `Content-Disposition: attachment; filename="RX-000123.pdf"`, `Cache-Control: no-store`.

- Only an **issued** prescription (S3). A draft: `409 PRESCRIPTION_NOT_ISSUED` (print the draft from the print document, marked, as today). Voided: `409 CONFLICT`; none: `404`.
- Logged as a read of the medical record, fail-closed, like printing (`encounter.prescription_pdf_downloaded`).
- Rendered on request from the snapshot (S4): no file is stored; the same prescription gives the same page every time (apart from the QR, present while a link is active).

### 6.2 Email to the patient (5.5d-2) — `encounters.read`

`POST /encounters/:encounterId/prescription/email`, `Idempotency-Key` optional as on every idempotent route (the frontend always sends one; §15 5.5d-2 item 1), body `{ to?, message? }`:

- `to` defaults to the patient's `email`; when both are missing: `422 PATIENT_EMAIL_MISSING`. Stored trimmed and lower-case like the patient's email; not an address → `400 VALIDATION_FAILED`. A `to` other than the patient's address is allowed (a parent or carer); the audit row records that it was another address, not the address (S6, §9).
- `message`: optional, at most 500 characters (trimmed, blank means none), put above the standard text, HTML-escaped.
- Answers `202 { data: { queuedAt, to } }`: the email is queued in the outbox in the same transaction as the audit row and sent by the relay.
- Issued only (`409 PRESCRIPTION_NOT_ISSUED`); voided `409 CONFLICT`; no prescription `404`; a throttle of 20 emails per user per hour (`429 RATE_LIMITED` with `Retry-After`).
- **The email:** from the platform address (the address in `MAIL_FROM`) with the clinic's name as the display name; `Reply-To` the clinic's contact email **as issued** (the snapshot) when there was one; subject "Your prescription from {clinic} ({RX-000123})"; the body names the clinic, the doctor, the issue date and the number and **lists no medicine** (lock-screen previews); the PDF attached as `RX-000123.pdf`. The outbox payload holds the tenant and encounter ids, the address and the personal message, never the PDF: the handler renders it at delivery (S7). Only a draft can be voided, so an issued prescription stays issued; as a safeguard, the handler drops a message whose prescription is no longer issued or found, with a warning that names only the message id.

### 6.3 Share links (5.5d-3)

Authenticated, `encounters.read`:

- `POST /encounters/:encounterId/prescription/share-link` → `201 { data: { url, expiresAt, createdAt } }`. Returns the active link if there is one (idempotent by design; two creates at once answer the same link), otherwise creates it, revoking first an expired link that was never revoked. Issued only (`409 PRESCRIPTION_NOT_ISSUED`; voided `409 CONFLICT`; none `404`).
- `GET /encounters/:encounterId/prescription/share-link` → the active link (not revoked, not expired) or `{ data: null }`.
- `DELETE /encounters/:encounterId/prescription/share-link` → revokes it (`200 { data: null }`; `404` when there is no active link). A new one can be created afterwards (a new URL).

Public, `@Public()`, throttled per IP (S11), `Cache-Control: no-store`, `X-Robots-Tag: noindex`, `Referrer-Policy: no-referrer`:

- `GET /public/prescriptions/:token` → `{ data: { status: 'valid', expiresAt, prescription } }`, `prescription` being the print document of the issued prescription (with its `verificationUrl`). Unknown, malformed, forged, expired or revoked token, a clinic that is not active, or a prescription no longer issued: **one answer, `404 NOT_FOUND`** (S10).
- `GET /public/prescriptions/:token/pdf` → the PDF, with the QR.
- Each successful open is logged (`prescription.share_link_opened`, no user, the link id; no IP stored, S12); each public PDF as `encounter.prescription_pdf_downloaded` with no user and no IP.
- The token is masked in the access log (`/public/prescriptions/[token]`) and these paths are not traced by Observe (§8).

The URL is `{APP_PUBLIC_URL}/rx/{token}`: a public page of the web app that shows a "verified by {clinic}" banner, the prescription, and a download button.

## 7. The PDF

- **Layout:** the print document's areas in the same order (header, number, patient, "Rx", items with the generic name above the brand, notes, footer with the signature area), on `paperSize` (half letter 5.5 × 8.5 in, A5, letter, A4). `signatureLine` `embedded` draws the stored PNG; `wet` draws a line.
- **Fonts:** Noto Sans Regular and Bold (SIL OFL, S9), embedded and subset, so `ñ`, accents and dashes print; text, not images, so the PDF is small and searchable. The font files and their licence sit in `sharing/fonts/`; `nest-cli.json` copies them to `dist`.
- **QR (5.5d-3):** while the prescription has an active link, a QR (56 pt on half letter) at the left of the footer, with "Scan to verify" and the site's host below it (the token is only in the QR, never printed as text). Printing the print document in the browser can show the same QR: the print document has `verificationUrl` (the URL, or `null`).
- **Labels:** "No. RX-000123", "Date: December 17, 2026" (the issue date in the branch's zone), "Name:", "Age: 45 years", "Sex: Male", "Address:"; each item as "1. Generic", "(Brand)", "strength · form · quantity", "Sig: directions · duration". Absent values are left out with their label.
- **Metadata:** title "Prescription RX-000123 – {clinic}", creation date the issue time, no author e-mail, no patient name in the file name.
- **Size budget:** under 300 KB with the signature (tested).

## 8. Security and privacy

- **What leaves the system.** A shared PDF or link is a copy of sensitive personal information (health data under the Data Privacy Act) handed to a third-party app chosen by the user **(to confirm with the clinic's privacy officer, §14)**. The share sheet happens on the staff member's device, so the API cannot know which app was picked; the PDF download is logged instead. The frontend shows "Check the recipient before sending" on first use.
- **Who may share:** `encounters.read` (doctors and nurses), the same people who may print it (S5). Receptionists cannot.
- **Links are bearer secrets.** Whoever has the link sees what is on the paper, no more. Tokens are 128-bit MACs over the link id (S8), compared in constant time, never stored, **never logged**: the request logger, Observe traces and error reports must redact `/public/prescriptions/*` paths (tested, §11). The public page loads no third-party script (the token is in its URL).
- **Expiry and revocation:** 30 days by default (S10, §14 item 2); revoking takes effect on the next request; a revoked or expired link answers exactly like an unknown one.
- **Email:** no medicine in the body; the attachment only; the audit row says whether it went to the patient's own address or another one, not the address (S6; recording the address itself is `TODO-LATER L-48`). The address and the personal message stay in `nest_outbox.messages` until delivered (and in the dead-letter table if delivery keeps failing, purged by the cleanup job).

## 9. Audit

| Action | When | Fields |
|---|---|---|
| `encounter.prescription_pdf_downloaded` | §6.1 and the public PDF | entity encounter (read log) |
| `encounter.prescription_emailed` | §6.2, same transaction as the outbox row | `changedFields`: `patientEmail` or `otherEmail`, and `message` when a personal message was added; never the address or the message (S6) |
| `encounter.prescription_share_link_created` / `_revoked` | §6.3 | entity encounter, the actor; not when the active link is answered again |
| `prescription.share_link_opened` | each successful public open | link id, no actor |

## 10. Frontend contract (for the integration guide)

```ts
// "Share" on an issued prescription (5.5d-1)
const response = await api.get(`/encounters/${id}/prescription/pdf`, { responseType: 'blob' });
const file = new File([response], `${prescriptionNumber}.pdf`, { type: 'application/pdf' });
if (navigator.canShare?.({ files: [file] })) {
  await navigator.share({ files: [file], title: `Prescription ${prescriptionNumber}` });
} else {
  // Desktop Firefox, Linux: download, and offer "Email to patient" (5.5d-2) or "Copy link" (5.5d-3)
}
```

- Call `share` directly from the tap handler (a user gesture), and fetch the PDF **before** the tap where possible (on opening the share menu), because some browsers drop the gesture after a slow await.
- With 5.5d-3: share the **link** as text when files cannot be shared (`navigator.share({ url })`, or copy to the clipboard); the link fits SMS and any chat.
- Never keep the PDF blob after sharing (no storage, revoke object URLs).
- Which buttons to show, and where, is the frontend's decision; the guide proposes "Share", "Email to patient", "Copy link".

## 11. Tests (written first, run red, then the code)

**5.5d-1 PDF**
- Unit (`prescription-pdf.spec.ts`, next to the renderer): the output starts with `%PDF-`; the page size matches each `paperSize`; extracted text holds the number, the clinic, the patient, each item with the generic name before the brand, the notes, the PRC and PTR numbers; `embedded` places an image, `wet` none; accented names (`Peñaflor`) survive; size under 300 KB. A text-extraction dev dependency (S2) reads the PDF.
- E2E (a "the PDF (5.5d-1)" block in `test/prescriptions.e2e-spec.ts`, which already has the fixtures; §15): `200`, `application/pdf`, the file name, `no-store`; a read-log row per call; read-log failure → `500` and no bytes; draft → `409 PRESCRIPTION_NOT_ISSUED`; voided → `409`; none → `404`; receptionist, owner → `403`; nurse → `200`; another clinic's encounter → `404` (isolation matrix); the same prescription twice → the same text.

**5.5d-2 Email**
- E2E with `MAIL_TRANSPORT=memory`: one email to the patient's address with one PDF attachment and no medicine name in the body; `to` overrides; no address → `422 PATIENT_EMAIL_MISSING`; the `Idempotency-Key` replay sends once; the outbox row and the audit row commit together (a forced audit failure → no email); throttle → `429`; draft → `409`; permissions and isolation as above; `Reply-To` set only when the clinic has a contact email.

**5.5d-3 Links**
- Unit: token derivation and verification (wrong MAC, truncated, other secret, other link id → invalid; constant-time compare).
- E2E: create returns the same active link twice; revoke → public `404`; expired (clock) → `404`; unknown and malformed → `404` with the same body; suspended clinic → `404`; public answers carry `no-store`, `noindex`, `no-referrer`; an open writes `prescription.share_link_opened`; the PDF has the QR while a link is active and none after revoke; route registry lists the two public routes; isolation matrix lists the three tenant routes; the per-IP throttle answers `429`.
- **Log hygiene:** after public requests, no captured log line, trace attribute or error report contains the token.
- Migration: the one-active-link index under two concurrent creates; the column grant refuses any update but revocation.

**Acceptance (each milestone):** its tests green; lint, format check, typecheck, build clean; the whole e2e suite green; `docs/openapi.json` regenerated and its drift test green; `prisma migrate diff` empty (5.5d-3).

## 12. Code layout, docs and seed (when built)

- `src/modules/encounters/prescriptions/sharing/`: `prescription-pdf.ts` (pure renderer, print document → bytes), `prescription-pdf.service.ts`, `fonts/` (**built in 5.5d-1**); `print-date.ts`, `prescription-email.service.ts` and `prescription-email-delivery.handler.ts` (the outbox handler that renders and sends, **built in 5.5d-2**); `share-link-token.ts`, `share-link-url.service.ts`, `prescription-share-link.service.ts` and `shared-prescription.service.ts` (**built in 5.5d-3**). The PDF and email routes are in the existing `encounter-prescription.controller.ts` beside the print route (built); the share-link routes are there too, and the public routes are in a new module `src/modules/public-prescriptions/` (`public-prescriptions.controller.ts`, `share-link-resolver.service.ts`) (built); the mail class `PrescriptionMail` is in `mail/mails/emails.ts` (built).
- `PrescriptionPrintService.buildPrescriptionPrintDocument` builds the print document without logging; `getPrescriptionPrintDocument` (the print route) adds its own read log on top (built).
- **Config:** `PRESCRIPTION_LINK_SECRET` (at least 32 bytes, required in production, 5.5d-3) in `env.validation.ts`, `.env.example`, `docs/environment.md`.
- **Docs:** `docs/prescription-sharing-integration.md` (the frontend guide for 5.5d: PDF and share sheet, email, links, the QR, the public page; its own guide since 2026-12-18, first written as parts C2 to C4 of `docs/prescriptions-integration.md`, which now point to it), `docs/error-codes.md` (`PRESCRIPTION_NOT_ISSUED`, `PATIENT_EMAIL_MISSING`), `docs/authorization.md` (the public routes), `docs/security-privacy.md` (§8), `docs/database.md` (the table, its grant), **ADR-0021** (server-side PDF, **written in 5.5d-1**; it amends decision P9 of `04-prescriptions.md`; 5.5d-3 adds the share links to it or a new ADR), `plan.md` §0 and §10, `later.md` L-37 → Done (all three milestones built); ADR-0022 (share links, 5.5d-3).
- **Seed:** `RX-000001` of Sunrise gets an active share link; the seed prints its URL.

## 13. Decisions (approved as recommended, 2026-12-17)

- **S1 — Share through the device's share sheet, not through each platform's API.** One PDF reaches Messenger, Viber, email and every other installed app. *Alternative:* Messenger and Viber APIs (§2 D, E): opt-in only, per-clinic setup, paid; deferred (`TODO-LATER L-46`).
- **S2 — Render the PDF on the server with a pure-JavaScript library (`pdfkit`, MIT)**; a text-extraction library as a dev dependency for tests. *Alternative:* headless Chromium (Playwright/Puppeteer) printing HTML: pixel-identical to the web print but a much larger image and slower; or the frontend makes the PDF (no email, no link PDF). Versions and licences checked when installing.
- **S3 — Only issued prescriptions are shared.** A draft is never a valid prescription (P14). *Alternative:* a watermarked draft PDF.
- **S4 — Render on every request, store nothing.** The snapshot never changes, so the PDF does not either. *Alternative:* store the PDF at signing (faster, but a second copy of health data to retain and protect).
- **S5 — No new permission: `encounters.read`**, as for printing (P11). *Alternative:* a `prescriptions.share` permission that receptionists could hold (§14 item 3).
- **S6 — Email may go to another address than the patient's**, recorded in the audit row. *Alternative:* the patient's address only (stricter; parents of child patients often use their own).
- **S7 — The outbox stores ids and the address, and the handler renders the PDF at delivery.** Keeps PDFs out of `nest_outbox.messages` and the dead-letter table. *Alternative:* store the PDF in the payload.
- **S8 — Link tokens are MACs over the link id with `PRESCRIPTION_LINK_SECRET`**, not random values stored hashed: the server can redraw the QR on every PDF while the link is active, and a database copy alone cannot open any link. Rotating the secret invalidates every link (documented). *Alternative:* random tokens stored hashed, as `user_tokens` (no secret to manage, but the QR exists only on the PDF made at creation).
- **S9 — An embedded open-licence font (Noto Sans, SIL OFL) and `qrcode` (MIT)** for the QR. *Alternative:* the PDF standard fonts (no download, but limited characters).
- **S10 — Links last 30 days and fail as `404` when expired, revoked or unknown.** *Alternative:* a clinic setting; `410 Gone` for expired (more helpful, but confirms that a link existed).
- **S11 — Public throttle: 30 requests per minute per IP**, on top of the global throttler. *Alternative:* the global limit only.
- **S12 — A public open is logged without the IP address.** *Alternative:* store the IP (more forensic value, more personal data to keep).
- **S13 — One active link per prescription.** Revoke and create to change it. *Alternative:* several links (one per recipient), each revocable.
- **S14 — The public page is part of the web app (`/rx/:token`)**, which calls the public API. *Alternative:* the link serves the PDF directly from the API (no web page, no "verified" banner).

## 14. Questions for the clinic, a pharmacist and the privacy officer

1. **Electronic prescriptions at pharmacies:** do pharmacies accept a PDF on a phone or a printout of it, and does a verification QR help? (Extends question 5 of `04-prescriptions.md` §16.) **(to confirm)**
2. **Validity:** how long is a prescription valid (sets the 30-day link default, S10)?
3. **Who sends:** should receptionists be able to share and email prescriptions (S5)?
4. **Consent:** must the patient agree before their prescription is sent by chat or email, and should that agreement be recorded? (Data Privacy Act; NPC guidance) **(to confirm)**
5. **Recipients:** may a prescription be emailed to someone other than the patient (S6)?

## 15. As Built

### 5.5d-1 The PDF (2026-12-17)

**Built:** `GET /encounters/:encounterId/prescription/pdf` (`encounters.read`): `application/pdf`, `Content-Disposition: attachment; filename="RX-000001.pdf"`, `Cache-Control: no-store` (the existing `/encounters` rule), refused for a draft (`409 PRESCRIPTION_NOT_ISSUED`, new code), a voided consultation (`409 CONFLICT`), no prescription (`404`); logged fail-closed as `encounter.prescription_pdf_downloaded`. The renderer `renderPrescriptionPdf` (pure, refuses a draft or a specimen); `PrescriptionPdfService`; Noto Sans Regular and Bold with their licence; `pdfkit` 0.21.0 (dependency), `@types/pdfkit` and `pdfjs-dist` 6.5.438 (dev dependencies; `pdfjs-dist` brings `@napi-rs/canvas` as an optional dependency); `test/support/pdf-reader.ts`; `docs/openapi.json` 105 → 106 operations (additions only: the route and the new code in the error-code list); ADR-0021; the docs of §12 for this milestone.

**Different from the plan, and why:**

1. **The e2e tests are a block in `test/prescriptions.e2e-spec.ts`**, not a new `test/prescription-pdf.e2e-spec.ts`: that file already seeds the clinics, licensed doctors with stored signatures, templates and schedules the tests need; a new file would have copied about 150 lines of setup.
2. **The route sits in the existing `encounter-prescription.controller.ts`**, beside the print route, instead of a new sharing controller: a controller for one route. The signed-in routes of 5.5d-2 and 5.5d-3 went there too; the public routes of 5.5d-3 have their own module and controller.
3. **The print service was split:** `buildPrescriptionPrintDocument` (no log) and `getPrescriptionPrintDocument` (log on top), so the PDF logs its own action instead of `encounter.prescription_printed`.
4. **`test/openapi-contract.e2e-spec.ts` was widened:** it required an `application/json` schema on every 2xx answer. It now requires a schema for every media type of a 2xx answer, and accepts a non-JSON media type only from an explicit list (`application/pdf`).

**Verified (2026-12-17):** the renderer's 13 unit tests and the 6 new e2e tests were written first and failed for the expected reasons (the module and the route missing); now `npm run lint`, `format:check`, `typecheck` and `build` are clean; 733 unit and architecture tests green; the e2e suite with every test green except `me-profile.e2e-spec.ts` "a used, expired, unknown or other-type token is TOKEN_INVALID", the failure that predates 5.4 (it also fails with this change stashed). The build copies the fonts to `dist`; a PDF downloaded from the built API for a four-item prescription was 22 KB and rendered on one half-letter page.

**Not verified:** sharing the PDF from a real phone (the frontend has no share button yet) and which apps accept it (Messenger on iOS especially); the Docker image with the fonts (`docker compose build` not run); `npm run db:seed:dev` (the seed is unchanged).

### 5.5d-2 Email to the patient (2026-12-17)

**Built:** `POST /encounters/:encounterId/prescription/email` (`encounters.read`, `@IdempotentRoute()`, `202 { data: { queuedAt, to } }`) as in §6.2; `EmailPrescriptionDto`; `PrescriptionEmailService` (checks, then one tenant transaction: the outbox row `mail.prescription` and the audit row `encounter.prescription_emailed`); `PrescriptionEmailDeliveryHandler` (outbox consumer `mail-prescription`: runs in the message's clinic, builds the issued print document, renders the PDF, sends `PrescriptionMail` with the attachment, the outbox message id as idempotency key, a permanent mail error dead-letters); `PrescriptionMail` in `mail/mails/emails.ts`; the `prescription` kind in `MailPayloads`; the error code `PATIENT_EMAIL_MISSING` (422); `@UserThrottle({ limit, windowMs })` for `UserThrottleGuard`; `docs/openapi.json` (the route, its DTOs and the new code; additions only).

**Different from the plan, and why:**

1. **`Idempotency-Key` is optional**, not required: every idempotent route shares `@IdempotentRoute()` with an optional key, and a required one needs a new `400 IDEMPOTENCY_KEY_REQUIRED` code in the catalog and the error mapper. Without a key a retry sends a second email. The integration guide tells the frontend to always send one.
2. **The audit row records whose address, not the address** (`changedFields: ['patientEmail']` or `['otherEmail']`, plus `'message'`): audit rows hold field names only and have no column for values (`AuditEntry`, ADR-0017). Recording the address itself is `TODO-LATER L-48`.
3. **The delivery handler lives in the encounters module** (`sharing/prescription-email-delivery.handler.ts`), not in `MailOutboxHandler`: it needs the print service and the PDF renderer, and the mail module must not depend on the encounters module. `EncountersModule` imports `MailModule` for `MailQueue`.
4. **Reply-To is the clinic's email as issued** (the snapshot's `clinicContactEmail`), so the email matches the attached PDF; a clinic email set after issuing is not used.
5. **A prescription that is no longer issued when the email is delivered is not sent**: the handler drops the message with a warning. Only a draft can be voided (`assertVoidAllowed`), so this cannot happen today; it is a safeguard (corrected 2026-12-17 in 5.5d-3, which first stated it as a voided consultation).
6. **The throttle is the existing `UserThrottleGuard` with a per-route limit** (`@UserThrottle`, default still 5 per 15 minutes) instead of a new guard.
7. **Shared helpers moved to their own files, now that each has a second user:** `formatPrintDate` (`sharing/print-date.ts`, used by the PDF and the email) and the `NormalizeEmail` DTO decorator (`common/validation/email.decorator.ts`, used by the patient DTO and the email DTO).

**Verified (2026-12-17):** the 10 new e2e tests (a "email to the patient (5.5d-2)" block in `test/prescriptions.e2e-spec.ts`) and 2 unit tests of the guard (`user-throttle.guard.spec.ts`) were written first and failed for the expected reasons (the route and `UserThrottle` missing); now they pass, with 736 unit and architecture tests; `npm run lint`, `format:check` and `typecheck` clean; the route is in the isolation and authorization matrices; `docs/openapi.json` regenerated (`openapi:export` builds first: clean) and its drift test green; the whole e2e suite 1644 of 1645 green, the one failure being `me-profile.e2e-spec.ts` "a used, expired, unknown or other-type token is TOKEN_INVALID", which predates 5.4.

**Not verified:** delivery through a real SMTP server and how mail clients show the clinic name with the platform address (tests use the in-memory transport); spam scoring of a PDF attachment from a no-reply address.

### 5.5d-3 Share links and the verification QR (2026-12-17)

**Built:** migration `20261217000000_prescription_share_links` (the table of §5, checks `expires_at > created_at` and revoked time and member together, the partial unique index `prescription_share_links_one_active`, the column grant); `PrescriptionShareLink` in `TENANT_OWNED_MODELS` and the tenant client; `PRESCRIPTION_LINK_SECRET`; the three signed-in routes and the two public routes of §6.3; the token (`share-link-token.ts`, HMAC-SHA256 truncated to 128 bits, constant-time compare, canonical base64url only); the QR on the PDF (`qrcode` 1.5.4, MIT, with `@types/qrcode`) and `verificationUrl` on the print document; the token masked in the access log and the paths ignored by Observe; `/api/v1/public/prescriptions/` answers `no-store`; the seed gives Sunrise's `RX-000001` a link and `npm run db:seed:dev` prints it; ADR-0022; `docs/openapi.json` (five routes, the new DTOs, `verificationUrl` added to the print document).

**Different from the plan, and why:**

1. **The public routes are a new module, `public-prescriptions`**, the only one besides the existing list allowed the unscoped client (`test/architecture/prisma-access.spec.ts`), for one lookup: which clinic a link belongs to and whether it opens. The rest runs on the tenant client in that clinic. The plan did not say how a request without a clinic would reach tenant data.
2. **`PRESCRIPTION_LINK_SECRET` is required only in production**, as planned; outside production a value derived from `JWT_ACCESS_SECRET` (HMAC with a fixed label) is used so that local `.env` files need nothing new.
3. **An expired link is revoked by the next create** (by the creating member): the partial unique index covers every link not revoked, and an index cannot compare with the current time.
4. **The public answer nests the print document** as `prescription` (`{ status, expiresAt, prescription }`) instead of merging the fields into it.
5. **The public PDF is logged as `encounter.prescription_pdf_downloaded`** (as §9's table says) through the existing PDF service, with no actor; the public JSON as `prescription.share_link_opened`.
6. **The QR caption is "Scan to verify" and the host**, not a short form of the URL: any visible part of the token would only help someone copy it.
7. **Only a draft can be voided**, so "a voided consultation's link" cannot happen; the shared-prescription service still answers `404` for a prescription that is not issued, as a safeguard. The test of a voided draft checks that it gets no link (`409 CONFLICT`). The same correction was made to the 5.5d-2 notes above.
8. **The e2e tests are a block in `test/prescriptions.e2e-spec.ts`**, as in 5.5d-1 and 5.5d-2; the schema tests are in `test/clinical-schema.e2e-spec.ts`; the log-hygiene test captures the real log output; trace hygiene is a unit test of the Observe options (Observe is off in tests).
9. **`UNIQUE_VIOLATION_SQLSTATE` is now exported from `common/errors/postgres-error.ts`** for the share-link service; the three older private copies were left as they are.

**Verified (2026-12-17):** written first and run red for the expected reasons (the table, the token module, the routes and the config missing): the token unit tests (5), the env and Observe option tests, the QR and `verificationUrl` unit tests, the schema tests (3, `clinical-schema.e2e-spec.ts`), the share-link e2e block (15 tests), the seed test and the route registry. Now: `npm run lint`, `format:check` and `typecheck` clean; the build clean (`openapi:export` builds first); 746 unit and architecture tests green; `docs/openapi.json` regenerated (the one removed line is the old end of the print document's `required` list, which now also names `verificationUrl`) and its drift test green; `prisma migrate diff` against the migrated test database empty; the whole e2e suite 1679 of 1681 green. The two failures: `me-profile.e2e-spec.ts` "a used, expired, unknown or other-type token is TOKEN_INVALID" (predates 5.4), and `services.e2e-spec.ts` "is audited with the sent field names only", which passed twice alone and touches nothing of this change (intermittent). In an earlier run of `prescriptions.e2e-spec.ts`, "a prescription saved while the doctor signs is either issued with the record or refused" failed once; it passed three times alone and in the next two runs of the file (a concurrency test; the cause was not found).

**Not verified:** the web app's `/rx/:token` page (not built); scanning the QR from a printed page with a phone camera; Observe's ignore rule against a live collector (unit-tested only); the Docker image.

