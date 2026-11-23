import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { TenantsModule } from '../tenants/tenants.module.js';
import { AdminTenantsController } from './admin-tenants.controller.js';
import { AdminTenantsService } from './admin-tenants.service.js';
import { AdminUsersController } from './admin-users.controller.js';
import { AdminUsersService } from './admin-users.service.js';

/** Platform operator API (`/api/v1/admin/*`, `@PlatformAdmin()`). No clinic data. */
@Module({
  imports: [AuditModule, AuthModule, TenantsModule],
  controllers: [AdminTenantsController, AdminUsersController],
  providers: [AdminTenantsService, AdminUsersService],
})
export class AdminModule {}
