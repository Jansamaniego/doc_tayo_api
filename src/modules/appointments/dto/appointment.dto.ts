import {
  ApiExtraModels,
  ApiProperty,
  ApiPropertyOptional,
  getSchemaPath,
} from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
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
import { IsCalendarDate } from '../../../common/validation/calendar-date.decorator.js';
import { IsInstantToTheMinute } from '../../../common/validation/instant.decorator.js';
import { Trim, TrimToNull } from '../../../common/validation/trim.js';
import type { Prisma } from '../../../generated/prisma/client.js';

const KINDS = ['scheduled', 'walk_in'] as const;
const STATUSES = [
  'scheduled',
  'checked_in',
  'completed',
  'cancelled',
  'no_show',
] as const;
type Kind = (typeof KINDS)[number];
type Status = (typeof STATUSES)[number];
const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_REASON_LENGTH = 200;
const MAX_CANCEL_REASON_LENGTH = 500;
const TIME_FORMAT_NOTE =
  'ISO 8601 with `Z` or an offset, to the whole minute, e.g. `2026-12-07T09:00:00+08:00`.';
const REASON_NOTE =
  'The purpose of the visit, never symptoms: every role can read it.';

export class AppointmentIdParams {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  appointmentId!: string;
}

/** A walk-in has no times to send; a booked appointment needs both. */
const isTimeExpected = (dto: BookAppointmentDto, value: unknown) =>
  dto.kind !== 'walk_in' || value !== undefined;

export class BookAppointmentDto {
  @ApiProperty({
    enum: KINDS,
    description:
      '`walk_in`: the patient is here now. It is created checked in, starts now, ends at an estimate and never blocks a slot.',
  })
  @IsIn(KINDS)
  kind!: Kind;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  branchId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  patientId!: string;

  @ApiProperty({
    format: 'uuid',
    description:
      'A member with an active practitioner profile (`GET /directory?practitionersOnly=true`).',
  })
  @IsUUID()
  practitionerMembershipId!: string;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID()
  serviceId?: string | null;

  @ApiPropertyOptional({
    format: 'date-time',
    description: `Required for \`scheduled\`, refused for \`walk_in\`. ${TIME_FORMAT_NOTE}`,
  })
  @ValidateIf(isTimeExpected)
  @IsInstantToTheMinute()
  startsAt?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description: `Required for \`scheduled\`, refused for \`walk_in\`. At most 8 hours after the start. ${TIME_FORMAT_NOTE}`,
  })
  @ValidateIf(isTimeExpected)
  @IsInstantToTheMinute()
  endsAt?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_REASON_LENGTH,
    description: REASON_NOTE,
  })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(MAX_REASON_LENGTH)
  reason?: string | null;
}

export class AppointmentVersionDto {
  @ApiProperty({
    minimum: 1,
    description: 'The version you read. A stale one is 409 VERSION_CONFLICT.',
  })
  @IsInt()
  @Min(1)
  version!: number;
}

/** Every field optional except `version`; `null` clears the service or the reason. */
export class RescheduleAppointmentDto extends AppointmentVersionDto {
  @ApiPropertyOptional({
    format: 'date-time',
    description: TIME_FORMAT_NOTE,
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsInstantToTheMinute()
  startsAt?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description: TIME_FORMAT_NOTE,
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsInstantToTheMinute()
  endsAt?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf((_, value) => value !== undefined)
  @IsUUID()
  practitionerMembershipId?: string;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID()
  serviceId?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_REASON_LENGTH,
    description: REASON_NOTE,
  })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(MAX_REASON_LENGTH)
  reason?: string | null;
}

export class CancelAppointmentDto extends AppointmentVersionDto {
  @ApiProperty({
    maxLength: MAX_CANCEL_REASON_LENGTH,
    example: 'The patient called to cancel',
    description: 'Shown to staff. Never symptoms.',
  })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_CANCEL_REASON_LENGTH)
  reason!: string;
}

export class ListPatientAppointmentsQuery {
  @ApiPropertyOptional({
    type: String,
    example: 'scheduled,checked_in',
    description: `Comma-separated: ${STATUSES.join(', ')}.`,
  })
  @Transform(({ value }: { value: unknown }) => {
    if (typeof value !== 'string') return value;
    return value.trim() === ''
      ? undefined
      : value.split(',').map((status) => status.trim());
  })
  @IsOptional()
  @IsIn(STATUSES, { each: true })
  status?: Status[];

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

export class ListBranchAppointmentsQuery extends ListPatientAppointmentsQuery {
  @ApiProperty({
    format: 'uuid',
    description: "Whose appointments; dates are days in this branch's zone.",
  })
  @IsUUID()
  branchId!: string;

