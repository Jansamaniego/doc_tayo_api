import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { IdempotentRoute } from '../../common/decorators/idempotent-route.decorator.js';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import {
  UserThrottle,
  UserThrottleGuard,
} from '../../common/guards/user-throttle.guard.js';
import { PERMISSIONS } from '../access-control/catalog.js';
import {
  EncounterEnvelope,
  EncounterIdParams,
  toEncounterResponse,
} from './dto/encounter.dto.js';
import {
  EmailPrescriptionDto,
  OptionalPrescriptionShareLinkEnvelope,
  PrescriptionEmailQueuedEnvelope,
  PrescriptionPrintDocumentEnvelope,
  PrescriptionShareLinkEnvelope,
  RevokedPrescriptionShareLinkEnvelope,
  SavePrescriptionDto,
} from './dto/prescription.dto.js';
import { ENCOUNTER_NOT_FOUND_NOTE } from './encounters.controller.js';
import { EncounterPrescriptionService } from './prescriptions/encounter-prescription.service.js';
import { PrescriptionPrintService } from './prescriptions/prescription-print.service.js';
import { PrescriptionEmailService } from './prescriptions/sharing/prescription-email.service.js';
import { PrescriptionPdfService } from './prescriptions/sharing/prescription-pdf.service.js';
import { PrescriptionShareLinkService } from './prescriptions/sharing/prescription-share-link.service.js';

const PRESCRIPTION_WRITE_NOTE =
  'Only while a draft. Answers with the whole consultation; its `version` has moved on. The prescription is numbered and issued when the consultation is signed.';
const PRESCRIPTION_CONFLICT_NOTE =
  'RECORD_FINALIZED: the consultation is signed or voided; its prescription can no longer change.';

/** The prescription of a consultation (plans/04-prescriptions §5.3; sub-phases 5.5a and 5.5b; sharing, plans/04-prescription-sharing §6.1-6.3, 5.5d-1 to 5.5d-3). */
@ApiTags('encounters')
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({
  description:
    'FORBIDDEN, TENANT_NOT_SELECTED, TENANT_SUSPENDED, TENANT_DEACTIVATED or TENANT_ACCESS_DENIED',
})
@Controller({ path: 'encounters', version: '1' })
export class EncounterPrescriptionController {
  constructor(
    private readonly prescriptions: EncounterPrescriptionService,
    private readonly printing: PrescriptionPrintService,
    private readonly pdfs: PrescriptionPdfService,
    private readonly emails: PrescriptionEmailService,
    private readonly shareLinks: PrescriptionShareLinkService,
  ) {}

