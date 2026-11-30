import { Injectable } from '@nestjs/common';
import { Clock } from '../../../common/security/clock.js';
import { RequestContext } from '../../../context/request-context.js';
import { TenantPrismaService } from '../../../prisma/tenant-prisma.service.js';
import { AuditService } from '../../audit/audit.service.js';
import {
  ENCOUNTER_RELATIONS,
  type VoidEncounterDto,
} from '../dto/encounter.dto.js';
import {
  lockDraftEncounter,
  rethrowEncounterWriteError,
} from '../drafting/encounter-draft-guard.js';
import { assertVoidAllowed } from './encounter.policy.js';

/**
 * Voiding a draft started by mistake (plans/04-encounters §7.4). Never deleted;
 * the appointment stays checked in, so a new consultation can be started for
 * it (E4). Tenant-scoped client only.
 */
@Injectable()
export class EncounterVoidingService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly context: RequestContext,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  async voidEncounter({
    encounterId,
    dto,
  }: {
    encounterId: string;
    dto: VoidEncounterDto;
  }) {
    const voidingMembershipId = this.context.membershipId;
    if (!voidingMembershipId) {
      throw new Error('No membership in the request context.');
    }
    const now = this.clock.now();
    try {
      return await this.db.$transaction(async (tx) => {
        await lockDraftEncounter(tx, {
          encounterId,
          updatedByMembershipId: voidingMembershipId,
          expectedVersion: dto.version,
          whenNotDraft: 'CONFLICT',
        });
        const { status } = await tx.encounter.findUniqueOrThrow({
          where: { id: encounterId },
          select: { status: true },
        });
        assertVoidAllowed(status);
        const voidedEncounter = await tx.encounter.update({
          where: { id: encounterId },
          data: { status: 'voided', voidedAt: now, voidReason: dto.reason },
          include: ENCOUNTER_RELATIONS,
        });
        await this.audit.recordAuditEntry(tx, {
          action: 'encounter.voided',
          entityType: 'encounter',
          entityId: encounterId,
          changedFields: ['status', 'voidReason'],
        });
        return voidedEncounter;
      });
    } catch (error) {
      rethrowEncounterWriteError(error);
    }
  }
}
