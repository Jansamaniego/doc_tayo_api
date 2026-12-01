import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { FIELD_ERROR_CODES } from '../../../common/errors/error-codes.js';
import { RequestContext } from '../../../context/request-context.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { PasswordHasher } from './password-hasher.js';

/**
 * Re-checks the signed-in user's password before a sensitive change (a new
 * password or email, a stored signature: plans/04-prescriptions P3). Routes
 * that use it carry the per-user `UserThrottleGuard`, which limits guessing.
 */
@Injectable()
export class CurrentPasswordService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly context: RequestContext,
    private readonly hasher: PasswordHasher,
  ) {}

  /**
   * Answers the user's id and email when `currentPassword` is theirs; otherwise
   * `400 VALIDATION_FAILED` with `PASSWORD_INCORRECT` on `currentPassword`. A
   * user without a password does the same work (no timing difference).
   */
  async assertCurrentPassword(
    currentPassword: string,
  ): Promise<{ id: string; email: string }> {
    const userId = this.context.requireUser();
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, email: true, passwordHash: true },
    });
    const isCurrentPassword = user.passwordHash
      ? await this.hasher.verify(user.passwordHash, currentPassword)
      : await this.hasher.verifyUnknown(currentPassword);
    if (!isCurrentPassword) {
      throw new DomainError('VALIDATION_FAILED', {
        details: [
          {
            field: 'currentPassword',
            code: 'PASSWORD_INCORRECT',
            message: FIELD_ERROR_CODES.PASSWORD_INCORRECT,
          },
        ],
      });
    }
    return { id: user.id, email: user.email };
  }
}
