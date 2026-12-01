# ADR-0018: Doctors' signatures are stored as images in PostgreSQL, versioned, and only their owner sees or stores them

Status: **Accepted** (2026-12-01, plans/04-prescriptions P1-P3, P8, P12, P14; built in sub-phase 5.5c, [plans/04-prescriptions.md](../../plans/04-prescriptions.md) §4, §5.1, §7.1, §8).

## Context

A doctor's signature is placed automatically on the prescriptions they sign, and the doctor must be able to change it. An image of a signature is the most forgeable thing the system stores: anyone who can read it, or place a new one, can make a prescription look signed. Issued prescriptions must keep printing with the signature they were issued with, whatever happens to the doctor's signature later. The project has no object storage and no image library.

## Decision

- **Where:** `practitioner_signatures`, a tenant-owned table, one row per stored image (`bytea`, at most 200 KB), per practitioner profile (so a doctor at two clinics stores one in each). PNG only, recognised by its magic bytes and sized from its `IHDR` chunk; no other part of the file is parsed and the bytes are stored as sent (no image library). The image is omitted from every query unless code selects it (Prisma global `omit`).
- **Versioned, never changed:** storing a new signature retires the active row and inserts a new one in one transaction; removing one retires it. At most one active row per profile (a partial unique index). The runtime role has no `UPDATE` (except on `retired_at` and `retired_by_membership_id`, a column grant), `DELETE` or `TRUNCATE` on the table, so an image cannot be changed or removed by any statement the application can run. An issued prescription keeps `signature_id`, a composite foreign key to the row it was issued with.
- **Who:** only the doctor reads (`GET`) or stores (`PUT`) their own signature, with `encounters.sign`; storing needs their password again and is limited to five attempts per user every 15 minutes. Anyone else, managers included, gets `403 NOT_PROFILE_OWNER`. A holder of `practitioners.manage` may remove one (a doctor leaves, a device is lost), never see or store it.
- **Where it appears:** inline as a data URL (the API's bearer tokens cannot be sent by an `<img>`), only in the owner's `GET` and in the print document of a **signed** prescription issued with it (readable by `encounters.read`). Never on a draft or a template preview, never in a list, an audit row (field names only: `signature`), a log line, an error body or an idempotency record. `/practitioners*` answers `Cache-Control: no-store`.
- **When it is required:** signing a consultation with a prescription takes the active signature when the doctor's template places one (`embed_signature`, the default) and is refused with `422 SIGNATURE_MISSING` when none is stored; a template set to a hand signature prints a line instead.

## Alternatives considered

- Object storage (`@nestjs/storage` with S3): needed later for attachments; for a few small images per doctor it adds a bucket, credentials and a second place to secure and back up. Signatures can move there with attachments.
- Re-encoding the upload with `sharp` to strip metadata: a native dependency; deferred while uploads are PNGs from the doctor's own canvas or file.
- A signature per user across clinics: one upload instead of one per clinic, but data would cross the tenant boundary.
- Letting clinic admins upload signatures for doctors: easier onboarding, but a direct forgery path.
- A PKI digital signature: proves who signed, which an image does not; out of scope (`TODO-LATER L-40`).

## Consequences

- A stored image shows who issued a prescription; it does not prove it. Pharmacies verify by the prescription number and the clinic's phone. Whether an embedded image is accepted is an open question for clinicians and pharmacists (plans/04-prescriptions §16 item 5).
- Old signatures accumulate (never deleted); at a few rows of at most 200 KB per doctor, that is negligible.
- A doctor who removes their signature cannot sign prescriptions placed with it until they store a new one or switch their template to a hand signature.
