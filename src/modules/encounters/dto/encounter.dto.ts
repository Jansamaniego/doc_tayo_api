import {
  ApiExtraModels,
  ApiProperty,
  ApiPropertyOptional,
  getSchemaPath,
} from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { PageMetaResponse } from '../../../common/dto/page-meta.dto.js';
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
} from '../../../common/dto/pagination.js';
import { BlankToNull, Trim } from '../../../common/validation/trim.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { computeBodyMassIndex } from '../vital-signs/vital-sign-ranges.js';
import { PrescriptionResponse } from './prescription.dto.js';

const STATUSES = ['draft', 'finalized', 'voided'] as const;
type Status = (typeof STATUSES)[number];
const SEXES = ['female', 'male', 'unknown'] as const;
export const MAX_CHIEF_COMPLAINT_LENGTH = 1_000;
export const MAX_NOTE_LENGTH = 20_000;
const MAX_REASON_LENGTH = 500;
const MAX_AMENDMENT_LENGTH = 5_000;
const NOTE_DESCRIPTION =
  'Saved as typed; blank text becomes `null`. Needs `encounters.document`.';

export class EncounterIdParams {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  encounterId!: string;
}

export class StartEncounterDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  patientId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  branchId!: string;

  @ApiProperty({
    format: 'uuid',
    description:
      'The doctor who will sign: a member with an active practitioner profile. May differ from the appointment’s.',
  })
  @IsUUID()
  practitionerMembershipId!: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'The checked-in appointment (or walk-in) this consultation is for. Optional: a patient may be seen without one.',
  })
  @IsOptional()
  @IsUUID()
  appointmentId?: string;
}

export class EncounterVersionDto {
  @ApiProperty({
    minimum: 1,
    description: 'The version you read. A stale one is 409 VERSION_CONFLICT.',
  })
  @IsInt()
  @Min(1)
  version!: number;
}

/** Draft saving: only the fields sent change; `null` clears one. */
export class SaveEncounterDraftDto extends EncounterVersionDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_CHIEF_COMPLAINT_LENGTH,
    description:
      'Why the patient came, in their words. Saved as typed; blank becomes `null`.',
  })
  @BlankToNull()
  @IsOptional()
  @IsString()
  @MaxLength(MAX_CHIEF_COMPLAINT_LENGTH)
  chiefComplaint?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_NOTE_LENGTH,
    description: NOTE_DESCRIPTION,
  })
  @BlankToNull()
  @IsOptional()
  @IsString()
  @MaxLength(MAX_NOTE_LENGTH)
  subjective?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_NOTE_LENGTH,
    description: NOTE_DESCRIPTION,
  })
  @BlankToNull()
  @IsOptional()
  @IsString()
  @MaxLength(MAX_NOTE_LENGTH)
  objective?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_NOTE_LENGTH,
    description: NOTE_DESCRIPTION,
  })
  @BlankToNull()
  @IsOptional()
  @IsString()
  @MaxLength(MAX_NOTE_LENGTH)
  assessment?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_NOTE_LENGTH,
    description: NOTE_DESCRIPTION,
  })
  @BlankToNull()
  @IsOptional()
  @IsString()
  @MaxLength(MAX_NOTE_LENGTH)
  plan?: string | null;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Hand the consultation to another practitioner (they will sign it). Needs `encounters.document`.',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsUUID()
  practitionerMembershipId?: string;
}

export class VoidEncounterDto extends EncounterVersionDto {
  @ApiProperty({
    maxLength: MAX_REASON_LENGTH,
    example: 'Started for the wrong patient',
  })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_REASON_LENGTH)
  reason!: string;
}

export class AmendEncounterDto {
  @ApiProperty({
    maxLength: MAX_AMENDMENT_LENGTH,
    description: 'The correction or addition, shown beside the signed record.',
  })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_AMENDMENT_LENGTH)
  text!: string;

  @ApiProperty({
    maxLength: MAX_REASON_LENGTH,
    example: 'Patient corrected the history',
  })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_REASON_LENGTH)
  reason!: string;
}

class EncounterPageQuery {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: MAX_PAGE_SIZE,
    default: DEFAULT_PAGE_SIZE,
  })
  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  pageSize: number = DEFAULT_PAGE_SIZE;
}

/** At least one filter is required (checked in the service). */
export class ListEncountersQuery extends EncounterPageQuery {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'The consultation of this appointment.',
  })
  @IsOptional()
  @IsUUID()
  appointmentId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      "A practitioner's consultations (with `status=draft`: unsigned ones).",
  })
  @IsOptional()
  @IsUUID()
  practitionerMembershipId?: string;

  @ApiPropertyOptional({ enum: STATUSES })
  @IsOptional()
  @IsIn(STATUSES)
  status?: Status;
}

