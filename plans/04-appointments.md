# Plan 04 · §6.4 — Appointments (sub-phase 5.3)

> **Parent:** [`04-core-clinic-apis.md`](04-core-clinic-apis.md) §6.4 (and §4.1, §7.3, §7.4, §7.8, §9, §10, §12.5, M5). The parent stays the source of truth for Phase 5; this plan details sub-phase 5.3 and settles what the parent leaves open.
> **Status:** **Implemented (2026-11-27).** A1–A12 approved the same day (§13); what was built and where it differs is in §15.
> **Closes:** milestone **M5** of the parent. It unblocks frontend Phase 7 (appointments part, frontend request D-13).

Statements marked **(verified)** were checked against the repository on 2026-11-27, before any work started. Everything else is a design decision. §2 describes the repository **before** the work.

---

## 1. Goal

Reception can run a day of appointments:

- book a patient with a doctor at a branch, or register a walk-in who has just arrived;
- move, cancel, check in or mark a no-show, without two receptionists overwriting each other;
- see a branch's day or week in the **branch's** time zone, and a patient's past and upcoming visits;
- never double-book a doctor, even when two people book the same slot at the same second. The database refuses it, not just the code.

A doctor's working hours (`GET /practitioners/:profileId/availability`, built in 5.2) stop counting booked time as free.

## 2. Baseline (verified): what already exists

| Piece | Where | Use here |
|---|---|---|
| Keys `appointments.read` and `appointments.manage`, granted to all five system roles | `src/modules/access-control/catalog.ts`, migration `clinical_permissions` (5.0) | Used as they are; no permission migration |
| `TenantPrismaService`, `TENANT_OWNED_MODELS` (11 models today) | `src/prisma/` | `Appointment` joins both |
| `updateWithVersion` (optimistic locking, `VERSION_CONFLICT`) | `src/common/versioning/update-with-version.ts` | Reschedule and every transition |
| `getBranchDayInterval({ date, timeZone })`: validates `YYYY-MM-DD`, returns local midnight to the next local midnight in UTC | `src/common/time/branch-day.ts` | Day and range queries |
| `@IdempotentRoute()` and `PostgresIdempotencyStore` (only successful answers are stored) | `src/common/decorators/`, `src/modules/idempotency/` | `POST /appointments` |
| `Clock` (injectable) and `TestClock` (`createTestApp({ clock })`) | `src/common/security/clock.ts`, `test/support/test-clock.ts` | "now" for walk-ins, no-shows and the past-booking rule; tests move time |
| `AuditService.recordAuditEntry(tx, entry)`, `changedFieldNames` | `src/modules/audit/` | `appointment.*` entries |
| Exclusion constraint pattern (`btree_gist` installed in 5.0) | migration `20261125000100_practitioners` (`practitioner_schedules_no_overlap`) | `appointments_no_overlap` |
| Patients: `archivedAt`, `version`; practitioner profiles: `isActive`, `UNIQUE(tenant_id, membership_id)`; branches: `isActive`, `timezone`; services: `isActive`, `defaultDurationMinutes` | `prisma/schema/*.prisma` | Booking rules (§7) |
| `getAvailability` returns the schedule alone; its comment, the controller text and the clinical guide say "booked appointments are not subtracted yet" | `src/modules/practitioners/schedules/practitioner-schedules.service.ts`, `practitioners.controller.ts`, `docs/clinical-integration.md` | Changed in this sub-phase (§5.4) |
| `Cache-Control: no-store` on `/auth/`, `/me`, `/patients`, `/directory` | `NO_STORE_PATH_PREFIXES`, `src/app.setup.ts` | Add `/appointments` (`/patients/:id/appointments` is already covered) |
| How exclusion violations arrive: typed Prisma calls give `P2039`; the SQLSTATE `23P01` is at `meta.driverAdapterError.cause.originalCode` and the constraint name is only in `cause.originalMessage` (spike S2, plans/04 §16). `toApiError` turns any unmapped Prisma code into `500 INTERNAL_ERROR` | `src/common/errors/to-api-error.ts` | `getPostgresErrorCode` (planned in plans/04 §11, not built) arrives here |
| `CONFLICT` (409) exists; `APPOINTMENT_OVERLAP`, `PATIENT_ARCHIVED`, `NOT_A_PRACTITIONER` do not | `src/common/errors/error-codes.ts` | §9 |

## 3. Scope

