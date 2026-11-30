import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { Trim } from '../../../common/validation/trim.js';
import { EncounterIdParams } from './encounter.dto.js';

/** As the WHO prints it: a letter, two digits, an optional dot and up to four more. */
const ICD10_CODE = /^[A-Z][0-9]{2}(\.[0-9A-Z]{1,4})?$/;
const MAX_DESCRIPTION_LENGTH = 500;
const ICD10_DESCRIPTION =
  'Optional until the ICD-10 lookup arrives (5.5); checked for format only. Sent in any case, stored in capitals.';

/** Trimmed and in capitals, so `j06.9 ` is stored as `J06.9`. */
const NormaliseIcd10Code = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  );

export class DiagnosisIdParams extends EncounterIdParams {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  diagnosisId!: string;
}

export class AddDiagnosisDto {
  @ApiProperty({
    maxLength: MAX_DESCRIPTION_LENGTH,
    example: 'Acute upper respiratory infection',
  })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_DESCRIPTION_LENGTH)
  description!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'J06.9',
    description: ICD10_DESCRIPTION,
  })
  @NormaliseIcd10Code()
  @IsOptional()
  @Matches(ICD10_CODE)
  icd10Code?: string | null;

  @ApiPropertyOptional({
    default: false,
    description:
      'At most one primary: marking this one moves the flag from the current primary.',
  })
  @IsOptional()
  @IsBoolean()
  isPrimary?: boolean;
}

/** Only the fields sent change; `icd10Code: null` clears the code. */
export class ChangeDiagnosisDto {
  @ApiPropertyOptional({ maxLength: MAX_DESCRIPTION_LENGTH })
  @Trim()
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_DESCRIPTION_LENGTH)
  description?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'J06.9',
    description: ICD10_DESCRIPTION,
  })
  @NormaliseIcd10Code()
  @IsOptional()
  @Matches(ICD10_CODE)
  icd10Code?: string | null;

  @ApiPropertyOptional({
    description: 'Marking it primary moves the flag from the current primary.',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  isPrimary?: boolean;
}