export class ListPatientEncountersQuery extends EncounterPageQuery {
  @ApiPropertyOptional({
    default: false,
    description: 'Also list consultations voided as started by mistake.',
  })
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsOptional()
  @IsBoolean()
  includeVoided?: boolean;
}

export class EncounterPatientResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: 'P-000123' }) patientNumber!: string;
  @ApiProperty() firstName!: string;
  @ApiProperty() lastName!: string;
  @ApiProperty({ enum: SEXES }) sex!: (typeof SEXES)[number];
  @ApiProperty({
    type: String,
    nullable: true,
    example: '1990-05-17',
    description: 'A date, never a time.',
  })
  birthDate!: string | null;
}

export class EncounterSummaryPatientResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: 'P-000123' }) patientNumber!: string;
  @ApiProperty() firstName!: string;
  @ApiProperty() lastName!: string;
}

export class EncounterPractitionerResponse {
  @ApiProperty({ format: 'uuid' }) membershipId!: string;
  @ApiProperty({ format: 'uuid' }) profileId!: string;
  @ApiProperty({ example: 'Dra. Ana Cruz, MD' }) displayName!: string;
}

export class EncounterMemberResponse {
  @ApiProperty({ format: 'uuid' }) membershipId!: string;
  @ApiProperty() fullName!: string;
}

export class VitalSignsResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'date-time' }) measuredAt!: string;
  @ApiProperty({ type: Number, nullable: true }) systolicMmhg!: number | null;
  @ApiProperty({ type: Number, nullable: true }) diastolicMmhg!: number | null;
  @ApiProperty({ type: Number, nullable: true }) heartRateBpm!: number | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Breaths per minute.',
  })
  respiratoryRate!: number | null;
  @ApiProperty({ type: Number, nullable: true }) temperatureC!: number | null;
  @ApiProperty({ type: Number, nullable: true })
  oxygenSaturationPct!: number | null;
  @ApiProperty({ type: Number, nullable: true }) weightKg!: number | null;
  @ApiProperty({ type: Number, nullable: true }) heightCm!: number | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'kg/m², one decimal; computed when the set has weight and height.',
  })
  bmi!: number | null;
  @ApiProperty({ type: EncounterMemberResponse })
  recordedBy!: EncounterMemberResponse;
}

export class DiagnosisResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ type: String, nullable: true, example: 'J06.9' })
  icd10Code!: string | null;
  @ApiProperty() description!: string;
  @ApiProperty() isPrimary!: boolean;
}

export class AmendmentResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() text!: string;
  @ApiProperty() reason!: string;
  @ApiProperty({ type: EncounterMemberResponse })
  author!: EncounterMemberResponse;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

@ApiExtraModels(EncounterMemberResponse, PrescriptionResponse)
export class EncounterResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: STATUSES }) status!: Status;
  @ApiProperty({ format: 'uuid' }) branchId!: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  appointmentId!: string | null;
  @ApiProperty({ type: EncounterPatientResponse })
  patient!: EncounterPatientResponse;
  @ApiProperty({ type: EncounterPractitionerResponse })
  practitioner!: EncounterPractitionerResponse;
  @ApiProperty({ type: String, nullable: true }) chiefComplaint!: string | null;
  @ApiProperty({ type: String, nullable: true }) subjective!: string | null;
  @ApiProperty({ type: String, nullable: true }) objective!: string | null;
  @ApiProperty({ type: String, nullable: true }) assessment!: string | null;
  @ApiProperty({ type: String, nullable: true }) plan!: string | null;
  @ApiProperty({
    type: [VitalSignsResponse],
    description: 'Oldest measurement first.',
  })
  vitalSigns!: VitalSignsResponse[];
  @ApiProperty({
    type: [DiagnosisResponse],
    description: 'The primary first, then in the order added.',
  })
  diagnoses!: DiagnosisResponse[];
  @ApiProperty({ type: [AmendmentResponse], description: 'Oldest first.' })
  amendments!: AmendmentResponse[];
  @ApiProperty({
    nullable: true,
    allOf: [{ $ref: getSchemaPath(PrescriptionResponse) }],
    description:
      'The prescription written in this consultation, or `null`. Numbered and issued when the consultation is signed.',
  })
  prescription!: PrescriptionResponse | null;
  @ApiProperty({ format: 'date-time' }) startedAt!: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  finalizedAt!: string | null;
  // Spelled out: `type` plus `nullable` is emitted as a bare `object` with an `allOf`.
  @ApiProperty({
    nullable: true,
    allOf: [{ $ref: getSchemaPath(EncounterMemberResponse) }],
  })
  finalizedBy!: EncounterMemberResponse | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  voidedAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) voidReason!: string | null;
  @ApiProperty({
    description:
      'Send it back with every save, sign and void. Adding or removing vital signs, diagnoses or the prescription moves it on too.',
  })
  version!: number;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
}

