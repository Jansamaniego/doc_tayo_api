import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { MailModule } from '../mail/mail.module.js';
import { TenantsModule } from '../tenants/tenants.module.js';
import { MemberAdminService } from './administration/member-admin.service.js';
import { MemberQueryService } from './administration/member-query.service.js';
import { InvitationsController } from './invitations.controller.js';
import { InvitationsService } from './invitations/invitations.service.js';
import { MembersController } from './members.controller.js';

@Module({
  // AuthModule: SessionService (clearing a suspended member's active clinic).
  imports: [AuditModule, AuthModule, MailModule, TenantsModule],
  controllers: [MembersController, InvitationsController],
  providers: [InvitationsService, MemberQueryService, MemberAdminService],
})
export class MembersModule {}
