# DocTayo API

Backend for DocTayo, a multi-tenant clinic management system. NestJS 12 · TypeScript (ESM) · Prisma 7 · PostgreSQL 17 · REST under `/api/v1`.

The master roadmap is [`plan.md`](plan.md); this repository is in **Phase 5 (core clinic APIs)**, specified in [`plans/04-core-clinic-apis.md`](plans/04-core-clinic-apis.md): sub-phase 5.0 (clinical foundations) is done, the clinical endpoints follow sub-phase by sub-phase. Done before it: Phase 4, user management and authorization ([`plans/03-user-management-and-authorization.md`](plans/03-user-management-and-authorization.md)); Phase 3, authentication ([`plans/02-authentication.md`](plans/02-authentication.md)); Phase 2: [`plans/01-multitenancy.md`](plans/01-multitenancy.md); Phase 1: [`plans/00-project-foundation.md`](plans/00-project-foundation.md). Frontend work lives in a separate project.

## Quick start

Requirements: Node ≥ 24 (see `.nvmrc`), PostgreSQL ≥ 15 on `localhost:5432` with an admin login (e.g. `postgres`) and a database named `doc_tayo`, and the `psql` client.

```bash
npm ci
cp .env.example .env            # then set JWT_ACCESS_SECRET (openssl rand -base64 48) and, if you use them, the Observe keys
cp .env.test.example .env.test
DB_ADMIN_URL=postgresql://postgres:<password>@localhost:5432/postgres npm run db:bootstrap   # once: roles, doc_tayo(_test), grants
npm run db:generate             # Prisma client -> src/generated (gitignored)
npm run db:migrate:deploy       # applies the migrations (tenancy foundation, authentication)
npm run start:dev
```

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
| `test:e2e` | End-to-end tests against the real `doc_tayo_test` database |
| `docker:build` / `docker:up` / `docker:migrate` / `docker:down` | Build the image / start the API + Postgres in Docker / apply migrations in Docker / stop (see [Docker guide](docs/docker.md)) |
| `db:bootstrap` | One-time idempotent setup of roles, databases and grants (needs `DB_ADMIN_URL`) |
| `db:seed:dev` | Builds, then creates the development clinic (owner, clinic admin, doctor, receptionist), a second clinic, a platform admin, sample patients (8 in the first clinic, 2 in the second), sample services in both and a practitioner profile with a weekly schedule for a doctor in each, all with a known password. Refuses to run in production; safe to repeat (it also puts the seeded staff back to active with their original role) |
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
