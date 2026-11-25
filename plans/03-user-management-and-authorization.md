# Plan 03 — User Management & Authorization (Master Plan Phase 4)

> **Parent:** [`../plan.md`](../plan.md) (source of truth). This plan implements **Phase 4 — User Management & Authorization** only.
> **Status:** **Implemented (2026-11-23).** Decisions in §16 (all answered, D10 included). Deviations from this plan are listed in §18 (As Built); where the body below and the code differ, §18 and the code win.
> **Builds on:** [`01-multitenancy.md`](01-multitenancy.md) and [`02-authentication.md`](02-authentication.md) (both implemented).

Statements marked **(verified)** were checked against the repository on 2026-11-23. Everything else is a design decision, or an assumption that the M1 spike must confirm.

---

## 1. Goal

Let clinics run their own staff without help, and let the platform operator provision and control clinics and accounts over HTTP:

- tenant admins see their members, change their roles, suspend, reactivate and remove them, and manage open invitations;
- a clinic can never lose its last owner;
- every user can edit their own profile and change their email address safely;
- platform admins create clinics, change a clinic's status and deactivate accounts through `/api/v1/admin/*`, without gaining access to clinic data;
- a single table-driven test proves what each default role can and cannot do on every tenant-scoped route.

---

## 2. Baseline (verified): already built, not part of this phase

These master-plan Phase 4 items were delivered earlier and are **not** repeated here:

| Item | Delivered in | Where |
|---|---|---|
| Permission catalog, role templates, five system roles per tenant | Phase 2 | `src/modules/access-control/catalog.ts`, `TenantOnboardingService` |
| `roles`, `role_permissions`, `membership_roles` tables (several roles per membership possible) | Phase 2 | `prisma/schema/tenancy.prisma` |
| `PermissionsGuard` (deny by default) and `@RequirePermissions()` | Phase 2 | `src/common/guards/` |
| Route-registry test: every route is public, tenant-not-required, or tenant-scoped with permissions | Phase 2 | `test/route-registry.e2e-spec.ts` |
| Permissions and statuses read on every request, so changes apply on the next request | Phase 2 | `PrismaMembershipResolver` (one query, no caching), `tenantAccessError` (`tenancy/tenant-access.ts`): only an active user with an **active** membership of an active tenant passes |
| Invitations: create, resend, accept; permission `members.invite` (owner, clinic_admin); the owner role cannot be invited (`ROLE_NOT_ASSIGNABLE`) | Phase 3 | `modules/members/invitations.service.ts`, `modules/auth/flows/invitation-acceptance.service.ts` |
| Accepting an invitation reactivates a `removed` membership and replaces its roles | Phase 3 | `InvitationAcceptanceService.joinTenant` |
| One open invitation per email per tenant (partial unique index) | Phase 3 | migration `20261119000000_authentication` |
| `TenantOnboardingService.onboard(input, actor)` and `TenantLifecycleService.suspend/reactivate/deactivate(tenantId, actor)`, both audited, **no HTTP endpoint** | Phase 2–3 | `modules/tenants/` |
| `users.platform_role` (`none`, `platform_admin`), read by nothing yet | Phase 2 | `prisma/schema/identity.prisma` |
| Session revocation reasons `user_deactivated` and `admin` exist in the enum but nothing uses them yet | Phase 3 | `SessionRevokedReason` |
| The authenticator rejects a non-`active` user on every request | Phase 3 | `JwtAuthenticator` / `SessionService.findActive` |
| Pagination helpers (`DEFAULT_PAGE_SIZE` 20, `MAX_PAGE_SIZE` 100, `pageMeta`) | Phase 1 | `src/common/dto/pagination.ts` |

Facts that shape the design:

- `TenantPrismaService.$transaction(fn, options)` accepts only `maxWait` and `timeout` today (no isolation level). See §7.2.
- `members` may use only `TenantPrismaService` (Prisma-access allow-list); `admin` is already named as a future member of the allow-list in master plan §3.4.
- There is no `phone` column on `users`, and `user_tokens` has no column for a pending new email.

### 2.1 Package to evaluate

`@nestjs/authorization` (master plan §2 schedules its evaluation for Phase 4). It is **not adopted** unless the M1 spike shows it fits without a second guard chain. The questions M1 answers:

- Does it work alongside our `AuthGuard` → `TenantGuard` → `PermissionsGuard` chain and `RequestContext`, or does it register its own global guard (the reason `@nestjs/authentication` was rejected, ADR-0011)?
- Can it express per-record policies (§7.1) more simply than pure policy functions, and test them without HTTP?
- Version, maturity (0.x?), ESM support and peer dependencies on NestJS 12.

