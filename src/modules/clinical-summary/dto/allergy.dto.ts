import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';
import type {
  AllergyCategory,
  AllergySeverity,
  AllergyStatus,
  PatientAllergy,
} from '../../../generated/prisma/client.js';
import {
  ALLERGY_STATES,
  type AllergyState,
} from '../allergies/allergy-state.js';
import {
  ClinicalEntryResponse,
  MAX_NOTES_LENGTH,
  OptionalPartialDate,
  OptionalText,
  RequiredText,
  toClinicalEntryResponse,
  type WithRecordedBy,
} from './clinical-entry.dto.js';

export const ALLERGY_CATEGORIES = [
  'medication',
  'food',
  'environment',
  'other',
] as const satisfies readonly AllergyCategory[];
export const ALLERGY_SEVERITIES = [
  'severe',
  'moderate',
  'mild',
  'unknown',
] as const satisfies readonly AllergySeverity[];
export const ALLERGY_STATUSES = [
  'active',
  'inactive',
  'entered_in_error',
] as const satisfies readonly AllergyStatus[];

export class RecordAllergyDto {
  @RequiredText(200, 'Penicillin')
  substance!: string;

  @ApiProperty({ enum: ALLERGY_CATEGORIES })
  @IsEnum(ALLERGY_CATEGORIES)
  category!: AllergyCategory;

  @OptionalText(500, 'Hives and swelling of the lips')
  reaction?: string | null;

  @ApiPropertyOptional({ enum: ALLERGY_SEVERITIES, default: 'unknown' })
  @IsOptional()
  @IsEnum(ALLERGY_SEVERITIES)
  severity?: AllergySeverity;

  @OptionalPartialDate('2015')
  onset?: string | null;

  @OptionalText(MAX_NOTES_LENGTH)
  notes?: string | null;
}

export class AllergyResponse extends ClinicalEntryResponse {
  @ApiProperty() substance!: string;
  @ApiProperty({ enum: ALLERGY_CATEGORIES }) category!: AllergyCategory;
  @ApiProperty({ type: String, nullable: true }) reaction!: string | null;
  @ApiProperty({ enum: ALLERGY_SEVERITIES }) severity!: AllergySeverity;
  @ApiProperty({ type: String, nullable: true, example: '2015' })
  onset!: string | null;
  @ApiProperty({ type: String, nullable: true }) notes!: string | null;
  @ApiProperty({ enum: ALLERGY_STATUSES }) status!: AllergyStatus;
}

export class AllergyEnvelope {
  @ApiProperty({ type: AllergyResponse }) data!: AllergyResponse;
}

export class AllergyStateResponse {
  @ApiProperty({ format: 'uuid' }) patientId!: string;
  @ApiProperty({
    enum: ALLERGY_STATES,
    description:
      '`not_assessed` until a clinician records an allergy or confirms there is none: an empty list is not "no allergies".',
  })
  allergyState!: AllergyState;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  noKnownAllergiesAt!: string | null;
}

export class AllergyStateEnvelope {
  @ApiProperty({ type: AllergyStateResponse }) data!: AllergyStateResponse;
}

export type AllergyRow = WithRecordedBy<PatientAllergy>;

export function toAllergyResponse(allergy: AllergyRow): AllergyResponse {
  return {
    ...toClinicalEntryResponse(allergy),
    substance: allergy.substance,
    category: allergy.category,
    reaction: allergy.reaction,
    severity: allergy.severity,
    onset: allergy.onset,
    notes: allergy.notes,
    status: allergy.status,
  };
}
