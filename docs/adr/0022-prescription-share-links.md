# ADR-0022: Issued prescriptions are shared by expiring, revocable links whose tokens are MACs of the link id

Status: **Accepted** (2026-12-17, plans/04-prescription-sharing S8, S10–S14; built in sub-phase 5.5d-3, [plans/04-prescription-sharing.md](../../plans/04-prescription-sharing.md) §5, §6.3, §8). Builds on [ADR-0021](0021-server-side-prescription-pdf.md) (the server-side PDF).

## Context

The share sheet of ADR-0021 needs a browser that shares files, and some apps may not accept a PDF from it. A link travels as plain text in any chat or SMS, on any phone. A pharmacy also needs a way to check that a paper or a PDF is the prescription the clinic issued, not an edited copy. A link that opens a prescription without signing in is a bearer secret: whoever holds it sees what is on the paper.

## Decision

- **One link per issued prescription**, at most one not revoked (`prescription_share_links`, a partial unique index). `POST /encounters/:encounterId/prescription/share-link` answers the active link or makes one; `GET` reads it; `DELETE` revokes it. Same permission as printing (`encounters.read`). A link lasts **30 days**. An expired link that was never revoked is revoked by whoever makes the next one, so the index holds.
- **The URL token is the link id and a 128-bit HMAC-SHA256 of it** with `PRESCRIPTION_LINK_SECRET` (43 base64url characters), compared in constant time. Nothing stored is enough to rebuild a URL, and the server can draw the same URL again, so **the PDF and the print document carry a "scan to verify" QR while the link is active**. Rotating the secret ends every link.
- **The public routes** `GET /public/prescriptions/:token` (the print document, `status: valid`, `expiresAt`) and `…/:token/pdf` are `@Public()`. Every refusal (unknown, malformed, forged, expired, revoked, a clinic that is not active, a prescription that is not issued) is the **same `404 NOT_FOUND`**, so a caller learns nothing about which links exist. 30 requests per minute per IP. `Cache-Control: no-store`, `X-Robots-Tag: noindex`, `Referrer-Policy: no-referrer`.
- **Finding the clinic:** a public request has no clinic yet, so a small `public-prescriptions` module uses the unscoped client for one lookup only (which clinic the link belongs to, and whether it opens). Everything after it runs on the tenant client in that clinic, in a fresh request context that carries no user and no IP.
- **The token is never written down by the API:** the access log masks it (`/public/prescriptions/[token]`), and Observe does not trace these paths. Each open writes `prescription.share_link_opened` and each public PDF `encounter.prescription_pdf_downloaded`, with no actor and **no IP address** (S12).
- **The runtime role may only revoke a link** (column grant on `revoked_at`, `revoked_by_membership_id`): it cannot extend a link, point it at another prescription or delete it, so a revoked URL never opens again.

## Alternatives considered

- Random tokens stored hashed, like `user_tokens`: no secret to manage, but the server could not draw the QR again after creating the link.
- Several links per prescription (one per recipient), each revocable: finer control, more to explain on the screen; one link is enough for the first clinics.
- `410 Gone` for an expired link: more helpful, but confirms that a link existed.
- Storing the IP of each open: more forensic value, more personal data to keep.
- Serving the PDF straight from the link with no page: no "verified by the clinic" banner for a pharmacy.

## Consequences

- `PRESCRIPTION_LINK_SECRET` (at least 32 characters) is required in production. Outside production a value derived from `JWT_ACCESS_SECRET` is used, so local setups need nothing new.
- A link is only as private as the chat it was sent in. Revoking is the remedy, and it takes effect on the next request.
- The QR shows that a prescription was issued; it is not a digital signature (`TODO-LATER L-40`).
- Public opens are not traced in Observe; problems there are visible only in the access log (without the token) and the audit rows.