The result is recorded as D10 (adopt, or keep our own guards and policies) before M3; if it is not adopted, an ADR records why, as ADR-0011 did for authentication.

---

## 3. Scope

### 3.1 In scope

1. Permissions `members.read` and `members.manage` (migration + catalog + templates).
2. The resource-policy pattern (pure policy functions), first used by member administration.
3. Members: list, get, change roles and job title, suspend, reactivate, remove. Last-owner invariant and owner-only rules.
4. Roles and permissions: read-only listing for the member screens.
5. Invitations: list and revoke.
6. Profile: `PATCH /me`; email change with a verification link (`POST /me/email`, `POST /auth/email/verify`).
7. Platform admin: `@PlatformAdmin()`, `PlatformAdminGuard`, route-registry category; tenant create/list/get/status; user list/get/status; a script that grants the platform role.
8. The role × endpoint matrix test over every tenant-scoped route.
9. Audit entries for every mutation above.

### 3.2 Out of scope

| Item | Where |
|---|---|
| Creating or editing custom roles, editing a role's permissions | `TODO-LATER L-04` (master plan §5.1, §13) |
| A member leaving a clinic by themselves | `TODO-LATER L-03` (D5) |
| Admin-triggered password-reset email for a member (assisted reset) | `TODO-LATER L-02` (D9) |
| Owner transfer as a dedicated flow | Covered by role assignment (an owner grants `owner` to another member, then may drop their own) |
| Staff directory for clinical screens (doctors list) | Phase 5 (practitioner profiles) |
| Branch-restricted memberships | `TODO-LATER L-08` |
| Platform-admin MFA | `TODO-LATER L-06` (recorded as a risk in §17) |
| Tenant data export, purge | Phase 6 / retention job |
| Audit log query API | Phase 6 |

---

## 4. Data Model

Two migrations: `20261123000000_user_management` (below) and `20261123000100_email_changed_session_reason` (adds `email_changed` to `session_revoked_reason`, for the sessions an email change ends).

| Change | Detail |
|---|---|
| `permissions` rows | Insert `members.read` and `members.manage`; grant both to the `owner` and `clinic_admin` system roles of **existing** tenants (the pattern in `docs/authorization.md`). |
| `user_token_type` enum | Add `email_change`. |
| `user_tokens.new_email` | `text NULL`. Set only for `email_change` tokens (check constraint: `new_email IS NOT NULL` exactly when `type = 'email_change'`). |

No new tables. Membership status already has `active`, `suspended`, `removed` (verified). `removed_at` exists; suspension needs no extra column.

---

## 5. Permissions and Default Roles

| Permission | owner | clinic_admin | doctor | nurse | receptionist | Used by |
|---|---|---|---|---|---|---|
| `members.read` (new) | yes | yes | | | | `GET /members*`, `GET /invitations`, `GET /roles`, `GET /permissions` |
| `members.manage` (new) | yes | yes | | | | `PATCH /members/:id`, member status actions |
| `members.invite` (exists) | yes | yes | | | | create, resend and (new) revoke invitations |

Owner-only rules on top of permissions (policy, §7.1): only an **owner** may grant or remove the `owner` role, or change the status of a member who holds it. A clinic admin therefore cannot demote or remove an owner.

---

## 6. Endpoints

All tenant-scoped unless marked. Responses use the existing envelopes (`{ data }`, `{ data, meta }`); every endpoint gets a response DTO and joins `docs/openapi.json`.

### 6.1 Members (`modules/members`)

