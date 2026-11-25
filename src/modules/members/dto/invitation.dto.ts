import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
} from '../../../common/dto/pagination.js';
import { PageMetaResponse } from '../../../common/dto/page-meta.dto.js';

export class InvitationIdParams {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  invitationId!: string;
}

export class CreateInvitationDto {
  @ApiProperty({ example: 'new.doctor@clinic.example' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({
    format: 'uuid',
    description: 'A role of this clinic (not owner).',
  })
  @IsUUID()
  roleId!: string;
}

export const INVITATION_STATUSES = [
  'pending',
  'accepted',
  'revoked',
  'expired',
] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

export class ListInvitationsQuery {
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

  @ApiPropertyOptional({ enum: INVITATION_STATUSES, default: 'pending' })
  @IsOptional()
  @IsIn(INVITATION_STATUSES)
  status: InvitationStatus = 'pending';
}

export class InvitationResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() email!: string;
  @ApiProperty({ format: 'uuid' }) roleId!: string;
  @ApiProperty({ enum: ['pending', 'accepted', 'revoked', 'expired'] })
  status!: InvitationStatus;
  @ApiProperty() expiresAt!: Date;
  @ApiProperty() createdAt!: Date;
}

export class InvitationEnvelope {
  @ApiProperty({ type: InvitationResponse }) data!: InvitationResponse;
}

/** The invitation columns the responses are built from. */
export interface InvitationRow {
  id: string;
  email: string;
  roleId: string;
  expiresAt: Date;
  createdAt: Date;
  acceptedAt: Date | null;
  revokedAt: Date | null;
}

/** Never includes the token or its hash. */
export function toInvitationResponse(
  invitationRow: InvitationRow,
  now: Date,
): InvitationResponse {
  const status: InvitationStatus = invitationRow.acceptedAt
    ? 'accepted'
    : invitationRow.revokedAt
      ? 'revoked'
      : invitationRow.expiresAt <= now
        ? 'expired'
        : 'pending';
  return {
    id: invitationRow.id,
    email: invitationRow.email,
    roleId: invitationRow.roleId,
    status,
    expiresAt: invitationRow.expiresAt,
    createdAt: invitationRow.createdAt,
  };
}

class InvitationRoleResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: 'doctor' }) key!: string;
  @ApiProperty({ example: 'Doctor' }) name!: string;
}

class InvitationInviterResponse {
  @ApiProperty({ format: 'uuid' }) membershipId!: string;
  @ApiProperty() fullName!: string;
}

export class InvitationListItemResponse extends InvitationResponse {
  @ApiProperty({ type: InvitationRoleResponse }) role!: InvitationRoleResponse;
  @ApiProperty({ type: InvitationInviterResponse })
  invitedBy!: InvitationInviterResponse;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  acceptedAt!: Date | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  revokedAt!: Date | null;
}

export class InvitationListEnvelope {
  @ApiProperty({ type: [InvitationListItemResponse] })
  data!: InvitationListItemResponse[];
  @ApiProperty({ type: PageMetaResponse }) meta!: PageMetaResponse;
}

/** A row of `GET /invitations` (never the token or its hash). */
export function toInvitationListItem(
  invitationRow: InvitationRow & {
    role: InvitationRoleResponse;
    invitedBy: { id: string; user: { fullName: string } };
  },
  now: Date,
): InvitationListItemResponse {
  const base = toInvitationResponse(invitationRow, now);
  return {
    id: base.id,
    email: base.email,
    roleId: base.roleId,
    status: base.status,
    expiresAt: base.expiresAt,
    createdAt: base.createdAt,
    role: {
      id: invitationRow.role.id,
      key: invitationRow.role.key,
      name: invitationRow.role.name,
    },
    invitedBy: {
      membershipId: invitationRow.invitedBy.id,
      fullName: invitationRow.invitedBy.user.fullName,
    },
    acceptedAt: invitationRow.acceptedAt,
    revokedAt: invitationRow.revokedAt,
  };
}