**In:** the `appointments` table with its exclusion constraint; the eight operations of §5; booking rules and the status state machine (§6, §7); audit; availability minus booked time; dev-seed appointments; `docs/openapi.json`; the appointments part of `docs/clinical-integration.md`; the docs and plan sync of §11.

**Out:**
- **Completing an appointment.** The status `completed` exists from this migration (enums are stable), but its only producer is signing the linked encounter in 5.4 (plans/04 §6.4, last row).
- Reminders (Phase 6), the waiting-room queue and TV display (frontend D-18 to D-23, plans/04 D14).
- Blocking whole days (leave, holidays), recurring appointments, undoing a transition: `TODO-LATER L-30`, `L-31`, `L-32` (A12).
- Patients booking for themselves (`TODO-LATER L-07`), branch-restricted staff (`TODO-LATER L-08`).
- Enforcing the weekly schedule at booking: schedules stay informational (plans/04 D5, applied in 5.2).

## 4. Data model

New schema file `prisma/schema/appointments.prisma`, model `Appointment` → table `appointments`, enums `AppointmentKind` (`appointment_kind`: `scheduled`, `walk_in`) and `AppointmentStatus` (`appointment_status`: `scheduled`, `checked_in`, `completed`, `cancelled`, `no_show`). Migration `<timestamp>_appointments`.

| Column | Type | Rule |
|---|---|---|
| `id`, `tenant_id` | uuid (v7), uuid | `UNIQUE(tenant_id, id)` (registry rule) |
| `branch_id` | uuid | Composite FK → `branches(tenant_id, id)` |
| `patient_id` | uuid | Composite FK → `patients(tenant_id, id)` |
| `practitioner_membership_id` | uuid | Composite FK → `tenant_memberships(tenant_id, id)` (plans/04 §4.1; A4). That the member has an active practitioner profile is a booking rule (§7). Encounters (5.4) use the same membership id for signing |
| `service_id` | uuid, nullable | Composite FK → `services(tenant_id, id)` |
| `kind` | `appointment_kind` | |
| `status` | `appointment_status` | Default `scheduled` |
| `starts_at`, `ends_at` | timestamptz(6) | Check `starts_at < ends_at` and `ends_at - starts_at <= interval '8 hours'` (A3). A walk-in's `starts_at` is its arrival time (A1) |
| `reason` | text, nullable | The visit's purpose, not symptoms (A11). Non-blank when present (check); at most 200 characters (DTO) |
| `checked_in_at` | timestamptz(6), nullable | Check: present whenever `status = 'checked_in'` |
| `cancelled_at`, `cancel_reason` | timestamptz(6), text, nullable | Check: both present exactly when `status = 'cancelled'`; reason non-blank, at most 500 characters (DTO) |
| `version` | int, default 1 | Check `version >= 1` |
| `created_by_membership_id`, `updated_by_membership_id` | uuid | Composite FKs → `tenant_memberships` (master plan §6.1) |
| `created_at`, `updated_at` | timestamptz(6) | |

Further checks: a walk-in is never `scheduled` (`kind = 'walk_in' → status <> 'scheduled'`).

Indexes: `(tenant_id, branch_id, starts_at)` (day and range lists), `(tenant_id, practitioner_membership_id, starts_at)` (availability, a doctor's day), `(tenant_id, patient_id, starts_at)` (a patient's visits).

Raw SQL in the migration (Prisma cannot express it):

```sql
-- No double booking (plans/04 §7.4). Back-to-back is allowed (half-open ranges);
-- walk-ins never take a slot; cancelling or a no-show frees the slot at once.
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_no_overlap"
  EXCLUDE USING gist (
    "tenant_id" WITH =,
    "practitioner_membership_id" WITH =,
    tstzrange("starts_at", "ends_at", '[)') WITH &&
  ) WHERE ("kind" = 'scheduled' AND "status" IN ('scheduled', 'checked_in'));
-- Appointments are cancelled, never deleted.
REVOKE DELETE ON "appointments" FROM doctayo_app;
```

A `completed` appointment leaves the constraint. That only matters for past time, and it lets a doctor who finished early take another patient in what is left of the slot.

## 5. Endpoints

All tenant-scoped under `/api/v1`, envelopes `{ data }` / `{ data, meta }`. An unknown id and another clinic's id both answer `404 NOT_FOUND`. "(idem)" honours `Idempotency-Key`.

### 5.1 Reads (`appointments.read`)

