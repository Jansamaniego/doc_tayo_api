import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AppointmentsController } from './appointments.controller.js';
import { AppointmentBookingService } from './booking/appointment-booking.service.js';
import { AppointmentReschedulingService } from './booking/appointment-rescheduling.service.js';
import { AppointmentCompletionService } from './lifecycle/appointment-completion.service.js';
import { AppointmentTransitionsService } from './lifecycle/appointment-transitions.service.js';
import { PatientAppointmentsController } from './patient-appointments.controller.js';
import { AppointmentQueriesService } from './queries/appointment-queries.service.js';

@Module({
  imports: [AuditModule],
  controllers: [AppointmentsController, PatientAppointmentsController],
  providers: [
    AppointmentBookingService,
    AppointmentReschedulingService,
    AppointmentTransitionsService,
    AppointmentQueriesService,
    AppointmentCompletionService,
  ],
  exports: [AppointmentCompletionService],
})
export class AppointmentsModule {}
