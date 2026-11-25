# ADR-0016: Idempotency keys through `@nestjs/idempotency` with our own PostgreSQL store

Status: **Accepted** (2026-11-24, plans/04 D6, spike S3). Hardening left for later: `TODO-LATER L-28` (`later.md`).

## Context

A clinic front desk double-taps and phones drop. A repeated `POST /patients` or `POST /appointments` must not create a second patient or a second booking, and the same will be true of invoices and payments in Phase 6. The duplicate-patient check helps but does not cover appointments.

## Decision

Use `@nestjs/idempotency` 0.0.4 (MIT, no third-party dependencies, pinned exactly like the other 0.x Nest packages). A route opts in with `@IdempotentRoute()` (`src/common/decorators/idempotent-route.decorator.ts`); the `Idempotency-Key` header is **optional**, so clients that do not send it behave as before.

- **Store:** our own `PostgresIdempotencyStore` over the global `idempotency_keys` table (`src/modules/idempotency/`). Every state change is one statement that checks the owner and the expiry in its `WHERE`; time is the database's `now()`. The package's own store contract suite runs against it, including 16 callers racing for one key.
- **Scope:** `<clinicId>:<userId>`, read after the guards, so two callers never share a record. A user in two clinics has two separate key spaces.
- **Lifetime:** 24 hours for a finished record; a 60-second lock renewed while the request runs. The nightly cleanup deletes expired rows.
- **Only successes are remembered** (`storeIf: status < 300`). The package would otherwise store a failed request as Nest's generic exception for its status, so a replayed `LAST_OWNER` or `PATIENT_ARCHIVED` would come back as plain `CONFLICT` and the client would lose our error `code`. A request that failed created nothing, so running it again is safe and returns its real error.
- **Errors:** the package's rejections are mapped to catalog codes in `toApiError`: `IDEMPOTENCY_KEY_REUSED` (422, same key with a different request), `IDEMPOTENCY_KEY_IN_USE` (409 with `Retry-After`, first request still running), `IDEMPOTENCY_KEY_INVALID` (400). These are the package's names; the draft plan's `IDEMPOTENCY_IN_PROGRESS` became `IDEMPOTENCY_KEY_IN_USE`.

## Details learned in the spike and the build

- `owner` is an opaque fencing token, not necessarily a UUID: the column is `TEXT`.
- `response` is serialized JSON kept as `TEXT`: `jsonb` refuses the `\u0000` escape that a replayed body can legitimately contain.
- A key longer than a btree entry allows (about 2.7 kB) is stored as its SHA-256 digest. Real keys (a scope and at most 255 characters) are far shorter; this only keeps the store honest to the package contract.
- The in-memory default store refuses to start in production, so a missing store cannot silently weaken the guarantee.
- Time-based store tests shift the stored expiry timestamps instead of sleeping: the database clock cannot be moved, and sleeping is flaky on a machine that stalls for a second (seen on WSL2).

## Consequences

- Stored responses can contain patient data for up to 24 hours (the same data the database already holds). They are covered by the nightly cleanup. Encrypting them at rest with the package's `encryption.keys` is `TODO-LATER L-28`.
- The package is 0.x: pinned exactly, upgraded deliberately.
- Streaming or multipart routes are not suited to it; none exist.
