import { Injectable } from '@nestjs/common';
import { pageMeta } from '../../../common/dto/pagination.js';
import { TenantPrismaService } from '../../../prisma/tenant-prisma.service.js';
import type {
  DirectoryEntryResponse,
  ListDirectoryQuery,
} from '../dto/directory.dto.js';

/** The clinic's active staff, for pickers (plans/04 §6.2). Tenant-scoped client only. */
@Injectable()
export class DirectoryService {
  constructor(private readonly db: TenantPrismaService) {}

  async listDirectory(query: ListDirectoryQuery) {
    const onlyPractitioners = query.practitionersOnly || query.branchId;
    const memberFilter = {
      status: 'active' as const,
      user: { status: 'active' as const },
      ...(onlyPractitioners && {
        practitionerProfile: {
          is: {
            isActive: true,
            ...(query.branchId && {
              schedules: { some: { branchId: query.branchId } },
            }),
          },
        },
      }),
    };
    const [membershipRows, totalItems] = await Promise.all([
      this.db.tenantMembership.findMany({
        where: memberFilter,
        select: {
          id: true,
          jobTitle: true,
          user: { select: { fullName: true } },
          roles: {
            select: { role: { select: { key: true, name: true } } },
            orderBy: { role: { key: 'asc' } },
          },
          practitionerProfile: {
            select: {
              id: true,
              displayName: true,
              specialization: true,
              isActive: true,
            },
          },
        },
        orderBy: [{ user: { fullName: 'asc' } }, { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.db.tenantMembership.count({ where: memberFilter }),
    ]);
    const entries: DirectoryEntryResponse[] = membershipRows.map(
      ({ id, jobTitle, user, roles, practitionerProfile }) => ({
        membershipId: id,
        fullName: user.fullName,
        jobTitle,
        roles: roles.map(({ role }) => role),
        practitioner: practitionerProfile
          ? {
              profileId: practitionerProfile.id,
              displayName: practitionerProfile.displayName,
              specialization: practitionerProfile.specialization,
              isActive: practitionerProfile.isActive,
            }
          : null,
      }),
    );
    return {
      entries,
      meta: pageMeta(query.page, query.pageSize, totalItems),
    };
  }
}
