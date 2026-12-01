import { Injectable } from '@nestjs/common';
import { Clock } from '../../../common/security/clock.js';
import { RequestContext } from '../../../context/request-context.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { AuditService } from '../../audit/audit.service.js';
import { MailQueue } from '../../mail/mail-queue.service.js';
import { PasswordHasher } from '../password/password-hasher.js';
import { CurrentPasswordService } from '../password/current-password.service.js';
import { assertPasswordPolicy } from '../password/password-policy.js';
import { SessionService } from '../session/session.service.js';

/** Change password for the signed-in user (POST /me/password). */
@Injectable()
export class PasswordChangeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly context: RequestContext,
    private readonly hasher: PasswordHasher,
    private readonly currentPassword: CurrentPasswordService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    private readonly mail: MailQueue,
  ) {}

  /** Keeps the CURRENT session, revokes every other one, queues the notice. */
  async change({
    currentPassword,
    newPassword,
  }: {
    currentPassword: string;
    newPassword: string;
  }): Promise<void> {
    const user =
      await this.currentPassword.assertCurrentPassword(currentPassword);
    const userId = user.id;
    assertPasswordPolicy(newPassword, user.email);

    const passwordHash = await this.hasher.hash(newPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { passwordHash, passwordChangedAt: this.clock.now() },
      });
      await this.sessions.revokeAllForUser(tx, {
        userId,
        reason: 'password_changed',
        exceptSessionId: this.context.sessionId,
      });
      await this.mail.enqueue(tx, 'password_changed', { to: user.email });
      await this.audit.recordAccountEvent(tx, {
        action: 'auth.password_changed',
        userId,
      });
    });
    this.mail.notify();
  }
}
