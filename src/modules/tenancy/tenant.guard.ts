import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PLATFORM_ADMIN_KEY } from '../../common/decorators/platform-admin.decorator.js';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator.js';
import { TENANT_NOT_REQUIRED_KEY } from '../../common/decorators/tenant-not-required.decorator.js';
import { DomainError } from '../../common/errors/domain-error.js';
import { RequestContext } from '../../context/request-context.js';
import { MembershipResolver } from './membership-resolver.js';
import { tenantAccessError } from './tenant-access.js';

/** Node lower-cases incoming header names. */
const EXPECTED_TENANT_HEADER = 'x-expected-tenant-id';

/**
 * Turns the tenant the credential asks for into a VERIFIED tenant: the user
 * must be an active member of an active tenant. Only then is `tenantId` placed
 * in the request context (the only place domain code reads it from).
 */
@Injectable()
export class TenantGuard implements CanActivate {
  private readonly logger = new Logger(TenantGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly context: RequestContext,
    private readonly resolver: MembershipResolver,
  ) {}

  async canActivate(execution: ExecutionContext): Promise<boolean> {
    const targets = [execution.getHandler(), execution.getClass()];
    if (
      this.reflector.getAllAndOverride<boolean | undefined>(
        IS_PUBLIC_KEY,
        targets,
      ) ||
      this.reflector.getAllAndOverride<boolean | undefined>(
        TENANT_NOT_REQUIRED_KEY,
        targets,
      ) ||
      this.reflector.getAllAndOverride<boolean | undefined>(
        IS_PLATFORM_ADMIN_KEY,
        targets,
      )
    ) {
      return true;
    }

    const tenantId = this.context.activeTenantId;
    if (!tenantId) throw new DomainError('TENANT_NOT_SELECTED');
    this.assertExpectedTenantMatches(execution, tenantId);
    const userId = this.context.requireUser();

    const membership = await this.resolver.resolveMembership(tenantId, userId);
    const denial = tenantAccessError(membership);
    if (denial === 'TENANT_ACCESS_DENIED') {
      // Security event: ids only, never request data.
      this.logger.warn({
        message: 'tenant access denied',
        requestId: this.context.requestId,
        userId,
        tenantId,
      });
    }
    if (denial || !membership)
      throw new DomainError(denial ?? 'TENANT_ACCESS_DENIED');

    this.context.set({
      tenantId,
      membershipId: membership.membershipId,
      permissions: new Set(membership.permissions),
    });
    return true;
  }

  /**
   * The active clinic lives on the server-side session that every browser tab
   * shares, so a tab still showing Clinic A can otherwise write into Clinic B
   * after another tab switched. A client that sends `X-Expected-Tenant-Id` says
   * which clinic it believes it is acting in; a different (or unusable) value is
   * refused before anything runs. No header means no check. The answer reveals
   * neither id.
   */
  private assertExpectedTenantMatches(
    execution: ExecutionContext,
    activeTenantId: string,
  ): void {
    const request = execution.switchToHttp().getRequest<{
      headers?: Record<string, string | string[] | undefined>;
    }>();
    const expectedTenantId = request.headers?.[EXPECTED_TENANT_HEADER];
    if (expectedTenantId === undefined) return;
    if (
      typeof expectedTenantId !== 'string' ||
      expectedTenantId.toLowerCase() !== activeTenantId.toLowerCase()
    ) {
      throw new DomainError('TENANT_MISMATCH');
    }
  }
}
