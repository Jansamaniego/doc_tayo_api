import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  Put,
} from '@nestjs/common';
import {
  ApiConflictResponse,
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
  EncounterEnvelope,
  EncounterIdParams,
  toEncounterResponse,
} from './dto/encounter.dto.js';
import { SavePrescriptionDto } from './dto/prescription.dto.js';
import { ENCOUNTER_NOT_FOUND_NOTE } from './encounters.controller.js';
import { EncounterPrescriptionService } from './prescriptions/encounter-prescription.service.js';

const PRESCRIPTION_WRITE_NOTE =
  'Only while a draft. Answers with the whole consultation; its `version` has moved on. The prescription is numbered and issued when the consultation is signed.';
const PRESCRIPTION_CONFLICT_NOTE =
  'RECORD_FINALIZED: the consultation is signed or voided; its prescription can no longer change.';

/** The prescription of a consultation (plans/04-prescriptions §5.3, sub-phase 5.5a). */
@ApiTags('encounters')
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({
  description:
    'FORBIDDEN, TENANT_NOT_SELECTED, TENANT_SUSPENDED, TENANT_DEACTIVATED or TENANT_ACCESS_DENIED',
})
@Controller({ path: 'encounters', version: '1' })
export class EncounterPrescriptionController {
  constructor(private readonly prescriptions: EncounterPrescriptionService) {}

  @Put(':encounterId/prescription')
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_DOCUMENT)
  @ApiOperation({
    summary: 'Save the prescription',
    description: `The whole list (1-30 items, generic name and directions required) and the notes; replaces what was saved before. ${PRESCRIPTION_WRITE_NOTE}`,
  })
  @ApiOkResponse({ type: EncounterEnvelope })
  @ApiNotFoundResponse({ description: ENCOUNTER_NOT_FOUND_NOTE })
  @ApiConflictResponse({ description: PRESCRIPTION_CONFLICT_NOTE })
  async save(
    @Param() params: EncounterIdParams,
    @Body() dto: SavePrescriptionDto,
  ) {
    return {
      data: toEncounterResponse(
        await this.prescriptions.savePrescription({
          encounterId: params.encounterId,
          dto,
        }),
      ),
    };
  }

  @Delete(':encounterId/prescription')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_DOCUMENT)
  @ApiOperation({
    summary: 'Remove the prescription',
    description: PRESCRIPTION_WRITE_NOTE,
  })
  @ApiOkResponse({ type: EncounterEnvelope })
  @ApiNotFoundResponse({
    description: `${ENCOUNTER_NOT_FOUND_NOTE} Also when the consultation has no prescription.`,
  })
  @ApiConflictResponse({ description: PRESCRIPTION_CONFLICT_NOTE })
  async remove(@Param() params: EncounterIdParams) {
    return {
      data: toEncounterResponse(
        await this.prescriptions.removePrescription(params.encounterId),
      ),
    };
  }
}
