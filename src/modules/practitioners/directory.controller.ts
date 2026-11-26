import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import { PERMISSIONS } from '../access-control/catalog.js';
import { DirectoryService } from './directory/directory.service.js';
import {
  DirectoryListEnvelope,
  ListDirectoryQuery,
} from './dto/directory.dto.js';

@ApiTags('directory')
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({
  description:
    'FORBIDDEN, TENANT_NOT_SELECTED, TENANT_SUSPENDED, TENANT_DEACTIVATED or TENANT_ACCESS_DENIED',
})
@Controller({ path: 'directory', version: '1' })
export class DirectoryController {
  constructor(private readonly directory: DirectoryService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.DIRECTORY_READ)
  @ApiOperation({
    summary: 'Active staff, for pickers',
    description: 'By name. No e-mail addresses. Responses are never cached.',
  })
  @ApiOkResponse({ type: DirectoryListEnvelope })
  async list(@Query() query: ListDirectoryQuery) {
    const { entries, meta } = await this.directory.listDirectory(query);
    return { data: entries, meta };
  }
}
