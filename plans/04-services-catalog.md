# Plan 04 · §6.3 — Services Catalog (second half of sub-phase 5.2)

> **Parent:** [`04-core-clinic-apis.md`](04-core-clinic-apis.md) §6.3 (and §4.1, §5, §9, §12.4, M4). The parent stays the source of truth for Phase 5; this plan details the one piece of sub-phase 5.2 that is still open.
> **Status:** **Implemented (2026-11-26).** Planned and approved the same day (S1–S5, §11); what was built and where it differs is in §13.
> **Closes:** milestone **M4** of the parent (practitioners and directory are done, plans/04 §19).

Statements marked **(verified)** were checked against the repository on 2026-11-26, before the work started.

---

## 1. Goal

A clinic keeps one price list of what it offers (consultation, follow-up, procedures), so that:

- reception can pick a service when booking (5.3 uses `serviceId` and `defaultDurationMinutes` to propose `endsAt`);
- owners and clinic admins can maintain names, durations and prices;
- the desk can quote a price to the patient.

**Prices are a reference list, not a checkout.** Patients pay at the desk in cash or through e-wallets such as GCash, outside DocTayo, and that is expected to stay so. Nothing here takes or initiates a payment, and Phase 6 billing should be planned as *recording* payments made elsewhere, not processing them (master plan §6.3).

## 2. Baseline (verified): what already exists

| Piece | Where | Use here |
|---|---|---|
| Permission keys `services.read`, `services.manage` and their grants (read: all five system roles; manage: owner, clinic admin) | `src/modules/access-control/catalog.ts`, migration `clinical_permissions` (5.0) | Used as is; no migration for permissions |
| `TenantPrismaService`, `TENANT_OWNED_MODELS` | `src/prisma/` | `Service` joins the registry and the tenant client |
| `AuditService.recordAuditEntry(tx, entry)`, `changedFieldNames` | `src/modules/audit/` | `service.created`, `service.updated` |
| `CONFLICT_UNIQUE` (409) mapped from Prisma `P2002` | `src/common/errors/to-api-error.ts` | Duplicate service names |
| Global `ValidationPipe` with `whitelist` and `forbidNonWhitelisted` | `src/app.setup.ts` | Unknown fields (e.g. `currency`) answer `400 VALIDATION_FAILED` |
| `Trim` / `TrimToNull`, `PageMetaResponse`, offset pagination (`page`, `pageSize` ≤ 100) | `src/common/` | Same DTO conventions as branches and patients |
| `TenantOnboardingService.onboard` creates the clinic, its first branch, the system roles and the owner in one transaction with a single `tenant.created` audit entry | `src/modules/tenants/tenant-onboarding.service.ts` | Also creates the default service (S4) |
| Pattern to copy | `modules/practitioners/profiles/practitioner-profiles.service.ts` (create and update with audit in one transaction; only sent fields are audited) | Same shape |

## 3. Scope

**In:** the `services` table, the four endpoints of plans/04 §6.3, audit, a default service for every clinic (new ones at onboarding, existing ones in the migration; S4), dev-seed services, `docs/openapi.json`, the services part of `docs/clinical-integration.md`, the money rule in `docs/api-conventions.md`.

**Out:**
- Per-branch prices (plans/04 §3.2, D14; to `later.md` when D14 is approved).
- Linking services to practitioners ("only Dr. Cruz does ultrasounds").
- Taking payments (cash, GCash or any gateway): never in this catalog; see §1.
- Discounts, PhilHealth packages, tax: Phase 6 billing (Q8).
- Deleting a service (master plan §6.5: deactivate, never delete).

## 4. Data model

New schema file `prisma/schema/services.prisma`, model `Service` → table `services`, migration `<timestamp>_services`.

| Column | Type | Rule |
|---|---|---|
| `id` | uuid (v7) | PK |
| `tenant_id` | uuid | FK `tenants`; `UNIQUE(tenant_id, id)` (registry rule) |
| `name` | text, collation `und-x-icu` | Non-blank (check); at most 120 characters (DTO) |
| `description` | text, nullable | At most 500 characters (DTO) |
| `default_duration_minutes` | int | Check `BETWEEN 5 AND 480` |
| `price` | `numeric(12,2)`, nullable | Check `price >= 0`. `null` means "no fixed price" (priced at the desk) |
| `currency` | text, default `'PHP'` | Check `currency = 'PHP'` (D11). Not accepted in requests; returned in responses so a second currency later is not a breaking change |
| `is_active` | boolean, default `true` | |
| `created_at`, `updated_at` | timestamptz(6) | |

