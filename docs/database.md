# Database

One PostgreSQL database, `public` schema, shared by all tenants (see `plan.md` §3). Prisma 7.10.1 (CLI, client and `@prisma/adapter-pg` are pinned to the same exact version; do not use Prisma 8 release candidates — see ADR-0001).

## Roles

| Role | Purpose | Notes |
|---|---|---|
| `postgres` (superuser) | One-time bootstrap only (`DB_ADMIN_URL`) | Never used by the app, Prisma CLI or tests. |
| `doctayo_owner` | Owns databases and the `public` schema; runs migrations | `DATABASE_MIGRATION_URL`. `CREATEDB` so `migrate dev` can make a shadow DB (production only needs `migrate deploy`). |
| `doctayo_app` | Runtime: DML only | `DATABASE_URL`. No DDL, not superuser, `NOBYPASSRLS`. Default privileges grant it access to tables the owner creates later. |

`scripts/db/bootstrap.sql` creates all of this and is idempotent (run it as an admin; on managed PostgreSQL run it once with your admin role). `npm run db:bootstrap` wraps it, taking the role passwords from `DATABASE_URL` / `DATABASE_MIGRATION_URL`. A database that already exists (for example one created by hand) is kept and handed to `doctayo_owner`. The API refuses to start in production if its role is a superuser or bypasses RLS, and warns elsewhere.

## Local setup

Local development uses the PostgreSQL 17 container of [`docker-compose.yml`](../docker-compose.yml), published on `localhost:5434` ([Docker guide](docker.md)). `.env.example` and `.env.test.example` point there.

```bash
docker compose up -d postgres   # start the database
npm run db:migrate:deploy       # apply the migrations (also after pulling new ones)
npm run db:seed:dev             # optional sample data
```

On its first start with an empty volume the container runs `scripts/db/bootstrap.sql`, which creates the roles, `doc_tayo` and `doc_tayo_test`, and the grants. Data lives in the `pgdata` volume: `docker compose down` keeps it, `docker compose down -v` **deletes it**. DBeaver and `psql` connect to `localhost:5434`. The development role passwords in `.env.example` are throwaway values for a local machine — change them anywhere else.

**A PostgreSQL that Compose does not run** (≥ 15, for example a server installed on your machine): put its host and port in the env files and set it up once with an admin login (needs `psql`):

```bash
DB_ADMIN_URL=postgresql://postgres:<password>@<host>:<port>/postgres npm run db:bootstrap
```
It creates the same roles, databases and grants; an existing `doc_tayo` is reused. It only adds roles and databases and changes ownership of those two databases; re-running is safe.

## Prisma

- `prisma.config.ts`: schema folder `prisma/schema/` (multi-file; one file per domain from Phase 2), migrations in `prisma/migrations/`, datasource URL from `DATABASE_MIGRATION_URL`. It loads `.env` itself (Prisma 7 does not).
- Generated client: `src/generated/prisma` (gitignored; created by `npm run db:generate`, which `build`, `typecheck`, `test` and `test:e2e` run first).
- Runtime connection: `PrismaService` uses the `pg` adapter with `schema` from config. Query logging is off (parameters can hold patient data).

## Migrations

| Command | When |
|---|---|
| `npm run db:migrate:dev -- --name <name>` | Create + apply a migration locally; commit the result |
| `npm run db:migrate:deploy` | CI / production |
| `npm run db:migrate:status` | Check drift |

Never edit an applied migration. In Docker, `docker compose run` reuses the existing `migrate` image: after adding a migration use `docker compose run --rm --build migrate` so the image contains it. Raw SQL belongs in a migration when Prisma cannot model it (exclusion constraints, `pg_trgm`, RLS).

`20261118000000_tenancy_foundation` (Phase 2) creates `users`, `permissions`, `tenants`, `branches`, `tenant_memberships`, `roles`, `role_permissions`, `membership_roles`, `audit_logs`; inserts the permission catalog rows; and ends with `REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs FROM doctayo_app` (append-only, tested as the runtime role).

`20261119000000_authentication` (Phase 3) adds the credential columns on `users`; `sessions`, `refresh_tokens`, `user_tokens` and `invitations` (with its partial unique index: one open invitation per email per tenant); the `members.invite` permission and its grant to existing owner/clinic_admin roles; and the `nest_outbox` schema used by `@nestjs/outbox` (SQL from `npx @nestjs/outbox sql`, package 0.1.4) with `GRANT`s and default privileges for the runtime role. The outbox store runs with `migrate: false`; a package upgrade that needs a newer schema version adds its SQL in a new migration.

`20261123000000_user_management` (Phase 4) adds the `email_change` token type and `user_tokens.new_email` (check constraint: set exactly for `email_change` tokens, compared as text because a new enum value cannot be used in the transaction that adds it), and the `members.read` and `members.manage` permissions with their grant to existing owner/clinic_admin roles. `20261123000100_email_changed_session_reason` adds the `email_changed` session revocation reason.

