import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import {
  authConfig,
  prescriptionSharingConfig,
} from '../../../../config/configuration.js';
import {
  createShareLinkToken,
  readShareLinkToken,
} from './share-link-token.js';

/** Builds and reads share-link URLs with the server's link secret (S8). */
@Injectable()
export class ShareLinkUrlService {
  constructor(
    @Inject(prescriptionSharingConfig.KEY)
    private readonly sharing: ConfigType<typeof prescriptionSharingConfig>,
    @Inject(authConfig.KEY)
    private readonly auth: ConfigType<typeof authConfig>,
  ) {}

  /** `{APP_PUBLIC_URL}/rx/{token}`: the web app's public page for the link. */
  buildShareLinkUrl(linkId: string): string {
    const token = createShareLinkToken({
      linkId,
      secret: this.sharing.linkSecret,
    });
    return `${this.auth.appPublicUrl}/rx/${token}`;
  }

  /** The link id in a URL token, or `null` when the token is not one of ours. */
  readLinkIdFromToken(token: string): string | null {
    return readShareLinkToken({ token, secret: this.sharing.linkSecret });
  }
}
