# ADR-0014: Authorization stays on our own guards and policy functions; `@nestjs/authorization` not adopted

Status: **Accepted** (2026-11-23, plans/03 D10). Evidence: `plans/03-d10-authorization-evaluation.md`. Re-evaluation: `TODO-LATER L-27` (`later.md`).

## Context

Phase 4 adds per-record rules (member administration first, clinical rules in Phase 5). NestJS offers `@nestjs/authorization` (0.1.4, first published 2026-09-29): policy classes with boolean abilities, run by a global guard (`@Can()`) and by `AuthorizationService`. We already have a deny-by-default guard chain (`AuthGuard` → `TenantGuard` → `PermissionsGuard`), a tenant-scoped Prisma client and composite foreign keys.

## Decision

Do not adopt `@nestjs/authorization`. Keep the guard chain and the tenant-scoped data layer. Per-record rules are **pure functions** in the module that owns the data: they take what the service loaded and return `ErrorCode | null`, and the service throws `DomainError(code)`.

## Reasons (verified in the M1 spike)

- **Tenant isolation:** it has no tenant concept, and query scopes for multi-tenancy were declined (GitHub #68, *not planned*). Our isolation would stay where it is, so the package covers none of the highest-risk area.
- **Conflicting deny-by-default:** with its global guard on, every existing route (`@Public()`, `@TenantNotRequired()`, `@RequirePermissions()`) is denied until it also carries `@Can()` or `@Can.Anyone()`. With the guard off, a route-level `@Can()` is silently not enforced.
- **Import order:** its guard's position follows module import order. A wrong order only logs an error for our guard names and makes every caller look like a guest (401).
- **Generic errors:** denials are generic 401/403. Policies cannot produce our domain codes (`LAST_OWNER`, `OWNER_REQUIRED`, `CONFLICT`). Route-level record checks answer 403 for another clinic's record, while our rule is 404.
- **Maturity:** it is 0.x and about eight weeks old.

## Consequences

- We keep maintaining the guard code and the policy convention; e2e tests and the role × endpoint matrix check that services call their policies.
- No `can()` helper or denial-event stream comes for free; we add small equivalents only if a feature needs them.

## Revisit when

The package reaches 1.0 **and** can defer route deny-by-default to existing guards or recognise existing metadata; or it gains query scopes or a tenant hook; or we add a transport (GraphQL, WebSockets, MCP, AI agents) where its transport-agnostic checks would save real work.
