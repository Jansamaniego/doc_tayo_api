import { Controller, Post } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ThrottlerException, ThrottlerStorageService } from '@nestjs/throttler';
import { executionContextFor } from '../../../test/support/execution-context.js';
import { RequestContext } from '../../context/request-context.js';
import { UserThrottle, UserThrottleGuard } from './user-throttle.guard.js';

@Controller()
class Sample {
  @Post() guessPassword() {}
  @UserThrottle({ limit: 20, windowMs: 60 * 60 * 1000 }) @Post() sendEmail() {}
}

describe('UserThrottleGuard', () => {
  const response = { setHeader: vi.fn() };
  let storage: ThrottlerStorageService;
  let guard: UserThrottleGuard;

  beforeEach(() => {
    storage = new ThrottlerStorageService();
    guard = new UserThrottleGuard(
      storage,
      new RequestContext(),
      new Reflector(),
    );
    response.setHeader.mockClear();
  });
  afterEach(() => storage.onApplicationShutdown());

  const attempt = (method: keyof Sample, userId = 'user-1') =>
    RequestContext.run({ userId }, () => {
      const execution = executionContextFor(Sample, method);
      const http = execution.switchToHttp();
      Object.assign(http, { getResponse: () => response });
      execution.switchToHttp = () => http;
      return guard.canActivate(execution);
    });
  const allowedAttempts = async (method: keyof Sample, attempts: number) => {
    let allowed = 0;
    for (let index = 0; index < attempts; index++) {
      try {
        await attempt(method);
        allowed++;
      } catch (error) {
        expect(error).toBeInstanceOf(ThrottlerException);
      }
    }
    return allowed;
  };

  it('allows five attempts per user every 15 minutes by default', async () => {
    expect(await allowedAttempts('guessPassword', 8)).toBe(5);
    expect(response.setHeader).toHaveBeenCalledWith(
      'Retry-After',
      expect.any(String),
    );
    await expect(attempt('guessPassword', 'user-2')).resolves.toBe(true);
  });

  it('uses the limit a route sets, counted apart from other routes', async () => {
    expect(await allowedAttempts('sendEmail', 25)).toBe(20);
    await expect(attempt('guessPassword')).resolves.toBe(true);
  });
});
