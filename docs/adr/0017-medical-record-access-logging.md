# ADR-0017: Every read of a medical record is logged, and a read that cannot be logged fails

Status: **Accepted** (2026-11-29, plans/04 D9; built in sub-phase 5.4, [plans/04-encounters.md](../../plans/04-encounters.md) §8, §9).

## Context

Medical records are sensitive personal information (RA 10173). A clinic must be able to answer "who opened this patient's record, and when", including reads by staff who are allowed to read. Writes were already audited in the same transaction; reads were not.

## Decision

- `GET /encounters/:encounterId` writes `encounter.viewed` (entity `encounter`) and `GET /patients/:patientId/encounters` writes `patient.history_viewed` (entity `patient`) to `audit_logs`, one row per request, with the reader's user and membership, the request id and the IP. No field names or values are recorded.
- The row is written **after** the read succeeds, outside any transaction (a read has none), **synchronously**. If the insert fails, the request fails with `500` and the record is not returned: no record is ever shown unlogged.
- A request that finds nothing (`404`) or is refused (`403`) writes no read row.
- **Not logged:** `GET /encounters` (the summary list: patient, practitioner, status and time, no clinical text, plans/04-encounters E8), the answers to writes (the write row already names the actor), patient searches and demographic reads (no clinical data; volume).

## Alternatives considered

- Asynchronous logging (an outbox or a queue): faster, but a record could be read and the log lost.
- Logging every row of a history page: more rows, no more information than the request.

## Consequences

- One extra insert per record read. `audit_logs` is indexed on `(tenant_id, occurred_at)`.
- An audit-log outage makes medical records unreadable; that is the intended failure mode (tested by revoking the runtime role's `INSERT` on `audit_logs` in `test/encounters.e2e-spec.ts`).
- The audit-log read API for clinic admins is Phase 6.
