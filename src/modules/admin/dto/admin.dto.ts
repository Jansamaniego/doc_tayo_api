import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PageMetaResponse } from '../../../common/dto/page-meta.dto.js';
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
} from '../../../common/dto/pagination.js';
import { IsTimeZone } from '../../../common/validation/is-time-zone.decorator.js';
import { Trim } from '../../../common/validation/trim.js';

const lowerCaseEmail = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

export const TENANT_STATUSES = ['active', 'suspended', 'deactivated'] as const;
export type TenantStatusValue = (typeof TENANT_STATUSES)[number];
export const USER_STATUSES = ['pending', 'active', 'deactivated'] as const;
/** What an admin may set: a `pending` user activates through their own link. */
export const SETTABLE_USER_STATUSES = ['active', 'deactivated'] as const;

class PageQuery {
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

  @ApiPropertyOptional({ maxLength: 100 })
  @Trim()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class TenantIdParams {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  tenantId!: string;
}

export class UserIdParams {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  userId!: string;
}

export class CreateTenantDto {
  @ApiProperty({ maxLength: 120, example: 'Bayview Clinic' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiProperty({
    maxLength: 60,
    example: 'bayview-clinic',
    description: 'Lower-case letters and digits separated by single hyphens.',
  })
  @Trim()
  @IsString()
  @MaxLength(60)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  slug!: string;

  @ApiProperty({ example: 'owner@bayview.example' })
  @Transform(lowerCaseEmail)
  @IsEmail()
  @MaxLength(254)
  ownerEmail!: string;

  @ApiProperty({ maxLength: 120, example: 'Dr. Maria Santos' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  ownerFullName!: string;

  @ApiPropertyOptional({ example: 'Asia/Manila', default: 'Asia/Manila' })
  @IsOptional()
  @IsTimeZone()
  timezone?: string;
}

export class ListTenantsQuery extends PageQuery {
  @ApiPropertyOptional({ enum: TENANT_STATUSES })
  @IsOptional()
  @IsIn(TENANT_STATUSES)
  status?: TenantStatusValue;
}

export class TenantStatusDto {
  @ApiProperty({ enum: TENANT_STATUSES })
  @IsIn(TENANT_STATUSES)
  status!: TenantStatusValue;
}

export class ListUsersQuery extends PageQuery {
  @ApiPropertyOptional({ enum: USER_STATUSES })
  @IsOptional()
  @IsIn(USER_STATUSES)
  status?: (typeof USER_STATUSES)[number];
}

export class UserStatusDto {
  @ApiProperty({ enum: SETTABLE_USER_STATUSES })
  @IsIn(SETTABLE_USER_STATUSES)
  status!: (typeof SETTABLE_USER_STATUSES)[number];
}

export class AdminTenantResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() slug!: string;
  @ApiProperty({ enum: TENANT_STATUSES }) status!: TenantStatusValue;
  @ApiProperty({ example: 'Asia/Manila' }) timezone!: string;
  @ApiProperty() createdAt!: Date;
}

export class AdminTenantListItem extends AdminTenantResponse {
  @ApiProperty({ description: 'Active members.' }) memberCount!: number;
}

class AdminTenantOwner {
  @ApiProperty({ format: 'uuid' }) userId!: string;
  @ApiProperty() fullName!: string;
  @ApiProperty() email!: string;
}

export class AdminTenantDetail extends AdminTenantListItem {
  @ApiProperty({ type: [AdminTenantOwner], description: 'Active owners.' })
  owners!: AdminTenantOwner[];
}

export class AdminTenantEnvelope {
  @ApiProperty({ type: AdminTenantResponse }) data!: AdminTenantResponse;
}

export class AdminTenantDetailEnvelope {
  @ApiProperty({ type: AdminTenantDetail }) data!: AdminTenantDetail;
}

export class AdminTenantListEnvelope {
  @ApiProperty({ type: [AdminTenantListItem] }) data!: AdminTenantListItem[];
  @ApiProperty({ type: PageMetaResponse }) meta!: PageMetaResponse;
}

export class AdminUserResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() email!: string;
  @ApiProperty() fullName!: string;
  @ApiProperty({ enum: USER_STATUSES }) status!: string;
  @ApiProperty({ enum: ['none', 'platform_admin'] }) platformRole!: string;
  @ApiProperty({ description: 'Memberships that are not removed.' })
  membershipCount!: number;
}

export class AdminUserEnvelope {
  @ApiProperty({ type: AdminUserResponse }) data!: AdminUserResponse;
}

export class AdminUserListEnvelope {
  @ApiProperty({ type: [AdminUserResponse] }) data!: AdminUserResponse[];
  @ApiProperty({ type: PageMetaResponse }) meta!: PageMetaResponse;
}
