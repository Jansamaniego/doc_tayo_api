import { Module } from '@nestjs/common';
import { EncountersModule } from '../encounters/encounters.module.js';
import { PublicPrescriptionsController } from './public-prescriptions.controller.js';
import { ShareLinkResolverService } from './share-link-resolver.service.js';

/** Prescriptions opened from a share link, without signing in (plans/04-prescription-sharing §6.3, 5.5d-3). */
@Module({
  imports: [EncountersModule],
  controllers: [PublicPrescriptionsController],
  providers: [ShareLinkResolverService],
})
export class PublicPrescriptionsModule {}
