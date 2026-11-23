import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import { Clock } from '../../common/security/clock.js';
import { PERMISSIONS } from '../access-control/catalog.js';
import {
  CreateInvitationDto,
  InvitationEnvelope,
  InvitationIdParams,
  InvitationListEnvelope,
  ListInvitationsQuery,
  toInvitationListItem,
  toInvitationResponse,
} from './dto/invitation.dto.js';
import { InvitationsService } from './invitations/invitations.service.js';

@ApiTags('invitations')
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({
  description:
    'FORBIDDEN, TENANT_NOT_SELECTED, TENANT_SUSPENDED, TENANT_DEACTIVATED or TENANT_ACCESS_DENIED',
})
@Controller({ path: 'invitations', version: '1' })
export class InvitationsController {
  constructor(
    private readonly invitations: InvitationsService,
    private readonly clock: Clock,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.MEMBERS_READ)
  @ApiOkResponse({ type: InvitationListEnvelope })
  async list(@Query() query: ListInvitationsQuery) {
    const now = this.clock.now();
    const { invitationRows, meta } =
      await this.invitations.listInvitations(query);
    return {
      data: invitationRows.map((invitationRow) =>
        toInvitationListItem(invitationRow, now),
      ),
      meta,
    };
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(PERMISSIONS.MEMBERS_INVITE)
  @ApiCreatedResponse({ type: InvitationEnvelope })
  @ApiNotFoundResponse({
    description: "NOT_FOUND (also for another clinic's role).",
  })
  @ApiConflictResponse({
    description:
      'CONFLICT (already a member) or CONFLICT_UNIQUE (an open invitation exists: resend it).',
  })
  @ApiUnprocessableEntityResponse({
    description: 'ROLE_NOT_ASSIGNABLE (owner).',
  })
  async create(@Body() dto: CreateInvitationDto) {
    const createdInvitation = await this.invitations.createInvitation(dto);
    return { data: toInvitationResponse(createdInvitation, this.clock.now()) };
  }

  @Post(':invitationId/resend')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.MEMBERS_INVITE)
  @ApiOkResponse({ type: InvitationEnvelope })
  @ApiNotFoundResponse({
    description: "NOT_FOUND (also for another clinic's invitation).",
  })
  @ApiConflictResponse({
    description: 'CONFLICT: already accepted or revoked.',
  })
  async resend(@Param() params: InvitationIdParams) {
    const resentInvitation = await this.invitations.resendInvitation(
      params.invitationId,
    );
    return { data: toInvitationResponse(resentInvitation, this.clock.now()) };
  }

  @Post(':invitationId/revoke')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(PERMISSIONS.MEMBERS_INVITE)
  @ApiNoContentResponse({
    description: 'Revoked: the emailed link no longer works.',
  })
  @ApiNotFoundResponse({
    description: "NOT_FOUND (also for another clinic's invitation).",
  })
  @ApiConflictResponse({
    description: 'CONFLICT: already accepted or revoked.',
  })
  async revoke(@Param() params: InvitationIdParams): Promise<void> {
    await this.invitations.revokeInvitation(params.invitationId);
  }
}
