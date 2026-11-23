import { Module } from '@nestjs/common';
import { RolesController } from './roles.controller.js';
import { RolesService } from './roles.service.js';

/** Read-only roles and permissions endpoints; the catalog is `catalog.ts`. */
@Module({
  controllers: [RolesController],
  providers: [RolesService],
})
export class AccessControlModule {}
