import type { INestApplicationContext } from '@nestjs/common';
import { normalizeEmail } from '../../common/validation/email.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';

/**
 * Gives an existing account the platform-admin role. Run by an operator with
 * shell and database access (`npm run admin:grant -- <email>`); there is no
 * HTTP endpoint for it on purpose (plans/03 D7). Idempotent; audited once,
 * with no actor.
 */
export async function grantPlatformAdmin(
  app: INestApplicationContext,
  rawEmail: string,
): Promise<{ granted: boolean }> {
  const prisma = app.get(PrismaService);
  const audit = app.get(AuditService);
  const email = normalizeEmail(rawEmail);
  return prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({
      where: { email },
      select: { id: true, platformRole: true },
    });
    if (!user) throw new Error(`No user with the email ${email}.`);
    if (user.platformRole === 'platform_admin') return { granted: false };
    await tx.user.update({
      where: { id: user.id },
      data: { platformRole: 'platform_admin' },
    });
    await audit.recordAuditEntry(tx, {
      action: 'user.platform_role_granted',
      entityType: 'user',
      entityId: user.id,
      changedFields: ['platformRole'],
      tenantId: null,
      actorUserId: null,
      actorMembershipId: null,
    });
    return { granted: true };
  });
}
