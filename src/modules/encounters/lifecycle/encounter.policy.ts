import { DomainError } from '../../../common/errors/domain-error.js';
import { FIELD_ERROR_CODES } from '../../../common/errors/error-codes.js';
import type {
  AppointmentStatus,
  EncounterStatus,
  MembershipStatus,
} from '../../../generated/prisma/client.js';

/**
 * The encounter state machine (plans/04-encounters §6, §7). Pure: the services
 * load the facts and call these after the version check.
 */

/** Notes, vital signs and diagnoses change only while the encounter is a draft. */
export function assertEncounterEditable(status: EncounterStatus): void {
  if (status !== 'draft') throw new DomainError('RECORD_FINALIZED');
}

/**
 * Signing (§7.3), checked in this order: the status, then who signs, then
 * whether the note is complete (a non-blank assessment or a diagnosis; Q8
 * item 1, E6).
 */
export function assertSignAllowed({
  encounter,
  diagnosisCount,
  signerMembershipId,
}: {
  encounter: {
    status: EncounterStatus;
    practitionerMembershipId: string;
    assessment: string | null;
  };
  diagnosisCount: number;
  signerMembershipId: string;
}): void {
  if (encounter.status !== 'draft') throw new DomainError('CONFLICT');
  if (encounter.practitionerMembershipId !== signerMembershipId) {
    throw new DomainError('NOT_ENCOUNTER_PRACTITIONER');
  }
  const hasAssessment = (encounter.assessment ?? '').trim() !== '';
  if (!hasAssessment && diagnosisCount === 0) {
    throw new DomainError('ENCOUNTER_INCOMPLETE');
  }
}

/**
 * A consultation with a prescription is signed only when the doctor's profile
 * holds what a prescription must show (plans/04-prescriptions §7.3): the PRC
 * licence number. The PTR number is printed when present (§16 item 2).
 */
export function assertPrescriberDetailsComplete(profile: {
  prcLicenseNumber: string | null;
  ptrNumber: string | null;
}): void {
  if ((profile.prcLicenseNumber ?? '').trim() === '') {
    throw new DomainError('PRESCRIBER_DETAILS_MISSING', {
      details: [
        {
          field: 'prcLicenseNumber',
          code: 'REQUIRED',
          message: FIELD_ERROR_CODES.REQUIRED,
        },
      ],
    });
  }
}

/**
 * The signature placed on a prescription being issued (plans/04-prescriptions
 * §7.3, P8): the doctor's active one when their template places a stored
 * signature, refused when there is none; none when they sign by hand.
 */
export function resolvePrescriptionSignatureId({
  embedSignature,
  activeSignatureId,
}: {
  embedSignature: boolean;
  activeSignatureId: string | null;
}): string | null {
  if (!embedSignature) return null;
  if (activeSignatureId === null) throw new DomainError('SIGNATURE_MISSING');
  return activeSignatureId;
}

/** A draft started by mistake is voided; a signed record never is. */
export function assertVoidAllowed(status: EncounterStatus): void {
  if (status !== 'draft') throw new DomainError('CONFLICT');
}

/** A correction is added only beside a signed record. */
export function assertAmendAllowed(status: EncounterStatus): void {
  if (status !== 'finalized') throw new DomainError('CONFLICT');
}

/** The patient has arrived (checked in) for this very consultation, at this branch. */
export function assertAppointmentCanStartEncounter({
  appointment,
  patientId,
  branchId,
}: {
  appointment: {
    status: AppointmentStatus;
    patientId: string;
    branchId: string;
  };
  patientId: string;
  branchId: string;
}): void {
  const isSameVisit =
    appointment.status === 'checked_in' &&
    appointment.patientId === patientId &&
    appointment.branchId === branchId;
  if (!isSameVisit) throw new DomainError('CONFLICT');
}

/** The member who will sign is an active member with an active practitioner profile. */
export function assertIsActivePractitioner(practitionerMember: {
  status: MembershipStatus;
  practitionerProfile: { isActive: boolean } | null;
}): void {
  if (
    practitionerMember.status !== 'active' ||
    !practitionerMember.practitionerProfile?.isActive
  ) {
    throw new DomainError('NOT_A_PRACTITIONER');
  }
}
