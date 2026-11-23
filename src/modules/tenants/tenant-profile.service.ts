import { Injectable } from '@nestjs/common';
import { RequestContext } from '../../context/request-context.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService, changedFieldNames } from '../audit/audit.service.js';
import type { UpdateTenantDto } from './dto/tenant.dto.js';

/** Profile of the ACTIVE tenant only: the id always comes from the context. */
@Injectable()
export class TenantProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly context: RequestContext,
    private readonly audit: AuditService,
  ) {}

  getTenantProfile() {
    return this.prisma.tenant.findUniqueOrThrow({
      where: { id: this.context.requireTenant() },
    });
  }

  async updateTenantProfile(dto: UpdateTenantDto) {
    const tenantId = this.context.requireTenant();
    const tenantPatch = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.timezone !== undefined && { timezone: dto.timezone }),
      ...(dto.contactEmail !== undefined && { contactEmail: dto.contactEmail }),
      ...(dto.contactPhone !== undefined && { contactPhone: dto.contactPhone }),
    };
    return this.prisma.$transaction(async (tx) => {
      const currentTenant = await tx.tenant.findUniqueOrThrow({
        where: { id: tenantId },
      });
      const changedFields = changedFieldNames(currentTenant, tenantPatch);
      if (changedFields.length === 0) return currentTenant;
      const updatedTenant = await tx.tenant.update({
        where: { id: tenantId },
        data: tenantPatch,
      });
      await this.audit.recordAuditEntry(tx, {
        action: 'tenant.updated',
        entityType: 'tenant',
        entityId: tenantId,
        changedFields,
      });
      return updatedTenant;
    });
  }
}
