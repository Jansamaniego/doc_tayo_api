import { Controller, Get } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import { PERMISSIONS } from './catalog.js';
import { PermissionListEnvelope, RoleListEnvelope } from './dto/role.dto.js';
import { RolesService } from './roles.service.js';

@ApiTags('roles')
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({
  description:
    'FORBIDDEN, TENANT_NOT_SELECTED, TENANT_SUSPENDED, TENANT_DEACTIVATED or TENANT_ACCESS_DENIED',
})
@Controller({ version: '1' })
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get('roles')
  @RequirePermissions(PERMISSIONS.MEMBERS_READ)
  @ApiOkResponse({ type: RoleListEnvelope })
  async list() {
    return { data: await this.roles.listRoles() };
  }

  @Get('permissions')
  @RequirePermissions(PERMISSIONS.MEMBERS_READ)
  @ApiOkResponse({ type: PermissionListEnvelope })
  permissions() {
    return { data: this.roles.listPermissions() };
  }
}
