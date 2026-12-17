import { createHash } from 'node:crypto';
import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  InjectThrottlerStorage,
  ThrottlerException,
  ThrottlerStorage,
} from '@nestjs/throttler';
import type { Response } from 'express';
import { RequestContext } from '../../context/request-context.js';

export interface UserThrottleLimit {
  /** Allowed requests per user in each window. */
  limit: number;
  windowMs: number;
}

const DEFAULT_USER_THROTTLE_LIMIT: UserThrottleLimit = {
  limit: 5,
  windowMs: 15 * 60 * 1000,
};
const USER_THROTTLE_LIMIT_KEY = 'userThrottleLimit';

/** Sets a route's own per-user limit for `UserThrottleGuard` (default 5 per 15 minutes). */
export const UserThrottle = (routeLimit: UserThrottleLimit) =>
  SetMetadata(USER_THROTTLE_LIMIT_KEY, routeLimit);

/**
 * Route-level limit PER USER (5 attempts per 15 minutes unless the route sets
 * its own with `@UserThrottle()`), counted in the same store as the global
 * throttler. It must run AFTER AuthGuard, so it is applied with @UseGuards on
 * the route (global guards run first). Used for POST /me/password and
 * POST /me/email, where the abusive caller is a signed-in user guessing the
 * current password, for storing a signature, and for emailing a prescription
 * (20 per hour: an outgoing email costs and can be abused as spam).
 */
@Injectable()
export class UserThrottleGuard implements CanActivate {
  constructor(
    @InjectThrottlerStorage() private readonly storage: ThrottlerStorage,
    private readonly context: RequestContext,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(execution: ExecutionContext): Promise<boolean> {
    const userId = this.context.requireUser();
    const { limit, windowMs } =
      this.reflector.get<UserThrottleLimit | undefined>(
        USER_THROTTLE_LIMIT_KEY,
        execution.getHandler(),
      ) ?? DEFAULT_USER_THROTTLE_LIMIT;
    const key = createHash('sha256')
      .update(
        `${execution.getClass().name}-${execution.getHandler().name}-user-${userId}`,
      )
      .digest('hex');
    const record = await this.storage.increment(
      key,
      windowMs,
      limit,
      windowMs,
      'user',
    );
    if (record.isBlocked) {
      execution
        .switchToHttp()
        .getResponse<Response>()
        .setHeader(
          'Retry-After',
          String(Math.max(1, record.timeToBlockExpire)),
        );
      throw new ThrottlerException();
    }
    return true;
  }
}
