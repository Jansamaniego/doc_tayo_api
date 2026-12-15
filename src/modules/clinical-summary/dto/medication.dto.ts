import { ApiProperty } from '@nestjs/swagger';
import type {
  MedicationStatus,
  PatientMedication,
} from '../../../generated/prisma/client.js';
import {
  ClinicalEntryResponse,
  MAX_NOTES_LENGTH,
  OptionalPartialDate,
  OptionalText,
  RequiredText,
  toClinicalEntryResponse,
  type WithRecordedBy,
} from './clinical-entry.dto.js';

export const MEDICATION_STATUSES = [
  'current',
  'stopped',
  'entered_in_error',
] as const satisfies readonly MedicationStatus[];

export class RecordMedicationDto {
  @RequiredText(200, 'Metformin')
  genericName!: string;

  @OptionalText(200, 'Glucophage')
  brandName?: string | null;

  @OptionalText(50, '500 mg')
  strength?: string | null;

  @OptionalText(500, 'One tablet twice a day with meals')
  instructions?: string | null;

  @OptionalPartialDate('2018-04')
  startedOn?: string | null;

  @OptionalText(MAX_NOTES_LENGTH)
  notes?: string | null;
}

export class MedicationResponse extends ClinicalEntryResponse {
  @ApiProperty() genericName!: string;
  @ApiProperty({ type: String, nullable: true }) brandName!: string | null;
  @ApiProperty({ type: String, nullable: true }) strength!: string | null;
  @ApiProperty({ type: String, nullable: true }) instructions!: string | null;
  @ApiProperty({ type: String, nullable: true, example: '2018-04' })
  startedOn!: string | null;
  @ApiProperty({ type: String, nullable: true }) notes!: string | null;
  @ApiProperty({ enum: MEDICATION_STATUSES }) status!: MedicationStatus;
  @ApiProperty({ type: String, nullable: true, example: '2025-06-30' })
  stoppedOn!: string | null;
}

export class MedicationEnvelope {
  @ApiProperty({ type: MedicationResponse }) data!: MedicationResponse;
}

export type MedicationRow = WithRecordedBy<PatientMedication>;

export function toMedicationResponse(
  medication: MedicationRow,
): MedicationResponse {
  return {
    ...toClinicalEntryResponse(medication),
    genericName: medication.genericName,
    brandName: medication.brandName,
    strength: medication.strength,
    instructions: medication.instructions,
    startedOn: medication.startedOn,
    notes: medication.notes,
    status: medication.status,
    stoppedOn: medication.stoppedOn,
  };
}
