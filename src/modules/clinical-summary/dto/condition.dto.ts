import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, Matches } from 'class-validator';
import type {
  ConditionStatus,
  PatientCondition,
} from '../../../generated/prisma/client.js';
import { ICD10_CODE_PATTERN } from '../../reference/icd10/icd10-code.js';
import {
  ClinicalEntryResponse,
  MAX_NOTES_LENGTH,
  OptionalPartialDate,
  OptionalText,
  RequiredText,
  toClinicalEntryResponse,
  type WithRecordedBy,
} from './clinical-entry.dto.js';

export const CONDITION_STATUSES = [
  'active',
  'resolved',
  'entered_in_error',
] as const satisfies readonly ConditionStatus[];

export class RecordConditionDto {
  @RequiredText(500, 'Type 2 diabetes mellitus')
  description!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'E11.9',
    description:
      'Optional. Checked for format only, as on diagnoses (pick one with `GET /icd10-codes`). Stored in capitals.',
  })
  @Transform(({ value }: { value: unknown }) => {
    if (typeof value !== 'string') return value;
    const trimmed = value.trim().toUpperCase();
    return trimmed === '' ? null : trimmed;
  })
  @IsOptional()
  @Matches(ICD10_CODE_PATTERN)
  icd10Code?: string | null;

  @OptionalPartialDate('2018-03')
  onset?: string | null;

  @OptionalText(MAX_NOTES_LENGTH)
  notes?: string | null;
}

export class ConditionResponse extends ClinicalEntryResponse {
  @ApiProperty() description!: string;
  @ApiProperty({ type: String, nullable: true, example: 'E11.9' })
  icd10Code!: string | null;
  @ApiProperty({ type: String, nullable: true, example: '2018-03' })
  onset!: string | null;
  @ApiProperty({ type: String, nullable: true }) notes!: string | null;
  @ApiProperty({ enum: CONDITION_STATUSES }) status!: ConditionStatus;
  @ApiProperty({ type: String, nullable: true, example: '2025-06' })
  resolvedOn!: string | null;
}

export class ConditionEnvelope {
  @ApiProperty({ type: ConditionResponse }) data!: ConditionResponse;
}

export type ConditionRow = WithRecordedBy<PatientCondition>;

export function toConditionResponse(
  condition: ConditionRow,
): ConditionResponse {
  return {
    ...toClinicalEntryResponse(condition),
    description: condition.description,
    icd10Code: condition.icd10Code,
    onset: condition.onset,
    notes: condition.notes,
    status: condition.status,
    resolvedOn: condition.resolvedOn,
  };
}
