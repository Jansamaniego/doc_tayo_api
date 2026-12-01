import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Put,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import { UserThrottleGuard } from '../../common/guards/user-throttle.guard.js';
import { PERMISSIONS } from '../access-control/catalog.js';
import { PractitionerProfileIdParams } from './dto/practitioner.dto.js';
import {
  RemovedSignatureEnvelope,
  ReplaceSignatureDto,
  SignatureEnvelope,
} from './dto/signature.dto.js';
import { PractitionerSignatureService } from './signatures/practitioner-signature.service.js';

const OWN_PROFILE_NOTE =
  "Only the doctor's own profile; anyone else, managers included, gets 403 NOT_PROFILE_OWNER.";
const NOT_FOUND_NOTE = "NOT_FOUND (also for another clinic's profile).";
const FORBIDDEN_NOTE =
  'NOT_PROFILE_OWNER, FORBIDDEN, TENANT_NOT_SELECTED, TENANT_SUSPENDED, TENANT_DEACTIVATED or TENANT_ACCESS_DENIED.';

/**
 * A doctor's stored signature (plans/04-prescriptions §5.1, sub-phase 5.5c;
 * ADR-0018), placed on the prescriptions they sign.
 */
@ApiTags('practitioners')
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: FORBIDDEN_NOTE })
@Controller({ path: 'practitioners', version: '1' })
export class PractitionerSignatureController {
  constructor(private readonly signatures: PractitionerSignatureService) {}

  @Get(':profileId/signature')
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_SIGN)
  @ApiOperation({
    summary: 'My stored signature',
    description: `The signature in use, inline, or \`null\`. ${OWN_PROFILE_NOTE}`,
  })
  @ApiOkResponse({ type: SignatureEnvelope })
  @ApiNotFoundResponse({ description: NOT_FOUND_NOTE })
  async get(@Param() params: PractitionerProfileIdParams) {
    return {
      data: await this.signatures.getOwnSignature(params.profileId),
    };
  }

  @Put(':profileId/signature')
  @UseGuards(UserThrottleGuard)
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_SIGN)
  @ApiOperation({
    summary: 'Store or replace my signature',
    description: `A PNG of the handwritten signature, with the doctor's password again. It replaces the one in use; prescriptions already issued keep the signature they were issued with. ${OWN_PROFILE_NOTE} Five attempts per user every 15 minutes.`,
  })
  @ApiOkResponse({ type: SignatureEnvelope })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: PASSWORD_INCORRECT on currentPassword; INVALID_FORMAT (not a PNG), TOO_LONG (over 200 KB) or OUT_OF_RANGE (size) on imageBase64.',
  })
  @ApiNotFoundResponse({ description: NOT_FOUND_NOTE })
  @ApiConflictResponse({
    description:
      'CONFLICT: another upload for this profile ran at the same time.',
  })
  @ApiUnprocessableEntityResponse({
    description: 'NOT_A_PRACTITIONER: the profile is inactive.',
  })
  @ApiTooManyRequestsResponse({ description: 'RATE_LIMITED (Retry-After).' })
  async replace(
    @Param() params: PractitionerProfileIdParams,
    @Body() dto: ReplaceSignatureDto,
  ) {
    return {
      data: await this.signatures.replaceSignature({
        profileId: params.profileId,
        dto,
      }),
    };
  }

  @Delete(':profileId/signature')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.DIRECTORY_READ)
  @ApiOperation({
    summary: "Remove a doctor's signature",
    description:
      "The doctor's own (with `encounters.sign`), or any doctor's with `practitioners.manage` (a doctor leaves, a device is lost); otherwise 403 NOT_PROFILE_OWNER. Prescriptions already issued keep it. Until a new one is stored, signing a prescription whose template places the signature is refused (SIGNATURE_MISSING).",
  })
  @ApiOkResponse({ type: RemovedSignatureEnvelope })
  @ApiNotFoundResponse({
    description: `${NOT_FOUND_NOTE} Also when no signature is stored.`,
  })
  async remove(@Param() params: PractitionerProfileIdParams) {
    await this.signatures.removeSignature(params.profileId);
    return { data: null };
  }
}