| Method and path | Permission | Behaviour |
|---|---|---|
| `GET /members?status=&q=&page=&pageSize=` | `members.read` | Members of the active tenant: `membershipId`, `userId`, `email`, `fullName`, `status`, `jobTitle`, `roles: [{ key, name }]`, `joinedAt`. Default excludes `removed`; `status` filters; `q` matches name or email (case-insensitive contains). Ordered by `fullName`. |
| `GET /members/:membershipId` | `members.read` | One member; a foreign or unknown id is `404`. |
| `PATCH /members/:membershipId` | `members.manage` | Body `{ roleIds?, jobTitle? }`. `roleIds` replaces the set (1–5 distinct ids of this tenant's roles); an empty body is a `200` no-op, like `PATCH /tenant`. |
| `POST /members/:membershipId/suspend` | `members.manage` | `active` → `suspended`. `204`. |
| `POST /members/:membershipId/reactivate` | `members.manage` | `suspended` → `active`. `204`. |
| `POST /members/:membershipId/remove` | `members.manage` | `active`/`suspended` → `removed`, sets `removed_at`, keeps the row and its roles for history. `204`. Coming back is by a new invitation (already supported). |

Status changes are action sub-resources (master plan §7.1), not a `status` field in `PATCH` (D2). A transition from the wrong state is `409 CONFLICT`.

### 6.2 Roles and permissions (`modules/access-control`)

| Method and path | Permission | Behaviour |
|---|---|---|
| `GET /roles` | `members.read` | The tenant's roles: `id`, `key`, `name`, `isSystem`, `permissions: string[]`, `assignable` (false for `owner` unless the caller is an owner). |
| `GET /permissions` | `members.read` | The code catalog: `key`, `description`. |

### 6.3 Invitations (`modules/members`, additions)

| Method and path | Permission | Behaviour |
|---|---|---|
| `GET /invitations?status=pending\|accepted\|revoked\|expired&page=&pageSize=` | `members.read` | `id`, `email`, `role { key, name }`, `invitedBy { membershipId, fullName }`, `expiresAt`, `acceptedAt`, `revokedAt`, derived `status`. Never the token or its hash. Default `pending` (the status name invitations already used). |
| `POST /invitations/:invitationId/revoke` | `members.invite` | Sets `revoked_at` on an open invitation; the emailed link then fails with `TOKEN_INVALID` (acceptance already checks `revokedAt`, verified). Accepted or already revoked: `409 CONFLICT`; an expired one may be revoked (it still holds the one-open-invitation slot). `204`. |

### 6.4 Current user (`modules/users`, authenticated, no tenant required)

| Method and path | Behaviour |
|---|---|
| `PATCH /me` | Body `{ fullName? }` (a phone field is `TODO-LATER L-01`, D3). Returns the updated profile (`GET /me` shape). |
| `POST /me/email` | Body `{ newEmail, currentPassword }`. Wrong password: `400 PASSWORD_INCORRECT` (field code, as in `POST /me/password`). Otherwise **always `202`**: if the address is free, an `email_change` token (30 minutes, single use) is emailed to the **new** address; if it is taken, nothing is sent (no enumeration). Throttled per user like `POST /me/password`. |
| `POST /auth/email/verify` (public) | Body `{ token }`. Consumes the token, re-checks the address is still free (else `409 CONFLICT_UNIQUE` via the unique index), sets `email` and `email_verified_at`, revokes **every** session of the user (reason `email_changed`; the endpoint is public, so there is no current session to keep), and emails a notice to the **old** address. A deactivated account cannot complete it. `204`. Throttled like the other public token endpoints. |

### 6.5 Platform admin (`modules/admin`, `@PlatformAdmin()`)

| Method and path | Behaviour |
|---|---|
| `POST /admin/tenants` | Body `{ name, slug, ownerEmail, ownerFullName, timezone? }` → `TenantOnboardingService.onboard` with the admin as actor. `201` with the tenant. Taken slug: `409 CONFLICT_UNIQUE`. |
| `GET /admin/tenants?status=&q=&page=` | Tenant list: `id`, `name`, `slug`, `status`, `createdAt`, member count. No clinical data. |
| `GET /admin/tenants/:tenantId` | One tenant plus its owners (name, email). |
| `PATCH /admin/tenants/:tenantId/status` | Body `{ status: active \| suspended \| deactivated }` → `TenantLifecycleService`. Disallowed transition: `409 CONFLICT`. `204`. |
| `GET /admin/users?q=&status=&page=` | Users by email or name: `id`, `email`, `fullName`, `status`, `platformRole`, `membershipCount` (not removed). |
| `GET /admin/users/:userId` | The same fields for one user. |
| `PATCH /admin/users/:userId/status` | Body `{ status: active \| deactivated }`. Deactivation revokes every session (`user_deactivated`) in the same transaction. A `pending` user cannot be activated here (they need the setup or invitation link). An admin cannot change their own status (`403 SELF_ACTION_FORBIDDEN`). Already in that status: `409 CONFLICT`. `204`. |

Granting the platform role is **not** an endpoint (D7): `npm run admin:grant -- <email>` (a script like `seed-dev.mjs`, audited, works in every environment because it needs shell and database access). The dev seed also creates `admin@doctayo.test` as a platform admin.

---

## 7. Rules and Mechanics

### 7.1 Resource-policy pattern

Master plan §5.2 step 5. Policies are **pure functions** in the module that owns the data, with no database access:

```ts
// modules/members/membership.policy.ts (planned)
export function canChangeMember(actor: ActorView, target: MemberView, change: MemberChange): ErrorCode | null
```

The service loads what the policy needs (the actor's and the target's role keys, the tenant's active-owner count), calls the policy, and throws `DomainError(code)` on a non-null result. Policies get unit tests with every combination; the e2e tests prove the service calls them. Phase 5 follows the same shape (`EncounterPolicy`, ...). This is documented in `docs/authorization.md`.

Member rules:

| Rule | Error |
|---|---|
| The actor's own membership cannot be suspended, removed or have its roles changed through these endpoints (D5) | `403 SELF_ACTION_FORBIDDEN` (new) |
| Granting or removing `owner`, or changing the status of a member who holds `owner`, needs the actor to hold `owner` | `403 OWNER_REQUIRED` (new) |
| The change would leave the tenant with no **active** member holding `owner` | `409 LAST_OWNER` (new) |
| A role id that is not this tenant's | `404` (like every foreign id) |
| Roles of a `removed` member cannot be changed | `409 CONFLICT` |

With the self-action rule, an owner can only lose the owner role through another owner, so "last owner" is reached by suspension or removal of another owner, or by two owners acting on each other at the same time (§7.2).

### 7.2 Concurrency of the last-owner check

Two owners demoting each other in parallel would each see "one other owner remains" and both succeed (write skew). Built (D4): **every** member-administration transaction runs at **`Serializable`** isolation (they are low-traffic, and one rule for all is simpler than deciding which ones touch an owner). PostgreSQL aborts one of two conflicting transactions; the service retries (up to three attempts in total, then `409 CONFLICT`), and the retried request re-reads the facts. With the self rule, the loser's own owner role is usually what changed, so it gets `OWNER_REQUIRED`; `LAST_OWNER` is the backstop. `TenantPrismaService.$transaction` accepts `isolationLevel` (a pass-through); `members` has no raw SQL. The serialization failure arrives as `P2034` or as a raw `DriverAdapterError` with `cause.originalCode = '40001'` (§17a); both are recognised.

### 7.3 Effects of member changes

- Role change, suspension, removal: the next request of that member re-resolves the membership (already true, §2). Suspended or removed members get `403 TENANT_ACCESS_DENIED` while the clinic is still selected on a session, and `403 TENANT_NOT_SELECTED` once it is cleared (below).
- Their sessions are **not** revoked (sessions are global and may serve other clinics). Instead, `sessions.active_tenant_id` is cleared for that user's sessions pointing at this tenant (D6), so `GET /me` shows no active clinic and the client asks the user to pick one.

### 7.4 Platform admin route category

- `@PlatformAdmin()` marks a controller or route. `PlatformAdminGuard` (after `AuthGuard`, before `TenantGuard`) reads `users.platform_role` **per request** (one indexed lookup, or added to the session query the authenticator already runs; M1 picks one) and returns `403 FORBIDDEN` for anyone else.
- Platform routes skip `TenantGuard` and `PermissionsGuard`; they never receive a tenant context, so the tenant-scoped client throws if used (by design).
- Being a platform admin grants nothing on tenant routes: a platform admin without a membership gets `TENANT_ACCESS_DENIED` there, like anyone else (tested).
- The route-registry test gains the fourth category, and asserts every `/admin/*` route is `@PlatformAdmin()` and nothing else is.
- `modules/admin` joins the Prisma-access allow-list (raw `PrismaService`, global data).

---

## 8. Audit

Every mutation writes one entry in the same transaction (`AuditService`, field names only):

| Action | Entity | Tenant | Actor |
|---|---|---|---|
| `member.roles_changed`, `member.updated` (job title), `member.suspended`, `member.reactivated`, `member.removed` | `tenant_membership` | active tenant | user + membership |
| `invitation.revoked` | `invitation` | active tenant | user + membership |
| `user.profile_updated`, `user.email_change_requested`, `user.email_changed` | `user` | null | the user |
| `tenant.created`, `tenant.suspended`, `tenant.reactivated`, `tenant.deactivated` (existing actions, now with an admin actor) | `tenant` | that tenant | platform admin |
| `user.deactivated`, `user.reactivated`, `user.platform_role_granted` | `user` | null | platform admin (the grant script: no actor) |

Email addresses are never written to `audit_logs` (identifiers only).

---

## 9. New Error Codes

| Code | Status | When |
|---|---|---|
| `LAST_OWNER` | 409 | The change would leave no active owner |
| `OWNER_REQUIRED` | 403 | A non-owner touches the owner role or an owner's membership |
| `SELF_ACTION_FORBIDDEN` | 403 | Suspending, removing or re-roling your own membership |

Added to `src/common/errors/error-codes.ts`, `docs/error-codes.md` and the `ErrorCode` enum in the OpenAPI document.

---

## 10. Code Layout (as built)

```
src/modules/members/
  members.controller.ts          # /members
  invitations.controller.ts      # + GET /invitations, POST /:id/revoke
  members.module.ts              # imports AuthModule (SessionService.clearActiveTenant)
  dto/member.dto.ts, dto/invitation.dto.ts
  administration/
    membership.policy.ts (+ .spec.ts)   # pure rules (§7.1)
    member-query.service.ts             # list, get
    member-admin.service.ts             # roles, job title, suspend, reactivate, remove; serializable + retry
  invitations/invitations.service.ts    # moved here; + list, revoke
src/modules/access-control/
  access-control.module.ts, roles.controller.ts, roles.service.ts, dto/role.dto.ts   # GET /roles, GET /permissions
  catalog.ts (+ catalog.spec.ts)
src/modules/users/
  me.controller.ts, me.service.ts, dto/me.dto.ts   # + PATCH /me, POST /me/email
src/modules/auth/flows/
  email-change.service.ts        # request (POST /me/email) and verify (POST /auth/email/verify)
  user-token.service.ts          # + email_change TTL, newEmail on issue, redeemEmailChange
src/modules/admin/
  admin.module.ts, admin-tenants.controller.ts, admin-users.controller.ts, dto/admin.dto.ts
  admin-tenants.service.ts       # list, get; create/status delegate to TenantOnboardingService / TenantLifecycleService
  admin-users.service.ts         # list, get, status (session revocation)
  grant-platform-admin.ts        # used by scripts/db/grant-platform-admin.mjs (npm run admin:grant)
src/modules/mail/                # + EmailChangeMail, EmailChangedMail and their outbox handlers
src/common/decorators/platform-admin.decorator.ts
src/common/guards/platform-admin.guard.ts (+ .spec.ts)
src/common/dto/page-meta.dto.ts  # one shared PageMetaResponse (branches, members, invitations, admin)
test/support/routes.ts           # route discovery shared by route-registry and the matrix
```

`TenantPrismaService.$transaction` accepts `isolationLevel` (§7.2); `SessionService` gains `clearActiveTenant` and reads `platform_role` in `findActive`; `Principal` and `RequestContext` carry `platformAdmin`.

---

## 11. Test Plan (written before implementation, per CLAUDE.md)

All e2e suites run against the real `doc_tayo_test` PostgreSQL with real tokens (`createTestApp({ productionAuthenticator: true })`), Clinic A / Clinic B / user M fixtures, and the in-memory mail transport.

### 11.1 Schema (`test/user-management-schema.e2e-spec.ts`)
- The `permissions` table equals the catalog (the existing test, now with two more keys); existing tenants' owner and clinic_admin roles received them.
- `user_tokens` check constraint: `email_change` without `new_email` and another type with `new_email` are rejected by the database.

### 11.2 Policy (unit: `membership.policy.spec.ts`)
- Every row of the §7.1 table, both allowed and denied: admin vs owner target, owner granting owner, self actions, last active owner (suspended owners do not count).

### 11.3 Members (`test/members.e2e-spec.ts`)
- List: only Clinic A members; `removed` hidden by default and shown with `status=removed`; `q` search; pagination `meta`; `pageSize` above 100 rejected.
- Get, patch, actions with a Clinic B membership id: `404`, Clinic B row unchanged.
- Role change: the member's next request has the new permissions (granted and revoked cases); an empty or 6-item `roleIds`, duplicate ids and a Clinic B role id are rejected.
- Suspend → next request `403 TENANT_ACCESS_DENIED`; their sessions survive and still work on `@TenantNotRequired()` routes; `active_tenant_id` cleared. Reactivate restores access. Remove → `403`; re-invite and accept → active again with the new role.
- Wrong-state transitions: `409 CONFLICT`.
- Owner rules: clinic_admin cannot demote, suspend or remove an owner (`OWNER_REQUIRED`) or grant `owner`; owner can grant `owner`; self actions `SELF_ACTION_FORBIDDEN`; last owner `LAST_OWNER`.
- **Concurrency:** two owners, each demoting the other in parallel (`Promise.all`), repeated several times: exactly one succeeds, the tenant keeps one active owner.
- Mass assignment: `status`, `tenantId`, `userId` in `PATCH` bodies rejected (`forbidNonWhitelisted`).
- User M: changing their role in Clinic A does not affect Clinic B.
- Audit rows for each action.

### 11.4 Roles, permissions, invitations (`test/roles.e2e-spec.ts`, additions to `test/invitations.e2e-spec.ts`)
- `GET /roles` returns only Clinic A's roles with their permission keys; `assignable` differs for owner and clinic_admin callers. `GET /permissions` equals the catalog.
- Invitation list by status (open, accepted, revoked, expired with `TestClock`); no token or hash in the body; Clinic B invitations never appear.
- Revoke: the emailed link then fails with `TOKEN_INVALID`; revoking an accepted or revoked invitation `409`; Clinic B id `404`; a new invitation to the same email is possible after revoking (partial unique index).

### 11.5 Profile and email change (`test/me-profile.e2e-spec.ts`)
- `PATCH /me` updates the name; blank, over-long and unknown fields rejected; `GET /me` reflects it.
- `POST /me/email`: wrong password `400 PASSWORD_INCORRECT`; free address → one email to the new address with a link; taken address → `202` and no email; same response shape and status in both cases; throttled.
- Verify: email changed, `email_verified_at` set, other sessions revoked and the current one kept, notice sent to the old address; reused, expired (`TestClock`) and wrong-type tokens `TOKEN_INVALID`; address taken in the meantime `409`; login works with the new email only.
- Log hygiene: neither address nor token appears in captured logs.

### 11.6 Platform admin (`test/admin.e2e-spec.ts`)
- Non-admin (including a clinic owner): every `/admin/*` route `403`; anonymous `401`.
- Create tenant: same result as onboarding (owner, roles, branch, setup email); duplicate slug `409`; audited with the admin as actor.
- Tenant status: suspend → members get `TENANT_SUSPENDED`; reactivate; deactivate; disallowed transitions `409`.
- User status: deactivate → every session revoked, login and refresh refused; reactivate; `pending` cannot be activated; own status `403`.
- A platform admin with no membership gets `TENANT_ACCESS_DENIED` on tenant routes; with a membership, only that membership's permissions apply.
- Platform admin demotion (`platform_role` set back to `none` in the DB) applies on the next request.
- Grant script: unit-level test of its function (grants, is idempotent, audits, refuses an unknown email).

### 11.7 Role × endpoint matrix (`test/authorization-matrix.e2e-spec.ts`)
- Built from the route registry and the catalog: for **every** tenant-scoped route (Phase 2–4 routes) and each of the five system roles, a request (unknown id, empty body, real sign-in) answers `403 FORBIDDEN` when the role template lacks a required permission, and otherwise passes the permission check (`200`, `400` or `404`, changing nothing). The route list with its permissions is pinned, so a new route fails the test until it is added.

### 11.8 Existing suites
- `route-registry` (fourth category and its self-test), `architecture/prisma-access` (`admin` allowed, `members` still tenant client only), `openapi-contract` (new endpoints documented and the committed `openapi.json` current), `tenant-isolation`, and every Phase 1–3 suite stay green.

---

## 12. Milestones (each: tests first, then code, then the relevant suites)

| # | Milestone | Done when |
|---|---|---|
| M0 ✅ | Approvals (§16) | Decisions recorded in this file |
| M1 ✅ | **Spike** (scratch, not committed): `Serializable` through the tenant client's `$transaction` and the error raised on a serialization failure; where the platform-role check reads its data (separate lookup vs the authenticator's session query); evaluate `@nestjs/authorization` (§2.1) | Findings recorded here; plan adjusted if an assumption fails |
| M2 ✅ | Migration, catalog, templates, error codes | §11.1 green |
| M3 ✅ | Policy + member read endpoints + `GET /roles`, `GET /permissions` | §11.2, read parts of §11.3 and §11.4 green |
| M4 ✅ | Role and job-title changes, suspend, reactivate, remove, last-owner concurrency | §11.3 green |
| M5 ✅ | Invitation list and revoke | §11.4 green |
| M6 ✅ | `PATCH /me`, email change and verification | §11.5 green |
| M7 ✅ | `@PlatformAdmin()`, guard, admin endpoints, grant script, dev-seed admin | §11.6 green |
| M8 ✅ | Authorization matrix, route-registry and architecture updates | §11.7, §11.8 green |
| M9 ✅ | Docs (`authorization.md`, `error-codes.md`, `authentication.md`, `frontend-integration.md`, `openapi.json`, README scripts); plan sync (master plan and §18 "As Built") | Lint, format, typecheck, unit, e2e, Docker build all green |

---

## 13. Phase 4 Completion Criteria (master plan §10, made testable)

- Each default role's permissions are tested against every tenant-scoped route (§11.7).
- Role changes, suspension and removal through the member endpoints apply on the member's next request (§11.3).
- The last active owner cannot be removed, suspended or demoted, including under concurrent requests (§11.3).
- Platform-admin routes are a tested route category; non-admins cannot reach them (§11.6, §11.8).
- A platform admin gets no tenant access from the platform role alone (§11.6).

---

## 14. New Environment Variables

None planned. The email-change token TTL (30 minutes) is fixed in code like the reset token.

---

## 15. Deviations from the Master Plan (applied to `plan.md` on 2026-11-23)

| # | Master plan says | This plan | Why |
|---|---|---|---|
| 1 | `PATCH /members/:membershipId` changes status and roles (§7.7) | `PATCH` for roles and job title; status through `POST /members/:id/suspend\|reactivate\|remove` | Master plan §7.1: state transitions are action sub-resources; each has its own rule set and audit action |
| 2 | Profile fields "name, phone" (§4.3) | Name only; phone is `TODO-LATER L-01` (D3) | There is no phone column and no workflow uses it yet (data minimization) |
| 3 | `user_tokens.type` gains `email_verification` (§6.2) | `email_change`, with `new_email` | The only producer of verification tokens in this phase is email change |
| 4 | `GET /roles`, `GET /permissions` without a stated permission | `members.read` | They exist for the member screens |

---

## 16. Decisions (`REQUIRES APPROVAL`)

- **D1 — Two new permissions, `members.read` and `members.manage`, for owner and clinic_admin only.** **Approved (2026-11-23).** Doctors, nurses and receptionists get no member access; a staff directory for clinical screens is Phase 5. Alternative: also give `members.read` to every role.
- **D2 — Status changes as action endpoints** (§15 #1). **Approved (2026-11-23).**
- **D3 — `PATCH /me` edits the name only; no `phone` column yet.** **Decided (2026-11-23): phone is `TODO-LATER L-01`** (see `later.md`): nothing uses a staff phone yet, so it is added with the first workflow that needs it.
- **D4 — Last-owner check under `Serializable` isolation with one retry** (§7.2). **Approved (2026-11-23).** Alternatives considered: a row lock on the tenant (needs raw SQL outside the allow-list), or a database trigger (enforced even for future code, but harder to test and to explain).
- **D5 — No self-service actions on your own membership** (no self-suspend, self-remove, self-demote) through the admin endpoints, and no "leave clinic" endpoint this phase. **Approved (2026-11-23);** leaving a clinic is `TODO-LATER L-03`. It removes the "an owner removes themselves by accident" case. Alternative: allow self-demotion when another owner exists, and add `POST /me/memberships/:id/leave`.
- **D6 — Suspension and removal clear the member's active tenant on their sessions instead of revoking the sessions.** **Approved (2026-11-23).** Alternative considered: leave sessions untouched (access is already denied on the next request; the client handles `TENANT_ACCESS_DENIED`).
- **D7 — The platform role is granted only by a script (`npm run admin:grant`), never over HTTP.** **Approved (2026-11-23).** Keeps the most powerful role out of reach of a compromised admin session.
- **D8 — Email change included in this phase** (master plan §4.3, plans/02 D6). **Approved (2026-11-23).** It is the largest single item here (M6) and can be split out to a later phase without affecting the others.
- **D9 — Assisted reset** (master plan §4.3: an admin triggers a reset email for a member). **Deferred (2026-11-23): `TODO-LATER L-02`.** Resending an invitation already covers members who never set a password, and a forgotten password is self-service. Alternative: `POST /members/:id/password-reset` (`members.manage`), sending the standard reset email.
- **D10 — `@nestjs/authorization`: not adopted.** **Approved (2026-11-23).** Our guards and pure policy functions stay (ADR-0014). Evidence: [`03-d10-authorization-evaluation.md`](03-d10-authorization-evaluation.md). Re-evaluation is `TODO-LATER L-27`.

---

## 17. Risks

| Risk | Mitigation |
|---|---|
| A stolen platform-admin session can create and suspend clinics and deactivate accounts | No platform-role grant over HTTP (D7); every action audited; platform-admin MFA is the first MFA candidate (future); short access tokens and session revocation already exist |
| Serialization failures under load on member endpoints | Only owner-affecting transactions run `Serializable`; member administration is low-traffic |
| The authorization matrix becomes slow as routes grow | Runs one request per route and role with shared fixtures; split by module if needed |
| Email change used to take over an account from an unlocked device | Needs the current password; the old address is notified; other sessions are revoked |

---

## 17a. Spike Findings (M1, 2026-11-23)

Scratch test against the real `doc_tayo_test` database (runtime role), deleted after the run:

| Assumption | Result |
|---|---|
| Without extra isolation, two owners demoting each other at once can leave no owner | **Confirmed:** under the default `ReadCommitted`, 5 of 5 rounds ended with **0 owners** (both transactions saw "one other owner" and both deleted). |
| `Serializable` prevents it | **Confirmed:** 5 of 5 rounds kept exactly one owner; one transaction is aborted. |
| The abort is a recognisable error | **Partly:** it arrives in two shapes: `PrismaClientKnownRequestError` with `code: 'P2034'`, **or** a raw `DriverAdapterError` (no `code`) whose `cause` is `{ kind: 'TransactionWriteConflict', originalCode: '40001' }`. The retry helper recognises both; an unrecognised one would otherwise become a 500. |
| `TenantPrismaService.$transaction` can pass `isolationLevel` | Not yet (accepts `maxWait`, `timeout`); a pass-through is added in M4. |
| Where the platform-admin check reads `platform_role` | In the session query `JwtAuthenticator` already runs (`SessionService.findActive` already joins the user for `status = 'active'`): **no extra query**. The principal gains `platformAdmin`. |
| `@nestjs/authorization` | Not adopted (D10, ADR-0014, [`03-d10-authorization-evaluation.md`](03-d10-authorization-evaluation.md)). |

## 18. As Built

Implemented on 2026-11-23. Verified with `npm run typecheck`, `npm run lint` (0 warnings), `npm run format:check`, `npm test` (19 files, 226 tests) and `npm run test:e2e` against the real `doc_tayo_test` PostgreSQL (32 files, 548 tests), plus `npm run openapi:export` (37 paths). Both migrations were also applied to the local development database, where the grant of the new permissions to an existing clinic's owner role was checked. **Not run:** the GitHub Actions workflow and the Docker build/migrate with the new migrations.

### Deviations from the plan (all intentional)

| # | Plan said | Built | Why |
|---|---|---|---|
| 1 | Serializable for owner-affecting member changes, retry once | Serializable for **every** member change, up to three attempts, then `409 CONFLICT` | One rule; the abort can arrive in two error shapes (§17a); member administration is low-traffic. |
| 2 | Concurrent loser gets `LAST_OWNER` | Usually `OWNER_REQUIRED` (its actor lost the owner role); `LAST_OWNER` remains as the backstop. The test accepts either and asserts exactly one owner remains. | With the self rule an acting owner always counts as active, so a sequential request can never reach `LAST_OWNER`. |
| 3 | Invitation status `open` | `pending` | The existing invitation responses already used `pending`. |
| 4 | Email verification revokes every **other** session | Revokes **every** session, with a new reason `email_changed` (second migration) | The endpoint is public: there is no current session. |
| 5 | One migration | Two (`user_management`, `email_changed_session_reason`) | The first was already applied to the development and test databases when the session reason was added; applied migrations are never edited. |
| 6 | `email-verification.service.ts` | `email-change.service.ts` holds both the request and the verification | One tightly related pair of use cases. |
| 7 | Services at the members root | `members/administration/` and `members/invitations/` (`invitations.service.ts` moved) | The module passed eight source files (CLAUDE.md: group by concern). |
| 8 | (not planned) | Shared `PageMetaResponse` in `common/dto/page-meta.dto.ts` | Members, invitations and admin lists would have added copies with the same Swagger schema name as the branches one. |
| 9 | (not planned) | Empty `PATCH /members/:id` body is a `200` no-op | Same behaviour as `PATCH /tenant`. |
| 10 | Revoking an expired invitation unspecified | Allowed | It still holds the partial-unique-index slot, so revoking frees the address for a new invitation. |
| 11 | `GET /admin/users/:id` unspecified | Same fields as a list item | Nothing else is needed yet. |
| 12 | The matrix sends "a valid body" | Unknown id + empty body; allowed roles must get past the permission check (`200`/`400`/`404`) | Exercises every route without side effects; the business behaviour is covered by the per-module suites. |
| 13 | (not planned) | `test/support/routes.ts` (route discovery) shared by the route-registry and matrix tests; `shortRoute` also normalises `GET //roles` | Two consumers. |
| 14 | Throttled per user | `POST /me/email` uses `UserThrottleGuard` (5 per 15 minutes per user, counted separately from `POST /me/password`) | Same abuse model as the password change: a signed-in user guessing the current password. |
| 15 | (not planned) | `GET /me` (and the `PATCH /me` response) include `platformRole` (`none` or `platform_admin`), read from the database on each call. Added after the verification above, with two `auth-me` and one `me-profile` assertion; e2e then 550 tests | The frontend shows the platform-admin tabs inside the main app and had no other way to know the role. |

### Test files

`user-management-schema`, `members`, `roles`, `me-profile`, `admin`, `authorization-matrix` (new); additions to `invitations`, `route-registry`, `dev-seed`, `auth-me`, `tenancy-guards`; unit specs `membership.policy.spec.ts`, `catalog.spec.ts`, `platform-admin.guard.spec.ts`, additions to `error-codes.spec.ts` and `auth.guard.spec.ts`.

### Known limits (not bugs)

- `LAST_OWNER` cannot be produced by a sequential request (see deviation 2); it is covered by the policy unit tests.
- Serializable transactions may answer `409 CONFLICT` under heavy concurrent member changes after three attempts.
- Clearing a suspended member's active clinic runs after the commit; if it failed, the member would still be denied (`TENANT_ACCESS_DENIED`), only `GET /me` would show the clinic.
- The platform-admin role has no MFA (`TODO-LATER L-06`).
