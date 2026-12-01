import { Body, Controller, Get, Param, Put } from '@nestjs/common';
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
import { PractitionerProfileIdParams } from './dto/practitioner.dto.js';
import {
  PrescriptionTemplateEnvelope,
  SavePrescriptionTemplateDto,
} from './dto/prescription-template.dto.js';
import { PrescriptionTemplateService } from './prescription-templates/prescription-template.service.js';

export const PRESCRIPTION_TEMPLATE_ACCESS_NOTE =
  "The doctor's own (with `encounters.sign`), or any doctor's with `practitioners.manage`; otherwise 403 NOT_PROFILE_OWNER.";
const NOT_FOUND_NOTE = "NOT_FOUND (also for another clinic's profile).";

/**
 * A practitioner's prescription template (plans/04-prescriptions §5.2,
 * sub-phase 5.5b). The route asks for `directory.read` (every role has it);
 * the service decides whose template the caller may use.
 */
@ApiTags('practitioners')
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({
  description: `NOT_PROFILE_OWNER: ${PRESCRIPTION_TEMPLATE_ACCESS_NOTE} Also FORBIDDEN, TENANT_NOT_SELECTED, TENANT_SUSPENDED, TENANT_DEACTIVATED or TENANT_ACCESS_DENIED.`,
})
@Controller({ path: 'practitioners', version: '1' })
export class PrescriptionTemplateController {
  constructor(private readonly templates: PrescriptionTemplateService) {}

  @Get(':profileId/prescription-template')
  @RequirePermissions(PERMISSIONS.DIRECTORY_READ)
  @ApiOperation({
    summary: "A doctor's prescription template",
    description: `What is printed around the items besides the required details. The defaults, with \`version: 0\`, until it is first saved. ${PRESCRIPTION_TEMPLATE_ACCESS_NOTE}`,
  })
  @ApiOkResponse({ type: PrescriptionTemplateEnvelope })
  @ApiNotFoundResponse({ description: NOT_FOUND_NOTE })
  async get(@Param() params: PractitionerProfileIdParams) {
    return {
      data: await this.templates.getPrescriptionTemplate(params.profileId),
    };
  }

  @Put(':profileId/prescription-template')
  @RequirePermissions(PERMISSIONS.DIRECTORY_READ)
  @ApiOperation({
    summary: "Save a doctor's prescription template",
    description: `The whole template with the \`version\` you read (\`0\` creates it). Prescriptions already issued keep what they were issued with. ${PRESCRIPTION_TEMPLATE_ACCESS_NOTE}`,
  })
  @ApiOkResponse({ type: PrescriptionTemplateEnvelope })
  @ApiNotFoundResponse({ description: NOT_FOUND_NOTE })
  @ApiConflictResponse({
    description:
      'VERSION_CONFLICT: saved by someone else since you read it (reload).',
  })
  async save(
    @Param() params: PractitionerProfileIdParams,
    @Body() dto: SavePrescriptionTemplateDto,
  ) {
    return {
      data: await this.templates.savePrescriptionTemplate({
        profileId: params.profileId,
        dto,
      }),
    };
  }
}
