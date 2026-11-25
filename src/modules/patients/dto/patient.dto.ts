import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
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
import {
  IsBirthDateInRange,
  IsCalendarDate,
} from '../../../common/validation/calendar-date.decorator.js';
import { Trim, TrimToNull } from '../../../common/validation/trim.js';
import type { Patient } from '../../../generated/prisma/client.js';
import { normalizePhoneNumber } from '../phone-number.js';

const SEXES = ['female', 'male', 'unknown'] as const;
type Sex = (typeof SEXES)[number];
const E164 = /^\+[0-9]{7,15}$/;
const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Phones are stored in E.164. Local formats are converted; blank means "no
 * phone"; anything that is not a usable number is left as typed so the
 * `@Matches` rule reports it.
 */
const NormalizePhone = () =>
  Transform(({ value }: { value: unknown }) => {
    if (typeof value !== 'string') return value;
    const trimmed = value.trim();
    return trimmed === '' ? null : (normalizePhoneNumber(trimmed) ?? trimmed);
  });

/** Emails are stored trimmed and lower-case; blank means "no email". */
const NormalizeEmail = () =>
  Transform(({ value }: { value: unknown }) => {
    if (typeof value !== 'string') return value;
    const trimmed = value.trim().toLowerCase();
    return trimmed === '' ? null : trimmed;
  });

export class PatientIdParams {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  patientId!: string;
}

export class CreatePatientDto {
  @ApiProperty({ maxLength: 80 })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  firstName!: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 80 })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  middleName?: string | null;

  @ApiProperty({ maxLength: 80 })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  lastName!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 20,
    example: 'Jr.',
  })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  suffix?: string | null;

  @ApiPropertyOptional({ enum: SEXES, default: 'unknown' })
  @IsOptional()
  @IsEnum(SEXES)
  sex?: Sex;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '1985-03-14',
    description:
      'YYYY-MM-DD, a real date from 1900 to tomorrow (UTC). Never a time.',
  })
  @TrimToNull()
  @IsOptional()
  @Matches(CALENDAR_DATE)
  @IsCalendarDate()
  @IsBirthDateInRange()
  birthDate?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '0917 123 4567',
    description:
      'Local formats are accepted and stored as E.164 (+639171234567).',
  })
  @NormalizePhone()
  @IsOptional()
  @Matches(E164)
  phone?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 254 })
  @NormalizeEmail()
  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  email?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 200 })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  addressLine?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 120 })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  city?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 120 })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  province?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 160 })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(160)
  guardianName?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @NormalizePhone()
  @IsOptional()
  @Matches(E164)
  guardianPhone?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 2000 })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  allergies?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 2000,
    description:
      'Non-clinical notes for the front desk, e.g. "prefers Tagalog".',
  })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;
}

/** Every field optional; `null` clears an optional field; `version` is required. */
export class UpdatePatientDto {
  @ApiProperty({
    minimum: 1,
    description: 'The version you read. A stale one is 409 VERSION_CONFLICT.',
  })
  @IsInt()
  @Min(1)
  version!: number;

  @ApiPropertyOptional({ maxLength: 80 })
  @Trim()
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  firstName?: string;

  @ApiPropertyOptional({ maxLength: 80, nullable: true, type: String })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  middleName?: string | null;

  @ApiPropertyOptional({ maxLength: 80 })
  @Trim()
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  lastName?: string;

  @ApiPropertyOptional({ maxLength: 20, nullable: true, type: String })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  suffix?: string | null;

  @ApiPropertyOptional({ enum: SEXES })
  @ValidateIf((_, value) => value !== undefined)
  @IsEnum(SEXES)
  sex?: Sex;

  @ApiPropertyOptional({ nullable: true, type: String, example: '1985-03-14' })
  @TrimToNull()
  @IsOptional()
  @Matches(CALENDAR_DATE)
  @IsCalendarDate()
  @IsBirthDateInRange()
  birthDate?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  @NormalizePhone()
  @IsOptional()
  @Matches(E164)
  phone?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, maxLength: 254 })
  @NormalizeEmail()
  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  email?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, maxLength: 200 })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  addressLine?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, maxLength: 120 })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  city?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, maxLength: 120 })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  province?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, maxLength: 160 })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(160)
  guardianName?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  @NormalizePhone()
  @IsOptional()
  @Matches(E164)
  guardianPhone?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, maxLength: 2000 })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  allergies?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, maxLength: 2000 })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;
}

export class ArchivePatientDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;

  @ApiProperty({
    maxLength: 200,
    example: 'Duplicate record',
    description:
      'Why the patient is archived. Shown to staff, not to the patient.',
  })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  reason!: string;
}

export class UnarchivePatientDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}