  @Get(':encounterId/prescription/print')
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_READ)
  @ApiOperation({
    summary: 'The prescription, ready to print',
    description:
      'Signed consultation: the issued prescription, exactly as it was issued (number, doctor, clinic and patient details, template lines). Draft: a preview from the current details, with no number and no signature (`isDraft`). Logged as a read of the medical record; if the log cannot be written the request fails.',
  })
  @ApiOkResponse({ type: PrescriptionPrintDocumentEnvelope })
  @ApiNotFoundResponse({
    description: `${ENCOUNTER_NOT_FOUND_NOTE} Also when the consultation has no prescription.`,
  })
  @ApiConflictResponse({
    description: 'CONFLICT: the consultation is voided.',
  })
  async print(@Param() params: EncounterIdParams) {
    return {
      data: await this.printing.getPrescriptionPrintDocument(
        params.encounterId,
      ),
    };
  }

  @Get(':encounterId/prescription/pdf')
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_READ)
  @ApiOperation({
    summary: 'The issued prescription as a PDF',
    description:
      "For the device's share sheet (Messenger, Viber, email and any other app) and for downloading. Only a signed consultation's prescription, exactly as it was issued, with the stored signature when it was issued with one. `Content-Disposition` names the file after the prescription number. Logged as a read of the medical record; if the log cannot be written the request fails and returns no PDF.",
  })
  @ApiProduces('application/pdf')
  @ApiOkResponse({
    description: 'The PDF.',
    content: {
      'application/pdf': { schema: { type: 'string', format: 'binary' } },
    },
  })
  @ApiNotFoundResponse({
    description: `${ENCOUNTER_NOT_FOUND_NOTE} Also when the consultation has no prescription.`,
  })
  @ApiConflictResponse({
    description:
      'PRESCRIPTION_NOT_ISSUED: the consultation is not signed yet (print the draft from `…/print` instead). CONFLICT: the consultation is voided.',
  })
  async downloadPdf(@Param() params: EncounterIdParams) {
    const { fileName, pdfBytes } = await this.pdfs.getPrescriptionPdf(
      params.encounterId,
    );
    return new StreamableFile(pdfBytes, {
      type: 'application/pdf',
      disposition: `attachment; filename="${fileName}"`,
      length: pdfBytes.length,
    });
  }

  @Post(':encounterId/prescription/email')
  @HttpCode(HttpStatus.ACCEPTED)
  @IdempotentRoute()
  @UseGuards(UserThrottleGuard)
  @UserThrottle({ limit: 20, windowMs: 60 * 60 * 1000 })
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_READ)
  @ApiOperation({
    summary: 'Email the issued prescription',
    description:
      "Queues an email with the PDF attached, to `to` or else the patient's email. Sent from the platform's address with the clinic's name shown; replies go to the clinic's email as issued, when there was one. The text names the clinic, the doctor, the date and the number, never a medicine. Only a signed consultation's prescription. Logged (whose address, by name only), in the same transaction as the queued email: if the log cannot be written nothing is sent. 20 emails per user every hour. Send an `Idempotency-Key` so a retry after a timeout does not send twice.",
  })
  @ApiAcceptedResponse({ type: PrescriptionEmailQueuedEnvelope })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: `to` is not an email address, or `message` is over 500 characters.',
  })
  @ApiNotFoundResponse({
    description: `${ENCOUNTER_NOT_FOUND_NOTE} Also when the consultation has no prescription.`,
  })
  @ApiConflictResponse({
    description:
      'PRESCRIPTION_NOT_ISSUED: the consultation is not signed yet. CONFLICT: the consultation is voided. IDEMPOTENCY_KEY_IN_USE: the first request with this key is still running.',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'PATIENT_EMAIL_MISSING: no `to` and the patient has no email. IDEMPOTENCY_KEY_REUSED: this key was already used with a different request.',
  })
  @ApiTooManyRequestsResponse({ description: 'RATE_LIMITED (Retry-After).' })
  async email(
    @Param() params: EncounterIdParams,
    @Body() dto: EmailPrescriptionDto,
  ) {
    return {
      data: await this.emails.emailPrescription({
        encounterId: params.encounterId,
        dto,
      }),
    };
  }

  @Post(':encounterId/prescription/share-link')
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_READ)
  @ApiOperation({
    summary: 'Create (or get) the share link',
    description:
      "A link that opens the issued prescription without signing in, for 30 days: share it as text in any app, or let a pharmacy scan the QR it adds to the PDF and the print document. Answers the active link when there is one, so it is safe to call again. Only a signed consultation's prescription. The URL is never stored; the creation is logged.",
  })
  @ApiCreatedResponse({ type: PrescriptionShareLinkEnvelope })
  @ApiNotFoundResponse({
    description: `${ENCOUNTER_NOT_FOUND_NOTE} Also when the consultation has no prescription.`,
  })
  @ApiConflictResponse({
    description:
      'PRESCRIPTION_NOT_ISSUED: the consultation is not signed yet. CONFLICT: the consultation is voided.',
  })
  async createShareLink(@Param() params: EncounterIdParams) {
    return {
      data: await this.shareLinks.createShareLink(params.encounterId),
    };
  }

  @Get(':encounterId/prescription/share-link')
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_READ)
  @ApiOperation({
    summary: 'The active share link',
    description: '`null` when there is none: never made, revoked or expired.',
  })
  @ApiOkResponse({ type: OptionalPrescriptionShareLinkEnvelope })
  @ApiNotFoundResponse({
    description: `${ENCOUNTER_NOT_FOUND_NOTE} Also when the consultation has no prescription.`,
  })
  @ApiConflictResponse({
    description:
      'PRESCRIPTION_NOT_ISSUED: the consultation is not signed yet. CONFLICT: the consultation is voided.',
  })
  async getShareLink(@Param() params: EncounterIdParams) {
    return {
      data: await this.shareLinks.getShareLink(params.encounterId),
    };
  }

  @Delete(':encounterId/prescription/share-link')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_READ)
  @ApiOperation({
    summary: 'Revoke the share link',
    description:
      'The link stops opening at once, and the QR leaves the PDF and the print document. A new link (a new URL) can be made afterwards. Logged.',
  })
  @ApiOkResponse({ type: RevokedPrescriptionShareLinkEnvelope })
  @ApiNotFoundResponse({
    description: `${ENCOUNTER_NOT_FOUND_NOTE} Also when there is no active link.`,
  })
  @ApiConflictResponse({
    description:
      'PRESCRIPTION_NOT_ISSUED: the consultation is not signed yet. CONFLICT: the consultation is voided.',
  })
  async revokeShareLink(@Param() params: EncounterIdParams) {
    await this.shareLinks.revokeShareLink(params.encounterId);
    return { data: null };
  }

  @Put(':encounterId/prescription')
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_DOCUMENT)
  @ApiOperation({
    summary: 'Save the prescription',
    description: `The whole list (1-30 items, generic name and directions required) and the notes; replaces what was saved before. ${PRESCRIPTION_WRITE_NOTE}`,
  })
  @ApiOkResponse({ type: EncounterEnvelope })
  @ApiNotFoundResponse({ description: ENCOUNTER_NOT_FOUND_NOTE })
  @ApiConflictResponse({ description: PRESCRIPTION_CONFLICT_NOTE })
  async save(
    @Param() params: EncounterIdParams,
    @Body() dto: SavePrescriptionDto,
  ) {
    return {
      data: toEncounterResponse(
        await this.prescriptions.savePrescription({
          encounterId: params.encounterId,
          dto,
        }),
      ),
    };
  }

  @Delete(':encounterId/prescription')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_DOCUMENT)
  @ApiOperation({
    summary: 'Remove the prescription',
    description: PRESCRIPTION_WRITE_NOTE,
  })
  @ApiOkResponse({ type: EncounterEnvelope })
  @ApiNotFoundResponse({
    description: `${ENCOUNTER_NOT_FOUND_NOTE} Also when the consultation has no prescription.`,
  })
  @ApiConflictResponse({ description: PRESCRIPTION_CONFLICT_NOTE })
  async remove(@Param() params: EncounterIdParams) {
    return {
      data: toEncounterResponse(
        await this.prescriptions.removePrescription(params.encounterId),
      ),
    };
  }
}
