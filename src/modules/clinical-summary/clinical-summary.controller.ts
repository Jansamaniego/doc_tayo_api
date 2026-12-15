import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiInternalServerErrorResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import { PERMISSIONS } from '../access-control/catalog.js';
import { PatientIdParams } from '../patients/dto/patient.dto.js';
import { ClinicalSummaryQuery } from './dto/clinical-entry.dto.js';
import { ClinicalSummaryEnvelope } from './dto/clinical-summary.dto.js';
import { PatientClinicalSummaryService } from './summary/patient-clinical-summary.service.js';

/** Shared by the five clinical summary controllers. */
export const CLINICAL_SUMMARY_FORBIDDEN_NOTE =
  'FORBIDDEN (the clinical summary is for clinical roles only), TENANT_NOT_SELECTED, TENANT_SUSPENDED, TENANT_DEACTIVATED or TENANT_ACCESS_DENIED';
export const PATIENT_NOT_FOUND_NOTE =
  "NOT_FOUND (also for another clinic's patient).";

@ApiTags('clinical summary')
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: CLINICAL_SUMMARY_FORBIDDEN_NOTE })
@Controller({ path: 'patients', version: '1' })
export class ClinicalSummaryController {
  constructor(private readonly summaries: PatientClinicalSummaryService) {}

  @Get(':patientId/clinical-summary')
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_READ)
  @ApiOperation({
    summary: "A patient's clinical summary",
    description:
      'Allergies (with the allergy state), conditions, medications and past, family and social history in one answer, not paginated. Entries marked entered in error only with `includeEnteredInError=true`. Also for an archived patient. Every read is logged; if it cannot be logged the read fails.',
  })
  @ApiOkResponse({ type: ClinicalSummaryEnvelope })
  @ApiNotFoundResponse({ description: PATIENT_NOT_FOUND_NOTE })
  @ApiInternalServerErrorResponse({
    description: 'INTERNAL_ERROR, also when the read could not be logged.',
  })
  async get(
    @Param() params: PatientIdParams,
    @Query() query: ClinicalSummaryQuery,
  ) {
    return {
      data: await this.summaries.getClinicalSummary({
        patientId: params.patientId,
        query,
      }),
    };
  }
}
