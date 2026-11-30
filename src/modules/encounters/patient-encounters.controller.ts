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
import {
  EncounterHistoryListEnvelope,
  ListPatientEncountersQuery,
  toEncounterHistoryResponse,
} from './dto/encounter.dto.js';
import { EncounterQueriesService } from './records/encounter-queries.service.js';

@ApiTags('encounters')
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({
  description:
    'FORBIDDEN (medical records are for clinical roles only), TENANT_NOT_SELECTED, TENANT_SUSPENDED, TENANT_DEACTIVATED or TENANT_ACCESS_DENIED',
})
@Controller({ path: 'patients', version: '1' })
export class PatientEncountersController {
  constructor(private readonly queries: EncounterQueriesService) {}

  @Get(':patientId/encounters')
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_READ)
  @ApiOperation({
    summary: "A patient's consultation history",
    description:
      'Newest first, with the chief complaint and every diagnosis. Voided consultations only with `includeVoided=true`. Also for an archived patient. Every read is logged; if it cannot be logged the read fails.',
  })
  @ApiOkResponse({ type: EncounterHistoryListEnvelope })
  @ApiNotFoundResponse({
    description: "NOT_FOUND (also for another clinic's patient).",
  })
  @ApiInternalServerErrorResponse({
    description: 'INTERNAL_ERROR, also when the read could not be logged.',
  })
  async list(
    @Param() params: PatientIdParams,
    @Query() query: ListPatientEncountersQuery,
  ) {
    const { encounters, meta } = await this.queries.listPatientEncounters({
      patientId: params.patientId,
      query,
    });
    return { data: encounters.map(toEncounterHistoryResponse), meta };
  }
}