| Method and path | Behaviour |
|---|---|
| `GET /appointments?branchId=&date=` | `branchId` required (it gives the time zone). `date` (`YYYY-MM-DD`) is a day in the branch's zone; when `date`, `from` and `to` are all absent, it is today in that zone. |
| `GET /appointments?branchId=&from=&to=` | A range of whole days, `from` and `to` inclusive, at most **31 days**. `date` together with `from`/`to` is `400 VALIDATION_FAILED`. |
| (both) optional filters | `practitionerMembershipId`; `status` as a comma-separated list (`scheduled,checked_in`). Ordered by `startsAt`, then `id`. A walk-in's `startsAt` is its arrival, so walk-ins sit in arrival order among the booked ones. Paginated (A8): `page`, `pageSize` ≤ 100. |
| `GET /appointments/:appointmentId` | One appointment, in any status. |
| `GET /patients/:patientId/appointments?status=&page=&pageSize=` | The patient's appointments at every branch, newest `startsAt` first. Works for an archived patient. Unknown patient → `404`. |

An appointment is included in a day when its `startsAt` falls in that day (`startsAt ≥ local midnight` and `< next local midnight`).

### 5.2 Writes (`appointments.manage`)

| Method and path | Behaviour |
|---|---|
| `POST /appointments` (idem) | **Scheduled:** `{ kind: 'scheduled', branchId, patientId, practitionerMembershipId, serviceId?, startsAt, endsAt, reason? }` → `201`, status `scheduled`. **Walk-in:** `{ kind: 'walk_in', branchId, patientId, practitionerMembershipId, serviceId?, reason? }`; sending `startsAt` or `endsAt` is `400`. It is created `checked_in`, with `startsAt = checkedInAt = now` and `endsAt` estimated (A1). |
| `PATCH /appointments/:appointmentId` | Reschedule while `scheduled`, scheduled kind only: any of `startsAt`, `endsAt`, `practitionerMembershipId`, `serviceId` (`null` clears), `reason` (`null` clears), plus `version` (required). The patient, branch and kind cannot change: cancel and book again. A patch that changes nothing writes no audit row but still answers `409 VERSION_CONFLICT` for a stale version (as for patients). |
| `POST /appointments/:appointmentId/check-in` | `{ version }`. `scheduled` → `checked_in`, sets `checkedInAt`. Only on the appointment's own day in the branch's zone (A5). |
| `POST /appointments/:appointmentId/cancel` | `{ reason, version }`. From `scheduled` or `checked_in`. Sets `cancelledAt` and `cancelReason`; the slot is free at once. |
| `POST /appointments/:appointmentId/no-show` | `{ version }`. From `scheduled`, only once `startsAt` has passed. |

Every transition takes `version` (A7). The answer to each write is the whole appointment with its new `version`.

### 5.3 Response

```
{ id, kind, status, branchId,
  patient: { id, patientNumber, firstName, lastName },
  practitioner: { membershipId, profileId, displayName },
  service: { id, name } | null,
  startsAt, endsAt, reason, checkedInAt, cancelledAt, cancelReason,
  version, createdAt, updatedAt }
```

Instants are ISO 8601 UTC. The embedded patient carries only what a day list shows: no phone, no birth date, no notes (data minimisation). For more, the screen calls `GET /patients/:patientId`. The ids of the staff who created or changed the appointment are not returned (as for patients).

### 5.4 Availability (`GET /practitioners/:profileId/availability`, built in 5.2)

The free intervals become the schedule **minus** that practitioner's appointments that hold a slot (scheduled kind, status `scheduled` or `checked_in`: exactly the set the exclusion constraint covers), at any branch, that overlap the date (A10). Walk-ins are not subtracted. It stays informational (D5). The operation text, the service comment and the guide drop "not subtracted yet".

### 5.5 Mass assignment, caching, idempotency

- Bodies cannot set `status`, `tenantId`, `checkedInAt`, `cancelledAt`, `version` (except as the expected version), or `createdByMembershipId`. `forbidNonWhitelisted` refuses them, and the tests prove it.
- `/appointments` joins `NO_STORE_PATH_PREFIXES`.
- Only `POST /appointments` carries `@IdempotentRoute()`. Transitions are protected by `version`: a repeated check-in gets `409 VERSION_CONFLICT` or `409 CONFLICT`, never a second state change.

## 6. Status state machine (`appointment.policy.ts`, pure)

