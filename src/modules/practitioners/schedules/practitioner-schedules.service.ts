import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { FIELD_ERROR_CODES } from '../../../common/errors/error-codes.js';
import { Clock } from '../../../common/security/clock.js';
import { getBranchDayInterval } from '../../../common/time/branch-day.js';
import { RequestContext } from '../../../context/request-context.js';
import { TenantPrismaService } from '../../../prisma/tenant-prisma.service.js';
import { SLOT_HOLDING_APPOINTMENT_FILTER } from '../../appointments/lifecycle/appointment.policy.js';
import { AuditService } from '../../audit/audit.service.js';
import type {
  AvailabilityQuery,
  AvailabilityResponse,
  ReplaceScheduleDto,
} from '../dto/practitioner.dto.js';
import { PROFILE_WITH_SCHEDULE } from '../profiles/practitioner-profiles.service.js';
import {
  findScheduleBlockProblem,
  getScheduleIntervals,
  parseClockTime,
  subtractIntervals,
  type TimeInterval,
} from './schedule-blocks.js';

function rejectBlockField(index: number, field: string): never {
  throw new DomainError('VALIDATION_FAILED', {
    details: [
      {
        field: `blocks[${index}].${field}`,
        code: 'INVALID_VALUE',
        message: FIELD_ERROR_CODES.INVALID_VALUE,
      },
    ],
  });
}

/** Weekly schedules and the availability they imply (plans/04 §6.2). Tenant-scoped client only. */
@Injectable()
export class PractitionerSchedulesService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly context: RequestContext,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  replaceSchedule({
    profileId,
    dto,
  }: {
    profileId: string;
    dto: ReplaceScheduleDto;
  }) {
    const tenantId = this.context.requireTenant();
    const blocks = dto.blocks.map((block) => ({
      branchId: block.branchId,
      weekday: block.weekday,
      startMinute: parseClockTime(block.startsAt),
      endMinute: parseClockTime(block.endsAt),
    }));
    const problem = findScheduleBlockProblem(blocks);
    if (problem) rejectBlockField(problem.index, problem.field);

    return this.db.$transaction(async (tx) => {
      // Touching the profile first locks its row until commit, so two
      // replacements take turns and can never leave a mix of both weeks.
      const { count } = await tx.practitionerProfile.updateMany({
        where: { id: profileId },
        data: { updatedAt: this.clock.now() },
      });
      if (count === 0) throw new DomainError('NOT_FOUND');

      const branches = await tx.branch.findMany({
        where: { id: { in: blocks.map((block) => block.branchId) } },
        select: { id: true, isActive: true },
      });
      const isActiveByBranchId = new Map(
        branches.map((branch) => [branch.id, branch.isActive]),
      );
      for (const [index, block] of blocks.entries()) {
        const isActive = isActiveByBranchId.get(block.branchId);
        // Unknown and another clinic's branch look the same.
        if (isActive === undefined) throw new DomainError('NOT_FOUND');
        if (!isActive) rejectBlockField(index, 'branchId');
      }

      await tx.practitionerSchedule.deleteMany({
        where: { practitionerProfileId: profileId },
      });
      await tx.practitionerSchedule.createMany({
        data: blocks.map((block) => ({
          ...block,
          tenantId,
          practitionerProfileId: profileId,
        })),
      });
      await this.audit.recordAuditEntry(tx, {
        action: 'practitioner_schedule.replaced',
        entityType: 'practitioner_profile',
        entityId: profileId,
        changedFields: ['blocks'],
      });
      return tx.practitionerProfile.findUniqueOrThrow({
        where: { id: profileId },
        include: PROFILE_WITH_SCHEDULE,
      });
    });
  }

  /**
   * The scheduled hours of a date at a branch, in the branch's zone, minus the
   * practitioner's booked slots at any branch (nobody is in two places at once;
   * walk-ins take no slot). Informational (plans/04 D5): booking outside these
   * hours is allowed. An inactive practitioner or membership is available at no
   * time.
   */
  async getAvailability({
    profileId,
    query,
  }: {
    profileId: string;
    query: AvailabilityQuery;
  }): Promise<AvailabilityResponse> {
    const profile = await this.db.practitionerProfile.findUnique({
      where: { id: profileId },
      include: {
        schedules: { where: { branchId: query.branchId } },
        membership: { select: { status: true } },
      },
    });
    if (!profile) throw new DomainError('NOT_FOUND');
    const branch = await this.db.branch.findUnique({
      where: { id: query.branchId },
      include: { tenant: { select: { timezone: true } } },
    });
    if (!branch) throw new DomainError('NOT_FOUND');

    const timeZone = branch.timezone ?? branch.tenant.timezone;
    const isBookable =
      profile.isActive && profile.membership.status === 'active';
    const workingHours = getScheduleIntervals({
      date: query.date,
      timeZone,
      blocks: isBookable ? profile.schedules : [],
    });
    const intervals = subtractIntervals({
      intervals: workingHours,
      busyIntervals: await this.findBookedSlots({
        practitionerMembershipId: profile.membershipId,
        during: getBranchDayInterval({ date: query.date, timeZone }),
      }),
    });
    return {
      date: query.date,
      timeZone,
      intervals: intervals.map((interval) => ({
        startsAt: interval.startsAt.toISOString(),
        endsAt: interval.endsAt.toISOString(),
      })),
    };
  }

  private findBookedSlots({
    practitionerMembershipId,
    during,
  }: {
    practitionerMembershipId: string;
    during: TimeInterval;
  }): Promise<TimeInterval[]> {
    return this.db.appointment.findMany({
      where: {
        ...SLOT_HOLDING_APPOINTMENT_FILTER,
        practitionerMembershipId,
        startsAt: { lt: during.endsAt },
        endsAt: { gt: during.startsAt },
      },
      select: { startsAt: true, endsAt: true },
    });
  }
}
