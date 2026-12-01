# Architecture (through Phase 3)

Modular monolith (NestJS 12, Express platform, ESM). One PostgreSQL database. See `plan.md` for the target architecture; this file describes what exists now.

```
src/
  main.ts            bootstrap: create app -> applyAppSetup -> init -> applyPostInit -> listen
  app.setup.ts       ALL global concerns (used by main.ts and by the e2e tests)
  app.module.ts      Config, Clock, Observe, Prisma, Tenancy, Audit, Tenants, Branches, Users, Members, AccessControl, Admin, Maintenance, Health
  config/            env validation + typed namespaces (the only place that reads process.env)
  common/            errors (catalog, DomainError, mapping), filters, guards, auth seam, security (Clock, token helpers), decorators, validation, http, dto
  context/           RequestContext (AsyncLocalStorage) + its middleware
  observability/     Observe wiring + redaction settings
  prisma/            PrismaService (unscoped), TenantPrismaService (tenant-scoped extension), tenant-owned model registry
  modules/health/    liveness + readiness (public)
  modules/tenancy/   TenantGuard, membership resolver, tenant-access rule, user memberships, the global guard chain (APP_GUARD)
  modules/tenants/   onboarding + lifecycle services, GET/PATCH /tenant
  modules/branches/  GET/POST/GET :id/PATCH :id /branches
  modules/audit/     AuditService (same-transaction, append-only)
  modules/patients/  /patients (registration/, search/, records/)
  modules/practitioners/  /practitioners and /directory (profiles/, schedules/, directory/, prescriber/, prescription-templates/, signatures/)
  modules/service-catalog/  /services (the price list) + the default service every clinic starts with
  modules/appointments/  /appointments and /patients/:patientId/appointments (booking/, lifecycle/, queries/)
  modules/encounters/    /encounters and /patients/:patientId/encounters: consultations (starting/, drafting/, vital-signs/, diagnoses/, prescriptions/, lifecycle/, records/)
  modules/reference/     /icd10-codes: global, read-only reference data (icd10/: search, the CDC order-file parser, the loader behind `npm run icd10:load`); unscoped client, read-only grant (ADR-0019)
  modules/auth/      controllers + throttle rules; session/ (tokens, sessions, refresh, cookie, JwtAuthenticator), password/ (hasher, policy), flows/ (login, recovery, setup, change, email change, invitation acceptance, switch tenant)
  modules/users/     /me (GET, PATCH), /me/memberships, /me/sessions, POST /me/password, POST /me/email
  modules/members/   /members (administration/: query, admin service, membership.policy) and /invitations (invitations/); tenant client only
  modules/admin/     platform-admin API /admin/tenants, /admin/users (@PlatformAdmin, unscoped client) + grant-platform-admin (script only)
  modules/mail/      transactional-outbox email (MailQueue, mail classes, outbox handler)
  modules/maintenance/  nightly cleanup job
  modules/access-control/  permission catalog + system role templates; GET /roles, GET /permissions
  generated/prisma/  generated client (gitignored)
```

## Request lifecycle

1. `requestIdMiddleware` (raw Express, before body parsers) sets `req.requestId` and `X-Request-Id`.
2. Access-log middleware (one line per request: method, path **without query**, status, duration, request id).
3. Helmet (strict CSP; relaxed only on `/api/docs`), `Cache-Control: no-store` on the routes listed in [api-conventions.md](api-conventions.md), CORS, JSON body parser (1 MB), cookie parser.
4. `requestContextMiddleware` (mounted by `TenancyModule.configure`, i.e. AFTER the body parsers) opens the AsyncLocalStorage context with the request id and IP. It cannot live in `applyAppSetup`: Node loses the context across the socket events body-parser waits on.
5. Global guards, in order: `ThrottlerGuard` (rate limits, before authentication) -> `AuthGuard` (`JwtAuthenticator`: token + session re-check -> user, session, active tenant, platform role) -> `PlatformAdminGuard` (only `@PlatformAdmin()` routes: platform admins pass) -> `TenantGuard` (verified membership -> tenant, permissions) -> `PermissionsGuard` (deny by default). `@Public()` skips everything after the throttler; `@TenantNotRequired()` and `@PlatformAdmin()` skip the last two.
6. Routing under `/api/v1` (version-neutral for health) -> validation pipe -> handler.
7. Any failure -> `AllExceptionsFilter` -> standard error shape. Unmatched routes -> `applyPostInit` handler.

Authentication, sessions, email and the outbox are described in [authentication.md](authentication.md). Mail runs through the transactional outbox: services queue a message in their own transaction and a relay in the API process delivers it after commit. See also `docs/multitenancy.md` and `docs/authorization.md`.
