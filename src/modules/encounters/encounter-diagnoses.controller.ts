import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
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
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import { PERMISSIONS } from '../access-control/catalog.js';
import { EncounterDiagnosesService } from './diagnoses/encounter-diagnoses.service.js';
import {
  AddDiagnosisDto,
  ChangeDiagnosisDto,
  DiagnosisIdParams,
} from './dto/diagnosis.dto.js';
import {
  EncounterEnvelope,
  EncounterIdParams,
  toEncounterResponse,
} from './dto/encounter.dto.js';
import {
  DRAFT_WRITE_CONFLICT_NOTE,
  ENCOUNTER_NOT_FOUND_NOTE,
} from './encounters.controller.js';

const CHILD_WRITE_NOTE =
  'Only while a draft. Answers with the whole consultation; its `version` has moved on.';

@ApiTags('encounters')
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({
  description:
    'FORBIDDEN, TENANT_NOT_SELECTED, TENANT_SUSPENDED, TENANT_DEACTIVATED or TENANT_ACCESS_DENIED',
})
@Controller({ path: 'encounters', version: '1' })
export class EncounterDiagnosesController {
  constructor(private readonly diagnoses: EncounterDiagnosesService) {}

  @Post(':encounterId/diagnoses')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_DOCUMENT)
  @ApiOperation({
    summary: 'Add a diagnosis',
    description: `ICD-10 coded where known. ${CHILD_WRITE_NOTE}`,
  })
  @ApiCreatedResponse({ type: EncounterEnvelope })
  @ApiNotFoundResponse({ description: ENCOUNTER_NOT_FOUND_NOTE })
  @ApiConflictResponse({ description: DRAFT_WRITE_CONFLICT_NOTE })
  async add(@Param() params: EncounterIdParams, @Body() dto: AddDiagnosisDto) {
    return {
      data: toEncounterResponse(
        await this.diagnoses.addDiagnosis({
          encounterId: params.encounterId,
          dto,
        }),
      ),
    };
  }

  @Patch(':encounterId/diagnoses/:diagnosisId')
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_DOCUMENT)
  @ApiOperation({
    summary: 'Change a diagnosis',
    description: CHILD_WRITE_NOTE,
  })
  @ApiOkResponse({ type: EncounterEnvelope })
  @ApiNotFoundResponse({ description: ENCOUNTER_NOT_FOUND_NOTE })
  @ApiConflictResponse({ description: DRAFT_WRITE_CONFLICT_NOTE })
  async change(
    @Param() params: DiagnosisIdParams,
    @Body() dto: ChangeDiagnosisDto,
  ) {
    return {
      data: toEncounterResponse(
        await this.diagnoses.changeDiagnosis({
          encounterId: params.encounterId,
          diagnosisId: params.diagnosisId,
          dto,
        }),
      ),
    };
  }

  @Delete(':encounterId/diagnoses/:diagnosisId')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_DOCUMENT)
  @ApiOperation({
    summary: 'Remove a diagnosis',
    description: CHILD_WRITE_NOTE,
  })
  @ApiOkResponse({ type: EncounterEnvelope })
  @ApiNotFoundResponse({ description: ENCOUNTER_NOT_FOUND_NOTE })
  @ApiConflictResponse({ description: DRAFT_WRITE_CONFLICT_NOTE })
  async remove(@Param() params: DiagnosisIdParams) {
    return {
      data: toEncounterResponse(
        await this.diagnoses.removeDiagnosis({
          encounterId: params.encounterId,
          diagnosisId: params.diagnosisId,
        }),
      ),
    };
  }
}
