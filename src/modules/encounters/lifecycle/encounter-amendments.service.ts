import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { Clock } from '../../../common/security/clock.js';
import { RequestContext } from '../../../context/request-context.js';
import { TenantPrismaService } from '../../../prisma/tenant-prisma.service.js';
import { AuditService } from '../../audit/audit.service.js';
import {
  type AmendEncounterDto,
  ENCOUNTER_RELATIONS,
} from '../dto/encounter.dto.js';
import { rethrowEncounterWriteError } from '../drafting/encounter-draft-guard.js';
import { assertAmendAllowed } from './encounter.policy.js';

/**
 * Corrections to a signed consultation (plans/04-encounters §7.4): added
 * beside the record, which itself never changes. Any holder of
 * `encounters.sign` may amend; the author is recorded. Tenant-scoped client only.
 */
@Injectable()
export class EncounterAmendmentsService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly context: RequestContext,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  async amendEncounter({
    encounterId,
    dto,
  }: {
    encounterId: string;
    dto: AmendEncounterDto;
  }) {
    const authorMembershipId = this.context.membershipId;
    if (!authorMembershipId) {
      throw new Error('No membership in the request context.');
    }
    try {
      return await this.db.$transaction(async (tx) => {
        const encounter = await tx.encounter.findUnique({
          where: { id: encounterId },
          select: { status: true },
        });
        if (!encounter) throw new DomainError('NOT_FOUND');
        assertAmendAllowed(encounter.status);
        await tx.encounterAmendment.create({
          data: {
            tenantId: this.context.requireTenant(),
            encounterId,
            text: dto.text,
            reason: dto.reason,
            authorMembershipId,
            // The app's clock, like the signature it is added beside.
            createdAt: this.clock.now(),
          },
        });
        await this.audit.recordAuditEntry(tx, {
          action: 'encounter.amended',
          entityType: 'encounter',
          entityId: encounterId,
          changedFields: ['reason', 'text'],
        });
        return tx.encounter.findUniqueOrThrow({
          where: { id: encounterId },
          include: ENCOUNTER_RELATIONS,
        });
      });
    } catch (error) {
      rethrowEncounterWriteError(error);
    }
  }
}
