import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsNotEmpty,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Trim } from '../../../common/validation/trim.js';
import type { PlatformRole } from '../../../generated/prisma/client.js';

const PLATFORM_ROLES: PlatformRole[] = ['none', 'platform_admin'];

export class SessionIdParams {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  sessionId!: string;
}

export class ChangePasswordDto {
  @ApiProperty({ writeOnly: true })
  @IsString()
  @MinLength(1)
  @MaxLength(1024)
  currentPassword!: string;

  /** The password policy (length, common, email) is applied by the service. */
  @ApiProperty({ writeOnly: true })
  @IsString()
  @MaxLength(1024)
  newPassword!: string;
}

/** Global profile fields only (a phone field is TODO-LATER L-01). */
export class UpdateProfileDto {
  @ApiProperty({ maxLength: 120, example: 'Dr. Maria Santos' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  fullName!: string;
}

export class ChangeEmailDto {
  @ApiProperty({ example: 'maria.santos@clinic.example' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  newEmail!: string;

  @ApiProperty({ writeOnly: true })
  @IsString()
  @MinLength(1)
  @MaxLength(1024)
  currentPassword!: string;
}

export class MeProfileData {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() email!: string;
  @ApiProperty() fullName!: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  emailVerifiedAt!: Date | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  passwordChangedAt!: Date | null;
  @ApiProperty({
    enum: PLATFORM_ROLES,
    description:
      '`platform_admin` may use `/admin/*` (show the Clinics and Users tabs). It grants no access to any clinic.',
  })
  platformRole!: PlatformRole;
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  activeTenantId!: string | null;
  @ApiProperty({
    type: [String],
    example: ['branches.read', 'tenant.read'],
    description:
      'Effective permissions in the active clinic (empty when none is selected or the membership is not active). Use them to build menus; the server enforces them regardless.',
  })
  permissions!: string[];
  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'Your own membership in the active clinic (pass it as `practitionerMembershipId` for "my appointments"); null without an active clinic or when the membership is not active.',
  })
  membershipId!: string | null;
  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'Your own practitioner profile in the active clinic ("my schedule"); null without an active clinic or an active profile.',
  })
  practitionerProfileId!: string | null;
}
export class MeProfileEnvelope {
  @ApiProperty({ type: MeProfileData }) data!: MeProfileData;
}

export class SessionResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: Date;
  @ApiProperty({ type: String, format: 'date-time' }) lastUsedAt!: Date;
  @ApiProperty({ nullable: true, type: String }) userAgent!: string | null;
  @ApiProperty({ nullable: true, type: String }) ip!: string | null;
  @ApiProperty({ description: 'True for the session making this request.' })
  current!: boolean;
}
export class SessionListEnvelope {
  @ApiProperty({ type: [SessionResponse] }) data!: SessionResponse[];
}
