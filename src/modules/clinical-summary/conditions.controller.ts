import {
  Body,
  Controller,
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
import { PatientIdParams } from '../patients/dto/patient.dto.js';
import {
  ENTRY_CHANGE_CONFLICT_NOTE,
  ENTRY_CREATE_CONFLICT_NOTE,
  ENTRY_NOT_FOUND_NOTE,
} from './allergies.controller.js';
import {
  CLINICAL_SUMMARY_FORBIDDEN_NOTE,
  PATIENT_NOT_FOUND_NOTE,
} from './clinical-summary.controller.js';
import { PatientConditionsService } from './conditions/patient-conditions.service.js';
import {
  ChangeWithReasonDto,
  ClinicalEntryIdParams,
  ResolveConditionDto,
} from './dto/clinical-entry.dto.js';
import {
  ConditionEnvelope,
  RecordConditionDto,
  toConditionResponse,
} from './dto/condition.dto.js';

@ApiTags('clinical summary')
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: CLINICAL_SUMMARY_FORBIDDEN_NOTE })
@Controller({ path: 'patients', version: '1' })
export class ConditionsController {
  constructor(private readonly conditions: PatientConditionsService) {}

  @Post(':patientId/conditions')
  @HttpCode(HttpStatus.CREATED)
  @IdempotentRoute()
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_DOCUMENT)
  @ApiOperation({
    summary: 'Add a condition to the problem list',
    description: 'A doctor only. A condition that returns is a new entry.',
  })
  @ApiCreatedResponse({ type: ConditionEnvelope })
  @ApiNotFoundResponse({ description: PATIENT_NOT_FOUND_NOTE })
  @ApiConflictResponse({
    description: `${ENTRY_CREATE_CONFLICT_NOTE} CONFLICT_UNIQUE when an active condition with the same description (any letter case) exists.`,
  })
  async record(
    @Param() params: PatientIdParams,
    @Body() dto: RecordConditionDto,
  ) {
    return {
      data: toConditionResponse(
        await this.conditions.recordCondition({
          patientId: params.patientId,
          dto,
        }),
      ),
    };
  }

  @Post(':patientId/conditions/:entryId/resolve')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_DOCUMENT)
  @ApiOperation({
    summary: 'Mark a condition resolved',
    description:
      '`resolvedOn` is optional and may not be before the onset (compared at the coarser precision: `2020` is not before `2020-05`); otherwise 400 OUT_OF_RANGE.',
  })
  @ApiOkResponse({ type: ConditionEnvelope })
  @ApiNotFoundResponse({ description: ENTRY_NOT_FOUND_NOTE })
  @ApiConflictResponse({ description: ENTRY_CHANGE_CONFLICT_NOTE })
  async resolve(
    @Param() params: ClinicalEntryIdParams,
    @Body() dto: ResolveConditionDto,
  ) {
    return {
      data: toConditionResponse(
        await this.conditions.resolveCondition({
          patientId: params.patientId,
          entryId: params.entryId,
          dto,
        }),
      ),
    };
  }

  @Post(':patientId/conditions/:entryId/entered-in-error')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_DOCUMENT)
  @ApiOperation({
    summary: 'Mark a condition entered in error',
    description:
      'Entries are never edited or deleted: mark the mistake and enter it again.',
  })
  @ApiOkResponse({ type: ConditionEnvelope })
  @ApiNotFoundResponse({ description: ENTRY_NOT_FOUND_NOTE })
  @ApiConflictResponse({ description: ENTRY_CHANGE_CONFLICT_NOTE })
  async markEnteredInError(
    @Param() params: ClinicalEntryIdParams,
    @Body() dto: ChangeWithReasonDto,
  ) {
    return {
      data: toConditionResponse(
        await this.conditions.markConditionEnteredInError({
          patientId: params.patientId,
          entryId: params.entryId,
          dto,
        }),
      ),
    };
  }
}
