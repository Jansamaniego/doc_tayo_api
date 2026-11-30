import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  Post,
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
import { IdempotentRoute } from '../../common/decorators/idempotent-route.decorator.js';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import { PERMISSIONS } from '../access-control/catalog.js';
import {
  EncounterEnvelope,
  EncounterIdParams,
  toEncounterResponse,
} from './dto/encounter.dto.js';
import {
  RecordVitalSignsDto,
  VitalSignsIdParams,
} from './dto/vital-signs.dto.js';
import {
  DRAFT_WRITE_CONFLICT_NOTE,
  ENCOUNTER_NOT_FOUND_NOTE,
} from './encounters.controller.js';
import { EncounterVitalSignsService } from './vital-signs/encounter-vital-signs.service.js';

const CHILD_WRITE_NOTE =
  'Answers with the whole consultation; its `version` has moved on.';

@ApiTags('encounters')
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({
  description:
    'FORBIDDEN, TENANT_NOT_SELECTED, TENANT_SUSPENDED, TENANT_DEACTIVATED or TENANT_ACCESS_DENIED',
})
@Controller({ path: 'encounters', version: '1' })
export class EncounterVitalSignsController {
  constructor(private readonly vitalSigns: EncounterVitalSignsService) {}

  @Post(':encounterId/vital-signs')
  @HttpCode(HttpStatus.CREATED)
  @IdempotentRoute()
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_INTAKE)
  @ApiOperation({
    summary: 'Record a set of vital signs',
    description: `At least one measurement; systolic and diastolic together. Only while a draft. ${CHILD_WRITE_NOTE} Send an \`Idempotency-Key\`.`,
  })
  @ApiCreatedResponse({ type: EncounterEnvelope })
  @ApiNotFoundResponse({ description: ENCOUNTER_NOT_FOUND_NOTE })
  @ApiConflictResponse({ description: DRAFT_WRITE_CONFLICT_NOTE })
  async record(
    @Param() params: EncounterIdParams,
    @Body() dto: RecordVitalSignsDto,
  ) {
    return {
      data: toEncounterResponse(
        await this.vitalSigns.recordVitalSigns({
          encounterId: params.encounterId,
          dto,
        }),
      ),
    };
  }

  @Delete(':encounterId/vital-signs/:vitalSignsId')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_INTAKE)
  @ApiOperation({
    summary: 'Remove a mistyped set of vital signs',
    description: `Only while a draft. ${CHILD_WRITE_NOTE}`,
  })
  @ApiOkResponse({ type: EncounterEnvelope })
  @ApiNotFoundResponse({ description: ENCOUNTER_NOT_FOUND_NOTE })
  @ApiConflictResponse({ description: DRAFT_WRITE_CONFLICT_NOTE })
  async remove(@Param() params: VitalSignsIdParams) {
    return {
      data: toEncounterResponse(
        await this.vitalSigns.removeVitalSigns({
          encounterId: params.encounterId,
          vitalSignsId: params.vitalSignsId,
        }),
      ),
    };
  }
}