  @ApiPropertyOptional({
    example: '2026-12-07',
    description: 'One day. Today when `date`, `from` and `to` are all absent.',
  })
  @IsOptional()
  @Matches(CALENDAR_DATE)
  @IsCalendarDate()
  date?: string;

  @ApiPropertyOptional({
    example: '2026-12-07',
    description: 'First day of a range; needs `to`, excludes `date`.',
  })
  @IsOptional()
  @Matches(CALENDAR_DATE)
  @IsCalendarDate()
  from?: string;

  @ApiPropertyOptional({
    example: '2026-12-13',
    description: 'Last day of the range, included. At most 31 days.',
  })
  @IsOptional()
  @Matches(CALENDAR_DATE)
  @IsCalendarDate()
  to?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  practitionerMembershipId?: string;
}

export class AppointmentPatientResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: 'P-000123' }) patientNumber!: string;
  @ApiProperty() firstName!: string;
  @ApiProperty() lastName!: string;
}

export class AppointmentPractitionerResponse {
  @ApiProperty({ format: 'uuid' }) membershipId!: string;
  @ApiProperty({ format: 'uuid' }) profileId!: string;
  @ApiProperty({ example: 'Dra. Ana Cruz, MD' }) displayName!: string;
}

export class AppointmentServiceResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
}

@ApiExtraModels(AppointmentServiceResponse)
export class AppointmentResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: KINDS }) kind!: Kind;
  @ApiProperty({ enum: STATUSES }) status!: Status;
  @ApiProperty({ format: 'uuid' }) branchId!: string;
  @ApiProperty({ type: AppointmentPatientResponse })
  patient!: AppointmentPatientResponse;
  @ApiProperty({ type: AppointmentPractitionerResponse })
  practitioner!: AppointmentPractitionerResponse;
  // Spelled out: `type` plus `nullable` is emitted as a bare `object` with an `allOf`.
  @ApiProperty({
    nullable: true,
    allOf: [{ $ref: getSchemaPath(AppointmentServiceResponse) }],
  })
  service!: AppointmentServiceResponse | null;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty({
    format: 'date-time',
    description: 'An estimate for a walk-in.',
  })
  endsAt!: string;
  @ApiProperty({ type: String, nullable: true }) reason!: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  checkedInAt!: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  cancelledAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) cancelReason!: string | null;
  @ApiProperty({
    description: 'Send it back with every change (optimistic locking).',
  })
  version!: number;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
}

export class AppointmentEnvelope {
  @ApiProperty({ type: AppointmentResponse }) data!: AppointmentResponse;
}

export class AppointmentListEnvelope {
  @ApiProperty({ type: [AppointmentResponse] }) data!: AppointmentResponse[];
  @ApiProperty({ type: PageMetaResponse }) meta!: PageMetaResponse;
}

/** What every response shows about the people and the service: no contact details (data minimisation). */
export const APPOINTMENT_RELATIONS = {
  patient: {
    select: {
      id: true,
      patientNumber: true,
      firstName: true,
      lastName: true,
    },
  },
  practitionerMember: {
    select: {
      id: true,
      practitionerProfile: { select: { id: true, displayName: true } },
    },
  },
  service: { select: { id: true, name: true } },
} satisfies Prisma.AppointmentInclude;

export type AppointmentWithRelations = Prisma.AppointmentGetPayload<{
  include: typeof APPOINTMENT_RELATIONS;
}>;

export function toAppointmentResponse(
  appointment: AppointmentWithRelations,
): AppointmentResponse {
  const { practitionerMember } = appointment;
  // Booking requires a profile and profiles are never deleted.
  const profile = practitionerMember.practitionerProfile!;
  return {
    id: appointment.id,
    kind: appointment.kind,
    status: appointment.status,
    branchId: appointment.branchId,
    patient: appointment.patient,
    practitioner: {
      membershipId: practitionerMember.id,
      profileId: profile.id,
      displayName: profile.displayName,
    },
    service: appointment.service,
    startsAt: appointment.startsAt.toISOString(),
    endsAt: appointment.endsAt.toISOString(),
    reason: appointment.reason,
    checkedInAt: appointment.checkedInAt?.toISOString() ?? null,
    cancelledAt: appointment.cancelledAt?.toISOString() ?? null,
    cancelReason: appointment.cancelReason,
    version: appointment.version,
    createdAt: appointment.createdAt.toISOString(),
    updatedAt: appointment.updatedAt.toISOString(),
  };
}
