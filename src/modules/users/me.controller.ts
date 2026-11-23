import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { TenantNotRequired } from '../../common/decorators/tenant-not-required.decorator.js';
import { UserThrottleGuard } from '../../common/guards/user-throttle.guard.js';
import { AcceptedEnvelope } from '../auth/dto/auth-response.dto.js';
import { EmailChangeService } from '../auth/flows/email-change.service.js';
import { PasswordChangeService } from '../auth/flows/password-change.service.js';
import { MembershipListEnvelope } from '../tenancy/dto/membership.dto.js';
import {
  ChangeEmailDto,
  ChangePasswordDto,
  MeProfileEnvelope,
  SessionIdParams,
  SessionListEnvelope,
  UpdateProfileDto,
} from './dto/me.dto.js';
import { MeService } from './me.service.js';

@ApiTags('me')
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@TenantNotRequired()
@Controller({ path: 'me', version: '1' })
export class MeController {
  constructor(
    private readonly me: MeService,
    private readonly passwordChange: PasswordChangeService,
    private readonly emailChange: EmailChangeService,
  ) {}

  @Get()
  @ApiOkResponse({
    type: MeProfileEnvelope,
    description:
      'The profile, the active clinic and the permissions held there.',
  })
  async get() {
    return { data: await this.me.getProfile() };
  }

  @Patch()
  @ApiOkResponse({
    type: MeProfileEnvelope,
    description: 'The updated profile.',
  })
  async update(@Body() dto: UpdateProfileDto) {
    return { data: await this.me.updateProfile(dto) };
  }

  @Post('email')
  @HttpCode(202)
  @UseGuards(UserThrottleGuard)
  @ApiAcceptedResponse({
    type: AcceptedEnvelope,
    description:
      'Always 202 when the password is right: a link goes to the new address if it is free (no enumeration).',
  })
  @ApiBadRequestResponse({
    description: 'VALIDATION_FAILED (PASSWORD_INCORRECT on currentPassword)',
  })
  async changeEmail(@Body() dto: ChangeEmailDto) {
    await this.emailChange.request(dto);
    return { data: { accepted: true } };
  }

  @Post('password')
  @HttpCode(204)
  @UseGuards(UserThrottleGuard)
  @ApiNoContentResponse({
    description:
      'Password changed. Other sessions are revoked; this one stays signed in.',
  })
  async changePassword(@Body() dto: ChangePasswordDto): Promise<void> {
    await this.passwordChange.change(dto);
  }

  @Get('memberships')
  @ApiOkResponse({
    type: MembershipListEnvelope,
    description:
      'Every clinic the user belongs to (removed memberships excluded).',
  })
  async memberships() {
    return { data: await this.me.listMemberships() };
  }

  @Get('sessions')
  @ApiOkResponse({
    type: SessionListEnvelope,
    description: 'Active sessions; the current one is flagged.',
  })
  async sessions() {
    return { data: await this.me.listSessions() };
  }

  @Delete('sessions/:sessionId')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'The session is revoked.' })
  @ApiNotFoundResponse({
    description: "NOT_FOUND (also for someone else's session).",
  })
  async revokeSession(@Param() params: SessionIdParams): Promise<void> {
    await this.me.revokeSession(params.sessionId);
  }
}
