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
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
} from '../../../common/dto/pagination.js';
import { IsTimeZone } from '../../../common/validation/is-time-zone.decorator.js';
import { Trim } from '../../../common/validation/trim.js';
import { PageMetaResponse } from '../../../common/dto/page-meta.dto.js';

/** E.164, like the clinic's own phone (`PATCH /tenant`). */
const E164_PHONE = /^\+[1-9]\d{6,14}$/;
const CONTACT_PHONE_DESCRIPTION =
  "E.164. Printed on this branch's prescriptions instead of the clinic's phone; `null` clears it.";

export class BranchIdParams {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  branchId!: string;
}

export class ListBranchesQuery {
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

  @ApiPropertyOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateBranchDto {
  @ApiProperty({ maxLength: 120 })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @Trim()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  addressLine?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @Trim()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  city?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @Trim()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  province?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '+63281234567',
    description: CONTACT_PHONE_DESCRIPTION,
  })
  @Trim()
  @IsOptional()
  @Matches(E164_PHONE)
  contactPhone?: string | null;

  @ApiPropertyOptional({
    example: 'Asia/Manila',
    description: 'Overrides the clinic time zone.',
  })
  @IsOptional()
  @IsString()
  @IsTimeZone()
  timezone?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateBranchDto {
  @ApiPropertyOptional({ maxLength: 120 })
  @Trim()
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 200 })
  @Trim()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  addressLine?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 120 })
  @Trim()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  city?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 120 })
  @Trim()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  province?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '+63281234567',
    description: CONTACT_PHONE_DESCRIPTION,
  })
  @Trim()
  @IsOptional()
  @Matches(E164_PHONE)
  contactPhone?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'Asia/Manila' })
  @IsOptional()
  @IsString()
  @IsTimeZone()
  timezone?: string | null;

  @ApiPropertyOptional()
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  isActive?: boolean;
}

export class BranchResponse {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ nullable: true, type: String }) addressLine!: string | null;
  @ApiProperty({ nullable: true, type: String }) city!: string | null;
  @ApiProperty({ nullable: true, type: String }) province!: string | null;
  @ApiProperty({ nullable: true, type: String }) contactPhone!: string | null;
  @ApiProperty({ nullable: true, type: String }) timezone!: string | null;
  @ApiProperty() isActive!: boolean;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class BranchEnvelope {
  @ApiProperty({ type: BranchResponse }) data!: BranchResponse;
}

export class BranchListEnvelope {
  @ApiProperty({ type: [BranchResponse] }) data!: BranchResponse[];
  @ApiProperty({ type: PageMetaResponse }) meta!: PageMetaResponse;
}

/** Explicit mapping: never return the Prisma entity (it carries tenantId). */
export function toBranchResponse(branchRow: BranchResponse): BranchResponse {
  return {
    id: branchRow.id,
    name: branchRow.name,
    addressLine: branchRow.addressLine,
    city: branchRow.city,
    province: branchRow.province,
    contactPhone: branchRow.contactPhone,
    timezone: branchRow.timezone,
    isActive: branchRow.isActive,
    createdAt: branchRow.createdAt,
    updatedAt: branchRow.updatedAt,
  };
}
