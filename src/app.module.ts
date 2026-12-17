import { Module } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { AppConfigModule } from './config/app-config.module.js';
import { appConfig, observeConfig } from './config/configuration.js';
import { ClockModule } from './common/security/clock.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { BranchesModule } from './modules/branches/branches.module.js';
import { MaintenanceModule } from './modules/maintenance/maintenance.module.js';
import { AccessControlModule } from './modules/access-control/access-control.module.js';
import { AdminModule } from './modules/admin/admin.module.js';
import { AppointmentsModule } from './modules/appointments/appointments.module.js';
import { ClinicalSummaryModule } from './modules/clinical-summary/clinical-summary.module.js';
import { EncountersModule } from './modules/encounters/encounters.module.js';
import { PublicPrescriptionsModule } from './modules/public-prescriptions/public-prescriptions.module.js';
import { ApiIdempotencyModule } from './modules/idempotency/idempotency.module.js';
import { PractitionersModule } from './modules/practitioners/practitioners.module.js';
import { PatientsModule } from './modules/patients/patients.module.js';
import { ReferenceModule } from './modules/reference/reference.module.js';
import { ServiceCatalogModule } from './modules/service-catalog/service-catalog.module.js';
import { MembersModule } from './modules/members/members.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { TenantsModule } from './modules/tenants/tenants.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { TenancyModule } from './modules/tenancy/tenancy.module.js';
import { buildObserveOptions, ObserveModule } from './observability/observe.js';

@Module({
  imports: [
    AppConfigModule,
    ClockModule,
    PrismaModule,
    TenancyModule,
    ApiIdempotencyModule,
    AuditModule,
    TenantsModule,
    BranchesModule,
    PatientsModule,
    PractitionersModule,
    ServiceCatalogModule,
    AppointmentsModule,
    EncountersModule,
    PublicPrescriptionsModule,
    ClinicalSummaryModule,
    ReferenceModule,
    UsersModule,
    MembersModule,
    AccessControlModule,
    AdminModule,
    MaintenanceModule,
    HealthModule,
    ObserveModule.forRootAsync({
      inject: [observeConfig.KEY, appConfig.KEY],
      useFactory: (
        observe: ConfigType<typeof observeConfig>,
        app: ConfigType<typeof appConfig>,
      ) => buildObserveOptions(observe, app.env),
    }),
  ],
})
export class AppModule {}
