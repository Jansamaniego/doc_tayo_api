import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, registerDecorator } from 'class-validator';
import type {
  HistoryCategory,
  HistoryEntryStatus,
  PatientHistoryEntry,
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

/** Also the order of the history section in the summary. */
export const HISTORY_CATEGORIES = [
  'surgery',
  'hospitalisation',
  'family',
  'social',
  'other',
] as const satisfies readonly HistoryCategory[];
export const HISTORY_ENTRY_STATUSES = [
  'recorded',
  'entered_in_error',
] as const satisfies readonly HistoryEntryStatus[];

/** A relative is named only in family history (INVALID_VALUE elsewhere); the migration checks the same. */
function IsOnlyForFamilyHistory() {
  return (target: object, propertyName: string) =>
    registerDecorator({
      name: 'isOnlyForFamilyHistory',
      target: target.constructor,
      propertyName,
      validator: {
        validate: (relative: unknown, validationArguments) =>
          relative === undefined ||
          relative === null ||
          (validationArguments?.object as RecordHistoryEntryDto | undefined)
            ?.category === 'family',
      },
    });
}

export class RecordHistoryEntryDto {
  @ApiProperty({ enum: HISTORY_CATEGORIES })
  @IsEnum(HISTORY_CATEGORIES)
  category!: HistoryCategory;

  @RequiredText(500, 'Appendectomy')
  description!: string;

  @OptionalText(100, 'Mother')
  @IsOnlyForFamilyHistory()
  relative?: string | null;

  @OptionalPartialDate('2009-07-14')
  occurredOn?: string | null;

  @OptionalText(MAX_NOTES_LENGTH)
  notes?: string | null;
}

export class HistoryEntryResponse extends ClinicalEntryResponse {
  @ApiProperty({ enum: HISTORY_CATEGORIES }) category!: HistoryCategory;
  @ApiProperty() description!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Family history only.',
  })
  relative!: string | null;
  @ApiProperty({ type: String, nullable: true, example: '2009-07-14' })
  occurredOn!: string | null;
  @ApiProperty({ type: String, nullable: true }) notes!: string | null;
  @ApiProperty({ enum: HISTORY_ENTRY_STATUSES }) status!: HistoryEntryStatus;
}

export class HistoryEntryEnvelope {
  @ApiProperty({ type: HistoryEntryResponse }) data!: HistoryEntryResponse;
}

export type HistoryEntryRow = WithRecordedBy<PatientHistoryEntry>;

export function toHistoryEntryResponse(
  entry: HistoryEntryRow,
): HistoryEntryResponse {
  return {
    ...toClinicalEntryResponse(entry),
    category: entry.category,
    description: entry.description,
    relative: entry.relative,
    occurredOn: entry.occurredOn,
    notes: entry.notes,
    status: entry.status,
  };
}
