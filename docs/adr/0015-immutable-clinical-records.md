# ADR-0015: Signed clinical records are immutable, enforced by the service and the database

Status: **Accepted** (2026-11-29, plans/04 D3; built in sub-phase 5.4, [plans/04-encounters.md](../../plans/04-encounters.md)).

## Context

A signed consultation is a medical record. Philippine practice, and any later dispute, expects it never to change after the doctor signs: a correction is added beside it, dated and attributed. The service can refuse such writes, but one bug in a later service, a script or a hand-written statement would then be enough to alter a signed record without trace.

## Decision

Two layers, each sufficient on its own:

1. **Service rule.** Every write to an encounter or its vital signs and diagnoses starts by taking the encounter's row lock while it is still a `draft` (`lockDraftEncounter`); otherwise it answers `409 RECORD_FINALIZED`. Signing and voiding check the version first and answer `409 CONFLICT` from the wrong status.
2. **Database backstop.** Triggers in migration `20261129000000_encounters`:
   - `encounter_frozen_after_draft()` (before update or delete on `encounters`) raises unless the old status is `draft`, so signing and voiding are the last change an encounter gets.
   - `encounter_must_be_draft()` (before insert, update or delete on `vital_signs` and `diagnoses`) raises when the encounter exists and is not a draft, and takes a share lock on it so a child write waits for a signature in progress. A missing encounter is left to the foreign key.
   - `encounter_must_be_finalized()` (before insert on `encounter_amendments`) raises unless the encounter is signed.
   - Grants: the runtime role has no `DELETE` on `encounters` and no `UPDATE` or `DELETE` on `encounter_amendments`.

Each trigger raises SQLSTATE `P0001` **with the API error code in its `HINT`** (`RECORD_FINALIZED`, `CONFLICT`). `getPostgresErrorHint` reads it from the shape Prisma 7 and the pg adapter use (`meta.driverAdapterError.cause.hint`; confirmed for a typed call inside `$transaction` on 2026-11-29), and `rethrowEncounterWriteError` turns it into the domain error, so the code is never guessed from message text.

Signing therefore writes everything it adds (the appointment completion now, the prescriber snapshot in 5.5) **before** it changes the encounter's status, in one transaction.

## Consequences

- A signed record cannot be changed by the API, a future bug, or any SQL the application role can run (tested as that role in `test/clinical-schema.e2e-spec.ts`). The owner role (migrations) can still change it; that is deliberate and auditable through migration review.
- Corrections are amendments; un-signing and un-voiding are never offered.
- These are the project's first triggers. Prisma does not model them; `prisma migrate diff` stays empty. 5.5 attaches `encounter_must_be_draft()` to its prescription tables.
- `TRUNCATE` bypasses row triggers; the runtime role holds no `TRUNCATE` privilege.
