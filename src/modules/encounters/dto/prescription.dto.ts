import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import {
  BlankToNull,
  Trim,
  TrimToNull,
} from '../../../common/validation/trim.js';

/** The same limits are check constraints in the migration `prescriptions`. */
export const MAX_PRESCRIPTION_ITEMS = 30;
const MAX_NAME_LENGTH = 200;
const MAX_SHORT_TEXT_LENGTH = 50;
const MAX_INSTRUCTIONS_LENGTH = 500;
const MAX_DURATION_LENGTH = 100;
const MAX_PRESCRIPTION_NOTES_LENGTH = 1_000;

export class PrescriptionItemDto {
  @ApiProperty({
    maxLength: MAX_NAME_LENGTH,
    example: 'Amoxicillin',
    description: 'Required (Generics Act); printed above the brand.',
  })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_NAME_LENGTH)
  genericName!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_NAME_LENGTH,
    example: 'Amoxil',
  })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(MAX_NAME_LENGTH)
  brandName?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_SHORT_TEXT_LENGTH,
    example: '500 mg',
  })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(MAX_SHORT_TEXT_LENGTH)
  strength?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_SHORT_TEXT_LENGTH,
    example: 'capsule',
  })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(MAX_SHORT_TEXT_LENGTH)
  dosageForm?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_SHORT_TEXT_LENGTH,
    example: '#21',
  })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(MAX_SHORT_TEXT_LENGTH)
  quantity?: string | null;

  @ApiProperty({
    maxLength: MAX_INSTRUCTIONS_LENGTH,
    example: 'One capsule three times a day',
    description: 'The "sig": how to take it.',
  })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_INSTRUCTIONS_LENGTH)
  instructions!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_DURATION_LENGTH,
    example: '7 days',
  })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(MAX_DURATION_LENGTH)
  duration?: string | null;
}

/** The whole prescription: it replaces the previous list and notes. */
export class SavePrescriptionDto {
  @ApiProperty({
    type: [PrescriptionItemDto],
    minItems: 1,
    maxItems: MAX_PRESCRIPTION_ITEMS,
    description:
      'In the order to print. Replaces the previous list; to have no prescription, remove it instead.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_PRESCRIPTION_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => PrescriptionItemDto)
  items!: PrescriptionItemDto[];

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_PRESCRIPTION_NOTES_LENGTH,
    description:
      'Printed below the items (e.g. a follow-up date). Saved as typed; blank or left out becomes `null`.',
  })
  @BlankToNull()
  @IsOptional()
  @IsString()
  @MaxLength(MAX_PRESCRIPTION_NOTES_LENGTH)
  notes?: string | null;
}

export class PrescriptionItemResponse {
  @ApiProperty({ minimum: 1, maximum: MAX_PRESCRIPTION_ITEMS })
  position!: number;
  @ApiProperty() genericName!: string;
  @ApiProperty({ type: String, nullable: true }) brandName!: string | null;
  @ApiProperty({ type: String, nullable: true }) strength!: string | null;
  @ApiProperty({ type: String, nullable: true }) dosageForm!: string | null;
  @ApiProperty({ type: String, nullable: true }) quantity!: string | null;
  @ApiProperty() instructions!: string;
  @ApiProperty({ type: String, nullable: true }) duration!: string | null;
}

export class PrescriptionResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ type: [PrescriptionItemResponse] })
  items!: PrescriptionItemResponse[];
  @ApiProperty({ type: String, nullable: true }) notes!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'RX-000123',
    description: 'Given when the consultation is signed; `null` while draft.',
  })
  prescriptionNumber!: string | null;
  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'The signing time; `null` while draft.',
  })
  issuedAt!: string | null;
}