Raw SQL in the migration (Prisma cannot express it):

```sql
-- Names are unique per clinic regardless of case: "Consultation" and "consultation" are one service (S1).
CREATE UNIQUE INDEX "services_tenant_id_lower_name_key" ON "services" ("tenant_id", lower("name"));
-- Deactivate, never delete (master plan §6.5).
REVOKE DELETE ON "services" FROM doctayo_app;
-- Existing clinics get the same default service as new ones (S4); re-running inserts nothing.
INSERT INTO "services" ("id", "tenant_id", "name", "default_duration_minutes")
SELECT gen_random_uuid(), t."id", 'General consultation', 30 FROM "tenants" t
WHERE NOT EXISTS (SELECT 1 FROM "services" s WHERE s."tenant_id" = t."id" AND lower(s."name") = 'general consultation');
```

**Default service (S4):** every clinic starts with **General consultation**, 30 minutes, no price, active. Onboarding creates it in its transaction, under the existing `tenant.created` audit entry (as for the first branch). The clinic can rename, price or deactivate it like any other service. The name and duration are one constant (`DEFAULT_SERVICE`), shared by onboarding and its test. The migration's SQL repeats the values, because a migration cannot import code. Backfilled rows get a v4 id (`gen_random_uuid()`; PostgreSQL 17 has no built-in v7), which only affects their sort position by id.

No `version` column (S2): like branches and practitioner profiles, this is low-traffic configuration edited by one or two administrators.

## 5. Endpoints

All tenant-scoped under `/api/v1`, envelopes `{ data }` / `{ data, meta }`, `404 NOT_FOUND` for another clinic's id.

| Method and path | Permission | Behaviour |
|---|---|---|
| `GET /services?includeInactive=&page=&pageSize=` | `services.read` | Ordered by name (case-insensitive), then id. Active only unless `includeInactive=true`. Paginated (default 20, max 100); a picker asks for `pageSize=100`. |
| `GET /services/:serviceId` | `services.read` | Also returns an inactive service (old appointments still point at it). |
| `POST /services` | `services.manage` | `{ name, description?, defaultDurationMinutes, price? }` → `201`. Duplicate name → `409 CONFLICT_UNIQUE`. |
| `PATCH /services/:serviceId` | `services.manage` | Any of `name`, `description`, `defaultDurationMinutes`, `price`, `isActive`; `null` clears `description` or `price`. A patch that changes nothing writes no audit row. |

**Response:** `{ id, name, description, defaultDurationMinutes, price, currency, isActive, createdAt, updatedAt }`, with `price` a **string with two decimals** (`"500.00"`) or `null`.

**Money in requests (D11):** `price` is a JSON **string** matching `^\d{1,10}(\.\d{1,2})?$` (`"500"`, `"500.5"`, `"500.50"`), or `null`. A JSON number (`500`), a negative value, more than two decimals, or exponent notation is `400 VALIDATION_FAILED`. The value stays a string or a decimal all the way to the database (no float); the response is formatted with `Decimal.toFixed(2)`.

**Caching:** `/services` is not added to the `no-store` list (no personal data); the default headers stay.

**Idempotency:** `POST /services` does not take `@IdempotentRoute()` (S3): a double tap creates the same name twice, and the second answers `409 CONFLICT_UNIQUE`.

## 6. Audit

Same transaction as the write; field names only.

| Action | Entity | `changedFields` |
|---|---|---|
| `service.created` | `service` | Fields the caller sent (the onboarding default has no row of its own; `tenant.created` covers it) |
| `service.updated` | `service` | Fields whose value changed (`changedFieldNames`); deactivation and reactivation are `isActive` |

## 7. Error codes

No new codes. Used: `VALIDATION_FAILED` (400), `UNAUTHENTICATED`, `FORBIDDEN` and the tenant codes, `NOT_FOUND` (404), `CONFLICT_UNIQUE` (409), `TENANT_MISMATCH` (409).

