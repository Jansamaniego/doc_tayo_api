import { Injectable } from '@nestjs/common';
import { pageMeta } from '../../common/dto/pagination.js';
import { DomainError } from '../../common/errors/domain-error.js';
import { RequestContext } from '../../context/request-context.js';
import { Prisma } from '../../generated/prisma/client.js';
import { TenantPrismaService } from '../../prisma/tenant-prisma.service.js';
import { AuditService, changedFieldNames } from '../audit/audit.service.js';
import type {
  CreateServiceDto,
  ListServicesQuery,
  UpdateServiceDto,
} from './dto/service.dto.js';

/** The sent fields as a plain object (the DTO is a class). */
type ServicePatch = {
  [Field in keyof UpdateServiceDto]: UpdateServiceDto[Field];
};

/** `"500"` and `"500.00"` are the same price: compare and store one spelling. */
const normalizePrice = (price: string | null) =>
  price === null ? null : new Prisma.Decimal(price).toFixed(2);

/** Uses ONLY the tenant-scoped client; another clinic's service is simply not found. */
@Injectable()
export class ServiceCatalogService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly context: RequestContext,
    private readonly audit: AuditService,
  ) {}

  async listServices(query: ListServicesQuery) {
    const serviceFilter = query.includeInactive ? {} : { isActive: true };
    const [services, totalItems] = await Promise.all([
      this.db.service.findMany({
        where: serviceFilter,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.db.service.count({ where: serviceFilter }),
    ]);
    return {
      services,
      meta: pageMeta(query.page, query.pageSize, totalItems),
    };
  }

  async getService(serviceId: string) {
    const service = await this.db.service.findUnique({
      where: { id: serviceId },
    });
    if (!service) throw new DomainError('NOT_FOUND');
    return service;
  }

  /** A name already in use, ignoring case, is `CONFLICT_UNIQUE`. */
  createService(dto: CreateServiceDto) {
    const tenantId = this.context.requireTenant();
    return this.db.$transaction(async (tx) => {
      const createdService = await tx.service.create({
        data: {
          tenantId,
          name: dto.name,
          description: dto.description ?? null,
          defaultDurationMinutes: dto.defaultDurationMinutes,
          price: dto.price ?? null,
        },
      });
      await this.audit.recordAuditEntry(tx, {
        action: 'service.created',
        entityType: 'service',
        entityId: createdService.id,
        // Only what the caller sent: a validated body also carries the rest as undefined.
        changedFields: Object.entries(dto)
          .filter(([, value]) => value !== undefined)
          .map(([field]) => field)
          .sort(),
      });
      return createdService;
    });
  }

  updateService({
    serviceId,
    dto,
  }: {
    serviceId: string;
    dto: UpdateServiceDto;
  }) {
    const patch = Object.fromEntries(
      Object.entries(dto).filter(([, value]) => value !== undefined),
    ) as ServicePatch;
    if (patch.price !== undefined) patch.price = normalizePrice(patch.price);
    return this.db.$transaction(async (tx) => {
      const currentService = await tx.service.findUnique({
        where: { id: serviceId },
      });
      if (!currentService) throw new DomainError('NOT_FOUND');
      const changedFields = changedFieldNames(
        {
          ...currentService,
          price: currentService.price?.toFixed(2) ?? null,
        },
        patch,
      );
      if (changedFields.length === 0) return currentService;
      const updatedService = await tx.service.update({
        where: { id: serviceId },
        data: patch,
      });
      await this.audit.recordAuditEntry(tx, {
        action: 'service.updated',
        entityType: 'service',
        entityId: serviceId,
        changedFields,
      });
      return updatedService;
    });
  }
}
