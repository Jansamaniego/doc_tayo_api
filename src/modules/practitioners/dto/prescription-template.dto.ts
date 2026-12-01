import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { TrimToNull } from '../../../common/validation/trim.js';
import type { PrescriptionPaperSize } from '../../../generated/prisma/client.js';

/** The same limits are check constraints in the migration `prescription_templates`. */
const MAX_HEADER_LINES = 3;
const MAX_HEADER_LINE_LENGTH = 120;
const MAX_FOOTER_NOTE_LENGTH = 300;
export const PAPER_SIZES = [
  'half_letter',
  'a5',
  'letter',
  'a4',
] as const satisfies readonly PrescriptionPaperSize[];

/** Each line trimmed; other values pass through to the validators. */
const TrimEachLine = () =>
  Transform(({ value }: { value: unknown }) =>
    Array.isArray(value)
      ? value.map((line: unknown) =>
          typeof line === 'string' ? line.trim() : line,
        )
      : value,
  );

/** The whole template: it replaces the previous one. */
export class SavePrescriptionTemplateDto {
  @ApiProperty({
    type: [String],
    maxItems: MAX_HEADER_LINES,
    example: ['Diplomate, Philippine Academy of Family Physicians'],
    description: `Printed under the doctor's name and specialization: sub-specialty, affiliations. Each line 1-${MAX_HEADER_LINE_LENGTH} characters.`,
  })
  @TrimEachLine()
  @IsArray()
  @ArrayMaxSize(MAX_HEADER_LINES)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(MAX_HEADER_LINE_LENGTH, { each: true })
  headerLines!: string[];

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_FOOTER_NOTE_LENGTH,
    example: 'Please bring this prescription on your next visit.',
  })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(MAX_FOOTER_NOTE_LENGTH)
  footerNote?: string | null;

  @ApiProperty({
    description:
      "Print the doctor's weekly hours at the consultation's branch, from their schedule.",
  })
  @IsBoolean()
  showClinicHours!: boolean;

  @ApiProperty({
    description:
      "Place the doctor's stored signature on signed prescriptions (from sub-phase 5.5c); `false` leaves a line to sign by hand.",
  })
  @IsBoolean()
  embedSignature!: boolean;

  @ApiProperty({ enum: PAPER_SIZES })
  @IsIn(PAPER_SIZES)
  paperSize!: PrescriptionPaperSize;

  @ApiProperty({
    minimum: 0,
    description:
      'The version you read; `0` creates the template. A stale one is 409 VERSION_CONFLICT.',
  })
  @IsInt()
  @Min(0)
  version!: number;
}

export class PrescriptionTemplateResponse {
  @ApiProperty({ format: 'uuid' }) profileId!: string;
  @ApiProperty({ type: [String] }) headerLines!: string[];
  @ApiProperty({ type: String, nullable: true }) footerNote!: string | null;
  @ApiProperty() showClinicHours!: boolean;
  @ApiProperty() embedSignature!: boolean;
  @ApiProperty({ enum: PAPER_SIZES }) paperSize!: PrescriptionPaperSize;
  @ApiProperty({
    description:
      '`0` while the doctor has no saved template (the defaults are shown).',
  })
  version!: number;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  updatedAt!: string | null;
  @ApiProperty({
    description:
      'Whether the doctor has stored a signature (5.5c). With `embedSignature` and none stored, signing a prescription is refused (SIGNATURE_MISSING).',
  })
  hasActiveSignature!: boolean;
}

export class PrescriptionTemplateEnvelope {
  @ApiProperty({ type: PrescriptionTemplateResponse })
  data!: PrescriptionTemplateResponse;
}
