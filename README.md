# DocTayo API

Backend for DocTayo, a multi-tenant clinic management system. NestJS 12 · TypeScript (ESM) · Prisma 7 · PostgreSQL 17 · REST under `/api/v1`.

The master roadmap is [`plan.md`](plan.md); this repository has **completed Phase 5 (core clinic APIs)**, specified in [`plans/04-core-clinic-apis.md`](plans/04-core-clinic-apis.md): sub-phases 5.0 (clinical foundations), 5.1 (patients), 5.2 (practitioners, directory, services), 5.3 (appointments) and 5.4 (consultations, [`plans/04-encounters.md`](plans/04-encounters.md)) are done, and so is 5.5 (prescriptions, [`plans/04-prescriptions.md`](plans/04-prescriptions.md), and the ICD-10 lookup): 5.5a (writing and issuing prescriptions), 5.5b (templates and printing), 5.5c (stored signatures) and the ICD-10-CM code search (ADR-0019); and 5.6 (completion: the isolation matrix for every route with an id, the seed and the docs reviewed as a whole). The proposed 5.4a (clinical summary, [`plans/04-clinical-history.md`](plans/04-clinical-history.md)) awaits approval; Phase 6 has no plan yet. Done before it: Phase 4, user management and authorization ([`plans/03-user-management-and-authorization.md`](plans/03-user-management-and-authorization.md)); Phase 3, authentication ([`plans/02-authentication.md`](plans/02-authentication.md)); Phase 2: [`plans/01-multitenancy.md`](plans/01-multitenancy.md); Phase 1: [`plans/00-project-foundation.md`](plans/00-project-foundation.md). Frontend work lives in a separate project.

## Quick start

Requirements: Node ≥ 24 (see `.nvmrc`) and Docker with Compose. PostgreSQL runs in Docker, published on `localhost:5434`; the API runs on your machine with npm.

```bash
npm ci
cp .env.example .env            # then set JWT_ACCESS_SECRET (openssl rand -base64 48) and, if you use them, the Observe keys
cp .env.test.example .env.test
docker compose up -d postgres   # first start also creates the roles, doc_tayo and doc_tayo_test
npm run db:generate             # Prisma client -> src/generated (gitignored)
npm run db:migrate:deploy       # applies the migrations; repeat after pulling new ones
npm run db:seed:dev             # optional: sample clinics, accounts and data
npm run icd10:load -- <file>    # optional: the ICD-10-CM code list for diagnosis search (see icd10:load below)
npm run start:dev
```

Day to day: `docker compose up -d postgres` and `npm run start:dev`. To run the API in Docker as well, see the [Docker guide](docs/docker.md).

Check it works:

```bash
curl localhost:3000/api/health        # liveness
curl localhost:3000/api/health/ready  # readiness (real PostgreSQL query)
open http://localhost:3000/api/docs   # Swagger UI (non-production)
```

## Scripts

| Script | Purpose |
|---|---|
| `start:dev` / `start` / `start:prod` | Run with watch / once / compiled |
| `build` | Generate the Prisma client and compile |
| `lint`, `format`, `format:check`, `typecheck` | oxlint (type-aware), Prettier, `tsc --noEmit` |
| `test` | Unit + architecture tests (no database needed) |
| `test:e2e` | End-to-end tests against the real `doc_tayo_test` database (the Compose `postgres` must be running) |
| `docker:build` / `docker:up` / `docker:migrate` / `docker:down` | Build the image / start the API + Postgres in Docker / apply migrations in Docker / stop (see [Docker guide](docs/docker.md)) |
| `db:bootstrap` | Only for a PostgreSQL that Compose does not run (the Compose one sets itself up): idempotent setup of roles, databases and grants (needs `DB_ADMIN_URL` and `psql`) |
| `db:seed:dev` | Builds, then creates the development clinic (owner, clinic admin, doctor, nurse, receptionist), a second clinic, a platform admin, sample patients (8 in the first clinic, 2 in the second), sample services in both, a practitioner profile with a weekly schedule for a doctor in each, sample appointments for today and tomorrow, and today's sample consultations (a nurse's draft with a started prescription, and a signed, amended one with an issued prescription), a prescription template and a sample (generated) signature for the doctor, and clinical summaries (allergies, conditions, medications, history) for four patients of the first clinic, all with a known password. Refuses to run in production; safe to repeat (a later day gets that day's appointments; it also puts the seeded staff back to active with their original role) |
| `icd10:load` | `npm run icd10:load -- <icd10cm-order-YYYY.txt>`: builds, then loads (or replaces) the ICD-10-CM code list searched by `GET /icd10-codes`, with the owner role (`DATABASE_MIGRATION_URL`). The file is the CDC's yearly "order" file, inside the "Code Descriptions" zip at https://ftp.cdc.gov/pub/Health_Statistics/NCHS/Publications/ICD10CM/ (not committed; ADR-0019). Safe to repeat |
| `admin:grant` | `npm run admin:grant -- <email>`: builds, then gives an existing account the platform-admin role (the only way to grant it; audited, idempotent) |
| `openapi:export` | Builds, then writes the API contract to `docs/openapi.json` (no database needed). A test fails when the committed file is stale |
| `db:generate` | `prisma generate` |
| `db:migrate:dev` / `db:migrate:deploy` / `db:migrate:status` | Migrations (owner role) |
| `db:test:reset` | Reset the test DB (refuses non-`_test` names; Prisma asks for confirmation) |

## Documentation

- [Docker guide](docs/docker.md) (what it is, explained at two levels, and how to run it)
- [Environment variables](docs/environment.md)
- [Authentication, sessions, email](docs/authentication.md)
- **Frontend developers:** [Frontend integration guide](docs/frontend-integration.md) and the API contract [`docs/openapi.json`](docs/openapi.json); staff, invitations and account screens (Phase 4): [Staff management integration guide](docs/staff-management-integration.md); platform-admin tabs (Clinics, Users): [Platform-admin integration guide](docs/platform-admin-integration.md); patients and the other clinical screens (Phase 5, per sub-phase): [Clinical integration guide](docs/clinical-integration.md)
- [Database, roles and migrations](docs/database.md)
- [API conventions](docs/api-conventions.md) · [Error codes](docs/error-codes.md)
- [Architecture](docs/architecture.md) · [Authorization](docs/authorization.md) · [Multi-tenancy](docs/multitenancy.md) · [Security & privacy notes](docs/security-privacy.md)
- [Architecture decision records](docs/adr)

## Conventions in one minute

- ESM: relative imports end in `.js`; no `__dirname`; tests use Vitest (`vi.fn()`).
- Configuration is read only inside `src/config` (enforced by lint). Never read `process.env` elsewhere.
- Raw SQL: tagged `$queryRaw` only; the unsafe variants are forbidden (enforced by a test).
- Never log request bodies, tokens, query strings or patient data. See [security notes](docs/security-privacy.md).
