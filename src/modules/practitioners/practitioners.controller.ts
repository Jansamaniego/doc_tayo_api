import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import { PERMISSIONS } from '../access-control/catalog.js';
import {
  AvailabilityEnvelope,
  AvailabilityQuery,
  CreatePractitionerProfileDto,
  PractitionerProfileEnvelope,
  PractitionerProfileIdParams,
  ReplaceScheduleDto,
  UpdatePractitionerProfileDto,
  toPractitionerProfileResponse,
} from './dto/practitioner.dto.js';
import { PractitionerProfilesService } from './profiles/practitioner-profiles.service.js';
import { PractitionerSchedulesService } from './schedules/practitioner-schedules.service.js';

const NOT_FOUND_NOTE = "NOT_FOUND (also for another clinic's record).";

@ApiTags('practitioners')
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({
  description:
    'FORBIDDEN, TENANT_NOT_SELECTED, TENANT_SUSPENDED, TENANT_DEACTIVATED or TENANT_ACCESS_DENIED',
})
@Controller({ path: 'practitioners', version: '1' })
export class PractitionersController {
  constructor(
    private readonly profiles: PractitionerProfilesService,
    private readonly schedules: PractitionerSchedulesService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(PERMISSIONS.PRACTITIONERS_MANAGE)
  @ApiOperation({ summary: 'Make an active member a practitioner' })
  @ApiCreatedResponse({ type: PractitionerProfileEnvelope })
  @ApiNotFoundResponse({ description: NOT_FOUND_NOTE })
  @ApiConflictResponse({
    description:
      'CONFLICT_UNIQUE: the member already has a profile. CONFLICT: the member is not active.',
  })
  async create(@Body() dto: CreatePractitionerProfileDto) {
    return {
      data: toPractitionerProfileResponse(
        await this.profiles.createPractitionerProfile(dto),
      ),
    };
  }

  @Get(':profileId')
  @RequirePermissions(PERMISSIONS.DIRECTORY_READ)
  @ApiOperation({ summary: 'A practitioner profile and its weekly schedule' })
  @ApiOkResponse({ type: PractitionerProfileEnvelope })
  @ApiNotFoundResponse({ description: NOT_FOUND_NOTE })
  async get(@Param() params: PractitionerProfileIdParams) {
    return {
      data: toPractitionerProfileResponse(
        await this.profiles.getPractitionerProfile(params.profileId),
      ),
    };
  }

  @Patch(':profileId')
  @RequirePermissions(PERMISSIONS.PRACTITIONERS_MANAGE)
  @ApiOperation({ summary: 'Edit, deactivate or reactivate a profile' })
  @ApiOkResponse({ type: PractitionerProfileEnvelope })
  @ApiNotFoundResponse({ description: NOT_FOUND_NOTE })
  async update(
    @Param() params: PractitionerProfileIdParams,
    @Body() dto: UpdatePractitionerProfileDto,
  ) {
    return {
      data: toPractitionerProfileResponse(
        await this.profiles.updatePractitionerProfile({
          profileId: params.profileId,
          dto,
        }),
      ),
    };
  }

  @Put(':profileId/schedule')
  @RequirePermissions(PERMISSIONS.PRACTITIONERS_MANAGE)
  @ApiOperation({ summary: 'Replace the whole weekly schedule' })
  @ApiOkResponse({ type: PractitionerProfileEnvelope })
  @ApiNotFoundResponse({ description: NOT_FOUND_NOTE })
  async replaceSchedule(
    @Param() params: PractitionerProfileIdParams,
    @Body() dto: ReplaceScheduleDto,
  ) {
    return {
      data: toPractitionerProfileResponse(
        await this.schedules.replaceSchedule({
          profileId: params.profileId,
          dto,
        }),
      ),
    };
  }

  @Get(':profileId/availability')
  @RequirePermissions(PERMISSIONS.DIRECTORY_READ)
  @ApiOperation({
    summary: 'Scheduled hours of one date at one branch',
    description:
      'Working hours minus booked appointments at any branch (walk-ins take no slot). Informational: booking outside these hours is allowed.',
  })
  @ApiOkResponse({ type: AvailabilityEnvelope })
  @ApiNotFoundResponse({ description: NOT_FOUND_NOTE })
  async availability(
    @Param() params: PractitionerProfileIdParams,
    @Query() query: AvailabilityQuery,
  ) {
    return {
      data: await this.schedules.getAvailability({
        profileId: params.profileId,
        query,
      }),
    };
  }
}
