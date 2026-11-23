import { Injectable } from '@nestjs/common';
import { pageMeta } from '../../common/dto/pagination.js';
import { DomainError } from '../../common/errors/domain-error.js';
import { RequestContext } from '../../context/request-context.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { SessionService } from '../auth/session/session.service.js';
import type { ListUsersQuery, UserStatusDto } from './dto/admin.dto.js';

const USER_SELECT = {
  id: true,
  email: true,
  fullName: true,
  status: true,
  platformRole: true,
  _count: {
    select: { memberships: { where: { status: { not: 'removed' } } } },
  },
} as const;

type UserRow = Prisma.UserGetPayload<{ select: typeof USER_SELECT }>;

const toUserResponse = ({ _count, ...user }: UserRow) => ({
  ...user,
  membershipCount: _count.memberships,
});

/** Platform view of accounts and the account-level switch (master plan §4.3). */
@Injectable()
export class AdminUsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly context: RequestContext,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
  ) {}

  async listUsers(query: ListUsersQuery) {
    const userFilter: Prisma.UserWhereInput = {
      ...(query.status && { status: query.status }),
      ...(query.q && {
        OR: [
          { email: { contains: query.q, mode: 'insensitive' } },
          { fullName: { contains: query.q, mode: 'insensitive' } },
        ],
      }),
    };
    const [userRows, totalItems] = await Promise.all([
      this.prisma.user.findMany({
        where: userFilter,
        select: USER_SELECT,
        orderBy: [{ email: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.user.count({ where: userFilter }),
    ]);
    return {
      data: userRows.map(toUserResponse),
      meta: pageMeta(query.page, query.pageSize, totalItems),
    };
  }

  async getUser(userId: string) {
    const userRow = await this.prisma.user.findUnique({
      where: { id: userId },
      select: USER_SELECT,
    });
    if (!userRow) throw new DomainError('NOT_FOUND');
    return toUserResponse(userRow);
  }

  /**
   * Deactivation ends every session in the same transaction (the
   * authenticator also refuses non-active users). Reactivation only undoes a
   * deactivation: a `pending` user sets a password through their own link.
   */
  async changeUserStatus(
    userId: string,
    { status }: UserStatusDto,
  ): Promise<void> {
    const actorUserId = this.context.requireUser();
    if (userId === actorUserId) throw new DomainError('SELF_ACTION_FORBIDDEN');
    const requiredCurrentStatus =
      status === 'deactivated' ? 'active' : 'deactivated';

    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.user.updateMany({
        where: { id: userId, status: requiredCurrentStatus },
        data: { status },
      });
      if (count === 0) {
        const userExists = await tx.user.findUnique({
          where: { id: userId },
          select: { id: true },
        });
        throw new DomainError(userExists ? 'CONFLICT' : 'NOT_FOUND');
      }
      if (status === 'deactivated') {
        await this.sessions.revokeAllForUser(tx, {
          userId,
          reason: 'user_deactivated',
        });
      }
      await this.audit.recordAuditEntry(tx, {
        action:
          status === 'deactivated' ? 'user.deactivated' : 'user.reactivated',
        entityType: 'user',
        entityId: userId,
        changedFields: ['status'],
        tenantId: null,
        actorUserId,
        actorMembershipId: null,
      });
    });
  }
}
