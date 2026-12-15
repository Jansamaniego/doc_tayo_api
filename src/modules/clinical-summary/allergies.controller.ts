import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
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
import { PatientAllergiesService } from './allergies/patient-allergies.service.js';
import {
  CLINICAL_SUMMARY_FORBIDDEN_NOTE,
  PATIENT_NOT_FOUND_NOTE,
} from './clinical-summary.controller.js';
import {
  AllergyEnvelope,
  AllergyStateEnvelope,
  RecordAllergyDto,
  toAllergyResponse,
} from './dto/allergy.dto.js';
import {
  ChangeWithReasonDto,
  ClinicalEntryIdParams,
} from './dto/clinical-entry.dto.js';

/** Shared by the clinical summary write routes. */
export const ENTRY_NOT_FOUND_NOTE =
  'NOT_FOUND: no such patient, or the entry belongs to another patient or clinic.';
export const ENTRY_CHANGE_CONFLICT_NOTE =
  'PATIENT_ARCHIVED; CONFLICT when the entry is not in a status this change starts from (an entry entered in error never changes again); VERSION_CONFLICT when someone saved first.';
export const ENTRY_CREATE_CONFLICT_NOTE =
  'PATIENT_ARCHIVED; CONFLICT when the section already holds 200 entries.';

@ApiTags('clinical summary')
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: CLINICAL_SUMMARY_FORBIDDEN_NOTE })
@Controller({ path: 'patients', version: '1' })
export class AllergiesController {
  constructor(private readonly allergies: PatientAllergiesService) {}

  @Post(':patientId/allergies')
  @HttpCode(HttpStatus.CREATED)
  @IdempotentRoute()
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_INTAKE)
  @ApiOperation({
    summary: 'Record an allergy',
    description:
      'Ends any "no known allergies" confirmation. A nurse may record one.',
  })
  @ApiCreatedResponse({ type: AllergyEnvelope })
  @ApiNotFoundResponse({ description: PATIENT_NOT_FOUND_NOTE })
  @ApiConflictResponse({
    description: `${ENTRY_CREATE_CONFLICT_NOTE} CONFLICT_UNIQUE when an active allergy to the same substance (any letter case) exists.`,
  })
  async record(
    @Param() params: PatientIdParams,
    @Body() dto: RecordAllergyDto,
  ) {
    return {
      data: toAllergyResponse(
        await this.allergies.recordAllergy({
          patientId: params.patientId,
          dto,
        }),
      ),
    };
  }

  @Post(':patientId/allergies/no-known')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_INTAKE)
  @ApiOperation({
    summary: 'Confirm the patient has no known allergies',
    description:
      'A clinician asked and the patient has none. Refused while an allergy is active. Confirming again moves the time.',
  })
  @ApiOkResponse({ type: AllergyStateEnvelope })
  @ApiNotFoundResponse({ description: PATIENT_NOT_FOUND_NOTE })
  @ApiConflictResponse({
    description: 'PATIENT_ARCHIVED; CONFLICT while an allergy is active.',
  })
  async confirmNoKnown(@Param() params: PatientIdParams) {
    return {
      data: await this.allergies.confirmNoKnownAllergies(params.patientId),
    };
  }

  @Post(':patientId/allergies/:entryId/inactivate')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_DOCUMENT)
  @ApiOperation({
    summary: 'Take an allergy off the active list',
    description: 'For an allergy that no longer applies; the reason is kept.',
  })
  @ApiOkResponse({ type: AllergyEnvelope })
  @ApiNotFoundResponse({ description: ENTRY_NOT_FOUND_NOTE })
  @ApiConflictResponse({ description: ENTRY_CHANGE_CONFLICT_NOTE })
  async inactivate(
    @Param() params: ClinicalEntryIdParams,
    @Body() dto: ChangeWithReasonDto,
  ) {
    return {
      data: toAllergyResponse(
        await this.allergies.inactivateAllergy({
          patientId: params.patientId,
          entryId: params.entryId,
          dto,
        }),
      ),
    };
  }

  @Post(':patientId/allergies/:entryId/entered-in-error')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_DOCUMENT)
  @ApiOperation({
    summary: 'Mark an allergy entered in error',
    description:
      'Entries are never edited or deleted: mark the mistake and enter it again.',
  })
  @ApiOkResponse({ type: AllergyEnvelope })
  @ApiBadRequestResponse({ description: 'VALIDATION_FAILED' })
  @ApiNotFoundResponse({ description: ENTRY_NOT_FOUND_NOTE })
  @ApiConflictResponse({ description: ENTRY_CHANGE_CONFLICT_NOTE })
  async markEnteredInError(
    @Param() params: ClinicalEntryIdParams,
    @Body() dto: ChangeWithReasonDto,
  ) {
    return {
      data: toAllergyResponse(
        await this.allergies.markAllergyEnteredInError({
          patientId: params.patientId,
          entryId: params.entryId,
          dto,
        }),
      ),
    };
  }
}
