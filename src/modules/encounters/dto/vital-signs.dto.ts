import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsNumber, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { IsInstant } from '../../../common/validation/instant.decorator.js';
import { VITAL_SIGN_LIMITS } from '../vital-signs/vital-sign-ranges.js';
import { EncounterIdParams } from './encounter.dto.js';

export class VitalSignsIdParams extends EncounterIdParams {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  vitalSignsId!: string;
}

const { systolicMmhg, diastolicMmhg, heartRateBpm, respiratoryRate } =
  VITAL_SIGN_LIMITS;
const { temperatureC, oxygenSaturationPct, weightKg, heightCm } =
  VITAL_SIGN_LIMITS;

/**
 * One measurement set; at least one measurement, systolic and diastolic
 * together. The limits refuse typing errors, not unusual patients.
 */
export class RecordVitalSignsDto {
  @ApiPropertyOptional({
    format: 'date-time',
    description:
      'When it was measured; default now. With a zone; not in the future, at most 24 hours before the consultation started.',
  })
  @IsOptional()
  @IsInstant()
  measuredAt?: string;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: systolicMmhg.min,
    maximum: systolicMmhg.max,
  })
  @IsOptional()
  @IsInt()
  @Min(systolicMmhg.min)
  @Max(systolicMmhg.max)
  systolicMmhg?: number | null;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: diastolicMmhg.min,
    maximum: diastolicMmhg.max,
  })
  @IsOptional()
  @IsInt()
  @Min(diastolicMmhg.min)
  @Max(diastolicMmhg.max)
  diastolicMmhg?: number | null;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: heartRateBpm.min,
    maximum: heartRateBpm.max,
  })
  @IsOptional()
  @IsInt()
  @Min(heartRateBpm.min)
  @Max(heartRateBpm.max)
  heartRateBpm?: number | null;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: respiratoryRate.min,
    maximum: respiratoryRate.max,
    description: 'Breaths per minute.',
  })
  @IsOptional()
  @IsInt()
  @Min(respiratoryRate.min)
  @Max(respiratoryRate.max)
  respiratoryRate?: number | null;

  @ApiPropertyOptional({
    type: Number,
    minimum: temperatureC.min,
    maximum: temperatureC.max,
    description: 'Degrees Celsius, at most one decimal.',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 1 })
  @Min(temperatureC.min)
  @Max(temperatureC.max)
  temperatureC?: number | null;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: oxygenSaturationPct.min,
    maximum: oxygenSaturationPct.max,
  })
  @IsOptional()
  @IsInt()
  @Min(oxygenSaturationPct.min)
  @Max(oxygenSaturationPct.max)
  oxygenSaturationPct?: number | null;

  @ApiPropertyOptional({
    type: Number,
    minimum: weightKg.min,
    maximum: weightKg.max,
    description: 'Kilograms, at most two decimals.',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(weightKg.min)
  @Max(weightKg.max)
  weightKg?: number | null;

  @ApiPropertyOptional({
    type: Number,
    minimum: heightCm.min,
    maximum: heightCm.max,
    description: 'Centimetres, at most one decimal.',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 1 })
  @Min(heightCm.min)
  @Max(heightCm.max)
  heightCm?: number | null;
}
