import { Injectable } from '@nestjs/common';
import { pageMeta } from '../../common/dto/pagination.js';
import { DomainError } from '../../common/errors/domain-error.js';
import { RequestContext } from '../../context/request-context.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { TenantLifecycleService } from '../tenants/tenant-lifecycle.service.js';
import { TenantOnboardingService } from '../tenants/tenant-onboarding.service.js';
import type {
  CreateTenantDto,
  ListTenantsQuery,
  TenantStatusValue,
} from './dto/admin.dto.js';

const TENANT_SELECT = {
  id: true,
  name: true,
  slug: true,
  status: true,
  timezone: true,
  createdAt: true,
  _count: { select: { memberships: { where: { status: 'active' } } } },
} as const;

type TenantRow = Prisma.TenantGetPayload<{ select: typeof TENANT_SELECT }>;

const toListItem = ({ _count, ...tenant }: TenantRow) => ({
  ...tenant,
  memberCount: _count.memberships,
});

/**
 * Platform view of clinics: identity and status only, never clinic data
 * (master plan §5.1). Creation and status changes go through the Phase 2
 * services, which audit them with the admin as actor.
 */
@Injectable()
export class AdminTenantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly context: RequestContext,
    private readonly onboarding: TenantOnboardingService,
    private readonly lifecycle: TenantLifecycleService,
  ) {}

  async createTenant(dto: CreateTenantDto) {
    const { tenantId } = await this.onboarding.onboard(
      dto,
      this.platformActor(),
    );
    return this.prisma.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        timezone: true,
        createdAt: true,
      },
    });
  }

  async listTenants(query: ListTenantsQuery) {
    const tenantFilter: Prisma.TenantWhereInput = {
      ...(query.status && { status: query.status }),
      ...(query.q && {
        OR: [
          { name: { contains: query.q, mode: 'insensitive' } },
          { slug: { contains: query.q, mode: 'insensitive' } },
        ],
      }),
    };
    const [tenantRows, totalItems] = await Promise.all([
      this.prisma.tenant.findMany({
        where: tenantFilter,
        select: TENANT_SELECT,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.tenant.count({ where: tenantFilter }),
    ]);
    return {
      data: tenantRows.map(toListItem),
      meta: pageMeta(query.page, query.pageSize, totalItems),
    };
  }

  async getTenant(tenantId: string) {
    const tenantRow = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: TENANT_SELECT,
    });
    if (!tenantRow) throw new DomainError('NOT_FOUND');
    const owners = await this.prisma.tenantMembership.findMany({
      where: {
        tenantId,
        status: 'active',
        roles: { some: { role: { key: 'owner' } } },
      },
      select: { user: { select: { id: true, fullName: true, email: true } } },
      orderBy: { user: { fullName: 'asc' } },
    });
    return {
      ...toListItem(tenantRow),
      owners: owners.map(({ user }) => ({
        userId: user.id,
        fullName: user.fullName,
        email: user.email,
      })),
    };
  }

  /** `active` from suspended, `suspended` from active, `deactivated` from either. */
  changeTenantStatus(
    tenantId: string,
    status: TenantStatusValue,
  ): Promise<void> {
    const platformActor = this.platformActor();
    switch (status) {
      case 'active':
        return this.lifecycle.reactivate(tenantId, platformActor);
      case 'suspended':
        return this.lifecycle.suspend(tenantId, platformActor);
      case 'deactivated':
        return this.lifecycle.deactivate(tenantId, platformActor);
    }
  }

  private platformActor() {
    return { userId: this.context.requireUser() };
  }
}