| From | To | How | Otherwise |
|---|---|---|---|
| `scheduled` | `checked_in` | check-in, on the appointment's day | `409 CONFLICT` |
| `scheduled` | `cancelled` | cancel | |
| `scheduled` | `no_show` | no-show, once `now ≥ startsAt` | `409 CONFLICT` |
| `scheduled` | `scheduled` | reschedule (scheduled kind only) | |
| `checked_in` | `cancelled` | cancel | |
| `checked_in` | `completed` | signing the linked encounter (5.4) | |
| `completed`, `cancelled`, `no_show` | — | final | `409 CONFLICT` |

The policy is a set of pure functions (`assertTransitionAllowed`, `assertReschedulable`), unit-tested row by row, called by the services after they load the appointment. The service checks the version first and the policy second, so a stale caller always gets `VERSION_CONFLICT` and reloads before being told the action is impossible.

## 7. Booking rules

Checked by the booking and rescheduling services inside the write transaction, in this order (the first failure answers):

| Rule | Answer |
|---|---|
| Branch, patient, practitioner (by membership) or service unknown or in another clinic | `404 NOT_FOUND` |
| Branch inactive | `400 VALIDATION_FAILED` on `branchId` (`INVALID_VALUE`) |
| Service inactive | `400 VALIDATION_FAILED` on `serviceId` (`INVALID_VALUE`) |
| Practitioner profile inactive, or its membership not `active` | `422 NOT_A_PRACTITIONER` |
| Patient archived | `409 PATIENT_ARCHIVED` |
| Times (scheduled kind): not whole minutes, no zone offset, `endsAt ≤ startsAt`, longer than 8 hours, `endsAt ≤ now`, or `startsAt` more than 366 days ahead (A3) | `400 VALIDATION_FAILED` on the field |
| Overlap with another slot-holding appointment of the same practitioner | `409 APPOINTMENT_OVERLAP` (from the constraint, §8) |

**Rescheduling** re-checks the practitioner always (a doctor deactivated since the booking cannot be given new times) and the service and time rules only for the fields it changes (an old appointment keeps a since-deactivated service). Archiving a patient or deactivating a practitioner does **not** touch existing appointments. Reception sees them in the day list and cancels them if needed (A9).

Practitioners are booked regardless of their weekly schedule (D5). A patient may hold overlapping appointments with different practitioners (plans/04 §7.4).

## 8. Mechanics