export class EncounterEnvelope {
  @ApiProperty({ type: EncounterResponse }) data!: EncounterResponse;
}

/** A row of `GET /encounters`: no clinical text. */
export class EncounterSummaryResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: STATUSES }) status!: Status;
  @ApiProperty({ format: 'date-time' }) startedAt!: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  appointmentId!: string | null;
  @ApiProperty({ type: EncounterSummaryPatientResponse })
  patient!: EncounterSummaryPatientResponse;
  @ApiProperty({ type: EncounterPractitionerResponse })
  practitioner!: EncounterPractitionerResponse;
}

export class EncounterSummaryListEnvelope {
  @ApiProperty({ type: [EncounterSummaryResponse] })
  data!: EncounterSummaryResponse[];
  @ApiProperty({ type: PageMetaResponse }) meta!: PageMetaResponse;
}

export class EncounterHistoryBranchResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
}

export class EncounterHistoryDiagnosisResponse {
  @ApiProperty({ type: String, nullable: true, example: 'J06.9' })
  icd10Code!: string | null;
  @ApiProperty() description!: string;
  @ApiProperty() isPrimary!: boolean;
}

/** A row of a patient's history. */
export class EncounterHistoryResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: STATUSES }) status!: Status;
  @ApiProperty({ format: 'date-time' }) startedAt!: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  finalizedAt!: string | null;
  @ApiProperty({ type: EncounterHistoryBranchResponse })
  branch!: EncounterHistoryBranchResponse;
  @ApiProperty({ type: EncounterPractitionerResponse })
  practitioner!: EncounterPractitionerResponse;
  @ApiProperty({ type: String, nullable: true }) chiefComplaint!: string | null;
  @ApiProperty({
    type: [EncounterHistoryDiagnosisResponse],
    description: 'Every diagnosis, the primary first.',
  })
  diagnoses!: EncounterHistoryDiagnosisResponse[];
  @ApiProperty() amendmentCount!: number;
}

export class EncounterHistoryListEnvelope {
  @ApiProperty({ type: [EncounterHistoryResponse] })
  data!: EncounterHistoryResponse[];
  @ApiProperty({ type: PageMetaResponse }) meta!: PageMetaResponse;
}

const MEMBER_NAME = {
  select: { id: true, user: { select: { fullName: true } } },
} as const;
const PRACTITIONER = {
  select: {
    id: true,
    practitionerProfile: { select: { id: true, displayName: true } },
  },
} as const;
/** The primary first, then in the order added (uuid v7 ids are time-ordered). */
export const DIAGNOSIS_ORDER = [
  { isPrimary: 'desc' },
  { createdAt: 'asc' },
  { id: 'asc' },
] satisfies Prisma.DiagnosisOrderByWithRelationInput[];

/**
 * What the whole record shows about the people: the patient's name, number,
 * sex and birth date (a doctor reads vitals against them), never contact
 * details (plans/04 §6.9).
 */
