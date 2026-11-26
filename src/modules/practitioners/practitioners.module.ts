import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { DirectoryController } from './directory.controller.js';
import { DirectoryService } from './directory/directory.service.js';
import { PractitionersController } from './practitioners.controller.js';
import { PractitionerProfilesService } from './profiles/practitioner-profiles.service.js';
import { PractitionerSchedulesService } from './schedules/practitioner-schedules.service.js';

@Module({
  imports: [AuditModule],
  controllers: [PractitionersController, DirectoryController],
  providers: [
    PractitionerProfilesService,
    PractitionerSchedulesService,
    DirectoryService,
  ],
  // Exported so the development seed creates its sample practitioners through the real code.
  exports: [PractitionerProfilesService, PractitionerSchedulesService],
})
export class PractitionersModule {}