- **Overlap mapping.** A new `getPostgresErrorCode(error): string | undefined` in `src/common/errors/postgres-error.ts` reads the SQLSTATE from every shape found in spike S2 (`P2039`/`P2010` with `meta.driverAdapterError.cause.originalCode`, a raw `DriverAdapterError` with `cause.originalCode`). The booking code maps `23P01` together with the constraint name `appointments_no_overlap` to `APPOINTMENT_OVERLAP`; anything else is rethrown unchanged (still `500`). The violation aborts the interactive transaction, so the mapping wraps the whole `$transaction` call. Member administration's own SQLSTATE check (`member-admin.service.ts`) stays as it is (smallest change; two copies).
- **Concurrency.** Booking races are settled by the constraint alone (read committed is enough). Reschedule and transitions use `updateWithVersion`. A reschedule that collides with a booking gets `APPOINTMENT_OVERLAP` like a booking.
- **Times.** `startsAt`/`endsAt` are ISO 8601 with `Z` or an offset. A time without a zone is refused, because "09:00" means nothing without a zone. They are stored as instants. The day of an appointment (check-in rule, day lists) is computed in `branch.timezone ?? tenant.timezone` with `getBranchDayInterval`.
- **Range.** A small pure function in `queries/` turns `{ date } | { from, to }` and a zone into one UTC interval (`from`'s midnight to the midnight after `to`), validating `to ≥ from` and the 31-day limit. Unit-tested, including a daylight-saving zone.
- **Walk-in estimate (A1).** `endsAt = startsAt + (service.defaultDurationMinutes ?? 30)`, the 30 being the default service's length. It is never in the constraint and is shown as an estimate.

## 9. Audit and error codes

Same transaction as the write; field names only, never values.

| Action | Entity | `changedFields` |
|---|---|---|
| `appointment.booked` | `appointment` | Fields the caller sent (a walk-in records `kind` among them) |
| `appointment.rescheduled` | `appointment` | Fields whose value changed |
| `appointment.checked_in` | `appointment` | `status`, `checkedInAt` |
| `appointment.cancelled` | `appointment` | `status`, `cancelledAt`, `cancelReason` |
| `appointment.no_show` | `appointment` | `status` |

`appointment.completed` is written by 5.4. Reads are not logged (appointments are not medical records, plans/04 §9).

**New codes** (in `error-codes.ts`, `docs/error-codes.md`, the OpenAPI error enum):

| Code | Status | When |
|---|---|---|
| `APPOINTMENT_OVERLAP` | 409 | The practitioner already has an appointment that overlaps |
| `PATIENT_ARCHIVED` | 409 | Booking (or rescheduling) for an archived patient; 5.4 reuses it for encounters |
| `NOT_A_PRACTITIONER` | 422 | The chosen member has no active practitioner profile or is not an active member |

Also used: `VALIDATION_FAILED`, `NOT_FOUND`, `CONFLICT`, `VERSION_CONFLICT`, the idempotency codes, `TENANT_MISMATCH` and the guard codes.

## 10. Code layout

More than eight source files, so subfolders by concern (CLAUDE.md). This refines plans/04 §11, which put the policy at the module root: the root holds only the module, controllers and `dto/`.

```
src/modules/appointments/
  appointments.module.ts
  appointments.controller.ts             list, get, book, reschedule, check-in, cancel, no-show
  patient-appointments.controller.ts     GET /patients/:patientId/appointments
  dto/appointment.dto.ts                 params, queries, bodies, AppointmentResponse, envelopes, toAppointmentResponse
  booking/
    appointment-booking.service.ts       bookAppointment (scheduled and walk-in)
    appointment-rescheduling.service.ts  rescheduleAppointment
    appointment-overlap.ts               rethrowOverlapAsDomainError (+ spec)
  lifecycle/
    appointment-transitions.service.ts   checkInAppointment, cancelAppointment, markAppointmentNoShow
    appointment.policy.ts                state machine and booking-time rules (+ spec)
  queries/
    appointment-queries.service.ts       listBranchAppointments, getAppointment, listPatientAppointments
    appointment-date-range.ts            date or range -> UTC interval, 31-day limit (+ spec)
src/common/errors/postgres-error.ts      getPostgresErrorCode (+ spec)
```

Also: `Appointment` in `src/prisma/tenant-owned-models.ts` and `TenantPrismaService`. `AppointmentsModule` goes into `src/app.module.ts`, and the module stays on the tenant client (`prisma-access.spec.ts`). `practitioner-schedules.service.ts` reads slot-holding appointments through the tenant client, and `schedule-blocks.ts` gains a pure `subtractIntervals` (+ spec cases). The services are exported for the dev seed (as practitioners and services do).

## 11. Tests (written first, run red, then the code)

Real PostgreSQL (`doc_tayo_test`), real tokens (`createTestApp({ productionAuthenticator: true, clock })`), the Clinic A / Clinic B fixtures plus a practitioner profile for a Clinic A doctor and for a Clinic B doctor.

**Pure units**
- `appointment.policy.spec.ts`: every row of §6, allowed and refused, and no-show exactly at `startsAt` (allowed) and one minute before (refused).
- `appointment-date-range.spec.ts`: one day; `from = to`; 31 days (allowed) and 32 (refused); `to < from`; date together with a range; Manila and a daylight-saving zone (a 23-hour day inside the range).
- `postgres-error.spec.ts`: each error shape from spike S2 gives the SQLSTATE; a non-Postgres error gives `undefined`.
- `appointment-overlap.spec.ts`: `23P01` on `appointments_no_overlap` → `APPOINTMENT_OVERLAP`; the same code on another constraint and every other error pass through unchanged.
- `schedule-blocks.spec.ts` (extended): subtracting an appointment inside, across the start or end of, and covering a whole block; back-to-back appointments; none.

**`test/appointments.e2e-spec.ts` (new)**
- Book: `201` with the §5.3 shape, status `scheduled`, `version` 1; walk-in `201` with status `checked_in`, `startsAt = checkedInAt =` the test clock's now, `endsAt` from the service or 30 minutes; a walk-in sending times → `400`.
- Validation (`400`): times without an offset, with seconds, `endsAt ≤ startsAt`, 8 h 01 min (8 h passes), ending in the past, 367 days ahead, `reason` of 201 characters, blank cancel reason, unknown fields, and `status`/`tenantId`/`checkedInAt`/`version` in a booking body.
- Rules: inactive branch and inactive service → `400` on the field; a member without a profile (a receptionist), with an inactive profile, or suspended → `422 NOT_A_PRACTITIONER`; archived patient → `409 PATIENT_ARCHIVED`; Clinic B patient, branch, practitioner or service → `404`, and nothing is written.
- **Double booking:** overlap → `409 APPOINTMENT_OVERLAP`; back-to-back allowed; another practitioner at the same time allowed; the same patient with two practitioners at once allowed; walk-ins never conflict; after cancel or no-show the slot books again; a `checked_in` appointment still holds its slot; **10 parallel bookings of one slot → exactly one `201`, nine `409 APPOINTMENT_OVERLAP`, no `500`**; a reschedule onto a taken slot → `APPOINTMENT_OVERLAP`.
- Reschedule: times, practitioner, service and reason change and the version goes up; a stale version → `409 VERSION_CONFLICT`; a no-change patch writes no audit row; `patientId`, `branchId` or `kind` in the body → `400`; not `scheduled`, or a walk-in → `409 CONFLICT`; a practitioner deactivated since booking → `422`; an unchanged, since-deactivated service is kept.
- Transitions: check-in on the day, and refused the day before and after in the branch's zone (`409 CONFLICT`); cancel from `scheduled` and `checked_in`, refused from `cancelled`, `no_show` and `completed`; no-show refused before `startsAt` and allowed after (test clock); a stale version on each → `409 VERSION_CONFLICT`; two parallel check-ins → one `200`, one `409`.
- Day and range lists: an appointment at 23:30 Manila time is on that Manila date, not the UTC one; a branch with its own zone uses it; today is the default; filters by practitioner and status list; order by `startsAt`; pagination meta; 32-day range → `400`; Clinic B's appointments never listed or counted.
- Patient's appointments: every branch, newest first; archived patient still listed; Clinic B patient → `404`.
- Idempotency: the same key twice → one appointment, the same `201` body; a different body → `422 IDEMPOTENCY_KEY_REUSED`; an overlap failure is not stored, so the same key with corrected times then succeeds.
- Audit: one row per write with the §9 action and field names; no patient name or reason text in the row.
- Isolation: every route with an id answers `404` for a Clinic B appointment or patient, and the Clinic B rows are unchanged afterwards. User M sees only the active clinic's appointments.
- Permissions: all five roles can read and manage (§5 of the parent); `Cache-Control: no-store` on `/appointments` and `/patients/:id/appointments`.

**Extended suites**
- `test/practitioners.e2e-spec.ts`: availability subtracts slot-holding appointments at any branch; cancelled, no-show and walk-in appointments are not subtracted; another practitioner's appointments are not subtracted.
- `test/clinical-schema.e2e-spec.ts`: `Appointment` in the registry; composite FKs refuse another clinic's branch, patient, practitioner membership and service in raw inserts; the checks of §4 (times, 8 hours, cancel pair, check-in time, walk-in never `scheduled`, non-blank reason, version); the exclusion constraint as raw SQL (overlap refused, back-to-back, walk-in and cancelled exempt); the runtime role cannot `DELETE`.
- `test/authorization-matrix.e2e-spec.ts`: eight rows (`GET appointments`, `GET appointments/:appointmentId`, `GET patients/:patientId/appointments` → `appointments.read`; `POST appointments`, `PATCH appointments/:appointmentId`, `POST …/check-in`, `…/cancel`, `…/no-show` → `appointments.manage`).
- `test/dev-seed.e2e-spec.ts`: the seeded appointments exist; seeding twice on the same day creates nothing new.
- `test/request-id-and-logging.e2e-spec.ts`: a booking reason and a cancel reason never appear in captured logs.
- Unchanged and green: `route-registry`, `openapi-contract` (eight new operations, path parameters declared), `architecture/*`, the rest of the suite.

## 12. Dev seed, docs and plan sync

- **Seed** (`src/dev/seed.ts`, through the real services as `reception@sunrise.test`): for `doctor@sunrise.test` at Sunrise's main branch, **today in the branch's zone**: three scheduled appointments (09:00, 09:30, 10:30, one with the Follow-up service), one checked in, one cancelled with a reason, one walk-in; one appointment tomorrow. Lakeside: one appointment today. Created only when the doctor has no appointment on that day, so re-seeding the same day adds nothing; seeding on a later day adds that day's set.
- **`docs/openapi.json`** regenerated (61 → 69 operations).
- **`docs/appointments-integration.md`** (its own guide, like the staff-management one; written 2026-11-27 after the build) and a short "5.3 Appointments" section in **`docs/clinical-integration.md`** that points to it (screens to calls, the walk-in flow, the time-zone rule, `APPOINTMENT_OVERLAP` and what to show, transitions and `version`, reasons are not symptoms, seeded data) with status **Available**; the availability paragraph loses "not subtracted yet".
- **`docs/error-codes.md`**: the three codes. **`docs/database.md`**: the table, the exclusion constraint, no `DELETE`. **`docs/authorization.md`**: the eight routes and the policy. **`docs/frontend-integration.md`**: status row and seeded data. **`docs/architecture.md`**: the module line. **`README.md`**: seed contents.
- **`plans/04-core-clinic-apis.md`**: status line, §4.1 `appointments` row (the new columns `cancelled_at`, the checks), §6.4 marked built, §6.2 availability note, §11 layout, M5 done, §19 "As Built" entry. **`plan.md`**: §0 (schema files, migrations, domain code, errors), §3.4 module list, §7.5 and §7.7, §10 Phase 5 status, §15 Q8 item 5.
- **`later.md`**: the A12 items with new ids, once approved.
- This file: status to "Implemented" and a §15 "As Built".

## 13. Decisions (all approved as recommended, 2026-11-27)

- **A1 — Walk-ins are created `checked_in`, start at their arrival, and carry an estimated end** (`service.defaultDurationMinutes`, else 30 minutes). They never take a slot (plans/04 D4). *Alternative:* `ends_at` nullable for walk-ins (more honest, but every reader and the check constraints handle two shapes).
- **A2 — A scheduled booking always sends `endsAt`.** The client proposes it from the service's duration and the user may change it. *Alternative:* the server derives `endsAt` when it is omitted (two ways to say the same thing).
- **A3 — Time rules:** whole minutes, a zone offset required, at most 8 hours (the longest a service may last), not ending in the past, at most 366 days ahead. *Alternative:* allow past bookings, for recording a visit after the fact. Walk-ins cover the same-day case.
- **A4 — The practitioner column references `tenant_memberships(tenant_id, id)`**, as plans/04 §4.1 says; "has a practitioner profile" is checked in code (§7), and the display name is loaded through the profile's `UNIQUE(tenant_id, membership_id)`. *Alternative:* reference `practitioner_profiles(tenant_id, membership_id)`, so the database also refuses a member without a profile. That needs the architecture rule in `test/architecture/tenant-registry.spec.ts` (every tenant relation is `[tenantId, x] → [tenantId, id]`, verified) widened to accept another composite unique key, a deliberate change to a guard test.
- **A5 — Check-in only on the appointment's own day (branch zone).** Checking in next week's appointment is a slip. *Alternative:* any time.
- **A6 — No undo** (`TODO-LATER L-32`) (un-check-in, reinstate a cancelled or no-show appointment). Reception books again. *Alternative:* a `revert` action with its own rules.
- **A7 — Every transition takes `version`**, not only cancel (plans/04 §6.4 listed it for cancel only). Two receptionists then cannot act on stale screens. *Alternative:* `version` on reschedule and cancel only.
- **A8 — Day and range lists are paginated** like every list (≤ 100 per page). A busy branch's week may need several pages. *Alternative:* unpaginated with a hard cap (for example 500), simpler for a calendar view but an exception to master plan §7.4.
- **A9 — Archiving a patient or deactivating a practitioner leaves their appointments alone.** Reception cancels them from the list. *Alternative:* cancel future appointments automatically (silent changes reception may not notice).
- **A10 — Availability subtracts exactly the slot-holding appointments** (the exclusion constraint's set) at **every** branch, since a doctor cannot be in two places. Walk-ins are not subtracted.
- **A11 — `reason` is optional, at most 200 characters, labelled "purpose of visit"** and visible to every role. The guide tells the frontend to keep symptoms out of it, because symptoms belong in the consultation, which reception cannot read (D2). *Alternative:* no free-text reason at all (safer, but reception loses "follow-up on lab results").
- **A12 — Deferred to `later.md`:** blocking whole days (`TODO-LATER L-30`; leave, holidays: half of Q8 item 5), recurring appointments (`TODO-LATER L-31`), and undoing transitions (`TODO-LATER L-32`, A6). The other half of Q8 item 5, the default appointment length, is answered by each service's `defaultDurationMinutes` (5.2).

## 14. Milestones

| # | Milestone | Done when |
|---|---|---|
| M0 | Answers to A1–A12 | **Done (2026-11-27)**, §13 |
| M1 | Tests of §11 written and run red (missing table, `404` routes, missing codes) | Failures are for the expected reason. **Done** |
| M2 | Migration, schema, registry, error codes, `getPostgresErrorCode`, policy, booking, queries, transitions, controllers | `appointments`, `clinical-schema` and unit suites green. **Done** |
| M3 | Availability minus booked time | `practitioners` green. **Done** |
| M4 | Dev seed, authorization matrix, log hygiene | Those suites green; `npm run db:seed:dev` twice on one day creates nothing new. **Done** in `dev-seed.e2e-spec.ts` (dev database not seeded, §15) |
| M5 | Docs and plan sync (§12) | Lint, format check, typecheck, unit and e2e suites green; `prisma migrate diff` empty. **Done**, with one unrelated e2e failure (§15) |

## 15. As Built (2026-11-27)

**Built:** migration `20261127000000_appointments`; `prisma/schema/appointments.prisma`; `modules/appointments/` (§10); the eight operations of §5; `Appointment` in the tenant registry and tenant client; the codes `APPOINTMENT_OVERLAP`, `PATIENT_ARCHIVED`, `NOT_A_PRACTITIONER`; `getPostgresErrorCode`; availability minus booked slots; `no-store` on `/appointments`; sample appointments in the dev seed; `docs/openapi.json` (61 → 69 operations; the only changes to existing entries are the availability description and the error-code enum) and the docs of §12.

**Deviations from this plan, and why:**

1. **Deadlocks are retried** (not in §8). Two conflicting writes at the same instant can, as PostgreSQL documents for exclusion constraints, end in a deadlock (`40P01`) instead of the violation. `runSlotTransaction` runs a booking or reschedule again (three attempts at most), so the loser gets `APPOINTMENT_OVERLAP` instead of `500`. Unit-tested with a simulated error; no deadlock occurred in a temporary stress run of 100 rounds of ten parallel bookings, run with 5 and with 10 database connections, before the retry was added.
2. **Extra files:** `booking/booking-rules.ts` (the rules shared by booking and rescheduling), `getPostgresErrorMessage` beside `getPostgresErrorCode` (the constraint name is only in the message), `getBranchDate` in `branch-day.ts`, `IsInstantToTheMinute` in `common/validation/`.
3. **The dev seed builds the booking and transition services with its own clock** (08:45 in the branch's zone today), so a seed run later in the day can still book the morning. "Today already seeded" means the doctor has a walk-in today, because yesterday's run already booked one visit for today. A sample whose slot is taken, or whose patient is archived, is skipped. The module therefore exports no service.
4. **Tests:** `appointments.e2e-spec.ts` uses the test authenticator like the other clinical suites (real sign-in is covered by the authorization matrix), and holds the log-hygiene check (§11 put it in `request-id-and-logging.e2e-spec.ts`; it needs this suite's fixtures). `TestClock` gained `setTime`.
5. **A walk-in that sends times** is `400` with `INVALID_VALUE` on each field.
6. **Rescheduling does not re-check the branch** (it cannot change); the patient and practitioner are always re-checked when something changes. A patch that changes nothing re-checks neither.
7. **Isolation checks live in `appointments.e2e-spec.ts`**, as for patients, practitioners and services.
8. **The frontend guide is its own file**, `docs/appointments-integration.md`, not a section of `docs/clinical-integration.md` (which keeps a summary and the link): the appointment screens are a whole frontend phase, like staff management.
9. **`GET /me` returns `membershipId`** (frontend request D-35, after the guide was written): the caller's own membership in the active clinic, `null` without one or when it is not active, so "My appointments" needs no `GET /practitioners/:profileId` first. `MeService.getProfile` already resolved the membership. Tests: three cases in `practitioners.e2e-spec.ts` ("GET /me: membershipId").

**Verified (2026-11-27):** lint, format check, typecheck and build clean; 470 unit tests green; 1141 of 1142 e2e tests green; `prisma migrate diff` against the migrated test database empty. The one failure, `me-profile.e2e-spec.ts` "a used, expired, unknown or other-type token is TOKEN_INVALID", also failed before any change of this sub-phase (the test reads the "last mail", which was the other message). `auth-security.e2e-spec.ts` failed once in that earlier baseline run and passed on every later run. After item 9 (same day): 470 unit and 1145 of 1145 e2e tests green, the `me-profile` test included (it depends on mail order, so it is flaky rather than fixed).

**Not verified:** the migration and `npm run db:seed:dev` against the development database; the GitHub Actions run and the Docker `migrate` image with the new migration; the frontend against these endpoints; list performance on realistic volumes (Phase 7).

