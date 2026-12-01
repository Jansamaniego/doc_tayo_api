import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { DirectoryController } from './directory.controller.js';
import { DirectoryService } from './directory/directory.service.js';
import { PractitionerSignatureController } from './practitioner-signature.controller.js';
import { PractitionersController } from './practitioners.controller.js';
import { PrescriberDetailsService } from './prescriber/prescriber-details.service.js';
import { PrescriptionTemplateController } from './prescription-template.controller.js';
import { PrescriptionTemplateService } from './prescription-templates/prescription-template.service.js';
import { PractitionerProfilesService } from './profiles/practitioner-profiles.service.js';
import { PractitionerSchedulesService } from './schedules/practitioner-schedules.service.js';
import { PractitionerSignatureService } from './signatures/practitioner-signature.service.js';

@Module({
  // AuthModule: the password check before a signature is stored.
  imports: [AuditModule, AuthModule],
  controllers: [
    PractitionersController,
    DirectoryController,
    PrescriptionTemplateController,
    PractitionerSignatureController,
  ],
  providers: [
    PractitionerProfilesService,
    PractitionerSchedulesService,
    DirectoryService,
    PrescriberDetailsService,
    PrescriptionTemplateService,
    PractitionerSignatureService,
  ],
  exports: [
    // The development seed creates its sample practitioners through the real code.
    PractitionerProfilesService,
    PractitionerSchedulesService,
    PrescriptionTemplateService,
    PractitionerSignatureService,
    // The encounters module reads prescriber details only through this (plans/04-prescriptions §11).
    PrescriberDetailsService,
  ],
})
export class PractitionersModule {}
