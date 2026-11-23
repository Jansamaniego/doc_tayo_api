import { Injectable } from '@nestjs/common';
import { RequestContext } from '../../context/request-context.js';
import { TenantPrismaService } from '../../prisma/tenant-prisma.service.js';
import { PERMISSION_DESCRIPTIONS } from './catalog.js';

/** The active clinic's roles and the code catalog, for the member screens. */
@Injectable()
export class RolesService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly context: RequestContext,
  ) {}

  async listRoles() {
    const [roles, callerOwnerLinks] = await Promise.all([
      this.db.role.findMany({
        orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
        select: {
          id: true,
          key: true,
          name: true,
          isSystem: true,
          permissions: { select: { permission: { select: { key: true } } } },
        },
      }),
      this.db.membershipRole.count({
        where: {
          membershipId: this.context.membershipId!,
          role: { key: 'owner' },
        },
      }),
    ]);
    return roles.map((role) => ({
      id: role.id,
      key: role.key,
      name: role.name,
      isSystem: role.isSystem,
      permissions: role.permissions
        .map((rolePermission) => rolePermission.permission.key)
        .sort(),
      // Mirrors the member policy: only owners grant the owner role.
      assignable: role.key !== 'owner' || callerOwnerLinks > 0,
    }));
  }

  listPermissions() {
    return Object.entries(PERMISSION_DESCRIPTIONS)
      .map(([key, description]) => ({ key, description }))
      .sort((permissionA, permissionB) =>
        permissionA.key.localeCompare(permissionB.key),
      );
  }
}
