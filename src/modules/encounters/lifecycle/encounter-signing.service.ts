import { Injectable } from '@nestjs/common';
import { Clock } from '../../../common/security/clock.js';
import { RequestContext } from '../../../context/request-context.js';
import { TenantPrismaService } from '../../../prisma/tenant-prisma.service.js';
import { AppointmentCompletionService } from '../../appointments/lifecycle/appointment-completion.service.js';
import { AuditService } from '../../audit/audit.service.js';
import {
  ENCOUNTER_RELATIONS,
  type EncounterVersionDto,
} from '../dto/encounter.dto.js';
import {
  lockDraftEncounter,
  rethrowEncounterWriteError,
} from '../drafting/encounter-draft-guard.js';
import { PrescriptionIssuingService } from '../prescriptions/prescription-issuing.service.js';
import { assertSignAllowed } from './encounter.policy.js';

/** Signing a consultation (plans/04-encounters §7.3, §8). Irreversible. Tenant-scoped client only. */
@Injectable()
export class EncounterSigningService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly context: RequestContext,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly appointmentCompletion: AppointmentCompletionService,
    private readonly prescriptionIssuing: PrescriptionIssuingService,
  ) {}

  /**
   * In this order, in one transaction: take the draft's row lock (so no
   * diagnosis or prescription change can slip in), check who signs and that
   * the note is complete, issue the prescription (if any), complete the linked
   * appointment, then leave `draft`. The database refuses
   * every later change to the record.
   */
  async signEncounter({
    encounterId,
    dto,
  }: {
    encounterId: string;
    dto: EncounterVersionDto;
  }) {
    const signerMembershipId = this.context.membershipId;
    if (!signerMembershipId) {
      throw new Error('No membership in the request context.');
    }
    const now = this.clock.now();
    try {
      return await this.db.$transaction(async (tx) => {
        await lockDraftEncounter(tx, {
          encounterId,
          updatedByMembershipId: signerMembershipId,
          expectedVersion: dto.version,
          whenNotDraft: 'CONFLICT',
        });
        const encounter = await tx.encounter.findUniqueOrThrow({
          where: { id: encounterId },
          select: {
            status: true,
            practitionerMembershipId: true,
            assessment: true,
            appointmentId: true,
            _count: { select: { diagnoses: true } },
          },
        });
        assertSignAllowed({
          encounter,
          diagnosisCount: encounter._count.diagnoses,
          signerMembershipId,
        });
        // While the record is still a draft: the trigger refuses the snapshot afterwards.
        await this.prescriptionIssuing.issuePrescription(tx, {
          encounterId,
          issuedAt: now,
        });
        if (encounter.appointmentId) {
          await this.appointmentCompletion.completeAppointment(tx, {
            appointmentId: encounter.appointmentId,
          });
        }
        const signedEncounter = await tx.encounter.update({
          where: { id: encounterId },
          data: {
            status: 'finalized',
            finalizedAt: now,
            finalizedByMembershipId: signerMembershipId,
          },
          include: ENCOUNTER_RELATIONS,
        });
        await this.audit.recordAuditEntry(tx, {
          action: 'encounter.signed',
          entityType: 'encounter',
          entityId: encounterId,
          changedFields: ['finalizedAt', 'status'],
        });
        return signedEncounter;
      });
    } catch (error) {
      rethrowEncounterWriteError(error);
    }
  }
}