## 8. Code layout

Following plans/04 §11 and CLAUDE.md (fewer than eight source files, so no subfolders):

```
src/modules/service-catalog/
  service-catalog.module.ts
  services.controller.ts        list, get, create, update
  services.service.ts           ServiceCatalogService: listServices, getService, createService, updateService
  default-service.ts            DEFAULT_SERVICE (onboarding and tests)
  dto/service.dto.ts            ServiceIdParams, ListServicesQuery, CreateServiceDto, UpdateServiceDto,
                                ServiceResponse, envelopes, toServiceResponse (price as a string), the price pattern
```

Also: `Service` added to `src/prisma/tenant-owned-models.ts` and `TenantPrismaService`; `ServiceCatalogModule` imported in `src/app.module.ts`; `TenantOnboardingService.onboard` creates the default service, with `DEFAULT_SERVICE` exported from `src/modules/service-catalog/` (smallest change: one more `tx.service.create`).

## 9. Tests (written first, run red, then the code)

Real PostgreSQL (`doc_tayo_test`), real tokens, the Clinic A / Clinic B fixtures.

**`test/services.e2e-spec.ts` (new)**
- Create: `201` with the response shape; `price: "500"` comes back as `"500.00"`; `price` omitted or `null` comes back as `null`; `currency` is `"PHP"`.
- Validation (`400 VALIDATION_FAILED`): `price` as a number, negative, three decimals, `"1e3"`, eleven integer digits; duration 4 and 481 (5 and 480 pass); blank name after trimming; name of 121 characters; a `currency` field; unknown fields.
- Uniqueness: same name twice `409 CONFLICT_UNIQUE`; different case (`"consultation"` vs `"Consultation"`) `409`; renaming onto another service's name `409`; the same name in Clinic B is allowed.
- List: active only by default, ordered by name ignoring case; `includeInactive=true` adds inactive ones; pagination meta is correct; Clinic B's services never appear (and are not counted in `totalItems`).
- Get and patch: an inactive service is still readable; patch with `null` clears `price` and `description`; deactivate then reactivate; a no-change patch writes no audit row.
- Audit: `service.created` lists only the sent fields; `service.updated` lists only changed fields; no names or prices in the audit row.
- Isolation: a Clinic B `serviceId` answers `404` on get and patch, and the Clinic B row is unchanged.
- Permissions: a receptionist, nurse and doctor can list and get, and get `403 FORBIDDEN` on create and patch.

**Extended suites**
- `test/authorization-matrix.e2e-spec.ts`: four rows (`GET services`, `GET services/:serviceId` → `services.read`; `POST services`, `PATCH services/:serviceId` → `services.manage`).
- `test/clinical-schema.e2e-spec.ts`: `Service` in the registry; checks reject a negative price, a duration outside 5–480, a blank name and a currency other than `PHP` in raw inserts; the case-insensitive unique index exists; the runtime role cannot `DELETE` from `services`.
- `test/tenant-onboarding.e2e-spec.ts`: a new clinic has exactly one service, General consultation (30 min, no price, active), and no `service.created` audit row; a failed onboarding leaves no service behind.
- `test/clinical-schema.e2e-spec.ts` (migration backfill): re-running the backfill `INSERT` gives a clinic without the default exactly one, and adds nothing to a clinic that already has it under any case (`"general Consultation"`).
- `test/dev-seed.e2e-spec.ts`: the seeded services exist in both clinics, one inactive in Sunrise; seeding twice creates no duplicates.
- Unchanged and green: `route-registry`, `openapi-contract`, `architecture/*` (the new module stays on the tenant client), the rest of the suite.

## 10. Dev seed, docs and plan sync

