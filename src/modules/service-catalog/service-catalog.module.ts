import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { ServicesController } from './services.controller.js';
import { ServiceCatalogService } from './services.service.js';

@Module({
  imports: [AuditModule],
  controllers: [ServicesController],
  providers: [ServiceCatalogService],
  // Exported so the development seed creates its sample services through the real code.
  exports: [ServiceCatalogService],
})
export class ServiceCatalogModule {}
