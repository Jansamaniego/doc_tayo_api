import { DomainError } from '../../../common/errors/domain-error.js';
import {
  FIELD_ERROR_CODES,
  type FieldErrorCode,
} from '../../../common/errors/error-codes.js';
import type { TenantTransaction } from '../../../prisma/tenant-prisma.service.js';
import { findAppointmentTimeProblem } from '../lifecycle/appointment.policy.js';

export function rejectBookingField(field: string, code: FieldErrorCode): never {
  throw new DomainError('VALIDATION_FAILED', {
    details: [{ field, code, message: FIELD_ERROR_CODES[code] }],
  });
}

export function assertAppointmentTimesAllowed(times: {
  startsAt: Date;
  endsAt: Date;
  now: Date;
}): void {
  const problem = findAppointmentTimeProblem(times);
  if (problem) rejectBookingField(problem.field, problem.code);
}

/**
 * The booking rules about who and what (plans/04-appointments §7), in order:
 * everything must exist in this clinic (unknown and another clinic's look the
 * same), then be usable. Pass `branchId` and `serviceId` only when they are
 * being chosen: an old appointment keeps a branch or service deactivated since.
 */
export async function assertCanBeBooked(
  tx: TenantTransaction,
  {
    branchId,
    patientId,
    practitionerMembershipId,
    serviceId,
  }: {
    branchId?: string;
    patientId: string;
    practitionerMembershipId: string;
    serviceId?: string | null;
  },
) {
  const branch = branchId
    ? await tx.branch.findUnique({ where: { id: branchId } })
    : undefined;
  const patient = await tx.patient.findUnique({
    where: { id: patientId },
    select: { archivedAt: true },
  });
  const practitionerMember = await tx.tenantMembership.findUnique({
    where: { id: practitionerMembershipId },
    select: {
      status: true,
      practitionerProfile: { select: { isActive: true } },
    },
  });
  const service = serviceId
    ? await tx.service.findUnique({ where: { id: serviceId } })
    : undefined;
  if (
    branch === null ||
    patient === null ||
    practitionerMember === null ||
    service === null
  ) {
    throw new DomainError('NOT_FOUND');
  }
  if (branch && !branch.isActive) {
    rejectBookingField('branchId', 'INVALID_VALUE');
  }
  if (service && !service.isActive) {
    rejectBookingField('serviceId', 'INVALID_VALUE');
  }
  if (
    practitionerMember.status !== 'active' ||
    !practitionerMember.practitionerProfile?.isActive
  ) {
    throw new DomainError('NOT_A_PRACTITIONER');
  }
  if (patient.archivedAt) throw new DomainError('PATIENT_ARCHIVED');
  return { service };
}