- **Seed** (`src/dev/seed.ts`, through `ServiceCatalogService` as a member, like the practitioners). Both clinics already have General consultation from onboarding, so it keeps no price (the seed's example of an unpriced service). Sunrise adds Follow-up 15 min `"300.00"`, Pediatric check-up 30 min `"600.00"`, Wound dressing 20 min `"250.00"` and Medical certificate 10 min `"150.00"` (inactive). Lakeside adds Vaccination 15 min `"350.00"`. Each is created only when its name is missing, so hand edits stay.
- **`docs/openapi.json`** regenerated.
- **`docs/clinical-integration.md`**: a "5.2 Services catalog" section (picker call, money as strings, `null` price shown as "price at the desk", inactive services on old records, the default service, who may edit, and that prices are quoted, not charged) and the status row set to **Available**.
- **`docs/platform-admin-integration.md`** ("New clinic" row, which lists what onboarding creates): add the default service.
- **`docs/api-conventions.md`**: the money rule (decimal string, two decimals, `PHP`).
- **`docs/frontend-integration.md`**: status table row for services; **`README.md`**: seed contents.
- **`docs/database.md`**: the `services` table and its case-insensitive name index.
- **`plans/04-core-clinic-apis.md`**: status line, §4.1 `services` row (case-insensitive uniqueness), §6.3 marked built, M4 done, §19 "As Built" entry; **`plan.md`**: §0 (schema files, migrations, domain code), §7.7 endpoint list, §10 Phase 5 status.
- This file: status to "Implemented", and its own §13 "As Built".

## 11. Decisions (answered 2026-11-26)

- **S1 — Approved: names unique per clinic ignoring case** (expression index on `lower(name)`). *To verify in M1:* `prisma migrate diff` stays empty with the expression index, and its violation arrives as `P2002`. If either fails, fall back to the plain `UNIQUE(tenant_id, name)` of plans/04 §4.1 plus a case-insensitive check in the service, and record it in §13.
- **S2 — Approved: no optimistic locking (`version`) on services.**
- **S3 — Approved: no `Idempotency-Key` on `POST /services`**; the unique name stops double taps.
- **S4 — Recommendation rejected: every clinic gets a default service.** "General consultation", 30 minutes, no price: new clinics at onboarding, existing clinics in the migration (§4). The 30-minute default is a guess; plans/04 Q8 item 5 asks clinicians for the real one.
- **S5 — Approved: `price: null` means "no fixed price"**, not free (`"0.00"` is free). With the product owner's note: payments happen outside DocTayo (cash, GCash), so a price is only a quote (§1).

## 12. Milestones

| # | Milestone | Done when |
|---|---|---|
| M0 | Answers to S1–S5 | **Done (2026-11-26)**, §11 |
| M1 | Tests of §9 written and run red (missing table, `404` routes) | Failures are for the expected reason. **Done** |
| M2 | Migration, schema, registry, module, DTOs, service, controller | §9 suites green. **Done** |
| M3 | Default service at onboarding and in the migration, then the dev seed | `tenant-onboarding` and `dev-seed` green; `npm run db:seed:dev` twice creates nothing new. **Done** (dev database not seeded, §13) |
| M4 | Docs and plan sync (§10) | Lint, format check, typecheck, unit and e2e suites green; `prisma migrate diff` empty. **Done** |

## 13. As Built (2026-11-26)

**Built:** migration `20261126000100_services`; `prisma/schema/services.prisma`; `modules/service-catalog/` (§8); the four endpoints of §5; `Service` in the tenant registry and tenant client; the default service at onboarding and in the migration; sample services in the dev seed; `docs/openapi.json` and the docs of §10. Tests: `test/services.e2e-spec.ts` (new) and the services parts of `authorization-matrix`, `tenant-onboarding`, `clinical-schema` and `dev-seed`.

**Deviations from this plan, and why:**

1. **The `name` column has the ICU collation `und-x-icu`**: Prisma cannot order by `lower(name)`, and the default collation sorts differently between servers.
2. **No `money.ts`**: the price pattern and formatting have one consumer each and live in the DTO; the service normalises the price (`"500"` → `"500.00"`) so that re-sending the same price writes no audit row.
3. **Isolation checks live in `services.e2e-spec.ts`**, as for patients and practitioners.
4. **`docs/architecture.md`** also gained the missing `patients` and `practitioners` module lines, and **`docs/authorization.md`** the two routes' permissions.

S1's check passed: `prisma migrate diff` is empty and a duplicate name answers `409 CONFLICT_UNIQUE`.

**Verified (2026-11-26):** lint, format check and typecheck clean; 390 unit tests and 973 e2e tests green; `prisma migrate diff` against the migrated test database empty. **Not verified:** the migration and `npm run db:seed:dev` against the development database; the GitHub Actions run and the Docker `migrate` image with the new migration.
