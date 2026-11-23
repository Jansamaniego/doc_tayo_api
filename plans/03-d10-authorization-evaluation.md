# D10 Evaluation — Our Authorization vs `@nestjs/authorization` (Phase 4, M1 spike)

> **Parent:** [`03-user-management-and-authorization.md`](03-user-management-and-authorization.md) §2.1 and decision D10.
> **Status:** Evaluation complete. **D10 approved on 2026-11-23: not adopted** ([ADR-0014](../docs/adr/0014-authorization-own-guards.md), Accepted).
> **Date:** 2026-11-23. Package evaluated: `@nestjs/authorization` **0.1.4** (latest on npm that day).

Labels used below: **(verified: source)** = read in this repository or in the package's published code; **(verified: spike)** = observed by running the spike; **(verified: registry/GitHub)** = from npm or the GitHub API; **(docs)** = stated by docs.nestjs.com, not independently tested; **(unverified)** = not checked.

---

## 1. Executive summary

`@nestjs/authorization` is a well-built, small, first-party package that does one thing: **boolean "may this user do X (to this record)?" checks**, as policy classes run by a global guard and by an injectable service. It works on our stack: ESM, NestJS 12.4.2, TypeScript 6, Node 24. It can read our user through a `getUser` hook, and it coexists with our guards if it is imported after them **(verified: spike)**.

It does **not** do the parts of authorization that matter most here:

