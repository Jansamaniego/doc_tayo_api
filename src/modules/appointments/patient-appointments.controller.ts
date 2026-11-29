import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import { PERMISSIONS } from '../access-control/catalog.js';
import { PatientIdParams } from '../patients/dto/patient.dto.js';
import {
  AppointmentListEnvelope,
  ListPatientAppointmentsQuery,
  toAppointmentResponse,
} from './dto/appointment.dto.js';
import { AppointmentQueriesService } from './queries/appointment-queries.service.js';

@ApiTags('appointments')
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({
  description:
    'FORBIDDEN, TENANT_NOT_SELECTED, TENANT_SUSPENDED, TENANT_DEACTIVATED or TENANT_ACCESS_DENIED',
})
@Controller({ path: 'patients', version: '1' })
export class PatientAppointmentsController {
  constructor(private readonly queries: AppointmentQueriesService) {}

  @Get(':patientId/appointments')
  @RequirePermissions(PERMISSIONS.APPOINTMENTS_READ)
  @ApiOperation({
    summary: "A patient's past and upcoming appointments",
    description:
      'Every branch, newest start first. Also for an archived patient.',
  })
  @ApiOkResponse({ type: AppointmentListEnvelope })
  @ApiNotFoundResponse({
    description: "NOT_FOUND (also for another clinic's patient).",
  })
  async list(
    @Param() params: PatientIdParams,
    @Query() query: ListPatientAppointmentsQuery,
  ) {
    const { appointments, meta } = await this.queries.listPatientAppointments({
      patientId: params.patientId,
      query,
    });
    return { data: appointments.map(toAppointmentResponse), meta };
  }
}
