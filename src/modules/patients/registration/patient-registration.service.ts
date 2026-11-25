import { Injectable } from '@nestjs/common';
import { RequestContext } from '../../../context/request-context.js';
import { TenantPrismaService } from '../../../prisma/tenant-prisma.service.js';
import { AuditService } from '../../audit/audit.service.js';
import { type CreatePatientDto, toPatientColumns } from '../dto/patient.dto.js';
import { formatPatientNumber } from './patient-number.js';

const PATIENT_NUMBER_COUNTER_KEY = 'patient_number';

/** Uses ONLY the tenant-scoped client; the clinic and the member come from the context. */
@Injectable()
export class PatientRegistrationService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly context: RequestContext,
    private readonly audit: AuditService,
  ) {}

  /**
   * Registers a patient and hands out the clinic's next patient number in the
   * same transaction (plans/04 §7.1). The counter row is created on first use
   * (`ON CONFLICT DO NOTHING`, safe when two first registrations race) and then
   * incremented by a row-locked UPDATE, so concurrent registrations in one
   * clinic take turns and get consecutive numbers, and a failed registration
   * gives its number back by rolling back.
   */
  registerPatient(dto: CreatePatientDto) {
    const tenantId = this.context.requireTenant();
    const registeringMembershipId = this.context.membershipId;
    if (!registeringMembershipId) {
      throw new Error('No membership in the request context.');
    }
    return this.db.$transaction(async (tx) => {
      await tx.tenantCounter.createMany({
        data: [{ tenantId, key: PATIENT_NUMBER_COUNTER_KEY, value: 0 }],
        skipDuplicates: true,
      });
      const counter = await tx.tenantCounter.update({
        where: { tenantId_key: { tenantId, key: PATIENT_NUMBER_COUNTER_KEY } },
        data: { value: { increment: 1 } },
      });
      const suppliedColumns = toPatientColumns(dto);
      const registeredPatient = await tx.patient.create({
        data: {
          ...suppliedColumns,
          firstName: dto.firstName,
          lastName: dto.lastName,
          tenantId,
          patientNumber: formatPatientNumber(counter.value),
          createdByMembershipId: registeringMembershipId,
          updatedByMembershipId: registeringMembershipId,
        },
      });
      await this.audit.recordAuditEntry(tx, {
        action: 'patient.registered',
        entityType: 'patient',
        entityId: registeredPatient.id,
        // Only what the caller sent: a validated body also carries every undeclared field as undefined.
        changedFields: Object.keys(suppliedColumns).sort(),
      });
      return registeredPatient;
    });
  }
}