- **Tenant isolation:** the package has no tenant concept. The request for query scopes "for multi-tenancy" (GitHub #68) was closed as *not planned* **(verified: GitHub)**.
- **Deny-by-default for our route categories:** its own deny-by-default does not recognize our `@Public()`, `@TenantNotRequired()` or `@RequirePermissions()`. With its global guard on, every one of our current routes is denied until it carries an extra `@Can()` or `@Can.Anyone()` **(verified: spike)**.
- **Our error contract:** every denial becomes a generic `401`/`403`, so domain codes (`LAST_OWNER`, `OWNER_REQUIRED`, `CONFLICT`) cannot come from a policy. A route-level record check answers `403` for another clinic's record, where our convention is `404` **(verified: spike)**.

Adopting it would add a second authorization system beside ours, not replace one. Its two safe configurations are:

- **Global guard on:** double declarations on every route.
- **Global guard off:** route-level `@Can()` silently does nothing (only a startup log line).

What it would give us (named policy classes, `can()` flags for the UI, denial events) is small compared with pure policy functions, which plans/03 §7.1 already specifies.

**Recommendation:** keep our guards and adopt the planned pure policy functions (Option A). Do not adopt `@nestjs/authorization` now. Revisit under the conditions in §9.

---

## 2. Our existing authorization architecture (verified: source)

### 2.1 Components

| Piece | File | Responsibility |
|---|---|---|
| `RequestContext` | `src/context/request-context.ts` | AsyncLocalStorage store: `userId`, `sessionId`, `activeTenantId`, then (after verification) `tenantId`, `membershipId`, `permissions`. Singleton provider; `requireTenant()` throws if a tenant path runs without `TenantGuard`. |
| Context middleware | `src/context/request-context.middleware.ts` | Opens the store per request. Mounted by `TenancyModule.configure()` **after** the body parsers (ALS is lost across body-parser's socket events otherwise). |
| `Authenticator` seam | `src/common/auth/authenticator.ts` | `authenticate(req) → Principal \| null`. Production binding `JwtAuthenticator` (`src/modules/auth/session/jwt.authenticator.ts`): Bearer header only, verifies the JWT, then re-reads the session in the database **on every request**. |
| `AuthGuard` | `src/common/guards/auth.guard.ts` | Skips `@Public()`; otherwise asks the authenticator; `UNAUTHENTICATED` (401) on failure; writes the principal to `RequestContext`. |
| `TenantGuard` | `src/modules/tenancy/tenant.guard.ts` | Skips `@Public()` / `@TenantNotRequired()`; requires an active tenant (`TENANT_NOT_SELECTED`); resolves the membership with **one** raw query (`membership-resolver.ts`: membership + user + tenant + effective permissions, no caching); applies `tenantAccessError()` (`tenant-access.ts`); logs denials as security events (ids only); writes `tenantId`, `membershipId`, `permissions`. |
| `PermissionsGuard` | `src/common/guards/permissions.guard.ts` | Skips public / tenant-not-required; **deny by default**: a tenant route without `@RequirePermissions()` is `403`; all listed permissions are required. |
| Decorators | `src/common/decorators/*.ts` | `@Public()`, `@TenantNotRequired()`, `@RequirePermissions(...keys)`: metadata only (`SetMetadata`). `PermissionKey` is typed from the catalog. |
| Catalog | `src/modules/access-control/catalog.ts` | Code-defined permission keys and five role templates; a test checks the `permissions` table equals it. |
| Registration | `src/modules/tenancy/tenancy.module.ts` | `APP_GUARD` in order: `ThrottlerGuard` → `AuthGuard` → `TenantGuard` → `PermissionsGuard` (Nest runs `APP_GUARD`s in declaration/scan order). |
| Tenant data access | `src/prisma/tenant-prisma.service.ts` | Prisma client extension: injects `tenantId` from the context into every read/update/delete `where` and every create; throws with no tenant; exposes only tenant-owned delegates and `$transaction` (no raw SQL). |
| DB backstop | `prisma/schema/tenancy.prisma` | `@@unique([tenantId, id])` on every tenant-owned table and **composite foreign keys**, so a row cannot reference another tenant's row even if code is wrong. |
| Errors | `src/common/errors/to-api-error.ts`, `src/common/filters/all-exceptions.filter.ts` | `DomainError(code)` → catalog status and code; a Nest `HttpException` 401/403 → `UNAUTHENTICATED`/`FORBIDDEN`. |
| Route registry test | `test/route-registry.e2e-spec.ts` | Every route is exactly one category: public (pinned list), tenant-not-required, or tenant-scoped **with** permissions; with self-tests. |

### 2.2 Per-record authorization today

- **Tenant isolation is structural, not a rule:** `BranchesService.getBranch()` (`src/modules/branches/branches.service.ts`) does `db.branch.findUnique({ where: { id } })` on the tenant client, so another clinic's id simply is not found, giving `404 NOT_FOUND`.
- **Record-level business rules are inline in services** today (for example `ROLE_NOT_ASSIGNABLE` in `src/modules/members/invitations.service.ts`). There is **no** policy abstraction yet: the "pure policy function" pattern is specified in plans/03 §7.1 and is built in Phase 4. This evaluation compares the package with that **planned** pattern plus the existing guards.

### 2.3 Request flow (tenant-scoped route, for example `PATCH /api/v1/branches/:id`)

1. `requestIdMiddleware`, then the body parsers, then `requestContextMiddleware` opens the ALS store.
2. `ThrottlerGuard` (per-IP limits).
3. `AuthGuard`, then `JwtAuthenticator`: JWT verify plus a session query; `RequestContext ← { userId, sessionId, activeTenantId }`.
4. `TenantGuard`: membership query; `tenantAccessError`; `RequestContext ← { tenantId, membershipId, permissions }`.
5. `PermissionsGuard`: `branches.manage` ∈ permissions, else `403 FORBIDDEN`.
6. `ValidationPipe`, the controller, then `BranchesService.updateBranch`, which uses the tenant client (tenant-scoped `where`, so a foreign id is a 404) and writes an audit entry in the same transaction.
7. Errors: `DomainError` or a Prisma error, through `AllExceptionsFilter`, into the standard envelope.

Two database queries authorize a tenant request (session, then membership with permissions), and nothing is cached across requests, so revocations apply on the next request.

---

## 3. Package investigation

### 3.1 Facts

| Topic | Finding | Source |
|---|---|---|
| Version history | 0.0.1 (2026-09-29), 0.1.0 (10-08), 0.1.1 (11-04), 0.1.2 (11-05), 0.1.3 (11-06), 0.1.4 (11-13). About eight weeks old. | verified: registry |
| Maintainers | `nestjscore`, `kamilmysliwiec` (Nest core). MIT. | verified: registry |
| Repository | Created 2026-09-29; 9 stars, 1 fork; open items: 2 dependency PRs and the Renovate dashboard; recent commits are mostly dependency updates; closed bugs on startup checks, `getUser` with `this`, and hybrid-app warnings (#51, #56, #58). | verified: GitHub API |
| Multi-tenancy | Issue #68 "policy scopes to filter collections (Pundit-style), e.g. for multi-tenancy": closed **not planned** on 2026-11-18, no comment. | verified: GitHub API |
| Module format | `"type": "module"`, `exports` with `import` only, so **ESM only**. Engines `node >=20.19.0`. | verified: registry |
| Peer dependencies | `@nestjs/common` and `@nestjs/core` `^12.0.0`, `reflect-metadata ^0.1.13 \|\| ^0.2.0`, `rxjs ^7.1.0`; optional: websockets, microservices, `@nestjs/authentication >=0.1.0`. **No runtime dependencies.** Ours: 12.4.2 / 0.2.2 / 7.8.2, all within range. | verified: registry, `npm ls` |
| Global guard | `forRoot({ globalGuard })`, default **true**: pushes `{ provide: APP_GUARD, useExisting: AuthorizationGuard }` (`authorization.module-definition.js`). | verified: source |
| Global interceptor | **Always** registers `{ provide: APP_INTERCEPTOR, useExisting: AuthorizationErrorInterceptor }`, even with `globalGuard: false`. It maps an `AuthorizationError` leaving a handler to `UnauthorizedException`/`ForbiddenException`. | verified: source |
| Deny by default | A handler with no `@Can()` is denied unless it or its class has `@Can.Anyone()`, or `@nestjs/authentication`'s `@Public()` (a different metadata key from ours). | verified: source (`route-checks.util.js`, `authorization.guard.js`) |
| Current user | `getUser(context)` option; default reads `request.user` (HTTP). `null`/`undefined`/`false` mean guest. | verified: source |
| Policies | `@Policy()` classes, discovered via `DiscoveryService`; **must be singletons** (startup throws for request-scoped or transient ones). Abilities are methods `(user, ...args) → boolean \| Promise<boolean>`; only a literal `true` allows; optional `before()` hook. | verified: source |
| Service checks | `AuthorizationService.can()` returns a boolean and never throws; `authorize()` throws `AuthorizationError(reason, policy, ability)`. | verified: source |
| Guard-order check | At startup: `@nestjs/authentication`'s guard after the package guard makes **startup fail**; any other guard whose **class name** matches `/auth(?!or\|z)\|jwt\|api-?key/i` after it is only **logged**. Our `AuthGuard` matches the regex. | verified: source, spike |
| Denial output | `UnauthorizedException`/`ForbiddenException`; the body does not name the ability; the docs describe no way to change the status or code. | verified: source; docs |
| Observability | `AuthorizationEvents.events$` plus a `diagnostics_channel` for denials; `can()` emits nothing. | docs; source (not exercised) |

### 3.2 What the package is designed around (docs)

- The documented setup pairs it with `@nestjs/authentication` (`request.user`, `@Public()`), which we rejected in ADR-0011.
- Record checks are made in the service after loading the record.
- The docs say: "Filter lists in the query; policies check one record at a time."
- The docs never mention multi-tenancy.

---

## 4. Spike: implementation and results

### 4.1 Setup (disposable)

- **Location:** `/tmp/claude-1000/-home-jansamaniego-doc-tayo-doc-tayo-api/12833a40-eef5-4e3e-8646-9b1eac1690b9/scratchpad/spike-authz/` (outside the repository). The package's unpacked source, read for §3, is in `.../scratchpad/pkg-src/`; GitHub API responses are `.../scratchpad/gh-*.json`. **Delete all three after the evaluation**; nothing was added to the repository, its `package.json`, the schema or the configuration.
- **Versions:** `@nestjs/common`, `@nestjs/core` and `@nestjs/platform-express` 12.4.2; `reflect-metadata` 0.2.2; `rxjs` 7.8.2; TypeScript 6.0.3; `@types/node` 24.19.2; Node 24.22.2; `@nestjs/authorization` 0.1.4. The compiler options are those of our `tsconfig.json` (`nodenext`, strict, `noUncheckedIndexedAccess`, decorators with metadata).
- **Our side:** `AuthGuard`, `TenantGuard`, `PermissionsGuard`, `RequestContext`, the decorators and the filter's status mapping were copied close to verbatim. The JWT authenticator and the Prisma membership resolver became header-based and in-memory stubs. Every lookup is `async` with a timer, standing in for a query.
- **Fixtures:** Clinic A, Clinic B and user M (nurse in A, doctor in B), plus draft and final notes.
- **Package side:** `AuthorizationModule.forRoot({ getUser })`, where `getUser` reads **our** `RequestContext`, and a `NotePolicy` (injecting `RequestContext`) with:
  - `read`
  - an async per-record `amend`: same tenant, author only, draft only, plus an async "clinic setting" lookup
  - a route-level `amendById` that loads the record itself
- **Variants:**
  - V1: package imported after our guards, global guard on
  - V2: package imported before our guards
  - V3: global guard off
- **Not covered:** no PostgreSQL or Prisma in the spike, since isolation is our Prisma extension and composite foreign keys, which the package does not touch. Throttler and Swagger were also left out.

### 4.2 Results: 22 tests, all passed (`node --test`)

| # | Scenario | Observed |
|---|---|---|
| 1 | ESM import, strict compile, boot on Node 24 / Nest 12.4.2 | Works; no interop issues. |
| 2 | Guard order (V1) | `AuthGuard > TenantGuard > PermissionsGuard > package getUser > policy`. Our chain runs first because of module scan order. |
| 3 | Our `@Public()` `/health`, no `@Can()` (V1) | **401 UNAUTHENTICATED from the package.** Our public routes break. |
| 4 | `@TenantNotRequired()` `/me`, no `@Can()` | **403** from the package. |
| 5 | Route with `@RequirePermissions` only (all production tenant routes today) | **403** from the package. Startup logs `AuthorizationGuard denies every call to … health, me, permOnly`. |
| 6 | `@Can.Anyone()` added | Passes; our checks still apply (`TENANT_NOT_SELECTED` without a tenant). |
| 7 | `PermissionsGuard` denies | Our `FORBIDDEN`; the package guard never runs. |
| 8 | Service-level `authorize()` after a **tenant-scoped** load | Author 200; another doctor 403 (package exception, then our filter, `FORBIDDEN`); another clinic's id **404** (from the scoped load, not the policy). |
| 9 | Finalized note via the package | Only **403**. A policy cannot return 409 or a domain code. |
| 10 | The same rule as a pure function + `DomainError` (Option A) | 200 / `FORBIDDEN` 403 / `CONFLICT` 409 / `NOT_FOUND` 404: the precise codes our catalog needs. |
| 11 | **Unscoped** load + policy tenant check | Another clinic's record **403**, unknown id **404**, so **record existence leaks**; isolation depends on every policy remembering the tenant check. |
| 12 | Route-level `@Can()` with a route param, async lookup in the policy | Works (200/403), but another clinic's id and an unknown id both answer **403**, not our 404 convention. Arguments are read before pipes, so they are unvalidated (docs). |
| 13 | `can()` flag | `true`/`false`, no throw. |
| 14 | User M | Clinic B role applies only in B; A's records not found from B. |
| 15 | Queries per amend request | 4 with the package, 4 with the pure function; the package adds no queries by itself. |
| 16 | Micro-benchmark (indicative only, one machine, in-process) | `AuthorizationService.can()` about **3.1 µs per check** (200,000 checks, 620 ms) against about 0 for a direct function; negligible next to one query (milliseconds). No HTTP load test was run. |
| 17 | V2: package imported **before** our guards | Startup **only logs** an error (name heuristic: "AuthorizationGuard runs before AuthGuard … import TenancyModule before AuthorizationModule") and the app starts. A valid nurse then gets **401** on a `@Can()` route, because the package runs first, sees a guest and denies before our `AuthGuard` runs. A wrong import order is an outage, caught only by a log line. |
| 18 | V3: `globalGuard: false` | Our routes behave exactly as today. |
| 19 | V3: route-level `@Can()` | **Silently not enforced**: a non-author amended the note (200). Startup logs `@Can() is not enforced on …`; nothing fails. |
| 20 | V3: service-level `authorize()` | Still 403/200 (the interceptor is always registered). |

---

## 5. Pros and cons

### Option A: our guards + planned pure policy functions

**Pros**

- **Tenant isolation lives below authorization.** The scoped client plus composite foreign keys make "another clinic's record" not found (404) without any rule having to remember it. It is the property the master plan calls highest priority, and no policy can forget it.
- **One deny-by-default system with a tested route registry.** Every route is exactly one category, so there is nothing to keep in sync.
- **Precise error codes** (`LAST_OWNER`, `OWNER_REQUIRED`, `SELF_ACTION_FORBIDDEN`, `CONFLICT`) straight from the policy result. Our frontend contract (`ErrorCode` enum in `openapi.json`) depends on this.
- **Permissions and membership re-read per request in one query.** Policies get them from `RequestContext` with no extra lookups.
- **Pure functions are trivially unit-tested** (no Nest module, no DI) and typed by our own types; no magic discovery.
- **No new dependency** and no 0.x pin.

**Cons**

- **The per-record pattern does not exist yet.** It has to be built and kept consistent by convention (plans/03 §7.1); nothing enforces that a service calls its policy, apart from the e2e tests.
- **No built-in `can()` helper for UI flags or denial events.** We would write small equivalents if needed, for example a `canX()` function used by a response mapper.
- **We own the code:** guard-order and metadata conventions are our responsibility. They are small and tested, but not shared with the ecosystem.

### Option B: `@nestjs/authorization` 0.1.4

**Pros**

- **First-party, small, no runtime dependencies,** ESM, Nest 12; it worked first time with our `getUser` (verified).
- **Async abilities with injected services; `can()` and `authorize()`; deny by default;** startup checks for misspelled abilities and missing policies (fail fast).
- **Transport-agnostic** (HTTP, GraphQL, WebSockets, microservices, MCP, AI agents) if we ever add those.
- **Denial events and a diagnostics channel**, useful for security monitoring.
- **Literal-`true`-only allow and fail-closed guest handling** are careful security choices.

**Cons**

- **No tenant concept, and scopes are refused.** Isolation would still be our extension and foreign keys, so the package covers none of the highest-risk area (#68 closed *not planned*).
- **A second deny-by-default system** that does not know our decorators.
  - Global guard on: every route needs `@Can()` or `@Can.Anyone()` **and** our decorators, so two declarations can drift, and the route registry would need a second dimension.
  - Global guard off: route-level `@Can()` is silently unenforced (spike #19).
- **Guard ordering depends on module import order.** A mistake only logs (our guard is not the `@nestjs/authentication` one) and turns into 401s for everyone (spike #17).
- **Generic 401/403 only.** Domain codes need a second mechanism, and route-level record checks give 403 for foreign ids (spike #11, #12), against our 404 rule (master plan §5.2).
- **Always installs a global interceptor**, and its documentation assumes `@nestjs/authentication` (rejected in ADR-0011).
- **Policies must be singletons and receive the user as an argument.** That works with our ALS context, but per-request data must be threaded through.
- **Eight weeks old, 0.x, small adoption.** The API can change in minor versions; bugs were being found and fixed weekly in November 2026.

---

## 6. Side-by-side comparison

| Criterion | A: ours (+ planned policy functions) | B: `@nestjs/authorization` 0.1.4 |
|---|---|---|
| NestJS 12 compatibility | Native (it is our code on 12.4.2). | Peers `^12`; worked on 12.4.2 (verified). Newer 12.x not tested here. |
| Global guards | One ordered chain in one module; route registry test. | Adds an `APP_GUARD` (default) **and** an `APP_INTERCEPTOR` (always). Order = import order; misorder only logged for our guard names. |
| Per-record authorization | Scoped load (404) + pure policy returning a domain code. | Boolean ability after a load. Foreign ids are 403 unless the load is scoped by us. |
| Tenant isolation | Structural: extension + composite FKs. | None (out of scope by design). |
| Async rules | Service awaits what the rule needs, then calls the pure function. | Abilities may be async and inject services. |
| Flexibility | Any return type (error codes, reasons). | `true` or deny; reason only `unauthenticated`/`forbidden`. |
| Maintainability | One system, one registry, conventions documented. | Two declaration systems per route, or silent gaps with the guard off. |
| Scalability (codebase) | Policies grow per module; no central registry. | Policy classes grow per module; discovery at boot. Comparable. |
| Performance | No overhead beyond the two guard queries. | About 3 µs per check in process; no extra queries (verified). Not a deciding factor. |
| Type safety | Typed `PermissionKey`, typed policy inputs. | Ability names and arguments typed from the policy (good). |
| Testability | Pure functions: plain unit tests; e2e for wiring. | `overrideProvider`, direct construction; still needs DI for the guard path. |
| Complexity | Small; no new concepts. | New concepts (policies, abilities, `@Can`, `before()`, events) on top of ours. |
| Security | Single deny-by-default; isolation not rule-dependent; precise codes. | Careful internals, but adds misconfiguration modes (#17, #19) and 403-for-foreign-id. |
| ESM | Native. | ESM only; works (verified). |
| Maturity | Our tested code; we maintain it. | 0.1.4, 8 weeks, 9 stars, Nest core maintainers, active. |

---

## 7. Weighted scorecard (1–10; weights reflect the emphasis requested)

| Criterion | Weight | A | B | Why |
|---|---|---|---|---|
| Security | 25% | 8 | 5 | A: one deny-by-default system, isolation independent of rules; minus 2 because the per-record pattern is not built yet. B: sound internals, but two new misconfiguration modes, 403 leaks for foreign ids in its natural route-level form, and a guard-order check that only logs for us. |
| Multi-tenancy | 15% | 9 | 3 | A is built around it. B has no concept of it and declined scopes; the 3 is for not getting in the way when imported in the right order. |
| Per-record authorization | 15% | 8 | 6 | Both handle ownership, relationships and async inputs. B returns only booleans; A returns the domain code the API contract needs. A minus 2: still to be built. |
| Maintainability | 15% | 8 | 5 | B means double declarations or silent non-enforcement, and a second registry dimension. |
| Compatibility (Nest 12, ESM, our auth seam) | 15% | 10 | 7 | B works, but conflicts with our decorators and assumes `@nestjs/authentication`. |
| Testability | 5% | 9 | 7 | Pure functions versus DI-wired policies (both fine). |
| Complexity | 5% | 9 | 5 | B adds a layer of concepts without removing any of ours. |
| Package maturity / ownership | 5% | 7 | 3 | A: our code, our maintenance burden. B: 0.x, eight weeks old. |
| **Weighted total** | 100% | **8.5** | **5.2** | |

---

## 8. Risks and limitations

**Of this evaluation**

- **No PostgreSQL or Prisma in the spike.** Isolation was modelled by scoped and unscoped in-memory lookups. This is sound because the package never touches data access, but it is not an end-to-end test.
- **Not tested:** `ThrottlerGuard` in the chain; `@nestjs/authentication` together with the package; the docs' claims about `useGlobalGuards()` and request-scoped guards; NestJS 12.5 and 12.6 (released after our 12.4.2); denial events.
- **The benchmark is an in-process micro-benchmark** on one machine, indicative only; no HTTP load test was run.
- **Option A's per-record part is a plan, not code.** Its scores assume plans/03 §7.1 is built as specified and tested.

**Of Option A**

- **Convention risk:** a service could forget to call its policy. Mitigations: the per-module e2e cases in plans/03 §11 and the role × endpoint matrix.
- **We maintain guard and metadata code.** It is small and covered by unit, e2e and route-registry tests.

**Of Option B (if adopted later)**

- Minor-version API changes while it is 0.x.
- Import-order outages.
- Unenforced `@Can()` with the global guard off.
- Two declaration systems drifting apart.
- The 403-vs-404 convention break.

---

## 9. Recommendation

1. **Recommended approach:** Option A. Keep `AuthGuard` → `TenantGuard` → `PermissionsGuard`, the scoped client and composite foreign keys, and build the pure policy functions of plans/03 §7.1.
2. **Is the package better than ours?** Not for this project. It is a good general-purpose policy runner, but our hardest requirement (tenant isolation with 404 semantics and precise domain errors) is outside its design.
3. **Does it solve something we cannot solve efficiently?** Not today. Its distinctive features (transport-agnostic checks for GraphQL, WebSockets, MCP and agents; denial events; `can()` flags) are either unused here or a few lines with pure functions.
4. **Simpler or more complex?** More complex: it adds a parallel declaration system and a global interceptor, and removes nothing.
5. **Long-term implications:**
   - **A:** we maintain about 150 lines of guard code plus policies. The security properties are tested in this repository and do not depend on an external 0.x API.
   - **B:** we would follow a young API, keep two systems in step, and depend on import order.
6. **Revisit the package when one of these holds:**
   - it reaches 1.0;
   - **and** it can recognise existing route metadata, or delegate deny-by-default to our guards;
   - or it adds query scopes or a tenant hook (#68 reopened);
   - or we add a second transport (GraphQL, WebSockets, MCP tools, AI agents) where its transport-agnostic `getUser` and checks would save real work.

---

## 10. D10 decision (approved 2026-11-23)

> **D10 — Do not adopt `@nestjs/authorization` 0.1.4.** Keep the existing guard chain and the tenant-scoped data layer, and implement per-record rules as pure policy functions in the owning module (plans/03 §7.1), returning catalog error codes. Recorded in ADR-0014 (Accepted). Revisit under the conditions in §9.6: `TODO-LATER L-27`.

