import { Injectable } from '@nestjs/common';
import { DomainError } from '../../common/errors/domain-error.js';
import { pageMeta } from '../../common/dto/pagination.js';
import { RequestContext } from '../../context/request-context.js';
import { TenantPrismaService } from '../../prisma/tenant-prisma.service.js';
import { AuditService, changedFieldNames } from '../audit/audit.service.js';
import type {
  CreateBranchDto,
  ListBranchesQuery,
  UpdateBranchDto,
} from './dto/branch.dto.js';

/** Uses ONLY the tenant-scoped client; the tenant comes from the context. */
@Injectable()
export class BranchesService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly context: RequestContext,
    private readonly audit: AuditService,
  ) {}

  async listBranches(query: ListBranchesQuery) {
    const branchFilter =
      query.isActive === undefined ? {} : { isActive: query.isActive };
    const [branchRows, totalItems] = await Promise.all([
      this.db.branch.findMany({
        where: branchFilter,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.db.branch.count({ where: branchFilter }),
    ]);
    return {
      branchRows,
      meta: pageMeta(query.page, query.pageSize, totalItems),
    };
  }

  async getBranch(id: string) {
    const branchRow = await this.db.branch.findUnique({ where: { id } });
    if (!branchRow) throw new DomainError('NOT_FOUND');
    return branchRow;
  }

  createBranch(dto: CreateBranchDto) {
    const tenantId = this.context.requireTenant();
    return this.db.$transaction(async (tx) => {
      const createdBranch = await tx.branch.create({
        data: {
          tenantId,
          name: dto.name,
          ...(dto.addressLine !== undefined && {
            addressLine: dto.addressLine,
          }),
          ...(dto.city !== undefined && { city: dto.city }),
          ...(dto.province !== undefined && { province: dto.province }),
          ...(dto.contactPhone !== undefined && {
            contactPhone: dto.contactPhone,
          }),
          ...(dto.timezone !== undefined && { timezone: dto.timezone }),
          ...(dto.isActive !== undefined && { isActive: dto.isActive }),
        },
      });
      await this.audit.recordAuditEntry(tx, {
        action: 'branch.created',
        entityType: 'branch',
        entityId: createdBranch.id,
        changedFields: Object.keys(dto).sort(),
      });
      return createdBranch;
    });
  }

  updateBranch(id: string, dto: UpdateBranchDto) {
    const branchPatch = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.addressLine !== undefined && { addressLine: dto.addressLine }),
      ...(dto.city !== undefined && { city: dto.city }),
      ...(dto.province !== undefined && { province: dto.province }),
      ...(dto.contactPhone !== undefined && { contactPhone: dto.contactPhone }),
      ...(dto.timezone !== undefined && { timezone: dto.timezone }),
      ...(dto.isActive !== undefined && { isActive: dto.isActive }),
    };
    return this.db.$transaction(async (tx) => {
      const currentBranch = await tx.branch.findUnique({ where: { id } });
      if (!currentBranch) throw new DomainError('NOT_FOUND');
      const changedFields = changedFieldNames(currentBranch, branchPatch);
      if (changedFields.length === 0) return currentBranch;
      const updatedBranch = await tx.branch.update({
        where: { id },
        data: branchPatch,
      });
      await this.audit.recordAuditEntry(tx, {
        action: 'branch.updated',
        entityType: 'branch',
        entityId: id,
        changedFields,
      });
      return updatedBranch;
    });
  }
}
