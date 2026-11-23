import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { IsTimeZone } from '../../../common/validation/is-time-zone.decorator.js';
import { Trim } from '../../../common/validation/trim.js';

/** Editable clinic settings. `slug` and `status` are deliberately absent. */
export class UpdateTenantDto {
  @ApiPropertyOptional({ maxLength: 120 })
  @Trim()
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ example: 'Asia/Manila' })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsTimeZone()
  timezone?: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 254 })
  @Trim()
  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  contactEmail?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '+639171234567',
  })
  @Trim()
  @IsOptional()
  @Matches(/^\+[1-9]\d{6,14}$/)
  contactPhone?: string | null;
}

export class TenantResponse {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() slug!: string;
  @ApiProperty({ enum: ['active', 'suspended', 'deactivated'] })
  status!: string;
  @ApiProperty({ example: 'Asia/Manila' }) timezone!: string;
  @ApiProperty({ nullable: true, type: String }) contactEmail!: string | null;
  @ApiProperty({ nullable: true, type: String }) contactPhone!: string | null;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class TenantEnvelope {
  @ApiProperty({ type: TenantResponse }) data!: TenantResponse;
}

export function toTenantResponse(tenantRow: TenantResponse): TenantResponse {
  return {
    id: tenantRow.id,
    name: tenantRow.name,
    slug: tenantRow.slug,
    status: tenantRow.status,
    timezone: tenantRow.timezone,
    contactEmail: tenantRow.contactEmail,
    contactPhone: tenantRow.contactPhone,
    createdAt: tenantRow.createdAt,
    updatedAt: tenantRow.updatedAt,
  };
}
