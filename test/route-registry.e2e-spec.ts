import type { NestExpressApplication } from '@nestjs/platform-express';
import { createTestApp } from './setup/create-test-app.js';
import {
  discoverRoutes,
  type RouteInfo,
  shortRoute,
} from './support/routes.js';

/** Every route must be exactly one category (master plan §3.3). */
export function routeProblems(routes: RouteInfo[]): string[] {
  const problems: string[] = [];
  for (const r of routes) {
    const isAdminPath = / admin(\/|$)/.test(shortRoute(r.route));
    if (r.platformAdmin !== isAdminPath) {
      problems.push(
        `${r.route}: /admin routes are exactly the @PlatformAdmin ones`,
      );
    } else if (
      r.platformAdmin &&
      (r.isPublic || r.tenantNotRequired || r.permissions.length > 0)
    ) {
      problems.push(`${r.route}: @PlatformAdmin mixed with another category`);
    } else if (r.platformAdmin) {
      continue;
    } else if (r.isPublic && r.tenantNotRequired) {
      problems.push(`${r.route}: both @Public and @TenantNotRequired`);
    } else if (r.isPublic && r.permissions.length > 0) {
      problems.push(`${r.route}: @Public with @RequirePermissions`);
    } else if (r.tenantNotRequired && r.permissions.length > 0) {
      problems.push(`${r.route}: @TenantNotRequired with @RequirePermissions`);
    } else if (
      !r.isPublic &&
      !r.tenantNotRequired &&
      r.permissions.length === 0
    ) {
      problems.push(`${r.route}: tenant-scoped without @RequirePermissions`);
    }
  }
  return problems;
}

describe('route registry (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('discovers the real routes (the check is not vacuous)', () => {
    const names = discoverRoutes(app)
      .map((r) => r.route)
      .join('\n');
    for (const controller of [
      'HealthController',
      'TenantController',
      'BranchesController',
    ]) {
      expect(names).toContain(controller);
    }
    expect(discoverRoutes(app).length).toBeGreaterThanOrEqual(8);
  });

  it('every route is exactly one of: public, tenant-not-required, platform-admin, or tenant-scoped with permissions', () => {
    expect(routeProblems(discoverRoutes(app))).toEqual([]);
  });

  it('the PUBLIC routes are exactly the documented ones (a new open route needs a conscious change here)', () => {
    const publicRoutes = discoverRoutes(app)
      .filter((r) => r.isPublic)
      .map((r) => shortRoute(r.route))
      .sort();
    expect(publicRoutes).toEqual(
      [
        'GET health', // liveness
        'GET health/ready', // readiness
        'POST auth/login',
        'POST auth/refresh',
        'POST auth/password/forgot',
        'POST auth/password/reset',
        'POST auth/account/setup',
        'POST auth/email/verify',
        'POST invitations/accept',
        // A share link's token is the credential (plans/04-prescription-sharing §6.3).
        'GET public/prescriptions/:token',
        'GET public/prescriptions/:token/pdf',
      ].sort(),
    );
  });

  it('the PLATFORM-ADMIN routes are exactly the documented ones', () => {
    const adminRoutes = discoverRoutes(app)
      .filter((r) => r.platformAdmin)
      .map((r) => shortRoute(r.route))
      .sort();
    expect(adminRoutes).toEqual(
      [
        'POST admin/tenants',
        'GET admin/tenants',
        'GET admin/tenants/:tenantId',
        'PATCH admin/tenants/:tenantId/status',
        'GET admin/users',
        'GET admin/users/:userId',
        'PATCH admin/users/:userId/status',
      ].sort(),
    );
  });

  it('session-scoped routes need no tenant but do need authentication', () => {
    const routes = discoverRoutes(app);
    const noTenant = routes
      .filter((r) => r.tenantNotRequired)
      .map((r) => shortRoute(r.route))
      .sort();
    expect(noTenant).toEqual(
      [
        'POST auth/logout',
        'POST auth/logout-all',
        'POST auth/switch-tenant',
        'GET me',
        'PATCH me',
        'POST me/email',
        'GET me/memberships',
        'GET me/sessions',
        'DELETE me/sessions/:sessionId',
        'POST me/password',
      ].sort(),
    );
  });

  it('invitation management requires members.invite; listing members.read', () => {
    const invitation = discoverRoutes(app).filter((r) =>
      r.route.includes('InvitationsController'),
    );
    expect(invitation).toHaveLength(4);
    for (const route of invitation) {
      expect(route.permissions).toEqual(
        route.route.includes('.list') ? ['members.read'] : ['members.invite'],
      );
    }
  });

  describe('self-test', () => {
    const ok = {
      isPublic: false,
      tenantNotRequired: false,
      platformAdmin: false,
      permissions: ['tenant.read'],
    };
    it('flags an undecorated tenant route', () => {
      expect(
        routeProblems([
          {
            route: 'GET /x',
            isPublic: false,
            tenantNotRequired: false,
            platformAdmin: false,
            permissions: [],
          },
        ]),
      ).toHaveLength(1);
    });
    it('flags contradictory decorators', () => {
      expect(
        routeProblems([{ route: 'a', ...ok, isPublic: true }]),
      ).toHaveLength(1);
      expect(
        routeProblems([{ route: 'b', ...ok, tenantNotRequired: true }]),
      ).toHaveLength(1);
      expect(
        routeProblems([
          {
            route: 'c',
            isPublic: true,
            tenantNotRequired: true,
            platformAdmin: false,
            permissions: [],
          },
        ]),
      ).toHaveLength(1);
    });
    it('flags platform-admin mistakes', () => {
      const admin = { ...ok, permissions: [], platformAdmin: true };
      // an /admin route without @PlatformAdmin, and @PlatformAdmin outside /admin
      expect(routeProblems([{ route: 'GET admin/x', ...ok }])).toHaveLength(1);
      expect(routeProblems([{ route: 'GET tenant', ...admin }])).toHaveLength(
        1,
      );
      // mixed with another category
      expect(
        routeProblems([{ route: 'GET admin/x', ...admin, isPublic: true }]),
      ).toHaveLength(1);
      expect(
        routeProblems([
          { route: 'GET admin/x', ...admin, permissions: ['tenant.read'] },
        ]),
      ).toHaveLength(1);
      expect(routeProblems([{ route: 'GET admin/x', ...admin }])).toEqual([]);
    });
    it('accepts valid routes', () => {
      expect(
        routeProblems([
          {
            route: 'public',
            isPublic: true,
            tenantNotRequired: false,
            platformAdmin: false,
            permissions: [],
          },
          {
            route: 'me',
            isPublic: false,
            tenantNotRequired: true,
            platformAdmin: false,
            permissions: [],
          },
          { route: 'scoped', ...ok },
        ]),
      ).toEqual([]);
    });
  });
});
