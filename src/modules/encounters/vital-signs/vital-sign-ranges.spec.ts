import {
  computeBodyMassIndex,
  findMeasuredAtProblem,
  findVitalSignsProblem,
  VITAL_SIGN_LIMITS,
  type VitalSignField,
} from './vital-sign-ranges.js';

/** The smallest step each field is entered in (the column's precision). */
const STEP: Record<VitalSignField, number> = {
  systolicMmhg: 1,
  diastolicMmhg: 1,
  heartRateBpm: 1,
  respiratoryRate: 1,
  temperatureC: 0.1,
  oxygenSaturationPct: 1,
  weightKg: 0.01,
  heightCm: 0.1,
};

/** A blood pressure that is valid with any value of the other field. */
const withPressureFor = (field: VitalSignField, value: number) => {
  if (field === 'systolicMmhg')
    return { systolicMmhg: value, diastolicMmhg: 20 };
  if (field === 'diastolicMmhg')
    return { systolicMmhg: 300, diastolicMmhg: value };
  return { [field]: value };
};

const round = (value: number) => Math.round(value * 100) / 100;

describe('vital-sign ranges (plans/04 §7.6, plans/04-encounters §7.2)', () => {
  it('has the parent plan’s limits', () => {
    expect(VITAL_SIGN_LIMITS).toEqual({
      systolicMmhg: { min: 40, max: 300 },
      diastolicMmhg: { min: 20, max: 200 },
      heartRateBpm: { min: 20, max: 250 },
      respiratoryRate: { min: 4, max: 80 },
      temperatureC: { min: 30, max: 45 },
      oxygenSaturationPct: { min: 50, max: 100 },
      weightKg: { min: 0.3, max: 400 },
      heightCm: { min: 20, max: 260 },
    });
  });

  describe.each(Object.keys(VITAL_SIGN_LIMITS) as VitalSignField[])(
    '%s',
    (field) => {
      const { min, max } = VITAL_SIGN_LIMITS[field];

      it('allows both limits', () => {
        expect(
          findVitalSignsProblem(withPressureFor(field, min)),
        ).toBeUndefined();
        expect(
          findVitalSignsProblem(withPressureFor(field, max)),
        ).toBeUndefined();
      });

      it('refuses one step past each limit', () => {
        for (const value of [
          round(min - STEP[field]),
          round(max + STEP[field]),
        ]) {
          expect(findVitalSignsProblem(withPressureFor(field, value))).toEqual({
            field,
            code: 'OUT_OF_RANGE',
          });
        }
      });
    },
  );

  it('refuses a set with no measurement', () => {
    for (const empty of [{}, { heartRateBpm: null, weightKg: null }]) {
      expect(findVitalSignsProblem(empty)).toEqual({
        field: 'measurements',
        code: 'REQUIRED',
      });
    }
  });

  it('needs systolic and diastolic together', () => {
    expect(findVitalSignsProblem({ systolicMmhg: 120 })).toEqual({
      field: 'diastolicMmhg',
      code: 'REQUIRED',
    });
    expect(findVitalSignsProblem({ diastolicMmhg: 80 })).toEqual({
      field: 'systolicMmhg',
      code: 'REQUIRED',
    });
  });

  it('needs systolic above diastolic', () => {
    for (const diastolicMmhg of [120, 130]) {
      expect(
        findVitalSignsProblem({ systolicMmhg: 120, diastolicMmhg }),
      ).toEqual({ field: 'diastolicMmhg', code: 'INVALID_VALUE' });
    }
    expect(
      findVitalSignsProblem({ systolicMmhg: 121, diastolicMmhg: 120 }),
    ).toBeUndefined();
  });

  describe('measuredAt', () => {
    const startedAt = new Date('2026-12-07T01:00:00Z');
    const now = new Date('2026-12-07T02:00:00Z');
    const problem = (measuredAt: string) =>
      findMeasuredAtProblem({
        measuredAt: new Date(measuredAt),
        startedAt,
        now,
      });

    it('allows now and exactly 24 hours before the start', () => {
      expect(problem('2026-12-07T02:00:00Z')).toBeUndefined();
      expect(problem('2026-12-06T01:00:00Z')).toBeUndefined();
    });

    it('refuses the future and more than 24 hours before the start', () => {
      for (const measuredAt of [
        '2026-12-07T02:00:01Z',
        '2026-12-06T00:59:59Z',
      ]) {
        expect(problem(measuredAt)).toEqual({
          field: 'measuredAt',
          code: 'OUT_OF_RANGE',
        });
      }
    });
  });

  describe('body-mass index', () => {
    it('is weight over height squared, to one decimal', () => {
      expect(computeBodyMassIndex({ weightKg: 70, heightCm: 175 })).toBe(22.9);
      expect(computeBodyMassIndex({ weightKg: 3.25, heightCm: 50.5 })).toBe(
        12.7,
      );
    });

    it('is null without both values', () => {
      expect(computeBodyMassIndex({ weightKg: 70, heightCm: null })).toBeNull();
      expect(
        computeBodyMassIndex({ weightKg: null, heightCm: 175 }),
      ).toBeNull();
      expect(computeBodyMassIndex({})).toBeNull();
    });
  });
});
