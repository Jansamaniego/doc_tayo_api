import { Body, Controller, Post } from '@nestjs/common';
import { IdempotentRoute } from '../../src/common/decorators/idempotent-route.decorator.js';
import { RequirePermissions } from '../../src/common/decorators/require-permissions.decorator.js';
import { DomainError } from '../../src/common/errors/domain-error.js';
import { RequestContext } from '../../src/context/request-context.js';
import { PERMISSIONS } from '../../src/modules/access-control/catalog.js';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** How many times a handler really ran (a replay must not increase it). */
export const idempotencyProbe = { handlerRuns: 0 };

interface ProbeBody {
  name?: string;
  delayMs?: number;
  crash?: boolean;
  domainError?: boolean;
}

/** Test-only routes with `@IdempotentRoute()` (registered by the idempotency suite only). */
@Controller({ path: '_idempotency', version: '1' })
export class IdempotencyTestController {
  constructor(private readonly context: RequestContext) {}

  private async run(body: ProbeBody) {
    const handlerRun = ++idempotencyProbe.handlerRuns;
    if (body.delayMs) await sleep(body.delayMs);
    if (body.crash) throw new Error('boom');
    // A business error with its own code: replays must keep the code.
    if (body.domainError) throw new DomainError('LAST_OWNER');
    return {
      data: {
        handlerRun,
        tenantId: this.context.requireTenant(),
        userId: this.context.requireUser(),
        name: body.name ?? null,
      },
    };
  }

  @RequirePermissions(PERMISSIONS.TENANT_READ)
  @IdempotentRoute()
  @Post('create')
  create(@Body() body: ProbeBody) {
    return this.run(body);
  }

  /** Same behaviour on another URL: a key reused across URLs must be refused. */
  @RequirePermissions(PERMISSIONS.TENANT_READ)
  @IdempotentRoute()
  @Post('create-other')
  createOther(@Body() body: ProbeBody) {
    return this.run(body);
  }

  /** Not marked: no key is ever read. */
  @RequirePermissions(PERMISSIONS.TENANT_READ)
  @Post('plain')
  plain(@Body() body: ProbeBody) {
    return this.run(body);
  }
}