export const ENCOUNTER_RELATIONS = {
  patient: {
    select: {
      id: true,
      patientNumber: true,
      firstName: true,
      lastName: true,
      sex: true,
      birthDate: true,
    },
  },
  practitionerMember: PRACTITIONER,
  finalizedByMember: MEMBER_NAME,
  vitalSigns: {
    include: { recordedByMember: MEMBER_NAME },
    orderBy: [{ measuredAt: 'asc' }, { id: 'asc' }],
  },
  diagnoses: { orderBy: DIAGNOSIS_ORDER },
  amendments: {
    include: { authorMember: MEMBER_NAME },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
  prescription: { include: { items: { orderBy: { position: 'asc' } } } },
} satisfies Prisma.EncounterInclude;

export type EncounterWithRelations = Prisma.EncounterGetPayload<{
  include: typeof ENCOUNTER_RELATIONS;
}>;

export const ENCOUNTER_SUMMARY_RELATIONS = {
  patient: {
    select: { id: true, patientNumber: true, firstName: true, lastName: true },
  },
  practitionerMember: PRACTITIONER,
} satisfies Prisma.EncounterInclude;

export type EncounterSummaryRow = Prisma.EncounterGetPayload<{
  include: typeof ENCOUNTER_SUMMARY_RELATIONS;
}>;

export const ENCOUNTER_HISTORY_RELATIONS = {
  branch: { select: { id: true, name: true } },
  practitionerMember: PRACTITIONER,
  diagnoses: {
    select: { icd10Code: true, description: true, isPrimary: true },
    orderBy: DIAGNOSIS_ORDER,
  },
  _count: { select: { amendments: true } },
} satisfies Prisma.EncounterInclude;

export type EncounterHistoryRow = Prisma.EncounterGetPayload<{
  include: typeof ENCOUNTER_HISTORY_RELATIONS;
}>;

function toPractitionerResponse(practitionerMember: {
  id: string;
  practitionerProfile: { id: string; displayName: string } | null;
}): EncounterPractitionerResponse {
  // Starting and handing over require a profile, and profiles are never deleted.
  const profile = practitionerMember.practitionerProfile!;
  return {
    membershipId: practitionerMember.id,
    profileId: profile.id,
    displayName: profile.displayName,
  };
}

function toMemberResponse(member: {
  id: string;
  user: { fullName: string };
}): EncounterMemberResponse {
  return { membershipId: member.id, fullName: member.user.fullName };
}

const toNumberOrNull = (value: Prisma.Decimal | null) =>
  value === null ? null : value.toNumber();

export function toEncounterResponse(
  encounter: EncounterWithRelations,
): EncounterResponse {
  return {
    id: encounter.id,
    status: encounter.status,
    branchId: encounter.branchId,
    appointmentId: encounter.appointmentId,
    patient: {
      ...encounter.patient,
      birthDate:
        encounter.patient.birthDate?.toISOString().slice(0, 10) ?? null,
    },
    practitioner: toPractitionerResponse(encounter.practitionerMember),
    chiefComplaint: encounter.chiefComplaint,
    subjective: encounter.subjective,
    objective: encounter.objective,
    assessment: encounter.assessment,
    plan: encounter.plan,
    vitalSigns: encounter.vitalSigns.map((vitalSigns) => {
      const weightKg = toNumberOrNull(vitalSigns.weightKg);
      const heightCm = toNumberOrNull(vitalSigns.heightCm);
      return {
        id: vitalSigns.id,
        measuredAt: vitalSigns.measuredAt.toISOString(),
        systolicMmhg: vitalSigns.systolicMmhg,
        diastolicMmhg: vitalSigns.diastolicMmhg,
        heartRateBpm: vitalSigns.heartRateBpm,
        respiratoryRate: vitalSigns.respiratoryRate,
        temperatureC: toNumberOrNull(vitalSigns.temperatureC),
        oxygenSaturationPct: vitalSigns.oxygenSaturationPct,
        weightKg,
        heightCm,
        bmi: computeBodyMassIndex({ weightKg, heightCm }),
        recordedBy: toMemberResponse(vitalSigns.recordedByMember),
      };
    }),
    diagnoses: encounter.diagnoses.map((diagnosis) => ({
      id: diagnosis.id,
      icd10Code: diagnosis.icd10Code,
      description: diagnosis.description,
      isPrimary: diagnosis.isPrimary,
    })),
    amendments: encounter.amendments.map((amendment) => ({
      id: amendment.id,
      text: amendment.text,
      reason: amendment.reason,
      author: toMemberResponse(amendment.authorMember),
      createdAt: amendment.createdAt.toISOString(),
    })),
    prescription: encounter.prescription && {
      id: encounter.prescription.id,
      items: encounter.prescription.items.map((item) => ({
        position: item.position,
        genericName: item.genericName,
        brandName: item.brandName,
        strength: item.strength,
        dosageForm: item.dosageForm,
        quantity: item.quantity,
        instructions: item.instructions,
        duration: item.duration,
      })),
      notes: encounter.prescription.notes,
      prescriptionNumber: encounter.prescription.prescriptionNumber,
      issuedAt: encounter.prescription.issuedAt?.toISOString() ?? null,
    },
    startedAt: encounter.startedAt.toISOString(),
    finalizedAt: encounter.finalizedAt?.toISOString() ?? null,
    finalizedBy: encounter.finalizedByMember
      ? toMemberResponse(encounter.finalizedByMember)
      : null,
    voidedAt: encounter.voidedAt?.toISOString() ?? null,
    voidReason: encounter.voidReason,
    version: encounter.version,
    createdAt: encounter.createdAt.toISOString(),
    updatedAt: encounter.updatedAt.toISOString(),
  };
}

export function toEncounterSummaryResponse(
  encounter: EncounterSummaryRow,
): EncounterSummaryResponse {
  return {
    id: encounter.id,
    status: encounter.status,
    startedAt: encounter.startedAt.toISOString(),
    appointmentId: encounter.appointmentId,
    patient: encounter.patient,
    practitioner: toPractitionerResponse(encounter.practitionerMember),
  };
}

export function toEncounterHistoryResponse(
  encounter: EncounterHistoryRow,
): EncounterHistoryResponse {
  return {
    id: encounter.id,
    status: encounter.status,
    startedAt: encounter.startedAt.toISOString(),
    finalizedAt: encounter.finalizedAt?.toISOString() ?? null,
    branch: encounter.branch,
    practitioner: toPractitionerResponse(encounter.practitionerMember),
    chiefComplaint: encounter.chiefComplaint,
    diagnoses: encounter.diagnoses,
    amendmentCount: encounter._count.amendments,
  };
}
