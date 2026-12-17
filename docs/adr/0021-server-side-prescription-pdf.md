# ADR-0021: Issued prescriptions are rendered to PDF on the server, and shared through the device's share sheet

Status: **Accepted** (2026-12-17, plans/04-prescription-sharing S1–S4, S9; built in sub-phase 5.5d-1, [plans/04-prescription-sharing.md](../../plans/04-prescription-sharing.md) §6.1, §7). Amends decision P9 of [plans/04-prescriptions.md](../../plans/04-prescriptions.md) ("no PDF library on the server"), which stays true for printing.

## Context

Clinics want to hand a prescription to the patient without paper, through what the patient uses: Messenger, Viber, email and other apps. Until 5.5d the API returned only a print document (data) that the web app lays out and prints (P9). A web page cannot be sent as a file, and an email from the clinic needs an attachment the server can build.

Messenger's Send API can only answer a person who first messaged the clinic's Facebook Page (mostly within 24 hours), and a Viber bot can only message users who subscribed to it: neither can deliver a prescription to a patient who has not opted in, and each needs per-clinic setup.

## Decision

- **The server renders an issued prescription to PDF** (`GET /encounters/:encounterId/prescription/pdf`, `encounters.read`), from the same print document the web app prints, in the same order, on the template's paper size, with the stored signature when the prescription was issued with one.
- **Only issued prescriptions:** a draft is refused (`409 PRESCRIPTION_NOT_ISSUED`); a PDF travels without the screen that says "draft".
- **Rendered on every request, never stored:** the snapshot never changes, so neither does the PDF. Every download is a logged, fail-closed read of the medical record (`encounter.prescription_pdf_downloaded`, ADR-0017).
- **The library is `pdfkit`** (MIT, pure JavaScript), with **Noto Sans** (SIL Open Font License) embedded and subset, so Filipino names and dashes print. The fonts sit beside the renderer and the build copies them to `dist` (`nest-cli.json` assets).
- **Sharing happens on the user's device:** the web app hands the PDF to the Web Share API, whose share sheet lists every installed app. The server integrates with no messaging platform.

## Alternatives considered

- Headless Chromium (Playwright or Puppeteer) printing the web layout to PDF: identical to the browser print, but a far larger image, slower requests and a browser to patch.
- The web app makes the PDF: no server dependency, but the server could not attach it to an email (5.5d-2) or serve it behind a link (5.5d-3), and every client would need its own renderer.
- Storing the PDF at signing: faster downloads, but a second copy of health data to keep, back up and erase.
- Messenger and Viber APIs from the server: opt-in only and per clinic (`TODO-LATER L-46`).

## Consequences

- Two layouts exist for one document: the web app's print view and the PDF. Both follow the print document's fields and order; a change to the print document changes both. The web app may print the PDF instead to keep only one.
- The API image grows by about 1.3 MB of fonts; a PDF is about 20 KB.
- The share sheet's reach depends on the browser: Chrome and Edge on Android and Windows and Safari on iOS and macOS share files; desktop Firefox and Linux browsers download instead. Which apps accept a PDF from it is to be confirmed on real devices.
- What a user shares, and to whom, happens outside the system: the API knows only that the PDF was downloaded.
