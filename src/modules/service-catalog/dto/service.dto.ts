import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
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
import { Trim, TrimToNull } from '../../../common/validation/trim.js';
import type { Service } from '../../../generated/prisma/client.js';

const MIN_DURATION_MINUTES = 5;
const MAX_DURATION_MINUTES = 480;
/** A decimal string that fits numeric(12,2): never a JSON number, so no float rounds money. */
const PRICE = /^\d{1,10}(\.\d{1,2})?$/;
const PRICE_DESCRIPTION =
  'PHP as a decimal string with up to two decimals. `null`: no fixed price (not the same as free, `"0"`).';

export class ServiceIdParams {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  serviceId!: string;
}

export class ListServicesQuery {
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

  @ApiPropertyOptional({ default: false })
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsOptional()
  @IsBoolean()
  includeInactive?: boolean;
}

export class CreateServiceDto {
  @ApiProperty({
    maxLength: 120,
    description: 'Unique in the clinic, ignoring case.',
  })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @ApiProperty({
    minimum: MIN_DURATION_MINUTES,
    maximum: MAX_DURATION_MINUTES,
    example: 30,
  })
  @IsInt()
  @Min(MIN_DURATION_MINUTES)
  @Max(MAX_DURATION_MINUTES)
  defaultDurationMinutes!: number;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '500.00',
    description: PRICE_DESCRIPTION,
  })
  @IsOptional()
  @Matches(PRICE)
  price?: string | null;
}

/** Every field optional; `null` clears `description` or `price`. */
export class UpdateServiceDto {
  @ApiPropertyOptional({ maxLength: 120 })
  @Trim()
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @ApiPropertyOptional({
    minimum: MIN_DURATION_MINUTES,
    maximum: MAX_DURATION_MINUTES,
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(MIN_DURATION_MINUTES)
  @Max(MAX_DURATION_MINUTES)
  defaultDurationMinutes?: number;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: PRICE_DESCRIPTION,
  })
  @IsOptional()
  @Matches(PRICE)
  price?: string | null;

  @ApiPropertyOptional({
    description: '`false` hides it from pickers; nothing is deleted.',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  isActive?: boolean;
}

export class ServiceResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: String, nullable: true }) description!: string | null;
  @ApiProperty() defaultDurationMinutes!: number;
  @ApiProperty({
    type: String,
    nullable: true,
    example: '500.00',
    description: 'Always two decimals; `null`: no fixed price.',
  })
  price!: string | null;
  @ApiProperty({ example: 'PHP' }) currency!: string;
  @ApiProperty() isActive!: boolean;
  @ApiProperty({ format: 'date-time' }) createdAt!: Date;
  @ApiProperty({ format: 'date-time' }) updatedAt!: Date;
}

export class ServiceEnvelope {
  @ApiProperty({ type: ServiceResponse }) data!: ServiceResponse;
}

export class ServiceListEnvelope {
  @ApiProperty({ type: [ServiceResponse] }) data!: ServiceResponse[];
  @ApiProperty({ type: PageMetaResponse }) meta!: PageMetaResponse;
}

export function toServiceResponse(service: Service): ServiceResponse {
  return {
    id: service.id,
    name: service.name,
    description: service.description,
    defaultDurationMinutes: service.defaultDurationMinutes,
    price: service.price?.toFixed(2) ?? null,
    currency: service.currency,
    isActive: service.isActive,
    createdAt: service.createdAt,
    updatedAt: service.updatedAt,
  };
}
