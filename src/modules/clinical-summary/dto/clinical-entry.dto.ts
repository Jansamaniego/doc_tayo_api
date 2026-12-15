import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import {
  IsPartialDate,
  IsPartialDateInRange,
  PARTIAL_DATE_PATTERN,
} from '../../../common/validation/partial-date.decorator.js';
import { Trim, TrimToNull } from '../../../common/validation/trim.js';
import { PatientIdParams } from '../../patients/dto/patient.dto.js';

const MAX_REASON_LENGTH = 500;
export const MAX_NOTES_LENGTH = 1000;

export class ClinicalEntryIdParams extends PatientIdParams {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  entryId!: string;
}

/** An optional partial date (`YYYY`, `YYYY-MM` or `YYYY-MM-DD`) from 1900, not in the future. */
export const OptionalPartialDate = (example: string) =>
  applyDecorators(
    ApiPropertyOptional({
      type: String,
      nullable: true,
      example,
      description:
        '`YYYY`, `YYYY-MM` or `YYYY-MM-DD`: patients often remember only a year. From 1900, not in the future.',
    }),
    TrimToNull(),
    IsOptional(),
    Matches(PARTIAL_DATE_PATTERN),
    IsPartialDate(),
    IsPartialDateInRange(),
  );

/** Optional free text: trimmed, blank means none. */
export const OptionalText = (maxLength: number, example?: string) =>
  applyDecorators(
    ApiPropertyOptional({ type: String, nullable: true, maxLength, example }),
    TrimToNull(),
    IsOptional(),
    IsString(),
    MaxLength(maxLength),
  );

/** Required text: trimmed, never blank. */
export const RequiredText = (maxLength: number, example: string) =>
  applyDecorators(
    ApiProperty({ maxLength, example }),
    Trim(),
    IsString(),
    IsNotEmpty(),
    MaxLength(maxLength),
  );

class VersionedChangeDto {
  @ApiProperty({
    minimum: 1,
    description: 'The version you read. A stale one is 409 VERSION_CONFLICT.',
  })
  @IsInt()
  @Min(1)
  version!: number;
}

/** Marking an entry entered in error, or taking an allergy off the list: why, for the next clinician. */
export class ChangeWithReasonDto extends VersionedChangeDto {
  @RequiredText(MAX_REASON_LENGTH, 'Entered for the wrong patient')
  reason!: string;
}

export class ResolveConditionDto extends VersionedChangeDto {
  @OptionalPartialDate('2025-06')
  resolvedOn?: string | null;
}

export class StopMedicationDto extends VersionedChangeDto {
  @OptionalPartialDate('2025-06-30')
  stoppedOn?: string | null;
}

export class ClinicalSummaryQuery {
  @ApiPropertyOptional({
    default: false,
    description:
      'Also list entries marked entered in error (hidden by default).',
  })
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsOptional()
  @IsBoolean()
  includeEnteredInError?: boolean;
}

export class RecordedByResponse {
  @ApiProperty({ format: 'uuid' }) membershipId!: string;
  @ApiProperty() fullName!: string;
}

/** What every entry of the summary carries besides its own content. */
export class ClinicalEntryResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Why it was taken off the list or marked entered in error; null otherwise.',
  })
  statusReason!: string | null;
  @ApiProperty({
    description: 'Send it back with a status change (optimistic locking).',
  })
  version!: number;
  @ApiProperty({ type: RecordedByResponse }) recordedBy!: RecordedByResponse;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
}

/** The author relation every entry query includes, for `recordedBy`. */
export const RECORDED_BY_RELATION = {
  createdByMember: {
    select: { id: true, user: { select: { fullName: true } } },
  },
} as const;

/** An entry row read with `RECORDED_BY_RELATION`. */
export type WithRecordedBy<Row> = Row & {
  createdByMember: { id: string; user: { fullName: string } };
};

type ClinicalEntryRow = WithRecordedBy<{
  id: string;
  statusReason: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}>;

/** The shared fields as a plain object, spread into each section's response. */
type ClinicalEntryResponseFields = Pick<
  ClinicalEntryResponse,
  keyof ClinicalEntryResponse
>;

export function toClinicalEntryResponse(
  entry: ClinicalEntryRow,
): ClinicalEntryResponseFields {
  return {
    id: entry.id,
    statusReason: entry.statusReason,
    version: entry.version,
    recordedBy: {
      membershipId: entry.createdByMember.id,
      fullName: entry.createdByMember.user.fullName,
    },
    createdAt: entry.createdAt.toISOString(),
    updatedAt: entry.updatedAt.toISOString(),
  };
}

/** The fields a create body carried, sorted (a validated body also holds every undeclared field as undefined). */
export function sentFieldNames(dto: object): string[] {
  return Object.entries(dto)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([field]) => field)
    .sort();
}
