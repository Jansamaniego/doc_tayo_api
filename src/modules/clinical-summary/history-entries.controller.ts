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
} from './dto/clinical-entry.dto.js';
import {
  HistoryEntryEnvelope,
  RecordHistoryEntryDto,
  toHistoryEntryResponse,
} from './dto/history-entry.dto.js';
import { PatientHistoryEntriesService } from './history/patient-history-entries.service.js';

@ApiTags('clinical summary')
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: CLINICAL_SUMMARY_FORBIDDEN_NOTE })
@Controller({ path: 'patients', version: '1' })
export class HistoryEntriesController {
  constructor(private readonly historyEntries: PatientHistoryEntriesService) {}

  @Post(':patientId/history-entries')
  @HttpCode(HttpStatus.CREATED)
  @IdempotentRoute()
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_INTAKE)
  @ApiOperation({
    summary: 'Record past, family or social history',
    description:
      'Surgeries, hospital stays, family and social history, including what happened before the patient came to this clinic. `relative` only for family history. A nurse may record one.',
  })
  @ApiCreatedResponse({ type: HistoryEntryEnvelope })
  @ApiNotFoundResponse({ description: PATIENT_NOT_FOUND_NOTE })
  @ApiConflictResponse({ description: ENTRY_CREATE_CONFLICT_NOTE })
  async record(
    @Param() params: PatientIdParams,
    @Body() dto: RecordHistoryEntryDto,
  ) {
    return {
      data: toHistoryEntryResponse(
        await this.historyEntries.recordHistoryEntry({
          patientId: params.patientId,
          dto,
        }),
      ),
    };
  }

  @Post(':patientId/history-entries/:entryId/entered-in-error')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_DOCUMENT)
  @ApiOperation({
    summary: 'Mark a history entry entered in error',
    description:
      'Entries are never edited or deleted: mark the mistake and enter it again.',
  })
  @ApiOkResponse({ type: HistoryEntryEnvelope })
  @ApiNotFoundResponse({ description: ENTRY_NOT_FOUND_NOTE })
  @ApiConflictResponse({ description: ENTRY_CHANGE_CONFLICT_NOTE })
  async markEnteredInError(
    @Param() params: ClinicalEntryIdParams,
    @Body() dto: ChangeWithReasonDto,
  ) {
    return {
      data: toHistoryEntryResponse(
        await this.historyEntries.markHistoryEntryEnteredInError({
          patientId: params.patientId,
          entryId: params.entryId,
          dto,
        }),
      ),
    };
  }
}
