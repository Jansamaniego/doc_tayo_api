import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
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
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import { PERMISSIONS } from '../access-control/catalog.js';
import { MemberAdminService } from './administration/member-admin.service.js';
import { MemberQueryService } from './administration/member-query.service.js';
import {
  ListMembersQuery,
  MemberEnvelope,
  MemberListEnvelope,
  MembershipIdParams,
  UpdateMemberDto,
} from './dto/member.dto.js';

const NOT_FOUND = "NOT_FOUND (also for another clinic's member or role).";
const CHANGE_FORBIDDEN =
  'FORBIDDEN, OWNER_REQUIRED (owner role or an owner), SELF_ACTION_FORBIDDEN (your own membership), or a TENANT_* code';
const CHANGE_CONFLICT =
  'CONFLICT (not allowed from the current status, or a concurrent change) or LAST_OWNER.';

@ApiTags('members')
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({
  description:
    'FORBIDDEN, TENANT_NOT_SELECTED, TENANT_SUSPENDED, TENANT_DEACTIVATED or TENANT_ACCESS_DENIED',
})
@Controller({ path: 'members', version: '1' })
export class MembersController {
  constructor(
    private readonly memberQueries: MemberQueryService,
    private readonly memberAdmin: MemberAdminService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.MEMBERS_READ)
  @ApiOkResponse({ type: MemberListEnvelope })
  list(@Query() query: ListMembersQuery) {
    return this.memberQueries.listMembers(query);
  }

  @Get(':membershipId')
  @RequirePermissions(PERMISSIONS.MEMBERS_READ)
  @ApiOkResponse({ type: MemberEnvelope })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  async get(@Param() params: MembershipIdParams) {
    return { data: await this.memberQueries.getMember(params.membershipId) };
  }

  @Patch(':membershipId')
  @RequirePermissions(PERMISSIONS.MEMBERS_MANAGE)
  @ApiOkResponse({ type: MemberEnvelope })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  @ApiForbiddenResponse({ description: CHANGE_FORBIDDEN })
  @ApiConflictResponse({ description: CHANGE_CONFLICT })
  async update(
    @Param() params: MembershipIdParams,
    @Body() dto: UpdateMemberDto,
  ) {
    return {
      data: await this.memberAdmin.updateMember(params.membershipId, dto),
    };
  }

  @Post(':membershipId/suspend')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(PERMISSIONS.MEMBERS_MANAGE)
  @ApiNoContentResponse({
    description:
      'Suspended: the member loses access to this clinic on their next request.',
  })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  @ApiForbiddenResponse({ description: CHANGE_FORBIDDEN })
  @ApiConflictResponse({ description: CHANGE_CONFLICT })
  async suspend(@Param() params: MembershipIdParams): Promise<void> {
    await this.memberAdmin.changeMemberStatus(params.membershipId, 'suspend');
  }

  @Post(':membershipId/reactivate')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(PERMISSIONS.MEMBERS_MANAGE)
  @ApiNoContentResponse({ description: 'Active again.' })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  @ApiForbiddenResponse({ description: CHANGE_FORBIDDEN })
  @ApiConflictResponse({ description: CHANGE_CONFLICT })
  async reactivate(@Param() params: MembershipIdParams): Promise<void> {
    await this.memberAdmin.changeMemberStatus(
      params.membershipId,
      'reactivate',
    );
  }

  @Post(':membershipId/remove')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(PERMISSIONS.MEMBERS_MANAGE)
  @ApiNoContentResponse({
    description:
      'Removed (the row is kept for history). Coming back is by a new invitation.',
  })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  @ApiForbiddenResponse({ description: CHANGE_FORBIDDEN })
  @ApiConflictResponse({ description: CHANGE_CONFLICT })
  async remove(@Param() params: MembershipIdParams): Promise<void> {
    await this.memberAdmin.changeMemberStatus(params.membershipId, 'remove');
  }
}
