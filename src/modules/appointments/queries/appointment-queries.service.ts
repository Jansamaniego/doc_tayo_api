import { Injectable } from '@nestjs/common';
import { pageMeta } from '../../../common/dto/pagination.js';
import { DomainError } from '../../../common/errors/domain-error.js';
import { Clock } from '../../../common/security/clock.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { TenantPrismaService } from '../../../prisma/tenant-prisma.service.js';
import {
  APPOINTMENT_RELATIONS,
  type ListBranchAppointmentsQuery,
  type ListPatientAppointmentsQuery,
} from '../dto/appointment.dto.js';
import { getAppointmentRangeInterval } from './appointment-date-range.js';

/** Appointment reads. Tenant-scoped client only. */
@Injectable()
export class AppointmentQueriesService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly clock: Clock,
  ) {}

  async getAppointment(appointmentId: string) {
    const appointment = await this.db.appointment.findUnique({
      where: { id: appointmentId },
      include: APPOINTMENT_RELATIONS,
    });
    if (!appointment) throw new DomainError('NOT_FOUND');
    return appointment;
  }

  /** A branch's day or range of days, in time order; a walk-in sorts by its arrival. */
  async listBranchAppointments(query: ListBranchAppointmentsQuery) {
    const branch = await this.db.branch.findUnique({
      where: { id: query.branchId },
      include: { tenant: { select: { timezone: true } } },
    });
    if (!branch) throw new DomainError('NOT_FOUND');
    const interval = getAppointmentRangeInterval({
      date: query.date,
      from: query.from,
      to: query.to,
      timeZone: branch.timezone ?? branch.tenant.timezone,
      now: this.clock.now(),
    });
    return this.findAppointmentPage({
      where: {
        branchId: query.branchId,
        startsAt: { gte: interval.startsAt, lt: interval.endsAt },
        practitionerMembershipId: query.practitionerMembershipId,
        status: query.status && { in: query.status },
      },
      timeOrder: 'asc',
      page: query.page,
      pageSize: query.pageSize,
    });
  }

  /** A patient's appointments at every branch, newest first; archived patients included. */
  async listPatientAppointments({
    patientId,
    query,
  }: {
    patientId: string;
    query: ListPatientAppointmentsQuery;
  }) {
    const patient = await this.db.patient.findUnique({
      where: { id: patientId },
      select: { id: true },
    });
    if (!patient) throw new DomainError('NOT_FOUND');
    return this.findAppointmentPage({
      where: {
        patientId,
        status: query.status && { in: query.status },
      },
      timeOrder: 'desc',
      page: query.page,
      pageSize: query.pageSize,
    });
  }

  private async findAppointmentPage({
    where,
    timeOrder,
    page,
    pageSize,
  }: {
    where: Prisma.AppointmentWhereInput;
    timeOrder: 'asc' | 'desc';
    page: number;
    pageSize: number;
  }) {
    const [appointments, totalItems] = await Promise.all([
      this.db.appointment.findMany({
        where,
        include: APPOINTMENT_RELATIONS,
        orderBy: [{ startsAt: timeOrder }, { id: timeOrder }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.db.appointment.count({ where }),
    ]);
    return { appointments, meta: pageMeta(page, pageSize, totalItems) };
  }
}
