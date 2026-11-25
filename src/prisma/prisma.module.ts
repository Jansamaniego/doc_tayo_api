import { Global, Module } from '@nestjs/common';
import { PatientNameSearch } from './patient-name-search.js';
import { PrismaService } from './prisma.service.js';
import { TenantPrismaService } from './tenant-prisma.service.js';

@Global()
@Module({
  providers: [PrismaService, TenantPrismaService, PatientNameSearch],
  exports: [PrismaService, TenantPrismaService, PatientNameSearch],
})
export class PrismaModule {}
