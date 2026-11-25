import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
} from '../../../common/dto/pagination.js';
import { Trim } from '../../../common/validation/trim.js';
import { PageMetaResponse } from '../../../common/dto/page-meta.dto.js';

export const MEMBERSHIP_STATUSES = [
  'invited',
  'active',
  'suspended',
  'removed',
] as const;
export type MemberStatus = (typeof MEMBERSHIP_STATUSES)[number];
/** Roles one membership may hold at once (plans/03 §6.1). */
export const MAX_ROLES_PER_MEMBER = 5;

export class MembershipIdParams {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  membershipId!: string;
}

export class ListMembersQuery {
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

  @ApiPropertyOptional({
    enum: MEMBERSHIP_STATUSES,
    description: 'Without it, every member except removed ones.',
  })
  @IsOptional()
  @IsIn(MEMBERSHIP_STATUSES)
  status?: MemberStatus;

  @ApiPropertyOptional({
    maxLength: 100,
    description: 'Part of the name or email (case-insensitive).',
  })
  @Trim()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class UpdateMemberDto {
  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    minItems: 1,
    maxItems: MAX_ROLES_PER_MEMBER,
    description:
      'Replaces the member’s roles. Ids from `GET /roles`; `owner` only for owners.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ROLES_PER_MEMBER)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  roleIds?: string[];

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 100,
    description: '`null` clears it.',
  })
  @Trim()
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(100)
  jobTitle?: string | null;
}

export class MemberRoleResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: 'doctor' }) key!: string;
  @ApiProperty({ example: 'Doctor' }) name!: string;
}

export class MemberResponse {
  @ApiProperty({ format: 'uuid' }) membershipId!: string;
  @ApiProperty({ format: 'uuid' }) userId!: string;
  @ApiProperty() email!: string;
  @ApiProperty() fullName!: string;
  @ApiProperty({ enum: MEMBERSHIP_STATUSES }) status!: MemberStatus;
  @ApiProperty({ type: String, nullable: true }) jobTitle!: string | null;
  @ApiProperty({ type: [MemberRoleResponse] }) roles!: MemberRoleResponse[];
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  joinedAt!: Date | null;
}

export class MemberEnvelope {
  @ApiProperty({ type: MemberResponse }) data!: MemberResponse;
}

export class MemberListEnvelope {
  @ApiProperty({ type: [MemberResponse] }) data!: MemberResponse[];
  @ApiProperty({ type: PageMetaResponse }) meta!: PageMetaResponse;
}

/** The membership row as the services load it (see `MEMBER_SELECT`). */
export interface MemberRow {
  id: string;
  userId: string;
  status: MemberStatus;
  jobTitle: string | null;
  joinedAt: Date | null;
  user: { email: string; fullName: string };
  roles: { role: { id: string; key: string; name: string } }[];
}

export const MEMBER_SELECT = {
  id: true,
  userId: true,
  status: true,
  jobTitle: true,
  joinedAt: true,
  user: { select: { email: true, fullName: true } },
  roles: {
    select: { role: { select: { id: true, key: true, name: true } } },
    orderBy: { role: { key: 'asc' } },
  },
} as const;

export function toMemberResponse(membershipRow: MemberRow): MemberResponse {
  return {
    membershipId: membershipRow.id,
    userId: membershipRow.userId,
    email: membershipRow.user.email,
    fullName: membershipRow.user.fullName,
    status: membershipRow.status,
    jobTitle: membershipRow.jobTitle,
    roles: membershipRow.roles.map(({ role }) => role),
    joinedAt: membershipRow.joinedAt,
  };
}
