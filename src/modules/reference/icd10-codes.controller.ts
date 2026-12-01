import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import { PERMISSIONS } from '../access-control/catalog.js';
import {
  Icd10CodeListEnvelope,
  SearchIcd10CodesQuery,
} from './dto/icd10-code.dto.js';
import { Icd10CodeSearchService } from './icd10/icd10-code-search.service.js';

/** The ICD-10 code lookup (plans/04-core-clinic-apis §6.7, D8; ADR-0019). */
@ApiTags('reference')
@Controller({ path: 'icd10-codes', version: '1' })
export class Icd10CodesController {
  constructor(private readonly icd10CodeSearch: Icd10CodeSearchService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.REFERENCE_READ)
  @ApiOperation({
    summary: 'Search ICD-10 codes',
    description:
      'The ICD-10-CM list (the US clinical modification of ICD-10), for the diagnosis box. Up to 20 matches; an empty list when nothing matches or no list is loaded.',
  })
  @ApiOkResponse({ type: Icd10CodeListEnvelope })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: REQUIRED, TOO_SHORT (under 2 characters) or TOO_LONG (over 100) on q.',
  })
  @ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
  @ApiForbiddenResponse({
    description:
      'FORBIDDEN, TENANT_NOT_SELECTED, TENANT_SUSPENDED, TENANT_DEACTIVATED or TENANT_ACCESS_DENIED.',
  })
  async searchIcd10Codes(@Query() query: SearchIcd10CodesQuery) {
    return { data: await this.icd10CodeSearch.searchIcd10Codes(query.q) };
  }
}
