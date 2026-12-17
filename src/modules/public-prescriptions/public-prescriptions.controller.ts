import { Controller, Get, Header, Param, StreamableFile } from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProduces,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/public.decorator.js';
import { RequestContext } from '../../context/request-context.js';
import { SharedPrescriptionEnvelope } from '../encounters/dto/prescription.dto.js';
import { SharedPrescriptionService } from '../encounters/prescriptions/sharing/shared-prescription.service.js';
import { ShareLinkResolverService } from './share-link-resolver.service.js';

/** Per IP, on top of the global limit (plans/04-prescription-sharing S11). */
const THIRTY_PER_MINUTE = { limit: 30, ttl: 60_000 };
const NOT_FOUND_NOTE =
  'NOT_FOUND, the same answer for an unknown, malformed, expired or revoked link, a voided consultation and a clinic that is not active.';
const TOKEN_PARAM = {
  name: 'token',
  description: 'The token at the end of the link (`/rx/{token}`).',
};

/**
 * A prescription shared by link (plans/04-prescription-sharing §6.3): the token
 * is the credential, so these routes are public. Never cached or indexed; the
 * access log masks the token and Observe does not trace these paths.
 */
@ApiTags('public')
@Controller({ path: 'public/prescriptions', version: '1' })
@Throttle({ default: THIRTY_PER_MINUTE })
export class PublicPrescriptionsController {
  constructor(
    private readonly resolver: ShareLinkResolverService,
    private readonly sharedPrescriptions: SharedPrescriptionService,
    private readonly context: RequestContext,
  ) {}

  @Public()
  @Get(':token')
  @Header('X-Robots-Tag', 'noindex')
  @ApiOperation({
    summary: 'Open a shared prescription',
    description:
      'Without signing in: the prescription exactly as issued, with `status: valid` and when the link expires, for the web app\'s "verified by the clinic" page. Each open is logged without the IP address. 30 requests per minute per address.',
  })
  @ApiParam(TOKEN_PARAM)
  @ApiOkResponse({ type: SharedPrescriptionEnvelope })
  @ApiNotFoundResponse({ description: NOT_FOUND_NOTE })
  @ApiTooManyRequestsResponse({ description: 'RATE_LIMITED (Retry-After).' })
  async open(@Param('token') token: string) {
    const openLink = await this.resolver.resolveShareLink(token);
    return {
      data: await this.runInLinkClinic(openLink.tenantId, () =>
        this.sharedPrescriptions.openSharedPrescription(openLink),
      ),
    };
  }

  @Public()
  @Get(':token/pdf')
  @Header('X-Robots-Tag', 'noindex')
  @ApiOperation({
    summary: 'Download a shared prescription as a PDF',
    description:
      'Without signing in: the PDF of the issued prescription, with the verification QR. Logged as a download, without the IP address.',
  })
  @ApiParam(TOKEN_PARAM)
  @ApiProduces('application/pdf')
  @ApiOkResponse({
    description: 'The PDF.',
    content: {
      'application/pdf': { schema: { type: 'string', format: 'binary' } },
    },
  })
  @ApiNotFoundResponse({ description: NOT_FOUND_NOTE })
  @ApiTooManyRequestsResponse({ description: 'RATE_LIMITED (Retry-After).' })
  async downloadPdf(@Param('token') token: string) {
    const openLink = await this.resolver.resolveShareLink(token);
    const { fileName, pdfBytes } = await this.runInLinkClinic(
      openLink.tenantId,
      () => this.sharedPrescriptions.getSharedPrescriptionPdf(openLink),
    );
    return new StreamableFile(pdfBytes, {
      type: 'application/pdf',
      disposition: `attachment; filename="${fileName}"`,
      length: pdfBytes.length,
    });
  }

  /**
   * Runs in the link's clinic with no user. A fresh context on purpose: it
   * carries the request id but not the IP, which is never stored (S12).
   */
  private runInLinkClinic<T>(tenantId: string, work: () => Promise<T>) {
    return RequestContext.run(
      { requestId: this.context.requestId, tenantId },
      work,
    );
  }
}
