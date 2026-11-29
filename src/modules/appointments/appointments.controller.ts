import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { IdempotentRoute } from '../../common/decorators/idempotent-route.decorator.js';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import { PERMISSIONS } from '../access-control/catalog.js';
import { AppointmentBookingService } from './booking/appointment-booking.service.js';
import { AppointmentReschedulingService } from './booking/appointment-rescheduling.service.js';
import {
  AppointmentEnvelope,
  AppointmentIdParams,
  AppointmentListEnvelope,
  AppointmentVersionDto,
  BookAppointmentDto,
  CancelAppointmentDto,
  ListBranchAppointmentsQuery,
  RescheduleAppointmentDto,
  toAppointmentResponse,
} from './dto/appointment.dto.js';
import { AppointmentTransitionsService } from './lifecycle/appointment-transitions.service.js';
import { AppointmentQueriesService } from './queries/appointment-queries.service.js';

const NOT_FOUND_NOTE = "NOT_FOUND (also for another clinic's appointment).";
const TRANSITION_CONFLICT_NOTE =
  'VERSION_CONFLICT: someone saved first; reload and try again. CONFLICT: the appointment’s state does not allow this.';

@ApiTags('appointments')
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({
  description:
    'FORBIDDEN, TENANT_NOT_SELECTED, TENANT_SUSPENDED, TENANT_DEACTIVATED or TENANT_ACCESS_DENIED',
})
@Controller({ path: 'appointments', version: '1' })
export class AppointmentsController {
  constructor(
    private readonly booking: AppointmentBookingService,
    private readonly rescheduling: AppointmentReschedulingService,
    private readonly transitions: AppointmentTransitionsService,
    private readonly queries: AppointmentQueriesService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.APPOINTMENTS_READ)
  @ApiOperation({
    summary: "A branch's appointments for a day or a range of days",
    description:
      "Dates are days in the branch's time zone; an appointment belongs to the day it starts on. Ordered by start time. Responses are never cached.",
  })
  @ApiOkResponse({ type: AppointmentListEnvelope })
  @ApiNotFoundResponse({
    description: "NOT_FOUND: unknown or another clinic's branch.",
  })
  async list(@Query() query: ListBranchAppointmentsQuery) {
    const { appointments, meta } =
      await this.queries.listBranchAppointments(query);
    return { data: appointments.map(toAppointmentResponse), meta };
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @IdempotentRoute()
  @RequirePermissions(PERMISSIONS.APPOINTMENTS_MANAGE)
  @ApiOperation({
    summary: 'Book an appointment or register a walk-in',
    description:
      'A practitioner is never double-booked. Booking outside their working hours is allowed. Send an `Idempotency-Key` so a double tap does not book twice.',
  })
  @ApiCreatedResponse({ type: AppointmentEnvelope })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: unknown or another clinic's branch, patient, practitioner or service.",
  })
  @ApiConflictResponse({
    description:
      'APPOINTMENT_OVERLAP, PATIENT_ARCHIVED, or IDEMPOTENCY_KEY_IN_USE.',
  })
  @ApiUnprocessableEntityResponse({
    description: 'NOT_A_PRACTITIONER or IDEMPOTENCY_KEY_REUSED.',
  })
  async book(@Body() dto: BookAppointmentDto) {
    return {
      data: toAppointmentResponse(await this.booking.bookAppointment(dto)),
    };
  }

  @Get(':appointmentId')
  @RequirePermissions(PERMISSIONS.APPOINTMENTS_READ)
  @ApiOkResponse({ type: AppointmentEnvelope })
  @ApiNotFoundResponse({ description: NOT_FOUND_NOTE })
  async get(@Param() params: AppointmentIdParams) {
    return {
      data: toAppointmentResponse(
        await this.queries.getAppointment(params.appointmentId),
      ),
    };
  }

  @Patch(':appointmentId')
  @RequirePermissions(PERMISSIONS.APPOINTMENTS_MANAGE)
  @ApiOperation({
    summary: 'Move or edit a booked appointment',
    description:
      'Only while `scheduled`. The patient and branch cannot change: cancel and book again.',
  })
  @ApiOkResponse({ type: AppointmentEnvelope })
  @ApiNotFoundResponse({ description: NOT_FOUND_NOTE })
  @ApiConflictResponse({
    description: `APPOINTMENT_OVERLAP or PATIENT_ARCHIVED. ${TRANSITION_CONFLICT_NOTE}`,
  })
  @ApiUnprocessableEntityResponse({ description: 'NOT_A_PRACTITIONER.' })
  async reschedule(
    @Param() params: AppointmentIdParams,
    @Body() dto: RescheduleAppointmentDto,
  ) {
    return {
      data: toAppointmentResponse(
        await this.rescheduling.rescheduleAppointment({
          appointmentId: params.appointmentId,
          dto,
        }),
      ),
    };
  }

  @Post(':appointmentId/check-in')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.APPOINTMENTS_MANAGE)
  @ApiOperation({
    summary: 'The patient has arrived',
    description:
      "From `scheduled`, only on the appointment's own day in the branch's zone.",
  })
  @ApiOkResponse({ type: AppointmentEnvelope })
  @ApiNotFoundResponse({ description: NOT_FOUND_NOTE })
  @ApiConflictResponse({ description: TRANSITION_CONFLICT_NOTE })
  async checkIn(
    @Param() params: AppointmentIdParams,
    @Body() dto: AppointmentVersionDto,
  ) {
    return {
      data: toAppointmentResponse(
        await this.transitions.checkInAppointment({
          appointmentId: params.appointmentId,
          dto,
        }),
      ),
    };
  }

  @Post(':appointmentId/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.APPOINTMENTS_MANAGE)
  @ApiOperation({
    summary: 'Cancel an appointment and free its slot',
    description: 'From `scheduled` or `checked_in`. It cannot be undone.',
  })
  @ApiOkResponse({ type: AppointmentEnvelope })
  @ApiNotFoundResponse({ description: NOT_FOUND_NOTE })
  @ApiConflictResponse({ description: TRANSITION_CONFLICT_NOTE })
  async cancel(
    @Param() params: AppointmentIdParams,
    @Body() dto: CancelAppointmentDto,
  ) {
    return {
      data: toAppointmentResponse(
        await this.transitions.cancelAppointment({
          appointmentId: params.appointmentId,
          dto,
        }),
      ),
    };
  }

  @Post(':appointmentId/no-show')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.APPOINTMENTS_MANAGE)
  @ApiOperation({
    summary: 'The patient did not come',
    description: 'From `scheduled`, once the start time has passed.',
  })
  @ApiOkResponse({ type: AppointmentEnvelope })
  @ApiNotFoundResponse({ description: NOT_FOUND_NOTE })
  @ApiConflictResponse({ description: TRANSITION_CONFLICT_NOTE })
  async markNoShow(
    @Param() params: AppointmentIdParams,
    @Body() dto: AppointmentVersionDto,
  ) {
    return {
      data: toAppointmentResponse(
        await this.transitions.markAppointmentNoShow({
          appointmentId: params.appointmentId,
          dto,
        }),
      ),
    };
  }
}
