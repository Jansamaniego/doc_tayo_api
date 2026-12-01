import { Injectable } from '@nestjs/common';
import { RequestContext } from '../../../context/request-context.js';
import type { TenantTransaction } from '../../../prisma/tenant-prisma.service.js';
import { TenantPrismaService } from '../../../prisma/tenant-prisma.service.js';
import { AuditService } from '../../audit/audit.service.js';
import { ENCOUNTER_RELATIONS } from '../dto/encounter.dto.js';
import {
  lockDraftEncounter,
  rethrowEncounterWriteError,
} from './encounter-draft-guard.js';

/** The audit row a change to a draft writes; `undefined` when nothing changed. */
export type DraftChangeAuditEntry =
  { action: string; changedFields: string[] } | undefined;

/**
 * One write to a part of a draft consultation (a diagnosis, the prescription),
 * the same way every time (plans/04-encounters §8): lock the draft and move its
 * version on (E9), run the change, record it, and answer with the whole
 * consultation. Tenant-scoped client only.
 */
@Injectable()
export class EncounterDraftWriter {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly context: RequestContext,
    private readonly audit: AuditService,
  ) {}

  async writeToDraft({
    encounterId,
    change,
  }: {
    encounterId: string;
    /** Returns the audit entry, or nothing when nothing changed (then no row is written). */
    change: (
      tx: TenantTransaction,
      actingMembershipId: string,
    ) => Promise<DraftChangeAuditEntry>;
  }) {
    const actingMembershipId = this.context.membershipId;
    if (!actingMembershipId) {
      throw new Error('No membership in the request context.');
    }
    try {
      return await this.db.$transaction(async (tx) => {
        await lockDraftEncounter(tx, {
          encounterId,
          updatedByMembershipId: actingMembershipId,
          whenNotDraft: 'RECORD_FINALIZED',
        });
        const auditEntry = await change(tx, actingMembershipId);
        if (auditEntry) {
          await this.audit.recordAuditEntry(tx, {
            ...auditEntry,
            entityType: 'encounter',
            entityId: encounterId,
          });
        }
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
