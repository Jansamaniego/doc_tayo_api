import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import { PERMISSIONS } from '../access-control/catalog.js';
import { PractitionerProfileIdParams } from '../practitioners/dto/practitioner.dto.js';
import { PRESCRIPTION_TEMPLATE_ACCESS_NOTE } from '../practitioners/prescription-template.controller.js';
import {
  PrescriptionPrintDocumentEnvelope,
  PrescriptionTemplatePreviewQuery,
} from './dto/prescription.dto.js';
import { PrescriptionPrintService } from './prescriptions/prescription-print.service.js';

/**
 * The template preview (plans/04-prescriptions §5.2). Under `/practitioners`
 * beside the template, but here because it is laid out by the prescription
 * print builder. The route asks for `directory.read`; the service decides
 * whose template the caller may preview.
 */
@ApiTags('practitioners')
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({
  description: `NOT_PROFILE_OWNER: ${PRESCRIPTION_TEMPLATE_ACCESS_NOTE} Also FORBIDDEN, TENANT_NOT_SELECTED, TENANT_SUSPENDED, TENANT_DEACTIVATED or TENANT_ACCESS_DENIED.`,
})
@Controller({ path: 'practitioners', version: '1' })
export class PrescriptionTemplatePreviewController {
  constructor(private readonly printing: PrescriptionPrintService) {}

  @Get(':profileId/prescription-template/preview')
  @RequirePermissions(PERMISSIONS.DIRECTORY_READ)
  @ApiOperation({
    summary: "Preview a doctor's prescription at a branch",
    description: `A specimen (\`isSpecimen\`) with the current template, the branch's address and phone, and an invented patient and items; never a signature. Not logged: it holds no patient data. ${PRESCRIPTION_TEMPLATE_ACCESS_NOTE}`,
  })
  @ApiOkResponse({ type: PrescriptionPrintDocumentEnvelope })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: the profile or the branch (also another clinic's).",
  })
  async preview(
    @Param() params: PractitionerProfileIdParams,
    @Query() query: PrescriptionTemplatePreviewQuery,
  ) {
    return {
      data: await this.printing.previewPrescriptionTemplate({
        profileId: params.profileId,
        branchId: query.branchId,
      }),
    };
  }
}
