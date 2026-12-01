import { Injectable } from '@nestjs/common';
import { Clock } from '../../../common/security/clock.js';
import { RequestContext } from '../../../context/request-context.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { AuditService } from '../../audit/audit.service.js';
import { MailQueue } from '../../mail/mail-queue.service.js';
import { CurrentPasswordService } from '../password/current-password.service.js';
import { SessionService } from '../session/session.service.js';
import { UserTokenService } from './user-token.service.js';

/**
 * Email change (plans/03 §6.4): the signed-in user asks with their current
 * password; a link goes to the NEW address; opening it switches the address,
 * marks it verified, ends every session and tells the OLD address.
 */
@Injectable()
export class EmailChangeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly context: RequestContext,
    private readonly currentPassword: CurrentPasswordService,
    private readonly tokens: UserTokenService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    private readonly mail: MailQueue,
  ) {}

  /**
   * Answers the same way whether or not the address is taken (the caller
   * always returns 202): a taken address gets no email, so the endpoint
   * cannot be used to discover which addresses have accounts.
   */
  async request({
    newEmail,
    currentPassword,
  }: {
    newEmail: string;
    currentPassword: string;
  }): Promise<void> {
    const user =
      await this.currentPassword.assertCurrentPassword(currentPassword);
    const userId = user.id;
    const taken = await this.prisma.user.findUnique({
      where: { email: newEmail },
      select: { id: true },
    });
    if (taken) return;

    await this.prisma.$transaction(async (tx) => {
      const token = await this.tokens.issue(tx, {
        userId,
        type: 'email_change',
        newEmail,
      });
      await this.mail.enqueue(tx, 'email_change', { to: newEmail, token });
      await this.audit.recordAccountEvent(tx, {
        action: 'user.email_change_requested',
        userId,
      });
    });
    this.mail.notify();
  }

  /**
   * Public: the token is the credential. If the address was taken after the
   * request, the unique index fails the update (409 CONFLICT_UNIQUE) and the
   * whole transaction, token included, rolls back.
   */
  async confirmEmailChange(token: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const { user, newEmail } = await this.tokens.redeemEmailChange(tx, token);
      await tx.user.update({
        where: { id: user.id },
        data: { email: newEmail, emailVerifiedAt: this.clock.now() },
      });
      await this.sessions.revokeAllForUser(tx, {
        userId: user.id,
        reason: 'email_changed',
      });
      await this.mail.enqueue(tx, 'email_changed', { to: user.email });
      await this.audit.recordAccountEvent(tx, {
        action: 'user.email_changed',
        userId: user.id,
      });
    });
    this.mail.notify();
  }
}
