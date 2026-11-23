import { Injectable } from '@nestjs/common';
import type {
  MembershipStatus,
  TenantStatus,
} from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';

export interface RoleSummary {
  /** Stable machine key (`owner`, `doctor`, ...); use this in code. */
  key: string;
  /** Display name; use this in the UI. */
  name: string;
}

export interface UserMembership {
  tenantId: string;
  tenantName: string;
  tenantStatus: TenantStatus;
  membershipStatus: MembershipStatus;
  /** Roles held in that tenant, by display name. */
  roles: RoleSummary[];
}

/**
 * A user's memberships across ALL tenants (login response, /me/memberships).
 * Global identity data, so it uses the unscoped client on purpose; it never
 * returns anything that belongs to a tenant beyond its name and status.
 * Removed memberships are not listed.
 */
@Injectable()
export class UserMembershipsService {
  constructor(private readonly prisma: PrismaService) {}

  async listUserMemberships(userId: string): Promise<UserMembership[]> {
    const membershipRows = await this.prisma.tenantMembership.findMany({
      where: { userId, status: { not: 'removed' } },
      select: {
        status: true,
        tenant: { select: { id: true, name: true, status: true } },
        roles: { select: { role: { select: { key: true, name: true } } } },
      },
      orderBy: [{ tenant: { name: 'asc' } }, { id: 'asc' }],
    });
    return membershipRows.map((membershipRow) => ({
      tenantId: membershipRow.tenant.id,
      tenantName: membershipRow.tenant.name,
      tenantStatus: membershipRow.tenant.status,
      membershipStatus: membershipRow.status,
      roles: membershipRow.roles
        .map(({ role }) => ({ key: role.key, name: role.name }))
        .sort((roleA, roleB) => roleA.name.localeCompare(roleB.name)),
    }));
  }
}
