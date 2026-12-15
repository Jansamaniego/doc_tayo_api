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
import {
  ChangeWithReasonDto,
  ClinicalEntryIdParams,
  StopMedicationDto,
} from './dto/clinical-entry.dto.js';
import {
  MedicationEnvelope,
  RecordMedicationDto,
  toMedicationResponse,
} from './dto/medication.dto.js';
import { PatientMedicationsService } from './medications/patient-medications.service.js';

@ApiTags('clinical summary')
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: CLINICAL_SUMMARY_FORBIDDEN_NOTE })
@Controller({ path: 'patients', version: '1' })
export class MedicationsController {
  constructor(private readonly medications: PatientMedicationsService) {}

  @Post(':patientId/medications')
  @HttpCode(HttpStatus.CREATED)
  @IdempotentRoute()
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_INTAKE)
  @ApiOperation({
    summary: 'Record a medication the patient takes',
    description:
      'Including what another doctor prescribed. A nurse may record one. The same drug may be listed twice (two strengths).',
  })
  @ApiCreatedResponse({ type: MedicationEnvelope })
  @ApiNotFoundResponse({ description: PATIENT_NOT_FOUND_NOTE })
  @ApiConflictResponse({ description: ENTRY_CREATE_CONFLICT_NOTE })
  async record(
    @Param() params: PatientIdParams,
    @Body() dto: RecordMedicationDto,
  ) {
    return {
      data: toMedicationResponse(
        await this.medications.recordMedication({
          patientId: params.patientId,
          dto,
        }),
      ),
    };
  }

  @Post(':patientId/medications/:entryId/stop')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_DOCUMENT)
  @ApiOperation({
    summary: 'Mark a medication stopped',
    description:
      '`stoppedOn` is optional and may not be before `startedOn` (compared at the coarser precision); otherwise 400 OUT_OF_RANGE.',
  })
  @ApiOkResponse({ type: MedicationEnvelope })
  @ApiNotFoundResponse({ description: ENTRY_NOT_FOUND_NOTE })
  @ApiConflictResponse({ description: ENTRY_CHANGE_CONFLICT_NOTE })
  async stop(
    @Param() params: ClinicalEntryIdParams,
    @Body() dto: StopMedicationDto,
  ) {
    return {
      data: toMedicationResponse(
        await this.medications.stopMedication({
          patientId: params.patientId,
          entryId: params.entryId,
          dto,
        }),
      ),
    };
  }

  @Post(':patientId/medications/:entryId/entered-in-error')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_DOCUMENT)
  @ApiOperation({
    summary: 'Mark a medication entered in error',
    description:
      'Entries are never edited or deleted: mark the mistake and enter it again.',
  })
  @ApiOkResponse({ type: MedicationEnvelope })
  @ApiNotFoundResponse({ description: ENTRY_NOT_FOUND_NOTE })
  @ApiConflictResponse({ description: ENTRY_CHANGE_CONFLICT_NOTE })
  async markEnteredInError(
    @Param() params: ClinicalEntryIdParams,
    @Body() dto: ChangeWithReasonDto,
  ) {
    return {
      data: toMedicationResponse(
        await this.medications.markMedicationEnteredInError({
          patientId: params.patientId,
          entryId: params.entryId,
          dto,
        }),
      ),
    };
  }
}
