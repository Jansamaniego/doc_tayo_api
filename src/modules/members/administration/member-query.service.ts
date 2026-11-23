import { Injectable } from '@nestjs/common';
import { pageMeta } from '../../../common/dto/pagination.js';
import { DomainError } from '../../../common/errors/domain-error.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { TenantPrismaService } from '../../../prisma/tenant-prisma.service.js';
import {
  type ListMembersQuery,
  MEMBER_SELECT,
  toMemberResponse,
} from '../dto/member.dto.js';

/** Reads the active clinic's members (tenant client only: foreign ids are 404). */
@Injectable()
export class MemberQueryService {
  constructor(private readonly db: TenantPrismaService) {}

  async listMembers(filters: ListMembersQuery) {
    const membershipFilter: Prisma.TenantMembershipWhereInput = {
      status: filters.status ?? { not: 'removed' },
      ...(filters.q && {
        user: {
          OR: [
            { fullName: { contains: filters.q, mode: 'insensitive' } },
            { email: { contains: filters.q, mode: 'insensitive' } },
          ],
        },
      }),
    };
    const [membershipRows, totalItems] = await Promise.all([
      this.db.tenantMembership.findMany({
        where: membershipFilter,
        select: MEMBER_SELECT,
        orderBy: [{ user: { fullName: 'asc' } }, { id: 'asc' }],
        skip: (filters.page - 1) * filters.pageSize,
        take: filters.pageSize,
      }),
      this.db.tenantMembership.count({ where: membershipFilter }),
    ]);
    return {
      data: membershipRows.map(toMemberResponse),
      meta: pageMeta(filters.page, filters.pageSize, totalItems),
    };
  }

  async getMember(membershipId: string) {
    const membershipRow = await this.db.tenantMembership.findUnique({
      where: { id: membershipId },
      select: MEMBER_SELECT,
    });
    if (!membershipRow) throw new DomainError('NOT_FOUND');
    return toMemberResponse(membershipRow);
  }
}
