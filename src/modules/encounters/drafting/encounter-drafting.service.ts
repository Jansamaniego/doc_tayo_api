import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { RequestContext } from '../../../context/request-context.js';
import { TenantPrismaService } from '../../../prisma/tenant-prisma.service.js';
import { PERMISSIONS } from '../../access-control/catalog.js';
import { AuditService, changedFieldNames } from '../../audit/audit.service.js';
import {
  ENCOUNTER_RELATIONS,
  type SaveEncounterDraftDto,
} from '../dto/encounter.dto.js';
import {
  assertEncounterEditable,
  assertIsActivePractitioner,
} from '../lifecycle/encounter.policy.js';
import {
  lockDraftEncounter,
  rethrowEncounterWriteError,
} from './encounter-draft-guard.js';

/** What only a holder of `encounters.document` may change (§5.2, E5): the doctor's notes and who signs. */
const DOCUMENTATION_FIELDS = [
  'subjective',
  'objective',
  'assessment',
  'plan',
  'practitionerMembershipId',
] as const;

/** Server-side draft saving (frontend D-15, plans/04-encounters §5.2). Tenant-scoped client only. */
@Injectable()
export class EncounterDraftingService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly context: RequestContext,
    private readonly audit: AuditService,
  ) {}

  /**
   * Saves the fields sent. A signed record answers `RECORD_FINALIZED` before a
   * stale version does: the client must stop autosaving, not reload and retry.
   * A save that changes nothing writes nothing.
   */
  async saveEncounterDraft({
    encounterId,
    dto,
  }: {
    encounterId: string;
    dto: SaveEncounterDraftDto;
  }) {
    const updatedByMembershipId = this.context.membershipId;
    if (!updatedByMembershipId) {
      throw new Error('No membership in the request context.');
    }
    const { version: expectedVersion, ...sentFields } = dto;
    const fieldsToSave = Object.fromEntries(
      Object.entries(sentFields).filter(([, value]) => value !== undefined),
    ) as Omit<SaveEncounterDraftDto, 'version'>;
    const isDocumenting = DOCUMENTATION_FIELDS.some(
      (field) => fieldsToSave[field] !== undefined,
    );
    const canDocument = this.context.permissions.has(
      PERMISSIONS.ENCOUNTERS_DOCUMENT,
    );
    if (isDocumenting && !canDocument) throw new DomainError('FORBIDDEN');

    try {
      return await this.db.$transaction(async (tx) => {
        const currentEncounter = await tx.encounter.findUnique({
          where: { id: encounterId },
          include: ENCOUNTER_RELATIONS,
        });
        if (!currentEncounter) throw new DomainError('NOT_FOUND');
        assertEncounterEditable(currentEncounter.status);
        if (currentEncounter.version !== expectedVersion) {
          throw new DomainError('VERSION_CONFLICT');
        }
        const changedFields = changedFieldNames(currentEncounter, fieldsToSave);
        if (changedFields.length === 0) return currentEncounter;

        if (changedFields.includes('practitionerMembershipId')) {
          const newPractitioner = await tx.tenantMembership.findUnique({
            where: { id: fieldsToSave.practitionerMembershipId },
            select: {
              status: true,
              practitionerProfile: { select: { isActive: true } },
            },
          });
          if (!newPractitioner) throw new DomainError('NOT_FOUND');
          assertIsActivePractitioner(newPractitioner);
        }
        // Re-checks status and version under the row lock: the read above was not locked.
        await lockDraftEncounter(tx, {
          encounterId,
          updatedByMembershipId,
          expectedVersion,
          whenNotDraft: 'RECORD_FINALIZED',
        });
        const savedEncounter = await tx.encounter.update({
          where: { id: encounterId },
          data: fieldsToSave,
          include: ENCOUNTER_RELATIONS,
        });
        await this.audit.recordAuditEntry(tx, {
          action: 'encounter.updated',
          entityType: 'encounter',
          entityId: encounterId,
          changedFields,
        });
        return savedEncounter;
      });
    } catch (error) {
      rethrowEncounterWriteError(error);
    }
  }
}
