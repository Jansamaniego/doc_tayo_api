import type { INestApplication } from '@nestjs/common';
import { DiscoveryService, Reflector } from '@nestjs/core';
import { IS_PLATFORM_ADMIN_KEY } from '../../src/common/decorators/platform-admin.decorator.js';
import { IS_PUBLIC_KEY } from '../../src/common/decorators/public.decorator.js';
import { PERMISSIONS_KEY } from '../../src/common/decorators/require-permissions.decorator.js';
import { TENANT_NOT_REQUIRED_KEY } from '../../src/common/decorators/tenant-not-required.decorator.js';

export interface RouteInfo {
  route: string;
  isPublic: boolean;
  tenantNotRequired: boolean;
  platformAdmin: boolean;
  permissions: string[];
}

/** `POST auth/login (AuthController.signIn)` -> `POST auth/login`; `GET //roles` -> `GET roles`. */
export const shortRoute = (route: string): string =>
  route
    .replace(/ \(.*\)$/, '')
    .replace(/\/+$/, '')
    .replace(/ \/+/, ' ');

const TEST_ONLY_CONTROLLERS = new Set([
  'TestController',
  'TenantTestController',
]);
const HTTP_METHODS = [
  'GET',
  'POST',
  'PUT',
  'DELETE',
  'PATCH',
  'ALL',
  'OPTIONS',
  'HEAD',
];

/** Every controller route of the running app with its guard metadata. */
export function discoverRoutes(app: INestApplication): RouteInfo[] {
  const reflector = app.get(Reflector);
  const routes: RouteInfo[] = [];
  for (const wrapper of app.get(DiscoveryService).getControllers()) {
    const { metatype, instance } = wrapper;
    if (!metatype || !instance || TEST_ONLY_CONTROLLERS.has(metatype.name))
      continue;
    const proto = Object.getPrototypeOf(instance) as Record<string, unknown>;
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === 'constructor') continue; // carries the controller's own path metadata
      const handler = proto[name];
      if (
        typeof handler !== 'function' ||
        Reflect.getMetadata('path', handler) === undefined
      )
        continue;
      const method =
        HTTP_METHODS[Reflect.getMetadata('method', handler) as number] ?? '?';
      const targets = [handler, metatype];
      routes.push({
        route: `${method} ${String(Reflect.getMetadata('path', metatype))}/${String(Reflect.getMetadata('path', handler))} (${metatype.name}.${name})`,
        isPublic: !!reflector.getAllAndOverride(IS_PUBLIC_KEY, targets),
        tenantNotRequired: !!reflector.getAllAndOverride(
          TENANT_NOT_REQUIRED_KEY,
          targets,
        ),
        platformAdmin: !!reflector.getAllAndOverride(
          IS_PLATFORM_ADMIN_KEY,
          targets,
        ),
        permissions:
          reflector.getAllAndOverride<string[] | undefined>(
            PERMISSIONS_KEY,
            targets,
          ) ?? [],
      });
    }
  }
  return routes;
}
