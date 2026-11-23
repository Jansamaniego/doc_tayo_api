import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RequestContext } from '../../context/request-context.js';
import { IS_PLATFORM_ADMIN_KEY } from '../decorators/platform-admin.decorator.js';
import { DomainError } from '../errors/domain-error.js';

/**
 * Runs after AuthGuard. On a `@PlatformAdmin()` route only a platform admin
 * passes (the role is read with the session on every request, so a removed
 * role applies on the next one); every other route is not its business.
 */
@Injectable()
export class PlatformAdminGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly context: RequestContext,
  ) {}

  canActivate(execution: ExecutionContext): boolean {
    const platformOnly = this.reflector.getAllAndOverride<boolean | undefined>(
      IS_PLATFORM_ADMIN_KEY,
      [execution.getHandler(), execution.getClass()],
    );
    if (!platformOnly) return true;
    if (!this.context.isPlatformAdmin) throw new DomainError('FORBIDDEN');
    return true;
  }
}