`20261124000000_clinical_foundations` (Phase 5, sub-phase 5.0) installs the extensions `pg_trgm` (typo-tolerant search), `btree_gist` (GiST indexes and exclusion constraints on ordinary columns) and `unaccent` (all three are "trusted", so the owner role can create them on PostgreSQL 13+; verified on 16 and 17; on a managed database confirm they are allowed before Phase 7). `unaccent()` is only `STABLE`, so PostgreSQL refuses it in a generated column or index: the migration adds `immutable_unaccent(text)` (`IMMUTABLE PARALLEL SAFE STRICT`, dictionary pinned to `public.unaccent`), and every name normalisation goes through it (the `public` schema is assumed, as `DATABASE_SCHEMA` defaults to it). It also creates `idempotency_keys`, a **global** table (no tenant column: the scope is part of its `key`) used by `PostgresIdempotencyStore`: `key` (primary key), `owner` (text fencing token), `fingerprint`, `response` (serialized JSON as text), `expires_at`; a check constraint makes a row either a lock (owner, no response) or a finished record (response, no owner). Prisma has a model for it (so migrations do not drift) but the atomic operations are raw SQL; the nightly cleanup deletes expired rows. `20261124000100_clinical_permissions` inserts the thirteen clinical permissions and grants them to the system roles of existing clinics (idempotent; custom roles untouched). `prisma migrate diff` against the migrated database is empty: Prisma ignores extensions and functions.

`20261125000000_patients` (sub-phase 5.1) creates the `patient_sex` enum, `tenant_counters` and `patients` (both tenant-owned, in the model registry, composite foreign keys to `tenant_memberships` for `created_by_membership_id` / `updated_by_membership_id`). `tenant_counters` holds one row per clinic and key (`patient_number`): the registration transaction creates it on first use with `ON CONFLICT DO NOTHING` and increments it with a row-locked `UPDATE`, so numbers are consecutive per clinic, race-free and rolled back with a failed registration. `patients` has check constraints (non-blank names, `P-` + 6 or more digits, E.164 phones, archived date and reason set together, `version >= 1`), a unique `(tenant_id, patient_number)`, and `search_name`, a **generated column** (`lower(immutable_unaccent(...))` of first, middle and last name with single spaces) that the application never writes. The search index is the composite `GiST (tenant_id gist_uuid_ops, search_name gist_trgm_ops)`: spike S4 (1,000,000 patients over 20 clinics) measured p95 9-13 ms against 80-97 ms for a plain GIN index, and it does not slow down as other clinics grow. It is declared in `patients.prisma` in full, otherwise `prisma migrate dev` would generate a migration that drops it. The runtime role has **no `DELETE`** on `patients` (patients are archived, never deleted; tested as that role). The patient search itself is one narrow raw query, `src/prisma/patient-name-search.ts`, which takes the clinic from the request context and writes it into the SQL.

`20261125000100_practitioners` (sub-phase 5.2) creates `practitioner_profiles` (one per membership; the runtime role has no `DELETE`) and `practitioner_schedules`. Schedule times are `start_minute` / `end_minute` (0-1440, wall clock of the branch), with check constraints and an exclusion constraint (`tenant_id`, profile, `weekday`, `int4range`) that refuses overlapping blocks. Prisma does not model the exclusion constraint and `prisma migrate diff` stays empty. A schedule replacement first updates the profile row, which locks it, so concurrent replacements take turns.

`20261126000100_services` (sub-phase 5.2) creates `services` (tenant-owned, in the model registry) with check constraints (non-blank name, duration 5-480 minutes, price not negative, currency `PHP`). Names are unique per clinic ignoring case through the expression index `services_tenant_id_lower_name_key` on `(tenant_id, lower(name))`, and the `name` column uses the ICU collation `und-x-icu` so ordering by name ignores case on every server; Prisma models neither, `prisma migrate diff` stays empty, and a violation arrives as the usual `P2002` (`409 CONFLICT_UNIQUE`). The runtime role has no `DELETE` (services are deactivated). The migration also gives every existing clinic the default service (`General consultation`, 30 minutes, no price; idempotent), which onboarding creates for new clinics.

`20261127000000_appointments` (sub-phase 5.3) creates the enums `appointment_kind` and `appointment_status` and the `appointments` table (composite FKs to branch, patient, practitioner membership, optional service and the creating and updating members; indexes on `tenant_id` with the branch, practitioner and patient, each followed by `starts_at`). Check constraints: the end is after the start and at most 8 hours later; a walk-in is never `scheduled`; `checked_in` has `checked_in_at`; `cancelled_at` and a non-blank `cancel_reason` are present exactly when the status is `cancelled`; non-blank `reason`; `version >= 1`. The exclusion constraint `appointments_no_overlap` (`tenant_id`, practitioner, `tstzrange(starts_at, ends_at, '[)')`, only booked appointments that are `scheduled` or `checked_in`) is what makes double booking impossible; `SLOT_HOLDING_APPOINTMENT_FILTER` in code states the same set. A violation arrives as SQLSTATE `23P01` (`getPostgresErrorCode`) and becomes `409 APPOINTMENT_OVERLAP`; a write that deadlocks with a conflicting one (`40P01`) is run again. The runtime role has no `DELETE`. `prisma migrate diff` stays empty.

Conventions in force: snake_case plural tables, UUIDv7 ids generated **by the client** (`@default(uuid(7))`; raw SQL inserts must supply ids), `timestamptz` timestamps with a database default, composite `(tenant_id, id)` keys for every tenant-owned table, `onDelete: Restrict` everywhere. See `docs/multitenancy.md`.

## Test database

`doc_tayo_test` is separate from development data. The e2e global setup refuses any database whose name does not end in `_test`, then runs `migrate deploy`. `npm run db:test:reset` resets it (Prisma requires confirmation because it is destructive). **After a reset, re-run the bootstrap** (Compose: `docker compose exec postgres sh /docker-entrypoint-initdb.d/10-bootstrap.sh`, not verified; any other server: `npm run db:bootstrap`): Prisma may recreate the schema and drop the runtime role's grants (not verified; re-running is idempotent and safe).
