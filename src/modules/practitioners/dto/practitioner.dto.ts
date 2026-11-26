import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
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
  ValidateNested,
} from 'class-validator';
import { IsCalendarDate } from '../../../common/validation/calendar-date.decorator.js';
import { Trim, TrimToNull } from '../../../common/validation/trim.js';
import type {
  PractitionerProfile,
  PractitionerSchedule,
} from '../../../generated/prisma/client.js';
import { formatClockTime } from '../schedules/schedule-blocks.js';

const MAX_SCHEDULE_BLOCKS = 50;
const START_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const END_TIME = /^(([01]\d|2[0-3]):[0-5]\d|24:00)$/;
const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

export class PractitionerProfileIdParams {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  profileId!: string;
}

export class CreatePractitionerProfileDto {
  @ApiProperty({
    format: 'uuid',
    description: 'An active member of this clinic (`GET /directory`).',
  })
  @IsUUID()
  membershipId!: string;

  @ApiProperty({ maxLength: 160, example: 'Dra. Ana Cruz, MD' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  displayName!: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 120 })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  specialization?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 40 })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  prcLicenseNumber?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 40 })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  ptrNumber?: string | null;
}

/** Every field optional; `null` clears an optional one. */
export class UpdatePractitionerProfileDto {
  @ApiPropertyOptional({ maxLength: 160 })
  @Trim()
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  displayName?: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 120 })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  specialization?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 40 })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  prcLicenseNumber?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 40 })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  ptrNumber?: string | null;

  @ApiPropertyOptional({
    description: '`false` hides them from booking; nothing is deleted.',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  isActive?: boolean;
}

export class ScheduleBlockDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  branchId!: string;

  @ApiProperty({
    minimum: 1,
    maximum: 7,
    description: 'ISO weekday: 1 = Monday ... 7 = Sunday.',
  })
  @IsInt()
  @Min(1)
  @Max(7)
  weekday!: number;

  @ApiProperty({
    example: '09:00',
    description: "HH:mm, wall clock of the branch's time zone.",
  })
  @Matches(START_TIME)
  startsAt!: string;

  @ApiProperty({ example: '17:00', description: 'HH:mm; may be 24:00.' })
  @Matches(END_TIME)
  endsAt!: string;
}

export class ReplaceScheduleDto {
  @ApiProperty({
    type: [ScheduleBlockDto],
    maxItems: MAX_SCHEDULE_BLOCKS,
    description:
      'The whole week; it replaces the previous one. Blocks of the same weekday must not overlap, whatever the branch. An empty list clears the week.',
  })
  @IsArray()
  @ArrayMaxSize(MAX_SCHEDULE_BLOCKS)
  @ValidateNested({ each: true })
  @Type(() => ScheduleBlockDto)
  blocks!: ScheduleBlockDto[];
}

export class AvailabilityQuery {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  branchId!: string;

  @ApiProperty({
    example: '2026-12-07',
    description: "A calendar day in the branch's time zone.",
  })
  @IsString()
  @Matches(CALENDAR_DATE)
  @IsCalendarDate()
  date!: string;
}

export class PractitionerProfileResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) membershipId!: string;
  @ApiProperty() displayName!: string;
  @ApiProperty({ type: String, nullable: true }) specialization!: string | null;
  @ApiProperty({ type: String, nullable: true })
  prcLicenseNumber!: string | null;
  @ApiProperty({ type: String, nullable: true }) ptrNumber!: string | null;
  @ApiProperty() isActive!: boolean;
  @ApiProperty({
    type: [ScheduleBlockDto],
    description: 'By weekday, then start time.',
  })
  schedule!: ScheduleBlockDto[];
}

export class PractitionerProfileEnvelope {
  @ApiProperty({ type: PractitionerProfileResponse })
  data!: PractitionerProfileResponse;
}

export class AvailabilityIntervalResponse {
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty({ format: 'date-time' }) endsAt!: string;
}

export class AvailabilityResponse {
  @ApiProperty({ example: '2026-12-07' }) date!: string;
  @ApiProperty({ example: 'Asia/Manila' }) timeZone!: string;
  @ApiProperty({ type: [AvailabilityIntervalResponse] })
  intervals!: AvailabilityIntervalResponse[];
}

export class AvailabilityEnvelope {
  @ApiProperty({ type: AvailabilityResponse }) data!: AvailabilityResponse;
}

export function toPractitionerProfileResponse(
  profile: PractitionerProfile & { schedules: PractitionerSchedule[] },
): PractitionerProfileResponse {
  return {
    id: profile.id,
    membershipId: profile.membershipId,
    displayName: profile.displayName,
    specialization: profile.specialization,
    prcLicenseNumber: profile.prcLicenseNumber,
    ptrNumber: profile.ptrNumber,
    isActive: profile.isActive,
    schedule: profile.schedules.map((block) => ({
      branchId: block.branchId,
      weekday: block.weekday,
      startsAt: formatClockTime(block.startMinute),
      endsAt: formatClockTime(block.endMinute),
    })),
  };
}
