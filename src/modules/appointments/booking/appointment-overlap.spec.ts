import { DomainError } from '../../../common/errors/domain-error.js';
import {
  rethrowOverlapAsDomainError,
  runSlotTransaction,
} from './appointment-overlap.js';

const driverError = (originalCode: string, constraint: string) =>
  Object.assign(new Error('x'), {
    cause: {
      originalCode,
      originalMessage: `conflicting key value violates exclusion constraint "${constraint}"`,
    },
  });

const thrownBy = (error: unknown): unknown => {
  try {
    rethrowOverlapAsDomainError(error);
  } catch (thrown) {
    return thrown;
  }
  throw new Error('Nothing was thrown.');
};

describe('rethrowOverlapAsDomainError (plans/04-appointments §8)', () => {
  it('turns the appointment exclusion violation into APPOINTMENT_OVERLAP', () => {
    const thrown = thrownBy(driverError('23P01', 'appointments_no_overlap'));
    expect(thrown).toBeInstanceOf(DomainError);
    expect(thrown).toMatchObject({ code: 'APPOINTMENT_OVERLAP', status: 409 });
  });

  it.each([
    [
      'the same SQLSTATE on another constraint',
      driverError('23P01', 'practitioner_schedules_no_overlap'),
    ],
    ['another SQLSTATE', driverError('23505', 'appointments_no_overlap')],
    ['a domain error', new DomainError('NOT_FOUND')],
    ['any other error', new Error('boom')],
  ])('passes %s through unchanged', (_label, error) => {
    expect(thrownBy(error)).toBe(error);
  });
});

describe('runSlotTransaction', () => {
  const deadlock = () => driverError('40P01', 'none');
  const overlap = () => driverError('23P01', 'appointments_no_overlap');

  it('returns the result of a transaction that succeeds', async () => {
    const transaction = vi.fn().mockResolvedValue('booked');
    await expect(runSlotTransaction(transaction)).resolves.toBe('booked');
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it('runs a deadlocked transaction again, which then reports the overlap', async () => {
    const transaction = vi
      .fn()
      .mockRejectedValueOnce(deadlock())
      .mockRejectedValueOnce(overlap());
    await expect(runSlotTransaction(transaction)).rejects.toMatchObject({
      code: 'APPOINTMENT_OVERLAP',
    });
    expect(transaction).toHaveBeenCalledTimes(2);
  });

  it('gives up after three deadlocks and passes the error on', async () => {
    const error = deadlock();
    const transaction = vi.fn().mockRejectedValue(error);
    await expect(runSlotTransaction(transaction)).rejects.toBe(error);
    expect(transaction).toHaveBeenCalledTimes(3);
  });

  it('does not retry any other failure', async () => {
    const error = new Error('boom');
    const transaction = vi.fn().mockRejectedValue(error);
    await expect(runSlotTransaction(transaction)).rejects.toBe(error);
    expect(transaction).toHaveBeenCalledTimes(1);
  });
});
