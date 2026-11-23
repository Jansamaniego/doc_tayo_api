import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Query,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { PlatformAdmin } from '../../common/decorators/platform-admin.decorator.js';
import { AdminUsersService } from './admin-users.service.js';
import {
  AdminUserEnvelope,
  AdminUserListEnvelope,
  ListUsersQuery,
  UserIdParams,
  UserStatusDto,
} from './dto/admin.dto.js';

@ApiTags('admin')
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: not a platform admin.' })
@PlatformAdmin()
@Controller({ path: 'admin/users', version: '1' })
export class AdminUsersController {
  constructor(private readonly users: AdminUsersService) {}

  @Get()
  @ApiOkResponse({ type: AdminUserListEnvelope })
  list(@Query() query: ListUsersQuery) {
    return this.users.listUsers(query);
  }

  @Get(':userId')
  @ApiOkResponse({ type: AdminUserEnvelope })
  @ApiNotFoundResponse({ description: 'NOT_FOUND' })
  async get(@Param() params: UserIdParams) {
    return { data: await this.users.getUser(params.userId) };
  }

  @Patch(':userId/status')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'Deactivated (every session ends, sign-in refused) or reactivated.',
  })
  @ApiNotFoundResponse({ description: 'NOT_FOUND' })
  @ApiForbiddenResponse({
    description: 'FORBIDDEN, or SELF_ACTION_FORBIDDEN (your own account).',
  })
  @ApiConflictResponse({
    description:
      'CONFLICT: already in that status, or a pending account (it activates through its own link).',
  })
  async changeStatus(
    @Param() params: UserIdParams,
    @Body() dto: UserStatusDto,
  ): Promise<void> {
    await this.users.changeUserStatus(params.userId, dto);
  }
}
