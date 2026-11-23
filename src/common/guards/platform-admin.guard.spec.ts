import { Controller, Get } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { executionContextFor } from '../../../test/support/execution-context.js';
import { RequestContext } from '../../context/request-context.js';
import { PlatformAdmin } from '../decorators/platform-admin.decorator.js';
import { DomainError } from '../errors/domain-error.js';
import { PlatformAdminGuard } from './platform-admin.guard.js';

@Controller()
class Sample {
  @PlatformAdmin()
  @Get()
  admin() {}

  @Get()
  ordinary() {}
}

@PlatformAdmin()
@Controller()
class AdminSample {
  @Get()
  any() {}
}

describe('PlatformAdminGuard', () => {
  const context = new RequestContext();
  const guard = new PlatformAdminGuard(new Reflector(), context);
  const run = (platformAdmin: boolean, target: [object, string]) =>
    RequestContext.run({ userId: 'u1', platformAdmin }, () =>
      guard.canActivate(
        executionContextFor(target[0] as never, target[1] as never),
      ),
    );

  it('lets anyone through on a route that is not @PlatformAdmin', () => {
    expect(run(false, [Sample, 'ordinary'])).toBe(true);
  });

  it('lets a platform admin through on a @PlatformAdmin route (method or class)', () => {
    expect(run(true, [Sample, 'admin'])).toBe(true);
    expect(run(true, [AdminSample, 'any'])).toBe(true);
  });

  it('denies everyone else with FORBIDDEN', () => {
    for (const target of [
      [Sample, 'admin'],
      [AdminSample, 'any'],
    ] as [object, string][]) {
      let error: unknown;
      try {
        run(false, target);
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(DomainError);
      expect((error as DomainError).code).toBe('FORBIDDEN');
    }
  });
});