export class ListPatientsQuery {
  @ApiPropertyOptional({
    maxLength: 100,
    description:
      'A name (typo and accent tolerant; any word may start the text), a patient number (P-000123) or a phone number in any format. Search text is never logged.',
  })
  @Transform(({ value }: { value: unknown }) => {
    if (typeof value !== 'string') return value;
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ default: false })
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsOptional()
  @IsBoolean()
  includeArchived?: boolean;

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

/** Every field optional: whatever the registration form has typed so far. */
export class PossibleDuplicatesQuery {
  @ApiPropertyOptional({ maxLength: 80 })
  @Trim()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  firstName?: string;

  @ApiPropertyOptional({ maxLength: 80 })
  @Trim()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  lastName?: string;

  @ApiPropertyOptional({ example: '1985-03-14' })
  @TrimToNull()
  @IsOptional()
  @Matches(CALENDAR_DATE)
  @IsCalendarDate()
  birthDate?: string | null;

  @ApiPropertyOptional({
    description:
      'Any format. Encode "+" as %2B in a query string. Text that is not a usable phone number is ignored (the form may be half typed).',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? (normalizePhoneNumber(value) ?? undefined)
      : value,
  )
  @IsOptional()
  @IsString()
  phone?: string;
}

export class PatientResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({
    example: 'P-000123',
    description: 'Unique within the clinic.',
  })
  patientNumber!: string;
  @ApiProperty() firstName!: string;
  @ApiProperty({ type: String, nullable: true }) middleName!: string | null;
  @ApiProperty() lastName!: string;
  @ApiProperty({ type: String, nullable: true }) suffix!: string | null;
  @ApiProperty({ enum: SEXES }) sex!: Sex;
  @ApiProperty({ type: String, nullable: true, example: '1985-03-14' })
  birthDate!: string | null;
  @ApiProperty({ type: String, nullable: true, example: '+639171234567' })
  phone!: string | null;
  @ApiProperty({ type: String, nullable: true }) email!: string | null;
  @ApiProperty({ type: String, nullable: true }) addressLine!: string | null;
  @ApiProperty({ type: String, nullable: true }) city!: string | null;
  @ApiProperty({ type: String, nullable: true }) province!: string | null;
  @ApiProperty({ type: String, nullable: true }) guardianName!: string | null;
  @ApiProperty({ type: String, nullable: true }) guardianPhone!: string | null;
  @ApiProperty({ type: String, nullable: true }) allergies!: string | null;
  @ApiProperty({ type: String, nullable: true }) notes!: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) archiveReason!: string | null;
  @ApiProperty({
    description: 'Send it back when editing or archiving (optimistic locking).',
  })
  version!: number;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
}

export class PatientEnvelope {
  @ApiProperty({ type: PatientResponse }) data!: PatientResponse;
}

export class PatientListEnvelope {
  @ApiProperty({ type: [PatientResponse] }) data!: PatientResponse[];
  @ApiProperty({ type: PageMetaResponse }) meta!: PageMetaResponse;
}

export const DUPLICATE_REASONS = [
  'same_phone',
  'similar_name_same_birth_date',
] as const;
export type DuplicateReason = (typeof DUPLICATE_REASONS)[number];

export class PossibleDuplicateResponse {
  @ApiProperty({ enum: DUPLICATE_REASONS }) reason!: DuplicateReason;
  @ApiProperty({ type: PatientResponse }) patient!: PatientResponse;
}

export class PossibleDuplicatesEnvelope {
  @ApiProperty({ type: [PossibleDuplicateResponse] })
  data!: PossibleDuplicateResponse[];
}

/** Field name -> what the database stores, for the fields a registration or an edit may carry. */
export function toPatientColumns(
  dto: Partial<CreatePatientDto> | Partial<Omit<UpdatePatientDto, 'version'>>,
): Record<string, unknown> {
  const { birthDate, ...rest } = dto;
  return {
    ...Object.fromEntries(
      Object.entries(rest).filter(([, value]) => value !== undefined),
    ),
    ...(birthDate !== undefined && {
      birthDate: birthDate === null ? null : new Date(`${birthDate}T00:00:00Z`),
    }),
  };
}

export function toPatientResponse(patient: Patient): PatientResponse {
  return {
    id: patient.id,
    patientNumber: patient.patientNumber,
    firstName: patient.firstName,
    middleName: patient.middleName,
    lastName: patient.lastName,
    suffix: patient.suffix,
    sex: patient.sex,
    birthDate: patient.birthDate?.toISOString().slice(0, 10) ?? null,
    phone: patient.phone,
    email: patient.email,
    addressLine: patient.addressLine,
    city: patient.city,
    province: patient.province,
    guardianName: patient.guardianName,
    guardianPhone: patient.guardianPhone,
    allergies: patient.allergies,
    notes: patient.notes,
    archivedAt: patient.archivedAt?.toISOString() ?? null,
    archiveReason: patient.archiveReason,
    version: patient.version,
    createdAt: patient.createdAt.toISOString(),
    updatedAt: patient.updatedAt.toISOString(),
  };
}
